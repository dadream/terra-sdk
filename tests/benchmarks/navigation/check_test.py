import copy
import importlib.util
import json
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
                 "input": {"schema": "terra.lod-input.v1", "digestAlgorithm": "sha256", "digest": "a" * 64,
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
