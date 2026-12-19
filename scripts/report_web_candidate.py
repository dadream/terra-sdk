"""Join existing Web evidence by runtime ID. Read-only, no network or service calls."""
import argparse
import hashlib
import json
from pathlib import Path


ASSETS = ('terra_browser_bundle.js', 'terra_worker.js', 'terra_sdk.wasm')
SCENARIOS = {'startup-cold': 8, 'zoom-deep': 24, 'tilt-horizon': 15, 'mixed-interrupt-tail': 11}
EXECUTIONS = ('direct', 'worker')
UX_CASES = {f'ux-{name}-{mode}' for name in SCENARIOS for mode in EXECUTIONS}


def read(path, name='report.json'):
    return json.loads((path / name if path.is_dir() else path).read_bytes())


def check(condition, message):
    if not condition:
        raise ValueError(message)


def runtime_id(report):
    release = report['release']
    if isinstance(release, str):
        return release
    check((release['abi'], release.get('workerProtocol', release.get('protocol'))) == (55, 9),
          'Unexpected ABI or worker protocol')
    return release['id']


def ux_results(report, profile):
    live = profile == 'live-18766'
    check(report['networkProfile'] == profile and report['mode'] == (profile if live else 'offline'),
          f'Wrong replay mode for {profile}')
    check(set(report['cases']) == UX_CASES, f'Incomplete scenario set for {profile}')
    check(report['harnessPassed'], f'{profile} harness failed')
    if live:
        state = report['postUpstreamState']
        check(report['onlineCleanupPassed'] and state['serviceActive'] and not state['upstreamSockets'],
              'Live resource cleanup failed')
    else:
        check(report['fixtureServerClosed'] and report['prefixClosed'], 'Offline fixture incomplete')
        if report.get('localGateway'):
            check(report['gatewayExit'] == 0 and report['gatewayConcurrency'] > 0, 'Gateway incomplete')
    failed, total, passed_cases = {}, 0, 0
    for name, case in report['cases'].items():
        scenario = name.rsplit('-', 1)[0]
        check(case['scenario'] == scenario and case['networkProfile'] == profile and
              len({g['id'] for g in case['gates']}) >= SCENARIOS[scenario[3:]], f'Incomplete gates for {name}')
        check(case['profileRemoved'] and case['runnerExit'] == 0 and case['harnessPassed'] and case['gates'],
              f'Incomplete replay {name}')
        rows = [g for g in case['gates'] if not g['passed']]
        check(case['gatesPassed'] == (not rows), f'Inconsistent result for {name}')
        total += len(case['gates'])
        if rows:
            failed[name] = rows
        else:
            passed_cases += 1
    check(report['gatesPassed'] == (not failed), f'Inconsistent {profile} result')
    return dict(passed=not failed, casesPassed=passed_cases, cases=len(UX_CASES),
                gatesPassed=total - sum(map(len, failed.values())), gates=total,
                gatewayConcurrency=report.get('gatewayConcurrency'), failures=failed)


def flight_results(report):
    cleanup = report['processCleanup']
    check(not report.get('allocationProfile'), 'Allocation sampling is diagnostic only')
    check(report['hardware'] and report['rendererTraceRequested'] and not report['acquisition']
          and report['group'] == 'J' and report['postFlightLimitMs'] == 1500 and report['atomicLimitMs'] == 2.5,
          'Expected hardware B2 J with renderer trace and original thresholds')
    check(report['cleanup'] and all(cleanup[k] for k in ('browserStopped', 'profileRemoved', 'fixtureServerStopped')),
          'B2 cleanup failed')
    rows = {}
    for case in report['cases']:
        after = [p['stableFromMs'] for p in case['phases'] if p['name'] == 'after-flight']
        atomic = case['atomic']
        worst = max(atomic['maximumAtomicMs'], atomic.get('lifetimeMaximumAtomicMs', 0))
        rows[case['execution']] = dict(stableFromMs=after, atomicMs=worst,
            passed=bool(case['accepted'] and after and all(v is not None and v <= 1500 for v in after) and worst <= 2.5))
    check(len(report['cases']) == 2 and set(rows) == set(EXECUTIONS), 'Expected Direct and Worker')
    passed = (report['status'] == 'passed' and report['rendererFrameBudgetStatus'] == 'passed'
              and report['runnerExitCode'] == 0 and all(r['passed'] for r in rows.values()))
    return dict(passed=passed, cases=rows)


def summarize(args):
    manifest = read(args.release, 'manifest.json')
    web = (args.release if args.release.is_dir() else args.release.parent) / 'web'
    hashes, size = {}, 0
    for name in ASSETS:
        data = (web / name).read_bytes()
        size += len(data)
        hashes[name] = hashlib.sha256(data).hexdigest()
        check(hashes[name] == manifest['files']['web/' + name], f'Asset mismatch for {name}')
    release = runtime_id({'release': manifest})

    def load(path):
        report = read(path)
        check(runtime_id(report) == release, f'Mixed runtime IDs in {path}')
        return report

    checks = {'bundle': dict(passed=size <= 665600, bytes=size, hashes=hashes)}
    product = load(args.product)
    check(product['suite'] == 'all' and len(product['cases']) == 38 and product['fixtureClosed']
          and all(code == 0 for code in product['nativeExit']), 'Incomplete 38-case suite')
    checks['product'] = dict(passed=product['passed'] and all(
        c['status'] == 'passed' and c['profileRemoved'] for c in product['cases'].values()))
    check(len({path.resolve() for path in args.b2}) == len(args.b2), 'Repeated B2 path')
    runs = [load(path) for path in args.b2]
    check(len({r['fixture']['sha256'] for r in runs}) == 1, 'Mixed B2 fixtures')
    for index, run in enumerate(runs, 1):
        checks[f'b2-{index}'] = flight_results(run)
    fast, realistic = load(args.fast), load(args.realistic)
    for key in ('fixtureId', 'localGateway', 'gatewayConcurrency'):
        check(fast.get(key) == realistic.get(key), f'Offline runs differ in {key}')
    checks['fast'] = ux_results(fast, 'fast')
    checks['realistic'] = ux_results(realistic, 'realistic')
    if args.deployed:
        deployed = load(args.deployed)
        check(deployed['port'] == 18766 and deployed['assets'] == hashes and
              deployed['downloadSha256'] == product['downloadSha256'], 'Deployment mismatch')
        checks['deployed'] = dict(passed=bool(deployed['passed'] and len(deployed['cases']) == 6
            and deployed['serviceActive'] and not deployed['upstreamSockets']))
    if args.live:
        checks['live'] = ux_results(load(args.live), 'live-18766')
    return dict(release=release, checks=checks, suppliedChecksPassed=all(v['passed'] for v in checks.values()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('release', 'product', 'fast', 'realistic', 'deployed', 'live'):
        parser.add_argument('--' + name, type=Path, required=name not in ('deployed', 'live'))
    parser.add_argument('--b2', type=Path, action='append', required=True)
    try:
        result = summarize(parser.parse_args())
    except (OSError, ValueError, TypeError, KeyError) as error:
        parser.error(f'Invalid or incomplete evidence. {error}')
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0 if result['suppliedChecksPassed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
