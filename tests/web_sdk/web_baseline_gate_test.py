import contextlib
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
import web_baseline_gate as gate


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


if __name__ == '__main__':
    unittest.main()
