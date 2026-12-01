"""Measure frame submissions during each flight, stopping at camera arrival."""
import argparse
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from analyze import metrics
from routes import FLIGHT_ROUTES


def pacing(folder):
    run = json.loads((folder / 'run.json').read_text())
    data = json.loads((folder / 'measurements.json').read_text())
    phases = flight_phases(run, data)
    return dict(run=folder.name, route=run['route'], group=run['group'], execution=run['execution'],
                cache=run['cache'], release=run['release'], inputs=run['inputsSha256'],
                harness=run['harnessSha256'], phases=phases)


def arc_motion(start, finish, frames):
    """Project submitted camera targets onto the requested great-circle arc."""
    def unit(lon, lat):
        lon, lat = math.radians(lon), math.radians(lat)
        return (math.cos(lat)*math.cos(lon), math.cos(lat)*math.sin(lon), math.sin(lat))

    def cross(a, b):
        return (a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0])

    def dot(a, b):
        return sum(x*y for x, y in zip(a, b))

    a, b = unit(*start[:2]), unit(*finish[:2])
    axis = cross(a, b)
    length = math.hypot(*axis)
    if length < 1e-12:
        raise ValueError('A distinct non-antipodal arc is required')
    normal = [value/length for value in axis]
    tangent = cross(normal, a)
    angle = math.atan2(length, dot(a, b))
    progress, off_path, changes = [], [], []
    for frame in frames:
        point = unit(frame['longitude'], frame['latitude'])
        fraction = math.atan2(dot(point, tangent), dot(point, a)) / angle
        off_path.append(math.degrees(math.asin(max(-1, min(1, dot(point, normal))))))
        if not progress or abs(fraction - progress[-1]) > 1e-10:
            changes.append(frame['end'])
        progress.append(fraction)
    steps = [y-x for x, y in zip(progress, progress[1:])]
    quarters = sorted({max(0, min(3, math.floor(4*x))) for x in progress})
    largest_error = max(map(abs, off_path))
    # Include a stale tail even if no further camera update reaches the GPU.
    intervals = [y-x for x, y in zip(changes, changes[1:] + [frames[-1]['end']])]
    ordered = (min(progress) >= -1e-10 and max(progress) <= 1+1e-10 and min(steps) >= -1e-10)
    return dict(quarters=quarters, changedSubmissions=len(changes), maxUpdateIntervalMs=max(intervals),
                largestProgressStep=max(steps), maximumCrossTrackDegrees=largest_error,
                firstProgress=progress[0], finalProgress=progress[-1],
                followsArc=ordered and len(quarters) == 4 and largest_error <= 1e-6)


def flight_phases(run, data):
    if (run['route'] not in (*FLIGHT_ROUTES, 'W3') or run['acquire'] or run['profileActions'] or run['recordGeometry']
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
        if 'jobs' in data:
            # A staged cut may finish after arrival or be superseded before a
            # single frame uses it. Count plan IDs separately from camera frames.
            stages = [job for job in data['jobs'] if job['phase'] == phase['name'] and
                      job['method'] == 'stageCut' and job['start'] <= phase['origin']]
            submitted = {frame['cut'] for frame in frames}
            later = {frame['cut'] for frame in data['frames'] if frame['end'] > phase['origin']} - submitted
            phases[-1]['surfacePlans'] = dict(started=len(stages), distinctSubmitted=len(submitted),
                seenDuringMotion=sum(job['key'] in submitted for job in stages),
                seenOnlyLater=sum(job['key'] in later for job in stages),
                cancelled=sum(job.get('error') == 'AbortError' for job in stages))
        if run['route'] in FLIGHT_ROUTES and run.get('variant') == 'standard':
            trace = run['trace']
            start = [trace['view']['target']['longitudeDegrees'], trace['view']['target']['latitudeDegrees']]
            for motion in trace['motions']:
                if phase['name'] == 'measure-' + motion['name']:
                    phases[-1]['arcMotion'] = arc_motion(start, motion['coordinate'], frames)
                    break
                start = motion['coordinate']
            else:
                raise ValueError('No flight for ' + phase['name'])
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
