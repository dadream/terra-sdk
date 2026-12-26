#!/usr/bin/env python3
"""Isolated globe index, bootstrap and HTTP worker tests. No external URLs."""

import argparse
import contextlib
import hashlib
import http.client
import json
from pathlib import Path
import selectors
import shutil
import socket
import struct
import subprocess
import sys
import tempfile

DATA = Path(__file__).resolve().parents[3] / 'testdata/miniprogram'
BASE = '/terra/v1/datasets/globe/'
HALF = 1 << 27
NORTH = (2, -HALF, HALF, 0)
SOUTH = (2, -HALF, -HALF, 0)
SHARED = (2, -HALF, 0, 0)
ABSENT = 'patches/134217728/0/0'


def captured():
    prefix = DATA / 'navigation_terrain/terrain-records'
    catalog = json.loads(prefix.with_suffix('.json').read_text())
    body = prefix.with_suffix('.bin').read_bytes()
    assert hashlib.sha256(body).hexdigest() == catalog['sha256']
    result = {}
    for row in catalog['records']:
        if row['status'] == 200:
            key = tuple(row['key'])
            start = row['offset']
            value = body[start:start + row['bytes']]
            assert hashlib.sha256(value).hexdigest() == row['sha256']
            result[key] = value
    return result


def create_repository(builder, base, records):
    shutil.copyfile(DATA / 'golden/globe_terrain.xml', base.with_suffix('.xml'))
    payload = bytearray()
    for key, body in sorted(records.items()):
        payload.extend((' '.join(map(str, (*key, len(body)))) + '\n').encode())
        payload.extend(body)
    subprocess.run([builder, base], input=payload, check=True, timeout=10)


def check_index(binary, builder, folder, name, records, expected_depth):
    base = folder / name
    create_repository(builder, base, records)
    subprocess.run([binary, '--dataset-id', 'globe', '--terrain', base, '--export-index', base],
                   check=True, timeout=10)
    doc = json.loads(base.with_suffix('.availability.json').read_text())
    assert doc['root_patch_count'] == 8 and doc['detail_patch_count'] == len(records) - 8
    assert sum(doc['detail_counts_by_level']) == len(records) - 8
    assert doc['prefix_closed'] == (expected_depth is not None)
    assert doc['data_max_level'] == doc['max_reconstructable_level'] == expected_depth
    if expected_depth is not None:
        assert doc['max_detail_record_level'] == expected_depth - 1
        assert doc['unreachable_count'] == doc['missing_parent_count'] == 0
    else:
        assert not doc['roots']
        assert doc['max_detail_record_level'] == 1
        assert doc['unreachable_count'] == (1 if name == 'orphan' else 0)
        assert doc['missing_parent_count'] == (1 if name == 'half' else 0)

    pack = base.with_suffix('.bootstrap.bin').read_bytes()
    assert struct.unpack_from('<4sI', pack) == (b'TBT1', 268)
    seen, offset = set(), 8
    for _ in range(268):
        kind, level, x, y, z, size = struct.unpack_from('<BBiiiI', pack, offset)
        key = (kind, x, y, z)
        assert key not in seen and 0 <= level <= 4
        assert kind == 2 or (kind == 1 and level == 0 and size)
        offset += 18
        assert pack[offset:offset + size] == records.get(key, b'')
        if key in (NORTH, SOUTH, SHARED):
            assert level == int(key == SHARED)
        seen.add(key)
        offset += size
    assert offset == len(pack)
    assert set(records).issubset(seen)


@contextlib.contextmanager
def server(binary, base, *options):
    with socket.socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        port = reservation.getsockname()[1]
    command = [binary, '--dataset-id', 'globe', '--terrain', base, '--bind', '127.0.0.1',
               '--port', str(port), *options]
    proc = subprocess.Popen(command, stdout=subprocess.PIPE)
    try:
        with selectors.DefaultSelector() as selector:
            selector.register(proc.stdout, selectors.EVENT_READ)
            assert selector.select(5), 'service startup timeout'
            assert b'[terrain-service] ready ' in proc.stdout.readline()
        yield port, proc
    finally:
        if proc.poll() is None:
            proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=3)
            raise
        finally:
            proc.stdout.close()
        assert proc.returncode == 0


def fetch(port, path, method='GET', headers=None):
    client = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        client.request(method, path, headers=headers or {})
        with client.getresponse() as response:
            return response.status, response.headers, response.read()
    finally:
        client.close()


def check_server(binary, folder, samples):
    with server(binary, folder / 'closed', '--workers', '2', '--timeout-ms', '900',
                '--prefix-closed') as (port, _):
        with socket.create_connection(('127.0.0.1', port), timeout=3) as stalled:
            stalled.sendall(b'GET /readyz HTTP/1.1\r\n')
            assert fetch(port, '/readyz')[0] == 200
            url = BASE + 'patches/-134217728/0/0'
            code, headers, body = fetch(port, url)
            assert code == 200 and body == samples[SHARED]
            assert fetch(port, url, headers={'If-None-Match': headers['etag']})[0] == 304
            code, headers, body = fetch(port, BASE + ABSENT, 'HEAD')
            assert code == 404 and headers['X-Terra-No-Descendants'] == '1' and not body
            # The incomplete request must expire even while the other reader works.
            assert stalled.recv(1) == b''
    with server(binary, folder / 'half', '--prefix-closed', '--max-requests', '2') as (port, proc):
        code, headers, body = fetch(port, BASE + ABSENT)
        assert code == 404 and 'X-Terra-No-Descendants' not in headers
        assert headers['Cache-Control'] == 'no-store'
        assert json.loads(body)['error']['code'] == 'patch_not_found'
        availability = json.loads(fetch(port, BASE + 'manifest')[2])['availability']
        assert availability['data_max_level'] is None and not availability['prefix_closed']
        assert proc.wait(timeout=3) == 0


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('service', type=Path)
    parser.add_argument('builder', type=Path)
    args = parser.parse_args()
    binary, builder = args.service.resolve(), args.builder.resolve()
    samples = captured()
    roots = {key: value for key, value in samples.items() if key[0] == 1}
    with tempfile.TemporaryDirectory(prefix='terrain-service-', dir=str(Path.cwd())) as temp:
        folder = Path(temp)
        for name, details, depth in [('roots', [], 0), ('level0', [NORTH], 1),
                                     ('closed', [NORTH, SOUTH, SHARED], 2),
                                     ('half', [NORTH, SHARED], None),
                                     ('orphan', [SHARED], None)]:
            check_index(binary, builder, folder, name,
                        {**roots, **{k: samples[k] for k in details}}, depth)
        # HTTP lookup of a malformed detail must never advertise a cached miss.
        damaged = bytearray(samples[SHARED][:-8])
        struct.pack_into('<I', damaged, 0, len(damaged) - 4)
        create_repository(builder, folder / 'invalid', {**roots, SHARED: damaged})
        reject = subprocess.run([binary, '--dataset-id', 'globe', '--terrain', folder / 'invalid',
                                 '--export-index', folder / 'unverified'], timeout=5)
        assert reject.returncode == 1 and not (folder / 'unverified.bootstrap.bin').exists()
        with server(binary, folder / 'invalid', '--verify-records') as (port, _):
            code, headers, _ = fetch(port, BASE + 'patches/-134217728/0/0')
            assert code == 500 and headers['Cache-Control'] == 'no-store'
        check_server(binary, folder, samples)
        with server(binary, folder / 'closed', '--workers', '4') as (port, _):
            benchmark = DATA.parents[1] / 'scripts/benchmark_terrain_service.py'
            command = [sys.executable, '-B', benchmark, '--port', str(port), '--requests', '32',
                       '--snapshot', folder / 'closed.bootstrap.bin']
            report = json.loads(subprocess.check_output(command, timeout=15))
            assert report['clientsStopped'] and report['passed']
            assert [row['concurrency'] for row in report['cases']] == [1, 4, 8, 16, 32]


if __name__ == '__main__':
    main()
