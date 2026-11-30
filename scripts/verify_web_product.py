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

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'viewer_verify_output'


def digest(data):
    return hashlib.sha256(data).hexdigest()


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


@functools.lru_cache(maxsize=128)
def marker_tile(z, x, y, wheel_source=None):
    # Render the fixed geographic destination rectangle in red. Its screen
    # position is determined by the SDK's actual tile selection and UVs.
    span = 180 / (2**z)
    west, north = -180 + x*span, 90-y*span
    image = Image.new('RGB', (256,256), (32,112,190))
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


def exercise(out, name, url, browser, bootstrap, report, *, calibrated=False):
    case=out/name
    wheel = name.startswith('wheel-')
    driver = 'imagery_wheel_driver.js' if wheel else 'product_release_driver.js'
    profile=case/'profile'
    profile.mkdir(parents=True)
    with (case/'runner.log').open('w') as stream:
        args_run=['node','scripts/run_chromium_evidence.js','--browser',browser,'--profile',profile,
            '--url',url,'--local-fixture','1','--width','880','--height','660',
            '--driver-file',bootstrap,'--input-driver',ROOT/'tests/web_sdk'/driver,
            '--dom-output',case/'result.html','--log-output',case/'browser.log','--timeout','180']
        runner=subprocess.Popen(args_run,cwd=ROOT,stdout=stream,stderr=stream,
            env={**os.environ,'TERRA_PRODUCT_CASE_DIR':str(case),'TERRA_WHEEL_CALIBRATION':'1' if calibrated else '0'})
        try: rc=runner.wait(timeout=200)
        finally:
            if runner.poll() is None:
                runner.terminate()
                try: runner.wait(timeout=12)
                except subprocess.TimeoutExpired: runner.kill();runner.wait()
    record=json.loads((case/'case.json').read_text()) if (case/'case.json').exists() else {}
    report['cases'][name]=record
    record.update(runnerExit=rc, profileRemoved=not profile.exists())
    assert rc==0 and record.get('status')=='passed' and record['profileRemoved'], (name,record.get('error'),record.get('cleanupError'),case)
    try:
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
        assert release['runtime']['id']==manifest['id'] and release['runtime']['abi']==52
        for name in ('terra_browser_bundle.js','terra_worker.js','terra_sdk.wasm'):
            report['assets'][name] = digest(download('/assets/'+name))
            assert report['assets'][name]==manifest['files']['web/'+name]
        report['downloadSha256'] = digest(download(release['web']))
        assert report['downloadSha256']==release['webSha256']
        for mode in ('globe','planar'):
            exercise(out,'deployed-'+mode,f'http://127.0.0.1:{port}/demo/{mode}/',browser,bootstrap,report)
        for name in ('wheel-blue-marble','wheel-tianditu'):
            exercise(out,name,f'http://127.0.0.1:{port}/demo/globe/',browser,bootstrap,report)
        report['passed']=True
    finally:
        try:
            state = subprocess.check_output(['systemctl','--user','show','terra-sdk-web-local.service',
                '-p','ActiveState','-p','MainPID'],text=True)
            pid = int(re.search(r'^MainPID=(\d+)$',state,re.M)[1])
            assert pid>0 and 'ActiveState=active' in state
            # Inspect transport state on the workstation after browser teardown.
            sockets = subprocess.check_output(['ss','-Hntp','state','established'],text=True)
            remaining = [line for line in sockets.splitlines() if f'pid={pid},' in line and '49.233.185.96:80' in line]
            report.update(servicePid=pid,upstreamSockets=remaining)
            assert not remaining, remaining
        except BaseException:
            report['passed']=False
            raise
        finally:
            (out/'report.json').write_text(json.dumps(report,indent=2)+'\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--site', type=Path, default=ROOT/'workspace_old/site')
    parser.add_argument('--browser', default=os.environ.get('WEB_PRODUCT_BROWSER_BIN') or os.environ.get('WEB_SDK_BROWSER_BIN') or next(
        (shutil.which(name) for name in ('chromium','chromium-browser','google-chrome','google-chrome-stable')
         if shutil.which(name)), None))
    parser.add_argument('--deployed', action='store_true', help='Verify the workstation Web service on port 18766')
    args = parser.parse_args()
    if not args.browser:
        parser.error('Set WEB_SDK_BROWSER_BIN to the Chromium executable')
    subprocess.run(['mountpoint','-q',OUTPUT],check=True)
    next(OUTPUT.iterdir())
    def interrupted(*_):
        raise KeyboardInterrupt
    signal.signal(signal.SIGTERM,interrupted)
    if args.deployed:
        return deployed(args.browser)
    out = Path(tempfile.mkdtemp(prefix='web-product-', dir=OUTPUT))
    print(out, flush=True)
    site = args.site.resolve()
    release = json.loads((site/'assets/release.json').read_text())
    archive = site/release['web'].lstrip('/')
    assert digest(archive.read_bytes()) == release['webSha256']
    consumer = out/'consumer'
    consumer.mkdir()
    with tarfile.open(archive) as tar:
        for item in tar.getmembers():
            dest = (consumer/item.name).resolve()
            assert dest.is_relative_to(consumer) and item.isfile()
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(tar.extractfile(item).read())
    package = json.loads((consumer/'manifest.json').read_text())
    assert package['abi']==52 and package['protocol']==3 and package['version']==release['version']
    for name, expected in package['files'].items():
        assert digest((consumer/name).read_bytes()) == expected
        if name in ('terra_sdk.wasm','terra_browser_bundle.js','terra_worker.js'):
            assert digest((site/'assets'/name).read_bytes()) == expected
    subprocess.run(['python3','-B',ROOT/'tests/benchmarks/lightweight/mercator_fixture.py',out/'reprojected'],check=True)
    globe, terrain = records()
    native_bin = ROOT/'workspace_old/build/cmake'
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
    failures = []
    wheel_calibration = False
    ports = {}
    planar = ROOT/'testdata/datasets/ps_1k/reference'

    def backend(dataset,route):
        with contextlib.closing(http.client.HTTPConnection('127.0.0.1',ports[dataset],timeout=5)) as conn:
            conn.request('GET',route,headers={'Connection':'close'})
            with conn.getresponse() as r:
                return r.status,r.getheader('Content-Type'),r.read(),r.getheader('X-Terra-Checksum')

    class Handler(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def response(self, route):
            if route.startswith('/terra/v1/datasets/ps-1k/'):
                return backend('ps-1k',route)
            if route == '/terra/v1/datasets/globe/manifest':
                return 200,'application/json',json.dumps(globe).encode(),None
            m = re.fullmatch(r'/terra/v1/datasets/globe/(roots?|detail|patches)/(-?\d+)/(-?\d+)/(-?\d+)',route)
            if m:
                if fault['status'] and m[1] in ('detail','patches'):
                    fault['served'] += 1
                    return fault['status'],'application/json',b'{"error":{"code":"gateway_failure"}}',None
                key = (1 if m[1] in ('root','roots') else 2,*map(int,m.groups()[1:]))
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
            m = re.fullmatch(r'/terra/v1/imagery/(blue-marble|tianditu/img-c)/(\d+)/(\d+)/(\d+)\.jpg',route)
            if m:
                return 200,'image/png',marker_tile(*map(int,m.groups()[1:]),m[1] if wheel_calibration else None),None
            m = re.fullmatch(r'/terra/v1/imagery/ps-1k/(\d+)/(\d+)/(\d+)\.jpg',route)
            if m:
                z,x,y=map(int,m.groups())
                file = planar/'texture'/f'{z:02}'/'0000'/f'{x:04}'/'0000'/f'{y:04}.jpg'
            else:
                folder = out if route.startswith(('/consumer/','/reprojected/')) else site
                file=(folder/route.lstrip('/')).resolve()
                if not file.is_relative_to(folder):
                    return 404,'text/plain',b'',None
                if file.is_dir(): file=file/'index.html'
            if file.is_file(): return 200,mimetypes.guess_type(str(file))[0] or 'application/octet-stream',file.read_bytes(),None
            return 404,'text/plain',b'',None

        def do_POST(self):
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
                code,mime,body,checksum=self.response(route)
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

    report={'fixtureId':fixture_id,'release':release['runtime'],'cases':{},'passed':False}
    cases={'consumer':'consumer/example.html','globe-worker':'demo/globe/','planar':'demo/planar/','globe-direct':'demo/globe/?execution=direct',
           'globe-webgl1':'demo/globe/?webgl=1'}
    cases.update({'wheel-blue-marble':'demo/globe/','wheel-tianditu':'demo/globe/'})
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
            for name, route in cases.items():
                wheel_calibration = name.startswith('wheel-')
                exercise(out, name, f'http://127.0.0.1:{server.server_port}/{route}', args.browser, bootstrap, report,
                         calibrated=wheel_calibration)
            assert not failures and counts[404]>0 and counts[200]>0
            report['passed']=True
        finally:
            server.shutdown();thread.join();server.server_close()
            report.update(fixtureClosed=not thread.is_alive(),faultResponses=fault['served'],
                          recordResponses=counts,repositoryMismatches=failures)


def check_pixels(case,name):
    def read(label):
        with Image.open(case/(label+'.png')) as im: return im.convert('RGB')
    if name.startswith('wheel-'):
        assert ImageChops.difference(read('before'),read('after')).getbbox(), 'Wheel input left the map unchanged'
        return
    if name=='consumer':
        im = read('consumer')
        blue = sum(b > 1.3*g and g > 1.5*r for r,g,b in im.getdata())
        assert blue > im.width*im.height*.6, 'Independent viewer did not draw the blue geographic fixture'
        return
    assert ImageChops.difference(read('initial'),read('moved')).getbbox(), 'Camera input left the map unchanged'
    if name=='planar' or name.startswith('deployed-'): return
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
