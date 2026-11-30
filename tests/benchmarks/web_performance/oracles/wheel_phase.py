"""Locate trusted wheel timestamps between observed 60 Hz browser animation frames."""
import argparse
from bisect import bisect_right
from collections import defaultdict
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from analyze import metrics

PERIOD = 1000 / 60
INPUT_BUDGET_MS = 16.7


def deadline_stages(events, draws):
    counts = dict(onTime=0, lateAtDelivery=0, lateBeforeDraw=0, lateDuringDraw=0,
                  unmatchedLateSubmission=0, missingSubmission=0)
    dispatch, wait, render = [], [], []
    for event in events:
        arrival, end = event['arrival'], event.get('submitted')
        dispatch.append(arrival - event['time'])
        if end is None:
            counts['missingSubmission'] += 1
            continue
        # Several inputs can be applied in one draw. Join on the actual
        # submission timestamp as well as the enclosing animation frame.
        begin = draws.get((event.get('submittedFrame'), end))
        if begin is not None:
            wait.append(begin - arrival)
            render.append(end - begin)
        deadline = event['time'] + INPUT_BUDGET_MS
        if end <= deadline:
            stage = 'onTime'
        elif arrival > deadline:
            stage = 'lateAtDelivery'
        elif begin is None:
            stage = 'unmatchedLateSubmission'
        elif begin > deadline:
            stage = 'lateBeforeDraw'
        else:
            stage = 'lateDuringDraw'
        counts[stage] += 1
    return {'counts': counts, 'inputToDeliveryMs': metrics(dispatch),
            'deliveryToDrawBeginMs': metrics(wait), 'drawDurationPerInputMs': metrics(render)}


def phase_report(folder):
    measurement = json.loads((folder / 'measurements.json').read_text())
    run = json.loads((folder / 'run.json').read_text())
    if (run['route'] != 'W1X' or not run['native_wheel'] or not measurement['completed'] or
            run['runnerExit'] or run['errors'] or not run['profileRemoved']):
        raise ValueError(f'Expected a completed native wheel replay at {folder}')
    frames = measurement['frameTimes']
    if not frames or any(b <= a for a, b in zip(frames, frames[1:])):
        raise ValueError(f'Invalid animation frame timestamps at {folder}')
    phases = defaultdict(list)
    draws = defaultdict(dict)
    for frame in measurement['frames']:
        draws[frame['phase']][frame['frameNumber'], frame['end']] = frame['begin']
    for event in measurement['inputs']:
        if event['phase'].startswith('measure-') and event['trusted']:
            phases[event['phase']].append(event)
    result = {}
    for name, events in phases.items():
        offsets, latencies = [], []
        gaps = 0
        for event in events:
            time = event['time']
            index = bisect_right(frames, time)
            if index == 0 or index == len(frames):
                gaps += 1
                continue
            span = frames[index] - frames[index - 1]
            # A skipped callback does not identify the intervening vsyncs.
            if not .75 * PERIOD < span < 1.25 * PERIOD:
                gaps += 1
                continue
            offsets.append(PERIOD * (time - frames[index - 1]) / span)
            if event.get('submitted') is not None:
                latencies.append(event['submitted'] - time)
        angles = [2 * math.pi * t / PERIOD for t in offsets]
        x = sum(map(math.cos, angles))
        y = sum(map(math.sin, angles))
        result[name] = {
            'deadlineStages': deadline_stages(events, draws[name]),
            'trustedEvents': len(events), 'unbracketed': gaps, 'normalizedOffsetMs': metrics(offsets),
            'circularMeanMs': (math.atan2(y, x) % (2 * math.pi)) * PERIOD / (2 * math.pi)
                              if math.hypot(x, y) > 1e-10 else None,
            'circularConcentration': math.hypot(x, y) / len(angles) if angles else None,
            'bracketedInputToSubmitMs': metrics(latencies),
        }
    if not result:
        raise ValueError(f'Missing trusted measurement input at {folder}')
    return {'run': folder.name, 'release': run['release'], 'harness': run['harnessSha256'],
            'requestedOffsetMs': run.get('wheelPhaseMs'), 'phases': result}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('runs', type=Path, nargs='+')
    print(json.dumps([phase_report(folder) for folder in parser.parse_args().runs], indent=2))
