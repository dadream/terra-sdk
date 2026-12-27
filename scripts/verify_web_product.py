"""Exercise the staged Web download and actual product pages using frozen local inputs."""
import argparse
import contextlib
import functools
import hashlib
import http.client
import http.server
import io
import json
import mimetypes
import os
from pathlib import Path
import re
import select
import signal
import shutil
import socket
import subprocess
import tarfile
import tempfile
import threading
import time
from urllib.parse import urlsplit

from PIL import Image, ImageDraw, ImageChops, ImageStat
from workstation_web_state import browser_profile, upstream_state
from web_terrain_supplement import (SUPPLEMENT_KEYS, L20_KEYS, append_l20, fixture_descriptor,
                                    known_frozen_gap, l20_descriptor, supplement_terrain, verify_terrain_parent)

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = (ROOT / 'viewer_verify_output').resolve()
WEB_ASSETS = ('terra_browser_bundle.js', 'terra_worker.js', 'terra_sdk.wasm')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify_runtime_contract(abi, worker_protocol):
    adapters = ROOT / 'adapters/wasm/lightweight'
    expression = '[require(process.argv[1]).VERSION, require(process.argv[2]).WORKER_PROTOCOL].join(" ")'
    expected = tuple(map(int, subprocess.check_output(
        ['node', '-p', expression, str(adapters / 'terra_abi.js'), str(adapters / 'core_contract.js')],
        text=True, timeout=15).split()))
    assert (abi, worker_protocol) == expected, ((abi, worker_protocol), expected)


def verify_web_download(payload, release, assets, *, consumer=None, verified=None):
    archive_hash = digest(payload)
    assert archive_hash == release['webSha256'], 'Web archive checksum mismatch'
    files = {}
    with tarfile.open(fileobj=io.BytesIO(payload), mode='r:gz') as archive:
        for item in archive:
            assert item.isfile() and item.name not in files, item.name
            files[item.name] = archive.extractfile(item).read()
    package = json.loads(files['manifest.json'])
    runtime = release['runtime']
    assert package['schema'] == 'terra.web-release.v1'
    assert (package['abi'], package['protocol'], package['version']) == (
        runtime['abi'], runtime['workerProtocol'], release['version'])
    verify_runtime_contract(package['abi'], package['protocol'])
    hashes = {name: digest(body) for name, body in files.items()}
    assert package['files'] == {k: v for k, v in hashes.items() if k != 'manifest.json'}, 'Invalid archive file list or hashes'
    assert all(hashes[name] == assets[name] for name in WEB_ASSETS), 'Download and served runtime differ'
    assert hashes['terra_sdk.wasm'] == runtime['wasmSha256']
    if verified is not None:
        expected = {k[4:]: v for k, v in verified['files'].items() if k.startswith('web/')}
        assert hashes == expected, 'Download and verified Web release differ'
    if consumer is not None:
        for name, body in files.items():
            dest = (consumer/name).resolve()
            assert dest.is_relative_to(consumer)
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(body)
            assert digest(dest.read_bytes()) == hashes[name], name
    return archive_hash, hashes['manifest.json']


def records():
    base = ROOT / 'testdata/miniprogram/navigation_terrain'
    catalogue = json.loads((base / 'terrain-records.json').read_text())
    payload = (base / 'terrain-records.bin').read_bytes()
    assert digest(payload) == catalogue['sha256']
    result = {}
    absent = b'{"error":{"code":"patch_not_found"}}'
    def add(row, body):
        key = tuple(row['key'])
        value = (row['status'], body)
        if row['status'] == 404:
            assert key[0] == 2 and json.loads(body)['error']['code'] == 'patch_not_found'
            value = (404, absent)
        else:
            assert row['status'] == 200 and digest(body) == row['sha256']
        if key in result:
            assert result[key] == value
        result[key] = value
    for row in catalogue['records']:
        add(row, payload[row['offset']:row['offset']+row['bytes']])
    packs = [ROOT / 'testdata/benchmarks/beijing-navigation/records.json',
             ROOT / 'testdata/benchmarks/web-product/records.json']
    manifest = json.loads(packs[0].read_text())['manifest']
    for pack in packs:
        content = json.loads(pack.read_text())
        assert all(content['manifest'][k] == manifest[k] for k in ('dataset_id','transform','patch_dim','height_scale','levels'))
        blob = None
        if 'sha256' in content and (pack.parent/'records.bin').exists():
            blob = (pack.parent/'records.bin').read_bytes()
            assert digest(blob) == content['sha256']
        for row in content['records']:
            body = absent
            if row['status'] == 200:
                body = (blob[row['offset']:row['offset']+row['bytes']] if blob is not None
                        else (pack.parent / row['file']).read_bytes())
            add(row, body)
    return manifest, result


def interaction_records(manifest, known, *, extended=False):
    """Replay exact actual responses, including captured NoData. Never turn
    an uncaptured request into NoData: that would hide a new camera path."""
    folder = ROOT/'testdata/benchmarks/taian-interaction'
    document = (folder/'records.json').read_bytes()
    catalogue = json.loads(document)
    blob = (folder/'records.bin').read_bytes()
    assert catalogue['schema'] == 'terra.offline-terrain-interaction.v1'
    assert digest(blob) == catalogue['sha256']
    actual = catalogue['manifest']
    assert all(actual[k] == manifest[k] for k in
               ('dataset_id','transform','patch_dim','height_scale','levels','codec'))
    for tex in actual['textures']:
        assert all(tex[k].startswith('/terra/v1/imagery/') for k in ('url_template','manifest_url'))
    result = dict(known)
    seen = set()
    for row in catalogue['records']:
        key = tuple(row['key'])
        assert len(key) == 4 and key[0] in (1,2) and key not in seen
        seen.add(key)
        if row['status'] == 404:
            assert key[0] == 2
            value = (404,b'{"error":{"code":"patch_not_found"}}')
        else:
            assert row['status'] == 200
            offset, size = row['offset'], row['bytes']
            assert offset >= 0 and size > 0 and offset + size <= len(blob)
            body = blob[offset:offset+size]
            assert digest(body) == row['sha256']
            value = (200,body)
        if key in result:
            assert result[key] == value, ('Conflicting captured terrain',key)
        result[key] = value
    if extended:
        result = supplement_terrain(actual, result)
    else:
        verify_terrain_parent(result)
    return actual, result, digest(document)


ZOOM_COLORS = {16:(230,170,45), 17:(35,95,205)}
OTHER_ZOOM = (182,40,205)


@functools.lru_cache(maxsize=24)
def zoom_tile(z):
    out = io.BytesIO()
    Image.new('RGB', (256,256), ZOOM_COLORS.get(z, OTHER_ZOOM)).save(out, format='PNG')
    return out.getvalue()


@functools.lru_cache(maxsize=128)
def marker_tile(z, x, y, wheel_source=None, level_marker=False):
    # Render the fixed geographic destination rectangle in red. Its screen
    # position is determined by the SDK's actual tile selection and UVs.
    span = 180 / (2**z)
    west, north = -180 + x*span, 90-y*span
    color = ((230,170,45) if z%2==0 else (35,95,205)) if level_marker else (32,112,190)
    image = Image.new('RGB', (256,256), color)
    draw = ImageDraw.Draw(image)
    draw.line((0,0,255,255), fill=(45,142,198), width=3)
    # Overview tiles deliberately cannot satisfy the destination pixel oracle.
    if z >= 4 and wheel_source:
        color = (25,210,35) if wheel_source == 'blue-marble' else (220,200,22)
        draw.rectangle(((110-west)*256/span,(north-47)*256/span,
                        (123-west)*256/span,(north-33)*256/span),fill=color)
    elif z >= 4:
        draw.rectangle(((116.25-west)*256/span,(north-41.05)*256/span,
                        (116.85-west)*256/span,(north-40.45)*256/span),fill=(235,35,24))
    out = io.BytesIO()
    image.save(out, format='PNG')
    return out.getvalue()


def exercise(out, name, url, browser, bootstrap, report, *, calibrated=False, headed=False, scripts=None):
    case=out/name
    case.mkdir(parents=True,exist_ok=True)
    imagery_case = name.startswith(('wheel-', 'flight-'))
    sequence_case = name.startswith('interaction-')
    driver = ('terrain_only_driver.js' if name.startswith('interaction-terrain-only-') else
              'imagery_zoom_driver.js' if name.startswith('interaction-zoom-') else
              'orbit_tilt_continuity_driver.js' if name.startswith('interaction-orbit-tilt-') else
              'orbit_resident_imagery_driver.js' if name.startswith('interaction-orbit-resident-') else
              'imagery_coherence_driver.js' if name.startswith('interaction-coherent-') else
              'ready_overview_orbit_driver.js' if name.startswith(('interaction-wide-ready-', 'interaction-cold-refining-')) else
              'interaction_visual_driver.js' if name.startswith(('interaction-outward-', 'interaction-orbit-')) else
              'interaction_interrupt_driver.js' if name.startswith('interaction-interrupt-') else
              'interaction_sequence_driver.js' if sequence_case else
              'basic_operations_driver.js' if name.startswith('operations-') else
              'pan_quality_driver.js' if name.startswith('pan-') else
              'imagery_wheel_driver.js' if imagery_case else 'product_release_driver.js')
    width,height = (('1700','980') if name.startswith('interaction-coherent-') else
                    ('1920','1080') if sequence_case and not name.startswith('interaction-terrain-only-') else ('880','660'))
    timeout = 235 if sequence_case else 230 if name.startswith('operations-') else 180
    with browser_profile(browser,case) as profile, (case/'runner.log').open('w') as stream:
        args_run=['node','scripts/run_chromium_evidence.js','--browser',browser,'--profile',profile,
            '--url',url,'--local-fixture','1','--width',width,'--height',height,
            '--driver-file',bootstrap,'--input-driver',ROOT/'tests/web_sdk'/driver,
            '--dom-output',case/'result.html','--log-output',case/'browser.log','--timeout',str(timeout)]
        if headed:
            args_run.extend(['--headed','1'])
        runner=subprocess.Popen(args_run,cwd=ROOT,stdout=stream,stderr=stream,
            env={**os.environ,'TERRA_PRODUCT_CASE_DIR':str(case),'TERRA_WHEEL_CALIBRATION':'1' if calibrated else '0'})
        try: rc=runner.wait(timeout=timeout+20)
        finally:
            if runner.poll() is None:
                runner.terminate()
                try: runner.wait(timeout=12)
                except subprocess.TimeoutExpired: runner.kill();runner.wait()
    record=json.loads((case/'case.json').read_text()) if (case/'case.json').exists() else {}
    report['cases'][name]=record
    record.update(runnerExit=rc, profileRemoved=not profile.exists())
    if scripts is not None:
        record['scriptRequests'] = scripts.copy()
    assert rc==0 and record.get('status')=='passed' and record['profileRemoved'], (name,record.get('error'),record.get('cleanupError'),case)
    try:
        if scripts is not None:
            prefix = 'http://' + urlsplit(url).netloc + '/assets/'
            assert scripts and re.fullmatch(re.escape(prefix) + r'terra_browser_bundle\.js\?rev=[0-9a-f]{12}', scripts[0]), scripts
            worker = scripts[0].replace('terra_browser_bundle.js', 'terra_worker.js')
            assert scripts[1:] == ([worker] if name.endswith('-worker') else []), scripts
        check_pixels(case,name)
    except AssertionError as error:
        record.update(status='failed', error=str(error))
        raise
    print(name,'passed',flush=True)


def deployed(browser):
    port = 18766
    out = Path(tempfile.mkdtemp(prefix='web-deployment-', dir=OUTPUT))
    print(out, flush=True)
    manifest = json.loads((OUTPUT/'lightweight_batch/verified-release/manifest.json').read_text())
    bootstrap = out/'bootstrap.js'
    bootstrap.write_text('void 0')
    report = {'schema':'terra.web-deployment.v1','release':manifest['id'],'port':port,
              'commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
              'cases':{},'assets':{},'passed':False}
    def download(route):
        with contextlib.closing(http.client.HTTPConnection('127.0.0.1',port,timeout=10)) as conn:
            conn.request('GET',route,headers={'Connection':'close'})
            with conn.getresponse() as response:
                assert response.status == 200, (route,response.status)
                return response.read()
    try:
        release = json.loads(download('/assets/release.json'))
        runtime = release['runtime']
        assert (runtime['id'], runtime['abi'], runtime['workerProtocol']) == (
            manifest['id'], manifest['abi'], manifest['protocol'])
        for name in WEB_ASSETS:
            report['assets'][name] = digest(download('/assets/'+name))
            assert report['assets'][name]==manifest['files']['web/'+name]
        report['downloadSha256'], report['downloadManifestSha256'] = verify_web_download(
            download(release['web']), release, report['assets'], verified=manifest)
        for mode in ('globe','planar'):
            exercise(out,'deployed-'+mode,f'http://127.0.0.1:{port}/demo/{mode}/',browser,bootstrap,report)
        for name in ('wheel-blue-marble','wheel-tianditu','flight-blue-marble','flight-tianditu'):
            exercise(out,name,f'http://127.0.0.1:{port}/demo/globe/',browser,bootstrap,report)
        report['passed']=True
    finally:
        try:
            report.update(upstream_state())
            assert report['serviceActive'] and not report['upstreamSockets'], report['upstreamSockets']
        except BaseException:
            report['passed']=False
            raise
        finally:
            (out/'report.json').write_text(json.dumps(report,indent=2)+'\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path, default=ROOT/'workspace_old/site')
    parser.add_argument('--output-dir', type=Path, help='New offline evidence directory under viewer_verify_output')
    parser.add_argument('--native-bin', type=Path, default=ROOT/'workspace_old/build/cmake',
                        help='Directory containing the built offline terrain fixture tools')
    parser.add_argument('--browser', default=os.environ.get('WEB_PRODUCT_BROWSER_BIN') or os.environ.get('WEB_SDK_BROWSER_BIN') or next(
        (shutil.which(name) for name in ('chromium','chromium-browser','google-chrome','google-chrome-stable')
         if shutil.which(name)), None))
    parser.add_argument('--deployed', action='store_true', help='Verify the workstation Web service on port 18766')
    parser.add_argument('--terrain-fixture', choices=('frozen', 'extended', 'extended-l20'),
                        help='Use extended by default, the frozen original, or extended plus two L20 responses')
    selection = parser.add_mutually_exclusive_group()
    selection.add_argument('--case', action='append', help='Run selected offline cases (repeat to select more)')
    selection.add_argument('--suite', choices=('basic','continuity','interrupt','visual','pressure','modes','zoom','terrain-only','all'),
                           help='Run a product interaction group; default all')
    parser.add_argument('--headed', action='store_true', help='Use a headed browser for offline workstation timing')
    args = parser.parse_args()
    if not args.browser:
        parser.error('Set WEB_SDK_BROWSER_BIN to the Chromium executable')
    subprocess.run(['mountpoint','-q',OUTPUT],check=True)
    next(OUTPUT.iterdir())
    def interrupted(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,interrupted)
    if args.deployed:
        if args.case or args.suite or args.headed or args.terrain_fixture or args.output_dir:
            parser.error('Case, suite, headed, terrain fixture and output options are offline only')
        return deployed(args.browser)
    if args.output_dir:
        out = args.output_dir.resolve()
        if not out.is_relative_to(OUTPUT) or out.exists() or args.output_dir.is_symlink():
            parser.error(f'--output-dir must name a new directory inside {OUTPUT}')
        out.mkdir(parents=True)
    else:
        out = Path(tempfile.mkdtemp(prefix='web-product-', dir=OUTPUT))
    print(out, flush=True)
    site = args.site.resolve()
    release = json.loads((site/'assets/release.json').read_text())
    archive = site/release['web'].lstrip('/')
    consumer = out/'consumer'
    consumer.mkdir()
    assets = {name: digest((site/'assets'/name).read_bytes()) for name in WEB_ASSETS}
    _, download_manifest = verify_web_download(archive.read_bytes(), release, assets, consumer=consumer)
    subprocess.run(['python3','-B',ROOT/'tests/benchmarks/lightweight/mercator_fixture.py',out/'reprojected'],check=True)
    globe, terrain = records()
    has_sequence = (any(name.startswith('interaction-') for name in args.case) if args.case
                    else args.suite not in ('basic','modes'))
    extended = args.terrain_fixture != 'frozen'
    sequence_manifest, sequence_records, sequence_id = (
        interaction_records(globe,terrain,extended=extended) if has_sequence else (None,{},None))
    l20 = args.terrain_fixture == 'extended-l20'
    if l20:
        if not has_sequence:
            parser.error('extended-l20 requires an interaction case')
        sequence_records = append_l20(sequence_records)
    added_keys = SUPPLEMENT_KEYS | L20_KEYS if l20 else SUPPLEMENT_KEYS
    sequence_case = False
    interrupt_case = False
    cold_ground_case = False
    coherence_case = False
    delay_enabled = False
    native_bin = args.native_bin.resolve()
    # This is a complete local repository with its own content identity.
    # All payloads come from the source captures; the production service
    # decides patch membership and emits the real NoData response.
    payload = io.BytesIO()
    for key, (status, body) in sorted(terrain.items()):
        if status == 200:
            payload.write((' '.join(map(str, (*key, len(body))))+'\n').encode())
            payload.write(body)
    fixture_id = digest(payload.getvalue())
    globe['about'] = 'Frozen Web product fixture '+fixture_id
    globe_base = out/'globe-terrain'
    shutil.copyfile(ROOT/'testdata/miniprogram/golden/globe_terrain.xml',globe_base.with_suffix('.xml'))
    subprocess.run([native_bin/'terra_web_fixture_repository',globe_base],input=payload.getvalue(),check=True)
    payload.close()
    bootstrap = out/'bootstrap.js'
    bootstrap.write_text('void 0')
    fault = {'status': 0, 'served': 0}
    counts = {200:0,404:0}
    supplement_matches = []
    failures = []
    cancelled_unknown = []
    wheel_calibration = False
    ports = {}
    planar = ROOT/'testdata/datasets/ps_1k/reference'
    planar_responses = {}
    planar_imagery_levels = {}
    delayed_imagery_levels = []
    mode_scripts = [] if args.suite in ('modes','zoom','terrain-only') else None
    zoom_sources = {'bing-aerial': (1, 19), 'esri-world-imagery': (0, 23)}
    aerial = '/terra/v1/imagery/aerial/'

    def backend(dataset,route):
        with contextlib.closing(http.client.HTTPConnection('127.0.0.1',ports[dataset],timeout=5)) as conn:
            conn.request('GET',route,headers={'Connection':'close'})
            with conn.getresponse() as r:
                return r.status,r.getheader('Content-Type'),r.read(),r.getheader('X-Terra-Checksum')

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def cancelled_before_response(self):
            # Interrupted camera generations can ask for a different
            # terminal record depending on rAF cadence. Never synthesize a
            # response for an uncaptured address. Only an actual closed
            # client socket, before any response bytes, is exempt from the
            # frozen-response requirement; a still-wanted address fails.
            until = time.monotonic()+1.5
            while time.monotonic()<until:
                readable,_,_=select.select([self.connection],[],[],max(0,min(.05,until-time.monotonic())))
                if readable:
                    try:
                        if not self.connection.recv(1,socket.MSG_PEEK|socket.MSG_DONTWAIT):
                            return True
                        return False
                    except (ConnectionResetError,BrokenPipeError):
                        return True
                    except BlockingIOError:
                        pass
            return False

        def response(self, route):
            if mode_scripts is not None:
                if route == '/favicon.ico':
                    return 204, None, b'', None  # Match the workstation server.
                if route in ('/assets/terra_browser_bundle.js', '/assets/terra_worker.js'):
                    mode_scripts.append('http://' + self.headers['Host'] + self.path)
            if route.startswith('/terra/v1/datasets/ps-1k/'):
                response=backend('ps-1k',route)
                planar_responses[response[0]]=planar_responses.get(response[0],0)+1
                return response
            if route == '/terra/v1/datasets/globe/manifest':
                return 200,'application/json',json.dumps(sequence_manifest if sequence_case else globe).encode(),None
            m = re.fullmatch(r'/terra/v1/datasets/globe/(roots?|detail|patches)/(-?\d+)/(-?\d+)/(-?\d+)',route)
            if m:
                if fault['status'] and m[1] in ('detail','patches'):
                    fault['served'] += 1
                    return fault['status'],'application/json',b'{"error":{"code":"gateway_failure"}}',None
                key = (1 if m[1] in ('root','roots') else 2,*map(int,m.groups()[1:]))
                if sequence_case:
                    value = sequence_records.get(key)
                    if value is None:
                        if interrupt_case and self.cancelled_before_response():
                            cancelled_unknown.append(key)
                            return None
                        failures.append(('uncaptured interaction terrain',key))
                        return 503,'text/plain',b'Uncaptured interaction terrain',None
                    status,body = value
                    if extended and key in added_keys:
                        supplement_matches.append(dict(key=list(key), status=status))
                    if cold_ground_case and delay_enabled:
                        # Delay exact observed terrain payloads, not the
                        # certificate result or the SDK's camera guard.
                        time.sleep(.100+(abs(key[1]*17+key[2]*31+key[3]*7)%101)*.001)
                    counts[status] += 1
                    return status,'application/octet-stream' if status == 200 else 'application/json',body,None
                response = backend('globe',route)
                status,_,body,_ = response
                expected = terrain.get(key)
                if ((expected and status!=expected[0]) or
                    (status==200 and (not expected or body!=expected[1])) or
                    (status==404 and (key[0]!=2 or json.loads(body).get('error',{}).get('code')!='patch_not_found')) or
                    status not in counts):
                    failures.append((key,status))
                    return 500,'text/plain',b'Frozen repository response mismatch',None
                counts[status] += 1
                return response
            if args.suite == 'zoom' and route.startswith(aerial):
                name, *coords = route[len(aerial):].split('/')
                first, last = zoom_sources[name]
                if not coords:
                    options = dict(id=name, minimumLevel=first, maximumLevel=last, tileSize=256,
                                   projection='EPSG:3857', url=route+'/{z}/{x}/{y}', attribution='Fixture')
                    return 200,'application/json',json.dumps(dict(kind='xyz',options=options)).encode(),None
                z,x,y = map(int,coords)
                assert first <= z <= last and 0 <= x < 2**z and 0 <= y < 2**z
                return 200,'image/png',zoom_tile(z),None
            if args.suite in ('zoom','terrain-only'):
                w = re.fullmatch(r'/terra/v1/imagery/tianditu/img-w/(\d+)/(\d+)/(\d+)\.jpg',route)
                if w:
                    z,x,y = map(int,w.groups())
                    assert 1 <= z <= 18 and 0 <= x < 2**z and 0 <= y < 2**z
                    return 200,'image/png',zoom_tile(z),None
            m = re.fullmatch(r'/terra/v1/imagery/(blue-marble|tianditu/img-c)/(\d+)/(\d+)/(\d+)\.jpg',route)
            if m:
                z,x,y=map(int,m.groups()[1:])
                if args.suite in ('zoom','terrain-only'):
                    return 200,'image/png',zoom_tile(z+1),None
                if interrupt_case and delay_enabled:
                    delayed_imagery_levels.append(z)
                    # Fixed measured latency distribution, no actual upstream:
                    # Taian live response P50=179ms, P95=725ms.
                    time.sleep(.725 if (z*31+x*17+y*7)%10==0 else .179)
                return 200,'image/png',marker_tile(z,x,y,m[1] if wheel_calibration else None,coherence_case),None
            m = re.fullmatch(r'/terra/v1/imagery/ps-1k/(\d+)/(\d+)/(\d+)\.jpg',route)
            if m:
                z,x,y=map(int,m.groups())
                file = planar/'texture'/f'{z:02}'/'0000'/f'{x:04}'/'0000'/f'{y:04}.jpg'
                if file.is_file():
                    planar_imagery_levels[z]=planar_imagery_levels.get(z,0)+1
            else:
                folder = out if route.startswith(('/consumer/','/reprojected/')) else site
                file=(folder/route.lstrip('/')).resolve()
                if not file.is_relative_to(folder):
                    return 404,'text/plain',b'',None
                if file.is_dir(): file=file/'index.html'
            if args.suite == 'zoom' and route == '/demo/globe/':
                meta = f'<meta name="terra-local-imagery" data-root="{aerial}" content="{",".join(zoom_sources)}">'
                return 200,'text/html',file.read_bytes().replace(b'</head>',meta.encode()+b'</head>'),None
            if file.is_file(): return 200,mimetypes.guess_type(str(file))[0] or 'application/octet-stream',file.read_bytes(),None
            return 404,'text/plain',b'',None

        def do_POST(self):
            nonlocal delay_enabled
            delay_match = re.fullmatch(r'/__interrupt-delay/(0|1)',self.path)
            if (interrupt_case or cold_ground_case) and delay_match:
                delay_enabled = delay_match[1]=='1'
                self.send_response(204);self.end_headers()
                return
            match = re.fullmatch(r'/__fault/(0|404|500)', self.path)
            if not match:
                self.send_error(404)
                return
            fault['status'] = int(match[1])
            self.send_response(204)
            self.end_headers()

        def do_GET(self):
            route=urlsplit(self.path).path
            try:
                result=self.response(route)
                if result is None: return
                code,mime,body,checksum=result
            except Exception as error:
                failures.append((route,str(error)))
                code,mime,body,checksum=500,'text/plain',b'Local fixture failed',None
            self.send_response(code)
            self.send_header('Content-Type',mime or 'application/octet-stream')
            self.send_header('Content-Length',str(len(body)))
            if checksum: self.send_header('X-Terra-Checksum',checksum)
            self.end_headers()
            try: self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError): pass

    report={'fixtureId':fixture_id,'release':release['runtime'],'cases':{},'passed':False,
            'downloadManifestSha256':download_manifest}
    if has_sequence:
        report['interactionFixtureSha256'] = sequence_id
        report['terrainFixture'] = l20_descriptor() if l20 else fixture_descriptor(extended)
    cases={'consumer':'consumer/example.html','globe-worker':'demo/globe/','planar':'demo/planar/','globe-direct':'demo/globe/?execution=direct',
           'globe-webgl1':'demo/globe/?webgl=1'}
    cases.update({'wheel-blue-marble':'demo/globe/','wheel-tianditu':'demo/globe/'})
    for group in ('terrain','imagery','joint'):
        for execution in ('direct','worker'):
            route='demo/globe/?imagery=tianditu-img-c&profile=desktop'
            if execution=='direct':
                route+='&execution=direct'
            cases[f'pan-{group}-{execution}']=route
    for execution in ('direct','worker'):
        route='demo/globe/?imagery=blue-marble&profile=desktop'
        if execution=='direct':
            route+='&execution=direct'
        cases[f'pan-joint-{execution}-blue-marble']=route
    for execution in ('direct','worker'):
        suffix='&execution=direct' if execution=='direct' else ''
        cases[f'operations-globe-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'operations-planar-{execution}']='demo/planar/?profile=desktop'+suffix
        cases[f'interaction-taian-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-interrupt-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-outward-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-outward-sweep-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-outward-scale-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-orbit-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-orbit-tilt-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-orbit-resident-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-coherent-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-wide-ready-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
        cases[f'interaction-cold-refining-{execution}']='demo/globe/?imagery=tianditu-img-c&profile=desktop'+suffix
    cases['interaction-taian-pressure']='demo/globe/?imagery=tianditu-img-c&profile=mobile&execution=direct'
    def suite_for(name):
        if name.startswith(('interaction-outward-', 'interaction-orbit-', 'interaction-wide-ready-', 'interaction-cold-refining-', 'interaction-coherent-')): return 'visual'
        if name.startswith('interaction-interrupt-'): return 'interrupt'
        if name.endswith('-pressure'): return 'pressure'
        if name.startswith(('pan-','interaction-taian-')): return 'continuity'
        return 'basic'
    if args.suite == 'modes':
        # Start on the same-origin download page so the driver can attach
        # console and exception listeners before the demo starts loading.
        cases = {f'mode-{source}-webgl{gl}-{execution}': 'downloads/'
                 for source in ('blue-marble', 'tianditu-img-c', 'ps-1k')
                 for gl in (1, 2) for execution in ('worker', 'direct')}
    elif args.suite == 'zoom':
        # Keep the historical 42 product cases and 12 mode cases comparable.
        cases = {f'interaction-zoom-{source}-{execution}':
                 f'demo/globe/?imagery={source}&profile=desktop&execution={execution}&terrainDataMaxLevel=21'
                 for source in ('tianditu-img-c', 'tianditu-img-w', *zoom_sources) for execution in ('direct','worker')}
    elif args.suite == 'terrain-only':
        cases = {f'interaction-terrain-only-webgl{gl}-{execution}':
                 f'demo/globe/?imagery=none&profile=desktop&webgl={gl}&execution={execution}&terrainDataMaxLevel=21'
                 for gl in (1,2) for execution in ('direct','worker')}
    elif args.suite and args.suite != 'all':
        cases={name:route for name,route in cases.items() if suite_for(name)==args.suite}
    report['suite'] = args.suite or ('selected' if args.case else 'all')
    if args.case:
        unknown=set(args.case)-cases.keys()
        if unknown:
            parser.error(f'Unknown offline product cases: {sorted(unknown)}')
        cases={name:cases[name] for name in dict.fromkeys(args.case)}
    class FixtureServer(http.server.ThreadingHTTPServer):
        daemon_threads = False

    processes = []
    def stop(process):
        process.terminate()
        try: process.wait(timeout=5)
        except subprocess.TimeoutExpired: process.kill();process.wait()

    with contextlib.ExitStack() as stack:
        stack.callback(lambda: (out/'report.json').write_text(json.dumps(report,indent=2)+'\n'))
        def record_cleanup():
            report['nativeExit']=[p.returncode for p in processes]
            if any(p.returncode != 0 for p in processes):
                report['passed']=False
                raise RuntimeError('Terrain fixture did not stop cleanly')
        stack.callback(record_cleanup)
        for dataset,base in [('ps-1k',planar/'terrain'),('globe',globe_base)]:
            with socket.socket() as sock:
                sock.bind(('127.0.0.1',0))
                ports[dataset]=sock.getsockname()[1]
            log_path=out/(dataset+'.log')
            log=stack.enter_context(log_path.open('w'))
            process=subprocess.Popen([native_bin/'terra_terrain_service','--dataset-id',dataset,
                '--terrain',base,'--bind','127.0.0.1','--port',str(ports[dataset]),'--min-level','0','--max-level','30'],stdout=log,stderr=log)
            processes.append(process)
            stack.callback(stop,process)
            for _ in range(100):
                if process.poll() is not None: raise RuntimeError(dataset+' service exited')
                if 'ready address' in log_path.read_text(): break
                time.sleep(.05)
            else: raise RuntimeError(dataset+' startup deadline exceeded')
        status,_,body,_=backend('globe','/terra/v1/datasets/globe/manifest')
        actual=json.loads(body)
        assert status==200 and all(actual[k]==globe[k] for k in ('transform','height_scale','patch_dim','levels'))
        server=stack.enter_context(FixtureServer(('127.0.0.1',0),Handler))
        thread=threading.Thread(target=server.serve_forever)
        thread.start()
        try:
            with contextlib.closing(http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=10)) as conn:
                conn.request('GET','/downloads/')
                with conn.getresponse() as response:
                    assert response.status==200
                    page=response.read().decode()
                match=re.search(r'<a\s+[^>]*data-release-asset="web"[^>]*href="([^"]+)"',page)
                assert match and '/downloads/'+match[1]==release['web']
                conn.request('GET',release['web'])
                with conn.getresponse() as response:
                    assert response.status==200 and digest(response.read())==release['webSha256']
            report['downloadSha256']=release['webSha256']
            if l20:
                # A different frame cadence can skip these optional refinements.
                # Exercise both real responses without counting them as browser traffic.
                sequence_case = True
                report['l20Probes'] = []
                for key in sorted(L20_KEYS):
                    path = '/terra/v1/datasets/globe/patches/%d/%d/%d' % key[1:]
                    with contextlib.closing(http.client.HTTPConnection('127.0.0.1',server.server_port,timeout=5)) as conn:
                        conn.request('GET',path)
                        with conn.getresponse() as response:
                            data = response.read()
                            assert response.status == 200 and data == sequence_records[key][1]
                    report['l20Probes'].append(dict(key=list(key), bytes=len(data), sha256=digest(data)))
                assert len(supplement_matches) == len(L20_KEYS)
                supplement_matches.clear()
                counts[200] -= len(L20_KEYS)
                sequence_case = False
            for name, route in cases.items():
                wheel_calibration = name.startswith('wheel-')
                sequence_case = name.startswith('interaction-')
                interrupt_case = name.startswith(('interaction-interrupt-', 'interaction-outward-', 'interaction-orbit-'))
                cold_ground_case = name.startswith('interaction-cold-refining-')
                coherence_case = name.startswith(('interaction-coherent-', 'interaction-orbit-resident-', 'interaction-orbit-tilt-'))
                delay_enabled = False
                delayed_imagery_levels.clear()
                failure_start,cancelled_start=len(failures),len(cancelled_unknown)
                match_start = len(supplement_matches)
                if mode_scripts is not None:
                    mode_scripts.clear()
                try:
                    exercise(out, name, f'http://127.0.0.1:{server.server_port}/{route}', args.browser, bootstrap, report,
                             calibrated=wheel_calibration, headed=args.headed, scripts=mode_scripts)
                    if name.startswith('interaction-outward-scale-'):
                        assert 0 < len(delayed_imagery_levels) <= 170, ('Excess imagery GETs', len(delayed_imagery_levels))
                except AssertionError:
                    # Collect the remaining independent cases of the historical
                    # track. Keep the 503, failed case and nonzero suite exit.
                    if (extended or not sequence_case or report['suite'] != 'all' or args.case or
                            not known_frozen_gap(report['cases'].get(name, {}), failures[failure_start:])):
                        raise
                    print(name, 'failed (known frozen terrain gap)', flush=True)
                finally:
                    if name in report['cases']:
                        if name.startswith('interaction-outward-scale-'):
                            report['cases'][name]['imageryGETs'] = delayed_imagery_levels.copy()
                        report['cases'][name]['fixtureMismatches']=failures[failure_start:]
                        report['cases'][name]['supplementMatches']=supplement_matches[match_start:]
                        report['cases'][name]['cancelledUncapturedBeforeResponse']=cancelled_unknown[cancelled_start:]
            if failures:
                raise AssertionError(f'{len(failures)} fixture mismatches, see repositoryMismatches')
            if any(name!='planar' and not name.startswith('operations-planar-') for name in cases):
                assert counts[404]>0 and counts[200]>0
            if any(name=='planar' or name.startswith(('operations-planar-', 'mode-ps-1k-')) for name in cases):
                assert planar_responses.get(200,0)>0 and planar_imagery_levels
            if any(name.startswith('operations-planar-') for name in cases):
                assert planar_imagery_levels.get(2,0)>0
            report['passed']=True
        finally:
            server.shutdown();thread.join();server.server_close()
            report.update(fixtureClosed=not thread.is_alive(),faultResponses=fault['served'],
                          recordResponses=counts,planarResponses=planar_responses,planarImageryLevels=planar_imagery_levels,
                          repositoryMismatches=failures,cancelledUncapturedBeforeResponse=cancelled_unknown)


def check_sequence_trace(case):
    """Score the continuously sampled accepted/requested pose as well as
    action endpoints. A transient altitude ratchet must fail, too."""
    record = json.loads((case/'case.json').read_text())
    guards = record['trace']['guards']
    assert guards
    for row in record['actions']:
        if 'wheel' in row['name'] or 'zoom' in row['name']:
            continue
        wanted = row['before']['view']['rangeMeters']
        tolerance = max(.01,wanted*.000001)
        for guard in guards:
            if row['before']['at'] <= guard['at'] <= row['after']['at']:
                assert abs(guard['range']-wanted) <= tolerance, (row['name'],'transient accepted range',guard)
                assert abs(guard['intent']-wanted) <= tolerance, (row['name'],'transient requested range',guard)
    for guard in guards:
        ground = guard['ground']
        assert not ground.get('pending'), ('Browse camera waited for terrain',guard)
        if ground.get('minimumEyeHeightMeters') is not None:
            assert ground['eyeHeightMeters'] + .01 >= ground['minimumEyeHeightMeters'], (
                'Resident ground floor violated',guard)


def check_pixels(case,name):
    def read(label):
        with Image.open(case/(label+'.png')) as im: return im.convert('RGB')
    if name.startswith('interaction-terrain-only-'):
        # Sample the unobscured central globe, away from all controls.
        for label in ('bare','revisit'):
            image = read(label)
            w,h = image.size
            center = image.crop((w//2-h//5, h*3//10, w//2+h//5, h*7//10))
            assert max(ImageStat.Stat(center).stddev) > 6, 'Flat or empty terrain-only framebuffer'
        return
    if name.startswith('interaction-zoom-'):
        # Independently verify that both measured levels reach the framebuffer.
        # Terrain lighting scales all three channels. Compare chromaticity.
        colors = read('mixed').getcolors(1 << 18)
        for marker in (*ZOOM_COLORS.values(), OTHER_ZOOM):
            red,green,blue = marker
            count = sum(n for n,(r,g,b) in colors if max(r,b) > 100 and
                        max(abs(red*b-blue*r),abs(red*g-green*r),abs(green*b-blue*g)) < 500)
            if marker == OTHER_ZOOM:
                assert count < 100, ('Unexpected level in mixed view', count)
            else:
                assert count > 1000, ('Missing service zoom color', marker, count)
        return
    if name.startswith(('interaction-wide-ready-', 'interaction-cold-refining-', 'interaction-coherent-', 'interaction-orbit-resident-', 'interaction-orbit-tilt-')):
        record=json.loads((case/'case.json').read_text())
        assert record['cleanup']=={'cpu':0,'gpu':0,'requests':0,'core':True}
        assert record['status']=='passed'
        return
    if name.startswith(('interaction-outward-', 'interaction-orbit-')):
        data=json.loads((case/'case.json').read_text())
        assert data['final']['scene']['coverage']['current']
        if name.startswith('interaction-outward-sweep-'):
            assert data['sweep'] and data['final']['scene']['imagery']['coherence']['uniformLevel']==14
        elif name.startswith('interaction-outward-scale-'):
            assert data['scale']['tileCount'] <= 110 and data['scale']['elapsedMs'] <= 11000
        elif data['kind']=='outward':
            assert len(data['visual'])==2 and all(row['rows'] for row in data['visual'])
        else:
            assert data['orbit']['cold']['changes']>=12 and data['orbit']['newPullback']['changes']>=12
        return
    if name.startswith('interaction-interrupt-'):
        data=json.loads((case/'case.json').read_text())
        partial=data['partial']
        assert partial['imageryWork'] and partial['stage']['pending']>0 and partial['physical']>=6
        assert partial['stage']['coherence']['coherent'] and not partial['terrainRequests']['active']
        at=data['interruptAt']
        incoming=next(x for x in data['actions'] if x['name']=='zoom-in-12-during-imagery')
        end=incoming['after']['at']
        start=incoming['before']['at']
        wheel=next(e for e in data['trace']['events'] if e['type']=='wheel' and start<=e['at']<=end)
        assert wheel['trusted'] and wheel['delta']<0
        assert at==next(f['at'] for f in data['trace']['flushes'] if wheel['at']<=f['at']<=end and f['input']>=start)
        assert partial['stage']['version']==partial['desired']
        assert any(t['version']==partial['desired'] and t.get('error')=='AbortError' and t['at']<=at<=t['end']<=end
                   for t in data['trace']['transfers'])
        assert data['final']['scene']['coverage']['current']
        return
    if name.startswith('interaction-'):
        check_sequence_trace(case)
        return
    if name.startswith(('pan-', 'operations-')):
        # The driver verifies the submitted GPU geometry and imagery in
        # an independent framebuffer at the initial, moving and settled poses.
        return
    if name.startswith('flight-'):
        paris, beijing = read('paris'), read('beijing')
        assert ImageChops.difference(paris,beijing).getbbox(), 'Flight destinations rendered identical center pixels'
        return
    if name.startswith('wheel-'):
        assert ImageChops.difference(read('before'),read('after')).getbbox(), 'Wheel input left the map unchanged'
        return
    if name=='consumer':
        im = read('consumer')
        blue = sum(b > 1.3*g and g > 1.5*r for r,g,b in im.getdata())
        assert blue > im.width*im.height*.6, 'Independent viewer did not draw the blue geographic fixture'
        return
    assert ImageChops.difference(read('initial'),read('moved')).getbbox(), 'Camera input left the map unchanged'
    if name=='planar' or name.startswith(('deployed-', 'mode-ps-1k-')): return
    def marked(im):
        return sum(r>1.5*g and r>1.5*b for r,g,b in im.getdata())/(im.width*im.height)
    assert marked(read('destination'))>.6, 'Geographic destination marker missing'
    if name=='globe-worker':
        image = read('new-source')
        assert marked(image)<.1, 'Old source still displayed'
        # Use the color of the actual offline-reprojected Beijing texel.
        # Lighting scales all three channels; compare their proportions.
        with Image.open(case.parent/'reprojected/0/3/0.png') as tile:
            texel = tile.convert('RGB').getpixel((int((116.5623-90)/90*256),int((90-40.7486)/90*256)))
        observed = ImageStat.Stat(image).mean
        brightness = sum(observed)/sum(texel)
        assert .25 < brightness < 1.5 and all(abs(c-brightness*t)<6 for c,t in zip(observed,texel)), (
            'Wrong reprojected destination imagery',observed,texel)
        delta=ImageChops.difference(read('restored'),read('new-source'))
        assert sum(max(p)>10 for p in delta.getdata())<delta.width*delta.height*.05, 'Restored source differs'


if __name__ == '__main__':
    main()
