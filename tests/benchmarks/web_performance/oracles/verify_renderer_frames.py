"""Check renderer clock matching and per-frame union accounting without Chromium."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from renderer_frames import frame_costs, task_spans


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

    def test_incomplete_trace_and_clock_drift(self):
        with self.assertRaises(ValueError):
            task_spans(self.events[:3],self.markers)
        self.markers['terra-renderer-budget-end'] += 1
        with self.assertRaises(ValueError):
            task_spans(self.events,self.markers)
        with self.assertRaises(ValueError):
            frame_costs([0,10,20],[],0,21)

    def test_repeated_callback_timestamp_is_one_display_boundary(self):
        spans, _ = task_spans(self.events,self.markers)
        row = frame_costs([0,0,10,10,20,30,40],spans,1,31)
        self.assertEqual(row['frameIndices'],[1,3,4,5])
        self.assertEqual(row['busyMs'],[7,6,6,1])
        with self.assertRaises(ValueError):
            frame_costs([0,10,9,20],spans,1,19)
        with self.assertRaises(ValueError):
            frame_costs([0,float('nan'),20],spans,1,19)


if __name__ == '__main__':
    unittest.main()
