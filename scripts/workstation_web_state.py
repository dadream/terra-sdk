"""Read the manual Web proxy's state without sending it another request."""
import subprocess


def upstream_state():
    properties = subprocess.check_output([
        'systemctl', '--user', 'show', 'terra-sdk-web-local.service', '-p', 'ActiveState', '-p', 'MainPID'
    ], text=True, timeout=5)
    state = dict(line.split('=', 1) for line in properties.splitlines())
    pid = int(state['MainPID'])
    sockets = subprocess.check_output(['ss', '-Hntp', 'state', 'established'], text=True, timeout=5)
    remaining = [line for line in sockets.splitlines() if f'pid={pid},' in line and '49.233.185.96:80' in line]
    return {'servicePid': pid, 'serviceActive': pid > 0 and state['ActiveState'] == 'active', 'upstreamSockets': remaining}
