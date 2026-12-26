"""Read local proxy state and manage temporary browser profiles for Web verification."""
import contextlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile


def upstream_state():
    properties = subprocess.check_output([
        'systemctl', '--user', 'show', 'terra-sdk-web-local.service', '-p', 'ActiveState', '-p', 'MainPID'
    ], text=True, timeout=5)
    state = dict(line.split('=', 1) for line in properties.splitlines())
    pid = int(state['MainPID'])
    sockets = subprocess.check_output(['ss', '-Hntp', 'state', 'established'], text=True, timeout=5)
    # Count all outbound connections owned by the workstation service,
    # including HTTPS CONNECT. Ignore users' inbound connections to 18766.
    # Keep remote addresses out of reports.
    remaining = []
    for line in sockets.splitlines():
        if f'pid={pid},' not in line:
            continue
        fields = line.split()
        if len(fields) < 4:
            raise RuntimeError('Cannot classify service socket')
        local, remote = fields[2:4]
        if not local.endswith(':18766'):
            remaining.append('data' if remote.endswith(':80') else 'https' if remote.endswith(':443') else 'other')

    return {'servicePid': pid, 'serviceActive': pid > 0 and state['ActiveState'] == 'active', 'upstreamSockets': remaining}


def uses_workstation_container(browser: str) -> bool:
    path = Path(shutil.which(browser) or browser)
    if not path.is_file():
        return False
    with path.open('rb') as stream:
        header = stream.read(4096)
        return (b'test_container="terra-sdk-chromium-hardware155-' in header or
                b'test_container="terra-sdk-firefox-aerial-' in header)


def new_browser_profile(fallback_dir: Path) -> Path:
    shm = Path('/dev/shm')
    try:
        fs_type = subprocess.check_output(
            ['findmnt', '-n', '-o', 'FSTYPE', '-T', str(shm)],
            text=True, timeout=5
        ).strip()
        if fs_type == 'tmpfs':
            return Path(tempfile.mkdtemp(prefix='terra-ux-profile-', dir=shm))
    except Exception:
        pass
    profile = fallback_dir / 'profile'
    profile.mkdir(parents=True, exist_ok=True)
    return profile


def close_workstation_browser(profile: Path, is_container_browser: bool):
    """Require the test's browser containers and temporary profile to be gone."""
    if is_container_browser:
        selectors = [
            'docker', 'ps', '-aq',
            '--filter', 'name=terra-sdk-chromium-hardware155-',
            '--filter', 'name=terra-sdk-firefox-aerial-',
            '--filter', f'volume={profile}',
        ]
        containers = subprocess.check_output(selectors, text=True, timeout=10).split()
        for container in containers:
            inspect = subprocess.run(
                ['docker', 'inspect', '--format', '{{json .Mounts}}', container],
                capture_output=True, text=True, timeout=10
            )
            if inspect.returncode and 'no such' in inspect.stderr.lower():
                continue
            inspect.check_returncode()
            mounts = json.loads(inspect.stdout)
            if not any(m['Type'] == 'bind' and m['Source'] == m['Destination'] == str(profile) for m in mounts):
                raise RuntimeError(f'Cannot verify ownership of browser container {container}')
            rm = subprocess.run(['docker', 'rm', '-f', container], capture_output=True, text=True, timeout=20)
            if rm.returncode and 'no such' not in rm.stderr.lower():
                raise RuntimeError(f'Failed to remove browser container {container}: {rm.stderr.strip()}')
        remaining = subprocess.check_output(selectors, text=True, timeout=10).split()
        if remaining:
            raise RuntimeError(f'Browser containers still attached to {profile}: {remaining}')
    if profile.exists():
        shutil.rmtree(profile, ignore_errors=False)


@contextlib.contextmanager
def browser_profile(browser: str, case_dir: Path):
    # A profile is temporary browser state, kept in RAM where
    # available. All reports, screenshots and logs stay on the data disk.
    container = uses_workstation_container(browser)
    profile = new_browser_profile(case_dir)
    try:
        yield profile
    finally:
        close_workstation_browser(profile, container)
