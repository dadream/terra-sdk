"""Verify every submitted frame in an untimed, frozen Web terrain and imagery replay."""
from importlib.util import module_from_spec, spec_from_file_location
from itertools import groupby
import json
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import run as benchmark
from analyze import hardware_webgl, heading_response
from cold_flight_boundary import assess_cold_start, instrument_cold_start
from flight_pacing import arc_motion
from routes import FLIGHT_ROUTES, replay_motions
from run_queued_replay import hardware_replay_slot


def replace_hook(code, original, replacement):
    if code.count(original) != 1:
        raise ValueError('Joint flight coverage hook moved: ' + original)
    return code.replace(original, replacement)


def prepare_harness(probe, harness, route):
    """Instrument a separate copy so the qualification harness stays immutable."""
    destination = probe / 'web_performance'
    destination.mkdir()
    for path in harness.iterdir():
        if path.suffix in ('.js', '.py'):
            shutil.copyfile(path, destination / path.name)
    (probe / 'navigation').mkdir()
    shutil.copyfile(harness.parent / 'navigation/scenarios.js', probe / 'navigation/scenarios.js')

    path = destination / 'browser.js'
    hook = '  const render = scene.render.bind(scene)'
    observer = """  report.jointFlightCoverage = observeJointFlightCoverage(scene, () =>
    ({phase, frameNumber, frameIndex: report.frames.length}))
"""
    witness = (HERE / 'joint_flight_coverage.js').read_text()
    code = replace_hook(path.read_text(), hook, witness + '\n' + observer + hook)
    if route == 'W3':
        # Readback can overrun a display interval. Still visit every frozen
        # heading in order in this diagnostic copy.
        rate = '          const tick=Math.min(motion.samples,Math.floor((now()-start)/motion.durationMs*motion.samples))'
        next_view = '            const view=TerraNavigationScenarios.reverseView'
        original = rate + '\n          if(tick!==last) {\n' + next_view
        stepped = rate.replace('Math.min(motion.samples,', 'Math.min(last+1,motion.samples,')
        code = replace_hook(code, original, stepped + '\n          if(tick!==last) {\n' + next_view)
    path.write_text(code)

    path = destination / 'coverage.js'
    code = path.read_text()
    changes = [
        ('function(scene, quadrantIds = false)', 'function(scene, quadrantIds = false, rawMask)'),
        ('gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.frontFace(gl.CW)', """if (scene.frame.cull === 'none') gl.disable(gl.CULL_FACE)
    else { gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.frontFace(scene.frame.cull === 'ccw' ? gl.CCW : gl.CW) }"""),
        ('    for(let i=0;i<plan.resolved.length;++i) {', """    for(let i=0;i<plan.resolved.length;++i) {
      if(scene.frame.rootDepthPrefix && i === scene.frame.rootDepthPrefix) gl.clear(gl.DEPTH_BUFFER_BIT)"""),
        ('gl.vertexAttribPointer(1,2,gl.UNSIGNED_BYTE,false,0,0)',
         "gl.vertexAttribPointer(1,2,draw.cellType === 'uint8' ? gl.UNSIGNED_BYTE : gl.FLOAT,false,0,0)"),
        ('const raw=new Uint8Array(w*h*4)', 'const raw=rawMask || new Uint8Array(w*h*4)'),
        ('    if (quadrantIds) {', '    if (rawMask) return raw\n    if (quadrantIds) {'),
    ]
    for original, replacement in changes:
        code = replace_hook(code, original, replacement)
    path.write_text(code)
    return destination


def expected_phases(trace, variant):
    return ['measure-' + motion.get('name', f'reverse-{index}')
            for index, motion in enumerate(replay_motions(trace, variant))]


def wheel_displacement(trace, phases, inputs):
    def bursts(deltas):
        return [sum(group) for _, group in groupby((delta for delta in deltas if delta), key=lambda delta: delta > 0)]

    result = {}
    for phase, motion in zip(phases, trace['motions']):
        events = [event for event in inputs if event['phase'] == phase]
        expected = bursts(count * delta for count, delta in motion['bursts'])
        received = bursts(event['delta'] for event in events)
        matched = (bool(events) and len(expected) == len(received)
                   and all(abs(a - b) < 0.01 for a, b in zip(expected, received))
                   and all(event['trusted'] and [event['x'], event['y']] == trace['wheelAnchor'] for event in events))
        result[phase] = {'events': len(events), 'expectedBurstDeltas': expected,
                         'receivedBurstDeltas': received, 'matched': matched}
    return result


def reverse_arc(trace, frames, start, reversed_at, finish):
    """Check that the submitted path turned near halfway and returned on the arc."""
    if start is None or reversed_at is None or not start < reversed_at < finish:
        return {'passed': False}
    outward = [frame for frame in frames if start <= frame['end'] < reversed_at]
    homeward = [frame for frame in frames if reversed_at <= frame['end'] <= finish]
    if min(len(outward), len(homeward)) < 2:
        return {'passed': False}
    target = trace['view']['target']
    home = [target['longitudeDegrees'], target['latitudeDegrees']]
    destination = trace['motions'][0]['coordinate']
    turn = arc_motion(home, destination, [outward[-1], homeward[0]])
    peak = max(turn['firstProgress'], turn['finalProgress'])
    if not 0.45 <= peak <= 0.55:
        return {'passed': False, 'peakProgress': peak}
    pivot_frame = outward[-1] if turn['firstProgress'] >= turn['finalProgress'] else homeward[0]
    pivot = [pivot_frame['longitude'], pivot_frame['latitude']]
    outbound = arc_motion(home, pivot, outward)
    returning = arc_motion(pivot, home, homeward)
    passed = (turn['maximumCrossTrackDegrees'] <= 1e-6 and outbound['followsArc'] and returning['followsArc']
              and outbound['firstProgress'] <= 0.01 and returning['finalProgress'] >= 1 - 1e-5)
    return {'passed': passed, 'peakProgress': peak, 'reversedAfterMs': reversed_at - start,
            'outward': outbound, 'returning': returning}


def check_recording(meta, data, terminal, features):
    expected = expected_phases(meta['trace'], meta['variant'])
    measured = [phase for phase in data['phases'] if phase['name'].startswith('measure-')]
    phases = {phase['name']: phase for phase in measured}
    samples = data['jointFlightCoverage']
    frames = [(index, frame['phase'], frame['frameNumber']) for index, frame in enumerate(data['frames'])
              if frame['phase'].startswith('measure-')]
    observed = [(sample['frameIndex'], sample['phase'], sample['frameNumber']) for sample in samples]
    registered = (bool(frames) and frames == observed and [phase['name'] for phase in measured] == expected
                  and {phase for _, phase, _ in frames} == set(expected))
    covered = all(sample['roots'] > 0 and sample['covered'] > 0 and sample['draws'] > 0 and sample['rootDraws'] > 0
                  and not sample['missing'] and not sample['wrongSource'] for sample in samples)
    terminal_match = set(terminal) == set(expected) and all(
        endpoint['sameView'] and endpoint['sameTopology'] and not endpoint['missingPixels']
        and endpoint.get('pixels', {}).get('matched') for endpoint in terminal.values())
    clean = (data['completed'] and meta['profileRemoved'] and meta['runnerExit'] == 0 and not meta['errors']
             and not meta['acquire'] and meta['fetched'] == meta['fetchedBytes'] == 0
             and data['cleanup'] == {'cpu': 0, 'gpu': 0, 'core': True, 'requests': 0})
    hardware = (meta['headed'] and hardware_webgl(data) and features.get('gpu_compositing') == 'enabled'
                and features.get('webgl') == 'enabled')
    reversal, arcs, headings, wheel = None, {}, {}, {}
    if registered:
        trace = meta['trace']
        start_times = data.get('motionStart', {})
        if meta['route'] == 'W1X':
            wheel = wheel_displacement(trace, expected, data['inputs'])
        elif meta['route'] == 'W3':
            name, = expected
            response = heading_response(data, name, trace['motion']['samples'])
            headings[name] = {field: response[field] for field in ('expected', 'requested', 'submitted', 'complete')}
        elif meta['variant'] == 'reverse-flight':
            name = expected[0]
            reversal = reverse_arc(trace, [data['frames'][index] for index, _, _ in frames],
                                   start_times.get(name), data.get('reversedAt'), phases[name]['finished'])
        else:
            target = trace['view']['target']
            start = [target['longitudeDegrees'], target['latitudeDegrees']]
            for name, motion in zip(expected, trace['motions']):
                first, last = start_times.get(name, float('inf')), phases[name]['finished']
                leg = [data['frames'][index] for index, phase, _ in frames
                       if phase == name and first <= data['frames'][index]['end'] <= last]
                destination = motion['coordinate']
                arcs[name] = arc_motion(start, destination, leg) if len(leg) >= 2 else {'followsArc': False}
                start = destination
    route_ok = False
    if wheel:
        route_ok = all(phase['matched'] for phase in wheel.values())
    elif headings:
        route_ok = all(phase['complete'] for phase in headings.values())
    elif reversal is not None:
        route_ok = reversal['passed']
    elif arcs:
        route_ok = all(arc['followsArc'] and arc['finalProgress'] >= 1 - 1e-5 for arc in arcs.values())
    return {'passed': clean and hardware and registered and covered and terminal_match and route_ok,
            'clean': clean, 'hardware': hardware, 'allSubmissionsChecked': registered, 'coveragePassed': covered,
            'terminalReferenceMatched': terminal_match, 'reversal': reversal, 'flightArcs': arcs,
            'headings': headings, 'wheel': wheel,
            'observedFrames': len(observed), 'expectedFrames': len(frames),
            'coverageScope': 'successful-terrain-submissions', 'startupBoundaryChecked': False, 'timingQualification': False}


def analyze_recording(meta, data, terminal, features, *, check_startup=False):
    result = check_recording(meta, data, terminal, features)
    if check_startup:
        boundary = assess_cold_start(data)
        result.update(passed=result['passed'] and boundary['passed'], coldBoundary=boundary,
                      startupBoundaryChecked=boundary['recorded'])
    return result


def load_coverage_runner(harness):
    # The original benchmark's module state belongs to the signed harness.
    # An independent module instance can point at this diagnostic copy.
    spec = spec_from_file_location('joint_coverage_replay', benchmark.__file__)
    runner = module_from_spec(spec)
    spec.loader.exec_module(runner)
    runner.HERE = harness
    runner.LOADED_HARNESS = runner.harness_digest()
    return runner


def verify(parser, args, *, check_startup=False):
    valid_route = (args.route in FLIGHT_ROUTES and args.variant in ('standard', 'cold-flight', 'reverse-flight')
                   or args.route in ('W1X', 'W3') and args.variant == 'standard')
    if (not valid_route or args.group != 'J' or not args.headed or args.acquire or args.record_geometry or args.record_colors
            or args.profile_actions or not args.geometry_dir or not args.inputs.with_suffix('.inventory.json').is_file()):
        parser.error('Use a headed J replay with sealed inputs and its geometry and color reference')
    if check_startup and (args.variant != 'cold-flight' or args.cache != 'cold'):
        parser.error('Use a cold cache and cold-flight variant for startup coverage')
    output = benchmark.OUTPUT
    subprocess.run(['mountpoint', '-q', output], check=True)
    next(output.iterdir())
    inputs = json.loads(args.inputs.with_suffix('.inventory.json').read_text())['sha256']
    args.release = args.release.resolve()
    release = json.loads((args.release / 'manifest.json').read_text())['id']
    with hardware_replay_slot(output / '.web-performance.lock', 3600, 480):
        probe = Path(tempfile.mkdtemp(prefix='joint-flight-coverage-', dir=output))
        harness = prepare_harness(probe, benchmark.HERE, args.route)
        if check_startup:
            instrument_cold_start(harness, replace_hook)
        runner = load_coverage_runner(harness)
        pattern = f'performance-{args.route}-J-*'
        before = set(output.glob(pattern))
        runner.run(parser, args)
        folder, = set(output.glob(pattern)) - before
    meta = json.loads((folder / 'run.json').read_text())
    data = json.loads((folder / 'measurements.json').read_text())
    terminal = json.loads((folder / 'reference.json').read_text())
    features = json.loads((folder / 'gpu-features.json').read_text())['featureStatus']
    result = analyze_recording(meta, data, terminal, features, check_startup=check_startup)
    identity = meta['inputsSha256'] == inputs and meta['release'] == release
    result.update(passed=result['passed'] and identity, frozenInputsAndReleaseMatched=identity,
                  run=str(folder), release=meta['release'], inputs=meta['inputsSha256'],
                  trace=meta['traceSha256'], harness=meta['harnessSha256'], route=meta['route'],
                  variant=meta['variant'], source=meta['source'], execution=meta['execution'], cache=meta['cache'])
    report = probe / 'report.json'
    report.write_text(json.dumps(result, indent=2) + '\n')
    print(report, flush=True)
    if not result['passed']:
        raise ValueError('Joint coverage, route, reference or cleanup check failed')


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    parser, args = benchmark.arguments()
    verify(parser, args, check_startup=args.variant == 'cold-flight')

