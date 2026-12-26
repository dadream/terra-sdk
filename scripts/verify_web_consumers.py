#!/usr/bin/env python3
"""Install a local npm archive, build consumer sites and exercise installed assets.

Run with --release-dir, --output (new directory) and --browser. The cache is
offline by default. Use --install-tools once to populate the selected npm cache
from the official registry. No install scripts or registry publication are used.
"""
import argparse
import base64
import hashlib
import html
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import signal
import struct
import subprocess
import threading
import zlib

from workstation_web_state import browser_profile


ROOT = Path(__file__).resolve().parents[1]
TOOLS = ['vite@7.3.8', 'webpack@5.114.4', 'vue@3.5.48', 'react@19.3.1', 'react-dom@19.3.1', 'typescript@6.0.3']


def build(output, release, cache, allow_install, browser_only):
    manifest = json.loads((release / 'release_manifest.json').read_text())
    filename = release / manifest['npm_archive']
    if hashlib.sha256(filename.read_bytes()).hexdigest() != manifest['npm_sha256']:
        raise ValueError('npm archive checksum mismatch')
    for file in (ROOT / 'tests/web_sdk/consumer').glob('*.mjs'):
        shutil.copyfile(file, output / file.name)
    (output / 'package.json').write_text('{"private":true,"type":"module"}\n')
    npm = ['npm', 'install', '--ignore-scripts', '--no-fund', '--no-audit', '--save-exact',
           '--cache', str(cache), '--registry=https://registry.npmjs.org']
    env = dict(os.environ, NODE_PATH='', NODE_OPTIONS='', npm_config_update_notifier='false')
    if not browser_only:
        mode = ['--no-offline', '--prefer-offline'] if allow_install else ['--offline']
        subprocess.run([*npm, *mode, '--fetch-timeout=240000', *TOOLS],
                       cwd=output, env=env, timeout=1800, check=True)
    subprocess.run([*npm, '--offline', str(filename)], cwd=output, env=env, timeout=90, check=True)
    installed = output / 'node_modules/@terra/sdk'
    if installed.resolve() != installed:
        raise ValueError('SDK must be installed as files')
    flags = ['--browser-only'] if browser_only else []
    subprocess.run(['node', 'build.mjs', *flags], cwd=output, env=env, timeout=180, check=True)
    if not browser_only:
        subprocess.run(['node', ROOT / 'tests/js/web_sdk_install_test.js', release, '--require-typescript'],
                       env=dict(env, TERRA_TYPESCRIPT=str(output / 'node_modules/typescript'),
                                TERRA_CONSUMER_TEMP=str(output)), timeout=120, check=True)
    return dict(id=manifest['web_release_id'], sha256=manifest['npm_sha256'],
                tools=[] if browser_only else TOOLS, version=manifest['sdk_version'])


def fixture():
    def chunk(name, payload):
        return struct.pack('>I', len(payload)) + name + payload + struct.pack('>I', zlib.crc32(name + payload))

    pixels = (b'\0' + bytes((30, 190, 85)) * 256) * 256
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', 256, 256, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(pixels)) + chunk(b'IEND', b''))


def terrain_roots():
    """Replay the captured globe manifest and eight CBDAM roots with no network upstream."""
    data = ROOT / 'testdata/miniprogram/navigation_terrain'
    manifest = json.loads((ROOT / 'testdata/benchmarks/beijing-navigation/records.json').read_text())['manifest']
    entries = json.loads((data / 'terrain-records.json').read_text())['records']
    responses = {'/terra/v1/datasets/globe/manifest': ('application/json', json.dumps(manifest).encode())}
    with (data / 'terrain-records.bin').open('rb') as stream:
        for row in entries:
            kind, i, j, k = row['key']
            if kind != 1:
                continue
            stream.seek(row['offset'])
            body = stream.read(row['bytes'])
            if row['status'] != 200 or hashlib.sha256(body).hexdigest() != row['sha256']:
                raise ValueError('Invalid captured root')
            route = manifest['endpoints']['root'].format(i=i, j=j, k=k)
            responses[route] = ('application/octet-stream', body)
    if len(responses) != 9:
        raise ValueError('Incomplete globe fixture')
    return responses


def run_browser(browser, folder, url, flags):
    with browser_profile(browser, folder) as profile:
        runner = subprocess.Popen(['node', ROOT / 'scripts/run_chromium_evidence.js',
            '--browser', browser, '--profile', profile, '--url', url, '--local-fixture', '1',
            '--headed', '1', '--timeout', '90', '--dom-output', folder / 'result.html',
            '--log-output', folder / 'browser.log', *flags],
            env=dict(os.environ, TERRA_PERFORMANCE_OUTPUT=str(folder)))
        try:
            runner.wait(timeout=150)
        finally:
            if runner.poll() is None:
                runner.terminate()
                try:
                    runner.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    runner.kill()
                    runner.wait(timeout=5)
    return runner.returncode, not profile.exists()


def exercise(output, browser, release):
    assets = json.loads((output / 'assets.json').read_text())
    tile = fixture()
    terrain = terrain_roots()
    observed = []
    summary = dict(release=release, assets=assets, cases={}, cleanup=False)
    example = (output / 'www/nested/example/example.html').read_bytes()

    def csp_hash(tag):
        body = re.search(b'<' + tag + b'>(.*?)</' + tag + b'>', example, re.S)[1]
        return "'sha256-" + base64.b64encode(hashlib.sha256(body).digest()).decode() + "'"

    class Handler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(output / 'www'), **kwargs)

        def end_headers(self):
            self.send_header('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' "
                             + csp_hash(b'script') + "; style-src 'self' " + csp_hash(b'style') +
                             "; img-src 'self' blob: data:; worker-src 'self'; connect-src 'self' "
                             + f"http://127.0.0.1:{cdn.server_port}; object-src 'none'")
            self.send_header('Cache-Control', 'no-store')
            super().end_headers()

        def log_message(self, *args):
            pass

        def do_GET(self):
            if self.path == '/favicon.ico':
                self.send_response(204)
                self.end_headers()
                return
            observed.append(self.path.partition('?')[0])
            if self.path in terrain or re.fullmatch(r'/tiles/\d+/\d+/\d+\.png', self.path):
                mime, body = terrain.get(self.path, ('image/png', tile))
                self.send_response(200)
                self.send_header('Content-Type', mime)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            elif self.path.startswith('/nested/'):
                super().do_GET()
            else:
                self.send_error(404)

    class Cdn(Handler):
        def do_GET(self):
            origin = f'http://127.0.0.1:{server.server_port}'
            if self.path != '/cdn/terra_sdk.wasm' or self.headers.get('Origin') != origin:
                self.send_error(403)
                return
            observed.append(self.path)
            wasm = (output / 'www/nested/esm/terra_sdk.wasm').read_bytes()
            self.send_response(200)
            self.send_header('Content-Type', 'application/wasm')
            self.send_header('Access-Control-Allow-Origin', origin)
            self.send_header('Content-Length', str(len(wasm)))
            self.end_headers()
            self.wfile.write(wasm)

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server, ThreadingHTTPServer(('127.0.0.1', 0), Cdn) as cdn:
        threads = [threading.Thread(target=host.serve_forever, daemon=True) for host in (server, cdn)]
        for thread in threads:
            thread.start()
        try:
            for mode in assets:
                folder = output / mode
                folder.mkdir()
                observed.clear()
                url = f'http://127.0.0.1:{server.server_port}/nested/{mode}/'
                flags = []
                if mode == 'esm':
                    url += '?cdn=' + str(cdn.server_port)
                if mode == 'example':
                    url += 'example.html?sample=grid'
                    flags = ['--driver-file', ROOT / 'tests/web_sdk/consumer/grid_driver.js']
                status, removed = run_browser(browser, folder, url, flags)
                document = (folder / 'result.html').read_text()
                matched = re.search(r'<pre id="report">(.*?)</pre>', document, re.S)
                report = json.loads(html.unescape(matched[1])) if matched and matched[1] else {}
                report['requests'] = sorted(set(observed))
                report['profileRemoved'] = removed
                report['runnerExit'] = status
                summary['cases'][mode] = report
                if status or report.get('status') != 'passed' or not removed:
                    raise RuntimeError(f'{mode} failed: ' + str(report.get('error', folder / 'result.html')))
                hosts = ['react', 'vue'] if mode in ('vite', 'webpack') else [mode]
                backends = ['worker'] if mode == 'example' else ['worker', 'direct']
                if mode == 'esm':
                    backends.append('cdn')
                    if '/cdn/terra_sdk.wasm' not in observed or len(report['failedStarts']) != 3:
                        raise RuntimeError('Missing CDN or error samples')
                if [(c['host'], c['mode']) for c in report['cases']] != [
                        (host, backend) for host in hosts for backend in backends]:
                    raise RuntimeError('Incomplete host lifecycle coverage')
                terrain_queries = [p for p in observed if p.startswith('/terra/')]
                if mode == 'terrain':
                    if (terrain_queries.count('/terra/v1/datasets/globe/manifest') != 2
                            or set(terrain_queries) != set(terrain)):
                        raise RuntimeError('Incomplete or unexpected CBDAM requests')
                elif terrain_queries:
                    raise RuntimeError('Reference sphere fetched terrain')
                if (any(row['url'] not in observed for row in assets[mode].values())
                        or (mode != 'example' and not any(p.startswith('/tiles/') for p in observed))
                        or any(not p.startswith(('/tiles/', f'/nested/{mode}/', '/cdn/', '/terra/')) for p in observed)):
                    raise RuntimeError(f'Unexpected asset or terrain requests from {mode}')
        finally:
            server.shutdown()
            cdn.shutdown()
            for thread in threads:
                thread.join()
            summary['cleanup'] = (not any(thread.is_alive() for thread in threads)
                                  and set(summary['cases']) == set(assets)
                                  and all(row['profileRemoved'] for row in summary['cases'].values()))
            (output / 'consumer-report.json').write_text(json.dumps(summary, indent=2) + '\n')
    if not summary['cleanup']:
        raise RuntimeError('Browser or fixture cleanup is incomplete')
    print('Verified installed SDK in ' + ', '.join(assets))


def main():
    def interrupt(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release-dir', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--cache', type=Path, required=True)
    parser.add_argument('--browser', required=True)
    parser.add_argument('--install-tools', action='store_true')
    parser.add_argument('--browser-only', action='store_true', help='Run ESM, IIFE, example and terrain without frameworks')
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True)
    release = build(output, args.release_dir.resolve(), args.cache.resolve(), args.install_tools, args.browser_only)
    exercise(output, args.browser, release)


if __name__ == '__main__':
    main()
