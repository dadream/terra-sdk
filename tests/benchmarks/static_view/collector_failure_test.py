#!/usr/bin/env python3
"""A failed browser attempt must remain auditable without inventing SDK cleanup."""
import contextlib
import hashlib
import io
import json
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))
import benchmark_static_view as collector


class CollectorFailureTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        subprocess.run(["mountpoint", "-q", str(ROOT / "viewer_verify_output")], check=True)
        cls.output = ROOT / "viewer_verify_output/collector_failure_contract"
        cls.output.mkdir(exist_ok=True)

    def collect(self, scenario):
        folder = Path(tempfile.mkdtemp(prefix=scenario + "-", dir=self.output))
        processes = []
        killed = []
        test = self

        def prepare(command, **kwargs):
            options = json.loads(command[-1])
            site = Path(options["output"]) / "site"
            site.mkdir()
            payload = b"mock fixture; not browser or SDK acceptance"
            (site / "fixture.txt").write_bytes(payload)
            inputs = {"assets": {"fixture.txt": {"sha256": hashlib.sha256(payload).hexdigest()}},
                      "configuration": {"acceptanceMs": 30000, "motion": {"durationMs": 1000}},
                      "mockProcessContract": True}
            (folder / "inputs.json").write_text(json.dumps(inputs))

        class Process:
            def __init__(self, command, **kwargs):
                self.pid = 900000 + len(processes)
                self.server = not processes
                self.returncode = None
                processes.append(self)

            def poll(self):
                return self.returncode

            def wait(self, timeout=None):
                if self.returncode is not None:
                    return self.returncode
                test.assertFalse(self.server, "Server must receive its own stop before waiting")
                if scenario == "timeout":
                    raise subprocess.TimeoutExpired("mock browser", timeout)
                if scenario == "interrupt":
                    raise KeyboardInterrupt()
                self.returncode = 1 if scenario in ("missing_dom", "runner_failure") else 0
                if scenario != "missing_dom":
                    report = {"status": "collected", "settled": True, "withinOriginalDeadline": True,
                              "cleanup": {"runtimeDestroyed": True, "managedBytes": 0, "producerStopped": True},
                              "final": {"sets": {"terrain": [], "imagery": []}}}
                    content = "not JSON" if scenario == "invalid_dom" else json.dumps(report)
                    (folder / "direct-1/dom.html").write_text('<pre id="report">' + content + '</pre>')
                return self.returncode

        def kill(pid, signum):
            matches = [p for p in processes if p.pid == pid]
            self.assertEqual(len(matches), 1, "Only an owned mock process may be stopped")
            killed.append(pid)
            matches[0].returncode = -signum

        socket = mock.MagicMock()
        socket.__enter__.return_value = socket
        socket.getsockname.return_value = ("127.0.0.1", 19001)
        socket.connect_ex.return_value = 0
        argv = ["benchmark_navigation.py", "--wasm", "mock.wasm", "--tile", "mock.png",
                "--browser", "mock-browser", "--output", str(folder), "--backend", "direct"]
        captured = io.StringIO()
        with mock.patch.object(sys, "argv", argv), \
                mock.patch.object(collector.subprocess, "run", side_effect=prepare), \
                mock.patch.object(collector.subprocess, "Popen", Process), \
                mock.patch.object(collector.socket, "socket", return_value=socket), \
                mock.patch.object(collector.os, "killpg", side_effect=kill), \
                mock.patch.object(collector.signal, "signal"), contextlib.redirect_stdout(captured):
            if scenario == "success":
                collector.main("navigation")
            elif scenario == "interrupt":
                with self.assertRaises(KeyboardInterrupt):
                    collector.main("navigation")
            elif scenario == "timeout":
                with self.assertRaises(subprocess.TimeoutExpired):
                    collector.main("navigation")
            else:
                with self.assertRaises((RuntimeError, ValueError, OSError)):
                    collector.main("navigation")
        (folder / "contract_stdout.log").write_text(captured.getvalue())
        receipt = json.loads((folder / "receipt.json").read_text())
        self.assertEqual(len(receipt["runs"]), 1, "The failed/unfinished attempt must not disappear")
        row = receipt["runs"][0]
        self.assertEqual(row["id"], "direct-1")
        self.assertEqual(row["runnerPid"], processes[1].pid)
        self.assertEqual(row["exitCode"], processes[1].returncode)
        self.assertTrue(row["runnerStopped"] and row["profileRemoved"])
        self.assertTrue(receipt["serverStopped"] and receipt["clientStopped"] and receipt["profilesRemoved"])
        self.assertTrue(receipt["inputsUnchanged"])
        self.assertIn(processes[0].pid, killed)
        self.assertTrue(all(p.poll() is not None for p in processes))
        if scenario == "success":
            self.assertTrue(receipt["collected"])
            self.assertEqual(row["status"], "collected")
            self.assertNotIn("collectionError", row)
        else:
            self.assertFalse(receipt["collected"])
            self.assertEqual(row["status"], "failed")
            self.assertTrue(row["collectionError"])
        if scenario in ("missing_dom", "invalid_dom", "timeout", "interrupt"):
            self.assertIsNone(row["runtimeCleanup"], "Unavailable browser cleanup is unknown, never zero")
        if scenario in ("timeout", "interrupt"):
            self.assertIn(processes[1].pid, killed)
            self.assertEqual(row["exitCode"], -signal.SIGTERM)
        if scenario == "runner_failure":
            self.assertEqual(row["browserReportedStatus"], "collected")
            self.assertEqual(row["runtimeCleanup"]["managedBytes"], 0)

    def test_success(self):
        self.collect("success")

    def test_missing_dom(self):
        self.collect("missing_dom")

    def test_invalid_dom(self):
        self.collect("invalid_dom")

    def test_timeout(self):
        self.collect("timeout")

    def test_interrupt(self):
        self.collect("interrupt")

    def test_runner_failure_preserves_page_cleanup(self):
        self.collect("runner_failure")


if __name__ == "__main__":
    unittest.main()
