"""Show independent terrain and imagery qualification for one desktop release."""
import argparse
from collections import Counter
import itertools
import json
from pathlib import Path

from matrix_report import summarize
from routes import PRIMARY_FLIGHT_ROUTE
from run import harness_digest


def release_report(release, matrices):
    package = json.loads((release / 'manifest.json').read_text())['id']
    harness = harness_digest()
    cells = {}
    for route, execution, cache in itertools.product(('W1X', PRIMARY_FLIGHT_ROUTE, 'W3'), ('direct', 'worker'), ('cold', 'warm')):
        # Terrain uses resident L0 imagery. Qualify each real imagery source separately.
        for group, source in (('T', 'tianditu-img-c'), ('I', 'tianditu-img-c'), ('I', 'blue-marble')):
            key = (route, group, source, execution, cache)
            cells[key] = {'cell': key, 'state': 'unmeasured', 'phases': [], 'controlPhases': []}

    browser = None
    for matrix in matrices:
        spec = json.loads((matrix / 'matrix.json').read_text())
        variants = [v for v, digest in spec['packages'].items() if digest == package]
        if len(variants) != 1 or spec['harnessSha256'] != harness:
            raise ValueError(f'Release or current measurement harness mismatch in {matrix}')
        if spec['warmups'] != 2 or spec['trials'] != 10 or browser not in (None, spec['browser']):
            raise ValueError(f'Incompatible browser or trial counts in {matrix}')
        if spec.get('display') != 'headed-gpu-compositing':
            raise ValueError(f'Desktop qualification requires verified hardware compositing in {matrix}')
        policies = spec.get('wheelDefault', {})
        if policies and (set(policies) != set(spec['packages']) or len(set(policies.values())) != 1):
            raise ValueError(f'Release qualification requires the same wheel policy in both packages in {matrix}')
        browser = spec['browser']
        controls = [digest for v, digest in spec['packages'].items() if v != variants[0]]
        if len(controls) > 1:
            raise ValueError(f'Expected at most one comparison release in {matrix}')
        for cell in spec['cells']:
            key = tuple(cell)
            if key not in cells or 'matrix' in cells[key]:
                raise ValueError(f'Unexpected or duplicate isolated cell {key} in {matrix}')
            cells[key].update(matrix=str(matrix), inputs=spec['inputs'], controls=controls)
            if key[0] == 'W1X':
                cells[key]['wheelHost'] = 'fullscreen' if policies else 'default-binding'
                cells[key]['wheelDefault'] = policies.get(variants[0], 'prevent')
        for phase in summarize(matrix)['results']:
            field = 'phases' if phase['variant'] == variants[0] else 'controlPhases'
            cells[tuple(phase['cell'])][field].append(phase)

    for row in cells.values():
        phases = row['phases']
        if not phases:
            continue
        first = phases[0]
        control = row['controlPhases']
        if first['invalidAttempts'] or any(p['invalidAttempts'] for p in control):
            row['state'] = 'invalid-attempt'
        elif all(p['qualified'] for p in phases):
            if not control or not all(p['sampleComplete'] for p in control):
                row['state'] = 'awaiting-control'
            else:
                row['state'] = 'qualified-source-ceiling' if any(p['sourceCeilingRuns'] for p in phases) else 'qualified-target'
        elif first['measuredRuns'] == 10:
            row['state'] = 'failed'
        elif first['conditioningRuns'] == first['measuredRuns'] == 0:
            row['state'] = 'queued'
        elif first['conditioningRuns'] < 2:
            row['state'] = 'conditioning'
        else:
            row['state'] = 'measuring'
    states = Counter(row['state'] for row in cells.values())
    qualified = states['qualified-target'] + states['qualified-source-ceiling']
    return {'release': package, 'harness': harness, 'browser': browser, 'total': len(cells),
            'qualified': qualified, 'remaining': len(cells) - qualified, 'states': states,
            'cells': list(cells.values())}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('release', type=Path, help='Staged package directory containing manifest.json')
    parser.add_argument('matrices', type=Path, nargs='+', help='One current matrix per included cell')
    args = parser.parse_args()
    print(json.dumps(release_report(args.release, args.matrices), indent=2))
