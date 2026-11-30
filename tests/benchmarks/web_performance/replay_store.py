"""Content-addressed HTTP inputs for desktop Web measurements on the mounted data disk."""
import contextlib
import hashlib
import http.client
import json
from pathlib import Path
import re
import sqlite3
import threading


DATA_ROUTE = re.compile(r'/terra/v1/(?:datasets/globe/(?:manifest|(?:root|detail|roots|patches)/-?\d+/-?\d+/-?\d+)|imagery/(?:blue-marble|tianditu/img-c)/\d+/\d+/\d+\.jpg)')
SCHEMA = 'CREATE TABLE IF NOT EXISTS responses (path TEXT PRIMARY KEY, status INTEGER NOT NULL, mime TEXT NOT NULL, checksum TEXT, digest TEXT NOT NULL, body BLOB NOT NULL)'


class ReplayStore:
    def __init__(self, filename, acquire):
        self.path = Path(filename)
        self.acquire = acquire
        self.lock = threading.Lock()
        self.requests = 0
        self.bytes = 0
        self.missing = set()
        self.locks = {}
        self.db = sqlite3.connect(self.path if acquire else self.path.resolve().as_uri() + '?mode=ro',
                                  uri=not acquire, check_same_thread=False)
        if acquire:
            self.db.execute(SCHEMA)
        self.replay = None if acquire else {}
        self.replay_bytes = 0
        for route, status, mime, checksum, digest, body in self.db.execute(
                'SELECT path,status,mime,checksum,digest,body FROM responses'):
            if not DATA_ROUTE.fullmatch(route) or hashlib.sha256(body).hexdigest() != digest:
                self.db.close()
                raise ValueError('Input integrity failure at ' + route)
            if self.replay is not None:
                self.replay[route] = (status, mime, checksum, body)
                self.replay_bytes += len(body)

    def inventory(self):
        with self.lock:
            rows = list(self.db.execute('SELECT path,status,mime,checksum,digest,length(body) FROM responses ORDER BY path'))
        data = json.dumps(rows, separators=(',', ':')).encode()
        return {'rows': rows, 'sha256': hashlib.sha256(data).hexdigest()}

    def get(self, route):
        if not DATA_ROUTE.fullmatch(route):
            raise ValueError('Unexpected data URL ' + route)
        # The mounted disk stores the evidence. Its FUSE and block-device
        # latency must not enter a controlled-network trial's response time.
        if self.replay is not None:
            if route in self.replay:
                return self.replay[route]
            with self.lock:
                self.missing.add(route)
            raise KeyError('Uncaptured URL ' + route)
        with self.lock:
            gate = self.locks.setdefault(route, threading.Lock())
        with gate:
            with self.lock:
                result = self.db.execute('SELECT status,mime,checksum,body FROM responses WHERE path=?', (route,)).fetchone()
                if result:
                    return result
                self.requests += 1
                if self.requests > 20000 or self.bytes > 128 * 1024**2:
                    raise ValueError('Acquisition limit reached')
            # The workstation proxy alone owns upstream configuration and credentials.
            with contextlib.closing(http.client.HTTPConnection('127.0.0.1', 18766, timeout=15)) as conn:
                conn.request('GET', route, headers={'Connection': 'close'})
                with conn.getresponse() as response:
                    status, mime, checksum = response.status, response.getheader('Content-Type', ''), response.getheader('X-Terra-Checksum')
                    body = response.read(1024**2 + 1)
            if len(body) > 1024**2 or status not in (200, 404, 410):
                raise ValueError(f'Unrecordable response {status} for {route}')
            if '/datasets/' in route and status != 200:
                if status != 404 or not any('/'+part+'/' in route for part in ('patches','detail')) or json.loads(body)['error']['code'] != 'patch_not_found':
                    raise ValueError('Unexpected terrain response for ' + route)
            with self.lock, self.db:
                self.bytes += len(body)
                self.db.execute('INSERT OR IGNORE INTO responses VALUES (?,?,?,?,?,?)',
                                (route, status, mime, checksum, hashlib.sha256(body).hexdigest(), body))
                saved=self.db.execute('SELECT digest FROM responses WHERE path=?',(route,)).fetchone()[0]
                if saved != hashlib.sha256(body).hexdigest(): raise ValueError('Conflicting source bytes for '+route)
            return status, mime, checksum, body

    def close(self):
        self.db.close()
