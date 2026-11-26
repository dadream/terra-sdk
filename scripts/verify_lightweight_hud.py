#!/usr/bin/env python3
"""Bounded product HUD or trusted-wheel collection against offline fixtures."""
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, unquote
import argparse
import hashlib
import html
import json
import mimetypes
import re
import shutil
import signal
import subprocess
import sys
import threading


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('browser', 'output', 'tile'):
        parser.add_argument('--' + name, required=True, type=Path)
    parser.add_argument('--scenario', choices=('hud', 'wheel'), default='hud')
    parser.add_argument('--terrain-pack', type=Path)
    parser.add_argument('--sdk-snapshot', type=Path)
    parser.add_argument('--expect-wheel-contract', action='store_true')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    mount = root / 'viewer_verify_output'
    subprocess.run(['mountpoint', '-q', str(mount)], check=True)
    output = args.output.resolve()
    assert output.is_relative_to(mount) and not output.exists()
    output.mkdir(parents=True)
    site = output / 'site'
    subprocess.run(['node', str(root / 'scripts/build_product_site.js'), str(root), str(site)], check=True)
    payload = (root / 'testdata/miniprogram/navigation_terrain/terrain-records.bin').read_bytes()
    catalogue = json.loads((root / 'testdata/miniprogram/navigation_terrain/terrain-records.json').read_text())
    assert hashlib.sha256(payload).hexdigest() == catalogue['sha256']
    records = {tuple(row['key']): (row['status'], payload[row['offset']:row['offset']+row['bytes']]) for row in catalogue['records']}
    pack_path = args.terrain_pack or root / 'testdata/benchmarks/beijing-navigation/records.json'
    pack = json.loads(pack_path.read_text())
    for row in pack['records']:
        data = (pack_path.parent / row['file']).read_bytes() if row['status'] == 200 else b'{"error":{"code":"patch_not_found"}}'
        if row['status'] == 200:
            assert len(data) == row['bytes'] and hashlib.sha256(data).hexdigest() == row['sha256']
        records[tuple(row['key'])] = (row['status'], data)
    def checksum(data):
        value = 14695981039346656037
        for byte in data:
            value = ((value ^ byte) * 1099511628211) & 0xffffffffffffffff
        return f'fnv1a64:{value:016x}'
    checksums = {key: checksum(value[1]) for key, value in records.items()}
    manifest = json.dumps(pack['manifest']).encode()
    tile = args.tile.read_bytes()
    assert tile[:8] == b'\x89PNG\r\n\x1a\n' and int.from_bytes(tile[16:20], 'big') == 256
    missing = set()
    unexpected_paths = set()
    images = {}
    encoder_source = None
    if args.scenario == 'wheel':
        sys.path.insert(0, str(root / 'tests/benchmarks/lightweight'))
        from encoded_tiles import encode
        encoder_source = (root / 'tests/benchmarks/lightweight/encoded_tiles.py').read_bytes()
        (output / 'tile_encoder.py').write_bytes(encoder_source)
    if args.sdk_snapshot:
        frozen = json.loads(args.sdk_snapshot.read_text())
        for name, destination in [('sdk.js', 'assets/terra_browser_bundle.js'),
                                  ('terra_worker.js', 'assets/terra_worker.js'),
                                  ('terra_sdk.wasm', 'assets/terra_sdk.wasm'),
                                  ('demo_app.js', 'demo/app.js'), ('viewer_status.js', 'demo/viewer_status.js')]:
            data = (args.sdk_snapshot.parent / 'site' / name).read_bytes()
            assert hashlib.sha256(data).hexdigest() == frozen['assets'][name]['sha256']
            (site / destination).write_bytes(data)
    driver = output / 'driver.js'
    shutil.copyfile(root / ('tests/web_sdk/lightweight_' + args.scenario + '_driver.js'), driver)
    input_driver = output / 'input_driver.js'
    if args.scenario == 'wheel':
        shutil.copyfile(root / 'tests/web_sdk/lightweight_wheel_cdp.js', input_driver)

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            name = unquote(urlsplit(self.path).path)
            match = re.fullmatch(r'/terra/v1/datasets/globe/(root|detail|roots|patches)/(-?\d+)/(-?\d+)/(-?\d+)', name)
            code, data, content_type = 200, b'', 'application/octet-stream'
            if name == '/terra/v1/datasets/globe/manifest':
                data, content_type = manifest, 'application/json'
            elif match:
                key = (1 if match[1] in ('root', 'roots') else 2, *map(int, match.groups()[1:]))
                if key not in records:
                    missing.add(key)
                    code, data = 500, b'Uncaptured terrain key'
                else:
                    code, data = records[key]
            elif name.startswith('/terra/v1/imagery/'):
                address = re.fullmatch(r'/terra/v1/imagery/(?:blue-marble|tianditu/img-c)/(\d+)/(\d+)/(\d+)\.jpg', name)
                if args.scenario == 'wheel' and address:
                    key = tuple(map(int, address.groups()))
                    if key not in images:
                        images[key] = encode(*key)
                    data = images[key]
                else:
                    data = tile
                content_type = 'image/png'
            elif name == '/favicon.ico':
                code = 204
            elif name.startswith('/terra/'):
                unexpected_paths.add(name)
                code, data = 500, b'Unrecognized fixture endpoint'
            else:
                file = (site / name.lstrip('/')).resolve()
                if file.is_dir():
                    file = file / 'index.html'
                if file.is_relative_to(site) and file.is_file():
                    data, content_type = file.read_bytes(), mimetypes.guess_type(str(file))[0] or 'application/octet-stream'
                else:
                    code = 404
            self.send_response(code)
            self.send_header('Content-Type', content_type)
            self.send_header('Content-Length', str(len(data)))
            if match and key in checksums:
                self.send_header('X-Terra-Checksum', checksums[key])
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            try:
                self.wfile.write(data)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=server.serve_forever)
    thread.start()
    profile = output / 'profile'
    profile.mkdir()
    receipt = {'schema': 'terra.lightweight-hud-collection.v1', 'offline': True,
               'scenario': args.scenario, 'terrainSha256': catalogue['sha256'],
               'packSha256': hashlib.sha256(pack_path.read_bytes()).hexdigest(),
               'tileSha256': hashlib.sha256(tile).hexdigest()}
    receipt['assets'] = {name: hashlib.sha256((site / name).read_bytes()).hexdigest() for name in
                         ['assets/terra_browser_bundle.js', 'assets/terra_worker.js', 'assets/terra_sdk.wasm',
                          'demo/app.js', 'demo/viewer_status.js']}
    receipt['driverSha256'] = hashlib.sha256(driver.read_bytes()).hexdigest()
    def interrupt(*_):
        raise KeyboardInterrupt()
    signal.signal(signal.SIGINT, interrupt)
    signal.signal(signal.SIGTERM, interrupt)
    runner = None
    try:
        with (output / 'runner.log').open('w') as log:
            runner = subprocess.Popen(['node', str(root / 'scripts/run_chromium_evidence.js'),
                '--browser', str(args.browser.absolute()), '--profile', str(profile),
                '--url', f'http://127.0.0.1:{server.server_port}/demo/globe/' + ('?imagery=tianditu-img-c' if args.scenario == 'wheel' else ''), '--local-fixture', '1',
                '--driver-file', str(driver),
                '--dom-output', str(output / 'result.html'), '--log-output', str(output / 'browser.log'),
                '--timeout', '90'] + (['--input-driver', str(input_driver)]
                                     if args.scenario == 'wheel' else []), stdout=log, stderr=subprocess.STDOUT)
            receipt['runnerPid'] = runner.pid
            receipt['exitCode'] = runner.wait(timeout=120)
        document = (output / 'result.html').read_text()
        match = re.search(r'<pre id="lightweight-report">(.*?)</pre>', document, re.S)
        receipt['report'] = json.loads(html.unescape(match[1])) if match else None
    finally:
        if runner and runner.poll() is None:
            runner.terminate()
            try:
                runner.wait(timeout=30)
            except subprocess.TimeoutExpired:
                runner.kill(); runner.wait()
                receipt['forcedStop'] = True
        server.shutdown(); server.server_close(); thread.join(timeout=5)
        receipt.update(runnerStopped=runner is None or runner.poll() is not None,
                       serverStopped=not thread.is_alive(), profileRemoved=not profile.exists(),
                       missingTerrainKeys=sorted(missing), unexpectedPaths=sorted(unexpected_paths))
        if args.scenario == 'wheel':
            for key, data in images.items():
                destination = output / 'encoded' / str(key[0]) / str(key[1]) / (str(key[2]) + '.png')
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(data)
            receipt['encodedTiles'] = [{'key': key, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}
                                       for key, data in sorted(images.items())]
            receipt['tileEncoderSha256'] = hashlib.sha256(encoder_source).hexdigest()
            receipt['inputDriverSha256'] = hashlib.sha256(input_driver.read_bytes()).hexdigest()
        (output / 'report.json').write_text(json.dumps(receipt, indent=2) + '\n')
    assert receipt.get('exitCode') == 0 and receipt['report']['status'] == ('passed' if args.scenario == 'hud' else 'collected'), 'Collection failed; see ' + str(output / 'report.json')
    assert not missing and not unexpected_paths and receipt['profileRemoved'] and receipt['serverStopped'] and not receipt.get('forcedStop'), 'Input/cleanup gate failed; see ' + str(output / 'report.json')
    if args.expect_wheel_contract:
        assert receipt['report']['wheelActivityContract'], 'Wheel input contract failed; see report.json'
    print('Real product', args.scenario, 'collection and owned process cleanup passed')


if __name__ == '__main__':
    main()
