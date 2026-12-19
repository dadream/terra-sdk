"""Check renderer clock matching and per-frame union accounting without Chromium."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from renderer_frames import frame_costs, slow_step_overlaps, summarize_b2, task_spans


class RendererFramesTest(unittest.TestCase):
    def setUp(self):
        self.markers = {'terra-renderer-budget-begin':1., 'terra-renderer-budget-end':31.}
        thread = {'pid':7, 'tid':24}
        self.events = [dict(thread,name='thread_name',args={'name':'CrRendererMain'})]
        self.events.extend(dict(thread,name=name,cat='blink.user_timing',ts=1000000+ms*1000)
                           for name,ms in self.markers.items())
        for lo, length in [(0,8),(2,4),(14,12),(30,3)]:
            self.events.append(dict(thread,name='ThreadControllerImpl::RunTask',cat='toplevel',
                                    ph='X',ts=1000000+lo*1000,dur=length*1000))
        self.events.append(dict(self.events[-1],tid=53,ts=1000000,dur=40000))

    def test_nested_tasks_and_shared_frame_boundaries(self):
        spans, offset = task_spans(self.events,self.markers)
        self.assertEqual(offset,1000)
        row = frame_costs([0,10,20,30,40],spans,1,31)
        self.assertEqual(row['busyMs'],[7,6,6,1])
        self.assertEqual(row['distribution']['p95'],7)
        self.assertEqual(frame_costs([0,10,20,30,40],spans,10,30)['busyMs'],[6,6])

    def test_slow_step_gc_union_is_clipped_to_main_thread(self):
        steps = [dict(end=10, ms=6, operation='prepare'), dict(end=16, ms=3, operation='draw')]
        self.assertEqual(slow_step_overlaps(self.events, 1000, steps), [])
        gc = dict(self.events[3], cat='disabled-by-default-v8.gc', name='V8.GC', ts=1002000, dur=4000)
        self.events.extend([gc, dict(gc, ts=1005000, dur=500), dict(gc, ts=1009000), dict(gc, tid=53)])
        result = slow_step_overlaps(self.events, 1000, steps)
        self.assertEqual([r['gcOverlapMs'] for r in result], [3, 0])
        self.assertEqual(result[0]['ms'], 6)

    def test_incomplete_trace_and_clock_drift(self):
        with self.assertRaises(ValueError):
            task_spans(self.events[:3],self.markers)
        self.markers['terra-renderer-budget-end'] += 1
        with self.assertRaises(ValueError):
            task_spans(self.events,self.markers)
        with self.assertRaises(ValueError):
            frame_costs([0,10,20],[],0,21)

    def test_navigation_change_rejects_same_thread_and_clock(self):
        self.events[1]['args'] = {'data': {'navigationId': 'old-document'}}
        self.events[2]['args'] = {'data': {'navigationId': 'replay-document'}}
        with self.assertRaisesRegex(ValueError,'thread or clock alignment'):
            task_spans(self.events,self.markers)

    def test_adjacent_tasks_keep_separate_long_task_boundaries(self):
        self.events.append(dict(self.events[3],ts=1008000,dur=6000))
        spans, _ = task_spans(self.events,self.markers)
        self.assertEqual(spans[:3],[(0,8),(8,14),(14,26)])

    def test_repeated_callback_timestamp_is_one_display_boundary(self):
        spans, _ = task_spans(self.events,self.markers)
        row = frame_costs([0,0,10,10,20,30,40],spans,1,31)
        self.assertEqual(row['frameIndices'],[1,3,4,5])
        self.assertEqual(row['busyMs'],[7,6,6,1])
        with self.assertRaises(ValueError):
            frame_costs([0,10,9,20],spans,1,19)
        with self.assertRaises(ValueError):
            frame_costs([0,float('nan'),20],spans,1,19)

    def test_b2_submission_and_budget_are_verified_for_both_modes(self):
        name = 'measure-b2-0'
        trace = dict(frameTimes=[0,10,20,30,40], motionStart={name:1},
                     phases=[dict(name=name,origin=31)], frames=[dict(phase=name,begin=2,end=5)])
        cases = [dict(execution=mode,rendererTrace=trace,phases=[dict(name='after-flight')])
                 for mode in ('direct','worker')]
        with patch('renderer_frames.load_trace', return_value=(self.markers,self.events)):
            report = summarize_b2(None,cases)
            self.assertTrue(all(case['accepted'] for case in report.values()))
            self.assertEqual(report['worker']['phases'][name]['verifiedSubmissions'],1)
            cases[0]['phases'].append(dict(name='after-flight'))
            with self.assertRaisesRegex(ValueError,'every measured flight'):
                summarize_b2(None,cases)
            cases[0]['phases'].pop()
            trace['frames'][0].update(begin=9,end=10)
            with self.assertRaisesRegex(ValueError,'outside renderer task coverage'):
                summarize_b2(None,cases)


if __name__ == '__main__':
    unittest.main()
