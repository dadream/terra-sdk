"""Measure frame submissions during each flight, stopping at camera arrival."""
import argparse
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from analyze import metrics


def pacing(folder):
    run = json.loads((folder / 'run.json').read_text())
    data = json.loads((folder / 'measurements.json').read_text())
    phases = flight_phases(run, data)
    return dict(run=folder.name, route=run['route'], group=run['group'], execution=run['execution'],
                cache=run['cache'], release=run['release'], inputs=run['inputsSha256'],
                harness=run['harnessSha256'], phases=phases)


def flight_phases(run, data):
    if (run['route'] not in ('W2', 'W3') or run['acquire'] or run['profileActions'] or run['recordGeometry']
            or run['errors'] or run['runnerExit'] or not run['profileRemoved'] or not data['completed']):
        raise ValueError('Expected a completed uninstrumented, offline flight')
    phases = []
    for phase in data['phases']:
        if not phase['name'].startswith('measure-'):
            continue
        frames = [f for f in data['frames'] if f['phase'] == phase['name'] and f['end'] <= phase['origin']]
        if len(frames) < 2:
            raise ValueError('Too few in-flight submissions in ' + phase['name'])
        gaps = [b['end'] - a['end'] for a, b in zip(frames, frames[1:])]
        callback_gaps = [b['frameNumber'] - a['frameNumber'] for a, b in zip(frames, frames[1:])]
        if min(gaps) < 0 or min(callback_gaps) < 0:
            raise ValueError('Unordered frame trace')
        phases.append(dict(phase=phase['name'], submissions=len(frames),
                           sampledSpanMs=frames[-1]['end'] - frames[0]['end'],
                           submitIntervalMs=metrics(gaps),
                           intervalsOverTwo60HzPeriods=sum(ms > 2000 / 60 for ms in gaps),
                           interveningRafCallbacks=sum(max(0, gap - 1) for gap in callback_gaps)))
        if run['route'] == 'W3':
            trace = run['trace']
            motion = trace['motion']
            start = trace['view']['headingDegrees']
            # W3 sets 249 discrete headings across eight seconds. Several
            # frame callbacks intentionally see the same requested camera.
            expected = []
            for tick in range(motion['samples'] + 1):
                progress = tick / motion['samples']
                leg = 2 * min(progress, 1-progress)
                eased = leg * leg * (3-2*leg)
                expected.append(math.radians(start + (motion['headingDegrees']-start) * eased))
            observed = []
            for f in data['frames']:
                if f['phase'] == phase['name'] and (not observed or abs(f['yaw']-observed[-1]) > 1e-9):
                    observed.append(f['yaw'])
            phases[-1]['sampledHeadings'] = {
                'expected': len(expected), 'observedInSequence': len(observed),
                'allInOrder': len(expected) == len(observed) and
                              all(abs(a-b) <= 1e-9 for a, b in zip(observed, expected))}
    if not phases:
        raise ValueError('Missing measured flight')
    return phases


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('runs', type=Path, nargs='+')
    print(json.dumps([pacing(p) for p in parser.parse_args().runs], indent=2))
