"""Acquire or replay one desktop Web benchmark cell. Unknown offline keys fail the run."""
import argparse
from contextlib import ExitStack
import fcntl
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import math
import os
from pathlib import Path
import signal
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit

from PIL import Image, ImageChops
from replay_store import ReplayStore
from routes import FLIGHT_ROUTES, ROUTES, replay_motions
from working_set import release_desktop_budget
import reference_pixels

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = Path(os.getenv('TERRA_WEB_PERFORMANCE_OUTPUT_ROOT', ROOT / 'viewer_verify_output')).resolve()
HERE = Path(__file__).resolve().parent
SURFACE_ORACLE = ROOT / 'tests/web_sdk/pan_quality_oracle.js'
sys.path.insert(0, str(ROOT/'scripts'))
from workstation_web_state import upstream_state


def harness_digest():
    inputs = sorted(p for p in HERE.iterdir() if p.suffix in ('.py','.js'))
    inputs.extend([ROOT/'scripts/run_chromium_evidence.js', HERE.parent/'navigation/scenarios.js', SURFACE_ORACLE])
    return hashlib.sha256(b''.join(p.read_bytes() for p in inputs)).hexdigest()


LOADED_HARNESS = harness_digest()


def new_browser_profile():
    root = Path('/dev/shm')
    filesystem = subprocess.check_output(['findmnt', '-n', '-o', 'FSTYPE', '-T', root],
                                         text=True, timeout=5).strip()
    if filesystem != 'tmpfs':
        raise OSError('Chromium requires a tmpfs for its disposable benchmark profile')
    return Path(tempfile.mkdtemp(prefix='terra-web-profile-', dir=root))


def uses_workstation_container(browser):
    with Path(shutil.which(browser) or browser).open('rb') as launcher:
        return b'test_container="terra-sdk-chromium-hardware155-' in launcher.read(4096)


def close_workstation_browser(profile):
    selectors = ['docker', 'ps', '-aq', '--filter', 'name=terra-sdk-chromium-hardware155-',
                 '--filter', f'volume={profile}']
    for container in subprocess.check_output(selectors, text=True, timeout=10).split():
        inspection = subprocess.run(['docker', 'inspect', '--format', '{{json .Mounts}}', container],
                                    capture_output=True, text=True, timeout=10)
        if inspection.returncode and 'no such' in inspection.stderr.lower():
            continue
        inspection.check_returncode()
        if not any(mount['Type'] == 'bind' and mount['Source'] == mount['Destination'] == str(profile)
                   for mount in json.loads(inspection.stdout)):
            raise RuntimeError(f'Cannot verify ownership of Chromium container {container}')
        removal = subprocess.run(['docker', 'rm', '-f', container], capture_output=True, text=True, timeout=20)
        if removal.returncode and 'no such' not in removal.stderr.lower():
            raise RuntimeError(f'Chromium container {container} did not stop: {removal.stderr.strip()}')
    remaining = subprocess.check_output(selectors, text=True, timeout=10).split()
    if remaining:
        raise RuntimeError(f'Chromium containers still own {profile}: {", ".join(remaining)}')
    if profile.exists():
        shutil.rmtree(profile)


def frozen_root_proof(release_dir, geometry_dir, binding):
    run = subprocess.run(['node', HERE/'root_metric_proof.js', release_dir, geometry_dir,
                          binding['package']['execution']], capture_output=True, check=False, timeout=15)
    if run.returncode:
        raise ValueError('Frozen root metric proof failed: '+run.stderr.decode(errors='replace').strip())
    proof = json.loads(run.stdout)
    if proof.get('package') != binding['package'] or proof.get('archive') != binding['archive']:
        raise ValueError('Frozen root metric proof differs from the verified release or geometry receipt')
    if proof.get('status') not in ('available', 'unsupported'):
        raise ValueError('Invalid frozen root metric proof status')
    return run.stdout


def same_view(actual, reference):
    if actual.keys() != reference.keys(): return False
    for name, expected in reference.items():
        value = actual[name]
        if isinstance(expected, dict):
            if not same_view(value, expected): return False
        elif isinstance(expected, (int, float)):
            # Only absorb floating-point operation ordering at the same pose.
            if not math.isclose(value, expected, rel_tol=1e-12, abs_tol=1e-9): return False
        elif value != expected:
            return False
    return True


def arguments():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--inputs', type=Path, required=True)
    parser.add_argument('--headed', action='store_true', help='Use the workstation hardware launcher with normal browser presentation')
    parser.add_argument('--native-wheel', action='store_true', help='Calibrate trusted X11 input on the private headed display')
    parser.add_argument('--wheel-default', choices=['prevent', 'allow'],
                        help='Test the specified canvas wheel policy in a scroll-locked full-screen host')
    parser.add_argument('--wheel-phase-ms',type=float,help='Diagnostic injection offset in a 60 Hz frame')
    parser.add_argument('--acquire', action='store_true')
    parser.add_argument('--rtt-ms', type=int, default=0)
    parser.add_argument('--kbps', type=int, default=0)
    parser.add_argument('--route', choices=ROUTES, required=True)
    parser.add_argument('--variant', choices=['standard','switch-source','cold-flight','reverse-flight','product-quality'], default='standard')
    parser.add_argument('--group', choices=['T','I','J','C'], required=True)
    parser.add_argument('--geometry-dir', type=Path)
    parser.add_argument('--record-colors',action='store_true',help='Freeze center and edge patches from converged imagery-only replay')
    parser.add_argument('--record-geometry', action='store_true')
    parser.add_argument('--profile-actions', action='store_true', help='Attribute slow pipeline and GL calls in a diagnostic replay')
    parser.add_argument('--source', choices=['blue-marble','tianditu-img-c'], required=True)
    parser.add_argument('--execution', choices=['direct','worker'], required=True)
    parser.add_argument('--cache', choices=['cold','warm'], default='cold')
    parser.add_argument('--browser', default=os.getenv('WEB_SDK_BROWSER_BIN'), required=not os.getenv('WEB_SDK_BROWSER_BIN'))
    parser.add_argument('--release', type=Path, default=OUTPUT/'lightweight_batch/verified-release')
    return parser, parser.parse_args()


def run(parser, args):
    if args.wheel_phase_ms is not None and (not args.wheel_default or not 0 <= args.wheel_phase_ms < 1000/60):
        parser.error('Choose a full-screen W1X binding and an offset within one 60 Hz frame')
    if args.wheel_default and (args.route != 'W1X' or args.group == 'C'):
        parser.error('Explicit wheel policies require a native W1X viewer replay')
    if not args.inputs.resolve().is_relative_to(OUTPUT.resolve()):
        parser.error('Input store must live on the mounted test volume')
    if args.acquire and args.inputs.with_suffix('.inventory.json').exists(): parser.error('Use the acquisition database, this replay is sealed')
    if not 0 <= args.rtt_ms <= 5000 or not 0 <= args.kbps <= 1_000_000: parser.error('Invalid network profile')
    if args.acquire and (args.rtt_ms or args.kbps): parser.error('Shape only frozen fixture traffic')
    if args.group=='C' and args.route not in ('W1','W1X'): parser.error('Input control needs the trusted wheel route')
    if args.native_wheel and (not args.headed or args.route!='W1X' and args.group!='C'):
        parser.error('Native wheel requires a headed W1X run or a headed input calibration')
    if args.route=='W1X' and not args.native_wheel: parser.error('W1X requires --native-wheel --headed')
    if args.variant!='standard' and args.group!='J': parser.error('Product variations require a joint run')
    if args.variant=='switch-source' and args.route not in ('W1','W1X'): parser.error('Switch sources on a wheel route')
    if args.variant in ('cold-flight','reverse-flight') and args.route not in FLIGHT_ROUTES: parser.error('Select a flight route')
    if args.variant=='cold-flight' and args.cache!='cold': parser.error('Cold flight requires a new cache')
    if args.record_colors and (args.group!='I' or args.acquire): parser.error('Freeze colors from an offline imagery-only run')
    workstation_browser = uses_workstation_container(args.browser)
    geometry = args.geometry_dir.resolve() if args.geometry_dir else None
    if geometry or args.group == 'I' or args.record_geometry:
        if not geometry or not geometry.resolve().is_relative_to(OUTPUT.resolve()):
            parser.error('Supply a geometry directory on the test volume')
        if args.record_geometry:
            if args.group != 'T': parser.error('Record geometry in a dedicated terrain run')
            geometry.mkdir(parents=True,exist_ok=False)
        elif not (geometry/'receipt.json').is_file():
            parser.error('Reference recording did not finish with a verified receipt')
    out = Path(tempfile.mkdtemp(prefix='performance-'+args.route+'-'+args.group+'-',dir=OUTPUT))
    print(out,flush=True)
    release_dir = args.release.resolve()
    release = json.loads((release_dir/'manifest.json').read_text())
    route = (ROOT/'testdata/benchmarks'/(ROUTES[args.route]+'.json')).read_bytes()
    config = {k:getattr(args,k) for k in ('route','group','source','execution','cache','acquire','headed','native_wheel','variant')}
    if args.wheel_phase_ms is not None:
        config['wheelPhaseMs'] = args.wheel_phase_ms
    if args.wheel_default:
        config['wheelDefault'] = args.wheel_default
    config['network'] = {'rttMs':args.rtt_ms,'kbps':args.kbps}
    config['trace'] = json.loads(route)
    if args.variant == 'reverse-flight':
        config['replayMotions'] = replay_motions(config['trace'], args.variant)
    if args.route in ('W1','W1X') and args.variant=='product-quality':
        config['trace']['view']['target']['heightMeters']=0
    if args.route=='taian':
        config['trace']['viewport']={'width':1280,'height':757,'devicePixelRatio':1}
    config['traceSha256'] = hashlib.sha256(route).hexdigest()
    config['release'] = release['id']
    config['desktopBudgetBytes'] = release_desktop_budget(release_dir, release)
    config['recordGeometry'] = args.record_geometry
    config['profileActions'] = args.profile_actions
    if harness_digest()!=LOADED_HARNESS:
        parser.error('Benchmark source changed while waiting for the GPU')
    config['harnessSha256']=LOADED_HARNESS
    assets = {}
    if geometry and not args.record_geometry:
        receipt_bytes=(geometry/'receipt.json').read_bytes()
        receipt=json.loads(receipt_bytes)
        if not receipt.get('usable'): parser.error('Reference geometry lacks converged, error-free endpoints')
        if (receipt['traceSha256'],receipt['source'])!=(config['traceSha256'],args.source):
            parser.error('Reference source or route differs from this replay')
        for name,sha in receipt['files'].items():
            body = (geometry/name).read_bytes()
            if hashlib.sha256(body).hexdigest()!=sha:
                parser.error('Reference geometry digest mismatch')
            if args.group == 'I' and name in ('buffers.bin', 'cuts.json'):
                assets['/geometry/'+name] = ('application/octet-stream', body)

    for name in ('terra_browser_bundle.js','terra_worker.js','terra_sdk.wasm'):
        data = (release_dir/'web'/name).read_bytes()
        assert hashlib.sha256(data).hexdigest()==release['files']['web/'+name]
        assets['/'+name]=('application/wasm' if name.endswith('wasm') else 'text/javascript',data)
    if args.group=='I':
        asset='web/'+('terra_browser_bundle.js' if args.execution=='direct' else 'terra_worker.js')
        config['rootMetricProof']={
            'package':{'id':release['id'],'execution':args.execution,'asset':asset,
                       'assetSha256':release['files'][asset]},
            'archive':{'receiptSha256':hashlib.sha256(receipt_bytes).hexdigest(),
                       'cutsSha256':receipt['files']['cuts.json'],'buffersSha256':receipt['files']['buffers.bin'],
                       'traceSha256':receipt['traceSha256'],'source':receipt['source'],
                       'referenceRelease':receipt.get('referenceRelease')}}
    solid = io.BytesIO()
    Image.new('RGB',(256,256),(135,145,155)).save(solid,format='PNG')
    assets.update({'/':('text/html',b'<!doctype html><meta charset=utf-8><link rel=icon href="data:,"><style>*{margin:0}canvas{position:relative;top:.5px;display:block;width:1280px;height:757px}</style><canvas></canvas><script src="/terra_browser_bundle.js"></script><script src="/scenarios.js"></script><script src="/coverage.js"></script><script src="/geometry.js"></script><script src="/task_timer_trace.js"></script><script src="/bench.js"></script>'),
                   '/config':('application/json',json.dumps(config).encode()),
                   '/solid.png':('image/png',solid.getvalue()),
                   '/scenarios.js':('text/javascript',(HERE.parent/'navigation/scenarios.js').read_bytes()),
                   '/coverage.js':('text/javascript',SURFACE_ORACLE.read_bytes()+b'\n;\n'+(HERE/'coverage.js').read_bytes()),
                   '/geometry.js':('text/javascript',(HERE/'geometry.js').read_bytes()),
                   '/task_timer_trace.js':('text/javascript',(HERE/'task_timer_trace.js').read_bytes()),
                   '/bench.js':('text/javascript',(HERE/('input_control.js' if args.group=='C' else 'browser.js')).read_bytes())})
    if args.group=='C':
        assets['/']=('text/html',b'<!doctype html><meta charset=utf-8><link rel=icon href="data:,"><style>*{margin:0}canvas{position:relative;top:.5px}</style><canvas></canvas><script src="/bench.js"></script>')
    failures = []
    bandwidth_lock=threading.Lock()
    next_byte_at=0.0
    class Server(ThreadingHTTPServer):
        daemon_threads = False
        request_queue_size = 128
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):
            pass
        def do_POST(self):
            files = {'/geometry/buffers.bin':'buffers.bin','/geometry/cuts.json':'cuts.json'}
            if not args.record_geometry or self.path not in files or self.headers.get('Origin')!=f'http://127.0.0.1:{self.server.server_port}':
                self.send_error(403);return
            size=int(self.headers.get('Content-Length','-1'))
            if not 0<size<=512*1024**2:
                self.send_error(413);return
            dest=geometry/files[self.path]
            with dest.open('xb') as fd:
                remaining=size
                while remaining:
                    chunk=self.rfile.read(min(remaining,1024**2))
                    if not chunk: raise OSError('Partial geometry submission')
                    fd.write(chunk);remaining-=len(chunk)
            self.send_response(201);self.end_headers()
        def do_GET(self):
            route = urlsplit(self.path).path
            try:
                if route in assets:
                    mime,body = assets[route]
                    status,checksum=200,None
                elif route=='/geometry/root-metric-proof.json' and args.group=='I':
                    body=frozen_root_proof(release_dir,geometry,config['rootMetricProof'])
                    status,mime,checksum=200,'application/json',hashlib.sha256(body).hexdigest()
                else:
                    status,mime,checksum,body=store.get(route)
            except Exception as exc:
                failures.append(str(exc))
                status,mime,checksum,body=502,'text/plain',None,b'Fixture lookup failed'
            shaped=route.startswith('/terra/v1/')
            if shaped and args.rtt_ms: time.sleep(args.rtt_ms/1000)
            self.send_response(status)
            self.send_header('Content-Type',mime)
            self.send_header('Content-Length',str(len(body)))
            if checksum:
                self.send_header('X-Terra-Checksum',checksum)
            self.end_headers()
            try:
                if not shaped or not args.kbps: self.wfile.write(body)
                else:
                    nonlocal next_byte_at
                    for offset in range(0,len(body),16384):
                        chunk=body[offset:offset+16384]
                        with bandwidth_lock:
                            next_byte_at=max(next_byte_at,time.monotonic())+len(chunk)*8/(args.kbps*1000)
                            wait=next_byte_at-time.monotonic()
                        if wait>0: time.sleep(wait)
                        self.wfile.write(chunk)
            except (ConnectionResetError,BrokenPipeError): pass
    with ExitStack() as stack:
        store = ReplayStore(args.inputs,args.acquire)
        stack.callback(store.close)
        server=stack.enter_context(Server(('127.0.0.1',0),Handler))
        thread=threading.Thread(target=server.serve_forever)
        thread.start()
        bootstrap=out/'bootstrap.js'
        bootstrap.write_text('void 0')
        runner=None
        profile=None
        trace_frames = args.group != 'C' and not (args.acquire or args.record_geometry or args.profile_actions)
        driver = 'renderer_trace.js' if trace_frames else 'driver.js'
        try:
            profile=new_browser_profile()
            runner=subprocess.Popen(['node','scripts/run_chromium_evidence.js','--browser',args.browser,
                    '--url',f'http://127.0.0.1:{server.server_port}/','--headed','1' if args.headed else '0','--local-fixture','1','--width','1280','--height','900',
                    '--profile',profile,'--driver-file',bootstrap,'--input-driver',HERE/driver,
                    *(['--gpu-info-output',out/'gpu-features.json'] if trace_frames else []),
                    '--dom-output',out/'result.html','--log-output',out/'browser.log','--timeout','420'],
                    env={**os.environ,'TERRA_PERFORMANCE_OUTPUT':str(out)},cwd=ROOT)
            runner.wait(timeout=445)
        finally:
            if runner and runner.poll() is None:
                runner.terminate()
                try: runner.wait(timeout=45)
                except subprocess.TimeoutExpired: runner.kill();runner.wait()
            server.shutdown(); thread.join();server.server_close()
            if profile is not None:
                try:
                    if workstation_browser:
                        close_workstation_browser(profile)
                    elif runner is None:
                        profile.rmdir()
                except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as error:
                    failures.append(f'Browser cleanup could not be verified: {error}')
            if harness_digest()!=LOADED_HARNESS:
                failures.append('Benchmark source changed during timing')
            inventory=store.inventory()
            (out/'inputs.json').write_text(json.dumps(inventory))
            meta={**config,'commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
                  'cpu':next(s.split(':',1)[1].strip() for s in Path('/proc/cpuinfo').read_text().splitlines() if s.startswith('model name')),
                  'inputsSha256':inventory['sha256'],'replayRamBytes':store.replay_bytes,'fetched':store.requests,'fetchedBytes':store.bytes,
                  'errors':failures,'runnerExit':runner.returncode if runner else None,
                  'profilePath':str(profile) if profile is not None else None,
                  'profileRemoved':profile is None or not profile.exists()}
            if args.acquire:
                try:
                    meta.update(upstream_state())
                    if not meta['serviceActive'] or meta['upstreamSockets']:
                        failures.append('Upstream cleanup could not be verified')
                except (OSError, ValueError, subprocess.SubprocessError) as error:
                    failures.append('Could not inspect the proxy control plane: '+str(error))
            (out/'run.json').write_text(json.dumps(meta,indent=2)+'\n')
        if trace_frames and not failures and meta['runnerExit']==0:
            from renderer_frames import summarize
            try:
                frame_cost = summarize(out)
                (out/'renderer-frames.json').write_text(json.dumps(frame_cost)+'\n')
            except (OSError, ValueError, KeyError, TypeError) as error:
                failures.append('Renderer frame measurement failed: '+str(error))
                (out/'run.json').write_text(json.dumps(meta,indent=2)+'\n')
        if args.group=='I' and (out/'measurements.json').is_file():
            diagnostic=json.loads((out/'measurements.json').read_text())
            if not diagnostic.get('reference'):
                failures.append('Imagery fixture did not publish a prerecorded terrain cut')
                (out/'run.json').write_text(json.dumps(meta,indent=2)+'\n')
        if geometry and (out/'measurements.json').is_file() and not failures and not runner.returncode:
            measured=json.loads((out/'measurements.json').read_text())
            endpoints=[{'name':p['name'], 'stable':p['stable'], 'terrain':p['state']['terrain'],
                        'error':p['state'].get('error'), 'topology':p.get('topology'), 'view':p['view']}
                       for p in measured['phases'] if p['name'].startswith('measure-')]
            masks=[p['name']+'-mask.png' for p in endpoints]
            if args.record_geometry:
                for name in masks: shutil.copyfile(out/name, geometry/name)
                receipt={'traceSha256':config['traceSha256'],'source':args.source,'referenceRelease':release['id'],
                         'inputsSha256':meta['inputsSha256'],'endpoints':endpoints,'files':{
                             name:hashlib.sha256((geometry/name).read_bytes()).hexdigest()
                             for name in ['cuts.json','buffers.bin',*masks]}}
                receipt['usable']=measured['phases'][0]['stable'] and len(endpoints)==len(config['trace'].get('motions') or [config['trace']['motion']]) and all(p['stable'] and p['terrain'] and not p['error']
                                                         and p['topology'] for p in endpoints)
                (geometry/'receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
                if not receipt['usable']: raise SystemExit('Incomplete reference endpoints; see '+str(geometry/'receipt.json'))
            else:
                reference={p['name']:p for p in receipt['endpoints']}
                checks={}
                for endpoint,name in zip(endpoints,masks):
                    label=endpoint['name']; ref=reference[label]
                    with Image.open(out/name) as current, Image.open(geometry/name) as baseline:
                        # Blue is the rasterized coverage bit, including every edge pixel.
                        lost=ImageChops.subtract(baseline.getchannel('B'),current.getchannel('B'))
                        distribution=lost.histogram()
                    checks[label]={'missingPixels':sum(distribution[1:]), 'sameView':same_view(endpoint['view'],ref['view']),
                                   'sameTopology':endpoint['topology']['sha256']==ref['topology']['sha256']}
                (out/'reference.json').write_text(json.dumps(checks,indent=2)+'\n')
                try:
                    color_file=geometry/'colors.json'
                    if args.record_colors:
                        gold=reference_pixels.write_reference(out,checks,measured,config)
                        with color_file.open('x') as file: json.dump(gold,file,indent=2)
                    elif args.group!='T' and color_file.is_file():
                        gold=json.loads(color_file.read_text())
                        if gold['route']!=config['traceSha256'] or gold['source']!=args.source:
                            raise ValueError('Mismatching reference colors')
                        for label,check in checks.items(): check['pixels']=reference_pixels.compare(out,gold,label)
                    (out/'reference.json').write_text(json.dumps(checks,indent=2)+'\n')
                except (KeyError, OSError, ValueError) as error:
                    failures.append('Reference validation failed: '+str(error))
                    (out/'run.json').write_text(json.dumps(meta,indent=2)+'\n')
        if failures or runner.returncode or not meta['profileRemoved']:
            raise SystemExit(f'Measurement failed; see {out}/run.json')


if __name__=='__main__':
    signal.signal(signal.SIGTERM,lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    parser, args = arguments()
    subprocess.run(['mountpoint','-q',OUTPUT],check=True)
    next(OUTPUT.iterdir())
    with (OUTPUT/'.web-performance.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        run(parser,args)
