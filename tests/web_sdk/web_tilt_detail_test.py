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
