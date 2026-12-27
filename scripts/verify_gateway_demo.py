#!/usr/bin/env python3
"""Bounded gateway checks on hardware Chromium. One source and execution per run.

Use scripts/with_public_output.sh python3 -B scripts/verify_gateway_demo.py
--live-18766 --source tianditu-img-c --execution worker --scenario all
--transport batch --bootstrap required. Compare --transport get --bootstrap off
in a separate profile. The first page is cold in Chromium, not in the gateway.
"""

import argparse
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile
import time

from verify_workstation_aerial import GLOBE, OUTPUT, ROOT, control, idle, local_json, stopped
from workstation_web_state import browser_profile, upstream_state


def drained(state):
    images = state.get('imagery', {})
    return idle(state) and not any(images.get(k) for k in ('active', 'batches', 'pending')) and not (
        state.get('terrain', {}).get('pending'))


def observe(port, before):
    # The only post-run HTTP operation reads metadata on loopback. No page,
    # data URLs, or external provider health checks are used as monitors.
    end = time.monotonic() + 10
    last = control(port)
    while not drained(last) and time.monotonic() < end:
        time.sleep(.25)
        last = control(port)
    time.sleep(3)
    final = control(port)
    return {'sameInstance': before['started'] == final['started'], 'idle': drained(final),
            'quietSeconds': 3 if drained(final) and final == last else 0,
            'dataRequests': final['dataRequests'] - before['dataRequests'],
            'discoveryAndTiles': sum(final['perSource'][s][k] - before['perSource'][s][k]
                                     for s in before['enabled'] for k in ('discovery', 'tiles'))}


def run(config, directory, browser, report):
    timeout = config['seconds'] * len(config['steps']) + 35
    env = {k: v for k, v in os.environ.items() if not k.startswith(
        ('BING_', 'TERRA_BING_', 'TERRA_ESRI_', 'POWERMAP_'))}
    env.update(TERRA_GATEWAY_CASE=json.dumps(config), TERRA_GATEWAY_REPORT=str(directory / 'driver.json'))
    profile = None
    try:
        with browser_profile(browser, directory) as profile:
            lighthouse = config.get('lighthouse')
            url = 'about:blank' if lighthouse else f"http://127.0.0.1:{config['port']}/__local/imagery/status"
            cmd = ['node', 'scripts/run_chromium_evidence.js', '--browser', browser,
                   '--profile', str(profile), '--url', url,
                   '--local-fixture', '0' if lighthouse else '1', '--width', '1920', '--height', '1080', '--headed', '1',
                   '--input-driver', 'tests/web_sdk/gateway_demo_driver.js', '--timeout', str(timeout),
                   '--log-output', os.devnull, '--dom-output', os.devnull,
                   '--gpu-info-output', str(directory / 'gpu.json')]
            proc = subprocess.Popen(cmd, cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            try:
                proc.wait(timeout=timeout + 25)
            finally:
                if proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(timeout=25)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait(timeout=5)
                report['runnerExit'] = proc.returncode
    finally:
        report['profileRemoved'] = profile is not None and not profile.exists()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    destination = parser.add_mutually_exclusive_group(required=True)
    destination.add_argument('--live-18766', action='store_true', help='Permit bounded traffic to configured providers')
    destination.add_argument('--fixture-port', type=int, help='Isolated loopback fixture only')
    parser.add_argument('--browser', default=os.getenv('WEB_SDK_BROWSER_BIN', str(OUTPUT / 'host_vulkan_chrome.sh')))
    parser.add_argument('--expect-release', help='Require this runtime SHA-256 before loading the demo')
    parser.add_argument('--source', choices=(*GLOBE, 'blue-marble', 'tianditu-img-c', 'tianditu-img-w', 'none'), required=True)
    parser.add_argument('--execution', choices=('direct', 'worker'), default='worker')
    parser.add_argument('--scenario', choices=('initial', 'repeat', 'zoom', 'tilt', 'revisit', 'all'), default='initial')
    parser.add_argument('--transport', choices=('auto', 'batch', 'get'), default='auto',
                        help='batch requires actual v1 (geodetic) or v2 (aerial) POSTs')
    parser.add_argument('--bootstrap', choices=('auto', 'required', 'off'), default='auto')
    parser.add_argument('--cache', choices=('default', 'cold', 'revalidate', 'disabled'), default='default')
    parser.add_argument('--seconds', type=int, default=60, help='Deadline per view, 5..120')
    parser.add_argument('--limit', type=int, default=1200, help='Data requests per view, one per tile even in a batch')
    args = parser.parse_args()
    if not args.live_18766 and (args.fixture_port == 18766 or not 1 <= args.fixture_port <= 65535):
        parser.error('Use --live-18766 for the workstation service')
    if not 1 <= args.limit <= 4096 or not 5 <= args.seconds <= 120:
        parser.error('Invalid request or time budget')
    if args.transport == 'batch' and args.cache != 'default':
        parser.error('Only default browser caching negotiates batch transport')
    if args.source == 'none' and args.transport == 'batch':
        parser.error('No imagery is requested in terrain-only mode')
    subprocess.run(['mountpoint', '-q', str(OUTPUT)], check=True)
    next(OUTPUT.iterdir(), None)
    directory = Path(tempfile.mkdtemp(prefix='gateway-live-' if args.live_18766 else 'gateway-fixture-', dir=OUTPUT))
    print(directory, flush=True)
    port = 18766 if args.live_18766 else args.fixture_port
    steps = ['initial']
    if args.scenario == 'revisit':
        steps.extend(('overview', 'top45', 'top6', 'return'))
    if args.scenario in ('repeat', 'all'):
        steps.append('repeat')
    if args.scenario in ('zoom', 'all'):
        steps.extend(('top45', 'zoom1', 'zoom2'))
    if args.scenario in ('tilt', 'all'):
        steps.extend(('top6', 'firstTilt'))
    config = dict(port=port, source=args.source, execution=args.execution, transport=args.transport,
                  bootstrap=args.bootstrap, cache=args.cache, steps=steps, seconds=args.seconds, limit=args.limit)
    report = {'schema': 'terra.gateway-demo.v1', 'live': args.live_18766, 'config': config, 'passed': False}
    before = None

    def interrupt(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    try:
        before = control(port)
        if not drained(before) or args.source in GLOBE and args.source not in before['enabled']:
            report['failure'] = 'gateway-busy-or-source-disabled'
        else:
            identity = local_json(port, '/assets/release.json')['runtime']['id']
            if not re.fullmatch('[0-9a-f]{64}', identity) or args.expect_release and args.expect_release != identity:
                raise ValueError('Unexpected release')
            report['releaseId'] = identity
            if args.source in GLOBE:
                report['aerialMode'] = before['modes'][args.source]
            if args.live_18766:
                pre = report['serviceBefore'] = upstream_state()
                if not pre['serviceActive'] or pre['upstreamSockets']:
                    raise RuntimeError('Service unavailable or busy')
            run(config, directory, args.browser, report)
    except (Exception, KeyboardInterrupt) as error:
        report['failure'] = type(error).__name__
    finally:
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        try:
            if before is not None:
                report['control'] = observe(port, before)
            if args.live_18766:
                report['serviceAfter'] = upstream_state()
        except Exception as error:
            report['observationFailure'] = type(error).__name__
        try:
            driver = report['driver'] = json.loads((directory / 'driver.json').read_text())
            report['browserStopped'] = stopped(driver['browserPid'])
            # Forced shutdown can precede GPU collection. It must still
            # prove process exit and profile removal and cannot pass.
            gpu_file = directory / 'gpu.json'
            gpu = json.loads(gpu_file.read_text()) if gpu_file.exists() else None
            report['hardware'] = gpu is not None and all(gpu['featureStatus'].get(k) == 'enabled' for k in ('gpu_compositing', 'webgl')) and (
                not re.search('swiftshader|llvmpipe|softpipe|software', json.dumps(gpu['devices']), re.I))
            evidence = report['control']
            total = evidence['dataRequests'] + evidence['discoveryAndTiles']
            report['passed'] = bool(not report.get('failure') and not report.get('observationFailure') and
                report['runnerExit'] == 0 and report['profileRemoved'] and report['browserStopped'] and
                report['hardware'] and driver['passed'] and evidence['sameInstance'] and evidence['idle'] and
                evidence['quietSeconds'] == 3 and 0 < total <= args.limit * len(steps) and
                (not args.live_18766 or report['serviceBefore'] == report['serviceAfter']))
        except Exception as error:
            report['incompleteEvidence'] = type(error).__name__
        (directory / 'summary.json').write_text(json.dumps(report, indent=2) + '\n')
        print(json.dumps(report))
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
