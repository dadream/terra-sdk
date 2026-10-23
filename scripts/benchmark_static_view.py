#!/usr/bin/env python3
"""Offline cold-view capacity and execution comparison; not product acceptance."""
from pathlib import Path
import argparse
import hashlib
import html
import json
import os
import re
import signal
import socket
import subprocess
import time


def main():
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("wasm", "tile", "browser", "output"):
        parser.add_argument("--" + name, required=True, type=Path)
    parser.add_argument("--backend", choices=("both", "worker", "direct"), default="both")
    parser.add_argument("--repetitions", type=int, default=1)
    parser.add_argument("--observation-seconds", type=int, default=60)
    parser.add_argument("--managed-bytes", type=int)
    parser.add_argument("--terrain-mesh-bytes", type=int)
    parser.add_argument("--partition-bytes", type=int, help="Public UV capacity override for controlled comparisons")
    parser.add_argument("--trace-pipeline", action="store_true")
    parser.add_argument("--decode-tasks", choices=(1, 4), type=int,
                        help="Diagnostic cap on browser decoders; not a public SDK option")
    parser.add_argument("--port", type=int, default=18767)
    args = parser.parse_args()
    if not 1 <= args.repetitions <= 5 or not 1024 <= args.port <= 65535 or args.port == 18766:
        raise ValueError("Use 1..5 cold repetitions and a diagnostic port other than18766")
    with socket.socket() as check:
        check.bind(("127.0.0.1", args.port))
    output = args.output.absolute()
    options = {key: str(getattr(args, key).absolute()) for key in ("wasm", "tile", "output")}
    options.update(observationSeconds=args.observation_seconds, capacity={}, tracePipeline=args.trace_pipeline)
    if args.decode_tasks is not None:
        options["decodeTasks"] = args.decode_tasks
    for key, value in (("maximumResourceBytes", args.managed_bytes),
                       ("maximumTerrainMeshBytes", args.terrain_mesh_bytes),
                       ("maximumPartitionBytes", args.partition_bytes)):
        if value is not None:
            options["capacity"][key] = value
    subprocess.run(["node", str(root / "tests/benchmarks/static_view/prepare.js"), json.dumps(options)], check=True)
    inputs = json.loads((output / "inputs.json").read_text())
    receipt = {"schema": "terra.static-view-collection.v1", "offline": True, "collected": False,
               "sdkProductAccepted": False, "runs": []}
    server = client = None
    reports = []

    def interrupted(signum, frame):
        raise KeyboardInterrupt()

    def stop(process):
        if process is not None and process.poll() is None:
            os.killpg(process.pid, signal.SIGTERM)
            try:
                process.wait(timeout=20)
            except subprocess.TimeoutExpired:
                os.killpg(process.pid, signal.SIGKILL)
                process.wait()
                receipt["forcedStop"] = True

    signal.signal(signal.SIGINT, interrupted)
    signal.signal(signal.SIGTERM, interrupted)
    try:
        with (output / "server.log").open("w") as log:
            server = subprocess.Popen(["python3", "-m", "http.server", str(args.port), "--bind", "127.0.0.1",
                                       "--directory", str(output / "site")], stdout=log, stderr=subprocess.STDOUT,
                                      start_new_session=True)
        receipt["serverPid"] = server.pid
        for attempt in range(50):
            if server.poll() is not None:
                raise RuntimeError("Fixture server exited")
            with socket.socket() as check:
                if check.connect_ex(("127.0.0.1", args.port)) == 0:
                    break
            time.sleep(.1)
        else:
            raise RuntimeError("Fixture server did not listen")
        backends = ["worker", "direct"] if args.backend == "both" else [args.backend]
        for repetition in range(args.repetitions):
            # Alternate order across repeats; each sample still has a fresh process/profile/runtime.
            for backend in backends if repetition % 2 == 0 else reversed(backends):
                name = "%s-%d" % (backend, repetition + 1)
                folder = output / name
                folder.mkdir()
                timeout = args.observation_seconds + 45
                print("Starting " + name, flush=True)
                with (folder / "runner.log").open("w") as log:
                    client = subprocess.Popen(["node", str(root / "scripts/run_chromium_evidence.js"),
                        "--browser", str(args.browser.absolute()), "--profile", str(folder / "profile"),
                        "--url", "http://127.0.0.1:%d/?backend=%s" % (args.port, backend),
                        "--dom-output", str(folder / "dom.html"), "--log-output", str(folder / "browser.log"),
                        "--progress-output", str(folder / "progress.json"), "--progress-element", "report",
                        "--timeout", str(timeout), "--width", "1360", "--height", "1000"],
                        stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
                    code = client.wait(timeout=timeout + 30)
                match = re.search(r'<pre id="report"[^>]*>(.*?)</pre>', (folder / "dom.html").read_text(), re.S)
                if match is None:
                    raise RuntimeError("Missing static-view report")
                report = json.loads(html.unescape(match.group(1)))
                (folder / "report.json").write_text(json.dumps(report, indent=2) + "\n")
                row = {"id": name, "backend": backend, "runnerPid": client.pid, "exitCode": code,
                       "status": report["status"], "durationMs": report.get("durationMs"),
                       "settled": report.get("settled", False),
                       "withinOriginalDeadline": report.get("withinOriginalDeadline", False),
                       "runtimeCleanup": report.get("cleanup"), "profileRemoved": not (folder / "profile").exists()}
                receipt["runs"].append(row)
                print(json.dumps(row), flush=True)
                if code or report["status"] != "collected":
                    raise RuntimeError("Static-view collection failed: " + name)
                reports.append(report)
        receipt["collected"] = True
        receipt["withinOriginalDeadline"] = all(row["withinOriginalDeadline"] for row in receipt["runs"])
        # Literal final-set equality is separate from timing and visual acceptance.
        # If depth occlusion differs, mark the comparison ineligible, not a pass.
        first = reports[0]
        comparison = {"scope": "Cold runs with identical view/inputs/policy; intermediate publication order can differ",
                      "allSettled": all(r["settled"] for r in reports), "pairs": []}
        for report in reports[1:]:
            counts = {}
            for key, values in first["final"]["sets"].items():
                a, b = set(values), set(report["final"]["sets"][key])
                counts[key] = {"first": len(a), "current": len(b), "onlyFirst": sorted(a-b), "onlyCurrent": sorted(b-a)}
            comparable = first["settled"] and report["settled"] and all(
                r["final"]["state"]["renderer"]["quality"].get("occludedMeshCount") == 0 for r in (first, report))
            comparison["pairs"].append({"backend": report["backend"], "comparable": comparable,
                "sameSets": all(not row["onlyFirst"] and not row["onlyCurrent"] for row in counts.values()), "sets": counts})
        (output / "comparison.json").write_text(json.dumps(comparison, indent=2) + "\n")
    finally:
        stop(client)
        stop(server)
        receipt["serverStopped"] = server is None or server.poll() is not None
        receipt["clientStopped"] = client is None or client.poll() is not None
        receipt["profilesRemoved"] = not list(output.glob("*/profile"))
        receipt["inputsUnchanged"] = all(hashlib.sha256((output / "site" / name).read_bytes()).hexdigest() == row["sha256"]
                                         for name, row in inputs["assets"].items())
        (output / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
        print(json.dumps(receipt), flush=True)
        if receipt.get("forcedStop") or not receipt["profilesRemoved"] or not receipt["inputsUnchanged"]:
            raise RuntimeError("Cleanup or input integrity not proven")


if __name__ == "__main__":
    main()
