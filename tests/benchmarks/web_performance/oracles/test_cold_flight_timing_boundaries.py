"""Exercise the cold flight event and renderer splits without a browser."""
import json
import subprocess
import unittest

from verify_cold_flight_timing_boundaries import (
    analyze_windows, benchmark, instrument_browser, measure_boundaries, summarize_timeline,
)


class ColdFlightTimingTest(unittest.TestCase):
    def setUp(self):
        self.name = name = 'measure-outbound'
        self.row = {
            'request': dict(at=2, drawVersion=0),
            'queued': dict(at=2.1, drawVersion=0, reason='waiting_for_surface', progress=0),
            'started': dict(at=33, drawVersion=1, reason='started', progress=0, rootPublished=True,
                            rootPresentedAtMs=32.5, requestToRootMs=30.4),
            'firstProgress': dict(at=50, drawVersion=2, progress=.4),
            'arrival': dict(at=75, drawVersion=3, progress=1),
        }
        self.data = dict(coldFlightTiming={name: self.row}, motionStart={name: 2}, inputs=[], longTasks=[],
                         phases=[dict(name=name, origin=75)], frameTimes=[0, 16, 32, 48, 64, 80],
                         frames=[dict(phase=name, begin=32, end=34), dict(phase=name, begin=48, end=49),
                                 dict(phase=name, begin=50, end=51)])
        self.markers = {'terra-renderer-budget-begin': 1, 'terra-renderer-budget-end': 79}
        self.spans = [(2, 16), (16, 29), (32, 36), (45, 49), (50, 52), (64, 67)]

    def test_request_window_kept_and_active_window_excludes_wait(self):
        strict = summarize_timeline(self.data, self.markers, self.spans, 1000)
        row = analyze_windows(self.data, self.markers, self.spans, 1000, 'worker', strict)[self.name]
        self.assertEqual(row['strictRequestWindow']['distribution']['p99'], 14)
        self.assertEqual(row['startupWindow']['exceedsP99BudgetFrameIndices'], [0, 1])
        self.assertEqual(row['activeMotionWindow']['distribution']['p99'], 6)
        self.assertTrue(row['activeMotionWindow']['meetsFrameAndLongTaskBudgets'])
        self.assertFalse(row['strictRequestWindow']['meetsFrameAndLongTaskBudgets'])
        self.assertTrue(row['rootSubmittedAtStart'])
        self.assertEqual(row['requestToStartMs'], 31)
        self.assertEqual(row['requestToRootMs'], 30.5)
        self.assertEqual(self.data['motionStart'][self.name], 2)
        with self.assertRaisesRegex(ValueError, 'Stored strict renderer result'):
            analyze_windows(self.data, self.markers, self.spans, 1000, 'worker', {})

    def test_rejects_absent_reversed_and_unconfirmed_anchors(self):
        self.row['firstProgress']['at'] = 32
        with self.assertRaisesRegex(ValueError, 'Out-of-order'):
            measure_boundaries(self.data)
        self.row['firstProgress']['at'] = 50
        self.row['started']['rootPresentedAtMs'] = 35
        with self.assertRaisesRegex(ValueError, 'matching root presentation receipt'):
            measure_boundaries(self.data)
        del self.row['started']
        with self.assertRaisesRegex(ValueError, 'invalid public camera timing anchor'):
            measure_boundaries(self.data)
        del self.data['coldFlightTiming']
        with self.assertRaisesRegex(ValueError, 'Missing explicit public camera timing anchors'):
            measure_boundaries(self.data)

    def test_ordinary_flight_window_uses_the_actual_motion_start(self):
        self.data['flightStarts'] = {self.name: 33}
        recorded = summarize_timeline(self.data, self.markers, self.spans, 1000)
        self.assertEqual(recorded['phases'][self.name]['distribution']['p99'], 6)
        both = analyze_windows(self.data, self.markers, self.spans, 1000, 'worker', recorded)[self.name]
        self.assertEqual(both['strictRequestWindow']['distribution']['p99'], 14)
        self.data['flightStarts'][self.name] = None
        with self.assertRaisesRegex(ValueError, 'Missing or invalid actual flight start'):
            summarize_timeline(self.data, self.markers, self.spans, 1000)

    def test_immediate_start_reports_missing_submissions_without_inventing_a_root_timestamp(self):
        del self.row['queued']
        self.row['started'] = dict(at=2, drawVersion=0, reason='started', progress=0, rootPublished=False)
        self.row['firstProgress'].update(at=16, drawVersion=0)
        row = measure_boundaries(self.data)[self.name]
        self.assertEqual(row['requestToStartMs'], 0)
        self.assertIsNone(row['requestToRootMs'])
        self.assertFalse(row['rootSubmittedAtStart'])
        self.assertFalse(row['terrainSubmittedBeforeFirstProgress'])

    def test_browser_hooks_record_one_anchor_per_public_event_boundary(self):
        source = (benchmark.HERE / 'browser.js').read_text()
        instrumented = instrument_browser(source)
        listener = instrumented[instrumented.index('  let arrivedAt'):instrumented.index('  report.backgroundTimers')]
        request = next(line for line in instrumented.splitlines() if 'flightTiming = report.coldFlightTiming' in line)
        js = """let receive, time = 2
const now = () => time
const report = {}, name = 'measure-outbound', start = now()
const viewer = {on: (_, listener) => {receive = listener}}
const runtime = {hal:{drawVersion:0}}, pipeline = {rootCut:null}
""" + listener + request + """
receive({mode:'flying', progress:0, reason:'waiting_for_surface', waitingForSurface:true})
time = 33; runtime.hal.drawVersion = 1; pipeline.rootCut = {}
receive({mode:'flying', progress:0, reason:'started', rootPresentedAtMs:32.5, requestToRootMs:30.4})
time = 50; runtime.hal.drawVersion = 2
receive({mode:'flying', progress:.4})
time = 60
receive({mode:'flying', progress:.8})
time = 75; runtime.hal.drawVersion = 3
receive({mode:'idle', progress:1})
process.stdout.write(JSON.stringify(report.coldFlightTiming))
"""
        expected = {**self.row, 'queued': {**self.row['queued'], 'at': 2}}
        result = subprocess.run(['node', '-e', js], check=True, capture_output=True, text=True)
        self.assertEqual(json.loads(result.stdout), {self.name: expected})


if __name__ == '__main__':
    unittest.main()
