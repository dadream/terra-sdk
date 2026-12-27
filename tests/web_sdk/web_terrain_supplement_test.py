import hashlib
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'scripts'))
import verify_web_product as product
import web_terrain_supplement as terrain


def repository_id(records):
    digest = hashlib.sha256()
    for (kind, i, j, k), (status, body) in sorted(records.items()):
        if status == 200:
            digest.update(f'{kind} {i} {j} {k} {len(body)}\n'.encode('ascii'))
            digest.update(body)
    return digest.hexdigest()


class TerrainSupplementTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.base, partial = product.records()
        cls.manifest, cls.frozen, cls.catalog_hash = product.interaction_records(cls.base, partial)
        cls.document = terrain.SUPPLEMENT_CATALOG.read_bytes()
        cls.payload = terrain.SUPPLEMENT_CATALOG.with_suffix('.bin').read_bytes()

    def test_tracks_are_distinct_and_append_only(self):
        before = self.frozen.copy()
        extended = terrain.supplement_terrain(self.manifest, self.frozen)
        self.assertEqual(self.frozen, before)
        self.assertEqual(extended, terrain.supplement_terrain(self.base, self.frozen))
        self.assertEqual({k: extended[k] for k in self.frozen}, self.frozen)
        added = {k: extended[k] for k in extended.keys() - self.frozen.keys()}
        self.assertEqual({k: s for k, (s, _) in added.items()}, {
            (2, -134217728, 108003328, -48758784): 200,
            (2, -134217728, 112197632, -42991616): 200,
            (2, -134217728, 109051904, -53870592): 404,
            (2, -134217728, 109051904, -54132736): 404,
            (2, -134217728, 96468992, -8388608): 200})
        self.assertEqual(added[2, -134217728, 109051904, -53870592][1], b'{"error":{"code":"patch_not_found"}}')
        for flag, records, n in [(False, self.frozen, 9457), (True, extended, 9462)]:
            self.assertEqual(n, len(records))
            self.assertEqual(terrain.fixture_descriptor(flag), dict(
                name='extended' if flag else 'frozen', records=n, parentSha256=self.catalog_hash,
                supplementId='taian-interaction-20261224-r2' if flag else None,
                supplementSha256=hashlib.sha256(self.document).hexdigest() if flag else None,
                terrain200Id=repository_id(records)))
        with self.assertRaises(TypeError):
            terrain.fixture_descriptor('frozen')
        with self.assertRaisesRegex(ValueError, 'overwrite'):
            terrain.supplement_terrain(self.manifest, extended)

    def test_l20_is_separate_and_strict(self):
        extended = terrain.supplement_terrain(self.manifest, self.frozen)
        merged = terrain.append_l20(extended)
        self.assertEqual(len(extended), 9462)
        self.assertEqual(len(merged), terrain.l20_descriptor()['records'])
        self.assertEqual(repository_id(merged), terrain.l20_descriptor()['terrain200Id'])
        self.assertEqual(merged.keys() - extended.keys(), terrain.L20_KEYS)
        self.assertEqual({k: merged[k] for k in extended}, extended)
        self.assertEqual(sorted((merged[k][0], len(merged[k][1])) for k in terrain.L20_KEYS),
                         [(200, 107), (200, 682)])
        self.assertIsNone(merged.get((2,-134217728,109182976,-54394879)))
        for wrong in (self.frozen, merged):
            with self.assertRaisesRegex(ValueError, 'extended replay'):
                terrain.append_l20(wrong)
        with patch.object(Path, 'read_bytes', return_value=b'bad'):
            with self.assertRaisesRegex(ValueError, 'L20 catalog'):
                terrain.append_l20(extended)
        original = Path.read_bytes
        for altered in (b'', b'extra', bytes(789)):
            def read(path):
                return altered if path == terrain.L20_CATALOG.with_suffix('.bin') else original(path)
            with patch.object(Path, 'read_bytes', read), self.assertRaisesRegex(ValueError, 'L20 record'):
                terrain.append_l20(extended)

    def test_previous_supplement_is_preserved(self):
        current = json.loads(self.document)
        parent = current['parent']
        previous = terrain.SUPPLEMENT_CATALOG.parents[1] / parent['previousId'] / 'records.json'
        document = previous.read_bytes()
        payload = previous.with_suffix('.bin').read_bytes()
        self.assertEqual(parent['previousCatalogSha256'], hashlib.sha256(document).hexdigest())
        self.assertEqual(json.loads(document)['sha256'], hashlib.sha256(payload).hexdigest())
        self.assertEqual(current['records'][:-1], json.loads(document)['records'])
        self.assertEqual(self.payload[:current['records'][-1]['offset']], payload)
        self.assertEqual(self.payload[len(payload):], bytes.fromhex('06000000804000800000'))

    def test_frozen_continuation_requires_a_clean_known_failure(self):
        case = dict(status='failed', runnerExit=1, profileRemoved=True,
                    cleanup=dict(cpu=0, gpu=0, requests=0, core=True),
                    error='Error: Terrain record returned HTTP 503')
        keys = [('uncaptured interaction terrain', (2, -134217728, 109051904, -54132736))]
        self.assertTrue(terrain.known_frozen_gap(case, keys))
        self.assertTrue(terrain.known_frozen_gap(case, json.loads(json.dumps(keys))))
        for changes in [dict(profileRemoved=False), dict(cleanupError='still running'), dict(runnerExit=-9),
                        dict(status='passed'), dict(error='timeout'), dict(cleanup={})]:
            self.assertFalse(terrain.known_frozen_gap({**case, **changes}, keys))
        for bad in ([], [None], keys + [('uncaptured interaction terrain', [2, 0, 0, 0])],
                    [('other mismatch', keys[0][1])]):
            self.assertFalse(terrain.known_frozen_gap(case, bad))

    def test_geometry_and_entire_parent_are_bound(self):
        for key in ('codec', 'transform', 'patch_dim', 'srs'):
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, 'geometry'):
                terrain.supplement_terrain({**self.manifest, key: None}, self.frozen)
        damaged = self.frozen.copy()
        del damaged[next(k for k, (status, _) in damaged.items() if status == 404)]
        self.assertEqual(repository_id(damaged), terrain.FROZEN_FIXTURE_ID)
        with self.assertRaisesRegex(ValueError, 'parent'):
            terrain.supplement_terrain(self.manifest, damaged)

    def reject(self, document, payload, message, expected=None):
        with patch.object(terrain, 'SUPPLEMENT_CATALOG') as catalog, patch.object(
                terrain, 'SUPPLEMENT_SHA256', expected or hashlib.sha256(document).hexdigest()):
            catalog.read_bytes.return_value = document
            catalog.with_suffix.return_value.read_bytes.return_value = payload
            with self.assertRaisesRegex(ValueError, message):
                terrain.supplement_terrain(self.manifest, self.frozen)

    def test_integrity_and_record_constraints(self):
        self.reject(self.document + b' ', self.payload, 'catalog', terrain.SUPPLEMENT_SHA256)
        self.reject(self.document, self.payload[:-1], 'payload')
        # Even after updating the outer hashes, the expected key set and response format still apply.
        for change, reason in [({'status': 404}, 'status'), ({'key': [2, 0, 0, 0]}, 'key'),
                               ({'offset': 1}, 'range'), ({'sha256': '0' * 64}, 'record')]:
            doc = json.loads(self.document)
            doc['records'][0].update(change)
            self.reject(json.dumps(doc).encode(), self.payload, reason)
        doc = json.loads(self.document)
        row = doc['records'].pop()
        payload = self.payload[:row['offset']]
        doc['sha256'] = hashlib.sha256(payload).hexdigest()
        self.reject(json.dumps(doc).encode(), payload, 'Incomplete')
        body = b'{}'
        doc['records'].append(dict(row, bytes=len(body), sha256=hashlib.sha256(body).hexdigest()))
        doc['sha256'] = hashlib.sha256(payload + body).hexdigest()
        self.reject(json.dumps(doc).encode(), payload + body, 'record')


if __name__ == '__main__':
    unittest.main()
