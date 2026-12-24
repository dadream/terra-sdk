"""Pin the partial foreground blur missed by the global collapse check."""
import itertools
import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
from report_web_tilt_detail import analyze, minimum_behind


def sample():
    def frame(time, counts):
        return dict(executed=True, at=time, view=dict(tiltDegrees=78, rangeMeters=6000),
                    foreground=dict(pixels=627513, covered=627513, imagery=counts))

    return dict(schema='terra.ux-streaming-eval.v1', scenario='ux-tilt-horizon',
                harnessPassed=True, networkProfile='live-18766', checkpoints=dict(
                    release=frame(100, {'13': 627513}),
                    plus500ms=dict(executed=False, skippedReason='validating'),
                    plus1500ms=frame(1647, {'13': 200423, '14': 427090}),
                    plus3000ms=frame(3026, {'13': 85277, '14': 508895, '15': 33341}),
                    settled=frame(17260, {'15': 85277, '16': 542236})))


class TiltDetailTest(unittest.TestCase):
    def test_taian(self):
        result = analyze(sample())['checkpoints']
        self.assertEqual(result['release']['atLeastTwoLevels'], 627513)
        self.assertEqual(result['plus500ms'], {'unavailable': 'validating'})
        self.assertEqual(result['plus1500ms']['elapsedMs'], 1547)
        self.assertEqual(result['plus1500ms']['atLeastTwoLevels'], 542236)
        self.assertEqual(result['plus3000ms']['atLeastTwoLevels'], 508895)
        self.assertEqual(result['settled']['atLeastOneLevel'], 0)

    def test_bound_over_all_possible_pairings(self):
        # Small populations exercise ties, holes in the level distribution,
        # improvements and regressions in different parts of a single frame.
        cases = list(itertools.combinations_with_replacement(range(4), 3))
        for current, final in itertools.product(cases, repeat=2):
            for gap in (1, 2):
                matching = min(sum(b - a >= gap for a, b in zip(current, order))
                               for order in itertools.permutations(final))
                self.assertEqual(minimum_behind(Counter(current), Counter(final), gap), matching)

    def test_release_skipped_preserves_other_samples(self):
        case = sample()
        points = case['checkpoints']
        points['release'] = dict(executed=False, skippedReason='hal_validating', at=304)
        historical = analyze(case)
        self.assertEqual(historical['elapsedOrigin'], 'unknown')
        self.assertIsNone(historical['checkpoints']['plus1500ms']['elapsedMs'])
        self.assertEqual(historical['checkpoints']['plus1500ms']['atLeastTwoLevels'], 542236)
        case['metrics'] = dict(coldTilt=dict(releaseAt=80))
        points['plus1500ms']['sampleAt'] = 1589.7
        points['settled']['screenDetail'] = dict(
            plus1500ms=dict(pixels=627513, exactlyOneLevel=85277, atLeastTwoLevels=542236),
            plus3000ms=dict(unavailable='different-camera'))
        result = analyze(case)['checkpoints']
        self.assertEqual(result['release']['unavailable'], 'hal_validating')
        self.assertEqual(result['plus1500ms']['elapsedMs'], 1509.7)
        self.assertEqual(result['plus1500ms']['sameScreen']['exactlyOneLevel'], 85277)
        self.assertEqual(result['plus3000ms']['unavailable'], 'different-camera')
        points['settled']['screenDetail']['plus1500ms']['atLeastTwoLevels'] -= 1
        with self.assertRaises(ValueError):
            analyze(case)

    def test_matching_histograms_can_hide_a_local_two_level_gap(self):
        case = sample()
        points = case['checkpoints']
        for key in ('plus1500ms', 'settled'):
            points[key]['foreground']['imagery'] = {'13': 85277, '15': 542236}
        points['settled']['screenDetail'] = dict(
            plus1500ms=dict(pixels=627513, exactlyOneLevel=0, atLeastTwoLevels=85277))
        report = analyze(case)['checkpoints']['plus1500ms']
        self.assertEqual(report['atLeastTwoLevels'], 0)
        self.assertEqual(report['sameScreen']['atLeastTwoLevels'], 85277)
        self.assertEqual(report['sameScreen']['atLeastTwoLevelsPct'], round(8527700 / 627513, 6))
        self.assertEqual(report['sameScreen']['worstCells'], {'unavailable': 'not-recorded'})
        points['plus1500ms']['all'] = {'wrongSource': 1}
        self.assertEqual(analyze(case)['checkpoints']['plus1500ms']['unavailable'], 'incorrect-source')

    def test_worst_local_fraction_uses_each_cells_actual_area(self):
        case = sample()
        points = case['checkpoints']
        points['plus1500ms']['foreground'] = dict(pixels=153, covered=153, imagery={'13': 3, '14': 3, '15': 147})
        points['settled']['foreground'] = dict(pixels=153, covered=153, imagery={'15': 153})
        grid = dict(width=17, height=9, atLeastOneLevel=[3, 2] + [0] * 125 + [1],
                    atLeastTwoLevels=[2] + [0] * 126 + [1])
        pair = dict(pixels=153, exactlyOneLevel=3, atLeastOneLevel=6, atLeastTwoLevels=3, localGrid=grid)
        points['settled']['screenDetail'] = dict(plus1500ms=pair)
        screen = analyze(case)['checkpoints']['plus1500ms']['sameScreen']
        self.assertEqual(screen['atLeastOneLevelPct'], round(600 / 153, 6))
        # Cell 0 has the most lagging pixels, but a lower percentage than either winner.
        cells = screen['worstCells']
        self.assertEqual(cells['atLeastOneLevel'], dict(column=1, row=0, pixels=2, behind=2, percent=100))
        self.assertEqual(cells['atLeastTwoLevels'], dict(column=15, row=7, pixels=1, behind=1, percent=100))
        for change in (dict(height=8), dict(atLeastOneLevel=[0] * 128),
                       dict(atLeastTwoLevels=[1, 0, 1] + [0] * 124 + [1])):
            pair['localGrid'] = {**grid, **change}
            with self.assertRaisesRegex(ValueError, 'grid'):
                analyze(case)
        points['plus1500ms']['foreground']['covered'] = 152
        points['settled']['screenDetail']['plus1500ms'] = dict(unavailable='incomplete-foreground')
        incomplete = analyze(case)['checkpoints']['plus1500ms']
        self.assertEqual(incomplete['coverage'], dict(pixels=153, covered=152))
        self.assertNotIn('sameScreen', incomplete)

    def test_reject_uncomparable_witnesses(self):
        for key, value in [('view', {'tiltDegrees': 70}), ('at', float('nan'))]:
            case = sample()
            case['checkpoints']['plus1500ms'][key] = value
            with self.assertRaises(ValueError):
                analyze(case)
        for key, value in [('covered', 625000), ('imagery', {'13': 2}),
                           ('imagery', {'14': -1, '15': 627514}), ('imagery', {'bad': 627513})]:
            case = sample()
            case['checkpoints']['plus1500ms']['foreground'][key] = value
            with self.assertRaises(ValueError):
                analyze(case)


if __name__ == '__main__':
    unittest.main()
