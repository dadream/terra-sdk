"""Attribute renderer-main-thread tasks to the display intervals of a measured motion."""
import bisect
import gzip
import json
import math
from pathlib import Path

from analyze import metrics


def task_spans(events, markers):
    if set(markers) != {'terra-renderer-budget-begin', 'terra-renderer-budget-end'}:
        raise ValueError('Missing renderer clock anchors')
    anchors = []
    for name, page_time in markers.items():
        matches = [e for e in events if e['name'] == name and 'blink.user_timing' in e.get('cat', '')]
        if len(matches) != 1:
            raise ValueError(f'Expected one user timing mark for {name}')
        event = matches[0]
        anchors.append(((event['pid'], event['tid']), event['ts']/1000 - page_time, event['ts']))
    thread, offset, _ = anchors[0]
    if (anchors[1][0] != thread or abs(offset - anchors[1][1]) > .25 or
            not any((e['pid'], e['tid']) == thread and e['name'] == 'thread_name'
                    and e.get('args', {}).get('name') == 'CrRendererMain' for e in events)):
        raise ValueError('Renderer thread or clock alignment changed during replay')
    names = {'ThreadControllerImpl::RunTask', 'RunTask'}
    spans = sorted((e['ts'], e['ts'] + e['dur']) for e in events
                   if (e.get('pid'), e.get('tid')) == thread and e.get('name') in names
                   and 'toplevel' in e.get('cat', '').split(',') and e['ph'] == 'X' and e['dur'] > 0)
    if not all(any(a <= anchor[2] <= b for a, b in spans) for anchor in anchors):
        raise ValueError('Renderer tasks do not cover both clock anchors')
    merged = []
    for a, b in spans:
        # Some Chrome builds nest a second task label inside the same RunTask.
        if merged and a <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    return [(a/1000-offset,b/1000-offset) for a,b in merged], offset


def frame_costs(times, spans, start, end):
    if not all(math.isfinite(t) for t in times) or any(y < x for x,y in zip(times,times[1:])):
        raise ValueError('Invalid animation timestamp sequence')
    if not times or not times[0] <= start < end <= times[-1]:
        raise ValueError('Motion is outside the recorded frame timeline')
    first = bisect.bisect_right(times, start) - 1
    stop = bisect.bisect_left(times, end)
    cursor = 0
    occupied, indices = [], []
    for idx in range(first, stop):
        lo, hi = max(start,times[idx]), min(end,times[idx+1])
        # Chrome can deliver two callbacks with the same display timestamp.
        # They bound no physical interval and cannot add a zero-cost frame.
        if lo == hi:
            continue
        indices.append(idx)
        while cursor < len(spans) and spans[cursor][1] <= lo:
            cursor += 1
        j, total = cursor, 0
        while j < len(spans) and spans[j][0] < hi:
            a,b = spans[j]
            total += min(b,hi) - max(a,lo)
            j += 1
        occupied.append(total)
    return {'firstFrameIndex': first, 'start': start, 'end': end,
            'frameIndices': indices, 'busyMs': occupied, 'distribution': metrics(occupied)}


def summarize(folder):
    data = json.loads((folder/'measurements.json').read_text())
    markers = json.loads((folder/'renderer-clock.json').read_text())
    with gzip.open(folder/'renderer-tasks.json.gz') as stream:
        events = json.load(stream)['traceEvents']
    spans, offset = task_spans(events, markers)
    times = data['frameTimes']
    phases = {}
    starts = [a for a, _ in spans]
    for phase in data['phases']:
        name = phase['name']
        if not name.startswith('measure-'):
            continue
        inputs = [i for i in data['inputs'] if i['phase'] == name]
        if inputs:
            start, end = min(i['time'] for i in inputs), max(i['submitted'] for i in inputs)
        else:
            start, end = data['motionStart'][name], phase['origin']
        if start < markers['terra-renderer-budget-begin'] or end > markers['terra-renderer-budget-end']:
            raise ValueError('Motion is outside the trace clock anchors')
        submissions = [f for f in data['frames'] if f['phase'] == name and start <= f['begin'] <= end]
        if not submissions:
            raise ValueError('No submitted frame during ' + name)
        for frame in submissions:
            # JS timestamps are quantized. A synchronous draw must belong to
            # one physical renderer task on the aligned clock.
            j = bisect.bisect_right(starts, frame['begin'] + .25) - 1
            if not any(i >= 0 and spans[i][0] <= frame['begin'] + .25 and
                       frame['end'] <= spans[i][1] + .25 for i in (j, j-1)):
                raise ValueError('Submitted frame is outside renderer task coverage in ' + name)
        phases[name] = frame_costs(times, spans, start, end)
        phases[name]['verifiedSubmissions'] = len(submissions)
    if not phases:
        raise ValueError('Missing measured motion')
    return {'clockOffsetMs': offset, 'rendererTasks': len(spans), 'phases': phases}


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run', type=Path)
    args = parser.parse_args()
    print(json.dumps(summarize(args.run), indent=2))
