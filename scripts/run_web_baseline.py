#!/usr/bin/env python3
"""Run the offline calibration or three whole alternating A/B pairs on a workstation.

Invoke via scripts/with_public_output.sh python3 -B scripts/run_web_baseline.py
--output viewer_verify_output/<dedicated-directory> calibrate
Use first-a to collect the first A after calibration, pairs --candidate B.json
to finish the measurements and score --candidate B.json to join static evidence.
If the common GL test harness changed after calibration, run refresh-pixels
before first-a to repeat the A pixel checks with the final harness. Only the
helper SHA and the generation time may change in the second freeze document.
Use --recapture-missing-screen to predeclare a single whole-profile repeat for
HAL validation conflicts. This option cannot retry a measured performance miss.
Inputs are read-only. No server at 18766 and no online tile services are used.

A candidate JSON points to site, release (verified SDK), product, modes,
frozen_product and mercator. The last four paths can be provided at scoring time.
Relative paths resolve from the JSON's parent. A custom --reference JSON can
point to another copy of the original signed A inputs and its source checkout.
A complete invocation prints the exact output paths. Re-enter with --resume
only between completed jobs. An aborted or inconsistent job is never replaced.
"""
import argparse
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys

import web_baseline_gate as gate


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'viewer_verify_output'
LIGHT = ROOT.parent / 'terra-sdk-lightweight'
CAPTURES = LIGHT / 'viewer_verify_output'
BACKUP = OUTPUT / 'workstation_web/deployment-public-20261226/previous'
REFERENCE = dict(source=LIGHT, release=BACKUP / 'verified-release', site=BACKUP / 'site',
                 product=CAPTURES / 'web-product-83l8209b', modes=CAPTURES / 'web-product-z3srdtvn',
                 frozen_product=CAPTURES / 'web-product-z2ggwuvz')
PROFILES = {'frozen_fast': 'frozen-fast', 'frozen_realistic': 'frozen-realistic',
            'fast': 'extended-fast', 'realistic': 'extended-realistic'}
DRIVERS = ('scripts/run_chromium_evidence.js', 'scripts/verify_web_ux_benchmark.py',
           'tests/web_sdk/ux_streaming_driver.js', 'tests/web_sdk/ux_streaming_common.js',
           'tests/web_sdk/ux_tile_trace.js', 'tests/web_sdk/lightweight_b2_trace_driver.js',
           'tests/web_sdk/lightweight_b2_test.js', 'tests/benchmarks/web_performance/renderer_frames.py')
REQUIRED_STATIC = ('product', 'modes', 'frozen_product')
BASELINE_PAIRS = 3


def check(test, message):
    if not test:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text())


def retain(path, record):
    """Keep pinned inputs and descriptors immutable across resumes."""
    encoded = json.dumps(record, indent=2, default=str, sort_keys=True) + '\n'
    if path.exists():
        check(path.read_text() == encoded, f'Changed inputs: {path}')
    else:
        with path.open('x') as stream:
            stream.write(encoded)


def verify_pixel_refresh(original, updated):
    check(original.get('schema') == updated.get('schema') == gate.FREEZE, 'Invalid calibration')
    check(original['frozenAtNs'] < updated['frozenAtNs'], 'Refreshed calibration out of order')
    expected = dict(original, frozenAtNs=updated['frozenAtNs'],
                    environment=dict(original['environment'], pixelHelpers=updated['environment']['pixelHelpers']))
    check(expected == updated, 'Rechecking pixels changed the frozen calibration or timing inputs')


def resolve_inputs(path):
    return {k: (path.parent / v).resolve() for k, v in read(path).items()}


def profiles(folder, recapture):
    selected = dict(PROFILES)
    previous = {}
    for key, name in PROFILES.items():
        repeat = name + '-recapture'
        if (folder / repeat).exists():
            check(recapture, 'Repeated measurement not declared')
            gate.verify_recapture(folder / name / 'report.json', folder / repeat / 'report.json', key)
            selected[key] = repeat
            previous[key] = name
    return dict(selected, recaptures=previous)


def validate_site(inputs, baseline):
    release = inputs['release']
    doc = read(release / 'manifest.json')
    identity = doc['id']
    check((identity == gate.BASE) == baseline, f'Incorrect release: {identity}')
    site = inputs['site']
    metadata = read(site / 'assets/release.json')
    check(metadata['runtime']['id'] == identity, 'Site and SDK have different IDs')
    check(gate.digest(site / metadata['web'].lstrip('/')) == metadata['webSha256'], 'Stale Web archive')
    check(not baseline or metadata['webSha256'] == gate.BASE_DOWNLOAD, 'Unrecognized A download')
    for name in gate.strict.ASSETS:
        check(gate.digest(site / 'assets' / name) == gate.digest(release / 'web' / name)
              == doc['files']['web/' + name], f'Mixed Web assets: {name}')
    return identity


def prepare_host(output, cpu_count):
    cpus = set(range(cpu_count))
    check(cpus and cpus <= os.sched_getaffinity(0), 'Unavailable CPU set')
    os.sched_setaffinity(0, cpus)
    browser = output / 'host_vulkan_chrome.sh'
    template = (OUTPUT / browser.name).read_text()
    token = '/usr/bin/docker run --rm --init '
    check(template.count(token) == 1, 'Unknown workstation Chromium launcher')
    mask = '0-' + str(cpu_count - 1)
    pinned = template.replace(token, '/usr/bin/docker run --cpuset-cpus ' + mask + ' --rm --init ')
    if not browser.exists():
        with browser.open('x') as stream:
            stream.write(pinned)
        browser.chmod(0o755)
    check(browser.read_text() == pinned, 'Chromium launcher changed')
    # A normal build may replace these while the GPU is handed to the next
    # task. Keep exactly the same binaries for the control and candidate.
    binary = output / 'native'
    terrain = ('terra_terrain_service', 'terra_web_fixture_repository')
    if not binary.exists():
        binary.mkdir()
        for name in terrain:
            shutil.copy(ROOT / 'workspace_old/build/cmake' / name, binary / name)
    descriptor = dict(cpuSet=mask, chromiumLauncher=gate.digest(browser), tileTrace=True,
                      browserVersion='Chromium 155', trajectory='UX v1 and Beijing oblique flight B2',
                      cache='new tmpfs profile per UX case or B2 flight', qualityPx=1.25,
                      dataset=gate.strict.fixture_descriptor(True)['terrain200Id'],
                      drivers={name: gate.digest(ROOT / name) for name in DRIVERS},
                      terrain={name: gate.digest(binary / name) for name in terrain})
    retain(output / 'host.json', descriptor)
    return browser, descriptor


def execute(command, log, env):
    with log.open('x') as stream:
        proc = subprocess.Popen(command, cwd=ROOT, env=env, stdout=stream, stderr=subprocess.STDOUT)
        try:
            return proc.wait()
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=45)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


class Campaign:
    def __init__(self, args):
        self.output = args.output
        self.resume = args.resume
        self.recapture = args.recapture_missing_screen
        self.port = args.port
        self.cpu_count = args.cpu_count
        self.browser, self.host = prepare_host(self.output, args.cpu_count)
        self.reference = resolve_inputs(args.reference) if args.reference else REFERENCE
        self.candidate = resolve_inputs(args.candidate) if args.candidate else None
        self.env = {k:v for k, v in os.environ.items() if not k.startswith((
            'TERRA_UX_', 'TERRA_PROFILE_', 'TERRA_TRACE_', 'LIGHTWEIGHT_', 'WEB_SDK_'))}
        self.env.update(WEB_SDK_BROWSER_BIN=str(self.browser), TERRA_UX_TRACE_TILES='1', PYTHONDONTWRITEBYTECODE='1')

    def event(self, *fields):
        line = ' '.join((datetime.now(timezone.utc).isoformat(), *map(str, fields)))
        print(line, flush=True)
        with (self.output / 'events.log').open('a') as stream:
            stream.write(line + '\n')

    def step(self, folder, stage, commands, extra, identity):
        report = folder / stage / 'report.json'
        exit_file = folder / (stage + '.exit')
        log = folder / (stage + '.log')
        if self.resume and exit_file.exists():
            self.event('resume', folder.name, stage)
            code = int(exit_file.read_text())
        else:
            check(not (folder / stage).exists() and not exit_file.exists(), f'Existing run: {folder}/{stage}')
            check(shutil.disk_usage(self.output).free > 3 * 1024**3, 'Disk headroom below 3 GiB')
            self.event('begin', folder.name, stage, identity)
            code = execute(commands, log, dict(self.env, **extra))
            with exit_file.open('x') as stream:
                stream.write(str(code) + '\n')
            self.event('end', folder.name, stage, code)
        check(code in (0, 1) and report.is_file(), f'Incomplete {stage}, see {log}')
        data = read(report)
        check(data['release']['id'] == identity, f'Wrong runtime in {stage}')
        if stage.removesuffix('-recapture') in PROFILES.values():
            check(data['browser'] == str(self.browser) and data['nativeExit'] == 0 and data['fixtureServerClosed']
                  and data['harnessPassed'] and all(c.get('tiles') and c['profileRemoved']
                  and c['cleanup'] == gate.strict.ZERO and c['runnerExit'] == 0 for c in data['cases'].values()),
                  f'Invalid UX run or cleanup: {report}')
        else:
            check(data['cleanup'] and all(data['processCleanup'].values()), f'Incomplete GL cleanup: {report}')
        return data

    def gl(self, folder, stage, inputs, identity):
        extra = dict(LIGHTWEIGHT_TEST_RELEASE=str(inputs['release']), LIGHTWEIGHT_OUTPUT_DIR=str(folder / stage),
                     LIGHTWEIGHT_TEST_PORT=str(self.port), LIGHTWEIGHT_TEST_TIMEOUT='200')
        source = str(inputs.get('source', ROOT))
        if stage == 'pixels':
            extra.update(LIGHTWEIGHT_SURFACE_HEADED='1', LIGHTWEIGHT_PIXEL_RELEASE_SOURCE=source)
        else:
            extra.update(LIGHTWEIGHT_B2_RELEASE_SOURCE=source, LIGHTWEIGHT_B2_HEADED='1', LIGHTWEIGHT_B2_RENDERER_TRACE='1',
                         LIGHTWEIGHT_FROZEN_NAVIGATION=str(CAPTURES / 'baseline/20261126-b1-navigation-oblique'),
                         LIGHTWEIGHT_B2_RECORDS=str(CAPTURES / 'candidate-b2.pcZIZo/suite/records.json'))
        return self.step(folder, stage, ['bash', 'scripts/verify_lightweight_surface.sh'], extra, identity)

    def measure(self, label, baseline, score_only=False):
        inputs = self.reference if baseline else self.candidate
        check(inputs is not None, 'Supply --candidate B.json')
        role = 'A' if baseline else 'B'
        identity = validate_site(inputs, baseline)
        retain(self.output / (role + '.json'), dict(id=identity, release=inputs['release'], site=inputs['site']))
        refresh = baseline and not label.startswith('aa') and (self.output / 'pair-freeze.json').is_file()
        common = self.output / ('A-compare' if refresh else role)
        folder = self.output / label
        if not score_only:
            common.mkdir(exist_ok=True)
            folder.mkdir(exist_ok=self.resume)
            if not (common / 'pixels').exists():
                self.gl(common, 'pixels', inputs, identity)
            gate.gl_report(common / 'pixels/report.json', identity, inputs['release'] / 'web')
            for key, stage in PROFILES.items():
                fixture, profile = stage.split('-')
                command = [sys.executable, '-B', 'scripts/verify_web_ux_benchmark.py', '--site', inputs['site'],
                           '--native-bin', self.output / 'native',
                           '--execution', 'both', '--terrain-fixture', fixture, '--network-profile', profile,
                           '--browser', self.browser, '--output-dir', folder / stage]
                first = self.step(folder, stage, command, {}, identity)
                conflict = self.recapture and gate.missing_screen(first, key)
                if conflict:
                    repeat = stage + '-recapture'
                    self.event('missing-screen', label, key, conflict['reason'])
                    self.step(folder, repeat, [*command[:-1], folder / repeat], {}, identity)
                    gate.verify_recapture(folder / stage / 'report.json', folder / repeat / 'report.json', key)
            for index in range(1, 4):
                self.gl(folder, f'trace{index}', inputs, identity)
            prepare_host(self.output, self.cpu_count)
        if baseline or score_only:
            sample = read(folder / 'extended-fast/report.json')
            case = sample['cases']['ux-startup-cold-worker']
            graphics = case['graphics']
            check('Chrome/155.' in graphics['userAgent'], 'Unexpected Chromium version')
            environment = dict(self.host, viewport=case['viewport'], gpu=graphics['renderer'],
                               devicePixelRatio=graphics['devicePixelRatio'])
            static = {name: inputs[name] for name in REQUIRED_STATIC}
            if not baseline:
                static['mercator'] = inputs['mercator']
            retain(folder / 'run.json', dict(release=inputs['release'], pixels=common / 'pixels',
                                             b2=[f'trace{i}' for i in range(1, 4)], environment=environment,
                                             **static, **profiles(folder, self.recapture)))
        self.event('measured' if not score_only else 'bound', label, identity)
        return str(folder.relative_to(self.output) / 'run.json')

    def report(self, option, spec, name, result):
        retain(self.output / name, spec)
        log = self.output / result
        code = execute([sys.executable, '-B', 'scripts/report_web_candidate.py', option, self.output / name], log, self.env)
        self.event(option, code, log)
        return code

    def recover_calibration(self, failure):
        """Keep the original failed freeze. Join only explicitly logged replacement profiles."""
        check(self.recapture and 'incomplete' in failure and not (self.output / 'ab.json').exists(),
              'Only incomplete calibration evidence can be recovered before comparison')
        spec = read(self.output / 'aa.json')
        names = []
        replaced = 0
        for name in spec['runs']:
            base = self.output / name
            original = read(base)
            check(not original.get('recaptures'), 'Only one retry per missing observation')
            selected = profiles(base.parent, True)
            replaced += len(selected['recaptures'])
            updated = base.with_name('recovered-run.json')
            retain(updated, dict(original, **selected))
            names.append(str(updated.relative_to(self.output)))
        check(replaced, 'No measured replacement profiles')
        return self.report('--freeze-baseline', dict(spec, runs=names), 'recovered-aa.json', 'recovered-freeze.json')

    def refresh_pixels(self, frozen, config):
        """Rerun original signed A through the normal GL gate before starting A/B."""
        check(not (self.output / 'ab.json').exists() and not any(self.output.glob('pair*-?')),
              'Cannot change pixel evidence after starting the comparison')
        folder = self.output / 'A-compare'
        folder.mkdir()
        self.gl(folder, 'pixels', self.reference, validate_site(self.reference, True))
        spec = read(self.output / config)
        names = []
        for name in spec['runs']:
            base = self.output / name
            updated = base.with_name('paired-run.json')
            retain(updated, dict(read(base), pixels=folder / 'pixels'))
            names.append(str(updated.relative_to(self.output)))
        code = self.report('--freeze-baseline', dict(spec, runs=names), 'paired-aa.json', 'pair-freeze.json')
        if code == 0:
            verify_pixel_refresh(frozen, read(self.output / 'pair-freeze.json'))
        return code

    def run(self, phase):
        lock = self.output / 'freeze.json'
        if phase == 'calibrate':
            check(not lock.exists(), 'Calibration already recorded')
            paths = [self.measure(f'aa{i}', True) for i in range(1, 4)]
            return self.report('--freeze-baseline', dict(runs=paths, pairCount=BASELINE_PAIRS), 'aa.json', lock.name)
        frozen = read(lock)
        config = 'aa.json'
        if phase == 'recover-aa':
            return self.recover_calibration(frozen)
        if (self.output / 'recovered-freeze.json').exists():
            lock = self.output / 'recovered-freeze.json'
            frozen = read(lock)
            config = 'recovered-aa.json'
        check(frozen.get('schema') == gate.FREEZE and frozen['pairCount'] == BASELINE_PAIRS
              and frozen['baseline'] == gate.BASE, 'Calibration is absent or failed')
        if phase == 'refresh-pixels':
            return self.refresh_pixels(frozen, config)
        if (self.output / 'pair-freeze.json').exists():
            lock = self.output / 'pair-freeze.json'
            verify_pixel_refresh(frozen, read(lock))
        # Commit to this exact freeze, order and sample count before the first
        # post-calibration run. Score-only never creates a plan retroactively.
        pairs = [[f'pair{i}-a/run.json', f'pair{i}-b/run.json'] for i in range(1, BASELINE_PAIRS + 1)]
        spec = dict(freeze=lock.name, freezeSha256=gate.digest(lock), pairs=pairs,
                    recapturePolicy='one-full-profile-on-hal-validating' if self.recapture else 'none')
        if phase == 'score':
            check((self.output / 'ab.json').is_file(), 'Missing predeclared pairs')
        retain(self.output / 'ab.json', spec)
        if phase == 'first-a':
            self.measure('pair1-a', True)
            return 0
        check(self.candidate, 'Candidate inputs required')
        scoring = phase == 'score'
        for i in range(1, BASELINE_PAIRS + 1):
            self.measure(f'pair{i}-a', True, scoring)
            self.measure(f'pair{i}-b', False, scoring)
        if not scoring:
            self.event('Ready for score with full candidate inputs')
            return 0
        return self.report('--baseline-gate', spec, 'ab.json', 'gate.json')


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('phase', choices=('calibrate', 'recover-aa', 'refresh-pixels', 'first-a', 'pairs', 'score'))
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--reference', type=Path)
    parser.add_argument('--candidate', type=Path)
    parser.add_argument('--resume', action='store_true')
    parser.add_argument('--recapture-missing-screen', action='store_true')
    parser.add_argument('--cpu-count', type=int, default=12)
    parser.add_argument('--port', type=int, default=18785)
    args = parser.parse_args()
    args.output = args.output.resolve()
    subprocess.run(['mountpoint', '-q', OUTPUT], check=True)
    subprocess.run(['mountpoint', '-q', CAPTURES], check=True)
    next(OUTPUT.iterdir(), None)
    next(CAPTURES.iterdir(), None)
    check(args.output.parent == OUTPUT and args.output.name.startswith('p1-'), 'Use a dedicated viewer_verify_output/p1-* directory')
    check(1024 <= args.port < 65536 and args.port != 18766, 'Expected a temporary fixture port')
    args.output.mkdir(exist_ok=True)

    def interrupt(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM, interrupt)
    with (args.output / '.campaign.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return Campaign(args).run(args.phase)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (ValueError, OSError, KeyError, gate.Failure) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1 if isinstance(exc, gate.Failure) else 2)
