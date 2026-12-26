#!/usr/bin/env python3
"""Bounded read-only benchmark for an isolated Terra globe service candidate.

Use an IPv4 loopback address or the candidate's private Docker IPv4 address.
Every GET is checked against the supplied TBT1 snapshot. The measurements
include the Python client's cost and the TCP setup of each connection.
"""

import argparse
import concurrent.futures
import collections
import http.client
import ipaddress
import json
import math
from pathlib import Path
import random
import signal
import struct
import sys
import threading
import time

CONCURRENCY = (1, 4, 8, 16, 32)
NETWORKS = tuple(ipaddress.ip_network(v) for v in
                 ('127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'))
MAX_BYTES = 4 * 1024 * 1024


def fnv64(body):
    value = 14695981039346656037
    for byte in body:
        value = ((value ^ byte) * 1099511628211) & 0xffffffffffffffff
    return f'{value:016x}'


def records(path):
    if path.is_dir():
        path = path / 'globe.bootstrap.bin'
    with path.open('rb') as stream:
        raw = stream.read(MAX_BYTES + 1)
    if len(raw) < 8 or len(raw) > MAX_BYTES:
        raise ValueError('unexpected snapshot length')
    magic, count = struct.unpack_from('<4sI', raw)
    if magic != b'TBT1' or not 8 <= count <= 4096:
        raise ValueError('invalid TBT1 header')
    offset, roots = 8, 0
    keys, deck = set(), []
    for _ in range(count):
        if offset + 18 > len(raw):
            raise ValueError('truncated snapshot')
        kind, level, x, y, z, size = struct.unpack_from('<BBiiiI', raw, offset)
        offset += 18
        if (kind not in (1, 2) or level > 4 or (kind == 1 and (level or not size)) or
                max(abs(x), abs(y), abs(z)) > (1 << 28) or offset + size > len(raw) or
                (kind, x, y, z) in keys):
            raise ValueError('invalid TBT1 entry')
        keys.add((kind, x, y, z))
        roots += kind == 1
        payload = raw[offset:offset + size]
        if size and (size < 9 or size > 16 * (65 if kind == 1 else 64)**2 + 4096 or
                     struct.unpack_from('<I', payload)[0] != size - 4):
            raise ValueError('invalid record framing')
        offset += size
        endpoint = 'roots' if kind == 1 else 'patches'
        route = f'/terra/v1/datasets/globe/{endpoint}/{x}/{y}/{z}'
        deck.append((route, payload, fnv64(payload)))
    if roots != 8 or offset != len(raw):
        raise ValueError('invalid global root count or trailing bytes')
    random.Random(42).shuffle(deck)
    return deck, fnv64(raw)


def read_checked(host, port, item):
    route, expected, digest = item
    client = http.client.HTTPConnection(host, port, timeout=3)
    try:
        client.request('GET', route, headers={'Connection': 'close'})
        with client.getresponse() as result:
            body = result.read(max(4096, len(expected)) + 1)
            if expected:
                if result.status != 200:
                    return f'unexpected_{result.status}'
                if (body != expected or result.getheader('Content-Length') != str(len(expected)) or
                        result.getheader('X-Terra-Checksum') != 'fnv1a64:' + digest or
                        result.getheader('ETag') != f'"fnv1a64-{digest}-{len(expected)}"'):
                    return 'integrity'
                return '200'
            if result.status != 404:
                return f'unexpected_{result.status}'
            if len(body) > 4096 or json.loads(body)['error']['code'] != 'patch_not_found':
                return 'invalid_missing'
            return '404'
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError) as error:
        return type(error).__name__
    finally:
        client.close()


def measure(host, port, deck, requests, concurrency, stop, deadline):
    gate = threading.Barrier(concurrency + 1, timeout=10)

    def worker(start):
        rows = []
        gate.wait()
        for index in range(start, requests, concurrency):
            before = time.perf_counter()
            if stop.is_set() or before >= deadline:
                stop.set()
                break
            outcome = read_checked(host, port, deck[index % len(deck)])
            rows.append((outcome, (time.perf_counter() - before) * 1000))
        return rows

    with concurrent.futures.ThreadPoolExecutor(max_workers=concurrency) as pool:
        tasks = [pool.submit(worker, i) for i in range(concurrency)]
        begin = time.perf_counter()
        gate.wait()
        samples = [pair for task in tasks for pair in task.result()]
        elapsed = time.perf_counter() - begin
    counts = collections.Counter(outcome for outcome, _ in samples)
    times = sorted(ms for _, ms in samples)
    errors = len(times) - counts['200'] - counts['404']
    return dict(concurrency=concurrency, requests=len(times), outcomes=counts,
                errors=errors, errorRate=round(errors / len(times), 6) if times else None,
                rps=round(len(times) / elapsed, 2),
                p95Ms=round(times[math.ceil(.95 * len(times)) - 1], 3) if times else None,
                p99Ms=round(times[math.ceil(.99 * len(times)) - 1], 3) if times else None)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', required=True, type=int)
    parser.add_argument('--snapshot', type=Path, required=True)
    parser.add_argument('--requests', type=int, default=268, help='Total GETs per concurrency, 32..1024')
    args = parser.parse_args()
    try:
        ip = ipaddress.IPv4Address(args.host)
    except ValueError:
        parser.error('supply a literal IPv4 address')
    if not any(ip in network for network in NETWORKS):
        parser.error('only loopback and private IPv4 addresses are supported')
    if not 1 <= args.port <= 65535 or not 32 <= args.requests <= 1024:
        parser.error('invalid port or request count')

    deck, digest = records(args.snapshot)
    stop = threading.Event()
    for event in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(event, lambda *_: stop.set())
    deadline = time.perf_counter() + 90
    cases = []
    for concurrency in CONCURRENCY:
        if stop.is_set():
            break
        cases.append(measure(str(ip), args.port, deck, args.requests, concurrency, stop, deadline))
    # Each worker closes its HTTPConnection in finally before completing.
    joined = threading.active_count() == 1
    passed = (joined and not stop.is_set() and len(cases) == len(CONCURRENCY)
              and all(not row['errors'] and row['requests'] == args.requests for row in cases))
    print(json.dumps(dict(schema='terra.terrain-service-benchmark.v1', snapshotFNV64=digest,
                          records=len(deck), cases=cases, clientsStopped=joined, passed=passed)))
    return 0 if passed else 1


if __name__ == '__main__':
    sys.exit(main())
