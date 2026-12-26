"""Join existing Web evidence by runtime ID. Read-only, no network or service calls."""
import argparse
import gzip
import hashlib
import json
import math
import re
import sys
from pathlib import Path
from urllib.parse import urlsplit

if __package__:
    from .report_web_tilt_detail import analyze as tilt_detail
    from .web_terrain_supplement import fixture_descriptor, known_frozen_gap, known_frozen_keys
else:
    from report_web_tilt_detail import analyze as tilt_detail
    from web_terrain_supplement import fixture_descriptor, known_frozen_gap, known_frozen_keys


ASSETS = ('terra_browser_bundle.js', 'terra_worker.js', 'terra_sdk.wasm')
SIZE_REFERENCE_BYTES = 650 * 1024
WASM_REFERENCE_BYTES = 150 * 1024
ROOT = Path(__file__).resolve().parents[1]
# Frozen B1 flight plus the B2 observations. The merged index covers keys,
# offsets and statuses, which the binary payload digest alone cannot identify.
B2_CASE = ROOT / 'testdata/benchmarks/beijing-oblique-flight-v1.json'
B2_FIXTURE = dict(count=4882, originalSha256='3329a75be9d93d084d7f8d231324c7144a254fd39ef9837be31e77a191c76c32',
                  sha256='bdc69f08a907c16a3ee62b4bddd40c7ea38d2e74a6ad8f004f46de2cac3ccd67')
B2_FILES = {
    'case.json': '9dbf0155af085ee1cf0afeb2bdc6658753ea77637bd812a39a20c438914cecd3',
    'terrain.bin': B2_FIXTURE['sha256'],
    'terrain.json': '1bd1946673407378f54b7abea3f6cfdc4b8ba586f7c7ac591784b32fb6ab9d22',
    'terrain.js': '0fd806f4372217dd39a8e7e474ac372a2390b80a16a001cd8c46fa90a9f16d19',
    'acceptance.js': '500d09deabf75a5c8fb2f5f90fecab164ed0b6bf4acdee08eab1b8253b535ddf',
    'tile.png': 'cffab8672fd30c01d8aa5ad1135d8409012ce46b848b08ba3676494ddda28166',
}
WEB_FILES = {'manifest.json', *json.loads((ROOT / 'scripts/lightweight_web_files.json').read_text())}
BASELINE_ID = 'd39f8270c5a27473cc719562e3e34c156cfc0b2707173385ef49c403dfa90fbc'
BASELINE_FILES = set(ASSETS) | {'manifest.json', 'terra_viewer.d.ts', 'README.md', 'LICENSE', 'NOTICE',
                               'spacelib/COPYING', 'ratman/LICENSE', 'example.html'}
SCENARIOS = {'startup-cold': 8, 'zoom-deep': 24, 'tilt-horizon': 15, 'mixed-interrupt-tail': 11}
DOM_LIMIT_MS = 16.7
SLOW_LEG_MS = 600
# Metric key, single-source tile trace label, mandatory input gate. Enumerate
# expected phases even when an older report contains no matching input data.
PHASES = {
    'ux-startup-cold': (('', 'boot', None),),
    'ux-zoom-deep': tuple((f'leg{i}', label, label + '.domToSubmitP95Ms')
                          for i, label in enumerate(('zoom-45km-to-7.4km', 'zoom-7.4km-to-2.5km'), 1)),
    'ux-tilt-horizon': (('coldTilt', 'cold-tilt-0-to-78', None),
                        ('warmRetilt', 'warm-retilt-0-to-78', 'tilt.warmRetiltDomToSubmitP95Ms'),
                        ('warmOrbit', 'warm-orbit-heading', 'tilt.warmOrbitDomToSubmitP95Ms')),
    'ux-mixed-interrupt-tail': (('', None, 'mixed.domToSubmitP95Ms'),),
}
# Historical reports retain their original counts. Current evidence may add
# checks, but a different check cannot replace one of the measured gates.
CURRENT_GATES = {
    'ux-startup-cold': {f'startup.{k}' for k in
                        'ttfpMs ttfiMs ttTargetMs surfaceFailures zeroErrors wrongSourcePixels'.split()},
    'ux-zoom-deep': {f'{leg}.{k}' for _, leg, _ in PHASES['ux-zoom-deep'] for k in (
        'ttfiMs ttTargetMs maxVisualFreezeMs progressiveImagerySteps terrain404Count terrain404Ratio '
        'overviewCameraBlockingMs inputToSubmitP95Ms domToSubmitP95Ms maximumAtomicMs gpuPeakMiB surfaceFailures').split()},
    'ux-tilt-horizon': {f'tilt.{k}' for k in (
        'maxL0TerrainPct maxL0ImageryPct noForegroundCollapse horizonFirstDetailMs ttTargetMs terrain404Count '
        'terrain404Ratio peakGpuGeometryMiB peakGpuTotalMiB warmRetiltInputP95Ms warmOrbitInputP95Ms '
        'warmRetiltDomToSubmitP95Ms warmOrbitDomToSubmitP95Ms maximumAtomicMs surfaceFailures').split()},
    'ux-mixed-interrupt-tail': {f'mixed.{k}' for k in (
        'inputToSubmitP95Ms domToSubmitP95Ms maximumAtomicMs progressiveSteps fixedPoseProgressiveSteps '
        'surfaceFailures cleanCancellation lruHitRatio lruEvictions finalSettled finalWrongSourcePixels').split()},
}
COMMON_GATES = {'cleanup.zeroResources', 'webgl.zeroOracleWhileValidating'}
EXECUTIONS = ('direct', 'worker')
UX_CASES = {f'ux-{name}-{mode}' for name in SCENARIOS for mode in EXECUTIONS}
ZERO = dict(cpu=0, gpu=0, requests=0, core=True)
WHEELS = {'wheel-blue-marble', 'wheel-tianditu'}
DEPLOYED = WHEELS | {'deployed-globe', 'deployed-planar', 'flight-blue-marble', 'flight-tianditu'}
MODES = {f'mode-{s}-webgl{g}-{m}' for s in ('ps-1k', 'blue-marble', 'tianditu-img-c') for g in (1, 2) for m in EXECUTIONS}
PRODUCT = WHEELS | {'consumer', 'globe-webgl1', 'planar', 'interaction-taian-pressure'} | {
    f'pan-joint-{m}-blue-marble' for m in EXECUTIONS} | {f'{s}-{m}' for m in EXECUTIONS for s in (
    'globe', 'operations-globe', 'operations-planar', 'pan-terrain', 'pan-imagery', 'pan-joint',
    'interaction-taian', 'interaction-interrupt', 'interaction-outward', 'interaction-outward-sweep',
    'interaction-outward-scale', 'interaction-orbit', 'interaction-orbit-tilt',
    'interaction-orbit-resident', 'interaction-coherent', 'interaction-wide-ready', 'interaction-cold-refining')}


def read(path, name='report.json'):
    return json.loads((path / name if path.is_dir() else path).read_bytes())


def check(condition, message):
    if not condition:
        raise ValueError(message)


def runtime_id(report):
    release = report['release']
    if isinstance(release, str):
        return release
    check((release['abi'], release.get('workerProtocol', release.get('protocol'))) == (55, 9),
          'Unexpected ABI or worker protocol')
    return release['id']


def input_evidence(inputs, dom, raw, recorded):
    """Verify DOM receipts independently of the original per-flush score."""
    receipts = inputs.get('receipts') or []
    if not receipts or inputs.get('complete') is not True or inputs.get('allTrusted') is not True:
        return False, False
    def number(x):
        return type(x) in (int, float) and math.isfinite(x) and x >= 0

    def measured(key, start, end):
        dist = inputs.get(key) or {}
        values = sorted(r[end] - r[start] for r in receipts)
        p95 = values[math.ceil(.95 * len(values)) - 1]
        return p95 if dist.get('count') == len(values) and dist.get('p95') == p95 else None

    def score(gate, p95):
        return (number(p95) and number(gate.get('observed')) and
                gate.get('threshold') == f'<= {DOM_LIMIT_MS} ms' and
                gate['observed'] == math.floor(p95 * 100 + .5) / 100 and
                gate.get('passed') is (gate['observed'] <= DOM_LIMIT_MS))

    try:
        # A flush can acknowledge multiple real inputs. Repeating the same
        # receipt cannot establish another sample.
        events = {(r['type'], r['input'], r['dom'], r['batch']) for r in receipts
                  if type(r['batch']) is type(r['submittedBatch']) is int and 0 < r['batch'] <= r['submittedBatch']
                  and all(number(r[k]) for k in ('input', 'dom', 'applied', 'submitted'))
                  and r['input'] <= r['dom'] <= r['applied'] <= r['submitted']}
        if not len(events) == len(receipts) == inputs.get('acceptedInputs'):
            return False, False
        sdk = score(dom, measured('domToSubmitMs', 'dom', 'submitted'))
        dispatch, flush = inputs.get('dispatchMs') or {}, inputs.get('flushToSubmitMs') or {}
        consistent = (number(dispatch.get('p95')) and dispatch.get('count') == inputs.get('eventCount', 0) > 0
                      and measured('effectiveDispatchMs', 'input', 'dom') is not None
                      and measured('timestampToSubmitMs', 'input', 'submitted') is not None
                      and flush.get('count') == len({r['batch'] for r in receipts})
                      and score(raw, flush.get('p95')) and recorded == raw['observed'])
        return sdk, consistent
    except (KeyError, TypeError):
        return False, False


def completed_bytes(trace, completed):
    # One settled selection only. Intermediate means bound to a draw, which
    # may be occluded. Partial transfers and cross-source reuse are unknown.
    if not trace or not trace.get('settled') or not completed or trace.get('completed') != completed:
        return None
    values = trace.get('completedBytes') or {}
    keys = ('final', 'intermediate', 'unbound', 'duplicate')
    if not all(type(values.get(k)) is int and values[k] >= 0 for k in keys):
        return None
    total = sum(values[k] for k in keys)
    if not total:
        return None
    return dict(**values, total=total, unused=values['unbound'] + values['duplicate'],
                effectiveFraction=(values['final'] + values['intermediate']) / total)


def transfer_evidence(row):
    """Require the measured GET window, not an assumed socket count or a perfect timing match."""
    window, times = row['imageryWindow'] or {}, row['imageryTransfers'] or {}
    count, peak = times.get('count'), times.get('peak')
    occupied, packed = times.get('occupiedMs'), times.get('packedMs')
    return bool(row['completedBytes'] and 'batchUpstream' not in row
                and all(type(n) is int and n > 0 for n in (row['imageryCompleted'], window.get('completed'), count, peak))
                and window['completed'] <= row['imageryCompleted'] and peak <= count
                and all(type(v) in (int, float) and math.isfinite(v) for v in
                        (occupied, packed, window.get('lastEndMs'), window.get('afterLastMs')))
                and window['afterLastMs'] >= 0 and occupied > 0 and packed > 0
                and abs(occupied / peak - packed) <= .011)  # Both observations rounded to 0.01 ms.


def foreground_sample(case):
    """Keep the histogram and actual clocks even when the timed pair is unusable."""
    try:
        detail = tilt_detail(case)
        sample = detail['checkpoints']['plus1500ms']
        release = detail.get('releaseAt')
        row = dict(pixels=detail['pixels'], elapsedOrigin=detail['elapsedOrigin'], releaseAt=release,
                   **{k: v for k, v in sample.items() if k != 'levels'})
        if 'sameScreen' not in row:
            return dict(row, evidence='unavailable' if 'unavailable' in row else 'histogramLowerBound')
        at = row.get('sampleAt')
        final = detail['checkpoints'].get('settled', {}).get('sampleAt')
        # waitOffset may stop polling 5 ms early. The safe oracle waits up to
        # 250 ms. This is sampling tolerance, independent of time to first settle.
        if not all(type(t) in (int, float) and math.isfinite(t) and t >= 0 for t in (release, at, final)):
            return dict(row, evidence='unavailable', unavailable='missing sample clock')
        if not (1500 - 5 <= at - release <= 1500 + 250 and at <= row['witnessAt'] <= final):
            return dict(row, evidence='unavailable', unavailable='outside sample window')
        return dict(row, evidence='sameScreen')
    except (KeyError, TypeError, ValueError, AttributeError, OverflowError) as error:
        return dict(evidence='unavailable', unavailable=str(error))


def phase_results(case):
    metrics = case.get('metrics', {})
    traces = {t['label']: t for t in case.get('tiles') or []}
    gates = {g['id']: g for g in case['gates']}
    for phase, label, dom_id in PHASES[case['scenario']]:
        m = (metrics.get(phase) or {}) if phase else metrics
        net = m.get('network', m)
        windows = m.get('requestWindows') or net.get('windows') or {}
        row = dict(ttTargetMs=m.get('ttTargetMs'), imageryP95Ms=net.get('imageryLatencyMs', {}).get('p95'),
                   imageryCompleted=net.get('imagery200'), imageryWindow=windows.get('imagery'),
                   imageryTransfers=windows.get('imageryTransfers'),
                   completedBytes=completed_bytes(traces.get(label), net.get('imagery200')))
        # Resource Timing may omit cached entries or include a cancelled GET.
        # Even equal counts do not establish a one-to-one match by tile.
        timings = row['imageryTransfers']
        row['transferCountMatches'] = (timings['count'] == row['imageryCompleted']
            if timings and type(timings.get('count')) is int and type(row['imageryCompleted']) is int else None)
        if windows.get('batch'):
            row['batchUpstream'] = windows['batch'].get('upstream')
        if dom_id:
            inp = m.get('inputTimings') or {}
            raw_id = dom_id.replace('DomToSubmit', 'Input').replace('domToSubmit', 'inputToSubmit')
            raw_gate = gates.get(raw_id, {})
            sdk, consistent = input_evidence(inp, gates.get(dom_id, {}), raw_gate, m.get('inputToSubmitP95Ms'))
            row.update(dispatchP95Ms=inp.get('dispatchMs', {}).get('p95'),
                       effectiveDispatchP95Ms=inp.get('effectiveDispatchMs', {}).get('p95'),
                       timestampToSubmitP95Ms=inp.get('timestampToSubmitMs', {}).get('p95'),
                       inputToSubmitP95Ms=m.get('inputToSubmitP95Ms', raw_gate.get('observed')),
                       inputGatePassed=raw_gate.get('passed'),
                       domToSubmitP95Ms=(inp.get('domToSubmitMs') or {}).get('p95'),
                       acceptedInputs=inp.get('acceptedInputs'), matchedInputs=len(inp.get('receipts') or []),
                       sdkDomMeasured=sdk, sdkDomPassed=sdk and gates[dom_id]['passed'], rawInputConsistent=consistent)
        if phase == 'coldTilt':
            row['foreground1500'] = foreground_sample(case)
        if phase in ('leg1', 'leg2'):
            row.update(maxVisualFreezeMs=m.get('maxVisualFreezeMs'), fixedPose=m.get('fixedPose'))
        if case['scenario'] == 'ux-mixed-interrupt-tail':
            tail = m.get('postBurst')
            row.update(progressiveSteps=m.get('progressiveStepsDuringSlowLoad'),
                       fixedPose={k: tail.get(k) for k in ('visibleTargetMs', 'settledAfterSubmitMs',
                                                          'fixedPoseProgressiveSteps')} if tail else None)
        yield phase, row


def measured_targets(case, profile):
    """Verify current thresholds against recorded metrics without rescoring older runs."""
    gates = {g['id']: g for g in case['gates']}
    fast = profile == 'fast'

    def matches(key, value, threshold, passed):
        g = gates[key]
        return (type(value) in (int, float) and math.isfinite(value) and value >= 0
                and type(g['observed']) in (int, float) and g['observed'] == value
                and g['threshold'] == threshold and g['passed'] is passed)

    def upper(key, value, limit, unit=' ms'):
        return matches(key, value, f'<= {limit}{unit}', value <= limit)

    def steps(key, count, quick=False):
        return type(count) is int and matches(key, count, 'N/A (fast)' if quick else '>= 2', quick or count >= 2)

    try:
        m, scenario = case['metrics'], case['scenario']
        if scenario == 'ux-startup-cold':
            return upper('startup.ttTargetMs', m['ttTargetMs'], 2500 if fast else 4000)
        if scenario == 'ux-zoom-deep':
            for phase, label, _ in PHASES[scenario]:
                leg = m[phase]
                if not (upper(label + '.ttTargetMs', leg['ttTargetMs'], 1500 if fast else 2500)
                        and upper(label + '.maxVisualFreezeMs', leg['maxVisualFreezeMs'], 500)
                        and upper(label + '.maximumAtomicMs', leg['maximumAtomicMs'], 2.5)
                        and upper(label + '.gpuPeakMiB', leg['gpu']['peakGpuTotalMiB'], 240, ' MiB')
                        and steps(label + '.progressiveImagerySteps', leg['progressiveImageryStepCount'],
                                  leg['ttTargetMs'] <= SLOW_LEG_MS)):
                    return False
            return True
        if scenario == 'ux-tilt-horizon':
            cold = m['coldTilt']
            return (upper('tilt.maximumAtomicMs', m['maximumAtomicMs'], 2.5)
                    and upper('tilt.ttTargetMs', cold['ttTargetMs'], 1800 if fast else 3000)
                    and upper('tilt.horizonFirstDetailMs', cold['horizonFirstDetailMs'], 800)
                    and all(upper('tilt.' + k, cold[k], 10, '%') for k in ('maxL0TerrainPct', 'maxL0ImageryPct'))
                    and upper('tilt.peakGpuGeometryMiB', cold['gpu']['peakGpuGeometryMiB'], 30, ' MiB')
                    and upper('tilt.peakGpuTotalMiB', cold['gpu']['peakGpuTotalMiB'], 240, ' MiB'))
        # The mixed tail can converge quickly on any network. Use unrounded
        # witness times, not the network label or rounded 600 ms boundary.
        tail, fixed = m['postBurst'], case['checkpoints']['settled']['fixedProgress']
        last = max(e['submitted'] for e in m['inputTimings']['receipts'])
        ready = fixed['readyAt']
        count = sum(last < s['at'] <= ready for s in fixed['steps'])
        return (upper('mixed.maximumAtomicMs', m['maximumAtomicMs'], 2.5)
                and steps('mixed.progressiveSteps', m['progressiveStepsDuringSlowLoad'])
                and fixed['verified'] is True and tail['lastSubmit'] == last <= fixed['firstAt'] <= ready
                and tail['fixedPoseProgressiveSteps'] == count
                and tail['visibleTargetMs'] == math.floor((ready - last) * 100 + .5) / 100 <= tail['settledAfterSubmitMs']
                and steps('mixed.fixedPoseProgressiveSteps', count, ready - last <= SLOW_LEG_MS))
    except (KeyError, TypeError, ValueError, OverflowError):
        return False


def atomic_observation(case):
    """Report each peak once per case. Startup only supplies a window maximum."""
    m = case.get('metrics') or {}
    samples = [m, m.get('leg1') or {}, m.get('leg2') or {}]
    result = {}
    for prefix in ('maximumAtomic', 'lifetimeMaximumAtomic'):
        key = prefix + 'Ms'
        row = max((s for s in samples if type(s.get(key)) in (float, int)), key=lambda s: s[key], default={})
        result.update({prefix + suffix: row.get(prefix + suffix) for suffix in ('Ms', 'Operation')})
    return result


def complete_terrain_responses(case, *, frozen_reference=False):
    stats = case.get('proxyStats') or {}
    counts = [stats.get(k) for k in ('terrain200', 'terrain404', 'terrainOther',
                                    'fixtureKnownMatches', 'fixtureOutsideCapture404')]
    patches = stats.get('fixtureOutsideCapturePatches')
    if not (all(type(n) is int and n >= 0 for n in counts) and counts[0] > 0 and counts[2] == 0
            and counts[0] + counts[1] == counts[3] + counts[4] and counts[4] <= counts[1]
            and isinstance(patches, list) and len(patches) == counts[4]):
        return False
    return not patches or (frozen_reference and all(isinstance(p, dict) and p.get('status') == 404 for p in patches)
                            and known_frozen_keys([('uncaptured interaction terrain', p.get('key')) for p in patches]))


def matching_terrain_fixture(report, product=False):
    # The native payload only hashes 200s. Also bind the observed NoData
    # records and distinguish the original capture from its extension.
    descriptor = report.get('terrainFixture')
    if descriptor not in (fixture_descriptor(False), fixture_descriptor(True)):
        return False
    if product:
        return report.get('interactionFixtureSha256') == descriptor['parentSha256']
    return report.get('fixtureId') == descriptor['terrain200Id']


def m3_lru(cases):
    """The M3 scorecard is stricter than the original >=20% / <=100 replay gates."""
    rows = {}
    for mode in EXECUTIONS:
        metrics = cases['ux-mixed-interrupt-tail-' + mode].get('metrics') or {}
        lru = metrics.get('lru') or {}
        hits, evictions = lru.get('hits'), lru.get('evictions')
        row = rows[mode] = dict(hits=hits, evictions=evictions, passed=None)
        if not all(type(n) is int and n >= 0 for n in (hits, evictions)) or hits + evictions == 0:
            row['unavailable'] = 'missing or empty LRU counters'
            continue
        ratio = hits / (hits + evictions)
        if type(lru.get('hitRatio')) not in (float, int) or lru['hitRatio'] != math.floor(ratio * 10000 + .5) / 10000:
            row['unavailable'] = 'inconsistent reported LRU ratio'
            continue
        row.update(hitRatio=ratio, passed=ratio >= .30 and evictions <= 60)
    return dict(minHitRatio=.30, maxEvictions=60, cases=rows,
                complete=all(r['passed'] is not None for r in rows.values()),
                passed=all(r['passed'] is True for r in rows.values()))


def ux_results(report, profile):
    live = profile == 'live-18766'
    check(report['networkProfile'] == profile and report['mode'] == (profile if live else 'offline'),
          f'Wrong replay mode for {profile}')
    check(set(report['cases']) == UX_CASES, f'Incomplete scenario set for {profile}')
    check(report['harnessPassed'], f'{profile} harness failed')
    if live:
        state = report['postUpstreamState']
        check(report['onlineCleanupPassed'] and state['serviceActive'] and not state['upstreamSockets'],
              'Live resource cleanup failed')
    else:
        check(report['fixtureServerClosed'] and report['prefixClosed'] and report.get('nativeExit', 0) == 0,
              'Offline fixture incomplete')
        if report.get('localGateway'):
            check(report['gatewayExit'] == 0 and report['gatewayConcurrency'] > 0, 'Gateway incomplete')
    failed, total, passed_cases = {}, 0, 0
    groups, timing = {}, {}
    gateway = report.get('localGateway')
    current = report.get('headed') and report.get('releaseAcceptance', True) and not report.get('imageryOrigins')
    net_profile = dict(terrainRttMs=25, imageryP50Ms=50, imageryP95Ms=1100, imageryMaxMs=2300)
    current = current and (report.get('port') == 18766 if live else report.get('nativeExit') == 0
        and gateway is False and matching_terrain_fixture(report)
        and report.get('networkConfig') == (dict.fromkeys(net_profile, 0) if profile == 'fast' else net_profile))
    for name, case in report['cases'].items():
        scenario = name.rsplit('-', 1)[0]
        check(case['scenario'] == scenario and case['networkProfile'] == profile and
              len({g['id'] for g in case['gates']}) >= SCENARIOS[scenario[3:]], f'Incomplete gates for {name}')
        check(case['profileRemoved'] and case['runnerExit'] == 0 and case['harnessPassed'] and case['gates'],
              f'Incomplete replay {name}')
        rows = [g for g in case['gates'] if not g['passed']]
        check(case['gatesPassed'] == (not rows), f'Inconsistent result for {name}')
        # Group observations, not causes. A slow final frame alone does not prove a slow network.
        for g in rows:
            suffix = g['id'].split('.')[-1].lower()
            group = ('domToSubmit' if suffix.endswith('domtosubmitp95ms') else
                     'eventToSubmit' if suffix.endswith(('inputtosubmitp95ms', 'inputp95ms')) else
                     'deliveryAndConvergence' if suffix in ('ttfpms', 'ttfims', 'tttargetms', 'horizonfirstdetailms') else 'other')
            groups.setdefault(group, []).append(name + '/' + g['id'])
        for phase, row in phase_results(case):
            timing[name + ('/' + phase if phase else '')] = row
        target = urlsplit(case.get('targetUrl', ''))
        ids = {g['id'] for g in case['gates']}
        query = 'imagery=tianditu-img-c&profile=desktop' + ('&execution=direct' if name.endswith('-direct') else '')
        current = current and case.get('cleanup') == ZERO and target.hostname == '127.0.0.1' and (
            target.scheme == 'http' and target.port and (target.port == 18766) == live
            and target.path == '/demo/globe/' and target.query == query
            and len(ids) == len(case['gates']) and CURRENT_GATES[scenario] | COMMON_GATES <= ids
            and all(type(g.get('passed')) is bool and 'observed' in g and g.get('threshold') for g in case['gates']))
        total += len(case['gates'])
        if rows:
            failed[name] = rows
        else:
            passed_cases += 1
    check(report['gatesPassed'] == (not failed), f'Inconsistent {profile} result')
    inputs = {k: row['sdkDomPassed'] for k, row in timing.items() if 'sdkDomPassed' in row}
    current = current and all(timing[k]['rawInputConsistent'] for k in inputs)
    required = len(EXECUTIONS) * sum(bool(dom) for phases in PHASES.values() for _, _, dom in phases)
    sdk_dom = dict(passed=len(inputs) == required and all(inputs.values()), limitMs=DOM_LIMIT_MS,
                   phasesPassed=sum(inputs.values()), requiredPhases=required,
                   failures=[k for k, ok in inputs.items() if not ok])
    outside = None if live else {k: (c.get('proxyStats') or {}).get('fixtureOutsideCapture404')
                                 for k, c in report['cases'].items()}
    covered = None if live else all(complete_terrain_responses(c) for c in report['cases'].values())
    unverified = [name for name, c in report['cases'].items() if not measured_targets(c, profile)]
    samples = [timing[f'ux-tilt-horizon-{mode}/coldTilt']['foreground1500'] for mode in EXECUTIONS]
    paired = all(s['evidence'] == 'sameScreen' for s in samples)
    gridded = paired and all('unavailable' not in s['sameScreen']['worstCells'] for s in samples)
    missing = [] if live else [k for k, row in timing.items()
                               if k.endswith(('/leg1', '/leg2', '/coldTilt')) and not transfer_evidence(row)]
    independent = bool(current and not unverified and not missing and len(inputs) == required
                       and all(timing[k]['sdkDomMeasured'] for k in inputs))
    measured = independent and paired
    original = (independent and not live and report.get('terrainFixture') == fixture_descriptor(False)
                and all(complete_terrain_responses(c, frozen_reference=True) for c in report['cases'].values()))
    reference = measured and original
    return dict(passed=not failed, casesPassed=passed_cases, cases=len(UX_CASES),
                gatesPassed=total - sum(map(len, failed.values())), gates=total,
                unverifiedTargetCases=unverified, foreground1500Complete=paired, foreground1500GridComplete=gridded,
                missingOnlyForeground=bool(not live and not paired and independent and sdk_dom['passed']
                                           and (covered or original)),
                atomicByCase={k: atomic_observation(c) for k, c in report['cases'].items()},
                sdkDom=sdk_dom, m3Lru=m3_lru(report['cases']), fixtureOutsideCapture404=outside, fixtureComplete=covered,
                fixtureOutsideCapturePatches=None if live else {
                    k: (c.get('proxyStats') or {}).get('fixtureOutsideCapturePatches') for k, c in report['cases'].items()},
                terrainFixture=report.get('terrainFixture'),
                gatewayConcurrency=report.get('gatewayConcurrency'), failures=failed, failureGroups=groups, timings=timing,
                transport='live' if live else 'gateway-diagnostic' if gateway else 'single-origin-get',
                tileTraceObserved=any('tiles' in c for c in report['cases'].values()),
                missingTransferEvidence=None if live else missing, frozenReferenceEvidence=reference,
                currentEvidence=bool(measured and sdk_dom['passed'] and (live or covered)))


def flight_results(report):
    cleanup = report['processCleanup']
    check(not report.get('allocationProfile'), 'Allocation sampling is diagnostic only')
    check(report['hardware'] and report['rendererTraceRequested'] and not report['acquisition']
          and report['group'] == 'J' and report['postFlightLimitMs'] == 1500 and report['atomicLimitMs'] == 2.5,
          'Expected hardware B2 J with renderer trace and original thresholds')
    check(report['cleanup'] and all(cleanup[k] for k in ('browserStopped', 'profileRemoved', 'fixtureServerStopped')),
          'B2 cleanup failed')
    rows = {}
    for case in report['cases']:
        after = [p['stableFromMs'] for p in case['phases'] if p['name'] == 'after-flight']
        atomic = case['atomic']
        worst = max(atomic['maximumAtomicMs'], atomic.get('lifetimeMaximumAtomicMs', 0))
        rows[case['execution']] = dict(stableFromMs=after, atomicMs=worst,
            passed=bool(case['accepted'] and after and all(v is not None and v <= 1500 for v in after) and worst <= 2.5))
    check(len(report['cases']) == 2 and set(rows) == set(EXECUTIONS), 'Expected Direct and Worker')
    passed = (report['status'] == 'passed' and report['rendererFrameBudgetStatus'] == 'passed'
              and report['runnerExitCode'] == 0 and all(r['passed'] for r in rows.values()))
    return dict(passed=passed, cases=rows)


def b2_inputs(path, run, web):
    """Bind the replay to the actual staged browser, worker, Wasm and frozen data."""
    site = (path if path.is_dir() else path.parent) / 'site'
    try:
        return (run['fixture'] == B2_FIXTURE and run['imagery'] == 'B1 local 256-pixel tile'
                and run['configuration'] == read(B2_CASE) == read(site / 'case.json')['config']
                and run['release'] == read(site / 'candidate.json')
                and all(hashlib.sha256((site / name).read_bytes()).hexdigest() == digest
                        for name, digest in B2_FILES.items())
                and (site / 'test.js').read_bytes() == (ROOT / 'tests/web_sdk/lightweight_b2_test.js').read_bytes()
                and (site / 'terra_batch.wasm').read_bytes() == (web / 'terra_sdk.wasm').read_bytes()
                and (site / 'public-worker.js').read_bytes() == (web / 'terra_worker.js').read_bytes()
                # verify_lightweight_surface.sh appends the Mini Program adapter after the Web bundle.
                and (site / 'sdk.js').read_bytes().startswith((web / 'terra_browser_bundle.js').read_bytes() + b'\n;')
                and all(c['records']['sha256'] == B2_FIXTURE['sha256']
                        and c['records']['recordCount'] == B2_FIXTURE['count'] and c['records']['missingKeys'] == []
                        and [p['name'] for p in c['phases']] == ['initial', 'after-flight']
                        and all(p['ready'] and p['endpoint'] and p['scene']['terrain']['targetMet']
                                and p['scene']['imagery']['targetMet'] for p in c['phases'])
                        for c in run['cases']))
    except (OSError, KeyError, ValueError, TypeError):
        return False


def ordered_b2(paths, runs, *, require_timing=True):
    """Check the supplied windows. The run log is still needed to rule out omissions."""
    if len(runs) < 3 or len(runs) != len(paths):
        return False
    end, previous, navigations = -1, None, set()
    try:
        for path, run in zip(paths, runs):
            directory = (path if path.is_dir() else path.parent).resolve()
            number = re.fullmatch(r'(.*\D|)(\d{1,4})', directory.name)
            if number and previous and number[1] == previous[1] and int(number[2]) != int(previous[2]) + 1:
                return False
            previous = number
            cfg, trace = run['configuration'], run['rendererFrameBudget']
            # Optional cold-start and tile audits inject extra work into B2.
            if any({'cold', 'coldUploads'}.intersection(c['rendererTrace']) or
                   any('tileAudit' in p for p in c['phases']) for c in run['cases']):
                return False
            clock = read(directory / 'renderer-clock.json')
            offset = trace['direct']['clockOffsetMs']
            start, stop = (offset + clock['terra-renderer-budget-' + k] for k in ('begin', 'end'))
            if not (end < start < stop and all(trace[m]['clockOffsetMs'] == offset
                    and (not require_timing or trace[m]['accepted']) for m in EXECUTIONS)
                    and cfg == runs[0]['configuration'] and cfg['id'] == 'beijing-oblique-flight-v1'
                    and cfg['terrainPixelError'] == cfg['imageryPixelError'] == 1.25
                    and run['observationMs'] == cfg['acceptanceMs'] == 30000 and not run['allocationProfile']):
                return False
            end = stop
            with gzip.open(directory / 'renderer-tasks.json.gz') as stream:
                markers = {}
                for line in stream:
                    if b'disabled-by-default-v8.gc' in line:
                        return False
                    if b'terra-renderer-budget-' in line:
                        event = json.loads(line.strip().rstrip(b','))
                        key = event['name']
                        if key not in clock or 'blink.user_timing' not in event['cat']:
                            continue
                        # Match the source clock tolerance in renderer_frames.task_spans.
                        if key in markers or abs(event['ts'] / 1000 - clock[key] - offset) > .25:
                            return False
                        markers[key] = (event['pid'], event['tid'], event['args']['data']['navigationId'])
                if len(clock) != 2 or markers.keys() != clock.keys() or len(set(markers.values())) != 1:
                    return False
                navigation = next(iter(markers.values()))[2]
                if not isinstance(navigation, str) or not navigation or navigation in navigations:
                    return False
                navigations.add(navigation)
    except (OSError, EOFError, KeyError, ValueError, TypeError):
        return False
    return True


def product_evidence(report, names):
    cases = report.get('cases', {})
    return (set(cases) == names and all(c.get('status') == 'passed' and c.get('runnerExit') == 0 and
            c.get('profileRemoved') and c.get('cleanup') == ZERO and not c.get('errors') for c in cases.values())
            and (names == DEPLOYED or report.get('fixtureClosed') and report.get('nativeExit') == [0, 0]
                 and report.get('repositoryMismatches') == [] and bool(report.get('fixtureId'))))


def frozen_reference(product, original, fast, realistic):
    """The old capture is a complete comparison, never a substitute for the extended suite."""
    cases = original['cases']
    failures = {k: c.get('error') for k, c in cases.items() if c.get('status') != 'passed'}
    gaps = {k: c['fixtureMismatches'] for k, c in cases.items() if c.get('fixtureMismatches')}

    def recorded(name, case):
        rows = case.get('fixtureMismatches')
        if not isinstance(rows, list) or case.get('errors') or case.get('cleanupError'):
            return False
        if rows and (not name.startswith('interaction-') or not known_frozen_keys(rows)):
            return False
        return (known_frozen_gap(case, rows) if name in failures else
                case.get('runnerExit') == 0 and case.get('profileRemoved') and case.get('cleanup') == ZERO)

    same = (all(r.get('release') == product['release'] for r in (original, fast, realistic))
            and all(original.get(k) and original[k] == product.get(k)
                    for k in ('downloadSha256', 'downloadManifestSha256', 'fixtureId')))
    complete = (original.get('suite') == 'all' and set(cases) == PRODUCT
                and original.get('terrainFixture') == fixture_descriptor(False)
                and matching_terrain_fixture(original, product=True) and all(recorded(k, c) for k, c in cases.items())
                and original.get('fixtureClosed') is True and original.get('nativeExit') == [0, 0]
                and isinstance(original.get('repositoryMismatches'), list)
                and sorted(original['repositoryMismatches']) == sorted(item for rows in gaps.values() for item in rows)
                and original.get('passed') is (not gaps and not failures))
    results = dict(fast=ux_results(fast, 'fast'), realistic=ux_results(realistic, 'realistic'))
    return dict(**results, samePackage=same, terrainFixture=original.get('terrainFixture'),
                product=dict(passed=original.get('passed'), cases=len(cases), casesPassed=len(cases) - len(failures),
                             failures=failures, fixtureMismatches=gaps, complete=complete),
                complete=same and complete and product.get('terrainFixture') == fixture_descriptor(True)
                and all(r['frozenReferenceEvidence'] for r in results.values()))


def download_evidence(manifest, files, package, product, modes, deployed, *, offline=False):
    # stage_lightweight_sdk hashes JSON.stringify(files) in insertion order.
    identity = hashlib.sha256(json.dumps(manifest['files'], separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()
    archive = product.get('downloadSha256')
    inventory = (set(files) == BASELINE_FILES if identity == BASELINE_ID else
                 set(files) == WEB_FILES and files.get('LICENSE') == hashlib.sha256((ROOT / 'sdk/LICENSE').read_bytes()).hexdigest())
    return bool(manifest.get('schema') == 'terra.lightweight-release.v1' and manifest.get('id') == identity
        and inventory and files == {k[4:]: v for k, v in manifest['files'].items() if k.startswith('web/')}
        and package.get('schema') == 'terra.web-release.v1' and package.get('abi') == manifest['abi']
        and package.get('protocol') == manifest['protocol']
        and package.get('files') == {k: v for k, v in files.items() if k != 'manifest.json'}
        and isinstance(archive, str) and re.fullmatch('[a-f0-9]{64}', archive)
        and all(c.get('downloadManifestSha256') == files['manifest.json'] and c.get('downloadSha256') == archive
                for c in ((product, modes) if offline else (product, modes, deployed))))


def summarize(args):
    manifest = read(args.release, 'manifest.json')
    web = (args.release if args.release.is_dir() else args.release.parent) / 'web'
    hashes, sizes = {}, {}
    for name in ASSETS:
        data = (web / name).read_bytes()
        sizes[name] = len(data)
        hashes[name] = hashlib.sha256(data).hexdigest()
        check(hashes[name] == manifest['files']['web/' + name], f'Asset mismatch for {name}')
    size, wasm = sum(sizes.values()), sizes['terra_sdk.wasm']
    release = runtime_id({'release': manifest})

    def load(path):
        report = read(path)
        check(runtime_id(report) == release, f'Mixed runtime IDs in {path}')
        return report

    # Asset integrity is mandatory. Size references only describe the release.
    checks = {'bundle': dict(passed=all(sizes.values()), bytes=size, hashes=hashes,
                             sizeReferenceBytes=SIZE_REFERENCE_BYTES, withinSizeReference=size <= SIZE_REFERENCE_BYTES,
                             wasmBytes=wasm, wasmSizeReferenceBytes=WASM_REFERENCE_BYTES,
                             wasmWithinSizeReference=wasm <= WASM_REFERENCE_BYTES)}
    product = load(args.product)
    check(product['suite'] == 'all' and set(product['cases']) == PRODUCT and product['fixtureClosed']
          and all(code == 0 for code in product['nativeExit']), f'Incomplete {len(PRODUCT)}-case suite')
    checks['product'] = dict(passed=product['passed'] and all(
        c['status'] == 'passed' and c['profileRemoved'] for c in product['cases'].values()))
    check(len({(p / 'report.json' if p.is_dir() else p).resolve() for p in args.b2}) == len(args.b2), 'Repeated B2 path')
    runs = [load(path) for path in args.b2]
    check(len({r['fixture']['sha256'] for r in runs}) == 1, 'Mixed B2 fixtures')
    for index, run in enumerate(runs, 1):
        checks[f'b2-{index}'] = flight_results(run)
        checks[f'b2-{index}']['officialInputs'] = b2_inputs(args.b2[index - 1], run, web)
    fast, realistic = load(args.fast), load(args.realistic)
    for key in ('fixtureId', 'terrainFixture', 'localGateway', 'gatewayConcurrency'):
        check(fast.get(key) == realistic.get(key), f'Offline runs differ in {key}')
    check(product.get('terrainFixture') == fast.get('terrainFixture'), 'Product and UX terrain fixtures differ')
    checks['fast'] = ux_results(fast, 'fast')
    checks['realistic'] = ux_results(realistic, 'realistic')
    modes = load(args.modes) if getattr(args, 'modes', None) else {}
    if modes:
        checks['modes'] = dict(passed=bool(modes['suite'] == 'modes' and modes['passed'] and product_evidence(modes, MODES)
            and all(c.get('errors') == [] and name == f"mode-{c['displayed']['source']}-webgl{c['webgl']}-{c['displayed']['execution']}"
                    for name, c in modes['cases'].items())))
    deployed, live = {}, {}
    if args.deployed:
        deployed = load(args.deployed)
        check(deployed['port'] == 18766 and deployed['assets'] == hashes and
              deployed['downloadSha256'] == product['downloadSha256'], 'Deployment mismatch')
        checks['deployed'] = dict(passed=bool(deployed['passed'] and len(deployed['cases']) == 6
            and deployed['serviceActive'] and not deployed['upstreamSockets']))
    if args.live:
        live = load(args.live)
        checks['live'] = ux_results(live, 'live-18766')
    supplied = all(v['passed'] for v in checks.values())
    paths = [getattr(args, 'frozen_' + key, None) for key in ('product', 'fast', 'realistic')]
    check(not any(paths) or all(paths), 'Supply --frozen-product, --frozen-fast and --frozen-realistic together')
    reference = frozen_reference(product, *(load(path) for path in paths)) if all(paths) else None
    files = {str(p.relative_to(web)): hashlib.sha256(p.read_bytes()).hexdigest() for p in web.rglob('*') if p.is_file()}
    package = read(web, 'manifest.json') if 'manifest.json' in files else {}
    evidence = dict(
        runtime=all(isinstance(r.get('release'), dict) and r['release'].get('wasmSha256') == hashes['terra_sdk.wasm']
                    for r in (product, modes, fast, realistic, live)),
        orderedB2=all(checks[f'b2-{i}']['passed'] for i in range(1, len(runs) + 1)) and ordered_b2(args.b2, runs),
        b2Inputs=all(checks[f'b2-{i}']['officialInputs'] for i in range(1, len(runs) + 1)),
        m3OfflineLru=all(checks[k]['m3Lru']['passed'] for k in ('fast', 'realistic')),
        product=product_evidence(product, PRODUCT) and matching_terrain_fixture(product, product=True),
        extendedFixture=product.get('terrainFixture') == fixture_descriptor(True),
        frozenReference=bool(reference and reference['complete']),
        modes=bool(modes and checks['modes']['passed'] and modes.get('fixtureId') == product.get('fixtureId')),
        deployed=deployed.get('schema') == 'terra.web-deployment.v1' and product_evidence(deployed, DEPLOYED),
        download=download_evidence(manifest, files, package, product, modes, deployed),
        **{key: checks.get(key, {}).get('currentEvidence', False) for key in ('fast', 'realistic', 'live')})
    result = dict(release=release, checks=checks, suppliedChecksPassed=supplied, frozenReference=reference, currentCandidate=dict(
        automatedChecksPassed=supplied and all(evidence.values()), evidence=evidence,
        separateReview=['B2 run log for omitted attempts', 'pixel calibration', 'baseline', 'manual 18766 sign-off']))
    if getattr(args, 'daily', False):
        result['offlineEvidence'] = dict(
            runtime=all(isinstance(r.get('release'), dict) and r['release'].get('wasmSha256') == hashes['terra_sdk.wasm']
                        for r in (product, modes, fast, realistic)),
            orderedB2=ordered_b2(args.b2, runs, require_timing=False),
            download=download_evidence(manifest, files, package, product, modes, deployed, offline=True))
    return result


def main():
    if sys.argv[1:2] in (['--baseline-gate'], ['--freeze-baseline']):
        if __package__:
            from .web_baseline_gate import main as relative_main
        else:
            from web_baseline_gate import main as relative_main
        return relative_main()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.epilog = ('Separate daily mode: --freeze-baseline AA.json or --baseline-gate PAIRS.json. '
                     'Run either option with --help for the input format.')
    for name in ('release', 'product', 'fast', 'realistic', 'deployed', 'live', 'modes'):
        parser.add_argument('--' + name, type=Path, required=name not in ('deployed', 'live', 'modes'))
    for name in ('product', 'fast', 'realistic'):
        parser.add_argument('--frozen-' + name, type=Path, help='Same-release frozen ' + name + ' comparison for --require-current')
    parser.add_argument('--require-current', action='store_true', help='Require complete current automated evidence')
    parser.add_argument('--b2', type=Path, action='append', required=True)
    try:
        args = parser.parse_args()
        result = summarize(args)
    except (OSError, ValueError, TypeError, KeyError) as error:
        parser.error(f'Invalid or incomplete evidence. {error}')
    print(json.dumps(result, indent=2, ensure_ascii=False))
    passed = result['currentCandidate']['automatedChecksPassed'] if args.require_current else result['suppliedChecksPassed']
    return 0 if passed else 1


if __name__ == '__main__':
    raise SystemExit(main())
