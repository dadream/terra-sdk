#!/usr/bin/env python3
"""Interactive UX & Streaming Evaluation Suite for Terra Lightweight Web SDK.

Runs four product UX & streaming scenarios (ux-startup-cold, ux-zoom-deep,
ux-tilt-horizon, ux-mixed-interrupt-tail) in either:
  1. Offline reproducible mode (default): real merged frozen CBDAM terrain
     served by native terra_terrain_service + local level-labeled JPEG imagery
     proxy with deterministic realistic latency (terrain RTT P50=25ms, imagery
     tail latency P50=50ms / P95=1100ms / Max=2300ms) or fast local (0ms).
  2. Bounded live validation mode (--live-18766 opt-in): runs directly against
     http://127.0.0.1:18766/demo/globe/?imagery=tianditu-img-c with strict
     post-run viewer destroy, container exit, profile deletion, and zero
     upstream socket verification.

For original pre-supplement measurements use --terrain-fixture frozen.
Live runs only use these catalogs to identify uncaptured patch requests.
"""
import argparse
import contextlib
import functools
import hashlib
import http.client
import http.server
import io
import json
import math
import mimetypes
import os
from pathlib import Path
import re
import select
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = (ROOT / 'viewer_verify_output').resolve()
TERRAIN_CATALOGS = (
    ROOT / 'testdata/miniprogram/navigation_terrain/terrain-records.json',
    ROOT / 'testdata/benchmarks/beijing-navigation/records.json',
    ROOT / 'testdata/benchmarks/web-product/records.json',
    ROOT / 'testdata/benchmarks/taian-interaction/records.json',
)
DEFAULT_HARDWARE_BROWSER = Path(
    '/home/holo/wksp/terra-sdk-anti/terra-sdk-miniprogram/'
    'viewer_verify_output/vertical_scale_20261016/hardware_chrome155/chromium.sh'
)
ALL_SCENARIOS = (
    'ux-startup-cold',
    'ux-zoom-deep',
    'ux-tilt-horizon',
    'ux-mixed-interrupt-tail',
)

sys.path.insert(0, str(ROOT / 'scripts'))
from verify_web_product import interaction_records, records as base_records
from web_terrain_supplement import SUPPLEMENT_CATALOG, SUPPLEMENT_KEYS, fixture_descriptor
from workstation_web_state import (upstream_state, uses_workstation_container,
                                   new_browser_profile, close_workstation_browser)  # noqa: E402


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def percentile(values, fraction):
    if not values:
        return None
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, math.ceil(len(ordered) * fraction) - 1))
    return round(ordered[idx], 2)


def latency_summary(values):
    if not values:
        return {'count': 0, 'p50': None, 'p95': None, 'max': None}
    return {
        'count': len(values),
        'p50': percentile(values, 0.50),
        'p95': percentile(values, 0.95),
        'max': round(max(values), 2),
    }


def deterministic_bucket(a: int, b: int, c: int, d: int = 0) -> int:
    """Cryptographically uniform deterministic bucket in 0..99."""
    digest = hashlib.blake2b(f'{a}:{b}:{c}:{d}'.encode(), digest_size=4).digest()
    return int.from_bytes(digest, 'little') % 100


def imagery_delay_ms(z: int, x: int, y: int, p50: float, p95: float, max_ms: float) -> float:
    """Deterministic per-tile tail latency curve matching P50=50ms, P95=1100ms, Max=2300ms."""
    if max_ms <= 0:
        return 0.0
    if z == 0:
        return min(p50, 35.0)
    b = deterministic_bucket(z, x, y, 17)
    if b <= 50:
        # 0..50 -> 0.6*p50 .. p50 so empirical median sits right at p50.
        lo = p50 * 0.6
        return lo + (p50 - lo) * (b / 50.0)
    if b <= 79:
        hi = p50 + (p95 - p50) * 0.16
        return p50 + (hi - p50) * ((b - 50) / 29.0)
    if b <= 93:
        lo = p50 + (p95 - p50) * 0.20
        hi = p50 + (p95 - p50) * 0.85
        return lo + (hi - lo) * ((b - 79) / 14.0)
    if b <= 95:
        return p95
    if b <= 98:
        return p95 + (max_ms - p95) * ((b - 95) / 4.0)
    return max_ms


def terrain_delay_ms(kind: int, i: int, j: int, k: int, base_rtt_ms: float) -> float:
    """Deterministic per-patch RTT centered at base_rtt_ms (e.g. P50=25, P95=45, Max=90)."""
    if base_rtt_ms <= 0:
        return 0.0
    b = deterministic_bucket(kind, i, j, k)
    if b <= 49:
        return base_rtt_ms * (0.76 + 0.24 * (b / 49.0))
    if b <= 93:
        return base_rtt_ms * (1.0 + 0.72 * ((b - 49) / 44.0))
    if b == 94:
        return base_rtt_ms * 1.8
    if b <= 98:
        return base_rtt_ms * (1.8 + 1.4 * ((b - 94) / 5.0))
    return base_rtt_ms * 3.6


def sleep_or_client_closed(conn: socket.socket, seconds: float) -> bool:
    """Sleep for `seconds` while waking early if the client aborts the socket.

    Returns True if client closed/aborted before delay elapsed, else False.
    """
    if seconds <= 0:
        return False
    deadline = time.monotonic() + seconds
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return False
        try:
            readable, _, _ = select.select([conn], [], [], min(0.025, remaining))
        except (OSError, ValueError):
            return True
        if readable:
            try:
                peek = conn.recv(1, socket.MSG_PEEK | socket.MSG_DONTWAIT)
                if not peek:
                    return True
                # Keep-alive pipelined bytes or unread data -> not closed; avoid busy spin.
                time.sleep(min(0.02, remaining))
            except (ConnectionResetError, BrokenPipeError, OSError):
                return True
            except BlockingIOError:
                pass


@functools.lru_cache(maxsize=512)
def labeled_tile_jpeg(source: str, z: int, x_mod: int, y_mod: int) -> bytes:
    """Generate a deterministic 256x256 JPEG tile whose color encodes source & level."""
    # Distinct pleasing palette per zoom level so screenshots expose level jumps/L3 blur.
    palette_tdt = [
        (28, 72, 138), (42, 118, 92), (176, 128, 52), (188, 62, 62),
        (58, 132, 178), (112, 152, 64), (168, 108, 168), (204, 156, 48),
        (54, 150, 126), (138, 116, 78), (74, 108, 184), (162, 146, 62),
        (68, 144, 88), (182, 102, 72), (82, 136, 168), (124, 168, 74),
        (156, 126, 174), (96, 164, 142),
    ]
    base = palette_tdt[z % len(palette_tdt)] if source == 'tianditu/img-c' else (36, 98, 166)
    shade = ((x_mod * 7 + y_mod * 11) % 21) - 10
    bg = tuple(max(12, min(244, c + shade)) for c in base)
    im = Image.new('RGB', (256, 256), bg)
    draw = ImageDraw.Draw(im)
    grid = tuple(max(0, min(255, c + 24)) for c in bg)
    for pos in (0, 64, 128, 192):
        draw.line((pos, 0, pos, 255), fill=grid, width=1)
        draw.line((0, pos, 255, pos), fill=grid, width=1)
    accent = (235, 225, 195) if source == 'tianditu/img-c' else (180, 220, 245)
    draw.rectangle((4, 4, 251, 251), outline=accent, width=2)
    # Encode level stripe bars so even low-res screenshots reveal the zoom level.
    bar_count = min(17, max(1, z))
    for i in range(bar_count):
        x0 = 14 + i * 13
        draw.rectangle((x0, 14, x0 + 8, 34), fill=accent)
    buf = io.BytesIO()
    im.save(buf, format='JPEG', quality=85)
    return buf.getvalue()


def load_merged_terrain_records(*, extended=False):
    """Use the same validated terrain bytes as the interaction suite."""
    manifest, known = base_records()
    _, merged, _ = interaction_records(manifest, known, extended=extended)
    return manifest, merged


def resolve_default_site() -> Path:
    workstation_site = OUTPUT / 'workstation_web/site'
    if (workstation_site / 'assets/release.json').is_file():
        return workstation_site
    return ROOT / 'workspace_old/site'


def resolve_default_browser() -> str:
    env_bin = os.environ.get('WEB_UX_BROWSER_BIN') or os.environ.get('WEB_SDK_BROWSER_BIN')
    if env_bin:
        return env_bin
    if DEFAULT_HARDWARE_BROWSER.is_file() and os.access(DEFAULT_HARDWARE_BROWSER, os.X_OK):
        return str(DEFAULT_HARDWARE_BROWSER)
    for name in ('chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable'):
        found = shutil.which(name)
        if found:
            return found
    return ''


def print_scorecard(report):
    print('\n=== TERRA SDK UX & STREAMING EVALUATION SCORECARD ===')
    print(f"Mode: {report['mode']} | Network: {report['networkProfile']} | Release: {report.get('release', {}).get('id', 'live')}")
    total_gates = 0
    passed_gates = 0
    for key, case in report['cases'].items():
        status = 'PASS' if case.get('gatesPassed') else ('HARNESS_ERR' if not case.get('harnessPassed') else 'RED_LIGHT')
        gates = case.get('gates', [])
        g_pass = sum(1 for g in gates if g.get('passed'))
        total_gates += len(gates)
        passed_gates += g_pass
        print(f"\n[{status}] {key} ({g_pass}/{len(gates)} gates passed)")
        if case.get('error'):
            print(f"  ERROR: {case['error'].splitlines()[0]}")
        for g in gates:
            mark = 'PASS' if g.get('passed') else 'FAIL'
            print(f"  {mark:4s}  {g['id']:38s}  observed={g['observed']}  gate={g['threshold']}")
    print(f"\nTOTAL GATES: {passed_gates}/{total_gates} passed | harnessPassed={report['harnessPassed']} | gatesPassed={report['gatesPassed']}\n")


def run_case(out_dir, case_key, scenario, landing_url, target_url, browser, headed,
             network_profile, screenshots, is_container_browser, timeout_s=240):
    case_dir = out_dir / case_key
    case_dir.mkdir(parents=True, exist_ok=True)
    bootstrap = out_dir / 'bootstrap.js'
    if not bootstrap.exists():
        bootstrap.write_text('void 0\n')
    profile = new_browser_profile(case_dir)
    rc = -1
    try:
        with (case_dir / 'runner.log').open('w') as stream:
            cmd = [
                'node', 'scripts/run_chromium_evidence.js',
                '--browser', browser,
                '--profile', str(profile),
                '--url', landing_url,
                '--local-fixture', '1',
                '--width', '1920',
                '--height', '1080',
                '--driver-file', str(bootstrap),
                '--input-driver', str(ROOT / 'tests/web_sdk/ux_streaming_driver.js'),
                '--dom-output', str(case_dir / 'result.html'),
                '--log-output', str(case_dir / 'browser.log'),
                '--timeout', str(timeout_s),
            ]
            if headed:
                cmd.extend(['--headed', '1'])
            env = {
                **os.environ,
                'TERRA_UX_CASE_DIR': str(case_dir),
                'TERRA_UX_SCENARIO': scenario,
                'TERRA_UX_TARGET_URL': target_url,
                'TERRA_UX_NETWORK_PROFILE': network_profile,
                'TERRA_UX_TERRAIN_CATALOGS': json.dumps(list(map(str, (*TERRAIN_CATALOGS, SUPPLEMENT_CATALOG)))),
                'TERRA_UX_SCREENSHOTS': '1' if screenshots else '0',
            }
            proc = subprocess.Popen(cmd, cwd=ROOT, stdout=stream, stderr=stream, env=env)
            try:
                rc = proc.wait(timeout=timeout_s + 30)
            finally:
                if proc.poll() is None:
                    proc.terminate()
                    try:
                        proc.wait(timeout=12)
                    except subprocess.TimeoutExpired:
                        proc.kill()
                        proc.wait()
    finally:
        close_workstation_browser(profile, is_container_browser)

    case_json = case_dir / 'case.json'
    record = json.loads(case_json.read_text()) if case_json.exists() else {
        'scenario': scenario,
        'harnessPassed': False,
        'gatesPassed': False,
        'gates': [],
        'error': f'case.json missing (runner exit {rc})',
    }
    record['runnerExit'] = rc
    record['profilePath'] = str(profile)
    record['profileRemoved'] = not profile.exists()
    if rc != 0 or not record['profileRemoved']:
        record['harnessPassed'] = False
        record['gatesPassed'] = False
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path, default=resolve_default_site(),
                        help='Staged Web product site directory for offline mode')
    parser.add_argument('--native-bin', type=Path, default=ROOT / 'workspace_old/build/cmake',
                        help='Directory containing terra_web_fixture_repository & terra_terrain_service')
    parser.add_argument('--browser', default=resolve_default_browser(),
                        help='Chromium executable or hardware wrapper script')
    parser.add_argument('--headless', action='store_true',
                        help='Run headless instead of headed hardware GPU mode')
    parser.add_argument('--scenario', action='append', choices=[*ALL_SCENARIOS, 'all'],
                        help='Scenario(s) to run (repeatable; default: all)')
    parser.add_argument('--execution', choices=('worker', 'direct', 'both'), default='worker',
                        help='Execution mode to benchmark (default: worker)')
    parser.add_argument('--network-profile', choices=('realistic', 'fast', 'custom'), default='realistic',
                        help='Offline latency profile (default: realistic)')
    parser.add_argument('--terrain-fixture', choices=('frozen', 'extended'),
                        help='Offline terrain records (default extended, frozen for the original capture)')
    parser.add_argument('--terrain-rtt-ms', type=float, default=25.0,
                        help='Base terrain RTT ms for --network-profile custom')
    parser.add_argument('--imagery-p50-ms', type=float, default=50.0,
                        help='Imagery P50 latency ms for --network-profile custom')
    parser.add_argument('--imagery-p95-ms', type=float, default=1100.0,
                        help='Imagery P95 latency ms for --network-profile custom')
    parser.add_argument('--imagery-max-ms', type=float, default=2300.0,
                        help='Imagery max tail latency ms for --network-profile custom')
    parser.add_argument('--live-18766', action='store_true',
                        help='Explicit opt-in: bounded live validation against http://127.0.0.1:18766')
    parser.add_argument('--local-gateway', action='store_true',
                        help='Run the workstation proxy against the same frozen offline upstream')
    parser.add_argument('--imagery-origins', type=int, choices=range(1, 9),
                        help='Offline diagnostic only: distribute TMS GETs over this many loopback ports')
    parser.add_argument('--no-screenshots', action='store_true',
                        help='Disable diagnostic PNG screenshot capture')
    parser.add_argument('--no-prefix-closed', action='store_true',
                        help='Disable v1.1 --prefix-closed availability index on local terra_terrain_service')
    parser.add_argument('--allow-gate-failures', action='store_true',
                        help='Exit 0 if harness and cleanup succeed even when SDK hard gates fail')
    parser.add_argument('--output-dir', type=Path, default=None,
                        help='Optional output directory inside viewer_verify_output/')
    args = parser.parse_args()
    if args.local_gateway and args.live_18766:
        parser.error('--local-gateway is for offline replays only')
    if args.terrain_fixture and args.live_18766:
        parser.error('--terrain-fixture is for offline replays only')
    if args.imagery_origins and (args.live_18766 or args.local_gateway):
        parser.error('--imagery-origins cannot use a gateway or live service')

    if not args.browser:
        parser.error('Set --browser or WEB_SDK_BROWSER_BIN to Chromium executable')

    # Mandatory workstation persistent test storage mount & readability verification.
    subprocess.run(['mountpoint', '-q', str(OUTPUT)], check=True)
    next(OUTPUT.iterdir())

    def handle_sigterm(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, handle_sigterm)

    scenarios = ALL_SCENARIOS if (not args.scenario or 'all' in args.scenario) else tuple(dict.fromkeys(args.scenario))
    executions = ('worker', 'direct') if args.execution == 'both' else (args.execution,)
    is_container = uses_workstation_container(args.browser)
    headed = not args.headless

    if args.output_dir:
        out_dir = args.output_dir.resolve()
        if not out_dir.is_relative_to(OUTPUT):
            parser.error(f'--output-dir must reside inside {OUTPUT}')
        out_dir.mkdir(parents=True, exist_ok=True)
    else:
        prefix = 'ux-benchmark-live-' if args.live_18766 else f'ux-benchmark-{args.network_profile}-'
        out_dir = Path(tempfile.mkdtemp(prefix=prefix, dir=OUTPUT))

    print(f'Output directory: {out_dir}', flush=True)

    # =========================================================================
    # MODE A: Explicit opt-in bounded live validation against 127.0.0.1:18766
    # =========================================================================
    if args.live_18766:
        pre_state = upstream_state()
        assert pre_state['serviceActive'], f'18766 service is not active: {pre_state}'
        with contextlib.closing(http.client.HTTPConnection('127.0.0.1', 18766, timeout=10)) as conn:
            conn.request('GET', '/assets/release.json', headers={'Connection': 'close'})
            with conn.getresponse() as resp:
                assert resp.status == 200, f'/assets/release.json HTTP {resp.status}'
                release_doc = json.loads(resp.read())

        report = {
            'schema': 'terra.ux-streaming-benchmark.v1',
            'mode': 'live-18766',
            'networkProfile': 'live-18766',
            'port': 18766,
            'browser': args.browser,
            'headed': headed,
            'release': release_doc.get('runtime', {}),
            'preUpstreamState': pre_state,
            'cases': {},
            'harnessPassed': False,
            'gatesPassed': False,
        }
        try:
            for execution in executions:
                suffix = '&execution=direct' if execution == 'direct' else ''
                for scenario in scenarios:
                    case_key = f'{scenario}-{execution}'
                    print(f'Running [live-18766] {case_key} ...', flush=True)
                    landing = 'http://127.0.0.1:18766/downloads/'
                    target = f'http://127.0.0.1:18766/demo/globe/?imagery=tianditu-img-c&profile=desktop{suffix}'
                    rec = run_case(
                        out_dir, case_key, scenario, landing, target,
                        args.browser, headed, 'live-18766',
                        not args.no_screenshots, is_container
                    )
                    report['cases'][case_key] = rec
                    print(f"  -> harnessPassed={rec.get('harnessPassed')} gatesPassed={rec.get('gatesPassed')}", flush=True)
            report['harnessPassed'] = all(c.get('harnessPassed') for c in report['cases'].values())
            report['gatesPassed'] = report['harnessPassed'] and all(c.get('gatesPassed') for c in report['cases'].values())
        finally:
            post_state = upstream_state()
            report['postUpstreamState'] = post_state
            cleanup_ok = bool(post_state['serviceActive'] and not post_state['upstreamSockets'])
            report['onlineCleanupPassed'] = cleanup_ok
            if not cleanup_ok:
                report['harnessPassed'] = False
                report['gatesPassed'] = False
            (out_dir / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
            print_scorecard(report)
            if not cleanup_ok:
                raise RuntimeError(f'Online resource cleanup gate FAILED: {post_state}')

        if not report['harnessPassed']:
            sys.exit(2)
        if not report['gatesPassed'] and not args.allow_gate_failures:
            sys.exit(1)
        return

    # =========================================================================
    # MODE B: Offline reproducible mode (frozen CBDAM + configurable latency)
    # =========================================================================
    site = args.site.resolve()
    release_doc = json.loads((site / 'assets/release.json').read_text())
    native_bin = args.native_bin.resolve()
    assert (native_bin / 'terra_web_fixture_repository').is_file(), 'Missing terra_web_fixture_repository'
    assert (native_bin / 'terra_terrain_service').is_file(), 'Missing terra_terrain_service'

    if args.network_profile == 'fast':
        net_cfg = {'terrainRttMs': 0.0, 'imageryP50Ms': 0.0, 'imageryP95Ms': 0.0, 'imageryMaxMs': 0.0}
    elif args.network_profile == 'realistic':
        net_cfg = {'terrainRttMs': 25.0, 'imageryP50Ms': 50.0, 'imageryP95Ms': 1100.0, 'imageryMaxMs': 2300.0}
    else:
        net_cfg = {
            'terrainRttMs': args.terrain_rtt_ms,
            'imageryP50Ms': args.imagery_p50_ms,
            'imageryP95Ms': args.imagery_p95_ms,
            'imageryMaxMs': args.imagery_max_ms,
        }

    extended = args.terrain_fixture != 'frozen'
    manifest, known_records = load_merged_terrain_records(extended=extended)
    descriptor = fixture_descriptor(extended)
    payload = io.BytesIO()
    count_200 = 0
    for key, (status, body) in sorted(known_records.items()):
        if status == 200:
            count_200 += 1
            payload.write((' '.join(map(str, (*key, len(body)))) + '\n').encode())
            payload.write(body)
    fixture_id = sha256_hex(payload.getvalue())
    if fixture_id != descriptor['terrain200Id'] or len(known_records) != descriptor['records']:
        raise ValueError('Terrain replay does not match the pinned capture')

    globe_base = out_dir / 'globe-terrain'
    shutil.copyfile(ROOT / 'testdata/miniprogram/golden/globe_terrain.xml', globe_base.with_suffix('.xml'))
    subprocess.run([str(native_bin / 'terra_web_fixture_repository'), str(globe_base)],
                   input=payload.getvalue(), check=True)
    payload.close()

    stats_lock = threading.Lock()
    active_proxy_stats = {}
    image_ports, overrides = [], {}

    def reset_proxy_stats():
        with stats_lock:
            active_proxy_stats.clear()
            active_proxy_stats.update({
                'terrain200': 0,
                'terrain404': 0,
                'terrainOther': 0,
                'terrainAborted': 0,
                'terrainLatenciesMs': [],
                'imagery200': 0,
                'imagery404': 0,
                'imageryAborted': 0,
                'imageryLatenciesMs': [],
                'fixtureKnownMatches': 0,
                'supplementMatches': [],
                'fixtureOutsideCapture404': 0,
                'fixtureOutsideCapturePatches': [],
            })
            if image_ports:
                active_proxy_stats.update(imageryGET=dict.fromkeys(image_ports, 0), rejectedGET=0)

    def snapshot_proxy_stats():
        with stats_lock:
            t_total = active_proxy_stats['terrain200'] + active_proxy_stats['terrain404']
            return {
                'terrain200': active_proxy_stats['terrain200'],
                'terrain404': active_proxy_stats['terrain404'],
                'terrainOther': active_proxy_stats['terrainOther'],
                'terrain404Ratio': round(active_proxy_stats['terrain404'] / t_total, 4) if t_total else 0.0,
                'terrainAborted': active_proxy_stats['terrainAborted'],
                'terrainLatencyMs': latency_summary(active_proxy_stats['terrainLatenciesMs']),
                'imagery200': active_proxy_stats['imagery200'],
                'imagery404': active_proxy_stats['imagery404'],
                'imageryAborted': active_proxy_stats['imageryAborted'],
                'imageryLatencyMs': latency_summary(active_proxy_stats['imageryLatenciesMs']),
                'fixtureKnownMatches': active_proxy_stats['fixtureKnownMatches'],
                'supplementMatches': active_proxy_stats['supplementMatches'].copy(),
                'fixtureOutsideCapture404': active_proxy_stats['fixtureOutsideCapture404'],
                'fixtureOutsideCapturePatches': active_proxy_stats['fixtureOutsideCapturePatches'].copy(),
                **({'imageryGET': active_proxy_stats['imageryGET'].copy(),
                    'rejectedGET': active_proxy_stats['rejectedGET']} if image_ports else {}),
            }

    reset_proxy_stats()
    terrain_port = 0

    def query_terrain_backend(route: str):
        with contextlib.closing(http.client.HTTPConnection('127.0.0.1', terrain_port, timeout=10)) as conn:
            conn.request('GET', route, headers={'Connection': 'close'})
            with conn.getresponse() as resp:
                return (resp.status, resp.getheader('Content-Type'), resp.read(),
                        resp.getheader('X-Terra-Checksum'), resp.getheader('X-Terra-No-Descendants'))

    class ProxyHandler(http.server.BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'
        timeout = 10 if args.imagery_origins else None

        def log_message(self, *args):
            pass

        def send_payload(self, code, mime, body, checksum=None, no_descendants=None, cache_control='no-store'):
            self.send_response(code)
            self.send_header('Content-Type', mime or 'application/octet-stream')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', cache_control)
            self.send_header('Connection', 'close')
            if image_ports and self.server is not server and self.headers.get('Origin') == page_origin:
                self.send_header('Access-Control-Allow-Origin', page_origin)
                self.send_header('Timing-Allow-Origin', page_origin)
            if checksum:
                self.send_header('X-Terra-Checksum', checksum)
            if no_descendants:
                self.send_header('X-Terra-No-Descendants', no_descendants)
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass

        def do_GET(self):
            route = urlsplit(self.path).path
            m_img = re.fullmatch(r'/terra/v1/imagery/(blue-marble|tianditu/img-c)/(\d+)/(\d+)/(\d+)\.(?:jpg|png)', route)
            if image_ports and (self.server is not server or m_img):
                port = str(self.server.server_port)
                valid = (m_img and self.headers.get('Origin') == page_origin and
                         port == image_ports[(int(m_img[3]) + int(m_img[4])) % len(image_ports)])
                with stats_lock:
                    if valid:
                        active_proxy_stats['imageryGET'][port] += 1
                    else:
                        active_proxy_stats['rejectedGET'] += 1
                if not valid:
                    return self.send_payload(403, 'text/plain', b'Unexpected imagery route or origin')
            if route == '/favicon.ico':
                self.send_payload(204, 'text/plain', b'')
                return
            if route == '/terra/v1/datasets/globe/manifest':
                body = json.dumps(manifest).encode()
                self.send_payload(200, 'application/json', body, cache_control='public, max-age=3600')
                return

            m_terrain = re.fullmatch(r'/terra/v1/datasets/globe/(roots?|detail|patches)/(-?\d+)/(-?\d+)/(-?\d+)', route)
            if m_terrain:
                t0 = time.monotonic()
                kind = 1 if m_terrain[1] in ('root', 'roots') else 2
                i, j, k = map(int, m_terrain.groups()[1:])
                key = (kind, i, j, k)
                delay_ms = terrain_delay_ms(kind, i, j, k, net_cfg['terrainRttMs'])
                if delay_ms > 0 and sleep_or_client_closed(self.connection, delay_ms / 1000.0):
                    with stats_lock:
                        active_proxy_stats['terrainAborted'] += 1
                    return
                code, mime, body, checksum, no_descendants = query_terrain_backend(route)
                elapsed_ms = (time.monotonic() - t0) * 1000.0
                known = known_records.get(key)
                matched = known is not None and known[0] == code and (
                    (code == 200 and body == known[1]) or
                    (code == 404 and kind == 2 and json.loads(body).get('error', {}).get('code') == 'patch_not_found'))
                with stats_lock:
                    if code == 200:
                        active_proxy_stats['terrain200'] += 1
                    elif code == 404:
                        active_proxy_stats['terrain404'] += 1
                    else:
                        active_proxy_stats['terrainOther'] += 1
                    active_proxy_stats['terrainLatenciesMs'].append(elapsed_ms)
                    if matched:
                        active_proxy_stats['fixtureKnownMatches'] += 1
                        if extended and key in SUPPLEMENT_KEYS:
                            active_proxy_stats['supplementMatches'].append(dict(key=list(key), status=code))
                    elif known is None and code == 404:
                        active_proxy_stats['fixtureOutsideCapture404'] += 1
                    if known is None and m_terrain[1] == 'patches':
                        active_proxy_stats['fixtureOutsideCapturePatches'].append({'key': list(key), 'status': code})
                self.send_payload(code, mime, body, checksum=checksum, no_descendants=no_descendants, cache_control='public, max-age=3600')
                return

            if m_img:
                t0 = time.monotonic()
                src = m_img[1]
                z, x, y = map(int, m_img.groups()[1:])
                max_z = 7 if src == 'blue-marble' else 17
                delay_ms = imagery_delay_ms(z, x, y, net_cfg['imageryP50Ms'], net_cfg['imageryP95Ms'], net_cfg['imageryMaxMs'])
                if delay_ms > 0 and sleep_or_client_closed(self.connection, delay_ms / 1000.0):
                    with stats_lock:
                        active_proxy_stats['imageryAborted'] += 1
                    return
                if z > max_z:
                    with stats_lock:
                        active_proxy_stats['imagery404'] += 1
                    self.send_payload(404, 'application/json', b'{"error":{"code":"tile_not_found"}}')
                    return
                body = labeled_tile_jpeg(src, z, x & 3, y & 3)
                elapsed_ms = (time.monotonic() - t0) * 1000.0
                with stats_lock:
                    active_proxy_stats['imagery200'] += 1
                    active_proxy_stats['imageryLatenciesMs'].append(elapsed_ms)
                self.send_payload(200, 'image/jpeg', body, cache_control='public, max-age=3600')
                return

            file_path = (site / route.lstrip('/')).resolve()
            if not file_path.is_relative_to(site):
                self.send_payload(403, 'text/plain', b'Forbidden')
                return
            if file_path.is_dir():
                file_path = file_path / 'index.html'
            if file_path.is_file():
                mime = mimetypes.guess_type(str(file_path))[0] or 'application/octet-stream'
                self.send_payload(200, mime, overrides.get(file_path) or file_path.read_bytes(), cache_control='no-store')
                return
            self.send_payload(404, 'text/plain', b'Not found')

    class FixtureServer(http.server.ThreadingHTTPServer):
        daemon_threads = not args.imagery_origins
        allow_reuse_address = True
        request_queue_size = 128

    report = {
        'schema': 'terra.ux-streaming-benchmark.v1',
        'mode': 'offline',
        'networkProfile': args.network_profile,
        'networkConfig': net_cfg,
        'localGateway': args.local_gateway,
        'fixtureId': fixture_id,
        'terrainFixture': descriptor,
        'fixtureTerrain200Records': count_200,
        'prefixClosed': not args.no_prefix_closed,
        'site': str(site),
        'browser': args.browser,
        'headed': headed,
        'release': release_doc.get('runtime', {}),
        'cases': {},
        'harnessPassed': False,
        'gatesPassed': False,
    }

    def stop_proc(proc):
        if proc.poll() is not None:
            return
        proc.terminate()
        try:
            proc.wait(timeout=6)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait()

    with contextlib.ExitStack() as stack:
        stack.callback(lambda: (out_dir / 'report.json').write_text(json.dumps(report, indent=2) + '\n'))

        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            terrain_port = sock.getsockname()[1]

        terrain_log = out_dir / 'globe-terrain-service.log'
        log_fp = stack.enter_context(terrain_log.open('w'))
        terrain_cmd = [
            str(native_bin / 'terra_terrain_service'),
            '--dataset-id', 'globe',
            '--terrain', str(globe_base),
            '--bind', '127.0.0.1',
            '--port', str(terrain_port),
            '--min-level', '0',
            '--max-level', '30',
        ]
        if not args.no_prefix_closed:
            terrain_cmd.append('--prefix-closed')
        terrain_proc = subprocess.Popen(
            terrain_cmd,
            stdout=log_fp,
            stderr=log_fp,
        )
        def stop_terrain():
            stop_proc(terrain_proc)
            report['nativeExit'] = terrain_proc.returncode
            if terrain_proc.returncode != 0:
                report['harnessPassed'] = report['gatesPassed'] = False
        stack.callback(stop_terrain)
        for _ in range(100):
            if terrain_proc.poll() is not None:
                raise RuntimeError('terra_terrain_service exited prematurely')
            if 'ready address' in terrain_log.read_text():
                break
            time.sleep(0.05)
        else:
            raise RuntimeError('terra_terrain_service startup timeout')

        if not args.no_prefix_closed:
            m_code, _, m_body, _, _ = query_terrain_backend('/terra/v1/datasets/globe/manifest')
            if m_code == 200:
                backend_manifest = json.loads(m_body.decode('utf-8'))
                if 'availability' in backend_manifest:
                    manifest['availability'] = backend_manifest['availability']

        servers = [stack.enter_context(FixtureServer(('127.0.0.1', 0), ProxyHandler))
                   for _ in range(1 + (args.imagery_origins or 0))]
        server = servers[0]
        if args.imagery_origins:
            page_origin = f'http://127.0.0.1:{server.server_port}'
            image_ports.extend(str(s.server_port) for s in servers[1:])
            reset_proxy_stats()
            origins = ['http://127.0.0.1:' + p for p in image_ports]
            report.update(mode='offline-multi-origin-diagnostic', releaseAcceptance=False,
                          imageryOrigins=origins, maximumTextureRequests=48, maximumTileBytes=128 * 1024)
            # Change only in-memory demo responses. The mixed scenario also
            # resolves profiles through the host when switching sources.
            host = """const base = window.TerraWebSdk, ports = %s
  const sdk = window.TerraWebSdk = {...base, imagery: {...base.imagery,
    resolveImageryProfile(id) {
      const p = base.imagery.resolveImageryProfile(id, '', id, location.origin)
      const layer = id === 'tianditu-img-c' ? 'tianditu/img-c' : 'blue-marble'
      const url = 'http://127.0.0.1:{s}/terra/v1/imagery/' + layer + '/{z}/{x}/{y}.jpg'
      return base.viewer.createTmsImagerySource({id, url, subdomains: ports, attribution: p.attribution,
        texture: {...p.texture, matrix_level_offset: 0, url_template: url.replace('{s}', ports[0])}})
    }
  }}""" % json.dumps(image_ports)
            for name, before, after in [
                ('globe/index.html', "connect-src 'self';", "connect-src 'self' " + ' '.join(origins) + ';'),
                ('app.js', 'const sdk = window.TerraWebSdk', host),
                ('app.js', 'TerraViewer.create(options)',
                 'TerraViewer.create({...options, maximumTextureRequests: 48, maximumTileBytes: 131072})')]:
                path = site / 'demo' / name
                data = overrides.get(path) or path.read_bytes()
                if data.count(before.encode()) != 1:
                    raise RuntimeError('Unexpected offline demo template: ' + name)
                overrides[path] = data.replace(before.encode(), after.encode())

        gateway = None
        threads = []
        try:
            for listener in servers:
                thread = threading.Thread(target=listener.serve_forever, args=(.05 if image_ports else .5,), daemon=True)
                thread.start()
                threads.append(thread)
            port = server.server_port
            if args.local_gateway:
                gw_log = out_dir / 'gateway.log'
                gw_fp = stack.enter_context(gw_log.open('w'))
                gateway = subprocess.Popen(
                    ['node', 'scripts/serve_workstation_web.js'], cwd=ROOT,
                    env={**os.environ, 'SITE_ROOT': str(site), 'TERRA_LOCAL_FIXTURE_PORT': str(port)},
                    stdout=gw_fp, stderr=subprocess.STDOUT)
                for _ in range(100):
                    match = re.search(r'ready host=127\.0\.0\.1 port=(\d+) upstream=\S+ imageryConcurrency=(\d+)', gw_log.read_text())
                    if match:
                        port = int(match[1])
                        report['gatewayConcurrency'] = int(match[2])
                        break
                    if gateway.poll() is not None:
                        raise RuntimeError('Offline gateway exited at startup')
                    time.sleep(0.05)
                else:
                    raise RuntimeError('Offline gateway startup timeout')
            for execution in executions:
                suffix = '&execution=direct' if execution == 'direct' else ''
                for scenario in scenarios:
                    case_key = f'{scenario}-{execution}'
                    reset_proxy_stats()
                    print(f'Running [offline:{args.network_profile}] {case_key} ...', flush=True)
                    landing = f'http://127.0.0.1:{port}/downloads/'
                    target = f'http://127.0.0.1:{port}/demo/globe/?imagery=tianditu-img-c&profile=desktop{suffix}'
                    rec = run_case(
                        out_dir, case_key, scenario, landing, target,
                        args.browser, headed, args.network_profile,
                        not args.no_screenshots, is_container
                    )
                    rec['proxyStats'] = snapshot_proxy_stats()
                    if image_ports and (rec['proxyStats']['rejectedGET'] or not all(rec['proxyStats']['imageryGET'].values())):
                        rec['harnessPassed'] = rec['gatesPassed'] = False
                        rec['error'] = rec.get('error') or 'Missing or rejected diagnostic imagery origin'
                    report['cases'][case_key] = rec
                    print(
                        f"  -> harnessPassed={rec.get('harnessPassed')} gatesPassed={rec.get('gatesPassed')} "
                        f"proxyTerrain={rec['proxyStats']['terrain200']}/{rec['proxyStats']['terrain404']}(200/404) "
                        f"imgP50/P95/Max={rec['proxyStats']['imageryLatencyMs']['p50']}/"
                        f"{rec['proxyStats']['imageryLatencyMs']['p95']}/{rec['proxyStats']['imageryLatencyMs']['max']}ms",
                        flush=True,
                    )
            report['harnessPassed'] = all(c.get('harnessPassed') for c in report['cases'].values())
            report['gatesPassed'] = report['harnessPassed'] and all(c.get('gatesPassed') for c in report['cases'].values())
        finally:
            if gateway is not None:
                stop_proc(gateway)
                report['gatewayExit'] = gateway.returncode
                if gateway.returncode != 0:
                    report['harnessPassed'] = report['gatesPassed'] = False
            for listener, thread in zip(servers, threads):
                listener.shutdown()
                thread.join(timeout=10)
                listener.server_close()
            report['fixtureServerClosed'] = len(threads) == len(servers) and not any(t.is_alive() for t in threads)
            if not report['fixtureServerClosed']:
                report['harnessPassed'] = report['gatesPassed'] = False
            try:
                report['workstationServiceState'] = upstream_state()
            except Exception as err:
                report['workstationServiceStateError'] = str(err)

    print_scorecard(report)
    if not report['harnessPassed']:
        sys.exit(2)
    if not report['gatesPassed'] and not args.allow_gate_failures:
        sys.exit(1)


if __name__ == '__main__':
    main()
