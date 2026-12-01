"""Compare sampled flight and orbit submissions with the resident globe at the same camera."""
import base64
import fcntl
import json
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile

from PIL import Image, ImageChops

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(Path.cwd() / 'tests/benchmarks/web_performance'))
import run as benchmark
from routes import FLIGHT_ROUTES


def compare(probe, sample):
    images = []
    for name in ('mask', 'rootMask'):
        path = probe / f"{sample['phase']}-{sample['index']}-{name}.png"
        path.write_bytes(base64.b64decode(sample.pop(name).split(',', 1)[1], validate=True))
        with Image.open(path) as image:
            images.append(image.convert('RGBA'))
    actual, roots = images
    if actual.size != roots.size:
        raise ValueError('Flight masks have different viewports')
    missing = ImageChops.subtract(roots.getchannel('B'), actual.getchannel('B'))
    colors = actual.getcolors(actual.width * actual.height)
    sample.update(rootPixels=roots.getchannel('B').histogram()[255],
                  missingRootPixels=sum(missing.histogram()[1:]),
                  detailPixels=sum(n for n, (level, _, covered, _) in colors if covered and level > 1),
                  wrongSourcePixels=sum(n for n, (_, source, covered, _) in colors
                                        if covered and source != sample['source'] + 1))
    return sample


def verify(parser, args):
    if args.route not in (*FLIGHT_ROUTES, 'W3') or args.variant != 'standard' or args.group not in ('I', 'T') or args.acquire:
        parser.error('Use an offline standard W2G, W2 or W3 terrain or imagery replay')
    output = benchmark.OUTPUT
    subprocess.run(['mountpoint', '-q', output], check=True)
    next(output.iterdir())
    with (output / '.web-performance.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        probe = Path(tempfile.mkdtemp(prefix='flight-coverage-', dir=output))
        harness = probe / 'web_performance'
        harness.mkdir()
        for src in benchmark.HERE.iterdir():
            if src.suffix in ('.js', '.py'):
                shutil.copyfile(src, harness / src.name)
        (probe / 'navigation').mkdir()
        shutil.copyfile(benchmark.HERE.parent / 'navigation/scenarios.js', probe / 'navigation/scenarios.js')
        entry = harness / 'browser.js'
        code = entry.read_text()
        init, render = '  const render = scene.render.bind(scene)', '    if (lastChange !== scene.snapshot)'
        if code.count(init) != 1 or code.count(render) != 1:
            raise ValueError('Flight submission hook unavailable')
        init_code = (HERE / 'flight_coverage.js').read_text()
        setup = init_code + '\n  const witness = observeFlightCoverage(scene)\n  report.flightCoverage = witness.samples\n'
        if args.route == 'W3':
            request = '            request.at=now()'
            if code.count(request) != 1:
                raise ValueError('Heading request hook unavailable')
            setup += '  let requestedHeading\n'
            code = code.replace(request, '            requestedHeading = request\n' + request)
            sample = """    if (requestedHeading?.phase === phase && Math.abs(scene.view.yaw - requestedHeading.yaw) < 1e-9)
      witness.sample(phase, requestedHeading.tick / trace.motion.samples, requestedHeading.tick)"""
        else:
            sample = """    const motion = viewer.motionController.state()
    if (motion.mode === 'flying') witness.sample(phase, motion.progress)"""
        entry.write_text(code.replace(init, setup + init).replace(render, sample + '\n' + render))
        benchmark.HERE = harness
        benchmark.LOADED_HARNESS = benchmark.harness_digest()
        pattern = f'performance-{args.route}-{args.group}-*'
        before = set(output.glob(pattern))
        benchmark.run(parser, args)
        folder, = set(output.glob(pattern)) - before
        meta = json.loads((folder / 'run.json').read_text())
        data = json.loads((folder / 'measurements.json').read_text())
        terminal = json.loads((folder / 'reference.json').read_text())
        samples = [compare(probe, sample) for sample in data['flightCoverage']]
        phases = (['measure-' + leg['name'] for leg in meta['trace']['motions']]
                  if args.route in FLIGHT_ROUTES else ['measure-reverse-0'])
        expected = [(name, i) for name in phases for i in range(5)]
        clean = (data['completed'] and meta['profileRemoved'] and not meta['runnerExit'] and not meta['errors']
                 and data['cleanup'] == {'cpu': 0, 'gpu': 0, 'core': True, 'requests': 0})
        passed = (clean and [(s['phase'], s['index']) for s in samples] == expected and
                  all(s['rootPixels'] > 0 and not s['missingRootPixels'] and not s['wrongSourcePixels'] for s in samples)
                  and all(c['sameView'] and c['sameTopology'] and not c['missingPixels'] and
                          (args.group == 'T' or c['pixels']['matched']) for c in terminal.values()))
        result = dict(run=folder.name, release=meta['release'], inputs=meta['inputsSha256'],
                      harness=meta['harnessSha256'], passed=passed, clean=clean, samples=samples, terminal=terminal)
        (probe / 'report.json').write_text(json.dumps(result, indent=2) + '\n')
        print(probe / 'report.json', flush=True)
        if not passed:
            raise ValueError('Flight coverage, source, terminal reference or cleanup check failed')


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    verify(*benchmark.arguments())
