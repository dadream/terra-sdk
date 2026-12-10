import unittest
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from analyze import has_detail
from routes import replay_motions


class ReplayPresentationTest(unittest.TestCase):
    def test_verified_focus_counts_before_full_error_is_available(self):
        cut = {'presented': 9, 'imagerySSE': None, 'levels': {'12': 22}}
        frame = {'desired': 9, 'fade': False}
        self.assertFalse(has_detail(frame, cut, 4))
        verified = {**frame, 'focusedDetailTexture': 'imagery/2/12/190/834'}
        self.assertTrue(has_detail(verified, cut, 4))
        self.assertFalse(has_detail(verified, cut, 13))
        self.assertFalse(has_detail({**verified, 'fade': True}, cut, 4))
        self.assertFalse(has_detail({**verified, 'desired': 10}, cut, 4))
        self.assertFalse(has_detail({**verified, 'focusedDetailTexture': 'atlas/2/no-data'}, cut, 4))
        self.assertTrue(has_detail(frame, {**cut, 'imagerySSE': 4.0}, 4))

    def test_reversal_measures_one_return_with_outbound_parameters(self):
        outbound = {'kind': 'flight', 'name': 'guangzhou', 'coordinate': [113.26, 23.13, 0],
                    'path': 'arc', 'durationMs': 4000}
        home = {'kind': 'flight', 'name': 'beijing', 'coordinate': [116.39, 39.9, 0]}
        trace = {'motions': [outbound, home],
                 'view': {'target': {'longitudeDegrees': 116.39, 'latitudeDegrees': 39.9, 'heightMeters': 0}}}
        self.assertEqual(replay_motions(trace, 'cold-flight'), [outbound, home])
        self.assertEqual(replay_motions(trace, 'reverse-flight'), [{**outbound, 'name': 'beijing'}])
        self.assertEqual(trace['motions'][0]['name'], 'guangzhou')
        with self.assertRaisesRegex(ValueError, 'frozen reference'):
            replay_motions({**trace, 'motions': [outbound]}, 'reverse-flight')


if __name__ == '__main__':
    unittest.main()
