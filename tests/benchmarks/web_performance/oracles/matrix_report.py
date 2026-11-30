"""Report measured A/B trials separately from conditioning runs and incomplete attempts."""
import argparse
from collections import Counter
import json
from pathlib import Path
from statistics import mean, stdev
import sys

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
from analyze import metrics
from run import ROOT, ROUTES


def distribution(values):
    result = metrics(values)
    result['cv'] = stdev(values) / mean(values) if len(values) > 1 and mean(values) else None
    return result


def summarize(folder):
    spec = json.loads((folder / 'matrix.json').read_text())
    ledger = folder / 'runs.jsonl'
    attempts = Counter()
    admitted = {}
    for line in ledger.read_text().splitlines() if ledger.exists() else []:
        trial = json.loads(line)
        key = tuple(trial['key'])
        attempts[key] += 1
        if not trial['integrity']:
            continue
        *cell, index, variant = key
        run = trial['measurement']
        if (key in admitted or cell not in spec['cells'] or index not in range(-spec['warmups'], spec['trials'])
                or trial['warmup'] != (index < 0) or run['release'] != spec['packages'][variant]
                or run['inputs'] != spec['inputs'] or run['harness'] != spec['harnessSha256']):
            raise ValueError('Conflicting matrix trial ' + str(key))
        admitted[key] = run

    results = []
    for cell in spec['cells']:
        route = cell[0]
        trace = json.loads((ROOT / 'testdata/benchmarks' / (ROUTES[route] + '.json')).read_text())
        motions = trace.get('motions') or [trace['motion']]
        for variant in spec['packages']:
            key = lambda index: (*cell, index, variant)
            warmups = sum(key(i) in admitted for i in range(-spec['warmups'], 0))
            trials = [admitted[key(i)] for i in range(spec['trials']) if key(i) in admitted]
            invalid = sum(count - int(k in admitted) for k, count in attempts.items()
                          if k[:-2] == tuple(cell) and k[-1] == variant)
            for i, motion in enumerate(motions):
                phase = motion.get('name', 'reverse-' + str(i))
                rows = [row for trial in trials for row in trial['rows'] if row['name'] == phase]
                elapsed = [r['fullMs'] if r.get('fullMs') is not None else r.get('sourceCeilingMs') for r in rows]
                timing = distribution([v for v in elapsed if v is not None])
                reasons = Counter(reason for r in rows for reason in r.get('reasons', []))
                passed = sum(r['status'] in ('timing-passed', 'source-limited') for r in rows)
                result = {'cell':cell, 'variant':variant, 'phase':phase, 'conditioningRuns':warmups,
                          'measuredRuns':len(trials), 'invalidAttempts':invalid, 'targetRuns':spec['trials'],
                          'passingRuns':passed, 'reasons':dict(reasons), 'terminalMs':timing}
                if cell[1] in ('I', 'J'):
                    result['firstDetailMs'] = distribution([r['firstDetailedFrameMs'] for r in rows
                                                           if r.get('firstDetailedFrameMs') is not None])
                input_medians = [r['inputToSubmit']['p50'] for r in rows if r.get('inputToSubmit', {}).get('count')]
                if route in ('W1', 'W1X') or input_medians:
                    result['inputMedianMs'] = distribution(input_medians)
                    result['trialInputP95Ms'] = distribution([r['inputToSubmit']['p95'] for r in rows
                                                              if r.get('inputToSubmit', {}).get('count')])
                    missed = [r['missedNextFrame'] for r in rows if r.get('missedNextFrame') is not None]
                    result['missedDrawableFrames'] = sum(missed) if missed and len(missed) == len(rows) else None
                result['trialAtomicMaximumMs'] = distribution([r['atomicMaxMs'] for r in rows
                                                               if r.get('atomicMaxMs') is not None])
                required = [result[k] for k in ('terminalMs', 'firstDetailMs', 'inputMedianMs') if k in result]
                result['sampleComplete'] = (invalid == 0 and warmups == spec['warmups']
                                            and len(rows) == len(trials) == spec['trials'])
                result['timingsRepeatable'] = result['sampleComplete'] and all(
                    d['count'] == spec['trials'] and d['cv'] is not None and d['cv'] <= .10 for d in required)
                result['qualified'] = result['timingsRepeatable'] and passed == len(rows)
                result['sourceCeilingRuns'] = sum(r['status']=='source-limited' for r in rows)
                result['qualifiedAtTargetQuality'] = result['qualified'] and result['sourceCeilingRuns']==0
                results.append(result)
    return {'packages':spec['packages'], 'inputs':spec['inputs'], 'harness':spec['harnessSha256'], 'results':results}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('matrix', type=Path)
    args = parser.parse_args()
    print(json.dumps(summarize(args.matrix), indent=2))
