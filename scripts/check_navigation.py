#!/usr/bin/env python3
"""Judge fixed Web navigation collection; exit zero only on functional acceptance."""
import argparse
import hashlib
import json
import math
import re
import struct
from pathlib import Path


def spatial_summary(keys):
    """Independent canonical encoding; do not import the SDK's digest helper."""
    if not isinstance(keys, list):
        raise ValueError("Spatial members must be an array")
    members = set()
    for key in keys:
        if not isinstance(key, str) or not re.fullmatch(r"-?\d+(?:/-?\d+){4}", key):
            raise ValueError("Invalid spatial member")
        row = tuple(int(part) for part in key.split("/"))
        if not (0 <= row[0] < 2**32 and 0 <= row[4] < 2**32 and
                all(-2**31 <= value < 2**31 for value in row[1:4])):
            raise ValueError("Spatial member outside its encoded range")
        members.add(row)
    encoded = bytearray(b"terra.terrain-members.v1\0")
    encoded.extend(struct.pack("<I", len(members)))
    for row in sorted(members):
        encoded.extend(struct.pack("<IiiiI", *row))
    return {"digest": hashlib.sha256(encoded).hexdigest(), "count": len(members)}


class InputEvidence:
    """Validate receipt linkage without treating input equality as acceptance."""
    def __init__(self, require):
        self.require = require
        self.selections = {}
        self.packets = {}
        self.endpoints = []

    @staticmethod
    def integer(value, minimum=0):
        return type(value) is int and minimum <= value <= 2**53 - 1

    @staticmethod
    def digest(value):
        return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value) is not None

    def summary(self, value):
        return isinstance(value, dict) and self.digest(value.get("digest")) and self.integer(value.get("count"))

    @staticmethod
    def input_digest(selection):
        resource = selection.get("input") if isinstance(selection, dict) else None
        return resource.get("digest") if isinstance(resource, dict) else None

    def selection(self, value, label):
        require = self.require
        if not isinstance(value, dict):
            require(False, "Missing selection receipt: " + label)
            return False
        resource = value.get("input")
        counts = resource.get("counts", {}) if isinstance(resource, dict) else {}
        valid = (value.get("schema") == "terra.terrain-selection.v1" and value.get("planar") is False and
                 all(self.integer(value.get(k)) for k in ("ownerGeneration", "controllerGeneration",
                     "recordRevision", "heightRevision", "selectionViewRevision")) and
                 self.integer(value.get("selectionCallId"), 1) and
                 type(value.get("requestedThreshold")) in (int, float) and
                 math.isfinite(value["requestedThreshold"]) and value["requestedThreshold"] > 0 and
                 isinstance(resource, dict) and resource.get("schema") == "terra.lod-input.v1" and
                 resource.get("digestAlgorithm") == "sha256" and self.digest(resource.get("digest")) and
                 isinstance(counts, dict) and set(counts) == {"roots", "details", "unavailable", "heightRanges"} and
                 all(self.integer(v) for v in counts.values()) and
                 self.summary(value.get("coreAll")) and self.summary(value.get("coreVisible")))
        require(valid, "Invalid selection receipt: " + label)
        if not valid:
            return False
        require(value["coreVisible"]["count"] <= value["coreAll"]["count"],
                "Visible selection exceeds complete cut: " + label)
        identity = tuple(value[k] for k in ("ownerGeneration", "controllerGeneration", "selectionCallId"))
        frozen = json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)
        require(identity not in self.selections or self.selections[identity] == frozen,
                "Selection receipt changed for the same operation: " + label)
        self.selections.setdefault(identity, frozen)
        return True

    def observe(self, value, label, final=None):
        require = self.require
        if not isinstance(value, dict) or value.get("schema") != "terra.terrain-input-diagnostics.v1":
            require(False, "Missing or invalid input diagnostics: " + label)
            return
        source = value.get("source", {})
        require(isinstance(source, dict) and self.integer(source.get("generation")) and
                source.get("contentIdentityStatus") == "unverified", "Invalid source identity status: " + label)
        consumed, accepted, presented = (value.get(k) for k in ("consumed", "accepted", "presented"))
        if consumed is not None or final is not None:
            self.selection(consumed, label + "/consumed")
        if accepted is not None or final is not None:
            if not isinstance(accepted, dict):
                require(False, "Missing accepted receipt: " + label)
            else:
                selected = self.selection(accepted.get("selection"), label + "/accepted")
                valid = (accepted.get("schema") == "terra.terrain-packet.v1" and
                         all(self.integer(accepted.get(k)) for k in
                             ("planId", "planSelectionRevision", "sequence", "pendingMeshGroups")) and
                         type(accepted.get("mixed")) is bool and
                         self.summary(accepted.get("terrain")) and self.summary(accepted.get("coverage")))
                require(valid, "Invalid accepted packet receipt: " + label)
                if selected and valid:
                    selection = accepted["selection"]
                    identity = tuple(selection[k] for k in ("ownerGeneration", "controllerGeneration")) + tuple(
                        accepted[k] for k in ("planId", "planSelectionRevision", "sequence"))
                    frozen = json.dumps(accepted, sort_keys=True, separators=(",", ":"), allow_nan=False)
                    require(identity not in self.packets or self.packets[identity] == frozen,
                            "Packet receipt changed without reselection: " + label)
                    self.packets.setdefault(identity, frozen)
        if presented is None and final is None:
            return
        if not isinstance(presented, dict):
            require(False, "Missing presented receipt: " + label)
            return
        selected = self.selection(presented.get("targetSelection"), label + "/presented")
        require(presented.get("schema") == "terra.terrain-display.v1" and
                all(self.integer(presented.get(k)) for k in
                    ("sequence", "planSelectionRevision", "displayRevision", "submittedCameraVersion", "terrainSubmitted",
                     "geometryCoverageSubmitted")) and type(presented.get("coverageOnly")) is bool and
                type(presented.get("reusedCommands")) is bool and
                type(presented.get("mixed")) is bool and
                self.summary(presented.get("terrain")) and self.summary(presented.get("coverage")),
                "Invalid display receipt: " + label)
        single = presented.get("singleInputIdentity")
        require("singleInputIdentity" in presented and (single is None if presented.get("mixed") is True
                else selected and single == presented["targetSelection"]["input"]["digest"]),
                "Mixed or single-input display provenance is inconsistent: " + label)
        if final is not None:
            evidence = final.get("displayEvidence", {})
            require(evidence.get("schema") == "terra.display-membership.v1" and
                    presented.get("sequence") == evidence.get("sequence") and
                    presented.get("submittedCameraVersion") == evidence.get("submittedCameraVersion"),
                    "Presented receipt differs from the actual display: " + label)
            require(presented.get("coverageOnly") is False and evidence.get("useGeometryCoverage") is False,
                    "Endpoint remains coverage-only: " + label)
            require(all(presented.get(k) == evidence.get(k) for k in
                        ("terrainSubmitted", "geometryCoverageSubmitted")) and
                    self.integer(evidence.get("drawsSubmitted"), 1) and
                    self.integer(evidence.get("terrainSubmitted"), 1) and
                    evidence["terrainSubmitted"] <= evidence["drawsSubmitted"],
                    "Presented command counts differ from actual submission: " + label)
            for kind, keys in (("terrain", final.get("sets", {}).get("terrain")),
                               ("coverage", evidence.get("coverageKeys"))):
                try:
                    expected = spatial_summary(keys)
                    require(presented.get(kind) == expected, "Presented " + kind + " digest mismatch: " + label)
                except (ValueError, TypeError, OverflowError):
                    require(False, "Invalid displayed " + kind + " membership: " + label)
            self.endpoints.append({"source": source,
                "consumedInput": self.input_digest(consumed),
                "acceptedInput": self.input_digest(accepted.get("selection") if isinstance(accepted, dict) else None),
                "presentedTargetInput": self.input_digest(presented.get("targetSelection")),
                "presentedTerrain": presented.get("terrain"), "mixed": presented.get("mixed")})


def assess(report, config):
    failures = []

    def require(value, message):
        if not value:
            failures.append(message)

    inputs = InputEvidence(require)

    require(report.get("configuration") == config, "Declared navigation case differs")
    require(not report.get("acquisition"), "Acquisition cannot pass offline acceptance")
    require(config.get("acceptanceMs") == 30000 and config.get("stableMs") == 250,
            "Endpoint deadline or stable window changed")
    require(config.get("terrainPixelError") == config.get("imageryPixelError") == 1.25,
            "Precision changed")
    require(report.get("status") == "collected", "Collection failed")
    require(report.get("motionExecuted") is True and report.get("settled") is True and
            report.get("withinOriginalDeadline") is True, "Motion or endpoint convergence failed")
    require(not report.get("errors") and not report.get("error"), "Runtime failure")
    require(report.get("blankSamples") == 0 and report.get("missingSamples") == 0,
            "Motion sampled missing coverage")
    require(not report.get("terrain", {}).get("missingKeys"), "Missing terrain inputs")
    cleanup = report.get("cleanup", {})
    require(all(cleanup.get(k) is True for k in ("runtimeDestroyed", "producerStopped", "canvasRemoved"))
            and cleanup.get("managedBytes") == 0 and not report.get("cleanupErrors"), "Cleanup incomplete")
    phases = report.get("phases", [])
    motions = config.get("motions") or [config["motion"]]
    movement = [p for p in phases if p["name"] == "motion"]
    endpoints = [p for p in phases if p["name"] in ("preparation", "settlement")]
    require(len(movement) == len(motions), "Not all motion legs executed")
    require(len(endpoints) == len(motions) + 1, "Not all endpoints observed")
    for index, phase in enumerate(movement):
        require(index < len(motions) and phase.get("status") == "complete" and
                max(1, motions[index]["durationMs"] - 100) <= phase.get("durationMs", 0) <= motions[index]["durationMs"] + 1000,
                "Motion watchdog failed: " + str(index))
    if config["id"] == "beijing-oblique-reverse-v1":
        headings = [row.get("view", {}).get("headingDegrees") for row in report.get("samples", [])
                    if row.get("phase") == "motion"]
        start = config["view"]["headingDegrees"]
        far = config["motion"]["headingDegrees"]
        valid = bool(headings) and all(isinstance(h, (float, int)) and math.isfinite(h) for h in headings)
        require(valid and max(headings) >= start + .9 * (far - start) and
                abs(headings[-1] - start) < 1e-6 and
                any(b < a for a, b in zip(headings, headings[1:])),
                "Reverse trajectory was not observed")
    for index, phase in enumerate(endpoints):
        limit = config.get("sourceLimits", {}).get(str(index - 1)) if index else None
        limited = phase.get("status") == "source-limited" and limit is not None
        require((phase.get("status") == "ready" or limited) and 0 < phase.get("durationMs", 0) <= 30000,
                "Endpoint timeout: " + str(index))
        final = phase.get("final", {})
        require(isinstance(final.get("sets"), dict) and set(final["sets"]) ==
                {"terrain", "imagery", "targetImages", "presentedImages"},
                "Endpoint omitted an original membership set: " + str(index))
        inputs.observe(final.get("resourceInputs"), "endpoint " + str(index), final)
        m, state = final.get("metrics", {}), final.get("state", {})
        renderer = state.get("renderer", {})
        q = renderer.get("quality", {})
        require(all(q.get(k) is True for k in ("cameraCurrent", "terrainSelectionCurrent", "covered",
                                             "geometryTargetComplete")) and
                (limited or q.get("targetMet") is True and q.get("settled") is True) and
                q.get("missingCount") == 0, "Endpoint quality incomplete: " + str(index))
        if limited:
            require(q.get("limitationReasons") == ["source-level"] and q.get("quiescent") is True and
                    q.get("refinableMeasurementCount") == 0 and q.get("resolvedLevelMinimum") ==
                    q.get("resolvedLevelMaximum") == limit["sourceLevel"], "Unproven source limit: " + str(index))
        require(isinstance(m.get("terrainError"), (float, int)) and
                m["terrainError"] <= m.get("terrainThreshold", -1) * 1.001 and
                isinstance(m.get("imageryError"), (float, int)) and
                m["imageryError"] <= (limit["maximumPixelError"] if limited else 1.25) * 1.001 and
                not state.get("resources", {}).get("limitedByCapacity", True),
                "Endpoint precision or capacity failed: " + str(index))
    for index, sample in enumerate(report.get("samples", [])):
        inputs.observe(sample.get("resourceInputs"), "sample " + str(index))
    if config["id"] in ("taian-rapid-zoom-v1", "beijing-oblique-reverse-v1") and len(endpoints) == len(motions) + 1:
        first = endpoints[0].get("final", {}).get("sets", {})
        last = endpoints[-1].get("final", {}).get("sets", {})
        require(bool(first) and first.keys() == last.keys() and
                all(set(value) == set(last[key]) for key, value in first.items()),
                "Roundtrip changed converged sets")
    return {"passed": not failures, "failures": failures,
            "endpointMs": [p.get("durationMs") for p in endpoints],
            "endpointStates": [p.get("status") for p in endpoints],
            "peakManagedBytes": report.get("final", {}).get("metrics", {}).get("lifetimeHighWaterBytes"),
            "resourceInputEvidence": {"schema": "terra.navigation-input-evidence.v1",
                "selectionOperations": len(inputs.selections), "acceptedPackets": len(inputs.packets),
                "endpoints": inputs.endpoints,
                "scope": "Completed selection receipts and submitted spatial membership; full inputs, source content and pixels are not verified"},
            "scope": "Fixed Web functional convergence and state coverage; visual/live acceptance is separate"}


def inspect(folder, live=False):
    root = Path(__file__).resolve().parents[1]
    receipt = json.loads((folder / "receipt.json").read_text())
    inputs = json.loads((folder / "inputs.json").read_text())
    names = {"beijing-oblique-flight-v1": "beijing-oblique-flight-v1.json",
             "beijing-oblique-reverse-v1": "beijing-oblique-reverse-v1.json",
             "taian-rapid-zoom-v1": "taian-rapid-zoom-v1.json"}
    config = json.loads((root / "testdata/benchmarks" / names[inputs["configuration"]["id"]]).read_text())
    rows = []
    for row in receipt.get("runs", []):
        report = json.loads((folder / row["id"] / "report.json").read_text())
        result = assess(report, config)
        if bool(report.get("liveImagery")) != live:
            result["passed"] = False
            result["failures"].append("Live/offline observation differs from requested gate")
        rows.append({"id": row["id"], **result})
    integrity = all(hashlib.sha256((folder / "site" / name).read_bytes()).hexdigest() == asset["sha256"]
                    for name, asset in inputs["assets"].items())
    cleanup = receipt.get("offline") is (not live) and all(receipt.get(k) is True for k in
                  ("collected", "serverStopped", "clientStopped", "profilesRemoved", "inputsUnchanged"))
    if live:
        cleanup = cleanup and receipt.get("acquisitionClosed") is True and not receipt.get("captureErrors")
    cleanup = cleanup and not receipt.get("forcedStop") and all(
        row.get("exitCode") == 0 and row.get("profileRemoved") is True for row in receipt.get("runs", []))
    return {"directory": str(folder), "passed": bool(rows) and integrity and cleanup and
            all(row["passed"] for row in rows), "inputsVerified": integrity, "collectionClosed": cleanup,
            "runs": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Require closed live proxy as well as runtime cleanup")
    parser.add_argument("directories", nargs="+", type=Path)
    args = parser.parse_args()
    results = []
    for folder in args.directories:
        try:
            results.append(inspect(folder, args.live))
        except (OSError, ValueError, KeyError, TypeError) as error:
            results.append({"directory": str(folder), "passed": False, "error": str(error)})
    print(json.dumps({"schema": "terra.web-navigation-acceptance.v1", "results": results,
                      "passed": all(r["passed"] for r in results)}, indent=2))
    return 0 if all(r["passed"] for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
