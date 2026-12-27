#!/usr/bin/env python3
"""One bounded canary. All requests use a fresh socket and close it even on exceptions."""
import hashlib
import http.client
import ipaddress
import json
from pathlib import Path
import struct
import sys
from urllib.parse import urlsplit

from benchmark_terrain_service import records, fnv64


def verify(host, port, origin, candidate):
    if not ipaddress.ip_address(host).is_private or sys.flags.optimize:
        raise ValueError('Verification requires a local address and enabled checks')
    parsed = urlsplit(origin)
    assert parsed.scheme == 'http' and parsed.netloc == '49.233.185.96'

    def fetch(route, status=200, *, tag=None, body=None, stream=1):
        headers = {'Host': parsed.netloc, 'Connection': 'close', 'Accept-Encoding': 'identity'}
        if tag:
            headers['If-None-Match'] = tag
        if body:
            headers.update({'Origin': origin, 'Content-Type': f'application/vnd.terra.tiles-v{stream}'})
        conn = http.client.HTTPConnection(host, port, timeout=15)
        try:
            conn.request('POST' if body else 'GET', route, body=body, headers=headers)
            with conn.getresponse() as response:
                payload = response.read(8 * 1024 * 1024 + 1)
                assert response.status == status, (route, response.status, status)
                assert len(payload) <= 8 * 1024 * 1024
                return payload, {k.lower(): v for k, v in response.getheaders()}
        finally:
            conn.close()

    for asset in ('/assets/release.json', '/assets/terra_sdk.wasm', '/assets/terra_worker.js',
                  '/assets/terra_browser_bundle.js', '/site.js', '/demo/app.js', '/demo/viewer_status.js',
                  '/demo/imagery_stream.js'):
        assert fetch(asset)[0] == Path('site' + asset).read_bytes(), asset
    release = json.loads(Path('site/assets/release.json').read_bytes())
    version = release['version']
    assert release['tag'] == 'v' + version
    for name in ['SHA256SUMS', 'release_manifest.json', f'terra-sdk-{version}.spdx.json']:
        assert fetch('/downloads/' + name)[0] == (Path('site/downloads') / name).read_bytes()
    inventory = json.loads(Path('site/downloads/release_manifest.json').read_bytes())
    assert inventory['targets'] == ['web', 'npm', 'source']
    assert inventory['web_release_id'] == release['runtime']['id']
    for name in ('QUICKSTART', 'API_REFERENCE', 'DATA_AND_IMAGERY', 'ARCHITECTURE', 'RELEASE_NOTES'):
        route = '/docs/public/' + name + '.md'
        assert fetch(route)[0] == Path('site' + route).read_bytes()
    for key in ('web', 'source', 'npm'):
        assert release[key] == '/downloads/' + inventory[key + '_archive']
        assert hashlib.sha256(fetch(release[key])[0]).hexdigest() == release[key+'Sha256']
    html = fetch('/demo/globe/')[0]
    assert b'data-root="/terra/v1/imagery/aerial/"' in html and b'esri-world-imagery' in html
    fetch('/__local/imagery/status', 404)
    if not candidate:
        assert json.loads(fetch('/terra/v1/datasets/ps-1k/manifest')[0])['dataset_id'] == 'ps-1k'

    base = '/terra/v1/datasets/globe/'
    manifest, headers = fetch(base + 'manifest')
    fetch(base + 'manifest', 304, tag=headers['etag'])
    value = json.loads(manifest)
    assert value['dataset_id'] == 'globe'
    assert value['textures'][0]['url_template'] == '/terra/v1/imagery/blue-marble/{z}/{x}/{y}.jpg'
    url = '/terra/v1/datasets/' + value['content_revision'] + '/'
    assert value['endpoints']['detail'] == url + 'patches/{i}/{j}/{k}'
    package = value['bootstrap']
    assert package['url'] == url + 'bootstrap.bin'
    data = fetch(package['url'])[0]
    index = fetch(value['availability']['url'])[0]
    assert index == Path('snapshot/globe.availability.json').read_bytes()
    assert data == Path('snapshot/globe.bootstrap.bin').read_bytes()
    deck, digest = records(Path('snapshot/globe.bootstrap.bin'))
    assert package['checksum'] == 'fnv1a64:' + digest and len(data) == package['bytes']
    summary = json.loads(index)
    assert summary['prefix_closed'] and summary['detail_patch_count'] == 741992
    assert summary['max_reconstructable_level'] == value['availability']['max_reconstructable_level'] == 21
    record = next(row for row in deck if '/roots/' in row[0])
    route = record[0].replace(base, url)
    actual, headers = fetch(route)
    assert record[1] == actual
    fetch(route, 304, tag=headers['etag'])
    absent = next(row for row in deck if not row[1])
    miss, headers = fetch(absent[0].replace(base, url), 404)
    assert headers['x-terra-no-descendants'] == '1' and json.loads(miss)['error']['descendants'] == 'none'
    legacy = fetch(absent[0], 404)[0]
    assert 'descendants' not in json.loads(legacy)['error']
    detail, headers = fetch(url + 'patches/-134217728/109182976/-54394880')
    assert len(detail) == 107 and headers['x-terra-checksum'] == 'fnv1a64:' + fnv64(detail)

    layer = '/terra/v1/imagery/blue-marble/'
    tile, headers = fetch(layer + '0/0/0.jpg')
    assert tile.startswith(b'\xff\xd8') and headers['x-terra-imagery-stream'] == '1'
    stream, _ = fetch(layer + 'batch', body=struct.pack('<III', 0, 0, 0))
    assert struct.unpack_from('<HHI', stream) == (0, 200, len(tile)) and stream[16:] == tile
    for grid, epsg, rows in (('c', 4490, 1), ('w', 3857, 2)):
        layer_info = json.loads(fetch(f'/terra/v1/imagery/tianditu-img-{grid}/manifest')[0])
        assert layer_info['srs'] == f'EPSG:{epsg}' and layer_info['matrix']['level_zero_rows'] == rows
        assert layer_info['url_template'] == origin + '/terra/v1/imagery/tianditu/img-' + grid + '/{z}/{x}/{y}.jpg'
    wmts = '/terra/v1/imagery/tianditu/img-w/'
    fetch(wmts + '0/0/0.jpg', 400)
    fetch(wmts + 'batch', 400, body=struct.pack('<III', 19, 0, 0), stream=2)
    image, fields = fetch(wmts + '1/1/0.jpg')
    assert image.startswith(b'\xff\xd8\xff') and fields['x-terra-imagery-stream'] == '2'
    frames, fields = fetch(wmts + 'batch', body=struct.pack('<III', 1, 1, 0), stream=2)
    assert fields['content-type'] == 'application/vnd.terra.tiles-v2'
    assert struct.unpack_from('<HHI', frames) == (0, 200, len(image)) and frames[20:] == image
    bing = b'bing-aerial' in html
    with Path('.env').open() as settings:
        configured = {k for k, _, v in (line.partition('=') for line in settings)
                      if k in ('BING_MAPS_KEY', 'TERRA_BING_AERIAL_GENERATION') and v.strip()}
    assert bing == bool(configured), 'Bing configuration does not match the demo'
    if bing:
        path = '/terra/v1/imagery/aerial/bing-aerial'
        description = json.loads(fetch(path)[0])
        assert description['options']['id'] == 'bing-aerial'
        assert description['kind'] == ('metadata' if 'BING_MAPS_KEY' in configured else 'xyz')
        if description['kind'] == 'xyz':
            assert description['options']['url'] == path + '/{z}/{x}/{y}'
        address = '/0' if description['kind'] == 'metadata' else '/1/0/0'
        image, fields = fetch(path + address)
        assert fields['x-terra-imagery-stream'] == '2' and image.startswith(b'\xff\xd8')
        frames, fields = fetch(path + '/batch', body=struct.pack('<III', 1, 0, 0), stream=2)
        assert fields['content-type'] == 'application/vnd.terra.tiles-v2'
        assert struct.unpack_from('<HHI', frames) == (0, 200, len(image)) and frames[20:] == image
    print(json.dumps(dict(passed=True, candidate=candidate, bing=bing, tiandituW=True, runtime=release['runtime']['id'],
                          datasetRevision=value['content_revision'], bootstrapBytes=len(data),
                          records=len(deck), maximum=summary['max_reconstructable_level'])))


if __name__ == '__main__':
    verify(sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4] == 'candidate')
