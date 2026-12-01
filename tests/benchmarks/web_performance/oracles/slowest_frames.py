"""Match slow display intervals to renderer tasks and SDK draw submissions."""
import argparse
import gzip
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from renderer_frames import task_spans


def report(folder, maximum_frames):
    def read(name):
        return json.loads((folder / name).read_text())

    run = read('run.json')
    data = read('measurements.json')
    if (run['runnerExit'] or run['errors'] or not run['profileRemoved']
            or not data['completed'] or data['cleanup'] != dict(cpu=0, gpu=0, requests=0, core=True)):
        raise ValueError('Expected a completed browser trace with clean shutdown')
    phases = read('renderer-frames.json')['phases']
    with gzip.open(folder / 'renderer-tasks.json.gz', 'rt') as stream:
        events = json.load(stream)['traceEvents']
    _, offset = task_spans(events, read('renderer-clock.json'))
    marker = next(row for row in events if row['name'] == 'terra-renderer-budget-begin'
                  and 'blink.user_timing' in row.get('cat', ''))
    thread = marker['pid'], marker['tid']
    tasks = [row for row in events if (row.get('pid'), row.get('tid')) == thread
             and row.get('ph') == 'X' and row.get('dur', 0) > 0]

    def clip(task, lower, upper):
        begin, duration = task['ts'], task['dur']
        overlap = min(upper, begin + duration) - max(lower, begin)
        if overlap <= 0:
            return None
        args = task.get('args', {})
        return {
            'name': task['name'], 'categories': task.get('cat', ''),
            'overlapMs': overlap / 1000, 'wallMs': duration / 1000,
            'threadCpuMs': task['tdur'] / 1000 if 'tdur' in task else None,
            'source': {key: args[key] for key in ('src_file', 'src_func', 'src_line') if key in args},
        }

    results = []
    for name, phase in phases.items():
        frames = sorted(zip(phase['busyMs'], phase['frameIndices']), reverse=True)[:maximum_frames]
        submissions = [frame for frame in data['frames'] if frame['phase'] == name]
        slowest = []
        for busy, index in frames:
            lo, hi = data['frameTimes'][index:index + 2]
            lo, hi = max(lo, phase['start']), min(hi, phase['end'])
            lower, upper = (offset + lo) * 1000, (offset + hi) * 1000
            overlapping = [clipped for task in tasks if (clipped := clip(task, lower, upper))]
            overlapping.sort(key=lambda row: row['overlapMs'], reverse=True)
            draws = [{
                'submissionFrame': draw['frameNumber'], 'cut': draw['cut'],
                'spanMs': draw['end'] - draw['begin'],
                'overlapMs': min(hi, draw['end']) - max(lo, draw['begin']),
            } for draw in submissions if draw['begin'] < hi and draw['end'] > lo]
            slowest.append(dict(frame=index, startMs=lo, endMs=hi, busyMs=busy,
                                longestEvents=overlapping[:12], sdkDraws=draws))
        results.append(dict(phase=name, frameCost=phase['distribution'], slowest=slowest))
    return dict(run=folder.name, release=run['release'], phases=results)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('run', type=Path)
    parser.add_argument('--frames', type=int, default=4)
    args = parser.parse_args()
    if args.frames < 1:
        parser.error('Select at least one display interval')
    print(json.dumps(report(args.run, args.frames), indent=2))
