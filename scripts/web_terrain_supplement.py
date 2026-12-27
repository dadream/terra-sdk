"""Read the immutable Taian Web supplement without changing the frozen map."""
import hashlib
import json
from pathlib import Path


SUPPLEMENT_ID = 'taian-interaction-20261224-r2'
SUPPLEMENT_SHA256 = '7b68fd2b4320feb80fc90ca162cda5273e5eef2222a2086cc3aa731dbd6486e5'
PARENT_SHA256 = '3b25f601ee42b692f275b2ada39786c09583d063010284282722566a8c4bcbb9'
PARENT_RECORDS_SHA256 = '6d1cc6ffad141637c7dae0baee97ba2d4f1e6fc5c45d84cc1d02c83e0fa86687'
FROZEN_FIXTURE_ID = 'c8147b1b20cf1b1868b856137f409fe5aa615292396b2ebb2ba1ba54426a3d2a'
SUPPLEMENTED_FIXTURE_ID = '334ea220440c76cd51bc87b348195c4ed32709fa3682dcdc7757e28adfe45ea6'
_BENCHMARKS = Path(__file__).resolve().parents[1] / 'testdata/benchmarks'
SUPPLEMENT_CATALOG = _BENCHMARKS / SUPPLEMENT_ID / 'records.json'
_PARENT_CATALOG = _BENCHMARKS / 'taian-interaction/records.json'
_EXPECTED = {(2, -134217728, 108003328, -48758784): 200,
             (2, -134217728, 112197632, -42991616): 200,
             (2, -134217728, 109051904, -53870592): 404,
             (2, -134217728, 109051904, -54132736): 404,
             (2, -134217728, 96468992, -8388608): 200}
_ABSENT = b'{"error":{"code":"patch_not_found"}}'
SUPPLEMENT_KEYS = frozenset(_EXPECTED)
L20_ID = 'taian-interaction-20261226'
L20_CATALOG = _BENCHMARKS / L20_ID / 'records.json'
L20_SHA256 = 'f7cbdaff2ce9e4dd9ede39849467488650c07eb7e827b6af2617851c821000c2'
L20_KEYS = frozenset((2, -134217728, 109182976, k) for k in (-54394880, -52297728))
EXTENDED_RECORDS_SHA256 = 'b32acd3f091f8fd9f3a66491e919896ebfb8bbdb32f9c683868ef6a8074ce2c0'


def l20_descriptor():
    return dict(name='extended-l20', parentSha256=EXTENDED_RECORDS_SHA256,
                supplementId=L20_ID, supplementSha256=L20_SHA256, records=9464,
                terrain200Id='9200aab1551e5220683ee801eae7b4d749a9bad24f64edb214297a73d5e31f3d')


def append_l20(records):
    """Append two independently captured successes. Never modify either comparison track."""
    if _fingerprint(records) != EXTENDED_RECORDS_SHA256 or L20_KEYS.intersection(records):
        raise ValueError('Expected unmodified extended replay')
    document = L20_CATALOG.read_bytes()
    if hashlib.sha256(document).hexdigest() != L20_SHA256:
        raise ValueError('Unexpected L20 catalog')
    capture = json.loads(document)
    parent = json.loads(SUPPLEMENT_CATALOG.read_bytes())
    if capture['manifestSha256'] != parent['source']['manifestSha256']:
        raise ValueError('Different L20 source manifest')
    body = L20_CATALOG.with_suffix('.bin').read_bytes()
    merged = dict(records)
    offset = 0
    for row in capture['records']:
        key, size = tuple(row['key']), row['bytes']
        data = body[offset:offset+size]
        if (key not in L20_KEYS or key in merged or row['status'] != 200 or len(data) != size
                or int.from_bytes(data[:4], 'little') != size - 4
                or hashlib.sha256(data).hexdigest() != row['sha256']):
            raise ValueError('Invalid captured L20 record')
        merged[key] = 200, data
        offset += size
    if offset != len(body) or merged.keys() - records.keys() != L20_KEYS:
        raise ValueError('Incomplete L20 capture')
    return merged


def known_frozen_keys(mismatches):
    try:
        return bool(mismatches) and all(
            kind == 'uncaptured interaction terrain' and isinstance(key, (list, tuple))
            and all(type(v) is int for v in key) and tuple(key) in _EXPECTED
            for kind, key in mismatches)
    except (TypeError, ValueError):
        return False


def known_frozen_gap(case, mismatches):
    """A failed old-track replay can continue only after a clean, attributable 503."""
    return (case.get('profileRemoved') is True and case.get('runnerExit') == 1 and
            case.get('status') == 'failed' and not case.get('cleanupError') and
            case.get('cleanup') == dict(cpu=0, gpu=0, requests=0, core=True) and
            'Terrain record returned HTTP 503' in str(case.get('error')) and
            known_frozen_keys(mismatches))


def fixture_descriptor(extended: bool):
    """Shared identity for the merged terrain inputs, including known 404s."""
    if type(extended) is not bool:
        raise TypeError('Expected a boolean terrain fixture selection')
    return dict(name='extended' if extended else 'frozen', parentSha256=PARENT_SHA256,
                supplementId=SUPPLEMENT_ID if extended else None,
                supplementSha256=SUPPLEMENT_SHA256 if extended else None,
                terrain200Id=SUPPLEMENTED_FIXTURE_ID if extended else FROZEN_FIXTURE_ID,
                records=9457 + len(_EXPECTED) if extended else 9457)


def _fingerprint(records):
    # Include the typed NoData responses, which the native 200-only repository omits.
    digest = hashlib.sha256()
    for key, (status, body) in sorted(records.items()):
        digest.update((' '.join(map(str, (*key, status, len(body)))) + '\n').encode('ascii'))
        digest.update(body)
    return digest.hexdigest()


def verify_terrain_parent(records):
    if (hashlib.sha256(_PARENT_CATALOG.read_bytes()).hexdigest() != PARENT_SHA256
            or _fingerprint(records) != PARENT_RECORDS_SHA256):
        raise ValueError('Terrain replay parent mismatch')


def supplement_terrain(manifest, records):
    """Validate the four-pack parent and return a separate, extended record map."""
    document = SUPPLEMENT_CATALOG.read_bytes()
    if hashlib.sha256(document).hexdigest() != SUPPLEMENT_SHA256:
        raise ValueError('Unexpected terrain supplement catalog')
    catalog = json.loads(document)
    if catalog['schema'] != 'terra.web-terrain-supplement.v1' or catalog['id'] != SUPPLEMENT_ID:
        raise ValueError('Unexpected terrain supplement identity')
    if any(manifest.get(k) != v for k, v in catalog['geometry'].items()):
        raise ValueError('Terrain supplement geometry mismatch')
    if records.keys() & _EXPECTED.keys():
        raise ValueError('Terrain supplement would overwrite an existing record')
    parent = catalog['parent']
    verify_terrain_parent(records)
    if parent['taianCatalogSha256'] != PARENT_SHA256 or parent['mergedRecordsSha256'] != PARENT_RECORDS_SHA256:
        raise ValueError('Terrain supplement parent mismatch')
    payload = SUPPLEMENT_CATALOG.with_suffix('.bin').read_bytes()
    if hashlib.sha256(payload).hexdigest() != catalog['sha256']:
        raise ValueError('Terrain supplement payload mismatch')
    result = dict(records)
    offset = 0
    for row in catalog['records']:
        key, status = tuple(row['key']), row['status']
        if (any(type(v) is not int for v in (*key, status)) or key in result
                or key not in _EXPECTED or status != _EXPECTED[key]):
            raise ValueError('Unexpected terrain supplement key or status')
        size = row['bytes']
        if type(row['offset']) is not int or row['offset'] != offset or type(size) is not int or size <= 0:
            raise ValueError('Invalid terrain supplement range')
        body = payload[offset:offset + size]
        if (size != len(body) or hashlib.sha256(body).hexdigest() != row['sha256']
                or (status == 404 and body != _ABSENT)
                or (status == 200 and (size <= 4 or int.from_bytes(body[:4], 'little') != size - 4))):
            raise ValueError('Invalid terrain supplement record')
        result[key] = status, body
        offset += size
    if offset != len(payload) or not _EXPECTED.keys() <= result.keys():
        raise ValueError('Incomplete terrain supplement')
    return result
