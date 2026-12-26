"""Validate R4a captures and hardware reviews without launching a device or making requests."""

from datetime import datetime
from hashlib import sha256
from ipaddress import ip_address
import json
import math
from pathlib import Path
import re
from urllib.parse import urlsplit


MINI = ('devtools', 'android', 'ios')
H5 = ('android-chrome', 'ios-safari')
TARGETS = {'R4A': MINI + H5, 'R4A-MINI': MINI, 'R4A-H5': H5}
SCENARIOS = ('S1', 'S2', 'S3', 'S4', 'S5', 'S6')
CEILING = 96 * 1024 * 1024
SECRET = re.compile(r'["\'](?:authorization|x-api-key|api[_-]?key|key|token|access[_-]?token|tk|sig(?:nature)?|secret|cookie)["\']\s*:'
                    r'|[?&][^#\s="]+=[^\s"]+|\b(?:bearer|basic)\s+[a-z0-9._-]+', re.I)


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def positive(value):
    return number(value) and value > 0


def timestamp(value):
    if not isinstance(value, str):
        return False
    try:
        return datetime.fromisoformat(value.replace('Z', '+00:00')).tzinfo is not None
    except ValueError:
        return False


def origin(value, mini):
    if not isinstance(value, str):
        return False
    try:
        url = urlsplit(value)
        host = (url.hostname or '').lower().rstrip('.')
        if (url.scheme not in (('https',) if mini else ('http', 'https')) or not host
                or url.username is not None or url.query or url.fragment or url.path not in ('', '/')
                or (url.port is not None and url.port <= 0) or host == 'localhost'
                or host.endswith(('.localhost', '.invalid')) or re.search(r'[\s\\]', value)):
            return False
        try:
            address = ip_address(host)
        except ValueError:
            return bool(re.fullmatch(r'[a-z0-9.-]+\.[a-z][a-z0-9-]*', host))
        address = getattr(address, 'ipv4_mapped', None) or address
        return not (address.is_loopback or address.is_unspecified or address.is_multicast)
    except ValueError:
        return False


def release_identity(directory):
    directory = directory.resolve()
    doc = json.loads((directory / 'manifest.json').read_bytes())
    files = doc['files']
    identity = sha256(json.dumps(files, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()
    if doc['schema'] != 'terra.lightweight-release.v1' or doc['id'] != identity:
        raise ValueError('release manifest')
    wasm = files['web/terra_sdk.wasm']
    if files['miniprogram/wasm/terra_sdk.wasm'] != wasm or files.get('miniprogram-demo/wasm/terra_sdk.wasm', wasm) != wasm:
        raise ValueError('release Wasm')
    for name, digest in files.items():
        path = directory / name
        if (not path.is_relative_to(directory) or path.resolve() != path or
                not path.is_file() or sha256(path.read_bytes()).hexdigest() != digest):
            raise ValueError('release contents')
    return identity, wasm


def valid_measurement(data, mini):
    timing = data.get('frameTiming') or {}
    if not (type(timing.get('count')) is int and timing['count'] > 0 and number(timing.get('p95Ms')) and
            number(timing.get('maximumMs')) and 0 <= timing['p95Ms'] <= timing['maximumMs']):
        return False
    parts = [data.get(k) for k in ('peakCpuBytes', 'peakGpuBytes', 'framebufferReservedBytes')]
    if not all(type(size) is int and size > 0 for size in parts):
        return False
    if data.get('maximumManagedBytes') != sum(parts) or not positive(data.get('devicePixelRatio')):
        return False
    if mini:
        return data.get('profile') == 'mini' and sum(parts) <= CEILING
    return data.get('profile') == 'mobile'


def valid_scenario(data, name):
    if not (data.get('schema') == 'terra.lightweight-scenario.v1' and data.get('scenario') == name and
            data.get('status') == 'completed' and positive(data.get('elapsedMs')) and
            positive(data.get('frames')) and valid_measurement(data, True)):
        return False
    if name == 'S4':
        network = data.get('network') or {}
        return positive(network.get('sequence')) and positive(network.get('serverErrors'))
    if name == 'S5':
        return data.get('sourceSwitched') is True and data.get('contextRestored') is True
    if name == 'S6':
        return data['devicePixelRatio'] <= 1.75 and data.get('terrainPixelError') == 1.8
    return True


def validate_capture(data, device):
    mini = device in MINI
    failures = []
    if data.get('schema') != 'terra.lightweight-capture.v1' or not timestamp(data.get('capturedAt')):
        failures.append('capture schema or timestamp')
    if mini:
        if data.get('execution') != 'direct' or data.get('webAssembly') != 'WXWebAssembly':
            failures.append('WXWebAssembly Direct')
        scenarios = data.get('scenarios') or {}
        for name in SCENARIOS:
            if not valid_scenario(scenarios.get(name) or {}, name):
                failures.append(name)
    elif data.get('execution') not in ('direct', 'worker') or data.get('webAssembly') != 'WebAssembly':
        failures.append('H5 WebAssembly')
    for name in ('terrainOrigin', 'imageryOrigin'):
        if not origin(data.get(name), mini):
            failures.append(name)
    if not valid_measurement(data.get('session') or {}, mini):
        failures.append('frame timing or managed memory')
    cleanup = data.get('cleanup') or {}
    if (cleanup.get('coreDrained') is not True or
            any(type(cleanup.get(key)) is not int or cleanup[key] != 0 for key in
                ('cpuBytes', 'gpuBytes', 'physicalInFlight', 'physicalDecodes', 'sources'))):
        failures.append('cleanup')
    return failures


def validate_review(data, device, release, digest):
    failures = []
    if (data.get('schema') != 'terra.lightweight-review.v1' or data.get('device') != device or
            not timestamp(data.get('capturedAt')) or any(not isinstance(data.get(key), str) or not data[key].strip()
            for key in ('reviewer', 'model', 'osVersion', 'hostVersion'))):
        failures.append('device and reviewer')
    if (data.get('releaseId'), data.get('wasmSha256')) != release or data.get('captureSha256') != digest:
        failures.append('release, Wasm or capture digest')
    if data.get('passed') is not True or data.get('systemTerminated') is not False or data.get('serviceReachable') is not True:
        failures.append('manual decision, system termination or service reachability')
    checks = ('requestDomains', 'attributionVisible', 'noResidualTraffic')
    if device != 'devtools':
        checks += ('pinchAnchor', 'rotationAndTilt', 'twoToOne', 'orientation', 'resume')
        if data.get('physicalDevice') is not True or not positive(data.get('refreshHz')):
            failures.append('hardware and refresh rate')
        elif data['refreshHz'] > 60:
            checks += ('highRefreshInertia',)
        if (not positive(data.get('peakProcessBytes')) or data.get('memoryMetric') not in
                ('pss', 'rss', 'physicalFootprint') or any(not isinstance(data.get(k), str) or not data[k].strip()
                for k in ('memoryPressure', 'thermal'))):
            failures.append('process memory, pressure and thermal observations')
    for key in checks:
        if (data.get('checks') or {}).get(key) is not True:
            failures.append(key)
    return failures


def verify(root, release_dir, mode):
    targets = {}
    summary = {'schema': 'terra.lightweight-device-summary.v1', 'targets': targets, 'mode': mode}
    try:
        release = release_identity(Path(release_dir))
        summary['releaseId'], summary['wasmSha256'] = release
    except FileNotFoundError:
        release = None
    except (ValueError, KeyError, TypeError, OSError):
        return {**summary, 'status': 'failed', 'reason': 'invalid release'}
    root = Path(root).resolve()
    for device in TARGETS[mode]:
        result = targets[device] = {'status': 'pending'}
        try:
            files = [(root / device / name).resolve() for name in ('receipt.json', 'capture.json')]
            if any(not path.is_relative_to(root) for path in files):
                raise ValueError()
            if not release or not files[0].is_file():
                result['reason'] = 'missing release' if not release else 'missing receipt'
                continue
            raw = files[0].read_bytes().decode()
            if SECRET.search(raw):
                raise ValueError()
            receipt = json.loads(raw)
            if receipt.get('serviceReachable') is False or not files[1].is_file():
                result['reason'] = 'service unavailable' if receipt.get('serviceReachable') is False else 'missing capture'
                continue
            payload = files[1].read_bytes()
            if SECRET.search(payload.decode()):
                raise ValueError()
            errors = validate_capture(json.loads(payload), device)
            errors += validate_review(receipt, device, release, sha256(payload).hexdigest())
            result.update(status='failed' if errors else 'passed', errors=errors)
        except (OSError, ValueError, TypeError, KeyError, AttributeError, OverflowError, RecursionError):
            result.update(status='failed', reason='invalid or sensitive evidence')
    states = {entry['status'] for entry in targets.values()}
    return {**summary, 'status': 'failed' if 'failed' in states else 'pending' if 'pending' in states else 'passed'}


def self_test():
    # Contract tests only. Do not create device receipts or persist a pass.
    frame = {'profile': 'mini', 'frameTiming': {'count': 1, 'p95Ms': 5, 'maximumMs': 7},
             'devicePixelRatio': 1.75, 'terrainPixelError': 1.8, 'peakCpuBytes': CEILING // 2,
             'peakGpuBytes': CEILING // 2 - 1024, 'framebufferReservedBytes': 1024,
             'maximumManagedBytes': CEILING}
    sample = {**frame, 'schema': 'terra.lightweight-scenario.v1', 'scenario': 'S6',
              'elapsedMs': 10, 'frames': 1, 'status': 'completed'}
    assert valid_scenario(sample, 'S6')
    for bad in ({'devicePixelRatio': 1.76}, {'terrainPixelError': 1.25}, {'profile': 'mobile'},
                {'framebufferReservedBytes': 1025, 'maximumManagedBytes': CEILING + 1},
                {'maximumManagedBytes': 1}, {'frameTiming': {}}):
        assert not valid_scenario({**sample, **bad}, 'S6')
    assert not valid_scenario({**sample, 'scenario': 'S5'}, 'S5')
    assert not valid_scenario({**sample, 'scenario': 'S4'}, 'S4')
    assert not origin('https://127.0.0.1:18766', True)
    assert not origin('http://[::1]', False)
    assert not origin('https://tiles.example/path?key=secret', True)
    assert origin('https://tiles.example', True)
    assert SECRET.search('{"nested":{"token":"value"}}')
    assert 'cleanup' in validate_capture({'cleanup': {'cpuBytes': 4}}, 'ios-safari')
    assert 'release, Wasm or capture digest' in validate_review({}, 'android', ('a', 'b'), 'c')
