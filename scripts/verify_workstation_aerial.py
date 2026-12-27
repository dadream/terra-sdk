#!/usr/bin/env python3
"""Bounded, opt-in Chromium and Firefox checks against a local imagery gateway."""

import argparse
import http.client
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
import time

from workstation_web_state import browser_profile


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'viewer_verify_output'
GLOBE = ('bing-aerial', 'esri-world-imagery')
SWITCH = [GLOBE[0], GLOBE[1], 'tianditu-img-c', 'tianditu-img-w', 'none',
          'tianditu-img-c', 'blue-marble', GLOBE[0]]
COUNTERS = ('discovery', 'tiles', 'images', 'bytes', 'missing', 'denied', 'rateLimited',
            'cancelled', 'errors', 'reused', 'timeouts', 'connectTimeouts', 'headerTimeouts', 'bodyTimeouts',
            'upstream5xx', 'invalid', 'reset', 'reusedResets', 'tunnelFailures')


def local_json(port, path):
    client = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        client.request('GET', path, headers={'Connection': 'close'})
        response = client.getresponse()
        if response.status != 200:
            raise ValueError('control unavailable')
        return json.loads(response.read(8192))
    finally:
        client.close()


def control(port):
    """Metadata-only control plane. Does not discover providers or contact data services."""
    state = local_json(port, '/__local/imagery/status')
    if not set(state['enabled']).issubset(GLOBE):
        raise ValueError('unexpected provider')
    return state


def precise(sample, target):
    error = sample.get('imageryError')
    return (sample.get('ready') is True and sample.get('terrainMet') is True and
            sample.get('imageryMet') is True and sample.get('imageryTarget') == target and
            type(error) in (int, float) and math.isfinite(error) and 0 <= error <= target)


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
                           for field in COUNTERS if field in before['perSource'][name]}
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
               TERRA_AERIAL_READY='1' if args.require_ready else '0',
               TERRA_AERIAL_PER_VIEW='1' if args.per_view else '0')
    timeout = 325 if args.per_view else 165 if args.tour else 90
    if len(sequence) > 1:
        timeout = len(sequence) * (60 if args.require_ready else 35) + 20
    with browser_profile(args.browser, directory) as profile:
        # Set up request accounting on the empty local control document before
        # the only navigation to the real demo. Never retain HAR, DOM or logs.
        cmd = ['node', 'scripts/run_chromium_evidence.js', '--browser', args.browser,
               '--profile', str(profile), '--url', f'http://127.0.0.1:{args.port}/__local/imagery/status',
               '--local-fixture', '1', '--width', '720', '--height', '560',
               '--input-driver', 'tests/web_sdk/workstation_aerial_driver.js',
               '--log-output', os.devnull, '--dom-output', os.devnull, '--timeout', str(timeout)]
        if args.engine == 'firefox':
            cmd = ['node', 'scripts/run_firefox_aerial.js', args.browser, str(profile), str(timeout)]
        elif args.headed:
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
    parser.add_argument('--expect-release', help='Require this runtime SHA-256 before opening a browser')
    parser.add_argument('--engine', choices=('chromium', 'firefox'), default='chromium')
    parser.add_argument('--browser')
    parser.add_argument('--headed', action='store_true')
    parser.add_argument('--maximum-requests', type=int, default=192)
    parser.add_argument('--tour', action='store_true', help='Single-source Beijing, Tai’an and dateline flight with ground picks')
    parser.add_argument('--require-ready', action='store_true', help='Fail if any sampled pose has only interim coverage')
    parser.add_argument('--per-view', action='store_true',
                        help='Full precision tour only. Apply the request bound to each of five 60s views.')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--only', choices=GLOBE, help='Single-provider observation, never a dual-source pass')
    mode.add_argument('--first', choices=GLOBE, default=GLOBE[0])
    mode.add_argument('--all-sources', action='store_true', help='Switch across all five sources and terrain-only mode')
    args = parser.parse_args()
    if args.tour and not args.only:
        parser.error('--tour requires --only so the actual source is unambiguous')
    if args.per_view and not (args.tour and args.require_ready):
        parser.error('--per-view requires --tour --require-ready')
    if not 1 <= args.port <= 65535 or not 1 <= args.maximum_requests <= 512:
        parser.error('Invalid port or request bound')
    if not args.browser:
        args.browser = (shutil.which('firefox') if args.engine == 'firefox' else
                        os.environ.get('WEB_SDK_BROWSER_BIN') or shutil.which('chromium'))
    if not args.browser:
        parser.error('Set --browser or WEB_SDK_BROWSER_BIN')
    subprocess.run(['mountpoint', '-q', str(OUTPUT)], check=True)
    next(OUTPUT.iterdir(), None)
    synthetic = os.environ.get('TERRA_SYNTHETIC_AERIAL') == '1'
    # The explicit touch fixture uses the SDK's mobile preset. All live
    # routes, including narrow desktop viewports, require the desktop SSE.
    target = 1.5 if synthetic and os.environ.get('TERRA_SYNTHETIC_TOUCH') == '1' else 1.25
    directory = Path(tempfile.mkdtemp(prefix='aerial-fixture-' if synthetic else 'aerial-live-', dir=OUTPUT))
    print(directory, flush=True)
    sequence = SWITCH if args.all_sources else [args.only] if args.only else [
        args.first, GLOBE[1 - GLOBE.index(args.first)], args.first]
    providers = set(sequence).intersection(GLOBE)
    maximum = args.maximum_requests * (5 if args.per_view else 1)
    report = {'synthetic': synthetic, 'engine': args.engine, 'sequence': sequence, 'maximumRequests': maximum,
              'targetPixels': target,
              'perViewLimit': args.maximum_requests if args.per_view else None,
              'passed': False, 'dualSource': False, 'tour': args.tour, 'requireReady': args.require_ready}
    before = None

    def interrupt(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    try:
        before = control(args.port)
        if not idle(before) or not providers.issubset(before['enabled']):
            report['failure'] = 'gateway-busy-or-source-disabled'
        else:
            identity = local_json(args.port, '/assets/release.json')['runtime']['id']
            if not re.fullmatch('[0-9a-f]{64}', identity) or (args.expect_release and identity != args.expect_release):
                raise ValueError('unexpected release')
            report['releaseId'] = identity
            report['modes'] = {name: before['modes'][name] for name in providers}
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
                    evidence['quietSeconds'] == 3, 0 < count <= maximum, evidence['dataRequests'] > 0,
                    all(sources[name]['discovery'] == sequence.count(name) and
                        sources[name]['images'] >= sequence.count(name) for name in providers),
                ])
                route = run.get('tour', [])
                complete = not args.tour or len(route) == 4
                samples = run['steps'] + route
                report['allSamplesReady'] = complete and len(run['steps']) == len(sequence) and all(
                    precise(item, target) for item in samples)
                report['passed'] &= complete and (not args.require_ready or report['allSamplesReady'])
                report['dualSource'] = bool(report['passed'] and not args.only and not args.all_sources and not synthetic)
                report['allSources'] = bool(report['passed'] and args.all_sources and not synthetic)
        except Exception as error:
            report['cleanupFailure'] = type(error).__name__
        (directory / 'summary.json').write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
