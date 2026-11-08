#!/usr/bin/env python3
"""Judge fixed Web navigation collection; exit zero only on functional acceptance."""
import argparse
import hashlib
import importlib.util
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
                 isinstance(resource, dict) and resource.get("schema") == "terra.lod-input.v2" and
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


def input_summary(value):
    """Independent full LOD metadata encoding, without SDK or Node helpers."""
    if not isinstance(value, dict) or value.get("schema") != "terra.lod-input.v2":
        raise ValueError("Missing full LOD input snapshot")
    encoded = bytearray(b"terra.lod-input.v2\0")
    counts = {}
    for tag, (name, count_name) in enumerate(zip(
            ("availableRoots", "availableDetails", "unavailableDetails", "heightRanges"),
            ("roots", "details", "unavailable", "heightRanges")), 1):
        rows = value.get(name)
        if not isinstance(rows, list):
            raise ValueError("Missing LOD input section: " + name)
        parsed = {}
        for row in rows:
            if (not isinstance(row, list) or len(row) != (7 if tag == 4 else 4) or
                    any(type(n) is not int for n in row[:4]) or not 0 <= row[0] <= 40 or
                    any(not -2**31 <= n < 2**31 for n in row[1:4])):
                raise ValueError("Invalid LOD snapshot key")
            key = tuple(row[:5] if tag == 4 else row[:4])
            if key in parsed:
                raise ValueError("Duplicate LOD snapshot key")
            if tag == 4 and (type(row[4]) is not int or not 0 <= row[4] <= 1 or
                             any(type(n) not in (int, float) or not math.isfinite(n) for n in row[5:]) or row[5] > row[6]):
                raise ValueError("Invalid LOD height interval")
            parsed[key] = row
        encoded.extend(struct.pack("<II", tag, len(parsed)))
        for key in sorted(parsed):
            encoded.extend(struct.pack("<Iiii", *key[:4]))
            if tag == 4:
                encoded.extend(struct.pack("<I", key[4]))
                encoded.extend(struct.pack("<dd", *(0.0 if n == 0 else n for n in parsed[key][5:])))
        counts[count_name] = len(parsed)
    if sum(counts.values()) > 16384:
        raise ValueError("LOD snapshot envelope exceeded")
    return {"schema": "terra.lod-input.v2", "digestAlgorithm": "sha256",
            "digest": hashlib.sha256(encoded).hexdigest(), "counts": counts}


def assess_replay(report, config, context, inputs, require, endpoints):
    require(isinstance(context, dict), "Replay snapshot and Native reference are required")
    if not isinstance(context, dict):
        return None
    source, native, declared = (context.get(k) for k in ("input", "native", "declaration"))
    if not all(isinstance(v, dict) for v in (source, native, declared)):
        require(False, "Replay source/reference/declaration is invalid")
        return None
    expected = input_summary(source)
    replay, boundary = report.get("inputReplay", {}), report.get("replayBoundary", {})
    if not isinstance(replay, dict) or not isinstance(boundary, dict) or not isinstance(replay.get("status"), dict):
        require(False, "Replay boundary/status is invalid")
        return None
    require(isinstance(replay, dict) and isinstance(declared, dict), "Replay declaration missing")
    require(declared.get("schema") == replay.get("schema") == "terra.web-lod-input-replay.v1" and
            declared.get("digest") == replay.get("digest") == expected["digest"] and
            declared.get("counts") == replay.get("counts") == expected["counts"] and
            declared.get("productTimingEligible") is False and replay.get("productTimingEligible") is False and
            replay.get("consumedInputFixed") is True, "Replay declaration or input identity differs")
    require(context.get("nativeSha256") == declared.get("nativeReportSha256") == replay.get("nativeReportSha256"),
            "Native source report identity differs")
    require(native.get("schema") == "terra.globe-core-comparison.v1" and
            native.get("terrainIdentity") == declared.get("terrainIdentity") == config.get("terrainIdentity") and
            native.get("scene") == config and native.get("binarySha256") == declared.get("nativeBinarySha256"),
            "Native reference scene or binary differs")
    closed = native.get("cleanup", {})
    require(closed.get("nativeProcessesClosed") is True and closed.get("requests") == closed.get("sockets") == 0,
            "Native source capture cleanup incomplete")
    backend = next((b for b in native.get("backends", []) if b.get("backend") == "sdk"), {})
    rows = [r for r in backend.get("rows", []) if r.get("type") == "result"][17:]
    require(backend.get("complete") is True and backend.get("nativeProcessClosed") is True and len(rows) == 17,
            "Native frozen reference route incomplete")
    reference = None
    for row in rows:
        evidence = row.get("inputEvidence", {})
        require(row.get("status") == "ready" and row.get("targetMet") is True and
                input_summary(row.get("resourceInput")) == expected and evidence.get("input") == expected,
                "Native reference did not consume this fixed snapshot")
        require(evidence.get("schema") == "terra.native-terrain-input-evidence.v1" and
                evidence.get("coreAll") == spatial_summary(row.get("allKeys")) and
                evidence.get("coreVisible") == spatial_summary(row.get("visibleKeys")),
                "Native reference membership receipt differs")
        if reference is None:
            reference = evidence.get("coreVisible")
    if rows:
        require(rows[0].get("allKeys") == rows[-1].get("allKeys") and
                rows[0].get("visibleKeys") == rows[-1].get("visibleKeys"), "Native frozen endpoints differ")
    discovery = [p for p in report.get("phases", []) if p.get("name") == "discovery"]
    require(len(discovery) == 1 and discovery[0].get("status") == "ready" and
            0 < discovery[0].get("durationMs", 0) <= 30000, "Replay discovery exceeded its original endpoint deadline")
    floor, owner = boundary.get("selectionFloor"), boundary.get("ownerGeneration")
    status = replay.get("status", {})
    require(inputs.integer(floor) and inputs.integer(owner, 1) and status.get("selectionFloor") == floor and
            type(status.get("armed")) is int and status.get("armed") == 1 and
            type(status.get("drift")) is int and status.get("drift") == 0 and
            all(inputs.integer(status.get(k), 1) for k in ("entries", "selections", "checks", "nativeBytes")) and
            status.get("entries", 0) >= status.get("selections", 0) and
            status.get("checks") == 2 * status.get("selections", -1), "Replay Native guards are incomplete")
    counts = expected["counts"]
    minimum = 16 * (counts["roots"] + counts["details"] + counts["unavailable"]) + 36 * counts["heightRanges"]
    require(replay.get("creditedBytes") == 2 * 1024 * 1024 and
            minimum <= status.get("nativeBytes", -1) <= replay.get("creditedBytes", -1), "Replay input ownership is not funded")
    operations = report.get("selectionOperations", [])
    require(isinstance(operations, list) and 0 < len(operations) <= 6000, "Replay receipt observations missing")
    fixed = 0
    for index, row in enumerate(operations):
        selection = row.get("selection", {})
        if not inputs.selection(selection, "replay operation " + str(index)):
            continue
        require(selection["ownerGeneration"] == owner, "Replay owner changed")
        if inputs.integer(floor) and selection["selectionCallId"] > floor:
            fixed += 1
            require(row.get("stage") == "fixed" and selection["input"] == expected,
                    "Replay consumed another Native input")
        else:
            require(row.get("stage") in ("discovery", "retained"), "Replay mislabeled a retained operation")
    require(fixed > 0 and replay.get("operations") == fixed, "Replay fixed operations were omitted")
    for phase in endpoints:
        final = phase.get("final", {})
        receipt = final.get("resourceInputs", {}).get("consumed", {})
        require(receipt.get("input") == expected and receipt.get("coreVisible") == reference and
                spatial_summary(final.get("sets", {}).get("terrain")) == reference,
                "Web endpoint differs from the fixed Native visible target")
    return {"input": expected, "selectionFloor": floor, "fixedReceiptObservations": fixed,
            "nativeGuards": status, "nativeVisibleTarget": reference,
            "scope": "Full LOD metadata and frozen Native target through real Web production/display; instrumented test build, not product timing or continuous pixel acceptance"}


def replay_pixels(directory, report, config, input_evidence):
    """Compare every decoded RGBA byte, with nonblank actual-submission witnesses."""
    frames = [f for f in report.get("visualFrames", []) if f.get("endpoint") == "ready" and
              f.get("phase") in ("preparation", "settlement")]
    if len(frames) != 2 or [f["phase"] for f in frames] != ["preparation", "settlement"]:
        raise ValueError("Replay endpoint captures are missing")
    # Compression, PNG filters and RGB/RGBA storage can differ without changing
    # a pixel. File hashes prove archive integrity; decoded bytes prove equality.
    spec = importlib.util.spec_from_file_location("terra_replay_png", Path(__file__).with_name("verify_miniprogram_device_evidence.py"))
    decoder = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(decoder)
    hashes, images = [], []
    for frame in frames:
        path = (directory / frame["file"]).resolve()
        if path.parent != directory.resolve() or hashlib.sha256(path.read_bytes()).hexdigest() != frame.get("sha256"):
            raise ValueError("Replay endpoint capture identity differs")
        image = decoder.decode_png(path, full_rgba=True)
        viewport = config["viewport"]
        if ((image["width"], image["height"]) != (viewport["width"] * viewport["devicePixelRatio"],
                viewport["height"] * viewport["devicePixelRatio"]) or image["unique"] < 16):
            raise ValueError("Replay endpoint capture is blank or has another viewport")
        witness = frame.get("sourceEvidence", {})
        state = witness.get("resourceInputs", {})
        display = witness.get("displayEvidence", {})
        presented = state.get("presented", {})
        if (state.get("consumed", {}).get("input") != input_evidence["input"] or
                state.get("consumed", {}).get("coreVisible") != input_evidence["nativeVisibleTarget"] or
                spatial_summary(witness.get("sets", {}).get("terrain")) != input_evidence["nativeVisibleTarget"] or
                presented.get("terrain") != input_evidence["nativeVisibleTarget"] or
                display.get("sequence") != presented.get("sequence") or
                display.get("submittedCameraVersion") != presented.get("submittedCameraVersion") or
                type(display.get("terrainSubmitted")) is not int or display["terrainSubmitted"] <= 0):
            raise ValueError("Replay image has no matching actual terrain submission")
        hashes.append(frame["sha256"])
        images.append(image["rgba"])
    if images[0] != images[1]:
        pixels, channels, maximum, last_pixel = 0, 0, 0, -1
        for index, (a, b) in enumerate(zip(*images)):
            if a != b:
                channels += 1
                maximum = max(maximum, abs(a - b))
                if index // 4 != last_pixel:
                    pixels += 1
                    last_pixel = index // 4
        raise ValueError("Replay endpoint RGBA pixels differ: %d pixels / %d channels (max delta %d)" %
                         (pixels, channels, maximum))
    return {"endpointPngSha256": hashes, "rgbaSha256": hashlib.sha256(images[0]).hexdigest(),
            "differentPixels": 0, "differentChannels": 0, "pixels": len(images[0]) // 4,
            "scope": "Identical command-witnessed endpoint RGBA bytes; not every-frame continuity or source-imagery correctness"}


def assess(report, config, replay_context=None):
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
    replay_evidence = None
    replay_mode = report.get("inputReplay") is not None or replay_context is not None
    if replay_mode:
        try:
            replay_evidence = assess_replay(report, config, replay_context, inputs, require, endpoints)
        except (ValueError, KeyError, TypeError, OverflowError) as error:
            require(False, "Invalid replay evidence: " + str(error))
    return {"passed": not failures, "failures": failures,
            "inputMode": "fixed-lod-metadata-test-build" if replay_mode else "progressive",
            "inputReplayEvidence": replay_evidence,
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
    replay_context = None
    if inputs.get("inputReplay") is not None:
        native_bytes = (folder / "site/native-source-report.json").read_bytes()
        replay_context = {"declaration": inputs["inputReplay"],
                          "input": json.loads((folder / "site/lod-input.json").read_text()),
                          "native": json.loads(native_bytes), "nativeSha256": hashlib.sha256(native_bytes).hexdigest()}
        if receipt.get("inputReplay") != inputs["inputReplay"] or receipt.get("productTimingEligible") is not False:
            raise ValueError("Replay collection scope differs from its archived inputs")
    for row in receipt.get("runs", []):
        report = json.loads((folder / row["id"] / "report.json").read_text())
        result = assess(report, config, replay_context)
        if replay_context is not None and inputs["options"].get("visual") and result["inputReplayEvidence"]:
            try:
                result["endpointPixelRepeatability"] = replay_pixels(folder / row["id"], report, config, result["inputReplayEvidence"])
            except (OSError, ValueError, KeyError, TypeError) as error:
                result["passed"] = False
                result["failures"].append("Invalid replay pixels: " + str(error))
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
    print(json.dumps({"schema": "terra.web-navigation-acceptance.v1", "sdkProductAccepted": False, "results": results,
                      "passed": all(r["passed"] for r in results)}, indent=2))
    return 0 if all(r["passed"] for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
