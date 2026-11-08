import copy
import hashlib
import json
from pathlib import Path
import subprocess
import struct
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))
import check_native_input_capture as checker
import check_navigation


class NativeInputCapture(unittest.TestCase):
    def setUp(self):
        self.input = {"schema": "terra.lod-input.v2", "availableRoots": [[0, 1, 2, 3]],
                      "availableDetails": [], "unavailableDetails": [],
                      "heightRanges": [[0, 1, 2, 3, 0, -3.5, 12.25]]}
        self.selection = {"selectionCallId": 7, "controllerGeneration": 2,
                          "recordRevision": 11, "heightRevision": 13,
                          "input": check_navigation.input_summary(self.input)}
        flags = 15 | (1 << 8) | (3 << 16)
        self.capture = {**self.selection, "input": self.input, "bytes": 108, "replayContexts": 0,
                        "heightStates": [{"key": [0, 1, 2, 3], "presentInInput": True, "flags": flags,
                            "present": True, "rangeMatches": True, "producerRevisionCurrent": True,
                            "detailReady": False, "fragmentMask": 1, "validMask": 3, "refinedMask": 0}]}
        samples = [-14, 0, 49]
        fragment = {**{k: self.selection[k] for k in ("selectionCallId", "controllerGeneration", "recordRevision", "heightRevision")},
                    "key": [0, 1, 2, 3], "fragment": 0, "dimension": 1, "sampleCount": 3, "dataLevel": 0,
                    "contentRevision": 9, "producerHeightRevision": 13, "dataSpacing": 100,
                    "heightScale": 0.25, "minimum": -3.5, "maximum": 12.25, "samples": samples}
        fragment["sampleDigest"] = hashlib.sha256(b"terra.height-fragment.v1\0" +
            struct.pack("<IIdiii", 1, 3, 0.25, *samples)).hexdigest()
        self.capture["heightStates"][0]["fragments"] = [fragment]

    def test_full_input_and_partial_fragment_are_independent(self):
        evidence = checker.validate_capture(self.capture, self.selection)
        self.assertEqual(evidence["input"], self.selection["input"])
        self.assertTrue(evidence["heightOwners"][0]["current"])
        self.assertFalse(evidence["heightOwners"][0]["completeValidFragments"])
        # Canonical hashing treats both signed-zero encodings alike.
        positive = copy.deepcopy(self.input)
        negative = copy.deepcopy(self.input)
        positive["heightRanges"][0][5] = 0.0
        negative["heightRanges"][0][5] = -0.0
        self.assertEqual(checker.input_summary(positive), checker.input_summary(negative))

    def test_operation_linkage_size_and_live_input_required(self):
        mutations = [(name, self.capture[name] + 1) for name in
                     ("selectionCallId", "controllerGeneration", "recordRevision", "heightRevision")]
        mutations += [("selectionCallId", True), ("bytes", 103), ("replayContexts", 1)]
        for name, value in mutations:
            with self.subTest(name=name, value=value):
                captured = copy.deepcopy(self.capture)
                captured[name] = value
                with self.assertRaises(ValueError):
                    checker.validate_capture(captured, self.selection)
        changed = copy.deepcopy(self.capture)
        changed["input"]["heightRanges"][0][5] -= 1
        with self.assertRaisesRegex(ValueError, "digest/counts"):
            checker.validate_capture(changed, self.selection)

    def test_reject_noncanonical_or_unbounded_input(self):
        variants = []
        for rows in ([[0, 1, 2, 3], [0, 1, 2, 3]], [[1, 0, 0, 0], [0, 0, 0, 0]],
                     [[True, 1, 2, 3]], [[41, 1, 2, 3]], [[0, 2**31, 0, 0]], [[0, 1, 2, 3]] * 16385):
            value = copy.deepcopy(self.input)
            value["availableRoots"] = rows
            variants.append(value)
        for low, high in ((float("nan"), 1), (0, float("inf")), (2, 1), (False, 1)):
            value = copy.deepcopy(self.input)
            value["heightRanges"][0][5:] = [low, high]
            variants.append(value)
        for value in variants:
            with self.assertRaises(ValueError):
                checker.input_summary(value)

    def test_reject_forged_owner_flags_and_membership(self):
        for name, value in (("presentInInput", False), ("rangeMatches", 1), ("fragmentMask", 3),
                            ("flags", 1 << 31), ("key", [0, 1, 2, True])):
            captured = copy.deepcopy(self.capture)
            captured["heightStates"][0][name] = value
            with self.subTest(name=name), self.assertRaises(ValueError):
                checker.validate_capture(captured, self.selection)

    def test_fragment_bytes_provenance_and_union_are_independently_verified(self):
        mutations = [("samples", [-14, 1, 49]), ("samples", [-14, 0]), ("sampleDigest", "0" * 64),
                     ("minimum", -4), ("maximum", 13), ("sampleCount", 65537), ("dimension", 2),
                     ("dataLevel", 1), ("dataSpacing", float("nan")), ("heightScale", 0),
                     ("producerHeightRevision", 14), ("selectionCallId", 8), ("fragment", 1)]
        for name, value in mutations:
            captured = copy.deepcopy(self.capture)
            captured["heightStates"][0]["fragments"][0][name] = value
            with self.subTest(name=name), self.assertRaises(ValueError):
                checker.validate_capture(captured, self.selection)
        captured = copy.deepcopy(self.capture)
        captured["heightStates"][0]["fragments"] = []
        with self.assertRaisesRegex(ValueError, "owner mask"):
            checker.validate_capture(captured, self.selection)
        # Even a rehashed and internally valid fragment must agree with the
        # union range in the linked consumed selection, when rangeMatches.
        captured = copy.deepcopy(self.capture)
        fragment = captured["heightStates"][0]["fragments"][0]
        fragment["samples"][-1] = 48
        fragment["maximum"] = 12
        fragment["sampleDigest"] = hashlib.sha256(b"terra.height-fragment.v1\0" +
            struct.pack("<IIdiii", 1, 3, 0.25, -14, 0, 48)).hexdigest()
        with self.assertRaisesRegex(ValueError, "Consumed fragment"):
            checker.validate_capture(captured, self.selection)

    def test_evidence_pass_never_overrides_ordinary_failure(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            declaration = {"productTimingEligible": False, "sourceMetadataFrozen": False,
                           "heightKeys": [[0, 1, 2, 3]]}
            (folder / "inputs.json").write_text(json.dumps({"inputCapture": declaration}))
            receipt = {"productTimingEligible": False, "inputCapture": declaration}
            (folder / "receipt.json").write_text(json.dumps(receipt))
            run = folder / "worker-1"
            run.mkdir()
            report = {"status": "collected", "cleanup": {"managedBytes": 0}, "phases": [
                {"name": name, "nativeInputCapture": self.capture,
                 "final": {"resourceInputs": {"consumed": self.selection}}}
                for name in ("preparation", "settlement")]}
            (run / "report.json").write_text(json.dumps(report))
            ordinary = {"passed": False, "inputsVerified": True, "collectionClosed": True,
                        "failures": ["Roundtrip changed converged sets"]}
            with patch.object(check_navigation, "inspect", return_value=ordinary):
                result = checker.inspect_capture(folder)
                self.assertTrue(result["captureEvidencePassed"])
                self.assertFalse(result["sdkProductAccepted"])
                self.assertEqual(result["ordinaryFunctionalAcceptance"], ordinary)
                report["phases"][1]["nativeInputCapture"] = {**self.capture, "heightStates": []}
                (run / "report.json").write_text(json.dumps(report))
                self.assertFalse(checker.inspect_capture(folder)["captureEvidencePassed"])

    def test_conflicting_modes_fail_before_any_browser_or_output(self):
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "must-not-exist"
            command = [sys.executable, "-B", str(ROOT / "scripts/benchmark_navigation.py"),
                       "--wasm", "unused", "--tile", "unused", "--browser", "unused", "--output", str(output)]
            for flags in (["--capture-height-keys", "unused"],
                          ["--capture-native-inputs", "--input-replay-source", "unused"],
                          ["--capture-native-inputs", "--cpu-profile"],
                          ["--capture-native-inputs", "--trace-pipeline"],
                          ["--capture-native-inputs", "--live-imagery"],
                          ["--capture-native-inputs", "--sdk-snapshot", "unused"],
                          ["--capture-native-inputs", "--capture-terrain", "unused"]):
                result = subprocess.run(command + flags, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("ValueError:", result.stderr)
                self.assertFalse(output.exists())


if __name__ == "__main__":
    unittest.main()
