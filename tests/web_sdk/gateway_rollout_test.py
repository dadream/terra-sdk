"""Exercise route replacement and interrupted-deploy rollback without SSH."""
from pathlib import Path
import json
import os
import sys
import tempfile
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'scripts'), str(ROOT / 'deploy/lighthouse/gateway')]
import switch


def run():
    name = 'tgw-0123456789ab'
    other = 'tgw-ffffffffffff'
    original = (ROOT / 'deploy/lighthouse/Caddyfile').read_text() + '\n# independent site\n'
    candidate = switch.replace_routes(original, name)
    assert candidate.count(name) == 1 and candidate.endswith('# independent site\n')
    assert 'reverse_proxy terrain-1k:8080' in candidate and 'no-cache, must-revalidate' in candidate
    assert switch.replace_routes(candidate, name) == candidate
    assert switch.replace_routes(original, other) == switch.replace_routes(candidate, other)
    for invalid in ('', original + original):
        try:
            switch.replace_routes(invalid, name)
        except RuntimeError:
            continue
        raise AssertionError('Unexpected edge layout accepted')

    prior = '/srv/terra/sites/previous'
    descriptor = b'{"version":"0.1.0"}'
    class Server:
        def __init__(self, *args, **kwargs):
            self.status = 200
        def request(self, *args, **kwargs):
            assert args == ('GET', '/assets/release.json')
        def getresponse(self):
            return self
        def read(self, maximum):
            return descriptor
        def __enter__(self):
            return self
        def __exit__(self, *args):
            pass
        def close(self):
            pass

    def sudo(*args):
        if args[0] == 'cat':
            return live['edge']
        if args[0] == 'install':
            live['edge'] = Path(args[-2]).read_text()
            return ''
        if args[0] == 'sed':
            return live['site']
        raise AssertionError(args)

    with tempfile.TemporaryDirectory(dir=ROOT / 'viewer_verify_output') as d:
        folder = Path(d) / name
        folder.mkdir()
        previous = Path.cwd()
        os.chdir(folder)
        try:
            backup = switch.BACKUP
            backup.mkdir()
            (backup / 'site').write_text(prior)
            (backup / 'Caddyfile').write_text(original)
            (backup / 'pending.json').write_text(json.dumps(dict(name=name, edge=switch.digest(candidate),
                original=switch.digest(original), site=switch.digest(prior))))
            with patch.object(switch, 'sudo', sudo), patch.object(switch, 'restart') as restart, \
                    patch.object(switch, 'validate_site', return_value=descriptor), \
                    patch.object(switch, 'set_site', lambda x: live.update(site=x)), \
                    patch.object(switch.http.client, 'HTTPConnection', Server):
                for edge, site in ((candidate+'# changed', prior), (candidate, '/srv/terra/sites/newer')):
                    live = dict(edge=edge, site=site)
                    try:
                        switch.restore()
                    except AssertionError:
                        assert live == dict(edge=edge, site=site)
                    else:
                        raise AssertionError('Rollback overwrote host edits')
                restart.assert_not_called()
                for edge, site in ((original, prior), (candidate, prior), (candidate, str(folder/'site'))):
                    live = dict(edge=edge, site=site)
                    switch.restore()
                    assert live == dict(edge=original, site=prior)
                    (backup / 'restored.ok').unlink()
                assert restart.call_count == 3
        finally:
            os.chdir(previous)
    print('Gateway route isolation and interrupted activation recovery passed')


if __name__ == '__main__':
    run()
