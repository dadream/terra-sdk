#!/usr/bin/env python3
"""Switch only Terra routes and site mount. Preserve all other virtual hosts."""
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time

from verify import verify


ROOT = Path('/opt/terra')
CADDY = ROOT / 'deploy/Caddyfile'
ENV = ROOT / '.env'
COMPOSE = ROOT / 'deploy/compose.yaml'
BACKUP = Path('rollback')


def run(*args, **kwargs):
    return subprocess.run(args, check=True, timeout=90, **kwargs)


def sudo(*args):
    return run('sudo', '-n', *args, stdout=subprocess.PIPE).stdout.decode()


def replace_routes(text, alias):
    if not re.fullmatch('tgw-[a-f0-9]{12}', alias):
        raise ValueError('Invalid gateway alias')
    begin, end = '# BEGIN terra-gateway', '# END terra-gateway'
    block = f"""{begin}
    @gateway path /terra/v1/datasets/globe/* /terra/v1/datasets/globe-* /terra/v1/imagery/* /demo/globe/ /demo/globe/index.html
    handle @gateway {{
        header Access-Control-Expose-Headers "ETag, X-Terra-Format-Version, X-Terra-Checksum, X-Terra-No-Descendants, X-Terra-Imagery-Stream"
        reverse_proxy {alias}:8080
    }}
    {end}"""
    if begin in text:
        pattern = re.escape(begin) + r'.*?' + re.escape(end)
    else:
        pattern = (r'handle /terra/v1/datasets/globe/\* \{\s*reverse_proxy terrain-globe:8080\s*\}'
                   r'\s*handle /terra/v1/imagery/\* \{\s*reverse_proxy imagery:8080\s*\}')
    updated, count = re.subn(pattern, block, text, flags=re.S)
    if count != 1:
        raise RuntimeError('Unexpected routing layout')
    # Keep release descriptors and non-revisioned worker requests fresh.
    updated = updated.replace('/demo/styles.css /demo/app.js\n',
                              '/demo/styles.css /demo/app.js /demo/imagery_stream.js /demo/viewer_status.js /demo/navigation_scenarios.js\n')
    return updated.replace('header @static Cache-Control "public, max-age=3600, must-revalidate"',
                           'header @static Cache-Control "no-cache, must-revalidate"')


def validate_site(folder):
    if not re.fullmatch(r'/srv/terra/(?:sites|gateways)/[A-Za-z0-9._/-]+', folder) or '..' in folder:
        raise ValueError('Invalid site path')
    data = Path(folder, 'assets/release.json').read_bytes()
    if not json.loads(data).get('version'):
        raise ValueError('Invalid release descriptor')
    return data


def set_site(folder):
    # Edit only the site pointer. Keep credentials on this host and out of
    # stdout, process arguments, saved metadata and repository artifacts.
    validate_site(folder)
    sudo('sed', '-i', 's|^TERRA_SITE_DIR=.*$|TERRA_SITE_DIR=' + folder + '|', ENV)


def restart():
    sudo('docker', 'compose', '--env-file', ENV, '-f', COMPOSE, 'up', '-d', '--no-deps',
         '--force-recreate', 'edge')
    for _ in range(12):
        if sudo('docker', 'inspect', '-f', '{{.State.Running}}', 'terra-edge-1').strip() == 'true':
            time.sleep(1)
            return
        time.sleep(1)
    raise RuntimeError('Edge failed to start')


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def restore():
    # A disconnect can happen between either of the two writes and the
    # verification. Do not require an active marker, or overwrite a newer
    # release or independent edits made on the host.
    state = json.loads((BACKUP / 'pending.json').read_text())
    assert not (BACKUP / 'restored.ok').exists() and state['name'] == Path.cwd().name
    site = (BACKUP / 'site').read_text().strip()
    assert digest(site) == state['site']
    assert digest((BACKUP / 'Caddyfile').read_text()) == state['original']
    assert digest(sudo('cat', CADDY)) in (state['edge'], state['original'])
    assert sudo('sed', '-n', 's/^TERRA_SITE_DIR=//p', ENV).strip() in (site, str(Path.cwd() / 'site'))
    descriptor = validate_site(site)
    sudo('install', '-m', '0644', BACKUP / 'Caddyfile', CADDY)
    set_site(site)
    restart()
    assert sudo('cat', CADDY) == (BACKUP / 'Caddyfile').read_text()
    assert sudo('sed', '-n', 's/^TERRA_SITE_DIR=//p', ENV).strip() == site
    connection = http.client.HTTPConnection('127.0.0.1', 80, timeout=5)
    try:
        connection.request('GET', '/assets/release.json', headers={'Host':'49.233.185.96','Connection':'close'})
        with connection.getresponse() as response:
            assert response.status == 200 and response.read(65536) == descriptor
    finally:
        connection.close()
    (BACKUP / 'restored.ok').write_text(state['original'] + '\n')
    print('Previous edge and site pointer restored', flush=True)


def activate(folder):
    name = folder.name
    assert folder == Path('/srv/terra/gateways') / name and Path('candidate.ok').read_text().strip() == name
    run('sha256sum', '--quiet', '-c', 'files.sha256')
    run('sha256sum', '--quiet', '-c', 'snapshot.sha256')
    run('sha256sum', '--quiet', '-c', folder / 'database.sha256', cwd='/srv/terra/data/datasets/globe/v1/terrain')
    original = sudo('cat', CADDY)
    site = sudo('sed', '-n', 's/^TERRA_SITE_DIR=//p', ENV).strip()
    origin = sudo('sed', '-n', 's/^TERRA_PUBLIC_ORIGIN=//p', ENV).strip()
    assert origin == 'http://49.233.185.96' and site.startswith('/srv/terra/')
    validate_site(site)
    validate_site(str(folder / 'site'))
    candidate = replace_routes(original, name)
    Path('Caddyfile.next').write_text(candidate)
    image = sudo('docker', 'inspect', '--format', '{{.Config.Image}}', 'terra-edge-1').strip()
    sudo('docker', 'run', '--rm', '--network', 'none', '-e', 'TERRA_LIGHTHOUSE_IP=49.233.185.96', '-v',
         str(folder / 'Caddyfile.next') + ':/etc/caddy/Caddyfile:ro',
         image, 'caddy', 'validate', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile')
    assert sudo('cat', CADDY) == original and sudo('sed', '-n', 's/^TERRA_SITE_DIR=//p', ENV).strip() == site
    BACKUP.mkdir(mode=0o700)
    (BACKUP / 'Caddyfile').write_text(original)
    (BACKUP / 'site').write_text(site)
    state = dict(name=name, edge=digest(candidate), original=digest(original), site=digest(site))
    (BACKUP / 'pending.json').write_text(json.dumps(state) + '\n')
    try:
        sudo('install', '-m', '0644', 'Caddyfile.next', CADDY)
        set_site(str(folder / 'site'))
        restart()
        verify('127.0.0.1', 80, origin, False)
        Path('active.ok').write_text(json.dumps(state) + '\n')
    except BaseException:
        restore()
        raise


def main():
    if sys.flags.optimize:
        raise ValueError('Verification requires enabled checks')
    folder = Path.cwd()
    assert folder.parent == Path('/srv/terra/gateways') and re.fullmatch('tgw-[a-f0-9]{12}', folder.name)
    def interrupted(*args):
        raise KeyboardInterrupt()
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGHUP, interrupted)
    os.umask(0o077)
    lock = os.open(folder.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if sys.argv[1] == 'activate':
            activate(folder)
        elif sys.argv[1] == 'rollback':
            restore()
        else:
            raise ValueError('Expected activate or rollback')

    finally:
        os.close(lock)


if __name__ == '__main__':
    main()
