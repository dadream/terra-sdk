import contextlib
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
import web_baseline_gate as gate
import run_web_baseline as replay


def measured(index, value=4300, *, candidate=False):
    return dict(id='candidate' if candidate else gate.BASE, environment=dict(gpu='card'),
                times={'fast': index, 'b2-0': index, 'b2-2': index},
                hashes={'fast': str(index), 'b2-0': 'a' + str(index), 'b2-2': 'c' + str(index)},
                metrics={'startup': (value, 4000)},
                automatedChecksPassed=False)


def pixels():
    for gl in ('webgl', 'webgl2'):
        for shape in ('quad', 'thin', 'explicit-uv'):
            for delta in (0, 1, 8, 9, 20, 28):
                for mip in ((False, True) if gl == 'webgl2' else (False,)):
                    yield dict(type=gl, geometry=shape, delta=delta, minified=mip, maximumError=2)
            for fade in (0, .5, 1):
                yield dict(type=gl, geometry=shape, kind='children', fade=fade)
        for kind in ('first-subtile-transform', 'closed-cut-gpu-handoff', 'log-depth'):
            yield dict(type=gl, kind=kind)


class DailyGate(unittest.TestCase):
    def setUp(self):
        self.frozen = gate.freeze([measured(1), measured(2, 4400), measured(3, 4350)], 3, 4)
        self.pairs = [(measured(i), measured(i + 1, 4390, candidate=True)) for i in (5, 7, 9)]

    def test_known_overrun_is_observed(self):
        result = gate.compare(self.frozen, self.pairs)
        self.assertTrue(result['passed'])
        self.assertEqual(result['metrics']['startup']['medianDelta'], 90)
        self.assertEqual(result['metrics']['startup']['tolerance'], 100)
        self.assertFalse(any(row['automatedChecksPassed'] for row in result['evidence']))

    def test_new_failure_even_within_noise(self):
        for a, b in self.pairs:
            a['metrics']['startup'] = (3999, 4000)
            b['metrics']['startup'] = (4001, 4000)
        self.assertFalse(gate.compare(self.frozen, self.pairs)['passed'])

    def test_worse_overrun_requires_confirmation(self):
        self.pairs[1][1]['metrics']['startup'] = (4500, 4000)
        self.assertTrue(gate.compare(self.frozen, self.pairs)['passed'])
        self.pairs[2][1]['metrics']['startup'] = (4500, 4000)
        result = gate.compare(self.frozen, self.pairs)
        self.assertEqual(result['regressions'], ['startup'])
        self.assertEqual(result['metrics']['startup']['failedPairs'], [2, 3])
        self.assertEqual(result['metrics']['startup']['worstDelta'], 200)

    def test_wrong_environment_chronology_and_reused_input(self):
        for key, value in [('environment', {'gpu':'another'}), ('times', {'fast':1}),
                           ('hashes', {'fast':'5'}), ('metrics', {'other':(20, 50)})]:
            with self.subTest(key=key):
                pairs = [(dict(self.pairs[0][0], **{key:value}), self.pairs[0][1]), *self.pairs[1:]]
                if key == 'hashes':
                    pairs[0][0][key] = dict(self.pairs[0][0][key], fast='1')
                with self.assertRaises(ValueError):
                    gate.compare(self.frozen, pairs)
        self.frozen['limits']['startup']['tolerance'] = 9000
        with self.assertRaises(ValueError):
            gate.compare(self.frozen, self.pairs)

    def test_pixels_and_extra_case_identity(self):
        rows = list(pixels())
        self.assertEqual(len(rows), 78)
        gate.pixels(rows, True)
        with self.assertRaises(ValueError):
            gate.pixels(rows, False)
        rows.extend(dict(type=gl, kind='pick-occluded-slope') for gl in ('webgl', 'webgl2'))
        gate.pixels(rows, False)
        with self.assertRaises(ValueError):
            gate.pixels(rows[1:] + [rows[-1]], False)
        rows[0]['maximumError'] = 3
        with self.assertRaises(gate.Failure):
            gate.pixels(rows, False)

    def test_online_cleanup(self):
        gate.online_cleanup(None, None)
        for report in ({}, {'onlineCleanupPassed':True, 'postUpstreamState':{'serviceActive':True}},
                       {'onlineCleanupPassed':True, 'postUpstreamState':{'serviceActive':True, 'upstreamSockets':[1]}}):
            with self.assertRaises(gate.Failure):
                gate.online_cleanup(report, None)

    def test_only_temporary_readback_conflicts_can_repeat_an_entire_profile(self):
        reason = {'evidence':'unavailable', 'unavailable':'hal_validating'}
        summary = dict(missingOnlyForeground=True, m3Lru={'passed':True}, casesPassed=2, gatesPassed=118,
                       failures={'startup':['slow']},
                       timings={'direct/coldTilt':{'foreground1500':reason}})
        with patch.object(gate.strict, 'ux_results', return_value=summary), patch.object(gate, 'ux_metrics'):
            self.assertEqual(gate.missing_screen({}, 'fast')['firstFailures'], summary['failures'])
            for why in ('missing sample clock', 'outside sample window', 'capture error'):
                with patch.dict(reason, unavailable=why):
                    self.assertIsNone(gate.missing_screen({}, 'fast'))
            with patch.dict(summary, missingOnlyForeground=False):
                self.assertIsNone(gate.missing_screen({}, 'fast'))
            with patch.dict(summary['m3Lru'], passed=False):
                self.assertIsNone(gate.missing_screen({}, 'fast'))
            with patch.object(gate, 'ux_metrics', side_effect=gate.Failure('resource budget')), \
                    self.assertRaises(gate.Failure):
                gate.missing_screen({}, 'fast')

    def test_first_capture_cannot_be_recycled_or_run_out_of_order(self):
        candidate = self.pairs[0][1]
        record = dict(firstRecordedAtNs=5.5, firstSha256='retry', secondSha256=candidate['hashes']['fast'])
        candidate['recaptures'] = {'fast':record}
        self.assertTrue(gate.compare(self.frozen, self.pairs)['passed'])
        for change in (dict(firstRecordedAtNs=4), dict(firstSha256='5'), dict(secondSha256='other')):
            with patch.dict(record, change), self.assertRaises(ValueError):
                gate.compare(self.frozen, self.pairs)

    def test_mercator_optimization_preserves_all_cameras_and_pixels(self):
        rows = []
        for trigger, work in (('off', 100), (4, 80), (3, 75)):
            frames = []
            for lat in (75, 80, 85, -75, -80, -85):
                radius = {75:360000, 80:260000, 85:180000}[abs(lat)]
                for i in range(5):
                    frames.append(dict(lat=lat, tilt=78 if i in (1, 2) else 0, heading=90 if i == 2 else 0,
                                       distance=2 * radius if i == 3 else radius, error=1.25, limits=[], measured=True,
                                       changedCoverage=0, maxDelta=8, draws=work, parentSavings=trigger != 'off'))
            rows.append(dict(trigger=trigger, textureCache='cold', resolverCache='cold', testContext='WebGL2 desktop Worker',
                             frames=frames, maxError=1.25, p95Draws=work, parentViews=30 if trigger != 'off' else 0,
                             requests=work, peakTextureBytes=work, reverseLevelChanges=0))
        gate.mercator_rows(rows)
        with self.assertRaises(ValueError):
            gate.mercator_rows(rows[1:])
        for field, value in (('error', 1.26), ('measured', False), ('changedCoverage', 1), ('maxDelta', 9)):
            with self.subTest(field=field), patch.dict(rows[1]['frames'][4], {field:value}), self.assertRaises(gate.Failure):
                gate.mercator_rows(rows)

    def test_cli_status_codes(self):
        for error, status in ((None, 0), (gate.Failure('cleanup'), 1), (ValueError('missing'), 2)):
            stream = io.StringIO()
            with patch.object(sys, 'argv', ['report', '--baseline-gate', 'pairs.json']), \
                    patch.object(gate, 'evaluate', side_effect=error, return_value=dict(passed=True)), \
                    contextlib.redirect_stdout(stream):
                self.assertEqual(gate.main(), status)
                self.assertEqual(json.loads(stream.getvalue())['passed'], status == 0)


class Replay(unittest.TestCase):
    def campaign(self):
        args = SimpleNamespace(output=Path('/fixtures'), resume=False, port=18785, reference=None,
                               candidate=None, cpu_count=12, recapture_missing_screen=False)
        with patch.dict(replay.os.environ, {'TERRA_UX_FIXED_POSE':'1', 'TERRA_TRACE_RENDERER_GC':'1',
                                            'LIGHTWEIGHT_B2_ACQUIRE':'1', 'LIGHTWEIGHT_B2_OBSERVE_MS':'2500'}), \
                patch.object(replay, 'prepare_host', return_value=('browser', {})):
            return replay.Campaign(args)

    def test_replay_cannot_inherit_acquisition_or_diagnostic_flags(self):
        campaign = self.campaign()
        self.assertEqual(campaign.env['TERRA_UX_TRACE_TILES'], '1')
        self.assertFalse({'TERRA_UX_FIXED_POSE', 'TERRA_TRACE_RENDERER_GC', 'LIGHTWEIGHT_B2_ACQUIRE',
                          'LIGHTWEIGHT_B2_OBSERVE_MS'} & set(campaign.env))
        with patch.object(campaign, 'step') as step:
            campaign.gl(Path('run'), 'trace1', replay.REFERENCE, gate.BASE)
        _, stage, command, settings, identity = step.call_args.args
        self.assertEqual((stage, identity), ('trace1', gate.BASE))
        self.assertEqual(command, ['bash', 'scripts/verify_lightweight_surface.sh'])
        self.assertEqual(settings['LIGHTWEIGHT_B2_RENDERER_TRACE'], '1')
        self.assertEqual(settings['LIGHTWEIGHT_TEST_RELEASE'], str(replay.REFERENCE['release']))
        self.assertNotIn('LIGHTWEIGHT_B2_ACQUIRE', settings)
        self.assertNotEqual(settings['LIGHTWEIGHT_TEST_PORT'], '18766')

    def test_three_pairs_in_fixed_order(self):
        campaign = self.campaign()
        campaign.candidate = {'site':Path('/fixture-b')}
        lock = dict(schema=gate.FREEZE, pairCount=3, baseline=gate.BASE)
        with patch.object(replay, 'read', return_value=lock), patch.object(gate, 'digest', return_value='A/A'), \
                patch.object(replay, 'retain') as retain, \
                patch.object(campaign, 'measure') as measure, patch.object(campaign, 'event'):
            self.assertEqual(campaign.run('pairs'), 0)
            self.assertEqual(retain.call_args.args[1]['freezeSha256'], 'A/A')
            self.assertEqual(retain.call_args.args[1]['pairs'][0], ['pair1-a/run.json', 'pair1-b/run.json'])
            self.assertEqual([call.args for call in measure.call_args_list],
                             [(f'pair{i}-{role}', role == 'a', False)
                              for i in (1, 2, 3) for role in ('a', 'b')])
        with patch.object(replay, 'read', return_value={'schema':gate.RESULT}), \
                patch.object(campaign, 'measure') as measure, self.assertRaises(ValueError):
            campaign.run('pairs')
        measure.assert_not_called()

    def test_new_pixel_harness_cannot_change_frozen_measurements(self):
        original = dict(schema=gate.FREEZE, frozenAtNs=100, environment=dict(pixelHelpers='old', gpu='card'),
                        calibrationHashes=[{'fast':'hash'}], limits={'atomic':{'tolerance':.1}})
        updated = dict(original, frozenAtNs=200, environment=dict(pixelHelpers='new', gpu='card'))
        replay.verify_pixel_refresh(original, updated)
        for patch_fields in (dict(frozenAtNs=50), dict(calibrationHashes=[{'fast':'different'}]),
                             dict(limits={'atomic':{'tolerance':.2}}), dict(environment=dict(pixelHelpers='new', gpu='other'))):
            with self.assertRaises(ValueError):
                replay.verify_pixel_refresh(original, dict(updated, **patch_fields))


if __name__ == '__main__':
    unittest.main()
