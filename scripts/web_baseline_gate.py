"""Daily regression evidence. Strict release data and exit rules remain independent.

Use --freeze-baseline AA.json > freeze.json before measuring B.
AA.json contains "runs" (at least three A run files) and "pairCount" (>=3).
Use --baseline-gate AB.json with "freeze", "freezeSha256" and "pairs" (ordered
lists of two run filenames, A then B). Paths are relative to the containing file.

Each run has the report paths release, product, modes, pixels, fast, realistic,
frozen_product, frozen_fast, frozen_realistic and b2 (three paths). Candidates
also require mercator. Live and deployed are optional. Include environment with
browserVersion, gpu, viewport [width,height], devicePixelRatio, qualityPx (1.25),
trajectory, dataset and cache. Keep raw reports on the original measurement volume.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
from statistics import median
import sys
import time
from types import SimpleNamespace

if __package__:
    from . import report_web_candidate as strict
else:
    import report_web_candidate as strict


BASE = strict.BASELINE_ID
BASE_DOWNLOAD = '4e447ad2157f33e5a880e269b8946b65a775d892729adec4d6e143607966973f'
BASE_DRIVER = 'eb8c78c3499ab2167a3a713cb1aa51930a1cac876341dfddf538abaf5e5a2501'
OFFLINE = ('product', 'modes', 'fast', 'realistic', 'frozen_product', 'frozen_fast', 'frozen_realistic')
FREEZE = 'terra.web-baseline-freeze.v1'
RESULT = 'terra.web-baseline-gate.v1'
check = strict.check


class Failure(Exception):
    """A measured hard failure, distinct from incomplete or incomparable data."""


def require(valid, message):
    if not valid:
        raise Failure(message)


def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()


def measured(value):
    return type(value) in (int, float) and math.isfinite(value) and value >= 0


def pixels(rows, baseline):
    """Original 78 named GL cases. Also require the new nearest-slope check per context."""
    expected = set()
    for gl in ('webgl', 'webgl2'):
        for geometry in ('quad', 'thin', 'explicit-uv'):
            for delta in (0, 1, 8, 9, 20, 28):
                for mip in ((False, True) if gl == 'webgl2' else (False,)):
                    expected.add((gl, geometry, delta, mip))
            for fade in (0, .5, 1):
                expected.add((gl, geometry, 'children', fade))
        for kind in ('first-subtile-transform', 'closed-cut-gpu-handoff', 'log-depth'):
            expected.add((gl, kind))
        if not baseline:
            expected.add((gl, 'pick-occluded-slope'))
    for row in rows:
        gl, kind = row['type'], row.get('kind')
        if kind == 'children':
            item = (gl, row['geometry'], kind, row['fade'])
        elif kind:
            item = (gl, kind)
        else:
            item = (gl, row['geometry'], row['delta'], row['minified'])
            require(measured(row['maximumError']) and row['maximumError'] <= 2,
                    f'Pixel error outside tolerance for {item}')
        check(item in expected, f'Unexpected or repeated pixel case {item}')
        expected.remove(item)
    check(not expected, 'Missing pixel cases ' + str(sorted(map(str, expected))))


def mercator_rows(rows):
    """Check the same-package control and every high-latitude camera before accepting savings."""
    check([r['trigger'] for r in rows] == ['off', 4, 3], 'Incomplete Mercator optimization comparison')
    control = rows[0]
    expected = [(sign * lat, tilt, heading, distance * factor)
                for sign in (1, -1) for lat, distance in ((75, 360000), (80, 260000), (85, 180000))
                for tilt, heading, factor in ((0, 0, 1), (78, 0, 1), (78, 90, 1), (0, 0, 2), (0, 0, 1))]
    for row in rows:
        frames = row['frames']
        check(len(frames) == len(expected) and row['textureCache'] == row['resolverCache'] == 'cold'
              and row['testContext'] == 'WebGL2 desktop Worker', 'Missing Mercator frames or different setup')
        poses = [(f['lat'], f['tilt'], f['heading'], f['distance']) for f in frames]
        check(poses == expected, 'Changed Mercator camera path')
        require(all(f['measured'] and not f['limits'] and measured(f['error']) and f['error'] <= 1.25
                    and f['changedCoverage'] == 0 and measured(f['maxDelta']) and f['maxDelta'] <= 8 for f in frames),
                'Mercator optimization lost quality or coverage')
        check(row['maxError'] == max(f['error'] for f in frames)
              and row['p95Draws'] == sorted(f['draws'] for f in frames)[math.ceil(.95 * len(frames)) - 1]
              and row['parentViews'] == sum(f['parentSavings'] for f in frames),
              'Inconsistent Mercator measurements')
        if row is control:
            check(row['parentViews'] == 0, 'Mercator control already uses parent optimization')
        else:
            require(row['parentViews'] > 0 and row['p95Draws'] < control['p95Draws']
                    and row['requests'] < control['requests'] and row['peakTextureBytes'] <= control['peakTextureBytes']
                    and row['reverseLevelChanges'] == 0, 'Mercator parent selection regressed')


def gl_report(path, identity, web, *, mercator=False):
    report = strict.read(path)
    site = path.parent / 'site'
    check(strict.runtime_id(report) == identity and report['release'] == strict.read(site / 'candidate.json'),
          f'Mismatched GL release in {path}')
    require(report['cleanup'] and not report.get('cleanupError') and all(report['processCleanup'][key]
            for key in ('browserStopped', 'profileRemoved', 'fixtureServerStopped')), f'GL cleanup failed in {path}')
    require(report['status'] == 'passed' and report['runnerExitCode'] == 0, f'GL test failed in {path}')
    baseline = identity == BASE
    driver = 'lightweight_mercator_test.js' if mercator else 'lightweight_surface_test.js'
    check(digest(site / 'test.js') == (BASE_DRIVER if baseline else digest(strict.ROOT / 'tests/web_sdk' / driver)),
          f'GL driver mismatch in {path}')
    browser = (web / 'terra_browser_bundle.js').read_bytes()
    if mercator:
        check(report['schema'] == 'terra.public-mercator.v1' and
              (site / 'sdk.js').read_bytes().startswith(browser + b'\n;') and
              (site / 'public-worker.js').read_bytes() == (web / 'terra_worker.js').read_bytes() and
              (site / 'terra_batch.wasm').read_bytes() == (web / 'terra_sdk.wasm').read_bytes(), 'Mixed Mercator assets')
        check(sorted(c['type'] for c in report['cases']) == ['webgl', 'webgl2'], 'Missing Mercator context')
        mercator_rows(report['rowSweep'])
        for case in report['cases']:
            labels = {'north', 'polar', 'antimeridian', 'quadkey', 'no-tile'}
            if case['type'] == 'webgl2':
                labels.add('polar-seam')
            check(labels <= {v['label'] for v in case['views']}, 'Incomplete Mercator views')
            require(all(v['checked'] >= 12 and measured(v['maxDifference']) and v['maxDifference'] <= 4
                        and v['coherence']['coherent'] for v in case['views']), 'Mercator sampling or coverage failure')
    else:
        names = ('sdk.js', 'pixel-sdk.js', 'test.js', 'index.html')
        check(report['schema'] == 'terra.lightweight-surface.v1' and
              report['pixelInputs'] == {name: digest(site / name) for name in names}, 'Pixel input hash mismatch')
        hook = (rb'global\.TerraWebSdk\.lightweightSurface\.createSurfaceProgram=r\(\d+\)\.createSurfaceProgram;'
                rb'global\.TerraWebSdk\.renderHAL=r\(\d+\);global\.packagedSdk=\{')
        original, count = re.subn(hook, b'global.TerraWebSdk={', (site / 'pixel-sdk.js').read_bytes())
        check(count == 1 and original == browser and b'<script src="pixel-sdk.js"></script>' in
              (site / 'index.html').read_bytes(), 'Pixel test did not use the candidate bundle')
        pixels(report['cases'], baseline)
    return report


def online_cleanup(live, deployed):
    if live is not None:
        state = live.get('postUpstreamState') or {}
        require(live.get('onlineCleanupPassed') and state.get('serviceActive') and state.get('upstreamSockets') == [],
                'Online UX cleanup unproven')
    if deployed is not None:
        require(deployed.get('serviceActive') and deployed.get('upstreamSockets') == []
                and all(c.get('profileRemoved') and c.get('cleanup') == strict.ZERO for c in deployed.get('cases', {}).values()),
                'Deployment cleanup unproven')


def ux_metrics(report, profile, metrics):
    """Only named latency targets can be considered for relative timing."""
    fast = profile.endswith('fast')
    limits = dict(ttfpMs=1200, ttfiMs=500, maxVisualFreezeMs=500, horizonFirstDetailMs=800,
                  inputToSubmitP95Ms=16.7, warmRetiltInputP95Ms=16.7, warmOrbitInputP95Ms=16.7, maximumAtomicMs=2.5)
    for name, case in report['cases'].items():
        for gate in case['gates']:
            key = gate['id']
            label = f'{profile}/{name}/{key}'
            if key not in strict.CURRENT_GATES[case['scenario']]:
                require(gate['passed'], 'Failed hard check ' + label)
                continue
            field = key.rsplit('.', 1)[1]
            limit = limits.get(field)
            if key == 'startup.ttfiMs':
                limit = 2000
            if field == 'ttTargetMs':
                limit = {'ux-startup-cold': 2500 if fast else 4000, 'ux-zoom-deep': 1500 if fast else 2500,
                         'ux-tilt-horizon': 1800 if fast else 3000}[case['scenario']]
            if limit is None:
                require(gate['passed'], 'Failed hard check ' + label)
                continue
            value = gate['observed']
            check(measured(value) and gate['threshold'] == f'<= {limit} ms' and gate['passed'] is (value <= limit),
                  'Inconsistent timing ' + label)
            if field in ('ttfpMs', 'ttfiMs'):
                phase = next((phase for phase, prefix, _ in strict.PHASES[case['scenario']] if key.startswith(prefix + '.')), '')
                raw = case['metrics'][phase] if phase else case['metrics']
                check(value == raw[field], 'Timing differs from measurement ' + label)
            metrics[label] = (value, limit)


def missing_screen(report, profile):
    """Only a missing readback while the HAL validates permits one full-profile repeat."""
    result = strict.ux_results(report, profile.removeprefix('frozen_'))
    if not result['missingOnlyForeground'] or not result['m3Lru']['passed']:
        return None
    unavailable = {key: row['foreground1500'].get('unavailable')
                   for key, row in result['timings'].items()
                   if 'foreground1500' in row and row['foreground1500']['evidence'] != 'sameScreen'}
    if not unavailable or not set(unavailable.values()) <= {'hal_validating', 'hal_validating_race'}:
        return None
    metrics = {}
    ux_metrics(report, profile, metrics)  # all original non-timing gates must pass
    return dict(reason=unavailable, firstTimings=metrics, firstFailures=result['failures'],
                firstCasesPassed=result['casesPassed'], firstGatesPassed=result['gatesPassed'])


def verify_recapture(first, second, profile):
    original, repeat = strict.read(first), strict.read(second)
    record = missing_screen(original, profile)
    check(record is not None, 'Original capture was ineligible for a repeat')
    check(second == first.parent.with_name(first.parent.name + '-recapture') / first.name,
          'Expected a single adjacent whole-profile repeat')
    check(first.stat().st_mtime_ns < second.stat().st_mtime_ns, 'Repeated profile must follow its original')
    fixed = ('networkProfile', 'networkConfig', 'fixtureId', 'terrainFixture', 'browser', 'headed',
             'release', 'site', 'localGateway', 'prefixClosed')
    check(all(original[k] == repeat[k] for k in fixed) and original['cases'].keys() == repeat['cases'].keys(),
          'Different replay settings for repeated profile')
    check(all(c['graphics'] == repeat['cases'][key]['graphics'] and c['viewport'] == repeat['cases'][key]['viewport']
              for key, c in original['cases'].items()), 'Different graphics environment for repeated profile')
    score = strict.ux_results(repeat, profile.removeprefix('frozen_'))
    check(score['foreground1500Complete'], 'The repeated profile still lacks the screen readback')
    metrics = {}
    ux_metrics(repeat, profile, metrics)
    check(metrics.keys() == record['firstTimings'].keys(), 'Different metric set for repeated profile')
    return dict(record, first=str(first), second=str(second), firstSha256=digest(first), secondSha256=digest(second),
                firstRecordedAtNs=first.stat().st_mtime_ns, repeatedTimings=metrics, repeatedFailures=score['failures'],
                repeatedCasesPassed=score['casesPassed'], repeatedGatesPassed=score['gatesPassed'])


def b2_metrics(run, metrics):
    page_passed = all(c['accepted'] for c in run['cases'])
    trace_passed = all(row['accepted'] for row in run['rendererFrameBudget'].values())
    require(not run.get('error') and not run.get('cleanupError') and
            run['runnerExitCode'] == (0 if page_passed else 1) and
            run['status'] == ('passed' if page_passed and trace_passed else 'failed') and
            run['rendererFrameBudgetStatus'] == ('passed' if trace_passed else 'failed'),
            'Unexplained B2 failure')
    for case in run['cases']:
        mode = case['execution']
        limit = 12 if mode == 'direct' else 8
        after = [p['stableFromMs'] for p in case['phases'] if p['name'] == 'after-flight']
        require(after and all(measured(v) and v <= 1500 for v in after), 'B2 did not settle within 1.5 s')
        require(case['coveredOnce'] and case['blankSamples'] == 0 and not case.get('error'), 'B2 coverage failure')
        require(case['submit']['count'] > 0 and case['submit']['p95Ms'] <= limit and case['frame']['p95Ms'] <= limit
                and case['frame']['p99Ms'] <= 12 and case['frame']['over50Ms'] == case['interval']['over50Ms'] == 0,
                'B2 frame or submit failure')
        flights = case['flightTimings']
        check(len(flights) == len(after), 'Incomplete B2 flight timings')
        for flight in flights:
            require(all(flight[n]['complete'] for n in ('submit', 'frame', 'continuousInterval'))
                    and flight['submit']['p95Ms'] <= limit and flight['frame']['p95Ms'] <= limit
                    and flight['frame']['p99Ms'] <= 12 and flight['frame']['over50Ms'] ==
                    flight['continuousInterval']['over50Ms'] == 0, 'B2 flight frame or submit failure')
        atomic = case['atomic']
        peak = max(atomic['maximumAtomicMs'], atomic.get('lifetimeMaximumAtomicMs', 0))
        check(measured(peak) and case['accepted'] is (peak <= 2.5), 'Unexplained B2 case failure')
        phases = run['rendererFrameBudget'][mode]['phases']
        check(len(phases) == len(after), 'Missing renderer phases')
        for phase in phases.values():
            require(phase['verifiedSubmissions'] > 0 and phase['longTasks'] == 0 and
                    phase['distribution']['p95'] <= limit, 'B2 renderer P95 or long task failure')
        p99 = max(p['distribution']['p99'] for p in phases.values())
        check(measured(p99) and run['rendererFrameBudget'][mode]['accepted'] is (p99 <= 12),
              'Inconsistent B2 renderer P99')
        metrics[f'b2/{mode}/maximumAtomicMs'] = (peak, 2.5)
        metrics[f'b2/{mode}/rendererP99Ms'] = (p99, 12)


def report_path(base, name):
    p = (base / name).resolve(strict=True)
    return p / 'report.json' if p.is_dir() else p


def collect(run_path):
    """Re-read primary evidence. A run descriptor cannot assert a pass."""
    run = strict.read(run_path)
    base = run_path.parent
    files = {key: report_path(base, run[key]) for key in ('pixels', *OFFLINE)}
    for key in ('live', 'deployed'):
        if key in run:
            try:
                files[key] = report_path(base, run[key])
                strict.read(files[key])
            except (OSError, ValueError, TypeError) as error:
                raise Failure(f'{key} cleanup report unavailable') from error
    if 'mercator' in run:
        files['mercator'] = report_path(base, run['mercator'])
    docs = {key: strict.read(path) for key, path in files.items()}
    online_cleanup(docs.get('live'), docs.get('deployed'))
    repeats = {}
    for key, previous in run.get('recaptures', {}).items():
        check(key in ('fast', 'realistic', 'frozen_fast', 'frozen_realistic'), 'Only complete UX profiles may repeat')
        repeats[key] = verify_recapture(report_path(base, previous), files[key], key)
    release = (base / run['release']).resolve(strict=True)
    web = release / 'web'
    identity = strict.read(release, 'manifest.json')['id']
    baseline = identity == BASE
    if baseline:
        check(docs['product']['downloadSha256'] == BASE_DOWNLOAD, 'Unexpected signed Web v1 download')
    for key in ('product', 'modes'):
        require(docs[key]['passed'] and docs[key]['fixtureClosed'] and docs[key]['nativeExit'] == [0, 0],
                key + ' acceptance or cleanup failure')
    for key in ('fast', 'realistic', 'frozen_fast', 'frozen_realistic'):
        report = docs[key]
        require(report['harnessPassed'] and report['fixtureServerClosed'] and report['nativeExit'] == 0 and all(
            c['profileRemoved'] and c['cleanup'] == strict.ZERO and c['runnerExit'] == 0
            for c in report['cases'].values()), key + ' harness or cleanup failure')
    pixel_report = gl_report(files['pixels'], identity, web)
    if not baseline:
        gl_report(files['mercator'], identity, web, mercator=True)
    b2 = [report_path(base, p) for p in run['b2']]
    check(len(b2) == 3, 'Exactly three consecutive B2 runs required')
    flights = [strict.read(p) for p in b2]
    for flight in flights:
        require(flight['cleanup'] and all(flight['processCleanup'][key]
                for key in ('browserStopped', 'profileRemoved', 'fixtureServerStopped')), 'B2 cleanup failed')
    args = SimpleNamespace(release=release, daily=True, live=files.get('live'), deployed=files.get('deployed'),
                           b2=b2, **{k: files[k] for k in OFFLINE})
    summary = strict.summarize(args)
    checks, evidence = summary['checks'], summary['currentCandidate']['evidence']
    check(all(summary['offlineEvidence'].values()) and evidence['b2Inputs'], 'Invalid bundle, B2 order or replay inputs')
    check(evidence['extendedFixture'] and evidence['frozenReference'], 'Missing paired terrain fixture evidence')
    require(all(evidence[k] for k in ('product', 'modes', 'm3OfflineLru')), 'Product, mode, cleanup or M3 cache failure')
    for key in ('live', 'deployed'):
        if key in files:
            require(evidence[key], key + ' evidence or cleanup failure')
    environment = run['environment']
    check(all(environment[k] for k in ('browserVersion', 'gpu', 'trajectory', 'dataset', 'cache'))
          and environment['qualityPx'] == 1.25 and len(environment['viewport']) == 2
          and all(measured(v) and v > 0 for v in [*environment['viewport'], environment['devicePixelRatio']]),
          'Incomplete environment or quality settings')
    renderers = {c['renderer'] for r in flights for c in r['cases']}
    renderers.update(row['renderer'] for row in pixel_report['cases'] if 'renderer' in row)
    ux_rows = [c for key in ('fast', 'realistic', 'frozen_fast', 'frozen_realistic') for c in docs[key]['cases'].values()]
    renderers.update(c['graphics']['renderer'] for c in ux_rows)
    check(all(c['viewport'] == environment['viewport'] and c['graphics']['webgl'] == 2
              and c['graphics'].get('devicePixelRatio', environment['devicePixelRatio']) == environment['devicePixelRatio']
              for c in ux_rows), 'Different viewport, WebGL or device pixel ratio')
    agents = {c['graphics'].get('userAgent') for c in ux_rows}
    check(len(agents) == 1, 'Mixed browser user agents')
    check(renderers == {environment['gpu']}, 'GPU mismatch')
    browsers = {docs[k]['browser'] for k in ('fast', 'realistic', 'frozen_fast', 'frozen_realistic')}
    check(len(browsers) == 1, 'Mixed browser executables')
    environment = dict(environment, browser=browsers.pop(), userAgent=agents.pop(),
                       pixelHelpers=pixel_report['pixelInputs']['sdk.js'], fixtureId=docs['product']['fixtureId'])
    metrics = {}
    original = {}
    for profile in ('fast', 'realistic', 'frozen_fast', 'frozen_realistic'):
        key = profile.removeprefix('frozen_')
        current = key == profile
        score = checks[key] if current else summary['frozenReference'][key]
        require(score['sdkDom']['passed'], profile + ' DOM-to-submit failure')
        if current:
            check(score['currentEvidence'], profile + ' timings or fixture are not comparable')
        ux_metrics(docs[profile], profile, metrics)
        original[profile] = score['failures']
    for index, (p, flight) in enumerate(zip(b2, flights), 1):
        sys.path.insert(0, str(strict.ROOT / 'tests/benchmarks/web_performance'))
        try:
            from renderer_frames import summarize_b2
            check(summarize_b2(p.parent, flight['cases']) == flight['rendererFrameBudget'],
                  'B2 timing does not match recorded renderer tasks')
        finally:
            sys.path.pop(0)
        sample = {}
        b2_metrics(flight, sample)
        metrics.update({f'{k}/round-{index}': v for k, v in sample.items()})
        original[f'b2-{index}'] = dict(accepted=checks[f'b2-{index}']['passed'], timings=sample)
    for key in ('live', 'deployed'):
        if key in files:
            original[key] = checks[key]
    timed = {k: files[k] for k in ('fast', 'realistic', 'frozen_fast', 'frozen_realistic')}
    timed.update({f'b2-{i}': p for i, p in enumerate(b2)})
    return dict(id=identity, environment=environment, metrics=metrics, original=original, recaptures=repeats,
                automatedChecksPassed=summary['currentCandidate']['automatedChecksPassed'],
                pixels=len(pixel_report['cases']), times={k: p.stat().st_mtime_ns for k, p in timed.items()},
                hashes={k: digest(p) for k, p in timed.items()})


def series(runs, *, frozen=None):
    """Check per-profile chronological order and reject replayed input."""
    seen = set()
    prior = {}
    env = frozen['environment'] if frozen else runs[0]['environment']
    for row in runs:
        check(row['environment'] == env, 'Non-comparable environment')
        check(row['hashes'].keys() == row['times'].keys(), 'Missing replay hashes or timestamps')
        for key, repeat in row.get('recaptures', {}).items():
            check(prior.get(key, frozen['frozenAtNs'] if frozen else 0) < repeat['firstRecordedAtNs'] < row['times'][key],
                  'Out-of-order first capture for ' + key)
            check(repeat['firstSha256'] not in seen and row['hashes'][key] == repeat['secondSha256'],
                  'Inconsistent replacement report')
            seen.add(repeat['firstSha256'])
        for key, timestamp in row['times'].items():
            check(timestamp > prior.get(key, frozen['frozenAtNs'] if frozen else 0), 'Out-of-order run for ' + key)
            check(row['hashes'][key] not in seen, 'Duplicate evidence for ' + key)
            seen.add(row['hashes'][key])
        check(row['times']['b2-0'] > prior.get('b2-2', 0), 'Overlapping B2 windows')
        prior = row['times']


def freeze(runs, count, now):
    """The range of independent A/A measurements sets each absolute tolerance."""
    check(len(runs) >= 3 and type(count) is int and count >= 3, 'Need >=3 A/A runs and >=3 planned pairs')
    check(all(r['id'] == BASE and max(r['times'].values()) <= now for r in runs), 'Expected prior signed A runs')
    series(runs)
    keys = set(runs[0]['metrics'])
    check(keys and all(set(r['metrics']) == keys for r in runs), 'A/A metric sets differ')
    limits = {}
    for k in sorted(keys):
        values, thresholds = zip(*(r['metrics'][k] for r in runs))
        check(len(set(thresholds)) == 1 and all(measured(v) for v in values), 'Invalid A/A timing ' + k)
        limits[k] = dict(threshold=thresholds[0], tolerance=max(values) - min(values), measurements=values)
    return dict(schema=FREEZE, baseline=BASE, frozenAtNs=now, environment=runs[0]['environment'],
                pairCount=count, requiredFailures=count // 2 + 1, calibrationHashes=[r['hashes'] for r in runs],
                calibrationRecaptures=[r.get('recaptures', {}) for r in runs],
                limits=limits)


def compare(frozen, pairs):
    check(frozen['schema'] == FREEZE and frozen['baseline'] == BASE and len(frozen['calibrationHashes']) >= 3,
          'Invalid A/A calibration')
    count = len(pairs)
    check(count == frozen['pairCount'] and count >= 3 and frozen['requiredFailures'] == count // 2 + 1,
          'Expected the predeclared number of A/B pairs')
    candidate = pairs[0][1]['id']
    check(candidate != BASE and all(a['id'] == BASE and b['id'] == candidate for a, b in pairs),
          'Expected signed A and one candidate B')
    runs = [r for pair in pairs for r in pair]
    series(runs, frozen=frozen)
    calibrated = {v for d in frozen['calibrationHashes'] for v in d.values()}
    check(all(not calibrated.intersection(r['hashes'].values()) for r in runs), 'A/A inputs reused')
    check(frozen['limits'] and all(r['metrics'].keys() == frozen['limits'].keys() for r in runs),
          'New, missing or uncalibrated timings')
    results = {}
    for key, policy in frozen['limits'].items():
        limit, tolerance, aa = policy['threshold'], policy['tolerance'], policy['measurements']
        check(len(aa) == len(frozen['calibrationHashes']) and all(measured(v) for v in aa)
              and tolerance == max(aa) - min(aa) and all(r['metrics'][key][1] == limit for r in runs),
              'Unfrozen tolerance or threshold mismatch for ' + key)
        observations = []
        for index, (left, right) in enumerate(pairs, 1):
            a, b = left['metrics'][key][0], right['metrics'][key][0]
            check(measured(a) and measured(b), 'Missing metric ' + key)
            observations.append(dict(pair=index, a=a, b=b, delta=b - a,
                regression=b > limit and (a <= limit or b - a > tolerance)))
        failures = [o['pair'] for o in observations if o['regression']]
        deltas = [o['delta'] for o in observations]
        results[key] = dict(limit=limit, tolerance=tolerance, medianDelta=median(deltas), worstDelta=max(deltas),
                            failedPairs=failures, observations=observations, passed=len(failures) < frozen['requiredFailures'])
    failed = [k for k, r in results.items() if not r['passed']]
    return dict(schema=RESULT, baseline=BASE, candidate=candidate, environment=frozen['environment'],
                passed=not failed, regressions=failed, metrics=results,
                evidence=[{k: v for k, v in r.items() if k not in ('metrics', 'environment')} for r in runs])


def evaluate(args):
    path = args.freeze_baseline or args.baseline_gate
    spec = strict.read(path)
    if args.freeze_baseline:
        return freeze([collect(path.parent / name) for name in spec['runs']], spec['pairCount'], time.time_ns())
    lock_path = path.parent / spec['freeze']
    check(digest(lock_path) == spec['freezeSha256'], 'Frozen A/A hash mismatch')
    frozen = strict.read(lock_path)
    check(lock_path.stat().st_mtime_ns < time.time_ns(), 'Invalid freeze timestamp')
    pairs = [(collect(path.parent / a), collect(path.parent / b)) for a, b in spec['pairs']]
    if any(r['recaptures'] for pair in pairs for r in pair):
        check(spec.get('recapturePolicy') == 'one-full-profile-on-hal-validating', 'Undeclared recapture')
        check(all(min(r['times'].values()) > path.stat().st_mtime_ns for pair in pairs for r in pair),
              'Recapture policy must precede the paired measurements')
    check(all(min(r['times'].values()) > lock_path.stat().st_mtime_ns for pair in pairs for r in pair),
          'A/B captures must start after freezing A/A')
    return compare(frozen, pairs)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--baseline-gate', type=Path)
    mode.add_argument('--freeze-baseline', type=Path)
    if '--help' in sys.argv or '-h' in sys.argv:
        parser.print_help()
        return 0
    try:
        result = evaluate(parser.parse_args())
        status = 0 if result.get('passed', True) else 1
    except Failure as error:
        result, status = dict(schema=RESULT, passed=False, hardFailure=str(error)), 1
    except (OSError, EOFError, ValueError, TypeError, KeyError, IndexError, AttributeError) as error:
        result, status = dict(schema=RESULT, passed=False, incomplete=str(error)), 2
    print(json.dumps(result, indent=2, ensure_ascii=False, allow_nan=False))
    return status
