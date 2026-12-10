"""Run the independent desktop matrix using the pinned archive for each scenario."""
import argparse
import hashlib
import itertools
import json
from pathlib import Path
import signal
import socket
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from routes import ISOLATED_ROUTES, ISOLATED_SCENARIOS, ROUTES
from run import HERE, OUTPUT, ROOT, harness_digest


SCENARIOS = ISOLATED_SCENARIOS
EXECUTIONS = ('direct', 'worker')
CACHES = ('cold', 'warm')


def test_volume_path(path):
    resolved = (OUTPUT / path).resolve()
    if not resolved.is_relative_to(OUTPUT):
        raise ValueError(f'Expected a path on the mounted test volume, got {path}')
    return resolved


def plan(args):
    fixtures = json.loads(test_volume_path(args.fixtures).read_text())
    entries = {(e['route'], (e['group'], e['source'])): e for e in fixtures['entries']}
    harness = harness_digest()
    count = len(SCENARIOS) * len(EXECUTIONS) * len(CACHES)
    if (len(entries) != len(fixtures['entries']) or set(entries) != set(SCENARIOS) or
            fixtures['cells'] != count or fixtures['harness'] != harness or
            fixtures['warmups'] != 2 or fixtures['trials'] != 10 or
            set(fixtures['executions']) != set(EXECUTIONS) or set(fixtures['caches']) != set(CACHES)):
        raise ValueError('Fixture plan does not match the current independent matrix')
    output = test_volume_path(args.output)
    baseline, candidate = (test_volume_path(p) for p in (args.baseline, args.candidate))
    packages = [json.loads((p / 'manifest.json').read_text())['id'] for p in (baseline, candidate)]
    if packages[0] == packages[1]:
        raise ValueError('A/B qualification needs distinct package hashes')
    jobs = []
    for (route, (group, source)), entry in entries.items():
        trace = ROOT / 'testdata/benchmarks' / (ROUTES[route] + '.json')
        archive = test_volume_path(entry['inputs'])
        geometry = test_volume_path(entry['geometry'])
        receipt = geometry / f'geometry-{route}-{source}' / 'receipt.json'
        geometry_ref = json.loads(receipt.read_text())
        inventory = json.loads(archive.with_suffix('.inventory.json').read_text())
        if (not archive.is_file() or entry['inputsSha256'] != inventory['sha256'] or
                entry['geometryReceiptSha256'] != hashlib.sha256(receipt.read_bytes()).hexdigest() or
                not geometry_ref['usable'] or geometry_ref['source'] != source or
                entry['traceSha256'] != geometry_ref['traceSha256'] or
                entry['traceSha256'] != hashlib.sha256(trace.read_bytes()).hexdigest()):
            raise ValueError(f'Fixture changed for {route} {group} {source}')
        if route not in args.routes or group not in args.groups or source not in args.sources:
            continue
        for execution, cache in itertools.product(args.executions, args.caches):
            cell = (route, group, source, execution, cache)
            ledger = output / '-'.join(cell)
            command = [sys.executable, '-B', str(HERE / 'matrix.py'), '--routes', route,
                       '--groups', group, '--sources', source, '--executions', execution, '--caches', cache,
                       '--inputs', str(archive), '--geometry-root', str(geometry),
                       '--output', str(ledger), '--baseline', str(baseline), '--candidate', str(candidate),
                       '--browser', str(args.browser)]
            if route == 'W1X':
                command.extend(['--wheel-default', args.wheel_default, args.wheel_default])
            jobs.append(dict(cell=cell, ledger=str(ledger), trace=entry['traceSha256'],
                             inputs=entry['inputsSha256'], command=command))
    if not jobs:
        raise ValueError('The requested filters select no independent cells')
    return dict(harness=harness, packages=packages, cells=len(jobs), jobs=jobs)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('fixtures', 'output', 'baseline', 'candidate', 'browser'):
        parser.add_argument('--' + name, type=Path, required=True)
    parser.add_argument('--routes', nargs='+', choices=ISOLATED_ROUTES, default=ISOLATED_ROUTES)
    parser.add_argument('--groups', nargs='+', choices=('T', 'I'), default=('T', 'I'))
    parser.add_argument('--sources', nargs='+', choices=('tianditu-img-c', 'blue-marble'),
                        default=('tianditu-img-c', 'blue-marble'))
    parser.add_argument('--executions', nargs='+', choices=EXECUTIONS, default=EXECUTIONS)
    parser.add_argument('--caches', nargs='+', choices=CACHES, default=CACHES)
    parser.add_argument('--wheel-default', choices=('allow', 'prevent'), default='allow')
    parser.add_argument('--plan-only', action='store_true')
    args = parser.parse_args()
    if not args.browser.is_file():
        parser.error('A headed Chromium launcher file is required')
    if any(len(values) != len(set(values)) for values in (args.executions, args.caches)):
        parser.error('Execution modes and cache conditions must be unique')
    subprocess.run(['mountpoint', '-q', OUTPUT], check=True)
    next(OUTPUT.iterdir())
    try:
        suite = plan(args)
    except (KeyError, OSError, ValueError) as error:
        parser.error(str(error))
    if args.plan_only:
        print(json.dumps(suite, indent=2))
        return
    try:
        with socket.socket() as listener:
            listener.bind(('127.0.0.1', 0))
    except OSError as error:
        parser.error('Offline replay requires a local HTTP listener: ' + str(error))
    failed = []
    for job in suite['jobs']:
        with subprocess.Popen(job['command'], cwd=ROOT) as child:
            try:
                status = child.wait()
            finally:
                if child.poll() is None:
                    child.terminate()
                    child.wait()
        if status:
            failed.append(job['ledger'])
    if failed:
        raise SystemExit('Incomplete matrix ledgers: ' + ', '.join(failed))


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    main()
