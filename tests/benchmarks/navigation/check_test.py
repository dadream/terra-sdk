import copy
import hashlib
import importlib.util
import json
import struct
import subprocess
import tempfile
import zlib
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[3]
spec = importlib.util.spec_from_file_location("check_navigation", ROOT / "scripts/check_navigation.py")
checker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(checker)


def receipts(terrain=None, coverage=None):
    terrain = terrain or ["0/1/2/3/0"]
    coverage = coverage or []
    selection = {"schema": "terra.terrain-selection.v1", "ownerGeneration": 1, "controllerGeneration": 1,
                 "selectionCallId": 1, "recordRevision": 2, "heightRevision": 3, "selectionViewRevision": 4,
                 "requestedThreshold": 0.001, "planar": False,
                 "input": {"schema": "terra.lod-input.v2", "digestAlgorithm": "sha256", "digest": "a" * 64,
                           "counts": {"roots": 8, "details": 10, "unavailable": 0, "heightRanges": 12}},
                 "coreAll": checker.spatial_summary(terrain), "coreVisible": checker.spatial_summary(terrain)}
    packet = {"schema": "terra.terrain-packet.v1", "selection": copy.deepcopy(selection), "planId": 5,
              "planSelectionRevision": 2, "sequence": 6,
              "terrain": checker.spatial_summary(terrain), "coverage": checker.spatial_summary(coverage),
              "mixed": False, "pendingMeshGroups": 0}
    display = {"schema": "terra.terrain-display.v1", "targetSelection": copy.deepcopy(selection),
               "sequence": 6, "planSelectionRevision": 2, "displayRevision": 7,
               "submittedCameraVersion": 8, "terrain": checker.spatial_summary(terrain),
               "coverage": checker.spatial_summary(coverage), "mixed": False, "singleInputIdentity": "a" * 64,
               "coverageOnly": False, "terrainSubmitted": 1, "geometryCoverageSubmitted": 0,
               "reusedCommands": False}
    return {"schema": "terra.terrain-input-diagnostics.v1",
            "source": {"generation": 1, "contentIdentityStatus": "unverified"},
            "consumed": selection, "accepted": packet, "presented": display}


class Acceptance(unittest.TestCase):
    def setUp(self):
        self.config = json.loads((ROOT / "testdata/benchmarks/beijing-oblique-flight-v1.json").read_text())
        final = {"metrics": {"terrainError": 1, "terrainThreshold": 1.25, "imageryError": 1.25},
                 "state": {"resources": {"limitedByCapacity": False}, "renderer": {"quality": {
                     **dict.fromkeys(("cameraCurrent", "terrainSelectionCurrent", "covered",
                                      "geometryTargetComplete", "targetMet", "settled"), True), "missingCount": 0}}}}
        final.update(resourceInputs=receipts(),
                     sets={"terrain": ["0/1/2/3/0"], "imagery": ["0/0/0/0"],
                           "targetImages": ["0/0/0/0"], "presentedImages": ["0/0/0/0"]},
                     displayEvidence={"schema": "terra.display-membership.v1", "sequence": 6,
                                      "submittedCameraVersion": 8, "coverageKeys": [], "useGeometryCoverage": False,
                                      "drawsSubmitted": 1, "terrainSubmitted": 1, "geometryCoverageSubmitted": 0})
        self.report = {"configuration": self.config, "status": "collected", "motionExecuted": True,
                       "settled": True, "withinOriginalDeadline": True, "blankSamples": 0, "missingSamples": 0,
                       "cleanup": {"runtimeDestroyed": True, "producerStopped": True,
                                   "canvasRemoved": True, "managedBytes": 0},
                       "phases": [{"name": "preparation", "status": "ready", "durationMs": 2000, "final": final},
                                  {"name": "motion", "status": "complete", "durationMs": 8100},
                                  {"name": "settlement", "status": "ready", "durationMs": 3000, "final": copy.deepcopy(final)}]}

    def test_ready(self):
        self.assertTrue(checker.assess(self.report, self.config)["passed"])

    def replay_fixture(self):
        config = json.loads((ROOT / "testdata/benchmarks/beijing-oblique-reverse-v1.json").read_text())
        report = copy.deepcopy(self.report)
        report["configuration"] = config
        snapshot = {"schema": "terra.lod-input.v2", "availableRoots": [[0, 1, 2, 3]],
                    "availableDetails": [], "unavailableDetails": [], "heightRanges": [[0, 1, 2, 3, 0, -3.5, 12.25]]}
        expected = checker.input_summary(snapshot)
        value = receipts()
        for selection in [value["consumed"], value["accepted"]["selection"], value["presented"]["targetSelection"]]:
            selection["input"] = copy.deepcopy(expected)
            selection["selectionCallId"] = 5
        value["presented"]["singleInputIdentity"] = expected["digest"]
        for phase in report["phases"]:
            if "final" in phase:
                phase["final"]["resourceInputs"] = copy.deepcopy(value)
        report["samples"] = [{"phase": "motion", "view": {"headingDegrees": h}, "resourceInputs": copy.deepcopy(value)}
                             for h in (14.5, 158.5, 14.5)]
        report["phases"].insert(0, {"name": "discovery", "status": "ready", "durationMs": 1000})
        members = report["phases"][1]["final"]["sets"]["terrain"]
        native_row = {"type": "result", "status": "ready", "targetMet": True, "resourceInput": snapshot,
                      "allKeys": members, "visibleKeys": members,
                      "inputEvidence": {"schema": "terra.native-terrain-input-evidence.v1", "input": expected,
                                        "coreAll": checker.spatial_summary(members), "coreVisible": checker.spatial_summary(members)}}
        native = {"schema": "terra.globe-core-comparison.v1", "scene": config, "terrainIdentity": config["terrainIdentity"],
                  "binarySha256": "b" * 64, "cleanup": {"nativeProcessesClosed": True, "requests": 0, "sockets": 0},
                  "backends": [{"backend": "sdk", "complete": True, "nativeProcessClosed": True,
                                "rows": [copy.deepcopy(native_row) for _ in range(34)]}]}
        native_sha = hashlib.sha256(json.dumps(native).encode()).hexdigest()
        declared = {"schema": "terra.web-lod-input-replay.v1", "digest": expected["digest"], "counts": expected["counts"],
                    "nativeReportSha256": native_sha, "nativeBinarySha256": native["binarySha256"],
                    "terrainIdentity": config["terrainIdentity"], "productTimingEligible": False}
        report["replayBoundary"] = {"selectionFloor": 2, "ownerGeneration": 1}
        report["inputReplay"] = {**declared, "status": {"armed": 1, "entries": 3, "selections": 2, "checks": 4,
            "drift": 0, "nativeBytes": 60, "selectionFloor": 2}, "operations": 1,
            "creditedBytes": 2 * 1024 * 1024, "consumedInputFixed": True}
        report["selectionOperations"] = [{"phase": "motion", "stage": "fixed", "selection": copy.deepcopy(value["consumed"])}]
        context = {"input": snapshot, "native": native, "declaration": declared, "nativeSha256": native_sha}
        return report, config, context

    def test_full_replay_and_explicit_diagnostic_scope(self):
        report, config, context = self.replay_fixture()
        result = checker.assess(report, config, context)
        self.assertTrue(result["passed"], result["failures"])
        self.assertEqual(result["inputMode"], "fixed-lod-metadata-test-build")
        self.assertFalse(checker.assess(report, config)["passed"], "Digest-only replay passed without a source snapshot")

    def test_replay_rejects_false_boundaries_and_metadata(self):
        report, config, context = self.replay_fixture()
        for change in [lambda r, c: r["inputReplay"]["status"].update(drift=1),
                       lambda r, c: r["inputReplay"]["status"].update(checks=0),
                       lambda r, c: r["inputReplay"]["status"].update(armed=True),
                       lambda r, c: r["inputReplay"]["status"].update(drift=False),
                       lambda r, c: r["inputReplay"].update(productTimingEligible=True),
                       lambda r, c: r.update(selectionOperations=[]),
                       lambda r, c: r["selectionOperations"][0].update(stage="retained"),
                       lambda r, c: r["selectionOperations"][0]["selection"].update(ownerGeneration=2),
                       lambda r, c: r["phases"][0].update(durationMs=30001),
                       lambda r, c: c["input"]["heightRanges"][0].__setitem__(5, 13),
                       lambda r, c: c.update(nativeSha256="f" * 64),
                       lambda r, c: c["native"]["backends"][0]["rows"][-1].update(visibleKeys=[]),
                       lambda r, c: r["selectionOperations"][0]["selection"]["input"].update(digest="f" * 64)]:
            invalid, source = copy.deepcopy(report), copy.deepcopy(context)
            change(invalid, source)
            result = checker.assess(invalid, config, source)
            self.assertFalse(result["passed"], change)

    def test_full_input_encoding_rejects_unknown_or_ambiguous_data(self):
        snapshot = self.replay_fixture()[2]["input"]
        for field, value in [("heightRanges", [[0, 1, 2, 3, 0, float('nan'), 2]]),
                             ("heightRanges", [[0, 1, 2, 3, 0, 2, 1]]),
                             ("availableRoots", [[0, 1, 2, 3], [0, 1, 2, 3]]),
                             ("availableDetails", None)]:
            with self.assertRaises(ValueError):
                checker.input_summary({**snapshot, field: value})

    def test_replay_pixels_require_full_image_identity_and_submission(self):
        report, config, context = self.replay_fixture()
        evidence = checker.assess(report, config, context)["inputReplayEvidence"]
        witness = {k: copy.deepcopy(report["phases"][1]["final"][k]) for k in ("resourceInputs", "displayEvidence", "sets")}
        def png(path, flat=False, changed=False, alpha_changed=False, compression=6, rgb=False):
            def chunk(kind, payload):
                return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload) & 0xffffffff)
            raw = bytearray()
            for y in range(16):
                raw.append(0)
                for x in range(16):
                    pixel = ((0, 0, 0, 255) if flat else
                             ((x * 16 + int(changed and x == y == 0)) % 256, y * 16, (x + y) * 8,
                              254 if alpha_changed and x == y == 0 else 255))
                    raw.extend(pixel[:3] if rgb else pixel)
            path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 16, 16, 8, 2 if rgb else 6, 0, 0, 0)) +
                             chunk(b"IDAT", zlib.compress(raw, compression)) + chunk(b"IEND", b""))
        subprocess.run(["mountpoint", "-q", str(ROOT / "viewer_verify_output")], check=True)
        with tempfile.TemporaryDirectory(dir=ROOT / "viewer_verify_output") as directory:
            folder = Path(directory)
            for name in ["first.png", "last.png"]:
                png(folder / name)
            pixels = {"visualFrames": [{"phase": phase, "endpoint": "ready", "file": name,
                "sha256": hashlib.sha256((folder / name).read_bytes()).hexdigest(), "sourceEvidence": copy.deepcopy(witness)}
                for phase, name in [("preparation", "first.png"), ("settlement", "last.png")]]}
            viewport = {"viewport": {"width": 16, "height": 16, "devicePixelRatio": 1}}
            identical = checker.replay_pixels(folder, pixels, viewport, evidence)
            self.assertEqual(identical["differentChannels"], 0)
            # Different encodings must pass only if every decoded RGBA byte
            # agrees. Alpha participates even though sampled color checks omit it.
            for options in ({"compression": 0}, {"rgb": True}):
                png(folder / "last.png", **options)
                pixels["visualFrames"][1]["sha256"] = hashlib.sha256((folder / "last.png").read_bytes()).hexdigest()
                self.assertNotEqual(pixels["visualFrames"][0]["sha256"], pixels["visualFrames"][1]["sha256"])
                self.assertEqual(checker.replay_pixels(folder, pixels, viewport, evidence)["rgbaSha256"], identical["rgbaSha256"])
            png(folder / "last.png", alpha_changed=True)
            pixels["visualFrames"][1]["sha256"] = hashlib.sha256((folder / "last.png").read_bytes()).hexdigest()
            with self.assertRaisesRegex(ValueError, "1 pixels / 1 channels"):
                checker.replay_pixels(folder, pixels, viewport, evidence)
            png(folder / "last.png")
            pixels["visualFrames"][1]["sha256"] = hashlib.sha256((folder / "last.png").read_bytes()).hexdigest()
            wrong = copy.deepcopy(pixels)
            wrong["visualFrames"][0]["sourceEvidence"]["displayEvidence"]["sequence"] += 1
            with self.assertRaises(ValueError):
                checker.replay_pixels(folder, wrong, viewport, evidence)
            png(folder / "last.png", changed=True)
            pixels["visualFrames"][1]["sha256"] = hashlib.sha256((folder / "last.png").read_bytes()).hexdigest()
            with self.assertRaises(ValueError):
                checker.replay_pixels(folder, pixels, viewport, evidence)
            for index, name in enumerate(["first.png", "last.png"]):
                png(folder / name, flat=True)
                pixels["visualFrames"][index]["sha256"] = hashlib.sha256((folder / name).read_bytes()).hexdigest()
            with self.assertRaises(ValueError):
                checker.replay_pixels(folder, pixels, viewport, evidence)

    def test_collection_is_not_acceptance(self):
        for key, value in [("settled", False), ("motionExecuted", False), ("blankSamples", 1), ("missingSamples", 1)]:
            report = {**self.report, key: value}
            self.assertFalse(checker.assess(report, self.config)["passed"], key)

    def test_deadline_cleanup_precision(self):
        cases = [copy.deepcopy(self.report) for _ in range(4)]
        cases[0]["phases"][-1]["durationMs"] = 30001
        cases[1]["cleanup"]["managedBytes"] = 522150
        cases[2]["phases"][-1]["final"]["metrics"]["imageryError"] = 1.5
        cases[3]["terrain"] = {"missingKeys": ["2/1/2/3"]}
        for report in cases:
            self.assertFalse(checker.assess(report, self.config)["passed"])

    def test_reverse_requires_both_legs_and_equal_endpoint_sets(self):
        config = json.loads((ROOT / "testdata/benchmarks/beijing-oblique-reverse-v1.json").read_text())
        report = copy.deepcopy(self.report)
        report["configuration"] = config
        start, far = config["view"]["headingDegrees"], config["motion"]["headingDegrees"]
        report["samples"] = [{"phase": "motion", "view": {"headingDegrees": heading}, "resourceInputs": receipts()}
                             for heading in (start, far, start)]
        self.assertTrue(checker.assess(report, config)["passed"])
        no_motion = copy.deepcopy(report)
        no_motion["samples"] = report["samples"][:1]
        self.assertIn("Reverse trajectory was not observed", checker.assess(no_motion, config)["failures"])
        for corrupt in (float('inf'), float('nan')):
            invalid = copy.deepcopy(report)
            invalid["samples"][1]["view"]["headingDegrees"] = corrupt
            self.assertIn("Reverse trajectory was not observed", checker.assess(invalid, config)["failures"])
        shortened = copy.deepcopy(report)
        shortened["phases"][1]["durationMs"] = 100
        self.assertIn("Motion watchdog failed: 0", checker.assess(shortened, config)["failures"])
        report["phases"][-1]["final"]["sets"]["terrain"] = ["a", "c"]
        self.assertIn("Roundtrip changed converged sets", checker.assess(report, config)["failures"])

    def test_canonical_member_encoding(self):
        self.assertEqual(checker.spatial_summary([]), {"count": 0,
            "digest": "5d9049d1dbf30f216952b6e7fdd2f10c1cd320d4fe73683c8e212670c73887d2"})
        self.assertEqual(checker.spatial_summary(["2/-1/3/-2147483648/1"]), {"count": 1,
            "digest": "12ed476bc7bad7570f2e8e5459f62fbd13c703bef6a178ab432aaa6c92d8195f"})
        keys = ["10/1/2/3/0", "2/-1/3/4/1"]
        self.assertEqual(checker.spatial_summary(keys), checker.spatial_summary(list(reversed(keys)) + keys))
        for keys in (["0/0/0/2147483648/0"], ["0/0/0/0/4294967296"], ["0/0/0/0"], "0/0/0/0/0"):
            with self.assertRaises(ValueError):
                checker.spatial_summary(keys)

    def test_receipt_presence_membership_and_operation_identity(self):
        for field in ("resourceInputs", "displayEvidence"):
            report = copy.deepcopy(self.report)
            del report["phases"][-1]["final"][field]
            self.assertFalse(checker.assess(report, self.config)["passed"], field)
        report = copy.deepcopy(self.report)
        final = report["phases"][-1]["final"]
        final["resourceInputs"]["presented"]["terrain"]["digest"] = "b" * 64
        self.assertTrue(any("digest mismatch" in failure for failure in checker.assess(report, self.config)["failures"]))
        report = copy.deepcopy(self.report)
        report["phases"][-1]["final"]["resourceInputs"]["consumed"]["input"]["digest"] = "c" * 64
        self.assertTrue(any("same operation" in failure for failure in checker.assess(report, self.config)["failures"]))

    def test_new_consumed_input_does_not_relabel_old_display(self):
        report = copy.deepcopy(self.report)
        latest = report["phases"][-1]["final"]["resourceInputs"]["consumed"]
        latest["selectionCallId"] = 2
        latest["input"]["digest"] = "b" * 64
        self.assertTrue(checker.assess(report, self.config)["passed"])

    def test_mixed_display_cannot_claim_one_input(self):
        report = copy.deepcopy(self.report)
        display = report["phases"][-1]["final"]["resourceInputs"]["presented"]
        display["mixed"] = True
        self.assertFalse(checker.assess(report, self.config)["passed"])
        display["singleInputIdentity"] = None
        self.assertTrue(checker.assess(report, self.config)["passed"])

    def test_source_membership_is_not_complete_command_coverage(self):
        report = copy.deepcopy(self.report)
        display = report["phases"][-1]["final"]["resourceInputs"]["presented"]
        display["coverageOnly"] = True
        self.assertIn("Endpoint remains coverage-only: endpoint 1", checker.assess(report, self.config)["failures"])
        display["coverageOnly"] = False
        display["terrainSubmitted"] = 2
        self.assertFalse(checker.assess(report, self.config)["passed"])

    def test_different_input_cannot_excuse_changed_roundtrip_sets(self):
        config = json.loads((ROOT / "testdata/benchmarks/beijing-oblique-reverse-v1.json").read_text())
        report = copy.deepcopy(self.report)
        report["configuration"] = config
        report["samples"] = [{"phase": "motion", "view": {"headingDegrees": heading}, "resourceInputs": receipts()}
            for heading in (config["view"]["headingDegrees"], config["motion"]["headingDegrees"],
                            config["view"]["headingDegrees"])]
        final = report["phases"][-1]["final"]
        final["sets"]["terrain"] = ["1/2/3/4/1"]
        final["resourceInputs"] = receipts(final["sets"]["terrain"])
        r = final["resourceInputs"]
        for selected in (r["consumed"], r["accepted"]["selection"], r["presented"]["targetSelection"]):
            selected["selectionCallId"] = 2
            selected["input"]["digest"] = "b" * 64
        r["accepted"].update(planId=6, sequence=7)
        r["presented"].update(sequence=7, displayRevision=8, singleInputIdentity="b" * 64)
        final["displayEvidence"]["sequence"] = 7
        result = checker.assess(report, config)
        self.assertEqual(result["failures"], ["Roundtrip changed converged sets"])


if __name__ == "__main__":
    unittest.main()
