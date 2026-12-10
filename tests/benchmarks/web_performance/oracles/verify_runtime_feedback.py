"""Run an untimed W3 hardware cross-check on the submitted Web SDK textures."""
import argparse
import fcntl
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import run as benchmark
from matrix_report import managed_memory
from working_set import LEGACY_DESKTOP_BUDGET_BYTES


def verify(parser, args):
    output = benchmark.OUTPUT
    subprocess.run(['mountpoint', '-q', output], check=True)
    next(output.iterdir())
    with (output / '.web-performance.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        probe = Path(tempfile.mkdtemp(prefix='runtime-feedback-', dir=output))
        site = probe / 'fixture'
        subprocess.run(['node', HERE/'feedback_fixture.js', args.geometry_dir, args.reference, site], check=True)
        fixture = json.loads((site/'fixture.json').read_text())
        ref = fixture['reference']
        expected = {}
        for draw in fixture['draws']:
            for q in range(4):
                key = f"{draw['key']}/{q}"
                if key in ref['anchorErrors']:
                    expected[key] = dict(level=draw['level'], anchor=draw['anchors'][q],
                                         rect=draw['rects'][q], error=ref['anchorErrors'][key])
        if set(expected) != set(ref['visibleKeys']):
            raise ValueError('Fixture lacks independent error measurements for visible quadrants')
        settings = dict(quadrants=expected, witnesses=[row['maxPixel'] for row in ref['limited']],
                        topologySha256=ref['topologySha256'], target=fixture['target'])
        harness = probe/'web_performance'
        harness.mkdir()
        for path in benchmark.HERE.iterdir():
            if path.suffix in ('.js', '.py'):
                shutil.copyfile(path, harness/path.name)
        browser = harness/'browser.js'
        entry = '  const binding = sdk.viewer.bindInteraction('
        source = browser.read_text()
        if source.count(entry) != 1:
            raise ValueError('Could not locate the benchmark scene before interaction')
        browser.write_text(source.replace(entry, '  window.observeImageryFeedback(scene)\n' + entry))
        (probe/'navigation').mkdir()
        shutil.copyfile(benchmark.HERE.parent/'navigation/scenarios.js', probe/'navigation/scenarios.js')
        with (harness/'coverage.js').open('a') as stream:
            stream.write('\n' + (HERE/'runtime_feedback.js').read_text())
            stream.write('\ninstallRuntimeFeedback(' + json.dumps(settings, separators=(',', ':')) + ')\n')
        benchmark.HERE = harness
        benchmark.LOADED_HARNESS = benchmark.harness_digest()
        args.route, args.group, args.source = 'W3', 'I', ref['source']
        args.acquire = args.headed = args.native_wheel = args.record_geometry = args.record_colors = args.profile_actions = False
        args.wheel_default = args.wheel_phase_ms = None
        args.rtt_ms = args.kbps = 0
        args.variant, args.cache = 'standard', 'cold'
        before = set(output.glob('performance-W3-I-*'))
        benchmark.run(parser, args)
        run_dir, = set(output.glob('performance-W3-I-*')) - before
        measured = json.loads((run_dir/'measurements.json').read_text())
        run = json.loads((run_dir/'run.json').read_text())
        checks = json.loads((run_dir/'reference.json').read_text())[ref['phase']]
        observed = measured['masks'][ref['phase']]['runtimeFeedback']
        phase = next(p for p in measured['phases'] if p['name'] == ref['phase'])
        memory = managed_memory(phase, run.get('desktopBudgetBytes', LEGACY_DESKTOP_BUDGET_BYTES))
        cleanup = measured.get('cleanup')
        if (not measured['completed'] or run['runnerExit'] or not run['profileRemoved'] or run['errors'] or
                cleanup != {'cpu': 0, 'gpu': 0, 'requests': 0, 'core': True} or
                not memory['verified'] or not phase['stable'] or not checks['sameView'] or
                not checks['sameTopology'] or checks['missingPixels'] or
                phase['topology']['sha256'] != ref['topologySha256'] or
                not observed['maxPixelError'] <= observed['declaredPixelError'] <= fixture['target']):
            raise SystemExit(f'Runtime or geometric reference validation failed in {run_dir}')
        result = dict(run=run_dir.name, reference=args.reference.name, checks=checks, cleanup=cleanup,
                      managedMemory=memory, **observed)
        (probe/'report.json').write_text(json.dumps(result, indent=2) + '\n')
        print(probe/'report.json', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('inputs', 'release', 'geometry-dir', 'reference'):
        parser.add_argument('--' + key, type=Path, required=True)
    parser.add_argument('--execution', choices=['worker', 'direct'], default='worker')
    parser.add_argument('--browser', default=os.getenv('WEB_SDK_BROWSER_BIN'), required=not os.getenv('WEB_SDK_BROWSER_BIN'))
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    verify(parser, parser.parse_args())
