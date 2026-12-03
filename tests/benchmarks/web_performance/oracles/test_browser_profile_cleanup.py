import json
from pathlib import Path
import subprocess
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from run import close_workstation_browser, new_browser_profile


class BrowserProfileCleanupTest(unittest.TestCase):
    profile = Path('/dev/shm/terra-web-profile-contract')

    def mounts(self, source):
        return subprocess.CompletedProcess([], 0, json.dumps([
            {'Type': 'bind', 'Source': str(source), 'Destination': str(self.profile)}
        ]), '')

    @patch('run.tempfile.mkdtemp')
    @patch('run.subprocess.check_output')
    def test_profile_requires_tmpfs(self, check_output, mkdtemp):
        check_output.return_value = 'fuseblk\n'
        with self.assertRaisesRegex(OSError, 'tmpfs'):
            new_browser_profile()
        mkdtemp.assert_not_called()

    @patch('run.shutil.rmtree')
    @patch('run.subprocess.run')
    @patch('run.subprocess.check_output', side_effect=['owned\n', ''])
    def test_reaps_owned_container_before_removing_profile(self, _, commands, remove):
        commands.side_effect = [self.mounts(self.profile), subprocess.CompletedProcess([], 0, '', '')]
        with patch.object(Path, 'exists', return_value=True):
            close_workstation_browser(self.profile)
        self.assertEqual(commands.call_args.args[0], ['docker', 'rm', '-f', 'owned'])
        remove.assert_called_once_with(self.profile)

    @patch('run.shutil.rmtree')
    @patch('run.subprocess.run')
    @patch('run.subprocess.check_output', return_value='other\n')
    def test_refuses_to_reap_unverified_container(self, _, commands, remove):
        commands.return_value = self.mounts('/dev/shm/somebody-else')
        with self.assertRaisesRegex(RuntimeError, 'ownership'):
            close_workstation_browser(self.profile)
        self.assertEqual(commands.call_count, 1)
        remove.assert_not_called()

    @patch('run.shutil.rmtree')
    @patch('run.subprocess.run')
    @patch('run.subprocess.check_output', return_value='owned\n')
    def test_keeps_profile_when_container_has_not_exited(self, _, commands, remove):
        commands.side_effect = [self.mounts(self.profile), subprocess.CompletedProcess([], 0, '', '')]
        with self.assertRaisesRegex(RuntimeError, 'still own'):
            close_workstation_browser(self.profile)
        remove.assert_not_called()


if __name__ == '__main__':
    unittest.main()
