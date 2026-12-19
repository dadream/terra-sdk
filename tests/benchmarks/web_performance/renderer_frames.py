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
        navigation = event.get('args', {}).get('data', {}).get('navigationId')
        anchors.append(((event['pid'], event['tid']), event['ts']/1000 - page_time, event['ts'], navigation))
    thread, offset, _, navigation = anchors[0]
    if (anchors[1][0] != thread or abs(offset - anchors[1][1]) > .25 or
            (navigation and anchors[1][3] and anchors[1][3] != navigation) or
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
        if merged and a < merged[-1][1]:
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


def load_trace(folder):
    markers = json.loads((folder/'renderer-clock.json').read_text())
    with gzip.open(folder/'renderer-tasks.json.gz') as stream:
        events = json.load(stream)['traceEvents']
    return markers, events


def summarize_timeline(data, markers, spans, offset, *, use_flight_start=True):
    times = data['frameTimes']
    phases = {}
    ends = [b for _, b in spans]
    for phase in data['phases']:
        name = phase['name']
        if not name.startswith('measure-'):
            continue
        inputs = [i for i in data['inputs'] if i['phase'] == name]
        if inputs:
            start, end = min(i['time'] for i in inputs), max(i['submitted'] for i in inputs)
        else:
            start, end = data['motionStart'][name], phase['origin']
            flight_starts = data.get('flightStarts', {})
            if use_flight_start and name in flight_starts:
                active_start = flight_starts[name]
                if type(active_start) not in (int, float) or not start <= active_start < end:
                    raise ValueError('Missing or invalid actual flight start for ' + name)
                start = active_start
        if start < markers['terra-renderer-budget-begin'] or end > markers['terra-renderer-budget-end']:
            raise ValueError('Motion is outside the trace clock anchors')
        submissions = [f for f in data['frames'] if f['phase'] == name and start <= f['begin'] <= end]
        if not submissions:
            raise ValueError('No submitted frame during ' + name)
        for frame in submissions:
            # JS timestamps are quantized. A synchronous draw must belong to
            # one physical renderer task on the aligned clock.
            j = bisect.bisect_left(ends, frame['end'] - .25)
            if j == len(spans) or spans[j][0] > frame['begin'] + .25:
                raise ValueError('Submitted frame is outside renderer task coverage in ' + name)
        phases[name] = frame_costs(times, spans, start, end)
        phases[name]['verifiedSubmissions'] = len(submissions)
    if not phases:
        raise ValueError('Missing measured motion')
    return {'clockOffsetMs': offset, 'rendererTasks': len(spans), 'phases': phases}


def summarize(folder):
    data = json.loads((folder/'measurements.json').read_text())
    markers, events = load_trace(folder)
    spans, offset = task_spans(events, markers)
    return summarize_timeline(data, markers, spans, offset)


def slow_step_overlaps(events, offset, steps):
    """Wall time overlapping renderer GC, diagnostic only. Union nested spans."""
    if not steps:
        return []
    anchor = next(e for e in events if e['name'] == 'terra-renderer-budget-begin'
                  and 'blink.user_timing' in e.get('cat', ''))
    spans = []
    for e in events:
        if (e.get('pid'), e.get('tid')) != (anchor['pid'], anchor['tid']) or e.get('ph') != 'X':
            continue
        if not ('v8' in e.get('cat', '') and 'GC' in e['name'] and e.get('dur', 0) > 0):
            continue
        start = e['ts'] / 1000 - offset
        spans.append((start, start + e['dur'] / 1000))
    if not spans:
        return []
    spans.sort()
    rows = []
    for step in steps:
        end = step['end']
        cursor = end - step['ms']
        total = 0
        for a, b in spans:
            if a >= end:
                break
            if b > cursor:
                total += min(b, end) - max(cursor, a)
                cursor = b
        rows.append({**step, 'gcOverlapMs': round(total, 3)})
    return rows


def summarize_b2(folder, cases):
    markers, events = load_trace(folder)
    spans, offset = task_spans(events, markers)
    result = {}
    for case in cases:
        execution = case['execution']
        if execution not in ('direct', 'worker') or execution in result:
            raise ValueError('Invalid B2 trace execution mode')
        trace = case['rendererTrace']
        report = summarize_timeline({**trace, 'inputs': []}, markers, spans, offset)
        report['slowStepOverlaps'] = slow_step_overlaps(events, offset, trace.get('slowSteps', []))
        flight_count = sum(phase['name'] == 'after-flight' for phase in case['phases'])
        expected = {f'measure-b2-{index}' for index in range(flight_count)}
        if set(report['phases']) != expected:
            raise ValueError('B2 trace did not include every measured flight')
        p95_limit = 12 if execution == 'direct' else 8
        for phase in report['phases'].values():
            start, end = phase['start'], phase['end']
            phase['longTasks'] = sum(b - a > 50 and a < end and b > start for a, b in spans)
            distribution = phase['distribution']
            phase['accepted'] = (distribution['p95'] <= p95_limit and distribution['p99'] <= 12 and
                                 phase['longTasks'] == 0)
        report['accepted'] = all(phase['accepted'] for phase in report['phases'].values())
        result[execution] = report
    if set(result) != {'direct', 'worker'}:
        raise ValueError('B2 trace must include Direct and Worker')
    return result


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run', type=Path)
    args = parser.parse_args()
    print(json.dumps(summarize(args.run), indent=2))
