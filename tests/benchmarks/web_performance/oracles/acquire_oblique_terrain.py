"""Complete the W3 terrain recording from the versioned Beijing heading catalogue."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import fcntl
import hashlib
import json
from pathlib import Path
import signal
import subprocess
import sys

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))
from replay_store import ReplayStore
from run import OUTPUT, ROOT
from workstation_web_state import upstream_state


def capture(inputs):
    trace_dir = ROOT / 'testdata/benchmarks'
    trace = json.loads((trace_dir / 'beijing-oblique-reverse-v1.json').read_text())
    path = trace_dir / trace['terrain']
    catalogue = json.loads(path.read_text())
    identity = subprocess.check_output([
        'node', '-e', "const {datasetIdentity}=require('./tests/benchmarks/headless_scheduling/records');"
                      "process.stdout.write(datasetIdentity(require(process.argv[1])))", path
    ], cwd=ROOT, text=True)
    if identity != trace['terrainIdentity'] or catalogue['datasetSha256'] != identity:
        raise ValueError('The terrain catalogue differs from the W3 navigation trace')
    expected = {}
    for row in catalogue['records']:
        kind, x, y, z = row['key']
        if kind != 2 or row['status'] not in (200, 404):
            raise ValueError('Unexpected W3 terrain entry')
        expected[f'/terra/v1/datasets/globe/patches/{x}/{y}/{z}'] = (row['status'], row['sha256'])
    with closing(ReplayStore(inputs, True)) as store:
        existing = {r[0]: (r[1], r[4]) for r in store.inventory()['rows']}

        def verify(item):
            route, (wanted, digest) = item
            if route in existing:
                status, received = existing[route]
            else:
                status, _, _, body = store.get(route)
                received = hashlib.sha256(body).hexdigest()
            if status != wanted or (wanted == 200 and received != digest):
                raise ValueError('Current terrain response differs from W3 fixture at ' + route)
            return status

        pending = sum(key not in existing for key in expected)
        print(f'Verifying {len(expected)} catalogue entries, at most {pending} new GETs', flush=True)
        try:
            statuses = Counter()
            pool = ThreadPoolExecutor(max_workers=4)
            try:
                for n, status in enumerate(pool.map(verify, expected.items()), 1):
                    statuses[status] += 1
                    if n % 500 == 0:
                        print(f'Checked {n}/{len(expected)}', flush=True)
            finally:
                pool.shutdown(wait=True, cancel_futures=True)
        finally:
            state = upstream_state()
            print(json.dumps(dict(requests=store.requests, bytes=store.bytes, **state)), flush=True)
            if not state['serviceActive'] or state['upstreamSockets']:
                raise RuntimeError('Manual proxy cleanup not verified')
        print(json.dumps(dict(statuses=statuses, catalogue=trace['terrainIdentity'])))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('inputs', type=Path)
    args = parser.parse_args()
    if (not args.inputs.is_file() or not args.inputs.resolve().is_relative_to(OUTPUT.resolve())
            or args.inputs.with_suffix('.inventory.json').exists()):
        parser.error('Supply an existing, unsealed acquisition database on test storage')
    subprocess.run(['mountpoint', '-q', OUTPUT], check=True)
    next(OUTPUT.iterdir())
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    with (OUTPUT / '.web-performance.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        capture(args.inputs)
