"""Replay cold flights with separate request and active-motion renderer timings."""
import hashlib
from importlib.util import module_from_spec, spec_from_file_location
import json
import math
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import run as benchmark
from analyze import analyze
from renderer_frames import frame_costs, load_trace, summarize_timeline, task_spans
from routes import FLIGHT_ROUTES, ROUTES
from run_queued_replay import hardware_replay_slot


def read_json(path):
    return json.loads(path.read_text())


def instrument_browser(code):
    listener = "    if(event.mode==='idle' && event.progress===1) arrivedAt=now()"
    request = "        const base=trace.view\n        viewer.camera.flyTo"
    changes = [
        ('  let arrivedAt\n', '  let arrivedAt, flightTiming\n  report.coldFlightTiming = {}\n'),
        (listener, listener + """
    if (!flightTiming || flightTiming.arrival) return
    if (event.mode === 'flying') {
      if (event.waitingForSurface) {
        if (!flightTiming.queued) flightTiming.queued = {at:now(), drawVersion:runtime.hal.drawVersion,
          progress:event.progress, reason:event.reason}
        return
      }
      if (!flightTiming.started) flightTiming.started = {at:now(), drawVersion:runtime.hal.drawVersion,
        progress:event.progress, reason:event.reason, rootPublished:!!pipeline.rootCut,
        rootPresentedAtMs:event.rootPresentedAtMs, requestToRootMs:event.requestToRootMs}
      if (event.progress > 0 && !flightTiming.firstProgress)
        flightTiming.firstProgress = {at:now(), drawVersion:runtime.hal.drawVersion, progress:event.progress}
    } else if (event.mode === 'idle' && event.progress === 1) {
      flightTiming.arrival = {at:arrivedAt, drawVersion:runtime.hal.drawVersion, progress:event.progress}
    }"""),
        (request, """        const base=trace.view
        flightTiming = report.coldFlightTiming[name] = {request:{at:start, drawVersion:runtime.hal.drawVersion}}
        viewer.camera.flyTo"""),
    ]
    for before, after in changes:
        if code.count(before) != 1:
            raise ValueError('Cold flight timing hook moved: ' + before)
        code = code.replace(before, after)
    return code


def prepare_runner(probe):
    harness = probe / 'web_performance'
    harness.mkdir()
    for path in benchmark.HERE.iterdir():
        if path.suffix in ('.js', '.py'):
            shutil.copyfile(path, harness / path.name)
    navigation = probe / 'navigation'
    navigation.mkdir()
    shutil.copyfile(benchmark.HERE.parent / 'navigation/scenarios.js', navigation / 'scenarios.js')

    # Give the copy its own digest and leave the running benchmark module intact.
    spec = spec_from_file_location('cold_flight_timing_replay', benchmark.__file__)
    runner = module_from_spec(spec)
    spec.loader.exec_module(runner)
    runner.HERE = harness
    if runner.harness_digest() != benchmark.LOADED_HARNESS:
        raise ValueError('Canonical timing harness changed while copying')
    browser = harness / 'browser.js'
    browser.write_text(instrument_browser(browser.read_text()))
    runner.LOADED_HARNESS = runner.harness_digest()
    return runner


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def measure_boundaries(data):
    """Validate public motion event anchors and retain the physical draw evidence."""
    rows = data.get('coldFlightTiming')
    phases = {row['name']: row for row in data['phases'] if row['name'].startswith('measure-')}
    if not rows or not phases or set(rows) != set(phases):
        raise ValueError('Missing explicit public camera timing anchors for a measured flight')
    first_draw = next(iter(data['frames']), None)
    if not first_draw:
        raise ValueError('No successful terrain submission was recorded')

    boundaries = {}
    for name, row in rows.items():
        request, start, progress, arrival = (row.get(key) for key in ('request', 'started', 'firstProgress', 'arrival'))
        queued = row.get('queued')
        order = [request, queued, start, progress, arrival] if queued is not None else [request, start, progress, arrival]
        if any(not isinstance(event, dict) or not finite(event.get('at')) or
               type(event.get('drawVersion')) is not int or event['drawVersion'] < 0 for event in order):
            raise ValueError('Missing or invalid public camera timing anchor for ' + name)
        if (any(before['at'] > after['at'] or before['drawVersion'] > after['drawVersion']
                for before, after in zip(order, order[1:])) or
                start['at'] >= arrival['at'] or request['at'] != data['motionStart'][name] or
                arrival['at'] != phases[name]['origin'] or start.get('reason') != 'started' or
                start.get('progress') != 0 or not finite(progress.get('progress')) or
                not 0 < progress['progress'] <= 1 or arrival.get('progress') != 1):
            raise ValueError('Out-of-order or inconsistent camera timing anchors for ' + name)

        root_at = start.get('rootPresentedAtMs')
        if queued is not None:
            root_wait = start.get('requestToRootMs')
            if (queued.get('reason') != 'waiting_for_surface' or queued.get('progress') != 0 or
                    queued['drawVersion'] != request['drawVersion'] or queued['drawVersion'] >= start['drawVersion'] or
                    not finite(root_at) or not finite(root_wait) or root_wait < 0 or
                    not queued['at'] <= root_at <= start['at'] or
                    not first_draw['begin'] <= root_at <= first_draw['end'] or
                    not request['at'] - .25 <= root_at - root_wait <= queued['at'] + .25):
                raise ValueError('Queued flight has no matching root presentation receipt for ' + name)

        rooted_at_start = (start['drawVersion'] > 0 and start.get('rootPublished') is True and
                           first_draw['begin'] <= start['at'])
        boundaries[name] = {
            'request': request, 'queued': queued, 'started': start, 'firstProgress': progress, 'arrival': arrival,
            'drawsAtRequest': request['drawVersion'], 'rootSubmittedAtStart': rooted_at_start,
            'terrainSubmittedBeforeFirstProgress': progress['drawVersion'] > 0 and first_draw['begin'] <= progress['at'],
            'requestToStartMs': start['at'] - request['at'],
            'requestToRootMs': root_at - request['at'] if queued is not None else None,
            'activeDurationMs': arrival['at'] - start['at'],
        }
    return boundaries


def frame_window(row, data, execution):
    if row is None:
        return None
    distribution = row['distribution']
    long_tasks = sum(task['at'] < row['end'] and task['at'] + task['ms'] > row['start'] for task in data['longTasks'])
    return {**row, 'longTasks': long_tasks,
            'exceedsP99BudgetFrameIndices': [index for index, busy in zip(row['frameIndices'], row['busyMs']) if busy > 12],
            'meetsFrameAndLongTaskBudgets': (distribution['p95'] <= (12 if execution == 'direct' else 8)
                                            and distribution['p99'] <= 12 and long_tasks == 0)}


def analyze_windows(data, markers, spans, offset, execution, strict_frames):
    boundaries = measure_boundaries(data)
    if summarize_timeline(data, markers, spans, offset) != strict_frames:
        raise ValueError('Stored strict renderer result differs from the raw frame clocks and tasks')
    starts = {name: boundary['started']['at'] for name, boundary in boundaries.items()}
    request_frames = summarize_timeline(data, markers, spans, offset, use_flight_start=False)
    active = summarize_timeline({**data, 'flightStarts': starts}, markers, spans, offset)
    for name, boundary in boundaries.items():
        request, start = boundary['request']['at'], starts[name]
        startup = frame_costs(data['frameTimes'], spans, request, start) if request < start else None
        boundary.update(strictRequestWindow=frame_window(request_frames['phases'][name], data, execution),
                        startupWindow=frame_window(startup, data, execution),
                        activeMotionWindow=frame_window(active['phases'][name], data, execution))
    return boundaries


def verify_replay(folder, expected, expected_phases):
    meta = read_json(folder / 'run.json')
    data = read_json(folder / 'measurements.json')
    terminal = read_json(folder / 'reference.json')
    if any(meta.get(key) != value for key, value in expected.items()):
        raise ValueError('Cold flight replay differs from the requested release, sealed input or harness identity')
    if (not data['completed'] or not meta['profileRemoved'] or meta['runnerExit'] != 0 or meta['errors'] or
            meta['acquire'] or meta['fetched'] != 0 or meta['fetchedBytes'] != 0 or (folder / 'profile').exists() or
            data['cleanup'] != {'cpu': 0, 'gpu': 0, 'core': True, 'requests': 0}):
        raise ValueError('Cold flight replay did not verify offline operation and cleanup')
    if set(terminal) != expected_phases or not all(
            row['sameView'] and row['sameTopology'] and not row['missingPixels'] and row['pixels']['matched']
            for row in terminal.values()):
        raise ValueError('Cold flight endpoints differ from the sealed reference')
    strict = analyze(folder)
    if not strict['hardwareComposited'] or any('flight endpoint' in row.get('reasons', []) for row in strict['rows']):
        raise ValueError('Cold flight hardware or endpoint verification failed')
    return data, strict


def verify(parser, args):
    inventory = args.inputs.with_suffix('.inventory.json')
    if (args.variant != 'cold-flight' or args.cache != 'cold' or args.route not in FLIGHT_ROUTES or
            args.group != 'J' or not args.headed or args.acquire or args.record_geometry or args.record_colors or
            args.profile_actions or args.native_wheel or not inventory.is_file() or not args.geometry_dir or
            not (args.geometry_dir / 'colors.json').is_file()):
        parser.error('Use headed cold-flight J with a cold cache, sealed inputs, and geometry and color references')
    output = benchmark.OUTPUT
    subprocess.run(['mountpoint', '-q', output], check=True)
    next(output.iterdir())
    trace = (benchmark.ROOT / 'testdata' / 'benchmarks' / (ROUTES[args.route] + '.json')).read_bytes()
    expected_phases = {'measure-' + motion['name'] for motion in json.loads(trace)['motions']}
    expected = {key: getattr(args, key) for key in ('route', 'variant', 'group', 'source', 'execution', 'cache', 'headed')}
    expected.update(inputsSha256=read_json(inventory)['sha256'], traceSha256=hashlib.sha256(trace).hexdigest(),
                    release=read_json(args.release / 'manifest.json')['id'])

    with hardware_replay_slot(output / '.web-performance.lock', 3600, 480):
        probe = Path(tempfile.mkdtemp(prefix='cold-flight-timing-', dir=output))
        runner = prepare_runner(probe)
        expected['harnessSha256'] = runner.LOADED_HARNESS
        pattern = 'performance-' + args.route + '-J-*'
        before = set(output.glob(pattern))
        runner.run(parser, args)
        folder, = set(output.glob(pattern)) - before

    data, strict = verify_replay(folder, expected, expected_phases)
    markers, events = load_trace(folder)
    spans, offset = task_spans(events, markers)
    phases = analyze_windows(data, markers, spans, offset, args.execution, read_json(folder / 'renderer-frames.json'))
    canonical = benchmark.harness_digest()
    if canonical != benchmark.LOADED_HARNESS:
        raise ValueError('Canonical timing harness changed during the diagnostic replay')
    report = {'run': str(folder), 'identity': expected, 'canonicalHarnessSha256': canonical,
              'verifiedReferenceAndCleanup': True, 'timingQualification': False,
              'firstSuccessfulSubmission': data['frames'][0], 'strictResult': strict, 'phases': phases}
    path = probe / 'report.json'
    path.write_text(json.dumps(report, indent=2) + '\n')
    print(path, flush=True)


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    verify(*benchmark.arguments())
