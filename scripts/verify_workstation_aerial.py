#!/usr/bin/env python3
"""Bounded, opt-in Chromium checks against an authorized local imagery gateway."""

import argparse
import http.client
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import time

from workstation_web_state import browser_profile


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'viewer_verify_output'
GLOBE = ('bing-aerial', 'esri-world-imagery')
COUNTERS = ('discovery', 'tiles', 'images', 'bytes', 'missing', 'denied', 'rateLimited', 'cancelled', 'errors')


def control(port):
    """Metadata-only control plane. Does not discover providers or contact data services."""
    client = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        client.request('GET', '/__local/imagery/status', headers={'Connection': 'close'})
        response = client.getresponse()
        if response.status != 200:
            raise ValueError('control unavailable')
        state = json.loads(response.read(8192))
        if not set(state['enabled']).issubset(GLOBE):
            raise ValueError('unexpected provider')
        return state
    finally:
        client.close()


def idle(state):
    return all(state[key] == 0 for key in ('activeRequests', 'openSockets', 'activeUpstreamRequests'))


def observe(port, before):
    end = time.monotonic() + 8
    drained = control(port)
    while not idle(drained) and time.monotonic() < end:
        time.sleep(.25)
        drained = control(port)
    time.sleep(3)
    final = control(port)
    unchanged = final == drained
    evidence = {'sameInstance': before['started'] == final['started'], 'idle': idle(final),
                'quietSeconds': 3 if unchanged and idle(final) else 0}
    by_source = {}
    for name in before['enabled']:
        by_source[name] = {field: final['perSource'][name][field] - before['perSource'][name][field]
                           for field in COUNTERS}
    evidence['perSource'] = by_source
    evidence['dataRequests'] = final['dataRequests'] - before['dataRequests']
    return evidence


def stopped(pid):
    if not isinstance(pid, int) or pid < 2:
        return False
    try:
        os.killpg(pid, 0)
    except ProcessLookupError:
        return True
    except PermissionError:
        return False
    return False


def browser_run(args, sequence, directory):
    env = {k: v for k, v in os.environ.items() if not k.startswith(('BING_', 'TERRA_BING_', 'TERRA_ESRI_', 'POWERMAP_'))}
    env.update(TERRA_AERIAL_REPORT=str(directory / 'driver.json'), TERRA_AERIAL_PORT=str(args.port),
               TERRA_AERIAL_LIMIT=str(args.maximum_requests), TERRA_AERIAL_SEQUENCE=json.dumps(sequence))
    env.update(TERRA_AERIAL_TOUR='1' if args.tour else '0',
               TERRA_AERIAL_READY='1' if args.require_ready else '0')
    timeout = 165 if args.tour else 90
    with browser_profile(args.browser, directory) as profile:
        # Set up request accounting on the empty local control document before
        # the only navigation to the real demo. Never retain HAR, DOM or logs.
        cmd = ['node', 'scripts/run_chromium_evidence.js', '--browser', args.browser,
               '--profile', str(profile), '--url', f'http://127.0.0.1:{args.port}/__local/imagery/status',
               '--local-fixture', '1', '--width', '720', '--height', '560',
               '--input-driver', 'tests/web_sdk/workstation_aerial_driver.js',
               '--log-output', os.devnull, '--dom-output', os.devnull, '--timeout', str(timeout)]
        if args.headed:
            cmd.extend(['--headed', '1'])
        proc = subprocess.Popen(cmd, cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            code = proc.wait(timeout=timeout + 25)
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=25)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait(timeout=5)
    return {'runnerExit': code, 'profileRemoved': not profile.exists()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live-loopback', action='store_true', required=True,
                        help='Authorize bounded test traffic to the local gateway and its configured providers')
    parser.add_argument('--port', type=int, default=18766)
    parser.add_argument('--browser', default=os.environ.get('WEB_SDK_BROWSER_BIN') or shutil.which('chromium'))
    parser.add_argument('--headed', action='store_true')
    parser.add_argument('--maximum-requests', type=int, default=192)
    parser.add_argument('--tour', action='store_true', help='Single-source Beijing, Tai’an and dateline flight with ground picks')
    parser.add_argument('--require-ready', action='store_true', help='Fail if any sampled pose has only interim coverage')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--only', choices=GLOBE, help='Single-provider observation, never a dual-source pass')
    mode.add_argument('--first', choices=GLOBE, default=GLOBE[0])
    args = parser.parse_args()
    if args.tour and not args.only:
        parser.error('--tour requires --only so the actual source is unambiguous')
    if not 1 <= args.port <= 65535 or not 1 <= args.maximum_requests <= 512:
        parser.error('Invalid port or request bound')
    if not args.browser:
        parser.error('Set --browser or WEB_SDK_BROWSER_BIN')
    subprocess.run(['mountpoint', '-q', str(OUTPUT)], check=True)
    next(OUTPUT.iterdir(), None)
    synthetic = os.environ.get('TERRA_SYNTHETIC_AERIAL') == '1'
    directory = Path(tempfile.mkdtemp(prefix='aerial-fixture-' if synthetic else 'aerial-live-', dir=OUTPUT))
    print(directory, flush=True)
    sequence = [args.only] if args.only else [args.first, GLOBE[1 - GLOBE.index(args.first)], args.first]
    report = {'synthetic': synthetic, 'sequence': sequence, 'maximumRequests': args.maximum_requests,
              'passed': False, 'dualSource': False, 'tour': args.tour, 'requireReady': args.require_ready}
    before = None

    def interrupt(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    try:
        before = control(args.port)
        if not idle(before) or not set(sequence).issubset(before['enabled']):
            report['failure'] = 'gateway-busy-or-source-disabled'
        else:
            report['modes'] = {name: before['modes'][name] for name in set(sequence)}
            report.update(browser_run(args, sequence, directory))
    except (Exception, KeyboardInterrupt) as error:
        report['failure'] = type(error).__name__
    finally:
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        try:
            if before is not None:
                report['control'] = observe(args.port, before)
            file = directory / 'driver.json'
            if file.exists():
                run = report['driver'] = json.loads(file.read_text())
                report['browserStopped'] = stopped(run['browserPid'])
                evidence = report['control']
                sources = evidence['perSource']
                count = evidence['dataRequests'] + sum(v['tiles'] + v['discovery'] for v in sources.values())
                report['passed'] = all([
                    not report.get('failure'), report.get('runnerExit') == 0, report.get('profileRemoved', False),
                    report['browserStopped'], run['passed'], evidence['sameInstance'], evidence['idle'],
                    evidence['quietSeconds'] == 3, 0 < count <= args.maximum_requests, evidence['dataRequests'] > 0,
                    all(sources[name]['discovery'] == sequence.count(name) and
                        sources[name]['images'] >= sequence.count(name) for name in set(sequence)),
                ])
                route = run.get('tour', [])
                complete = not args.tour or len(route) == 4
                samples = run['steps'] + route
                report['allSamplesReady'] = complete and len(run['steps']) == len(sequence) and all(
                    item.get('ready') for item in samples)
                report['passed'] &= complete and (not args.require_ready or report['allSamplesReady'])
                report['dualSource'] = bool(report['passed'] and not args.only and not synthetic)
        except Exception as error:
            report['cleanupFailure'] = type(error).__name__
        (directory / 'summary.json').write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
