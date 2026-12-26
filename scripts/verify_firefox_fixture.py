"""Run a previously staged offline lightweight GL fixture in an isolated Firefox profile."""
import argparse
import contextlib
import http.client
import http.server
import json
import os
from pathlib import Path
import shutil
import signal
import socket
import subprocess
import tempfile
import threading
import time


def driver_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def viewer_input(port, firefox, profile, address, deadline, result, session_status):
    """Send trusted wheel and pointer actions on the isolated Viewer site."""
    def request(method, route, body=None):
        timeout = max(1, min(25, deadline - time.monotonic()))
        client = http.client.HTTPConnection('127.0.0.1', port, timeout=timeout)
        try:
            client.request(method, route, json.dumps(body) if body is not None else None,
                           headers={'Content-Type': 'application/json'})
            response = client.getresponse()
            value = json.loads(response.read())['value']
            if response.status != 200:
                raise ValueError('WebDriver ' + route.rsplit('/', 1)[-1] + ': ' + str(value.get('message'))[:500])
            return value
        finally:
            client.close()

    startup = min(deadline, time.monotonic() + 8)
    while True:
        try:
            request('GET', '/status')
            break
        except ConnectionRefusedError:
            if time.monotonic() >= startup:
                raise
            time.sleep(.1)
    options = {'binary': str(Path(shutil.which(firefox) or firefox).resolve()),
               'args': ['-profile', str(Path(profile).resolve())]}
    session = request('POST', '/session', {'capabilities': {'alwaysMatch': {
        'browserName': 'firefox', 'moz:firefoxOptions': options}}})
    path = '/session/' + session['sessionId']
    session_status['pid'] = session['capabilities']['moz:processID']

    def execute(script, *args):
        return request('POST', path + '/execute/sync', {'script': script, 'args': args})

    try:
        request('POST', path + '/url', {'url': address})
        while not result and time.monotonic() < deadline:
            state = execute('return window.terrainTrusted || null')
            if state and state.get('ready'):
                break
            time.sleep(.06)
        else:
            return
        x, y = state['x'], state['y']
        actions = []
        for frame in range(60):
            actions.append({'type': 'scroll', 'duration': 0, 'x': x, 'y': y, 'deltaX': 0,
                            'deltaY': -100 if frame < 40 else 140})
            actions.append({'type': 'pause', 'duration': 17})
        started = time.monotonic()
        request('POST', path + '/actions', {'actions': [
            {'type': 'wheel', 'id': 'wheel', 'actions': actions}]})
        elapsed = round((time.monotonic() - started) * 1000)
        request('POST', path + '/actions', {'actions': [
            {'type': 'pointer', 'id': 'mouse', 'parameters': {'pointerType': 'mouse'}, 'actions': [
                {'type': 'pointerMove', 'x': x, 'y': y, 'duration': 0},
                {'type': 'pointerDown', 'button': 0},
                {'type': 'pointerMove', 'x': x + 14, 'y': y + 8, 'duration': 20},
                {'type': 'pointerUp', 'button': 0}]}]})
        execute('Object.assign(window.terrainTrusted,{delivery:arguments[0],done:true})',
                {'sent': len(actions) // 2, 'acknowledgedDurationMs': elapsed, 'protocol': 'WebDriver'})
        while not result and time.monotonic() < deadline:
            time.sleep(.1)
    finally:
        request('DELETE', path)
        session_status['closed'] = True


def stopped(pid):
    if not isinstance(pid, int) or pid < 2:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('site', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--firefox', default='firefox')
    parser.add_argument('--geckodriver', help='Local geckodriver for the Viewer trusted input case')
    parser.add_argument('--timeout', type=int, default=150)
    args = parser.parse_args()
    site = args.site.resolve(strict=True)
    if args.output.exists() or args.timeout <= 0:
        parser.error('Choose a new output folder and a positive timeout')
    page = (site/'index.html').read_bytes()
    if b'lightweight surface evidence' not in page.lower() or b'id="report"' not in page:
        parser.error('Expected a staged lightweight fixture')
    if b'window.terrainTrusted' in (site/'test.js').read_bytes() and not args.geckodriver:
        adjacent = Path(shutil.which(args.firefox) or args.firefox).resolve().with_name('geckodriver')
        args.geckodriver = str(adjacent) if adjacent.is_file() else shutil.which('geckodriver')
        if not args.geckodriver:
            parser.error('The Viewer fixture needs --geckodriver to send trusted input')
    # All cases return their own assertions through the same completion callback.
    page += b"""<script>
    function submit() {
      const raw=document.querySelector('#report').textContent
      if(!raw) return
      const report=JSON.parse(raw)
      if (!['passed','failed'].includes(report.status)) return
      observer.disconnect()
      report.userAgent=navigator.userAgent
      fetch('/__fixture_complete',{method:'POST',body:JSON.stringify(report)})
    }
    const observer=new MutationObserver(submit)
    observer.observe(document.querySelector('#report'),{childList:true,subtree:true,characterData:true})
    submit()
    </script>"""
    result = {}
    session_status = {}

    class Fixture(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *params):
            super().__init__(*params, directory=str(site))

        def log_message(self, *unused):
            pass

        def do_GET(self):
            if self.path != '/':
                return super().do_GET()
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(page)))
            self.end_headers()
            self.wfile.write(page)

        def do_POST(self):
            length = int(self.headers.get('Content-Length', '0'))
            if self.path != '/__fixture_complete' or not 0 < length <= 4 * 1024 * 1024:
                return self.send_error(400)
            result.update(json.loads(self.rfile.read(length)))
            self.send_response(204)
            self.end_headers()

    args.output.mkdir(parents=True)
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), Fixture) as server, \
            tempfile.TemporaryDirectory(dir=args.output) as profile, \
            (args.output/'firefox.log').open('wb') as log:
        prefs = {'browser.shell.checkDefaultBrowser': False, 'browser.startup.page': 0,
                 'browser.startup.homepage_override.mstone': 'ignore', 'browser.aboutwelcome.enabled': False,
                 'datareporting.policy.dataSubmissionEnabled': False, 'app.update.auto': False,
                 'network.captive-portal-service.enabled': False, 'network.connectivity-service.enabled': False}
        (Path(profile)/'user.js').write_text(''.join('user_pref(%s, %s);\n' % (json.dumps(k), json.dumps(v))
                                                    for k, v in prefs.items()))
        address = 'http://127.0.0.1:%d/' % server.server_port
        command = [args.firefox, '--no-remote', '--new-instance', '--profile', profile, address]
        if args.geckodriver:
            port = driver_port()
            command = [args.geckodriver, '--host', '127.0.0.1', '--port', str(port),
                       '--marionette-port', str(driver_port())]
        browser = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
        try:
            deadline = time.monotonic() + args.timeout
            if args.geckodriver:
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    viewer_input(port, args.firefox, profile, address, deadline, result, session_status)
                except Exception as error:
                    result.update(status='failed', driverError=str(error))
                finally:
                    server.shutdown()
                    thread.join()
            else:
                server.timeout = .2
                while not result and browser.poll() is None and time.monotonic() < deadline:
                    server.handle_request()
        finally:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(browser.pid, signal.SIGTERM)
            try:
                browser.wait(timeout=8)
            except subprocess.TimeoutExpired:
                os.killpg(browser.pid, signal.SIGKILL)
                browser.wait(timeout=5)
            with contextlib.suppress(ProcessLookupError):
                os.killpg(browser.pid, signal.SIGKILL)
    result['processCleanup'] = {'browserStopped': browser.poll() is not None,
                                'profileRemoved': not Path(profile).exists(), 'fixtureServerStopped': True}
    if args.geckodriver:
        result['processCleanup'].update(driverStopped=browser.poll() is not None,
                                        browserStopped=stopped(session_status.get('pid')),
                                        sessionClosed=session_status.get('closed', False))
    (args.output/'report.json').write_text(json.dumps(result, indent=2)+'\n')
    if result.get('status') != 'passed' or not result.get('cleanup') or not result.get('cases') or \
            'Firefox/' not in result.get('userAgent', '') or not all(result['processCleanup'].values()):
        raise SystemExit('Firefox fixture failed, see ' + str(args.output))
    print('Firefox fixture passed', result['schema'], len(result['cases']), result['userAgent'])


if __name__ == '__main__':
    main()
