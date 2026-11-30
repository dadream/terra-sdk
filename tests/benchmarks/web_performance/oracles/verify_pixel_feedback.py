"""Compare hardware WebGL2 texture demand against the frozen CPU pixel reference."""
import argparse
import fcntl
from functools import partial
import html
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile
import threading

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
MOUNT = ROOT / 'viewer_verify_output'


class Fixture(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def verify(geometry, reference, browser, imagery, packed):
    subprocess.run(['mountpoint', '-q', MOUNT], check=True)
    with os.scandir(MOUNT) as entries:
        next(entries)
    with (MOUNT / '.web-performance.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        out = Path(tempfile.mkdtemp(prefix='pixel-feedback-', dir=MOUNT))
        site = out / 'site'
        subprocess.run(['node', HERE/'feedback_fixture.js', geometry, reference, site, *([imagery] if imagery else [])], check=True)
        with ThreadingHTTPServer(('127.0.0.1', 0), partial(Fixture, directory=site)) as server:
            thread = threading.Thread(target=server.serve_forever)
            thread.start()
            runner = None
            try:
                runner = subprocess.Popen(['node', ROOT/'scripts/run_chromium_evidence.js', '--browser', browser,
                    '--profile', out/'profile', '--url', f'http://127.0.0.1:{server.server_port}/' + ('?packed' if packed else ''),
                    '--local-fixture', '1', '--dom-output', out/'result.html', '--log-output', out/'browser.log',
                    '--timeout', '90'])
                runner.wait(timeout=110)
            finally:
                try:
                    if runner and runner.poll() is None:
                        runner.terminate()
                        try:
                            runner.wait(timeout=20)
                        except subprocess.TimeoutExpired:
                            runner.kill()
                            runner.wait()
                finally:
                    server.shutdown()
                    thread.join()
        content = (out/'result.html').read_text()
        report = json.loads(html.unescape(re.search(r'<pre id="report">(.*?)</pre>', content, re.S)[1]))
        report['runnerExit'] = runner.returncode
        report['profileRemoved'] = not (out/'profile').exists()
        (out/'report.json').write_text(json.dumps(report, indent=2) + '\n')
        print(out/'report.json', flush=True)
        if runner.returncode or not report['profileRemoved'] or report['status'] != 'passed':
            raise SystemExit(1)


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('geometry', type=Path)
    args.add_argument('reference', type=Path)
    args.add_argument('--imagery', type=Path, help='Verified north-first source tiles and one extra child level for each limited anchor')
    args.add_argument('--packed', action='store_true', help='Measure bounded RGBA8UI draw and asynchronous pixel transfer')
    args.add_argument('--browser', default=os.getenv('WEB_SDK_BROWSER_BIN'), required=not os.getenv('WEB_SDK_BROWSER_BIN'))
    options = args.parse_args()
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    if options.imagery and options.packed:
        args.error('The source-color comparison requires the full-precision pixel buffer')
    verify(options.geometry, options.reference, options.browser, options.imagery, options.packed)
