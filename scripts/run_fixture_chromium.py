#!/usr/bin/env python3
"""Run a local SDK fixture with a temporary browser profile and verified teardown."""
from pathlib import Path
import os
import signal
import subprocess
import sys

from workstation_web_state import browser_profile


def main():
    output, browser = Path(sys.argv[1]), sys.argv[2]
    root = Path(__file__).resolve().parents[1]
    mount = root / 'viewer_verify_output'
    subprocess.run(['mountpoint', '-q', mount], check=True)
    output.resolve().relative_to(mount.resolve())
    next(mount.iterdir(), None)

    def interrupt(*_):
        raise KeyboardInterrupt

    signal.signal(signal.SIGTERM, interrupt)
    with browser_profile(browser, output) as profile:
        (output / 'profile-path.txt').write_text(str(profile))
        args = [os.getenv('WEB_SDK_NODE_BIN') or 'node', str(root / 'scripts/run_chromium_evidence.js'),
                '--browser', browser, '--profile', str(profile), *sys.argv[3:]]
        runner = subprocess.Popen(args)
        try:
            return runner.wait()
        finally:
            if runner.poll() is None:
                runner.terminate()
                try:
                    runner.wait(timeout=30)
                except subprocess.TimeoutExpired:
                    runner.kill()
                    runner.wait(timeout=5)


if __name__ == '__main__':
    sys.exit(main())
