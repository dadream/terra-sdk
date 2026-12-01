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
from routes import FLIGHT_ROUTES, ROUTES
from run import ROOT


def distribution(values):
    result = metrics(values)
    result['cv'] = stdev(values) / mean(values) if len(values) > 1 and mean(values) else None
    return result


# Fixed desktop profile used by this milestone. Resource peaks include the
# Wasm arena and pipeline workspaces. Summing the two independently recorded
# high-water marks gives a conservative upper bound even at different times.
MIB = 1024 ** 2
CPU_LIMIT, GPU_LIMIT, FRAMEBUFFER_RESERVE = 184*MIB, 168*MIB, 32*MIB


def managed_memory(phase):
    resources = phase.get('diagnostics', {}).get('resources', {})
    cpu, gpu = resources.get('peakCpuBytes'), resources.get('peakGpuBytes')
    if (type(cpu) is not int or type(gpu) is not int or cpu <= 0 or gpu <= 0):
        return {'verified': False, 'upperBoundBytes': None}
    return {'verified': (phase.get('memoryBudget') == CPU_LIMIT + GPU_LIMIT + FRAMEBUFFER_RESERVE
                         and cpu <= CPU_LIMIT and gpu <= GPU_LIMIT),
            'cpuPeakBytes': cpu, 'gpuPeakBytes': gpu, 'framebufferReservedBytes': FRAMEBUFFER_RESERVE,
            'upperBoundBytes': cpu + gpu + FRAMEBUFFER_RESERVE}


def verified_source_ceiling(cell, row, mask):
    terminal = row.get('terminal', {})
    if (cell[1] == 'T' or cell[2] != 'blue-marble' or not terminal.get('sourceLimited')
            or terminal.get('tileLimited') or set(mask.get('histogram', {})) != {'7'}
            or 'source ceiling unverified' in row.get('reasons', [])):
        return None
    return row.get('sourceCeilingMs')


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
                or run['inputs'] != spec['inputs'] or run['harness'] != spec['harnessSha256']
                or 'traceSha256' in spec and run.get('traceSha256') != spec['traceSha256'][cell[0]]
                or spec.get('display')=='headed-gpu-compositing' and not run.get('hardwareComposited')
                or run.get('wheelDefault') != spec.get('wheelDefault', {}).get(variant) or run.get('wheelPhaseMs') is not None):
            raise ValueError('Conflicting matrix trial ' + str(key))
        raw = json.loads((Path(trial['directory'])/'measurements.json').read_text())
        if spec.get('display') == 'headed-gpu-compositing' and not hardware_webgl(raw):
            raise ValueError('Software or unverified WebGL renderer in ' + str(trial['directory']))
        memory = {p['name']: managed_memory(p) for p in raw['phases']}
        flight = {}
        if cell[0] in (*FLIGHT_ROUTES, 'W3') and index >= 0:
            metadata = json.loads((Path(trial['directory'])/'run.json').read_text())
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
                    result['trialInputP95Ms'] = distribution([r['inputToSubmit']['p95'] for r in rows
                                                              if r.get('inputToSubmit', {}).get('count')])
                    missed = [r['missedNextFrame'] for r in rows if r.get('missedNextFrame') is not None]
                    result['missedDrawableFrames'] = sum(missed) if missed and len(missed) == len(rows) else None
                result['trialAtomicMaximumMs'] = distribution([r['atomicMaxMs'] for r in rows
                                                               if r.get('atomicMaxMs') is not None])
                required = [result[k] for k in ('terminalMs', 'firstDetailMs', 'inputMedianMs', 'headingMedianMs') if k in result]
                result['sampleComplete'] = (invalid == 0 and warmups == spec['warmups']
                                            and len(rows) == len(trials) == spec['trials'])
                result['timingsRepeatable'] = result['sampleComplete'] and all(
                    d['count'] == spec['trials'] and d['cv'] is not None and d['cv'] <= .10 for d in required)
                result['qualified'] = result['timingsRepeatable'] and passed == len(rows)
                result['targetQualityRuns'] = len(full)
                result['sourceCeilingRuns'] = len(capped)
                result['qualifiedAtTargetQuality'] = result['qualified'] and result['sourceCeilingRuns']==0
                results.append(result)
    return {'packages':spec['packages'], 'inputs':spec['inputs'], 'harness':spec['harnessSha256'], 'results':results}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('matrix', type=Path)
    args = parser.parse_args()
    print(json.dumps(summarize(args.matrix), indent=2))
