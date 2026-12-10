"""Report measured A/B trials separately from conditioning runs and incomplete attempts."""
import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path
from statistics import mean, stdev
import sys

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
from analyze import hardware_webgl, metrics
from flight_pacing import flight_phases
from routes import ATTAINABLE_BLUE_MARBLE_ROUTE, FLIGHT_ROUTES, ROUTES
from run import ROOT
from working_set import LEGACY_DESKTOP_BUDGET_BYTES


def distribution(values):
    result = metrics(values)
    result['cv'] = stdev(values) / mean(values) if len(values) > 1 and mean(values) else None
    return result


def managed_memory(phase, budget=LEGACY_DESKTOP_BUDGET_BYTES):
    resources = phase.get('diagnostics', {}).get('resources', {})
    cpu, gpu = resources.get('peakCpuBytes'), resources.get('peakGpuBytes')
    if (type(cpu) is not int or type(gpu) is not int or cpu <= 0 or gpu <= 0):
        return {'verified': False, 'upperBoundBytes': None}
    # The two high-water marks give a conservative bound even at different times.
    framebuffer = budget['framebuffer']
    return {'verified': (phase.get('memoryBudget') == sum(budget.values())
                         and cpu <= budget['cpu'] and gpu <= budget['gpu']),
            'cpuPeakBytes': cpu, 'gpuPeakBytes': gpu, 'framebufferReservedBytes': framebuffer,
            'upperBoundBytes': cpu + gpu + framebuffer}


def verified_source_ceiling(cell, row, mask):
    terminal = row.get('terminal', {})
    if (cell[0] == ATTAINABLE_BLUE_MARBLE_ROUTE or cell[1] == 'T' or cell[2] != 'blue-marble' or not terminal.get('sourceLimited')
            or terminal.get('tileLimited') or set(mask.get('histogram', {})) != {'7'}
            or 'source ceiling unverified' in row.get('reasons', [])):
        return None
    return row.get('sourceCeilingMs')


def summarize(folder):
    spec = json.loads((folder / 'matrix.json').read_text())
    budgets = spec.get('desktopBudgetBytes', dict.fromkeys(spec['packages'], LEGACY_DESKTOP_BUDGET_BYTES))
    if budgets.keys() != spec['packages'].keys():
        raise ValueError('Desktop resource budgets must match the matrix packages')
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
        budget = budgets[variant]
        if (key in admitted or cell not in spec['cells'] or index not in range(-spec['warmups'], spec['trials'])
                or trial['warmup'] != (index < 0) or run['release'] != spec['packages'][variant]
                or run['inputs'] != spec['inputs'] or run['harness'] != spec['harnessSha256']
                or run.get('desktopBudgetBytes', LEGACY_DESKTOP_BUDGET_BYTES) != budget
                or 'traceSha256' in spec and run.get('traceSha256') != spec['traceSha256'][cell[0]]
                or spec.get('display')=='headed-gpu-compositing' and not run.get('hardwareComposited')
                or run.get('wheelDefault') != spec.get('wheelDefault', {}).get(variant) or run.get('wheelPhaseMs') is not None):
            raise ValueError('Conflicting matrix trial ' + str(key))
        directory = Path(trial['directory'])
        metadata = json.loads((directory/'run.json').read_text())
        raw = json.loads((directory/'measurements.json').read_text())
        request = [metadata.get(name) for name in ('route', 'group', 'source', 'execution', 'cache')]
        if (request != cell or metadata.get('release') != run['release']
                or metadata.get('inputsSha256') != run['inputs']
                or metadata.get('desktopBudgetBytes', LEGACY_DESKTOP_BUDGET_BYTES) != budget
                or metadata.get('harnessSha256') != run['harness']
                or metadata.get('traceSha256') != run.get('traceSha256')):
            raise ValueError('Matrix trial receipt differs from the ledger in ' + str(directory))
        if (metadata.get('runnerExit') != 0 or metadata.get('profileRemoved') is not True
                or metadata.get('errors') != [] or metadata.get('acquire') is not False
                or metadata.get('fetched') != 0 or metadata.get('fetchedBytes') != 0
                or raw.get('completed') is not True
                or raw.get('cleanup') != {'cpu': 0, 'gpu': 0, 'requests': 0, 'core': True}):
            raise ValueError('Matrix trial lacks complete shutdown and offline evidence in ' + str(directory))
        if spec.get('display') == 'headed-gpu-compositing' and not hardware_webgl(raw):
            raise ValueError('Software or unverified WebGL renderer in ' + str(directory))
        memory = {p['name']: managed_memory(p, budget) for p in raw['phases']}
        flight = {}
        if cell[0] in (*FLIGHT_ROUTES, 'W3') and index >= 0:
            flight = {p['phase']: p for p in flight_phases(metadata, raw)}
        for row in run['rows']:
            label = 'measure-' + row['name']
            row['flight'] = flight[label] if flight else None
            trajectory = row['flight'] or {}
            row['completeRoute'] = (trajectory.get('sampledHeadings', {}).get('allInOrder', True)
                                    and trajectory.get('arcMotion', {}).get('followsArc', True))
            row['memory'] = memory.get(label, {'verified': False, 'upperBoundBytes': None})
            row['verifiedCeilingMs'] = verified_source_ceiling(cell, row, raw.get('masks', {}).get(label, {}))
        admitted[key] = run

    results = []
    for cell in spec['cells']:
        route = cell[0]
        trace_bytes = (ROOT / 'testdata/benchmarks' / (ROUTES[route] + '.json')).read_bytes()
        if 'traceSha256' in spec and hashlib.sha256(trace_bytes).hexdigest() != spec['traceSha256'][route]:
            raise ValueError(f'Route trace changed for {route}')
        trace = json.loads(trace_bytes)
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
                full = [r['fullMs'] for r in rows if r.get('fullMs') is not None]
                capped = [r['verifiedCeilingMs'] for r in rows
                          if r.get('fullMs') is None and r['verifiedCeilingMs'] is not None]
                elapsed = full + capped
                timing = distribution(elapsed)
                reasons = Counter(reason for r in rows for reason in r.get('reasons', []))
                for row in rows:
                    if not row['completeRoute']:
                        reasons['incorrect flight arc' if route in FLIGHT_ROUTES else 'incomplete heading sequence'] += 1
                    if route == 'W3' and not row.get('headingResponse'):
                        reasons['heading response unmeasured'] += 1
                    if not row['memory']['verified']:
                        reasons['managed memory peak'] += 1
                passed = sum(r['status'] in ('timing-passed', 'source-limited') and r['memory']['verified']
                             and r['completeRoute'] and (route != 'W3' or (r.get('headingResponse') or {}).get('passed', False))
                             for r in rows)
                memory_bounds = [r['memory']['upperBoundBytes'] for r in rows if r['memory']['upperBoundBytes'] is not None]
                result = {'cell':cell, 'variant':variant, 'phase':phase, 'conditioningRuns':warmups,
                          'measuredRuns':len(trials), 'invalidAttempts':invalid, 'targetRuns':spec['trials'],
                          'passingRuns':passed, 'reasons':dict(reasons), 'terminalMs':timing,
                          'maxManagedUpperBoundBytes':max(memory_bounds, default=None)}
                renderer = [r['mainFrameMs'] for r in rows if r.get('mainFrameMs', {}).get('count')]
                result['rendererFrameCount'] = distribution([r['count'] for r in renderer])
                result['rendererTrialP95Ms'] = distribution([r['p95'] for r in renderer])
                result['rendererTrialP99Ms'] = distribution([r['p99'] for r in renderer])
                result['longTasks'] = sum(r.get('longTasks', 0) for r in rows)
                if route in (*FLIGHT_ROUTES, 'W3'):
                    flights = [r['flight'] for r in rows if r['flight']]
                    result['inFlight'] = {
                        'runs': len(flights),
                        'submissions': distribution([f['submissions'] for f in flights]),
                        'worstIntervalMs': max((f['submitIntervalMs']['maximum'] for f in flights), default=None),
                        'intervalsOverTwo60HzPeriods': sum(f['intervalsOverTwo60HzPeriods'] for f in flights),
                        'interveningRafCallbacks': sum(f['interveningRafCallbacks'] for f in flights)}
                    if route in FLIGHT_ROUTES:
                        arcs = [f['arcMotion'] for f in flights if 'arcMotion' in f]
                        result['inFlight']['verifiedArcs'] = sum(a['followsArc'] for a in arcs)
                        result['inFlight']['maxCameraUpdateIntervalMs'] = max(
                            (a['maxUpdateIntervalMs'] for a in arcs), default=None)
                    if route == 'W3':
                        result['inFlight']['completeHeadingSequences'] = sum(f['sampledHeadings']['allInOrder'] for f in flights)
                        headings = [r['headingResponse'] for r in rows if r.get('headingResponse')]
                        result['headingMedianMs'] = distribution([h['callToSubmitMs']['p50'] for h in headings
                                                                  if h['callToSubmitMs']['count']])
                        result['headingTrialP95Ms'] = distribution([h['callToSubmitMs']['p95'] for h in headings
                                                                    if h['callToSubmitMs']['count']])
                        result['headingMissedDrawableFrames'] = sum(h['missedNextFrame'] for h in headings) if headings else None
                if cell[1] in ('I', 'J'):
                    result['firstDetailMs'] = distribution([r['firstDetailedFrameMs'] for r in rows
                                                           if r.get('firstDetailedFrameMs') is not None])
                input_medians = [r['inputToSubmit']['p50'] for r in rows if r.get('inputToSubmit', {}).get('count')]
                if route in ('W1', 'W1X') or input_medians:
                    result['inputMedianMs'] = distribution(input_medians)
                    result['submittedInputCount'] = sum(r.get('inputToSubmit', {}).get('count', 0) for r in rows)
                    result['trialInputP95Ms'] = distribution([r['inputToSubmit']['p95'] for r in rows
                                                              if r.get('inputToSubmit', {}).get('count')])
                    missed = [r['missedNextFrame'] for r in rows if r.get('missedNextFrame') is not None]
                    result['missedDrawableFrames'] = sum(missed) if missed and len(missed) == len(rows) else None
                result['trialAtomicMaximumMs'] = distribution([r['atomicMaxMs'] for r in rows
                                                               if r.get('atomicMaxMs') is not None])
                required = {name: result[name] for name in ('terminalMs', 'firstDetailMs', 'inputMedianMs', 'headingMedianMs')
                            if name in result}
                result['sampleComplete'] = (invalid == 0 and warmups == spec['warmups']
                                            and len(rows) == len(trials) == spec['trials'])
                result['timingMetricsOverVariationLimit'] = [name for name, metric in required.items()
                    if metric['count'] == spec['trials'] and metric['cv'] is not None and metric['cv'] > .10]
                result['timingsRepeatable'] = result['sampleComplete'] and all(
                    d['count'] == spec['trials'] and d['cv'] is not None and d['cv'] <= .10 for d in required.values())
                result['qualified'] = result['timingsRepeatable'] and passed == len(rows)
                result['targetQualityRuns'] = len(full)
                result['sourceCeilingRuns'] = len(capped)
                result['qualifiedAtTargetQuality'] = result['qualified'] and result['sourceCeilingRuns']==0
                results.append(result)
    return {'packages':spec['packages'], 'inputs':spec['inputs'], 'harness':spec['harnessSha256'],
            'desktopBudgetBytes':budgets, 'results':results}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('matrix', type=Path)
    args = parser.parse_args()
    print(json.dumps(summarize(args.matrix), indent=2))
