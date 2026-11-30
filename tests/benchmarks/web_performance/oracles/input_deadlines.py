"""Locate the first timestamp past each wheel event's 60 Hz submission deadline."""
import argparse
from collections import Counter
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from analyze import metrics


def wheel_deadlines(folder):
    run = json.loads((folder / 'run.json').read_text())
    data = json.loads((folder / 'measurements.json').read_text())
    if (run['route'] != 'W1X' or not run['native_wheel'] or run['acquire'] or run['profileActions']
            or run['errors'] or run['runnerExit'] or not run['profileRemoved'] or not data['completed']):
        raise ValueError('Expected a completed offline native wheel replay at ' + str(folder))
    draws = {(f['phase'], f['frameNumber'], f['end']): f['begin'] for f in data['frames']}
    phases = []
    for phase in data['phases']:
        name = phase['name']
        if not name.startswith('measure-'):
            continue
        counts = Counter()
        delivery_ms, until_draw_ms, draw_ms = [], [], []
        inputs = [i for i in data['inputs'] if i['phase'] == name]
        if not inputs:
            raise ValueError('Missing wheel events in ' + name)
        for event in inputs:
            if not event['trusted'] or event.get('submitted') is None:
                raise ValueError('Missing trusted event submission in ' + name)
            stamp, arrival, end = event['time'], event['arrival'], event['submitted']
            begin = draws[name, event['submittedFrame'], end]
            if not stamp <= arrival <= begin <= end:
                raise ValueError('Unordered input and render clocks in ' + name)
            delivery_ms.append(arrival - stamp)
            until_draw_ms.append(begin - arrival)
            draw_ms.append(end - begin)
            deadline = stamp + 1000 / 60
            if arrival > deadline:
                counts['beforeListener'] += 1
            elif begin > deadline:
                counts['beforeDraw'] += 1
            elif end > deadline:
                counts['duringDraw'] += 1
            else:
                counts['onTime'] += 1
        phases.append(dict(name=name, events=len(inputs), firstDeadlineCrossing=dict(counts),
                           eventToListenerMs=metrics(delivery_ms), listenerToDrawBeginMs=metrics(until_draw_ms),
                           drawBeginToSubmitMs=metrics(draw_ms)))
    return dict(directory=folder.name, group=run['group'], source=run['source'], execution=run['execution'],
                cache=run['cache'], release=run['release'], inputs=run['inputsSha256'], phases=phases)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('runs', type=Path, nargs='+')
    print(json.dumps([wheel_deadlines(p) for p in parser.parse_args().runs], indent=2))
