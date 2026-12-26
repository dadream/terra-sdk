import hashlib
import json
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
from web_terrain_supplement import fixture_descriptor
from report_web_candidate import (B2_CASE, B2_FILES, B2_FIXTURE, ROOT, b2_inputs,
                                  COMMON_GATES, CURRENT_GATES, WEB_FILES, download_evidence, matching_terrain_fixture,
                                  EXECUTIONS, PHASES, SCENARIOS, UX_CASES, PRODUCT, ZERO, flight_results,
                                  frozen_reference, measured_targets, ordered_b2, phase_results, product_evidence,
                                  runtime_id, summarize, ux_results)


def replay():
    cases = {}
    for name in UX_CASES:
        scenario = name.rsplit('-', 1)[0]
        cases[name] = dict(scenario=scenario, profileRemoved=True, runnerExit=0, networkProfile='fast',
                           harnessPassed=True, gatesPassed=True,
                           gates=[dict(id=str(i), passed=True) for i in range(SCENARIOS[scenario[3:]])])
    return dict(mode='offline', networkProfile='fast', harnessPassed=True, fixtureServerClosed=True,
                prefixClosed=True, localGateway=True, gatewayConcurrency=32, gatewayExit=0, cases=cases,
                gatesPassed=True)


def measured_replay(profile='fast'):
    report = replay()
    fast = profile == 'fast'
    descriptor = fixture_descriptor(False)
    report.update(networkProfile=profile, release=dict(id='runtime'), headed=True, localGateway=False,
                  nativeExit=0, fixtureId=descriptor['terrain200Id'], terrainFixture=descriptor,
                  networkConfig=dict(terrainRttMs=0, imageryP50Ms=0, imageryP95Ms=0, imageryMaxMs=0))
    if not fast:
        report.update(networkConfig=dict(terrainRttMs=25, imageryP50Ms=50, imageryP95Ms=1100, imageryMaxMs=2300))
    for name, case in report['cases'].items():
        case['networkProfile'] = profile
        url = 'http://127.0.0.1:8000/demo/globe/?imagery=tianditu-img-c&profile=desktop'
        case.update(proxyStats=dict(terrain200=3, terrain404=1, terrainOther=0, fixtureKnownMatches=4,
                                    fixtureOutsideCapture404=0, fixtureOutsideCapturePatches=[]), metrics={}, cleanup=ZERO,
                    targetUrl=url + ('&execution=direct' if name.endswith('-direct') else ''))
        ids = COMMON_GATES | CURRENT_GATES[case['scenario']]
        case['gates'] = [dict(id=k, observed=16.7, passed=True, threshold='<= 16.7 ms') for k in sorted(ids)]
        gates = {g['id']: g for g in case['gates']}
        m = case['metrics']
        if 'startup.ttTargetMs' in gates:
            m.update(ttTargetMs=1000)
            gates['startup.ttTargetMs'].update(observed=1000, threshold='<= 2500 ms' if fast else '<= 4000 ms')
        if 'tilt.maximumAtomicMs' in gates:
            m.update(maximumAtomicMs=2, coldTilt=dict(releaseAt=100, ttTargetMs=1000, horizonFirstDetailMs=150,
                maxL0TerrainPct=0, maxL0ImageryPct=0, gpu=dict(peakGpuGeometryMiB=30, peakGpuTotalMiB=200)))
            frame = dict(executed=True, view=dict(tiltDegrees=78),
                         foreground=dict(pixels=100, covered=100, imagery={'13': 50, '15': 50}))
            pair = dict(pixels=100, exactlyOneLevel=0, atLeastTwoLevels=12)
            case.update(schema='terra.ux-streaming-eval.v1', checkpoints=dict(
                plus1500ms=dict(frame, sampleAt=1657.4, at=1710),
                settled=dict(frame, sampleAt=3200, at=3300, screenDetail=dict(plus1500ms=pair))))
            gates['tilt.ttTargetMs'].update(observed=1000, threshold='<= 1800 ms' if fast else '<= 3000 ms')
            gates['tilt.horizonFirstDetailMs'].update(observed=150, threshold='<= 800 ms')
            gates['tilt.peakGpuGeometryMiB'].update(observed=30, threshold='<= 30 MiB')
        if 'mixed.progressiveSteps' in gates:
            m.update(maximumAtomicMs=2, progressiveStepsDuringSlowLoad=2,
                     postBurst=dict(lastSubmit=26.7, fixedPoseProgressiveSteps=2, visibleTargetMs=823.3,
                                    settledAfterSubmitMs=850))
            fixed = dict(verified=True, firstAt=50, readyAt=850, steps=[dict(at=100), dict(at=400)])
            case['checkpoints'] = dict(settled=dict(fixedProgress=fixed))
        for key, gate in gates.items():
            if key.endswith('maximumAtomicMs'):
                gate.update(observed=2, threshold='<= 2.5 ms')
            if key.endswith(('gpuPeakMiB', 'peakGpuTotalMiB')):
                gate.update(observed=200, threshold='<= 240 MiB')
            if key.endswith(('maxL0TerrainPct', 'maxL0ImageryPct')):
                gate.update(observed=0, threshold='<= 10%')
            if key.endswith(('progressiveSteps', 'fixedPoseProgressiveSteps', 'progressiveImagerySteps')):
                gate.update(observed=2, threshold='>= 2')
        for phase, label, dom_id in PHASES[case['scenario']]:
            if phase in ('leg1', 'leg2', 'coldTilt'):
                window = dict(imagery=dict(completed=4, lastEndMs=900, afterLastMs=100),
                              imageryTransfers=dict(count=4, peak=2, occupiedMs=60, packedMs=30))
                m.setdefault(phase, {}).update(imagery200=4, requestWindows=window)
                case.setdefault('tiles', []).append(dict(label=label, settled=dict(keys=2), completed=4,
                    completedBytes=dict(final=60, intermediate=20, unbound=15, duplicate=5)))
            if not dom_id:
                continue
            metrics = case['metrics'].setdefault(phase, {}) if phase else case['metrics']
            if phase.startswith('leg'):
                metrics.update(maximumAtomicMs=2, ttTargetMs=1000, maxVisualFreezeMs=100,
                               progressiveImageryStepCount=2, gpu=dict(peakGpuTotalMiB=200))
                gates[label + '.ttTargetMs'].update(observed=1000, threshold='<= 1500 ms' if fast else '<= 2500 ms')
                gates[label + '.maxVisualFreezeMs'].update(observed=100, threshold='<= 500 ms')
            metrics['inputToSubmitP95Ms'] = 16.7
            metrics['inputTimings'] = dict(complete=True, allTrusted=True, acceptedInputs=1, eventCount=1,
                domToSubmitMs=dict(count=1, p95=16.7), flushToSubmitMs=dict(count=1, p95=16.7),
                dispatchMs=dict(count=1, p95=0), effectiveDispatchMs=dict(count=1, p95=0),
                timestampToSubmitMs=dict(count=1, p95=16.7),
                receipts=[dict(type='wheel', batch=1, submittedBatch=2, input=10, dom=10, applied=11, submitted=26.7)])
    return report


def flight_replay():
    return dict(hardware=True, rendererTraceRequested=True, acquisition=False, group='J',
                postFlightLimitMs=1500, atomicLimitMs=2.5, cleanup=True, runnerExitCode=0,
                processCleanup=dict(browserStopped=True, profileRemoved=True, fixtureServerStopped=True),
                status='passed', rendererFrameBudgetStatus='passed',
                cases=[dict(execution=mode, accepted=True, atomic=dict(maximumAtomicMs=2.5),
                            phases=[dict(name='after-flight', stableFromMs=1500)]) for mode in EXECUTIONS])


class CandidateChecks(unittest.TestCase):
    def test_current_thresholds_require_matching_measurements_without_rescoring(self):
        for scenario, key, change in [
            ('tilt-horizon', 'tilt.maxL0ImageryPct', dict(observed=99)),
            ('tilt-horizon', 'tilt.peakGpuGeometryMiB', dict(threshold='<= 80 MiB')),
            ('zoom-deep', 'zoom-45km-to-7.4km.gpuPeakMiB', dict(threshold='<= 256 MiB')),
            ('zoom-deep', 'zoom-7.4km-to-2.5km.maximumAtomicMs', dict(observed=4)),
            ('mixed-interrupt-tail', 'mixed.progressiveSteps', dict(threshold='>= 1'))]:
            report = measured_replay()
            name = 'ux-' + scenario + '-direct'
            case = report['cases'][name]
            if key == 'tilt.maxL0ImageryPct':
                case['metrics']['coldTilt']['maxL0ImageryPct'] = 99
            next(g for g in case['gates'] if g['id'] == key).update(change)
            result = ux_results(report, 'fast')
            self.assertTrue(result['passed'])
            self.assertEqual(result['unverifiedTargetCases'], [name])
            self.assertFalse(result['currentEvidence'], key)

    def test_fast_tail_uses_verified_time_not_network_profile(self):
        case = measured_replay()['cases']['ux-mixed-interrupt-tail-worker']
        fixed = case['checkpoints']['settled']['fixedProgress']
        fixed.update(readyAt=626.7, steps=[])
        case['metrics']['postBurst'].update(visibleTargetMs=600, fixedPoseProgressiveSteps=0)
        gate = next(g for g in case['gates'] if g['id'] == 'mixed.fixedPoseProgressiveSteps')
        gate.update(observed=0, threshold='N/A (fast)')
        for profile in ('fast', 'realistic', 'live-18766'):
            self.assertTrue(measured_targets(case, profile))
        fixed['readyAt'] += .001
        self.assertFalse(measured_targets(case, 'fast'))
        gate.update(passed=False, threshold='>= 2')
        self.assertTrue(measured_targets(case, 'fast'))
        fixed['verified'] = False
        self.assertFalse(measured_targets(case, 'fast'))

    def test_lifetime_peak_is_one_observation_not_an_extra_gate(self):
        report = measured_replay()
        key = 'ux-zoom-deep-worker'
        for leg in ('leg1', 'leg2'):
            report['cases'][key]['metrics'][leg].update(lifetimeMaximumAtomicMs=12.7,
                                                       lifetimeMaximumAtomicOperation='upload-validation')
        result = ux_results(report, 'fast')
        self.assertTrue(result['currentEvidence'] and result['passed'])
        self.assertEqual(set(result['atomicByCase']), UX_CASES)
        self.assertEqual(result['atomicByCase'][key]['lifetimeMaximumAtomicMs'], 12.7)
        self.assertEqual(result['atomicByCase'][key]['lifetimeMaximumAtomicOperation'], 'upload-validation')
        self.assertIsNone(result['atomicByCase']['ux-startup-cold-direct']['lifetimeMaximumAtomicMs'])

    def test_dom_is_independent_of_raw_gate_but_requires_every_matched_phase(self):
        report = measured_replay()
        key = 'ux-zoom-deep-worker'
        case = report['cases'][key]
        raw = next(g for g in case['gates'] if g['id'] == 'zoom-45km-to-7.4km.inputToSubmitP95Ms')
        raw.update(passed=False, observed=26.7)
        case['metrics']['leg1']['inputToSubmitP95Ms'] = 26.7
        inputs = case['metrics']['leg1']['inputTimings']
        inputs['receipts'][0]['input'] = 0
        for k in ('dispatchMs', 'effectiveDispatchMs', 'timestampToSubmitMs', 'flushToSubmitMs'):
            inputs[k]['p95'] += 10
        case['gatesPassed'] = report['gatesPassed'] = False
        result = ux_results(report, 'fast')
        self.assertFalse(result['passed'])
        self.assertTrue(result['sdkDom']['passed'])
        self.assertEqual(result['sdkDom']['phasesPassed'], 10)
        leg = result['timings'][key + '/leg1']
        self.assertFalse(leg['inputGatePassed'])
        self.assertTrue(leg['rawInputConsistent'])
        self.assertEqual(leg['inputToSubmitP95Ms'], 26.7)
        self.assertEqual((leg['timestampToSubmitP95Ms'], leg['effectiveDispatchP95Ms']), (26.7, 10))
        for change in (dict(complete=False), dict(receipts=[]), dict(acceptedInputs=2), dict(allTrusted=False),
                       dict(receipts=[dict(inputs['receipts'][0], submittedBatch=0)]),
                       dict(receipts=[dict(inputs['receipts'][0], submitted=28.1)]),
                       dict(domToSubmitMs=dict(count=1, p95=16.8))):
            case['metrics']['leg1']['inputTimings'] = {**inputs, **change}
            self.assertEqual(ux_results(report, 'fast')['sdkDom']['failures'], [key + '/leg1'])
        del case['metrics']['leg1']
        self.assertFalse(ux_results(report, 'fast')['sdkDom']['passed'])

    def test_gate_substitution_and_contradictory_raw_scores_do_not_qualify(self):
        for name, key in [('ux-mixed-interrupt-tail-direct', 'mixed.progressiveSteps'),
                          ('ux-tilt-horizon-direct', 'tilt.maxL0ImageryPct'),
                          ('ux-zoom-deep-worker', 'zoom-45km-to-7.4km.maximumAtomicMs')]:
            report = measured_replay()
            gate = next(g for g in report['cases'][name]['gates'] if g['id'] == key)
            gate['id'] = 'unrelated'
            self.assertFalse(ux_results(report, 'fast')['currentEvidence'])
        report = measured_replay()
        case = report['cases']['ux-zoom-deep-worker']
        raw = next(g for g in case['gates'] if g['id'] == 'zoom-45km-to-7.4km.inputToSubmitP95Ms')
        raw['observed'] = 33.1
        result = ux_results(report, 'fast')
        self.assertTrue(result['passed'] and result['sdkDom']['passed'])
        self.assertFalse(result['currentEvidence'])
        raw['observed'] = 16.7
        inputs = case['metrics']['leg1']['inputTimings']
        for k in ('dispatchMs', 'effectiveDispatchMs', 'timestampToSubmitMs', 'flushToSubmitMs'):
            saved = inputs.pop(k)
            self.assertFalse(ux_results(report, 'fast')['currentEvidence'])
            inputs[k] = saved

    def test_distinct_inputs_can_share_one_flush(self):
        report = measured_replay()
        inputs = report['cases']['ux-zoom-deep-direct']['metrics']['leg1']['inputTimings']
        inputs['eventCount'] = inputs['acceptedInputs'] = 2
        for k in ('dispatchMs', 'effectiveDispatchMs', 'timestampToSubmitMs', 'domToSubmitMs'):
            inputs[k]['count'] = 2
        inputs['receipts'].append(dict(inputs['receipts'][0], input=11, dom=11))
        self.assertTrue(ux_results(report, 'fast')['currentEvidence'])
        inputs['receipts'][1] = inputs['receipts'][0].copy()
        self.assertFalse(ux_results(report, 'fast')['currentEvidence'])

    def test_same_web_download(self):
        files = {k: 'a' * 64 for k in WEB_FILES}
        files['LICENSE'] = hashlib.sha256((ROOT / 'sdk/LICENSE').read_bytes()).hexdigest()
        package = dict(schema='terra.web-release.v1', abi=55, protocol=9,
                       files={k: v for k, v in files.items() if k != 'manifest.json'})
        manifest = dict(schema='terra.lightweight-release.v1', abi=55, protocol=9,
                        files={'web/' + k: v for k, v in files.items()})
        manifest['id'] = hashlib.sha256(json.dumps(manifest['files'], separators=(',', ':')).encode()).hexdigest()
        product = dict(downloadSha256='b' * 64, downloadManifestSha256=files['manifest.json'])
        self.assertTrue(download_evidence(manifest, files, package, product, product, product))
        for change in (dict(downloadSha256='c' * 64), dict(downloadManifestSha256=None)):
            self.assertFalse(download_evidence(manifest, files, package, product, product, {**product, **change}))
        self.assertFalse(download_evidence(dict(manifest, id='c' * 64), files, package, product, product, product))
        package['files']['README.md'] = 'c' * 64
        self.assertFalse(download_evidence(manifest, files, package, product, product, product))
        files['LICENSE'] = 'a' * 64
        package['files'] = {k: v for k, v in files.items() if k != 'manifest.json'}
        manifest['files'] = {'web/' + k: v for k, v in files.items()}
        manifest['id'] = hashlib.sha256(json.dumps(manifest['files'], separators=(',', ':')).encode()).hexdigest()
        self.assertFalse(download_evidence(manifest, files, package, product, product, product))

    def test_versioned_fixture_requires_both_hashes(self):
        report = measured_replay()
        desc = fixture_descriptor(True)
        report['terrainFixture'] = desc
        self.assertFalse(ux_results(report, 'fast')['currentEvidence'])
        report['fixtureId'] = desc['terrain200Id']
        self.assertTrue(ux_results(report, 'fast')['currentEvidence'])
        report['interactionFixtureSha256'] = desc['parentSha256']
        self.assertTrue(matching_terrain_fixture(report, product=True))
        report['terrainFixture'] = dict(desc, supplementSha256=None)
        self.assertFalse(matching_terrain_fixture(report, product=True))
        self.assertFalse(ux_results(report, 'fast')['currentEvidence'])

    def test_fixture_boundary_invalidates_evidence_only(self):
        report = measured_replay()
        self.assertTrue(ux_results(report, 'fast')['currentEvidence'])
        key = 'ux-tilt-horizon-direct'
        original = report['cases'][key]['proxyStats']
        for change in (dict(terrainOther=1), dict(fixtureOutsideCapturePatches=[{}]), dict(fixtureKnownMatches=3)):
            report['cases'][key]['proxyStats'] = dict(original, **change)
            self.assertFalse(ux_results(report, 'fast')['currentEvidence'])
        report['cases'][key]['proxyStats'] = original
        report['cases'][key]['proxyStats']['fixtureOutsideCapture404'] = 2
        result = ux_results(report, 'fast')
        self.assertTrue(result['passed'] and result['sdkDom']['passed'])
        self.assertEqual(result['fixtureOutsideCapture404'][key], 2)
        self.assertFalse(result['currentEvidence'])
        del report['cases'][key]['proxyStats']
        self.assertFalse(ux_results(report, 'fast')['fixtureComplete'])

    def test_phase_delivery_and_pixel_evidence(self):
        case = measured_replay()['cases']['ux-zoom-deep-direct']
        case['metrics']['leg1'].update(imagery200=4, requestWindows=dict(imageryTransfers=dict(peak=6)),
                                       fixedPose=dict(verified=True, visibleTargetMs=711))
        case['tiles'] = [dict(label='zoom-45km-to-7.4km', settled=dict(keys=2), completed=4,
                              completedBytes=dict(final=60, intermediate=20, unbound=15, duplicate=5))]
        leg = dict(phase_results(case))['leg1']
        self.assertEqual(leg['completedBytes']['effectiveFraction'], 0.8)
        self.assertEqual(leg['completedBytes']['unused'], 20)
        self.assertEqual(leg['imageryTransfers']['peak'], 6)
        self.assertIsNone(leg['transferCountMatches'])
        transfers = leg['imageryTransfers']
        for count in (3, 4, 5):
            transfers['count'] = count
            self.assertEqual(dict(phase_results(case))['leg1']['transferCountMatches'], count == 4)
        self.assertEqual(leg['fixedPose']['visibleTargetMs'], 711)
        case['tiles'][0]['completed'] = 3
        self.assertIsNone(dict(phase_results(case))['leg1']['completedBytes'])
        older = ux_results(replay(), 'fast')
        self.assertFalse(older['sdkDom']['passed'])
        self.assertIsNone(older['timings']['ux-zoom-deep-worker/leg1']['completedBytes'])
        tilt = measured_replay()['cases']['ux-tilt-horizon-direct']
        result = dict(phase_results(tilt))['coldTilt']['foreground1500']
        self.assertEqual((result['atLeastTwoLevels'], result['sameScreen']['atLeastTwoLevels']), (0, 12))
        self.assertEqual(result['elapsedMs'], 1557.4)
        self.assertEqual(result['evidence'], 'sameScreen')

    def test_foreground_evidence_needs_a_timed_pair_on_both_backends(self):
        name = 'ux-tilt-horizon-worker'
        for missing, expected in [('releaseAt', 'unavailable'), ('sampleAt', 'unavailable'),
                                  ('settledClock', 'unavailable'), ('screenDetail', 'histogramLowerBound'),
                                  ('skipped', 'unavailable')]:
            report = measured_replay()
            case = report['cases'][name]
            points = case['checkpoints']
            if missing == 'skipped':
                points['plus1500ms'] = dict(executed=False, skippedReason='hal_validating')
            elif missing == 'releaseAt':
                del case['metrics']['coldTilt']['releaseAt']
            elif missing == 'sampleAt':
                del points['plus1500ms']['sampleAt']
            else:
                del points['settled']['sampleAt' if missing == 'settledClock' else 'screenDetail']
            result = ux_results(report, 'fast')
            self.assertTrue(result['passed'])
            self.assertFalse(result['currentEvidence'] or result['foreground1500Complete'])
            self.assertEqual(result['timings'][name + '/coldTilt']['foreground1500']['evidence'], expected)

    def test_grid_coverage_is_separate_from_historical_pairing(self):
        report = measured_replay()
        for mode in EXECUTIONS:
            self.assertFalse(ux_results(report, 'fast')['foreground1500GridComplete'])
            case = report['cases']['ux-tilt-horizon-' + mode]
            pair = case['checkpoints']['settled']['screenDetail']['plus1500ms']
            pair['localGrid'] = dict(width=10, height=10, atLeastOneLevel=[1] * 12 + [0] * 68,
                                     atLeastTwoLevels=[1] * 12 + [0] * 68)
        result = ux_results(report, 'fast')
        self.assertTrue(result['foreground1500GridComplete'] and result['currentEvidence'])
        case['checkpoints']['plus1500ms']['sampleAt'] = 300
        self.assertFalse(ux_results(report, 'fast')['foreground1500GridComplete'])

    def test_sample_tolerance_uses_readback_start_even_if_the_view_already_settled(self):
        report = measured_replay()
        name = 'ux-tilt-horizon-direct'
        # The target was reached at +1000 ms. Use the final captured witness at +3100 ms.
        for delta, valid in [(1494.99, False), (1495, True), (1750, True), (1750.01, False)]:
            report['cases'][name]['checkpoints']['plus1500ms'].update(sampleAt=100 + delta, at=200 + delta)
            result = ux_results(report, 'fast')
            self.assertEqual(result['currentEvidence'], valid)
            self.assertEqual(result['timings'][name + '/coldTilt']['foreground1500']['sampleAt'], 100 + delta)

    def test_diagnostic_breakdown_preserves_raw_failures(self):
        report = replay()
        case = report['cases']['ux-mixed-interrupt-tail-worker']
        for gate, key in zip(case['gates'], ('mixed.domToSubmitP95Ms', 'mixed.inputToSubmitP95Ms', 'mixed.ttTargetMs')):
            gate.update(id=key, passed=False)
        case['gatesPassed'] = report['gatesPassed'] = False
        result = ux_results(report, 'fast')
        self.assertEqual((result['gatesPassed'], result['gates'], result['casesPassed']), (113, 116, 7))
        self.assertEqual(set(result['failureGroups']), {'domToSubmit', 'eventToSubmit', 'deliveryAndConvergence'})
        self.assertEqual(result['transport'], 'gateway-diagnostic')
        self.assertFalse(result['currentEvidence'])
        with self.assertRaises(ValueError):
            ux_results({**report, 'mode': 'offline-multi-origin-diagnostic'}, 'fast')

    def test_get_transfer_structure_is_required_only_offline(self):
        report = measured_replay()
        key = 'ux-tilt-horizon-worker'
        window = report['cases'][key]['metrics']['coldTilt']['requestWindows']
        window['imageryTransfers']['count'] = 3  # Caching or late requests can leave unmatched entries.
        result = ux_results(report, 'fast')
        self.assertTrue(result['currentEvidence'])
        self.assertFalse(result['timings'][key + '/coldTilt']['transferCountMatches'])
        window['imageryTransfers']['packedMs'] = 5
        del report['cases']['ux-zoom-deep-direct']['tiles'][0]
        del report['cases']['ux-zoom-deep-worker']['metrics']['leg2']['requestWindows']
        result = ux_results(report, 'fast')
        self.assertTrue(result['passed'])
        self.assertFalse(result['currentEvidence'] or result['frozenReferenceEvidence'])
        self.assertEqual(set(result['missingTransferEvidence']),
                         {key + '/coldTilt', 'ux-zoom-deep-direct/leg1', 'ux-zoom-deep-worker/leg2'})
        live = measured_replay('live-18766')
        live.update(mode='live-18766', port=18766, onlineCleanupPassed=True,
                    postUpstreamState=dict(serviceActive=True, upstreamSockets=[]))
        for case in live['cases'].values():
            case['targetUrl'] = case['targetUrl'].replace(':8000', ':18766')
            case.pop('tiles', None)
        self.assertTrue(ux_results(live, 'live-18766')['currentEvidence'])

    def test_frozen_reference_keeps_failures_separate_and_checks_both_tracks(self):
        product = dict(release=dict(id='runtime'), fixtureId='base', terrainFixture=fixture_descriptor(True),
                       downloadSha256='archive', downloadManifestSha256='manifest')
        cases = {k: dict(status='passed', runnerExit=0, profileRemoved=True, cleanup=ZERO,
                         fixtureMismatches=[]) for k in PRODUCT}
        original = dict(product, cases=cases, suite='all', passed=True, fixtureClosed=True, nativeExit=[0, 0],
                        repositoryMismatches=[], terrainFixture=fixture_descriptor(False),
                        interactionFixtureSha256=fixture_descriptor(False)['parentSha256'])
        fast, realistic = measured_replay(), measured_replay('realistic')
        self.assertTrue(frozen_reference(product, original, fast, realistic)['complete'])
        self.assertFalse(frozen_reference(original, original, fast, realistic)['complete'])
        gap = [2, -134217728, 109051904, -54132736]
        key = 'interaction-interrupt-direct'
        cases[key].update(status='failed', runnerExit=1, error='Terrain record returned HTTP 503',
                          fixtureMismatches=[['uncaptured interaction terrain', gap]])
        original.update(passed=False, repositoryMismatches=cases[key]['fixtureMismatches'])
        stats = fast['cases']['ux-tilt-horizon-direct']['proxyStats']
        stats.update(fixtureKnownMatches=3, fixtureOutsideCapture404=1,
                     fixtureOutsideCapturePatches=[dict(key=gap, status=404)])
        mixed = realistic['cases']['ux-mixed-interrupt-tail-worker']
        mixed['metrics']['progressiveStepsDuringSlowLoad'] = 1
        next(g for g in mixed['gates'] if g['id'] == 'mixed.progressiveSteps').update(observed=1, passed=False)
        mixed['gatesPassed'] = realistic['gatesPassed'] = False
        ref = frozen_reference(product, original, fast, realistic)
        self.assertTrue(ref['complete'])
        self.assertFalse(ref['product']['passed'] or ref['realistic']['passed'] or ref['fast']['currentEvidence'])
        self.assertEqual(ref['product']['casesPassed'], 41)
        self.assertEqual(ref['realistic']['casesPassed'], 7)
        for obj, field, value in [(original, 'downloadSha256', 'another'), (original, 'repositoryMismatches', []),
                                  (original, 'terrainFixture', fixture_descriptor(True)), (original, 'passed', True),
                                  (cases[key], 'profileRemoved', False), (cases[key], 'error', 'timeout'),
                                  (realistic, 'release', dict(id='another')), (fast, 'localGateway', None),
                                  (stats, 'fixtureOutsideCapturePatches', [dict(key=[2, 0, 1, 2], status=404)])]:
            saved, obj[field] = obj[field], value
            self.assertFalse(frozen_reference(product, original, fast, realistic)['complete'], field)
            obj[field] = saved
        cases['extra'] = cases.pop('interaction-outward-scale-worker')
        self.assertFalse(frozen_reference(product, original, fast, realistic)['complete'])
        cases.pop('extra')
        self.assertFalse(frozen_reference(product, original, fast, realistic)['complete'])

    def test_product_labels_and_cleanup(self):
        cases = {name: dict(status='passed', runnerExit=0, profileRemoved=True, cleanup=ZERO) for name in PRODUCT}
        report = dict(cases=cases, fixtureClosed=True, fixtureId='offline', repositoryMismatches=[], nativeExit=[0, 0])
        self.assertEqual(len(cases), 42)
        self.assertTrue(product_evidence(report, PRODUCT))
        cases['consumer']['cleanup'] = dict(ZERO, requests=1)
        self.assertFalse(product_evidence(report, PRODUCT))
        cases['extra'] = dict(cases.pop('consumer'), cleanup=ZERO)
        self.assertFalse(product_evidence(report, PRODUCT))

    def test_summary_size_references_and_exact_product_suite(self):
        args = SimpleNamespace(release=Path('sdk/manifest.json'), product=Path('product.json'),
                               fast=Path('fast.json'), realistic=Path('realistic.json'),
                               deployed=None, live=None, b2=[Path('flight.json')])
        assets = {'terra_browser_bundle.js': b'j' * (500 * 1024), 'terra_worker.js': b'w',
                  'terra_sdk.wasm': b'm' * (150 * 1024 + 1)}
        manifest = dict(id='runtime', abi=55, protocol=9, files={
            'web/' + k: hashlib.sha256(v).hexdigest() for k, v in assets.items()})
        cases = {k: dict(status='passed', runnerExit=0, profileRemoved=True, cleanup=ZERO) for k in PRODUCT}
        product = dict(suite='all', passed=True, cases=cases, fixtureClosed=True, nativeExit=[0, 0],
                       terrainFixture=fixture_descriptor(False), repositoryMismatches=[], fixtureId='base')
        reports = {args.product: product, args.fast: measured_replay(), args.realistic: measured_replay('realistic'),
                   args.b2[0]: dict(flight_replay(), fixture=dict(sha256='fixture'))}
        for report in reports.values():
            report['release'] = 'runtime'
        reports[args.release] = manifest
        with patch('report_web_candidate.read', lambda p, *args: reports[p]), \
             patch.object(Path, 'read_bytes', lambda p: assets[p.name]):
            result = summarize(args)
            bundle = result['checks']['bundle']
            self.assertTrue(result['suppliedChecksPassed'])
            self.assertFalse(result['currentCandidate']['automatedChecksPassed'])
            self.assertEqual((bundle['bytes'], bundle['sizeReferenceBytes']), (665602, 665600))
            self.assertEqual((bundle['wasmBytes'], bundle['wasmSizeReferenceBytes']), (153601, 153600))
            self.assertFalse(bundle['withinSizeReference'])
            self.assertFalse(bundle['wasmWithinSizeReference'])
            added = {f'interaction-outward-{kind}-{mode}' for kind in ('scale', 'sweep') for mode in EXECUTIONS}
            self.assertTrue(added <= PRODUCT)
            for replaced in (False, True):
                product['cases'] = {k: v for k, v in cases.items() if k not in added}
                if replaced:
                    product['cases'].update({'wrong-' + k: cases[k] for k in added})
                with self.assertRaisesRegex(ValueError, 'Incomplete 42-case suite'):
                    summarize(args)
            product['cases'] = cases
            assets['terra_sdk.wasm'] += b'changed'
            with self.assertRaisesRegex(ValueError, 'Asset mismatch for terra_sdk.wasm'):
                summarize(args)

    def test_m3_lru_requires_a_real_sample_without_rescoring_the_original(self):
        report = measured_replay()
        for mode in EXECUTIONS:
            report['cases']['ux-mixed-interrupt-tail-' + mode]['metrics']['lru'] = dict(hits=30, evictions=60, hitRatio=.3333)
        row = report['cases']['ux-mixed-interrupt-tail-worker']['metrics']['lru']
        for hits, evictions, ratio, expected in ((3, 7, .3, True), (2, 8, .2, False), (61, 61, .5, False),
                                                  (0, 0, 1, None), (1, 10, 1, None), (None, 3, 0, None)):
            row.update(hits=hits, evictions=evictions, hitRatio=ratio)
            result = ux_results(report, 'fast')
            self.assertTrue(result['passed'])
            m3 = result['m3Lru']
            self.assertIs(m3['cases']['worker']['passed'], expected)
            self.assertEqual((m3['complete'], m3['passed']), (expected is not None, expected is True))

    def test_b2_official_site_binds_configuration_terrain_and_runtime(self):
        site, web = Path('repeat/site'), Path('sdk/web')
        cfg = json.loads(B2_CASE.read_bytes())
        release = dict(id='runtime', abi=55, protocol=9)
        phases = [dict(name=k, ready=True, endpoint=True, scene=dict(terrain=dict(targetMet=True),
                   imagery=dict(targetMet=True))) for k in ('initial', 'after-flight')]
        records = dict(sha256=B2_FIXTURE['sha256'], recordCount=4882, missingKeys=[])
        run = dict(release=release, configuration=cfg, fixture=B2_FIXTURE, imagery='B1 local 256-pixel tile',
                   cases=[dict(execution=m, records=records, phases=phases) for m in EXECUTIONS])
        assets = {site / name: name.encode() for name in B2_FILES}
        assets.update({site / 'case.json': json.dumps(dict(config=cfg)).encode(), B2_CASE: json.dumps(cfg).encode(),
                       site / 'candidate.json': json.dumps(release).encode(), site / 'test.js': b'driver',
                       ROOT / 'tests/web_sdk/lightweight_b2_test.js': b'driver', site / 'sdk.js': b'browser\n;adapter',
                       web / 'terra_browser_bundle.js': b'browser', site / 'public-worker.js': b'worker',
                       web / 'terra_worker.js': b'worker', site / 'terra_batch.wasm': b'wasm', web / 'terra_sdk.wasm': b'wasm'})
        digests = {k: hashlib.sha256(assets[site/k]).hexdigest() for k in B2_FILES}
        with patch('report_web_candidate.B2_FILES', digests), patch.object(Path, 'read_bytes', lambda p: assets[p]):
            path = Path('repeat/report.json')
            self.assertTrue(b2_inputs(path, run, web))
            for key in (*digests, 'test.js', 'sdk.js', 'public-worker.js', 'terra_batch.wasm', 'candidate.json'):
                saved = assets[site / key]
                assets[site / key] = b'other'
                self.assertFalse(b2_inputs(path, run, web), key)
                assets[site / key] = saved
            for obj, key, value in [(run, 'configuration', dict(cfg, stableMs=0)),
                                    (run, 'configuration', dict(cfg, motion=dict(cfg['motion'], durationMs=200))),
                                    (run, 'fixture', dict(B2_FIXTURE, originalSha256='other')),
                                    (records, 'sha256', 'other'), (records, 'recordCount', 4881)]:
                saved, obj[key] = obj[key], value
                self.assertFalse(b2_inputs(path, run, web), key)
                obj[key] = saved

    @patch('report_web_candidate.read', return_value={'terra-renderer-budget-begin': 1, 'terra-renderer-budget-end': 10})
    @patch('report_web_candidate.gzip.open')
    def test_b2_order_and_diagnostic_trace(self, stream, _read):
        def markers(start):
            return [json.dumps(dict(name='terra-renderer-budget-' + k, ts=(start + t) * 1000, pid=1, tid=1,
                                    cat='blink.user_timing', args=dict(data=dict(navigationId=str(start))))).encode()
                    for k, t in (('begin', 1), ('end', 10))]

        traces = {f'repeat{i}': markers(start) for i, start in enumerate((100, 120, 150), 1)}
        stream.side_effect = lambda path: nullcontext(traces[path.parent.name])
        cfg = dict(id='beijing-oblique-flight-v1', terrainPixelError=1.25, imageryPixelError=1.25, acceptanceMs=30000)
        runs = [dict(configuration=cfg, observationMs=30000, allocationProfile=False,
                     cases=[dict(rendererTrace={}, phases=[dict(name='initial')]) for _ in EXECUTIONS],
                     rendererFrameBudget={m: dict(clockOffsetMs=start, accepted=True) for m in EXECUTIONS})
                for start in (100, 120, 150)]
        paths = [Path(f'repeat{i}/report.json') for i in (1, 2, 3)]
        self.assertTrue(ordered_b2(paths, runs))
        runs[0]['rendererFrameBudget']['worker']['accepted'] = False
        self.assertFalse(ordered_b2(paths, runs))
        self.assertTrue(ordered_b2(paths, runs, require_timing=False))
        self.assertFalse(ordered_b2(paths, runs[::-1], require_timing=False))
        runs[0]['rendererFrameBudget']['worker']['accepted'] = True
        self.assertFalse(ordered_b2(paths[:2], runs[:2]))
        self.assertFalse(ordered_b2(paths, [runs[0], runs[0], runs[2]]))
        self.assertFalse(ordered_b2(paths, runs[::-1]))
        self.assertFalse(ordered_b2(paths[:2] + [Path('repeat4/report.json')], runs))
        for row, field in [(runs[1]['cases'][0]['rendererTrace'], 'cold'),
                           (runs[1]['cases'][0]['rendererTrace'], 'coldUploads'),
                           (runs[2]['cases'][1]['phases'][0], 'tileAudit')]:
            row[field] = []
            self.assertFalse(ordered_b2(paths, runs))
            del row[field]
        for fake in (markers(100), [row.replace(b'"120"', b'"100"') for row in markers(120)],
                     markers(120) + markers(120), markers(120)[:1], markers(120) + [b'disabled-by-default-v8.gc']):
            traces['repeat2'] = fake
            self.assertFalse(ordered_b2(paths, runs))

    def test_identity(self):
        for field in ('protocol', 'workerProtocol'):
            self.assertEqual(runtime_id({'release': {'id': 'r', 'abi': 55, field: 9}}), 'r')
        with self.assertRaises(ValueError):
            runtime_id({'release': {'id': 'r', 'abi': 55, 'protocol': 8}})

    def test_one_failure_cannot_be_hidden_by_a_passing_summary(self):
        report = replay()
        self.assertEqual(ux_results(report, 'fast')['gatesPassed'], 116)
        case = report['cases']['ux-zoom-deep-worker']
        case['gates'][0]['passed'] = False
        with self.assertRaises(ValueError):
            ux_results(report, 'fast')
        report['gatesPassed'] = case['gatesPassed'] = False
        checked = ux_results(report, 'fast')
        self.assertEqual((checked['casesPassed'], checked['gatesPassed']), (7, 115))
        self.assertFalse(checked['passed'])

    def test_incomplete_or_unclosed(self):
        missing = measured_replay()
        del missing['nativeExit']
        self.assertFalse(ux_results(missing, 'fast')['currentEvidence'])
        missing['nativeExit'] = -9
        with self.assertRaisesRegex(ValueError, 'Offline fixture incomplete'):
            ux_results(missing, 'fast')
        for field, value in [('cases', {}), ('gatewayExit', 1), ('fixtureServerClosed', False)]:
            with self.assertRaises(ValueError):
                ux_results({**replay(), field: value}, 'fast')
        report = replay()
        report['cases']['ux-startup-cold-direct']['gates'].pop()
        with self.assertRaises(ValueError):
            ux_results(report, 'fast')

    def test_flight(self):
        report = flight_replay()
        self.assertTrue(flight_results(report)['passed'])
        with self.assertRaisesRegex(ValueError, 'diagnostic'):
            flight_results({**report, 'allocationProfile': True})
        report['cases'][1]['atomic']['lifetimeMaximumAtomicMs'] = 2.6
        self.assertFalse(flight_results(report)['passed'])
        report['cases'].pop()
        with self.assertRaises(ValueError):
            flight_results(report)


if __name__ == '__main__':
    unittest.main()
