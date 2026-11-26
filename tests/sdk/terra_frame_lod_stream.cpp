#include <terra/frame/camera.hpp>
#include <terra/frame/lod.hpp>

#include "observed_allocations.hpp"

#include <algorithm>
#include <array>
#include <cstdio>
#include <limits>
#include <map>
#include <set>
#include <stdexcept>
#include <utility>

namespace {
using namespace terra::frame;
using key = std::pair<std::size_t, terra::core::grid_point>;

void require(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

struct inputs {
  std::set<key> roots, details;
  lod_resource_state state;

  bool receive(const lod_cut& cut) {
    bool changed = false;
    for (const auto& request : cut.record_requests) {
      auto& records = request.kind == lod_record_kind::root ? roots : details;
      changed = records.insert({request.patch.level, request.patch.id}).second || changed;
    }
    if (changed) {
      ++state.revision;
      state.available_roots.clear(); state.available_details.clear();
      for (const auto& item : roots) state.available_roots.push_back({item.first, item.second});
      for (const auto& item : details) state.available_details.push_back({item.first, item.second});
    }
    return changed;
  }
};

bool same_patch(const lod_patch& a, const lod_patch& b) {
  return a.level == b.level && a.id == b.id && a.fragment_mask == b.fragment_mask &&
      a.visible == b.visible && a.priority == b.priority && a.corners == b.corners;
}

void compare(cylindrical_lod_controller& model, const lod_progress& step, const lod_cut& reference) {
  require(step.patch_count == reference.patches.size(), "stream lost active members");
  std::map<key, lod_patch> expected;
  for (const auto& patch : reference.patches) expected.emplace(key(patch.level, patch.id), patch);
  std::array<lod_patch, 7U> batch;
  std::size_t read = 0U;
  while (read < step.patch_count) {
    std::size_t written = 0U;
    test_allocations::allocations = 0U;
    test_allocations::measuring = true;
    const bool ok = model.read_active_patches(step.snapshot_revision, read, batch.data(), batch.size(), written);
    test_allocations::measuring = false;
    require(ok && written && written <= batch.size(), "bounded patch read failed");
    require(test_allocations::allocations == 0U, "patch read allocated cut-sized scratch");
    for (std::size_t i = 0U; i < written; ++i) {
      const auto found = expected.find({batch[i].level, batch[i].id});
      require(found != expected.end() && same_patch(found->second, batch[i]), "stream differs from complete native cut");
      expected.erase(found);
    }
    read += written;
  }
  require(expected.empty(), "stream omitted active members");
  std::size_t written = 99U;
  require(model.read_active_patches(step.snapshot_revision, read, nullptr, 0U, written) && !written,
          "end-of-cut probe failed");
  batch[0U].level = 999U;
  require(!model.read_active_patches(step.snapshot_revision, read + 1U, batch.data(), 1U, written) &&
          !written && batch[0U].level == 999U, "invalid range wrote a partial result");
  require(!model.read_active_patches(step.snapshot_revision, 0U, nullptr, 1U, written), "null output was accepted");
  require(model.begin_record_requests(step.snapshot_revision), "request cursor could not start");
  require(!model.read_record_requests(step.snapshot_revision, nullptr, 1U, 1U).valid, "null request output was accepted");
  std::array<lod_record_request, 3U> records;
  using request_key = std::pair<lod_record_kind, key>;
  std::map<request_key, lod_patch> actual;
  lod_record_batch result;
  std::size_t turns = 0U;
  do {
    require(++turns < 100000U, "request dependency traversal did not finish");
    test_allocations::allocations = 0U; test_allocations::measuring = true;
    result = model.read_record_requests(step.snapshot_revision, records.data(), records.size(), 2U);
    test_allocations::measuring = false;
    require(result.valid && result.work_count <= 2U && result.written <= 2U &&
        test_allocations::allocations == 0U, "request traversal escaped its work/allocation budget");
    for (std::size_t i = 0U; i < result.written; ++i) {
      const auto& item = records[i];
      const auto inserted = actual.emplace(request_key(item.kind, {item.patch.level, item.patch.id}), item.patch);
      inserted.first->second.priority = std::max(inserted.first->second.priority, item.patch.priority);
    }
  } while (!result.finished);
  require(result.consistent == reference.complete && result.converged == reference.converged &&
      actual.size() == reference.record_requests.size(), "request traversal changed completeness or convergence");
  for (const auto& item : reference.record_requests) {
    const auto found = actual.find({item.kind, {item.patch.level, item.patch.id}});
    require(found != actual.end() && same_patch(found->second, item.patch), "streamed dependencies differ from native publication");
  }
}

void compare_incremental_inputs(const lod_resource_state& available, const camera_snapshot& camera) {
  cylindrical_lod_controller native, incremental;
  native.configure(6378000.0, 64U, 24U, 65536U);
  incremental.configure(6378000.0, 64U, 24U, 65536U);
  auto resources = available;
  for (const auto& root : resources.available_roots)
    require(incremental.set_record_state(lod_record_kind::root, root, lod_record_state::ready), "incremental root rejected");
  for (const auto& detail : resources.available_details)
    require(incremental.set_record_state(lod_record_kind::detail, detail, lod_record_state::ready), "incremental detail rejected");
  lod_update_budget budget;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.maximum_change_count = 1U;
  budget.maximum_priority_update_count = 3U;
  for (std::size_t phase = 0U; phase < 4U; ++phase) {
    if (phase == 1U) {
      for (const auto& root : resources.available_roots) for (std::uint32_t f = 0U; f < 2U; ++f) {
        const lod_height_range range{root, f, -250.0, 3500.0};
        resources.height_ranges.push_back(range);
        require(incremental.set_height_range(range), "incremental height range rejected");
      }
      ++resources.height_revision;
    } else if (phase == 2U) {
      for (const auto& range : resources.height_ranges)
        require(incremental.set_height_range(range, false), "height-range removal rejected");
      resources.height_ranges.clear(); ++resources.height_revision;
      const auto blocked = resources.available_details.front();
      resources.available_details.erase(resources.available_details.begin());
      resources.unavailable_details.push_back(blocked); ++resources.revision;
      require(incremental.set_record_state(lod_record_kind::detail, blocked, lod_record_state::blocked), "blocked detail rejected");
    } else if (phase == 3U) {
      const auto recovered = resources.unavailable_details.front();
      resources.unavailable_details.clear(); resources.available_details.push_back(recovered); ++resources.revision;
      require(incremental.set_record_state(lod_record_kind::detail, recovered, lod_record_state::ready), "detail recovery rejected");
    }
    lod_cut expected;
    bool parked = false;
    const float threshold = phase >= 2U ? 0.02F : 0.003F;
    for (std::size_t turn = 0U; turn < 20000U; ++turn) {
      expected = native.update_step(threshold, camera, resources, budget);
      if (!expected.budget_exhausted && !expected.change_count) { parked = true; break; }
    }
    require(parked, "static native input fixture did not park");
    parked = false;
    for (std::size_t turn = 0U; turn < 20000U; ++turn) {
      const auto step = incremental.advance(threshold, camera, budget);
      require(step.valid && step.change_count <= 1U && step.priority_update_count <= 3U,
          "incremental inputs escaped topology/height propagation budget");
      if (step.snapshot_ready && !step.budget_exhausted && !step.change_count) {
        compare(incremental, step, expected); parked = true; break;
      }
    }
    require(parked, "incremental record/height updates did not park");
  }
  require(!native.set_record_state(lod_record_kind::root, resources.available_roots.front(), lod_record_state::ready),
      "full-vector mode accepted delta updates");
  require(!incremental.advance(0.003F, camera, resources, budget).valid,
      "delta mode accepted a full-vector replacement");
  require(!incremental.set_record_state(lod_record_kind::root, resources.available_roots.front(), lod_record_state::blocked),
      "root failure became a procedural detail");
  const lod_height_range invalid{resources.available_roots.front(), 2U, 0.0, 1.0};
  require(!incremental.set_height_range(invalid), "invalid fragment range accepted");
}
}  // namespace

int main() {
  const double radius = 6378000.0;
  cylindrical_lod_controller reference, streamed;
  reference.configure(radius, 64U, 24U, 65536U);
  streamed.configure(radius, 64U, 24U, 65536U);
  globe_camera camera(radius, 1280U, 720U, 0.5233333333333334);
  camera.set_target_degrees(116.5623, 40.74863);
  const float threshold = 0.003F;
  lod_update_budget budget;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.maximum_change_count = 1U;
  budget.maximum_priority_update_count = 3U;
  inputs data;
  data.state.revision = 1U;
  lod_progress previous;
  std::size_t coherent = 0U, interrupted = 0U, splits = 0U;
  for (const double distance : {20000000.0, 8000.0, 20000000.0}) {
    camera.set_distance(distance);
    bool settled = false;
    for (std::size_t turn = 0U; turn < 20000U; ++turn) {
      const auto expected = reference.update_step(threshold, camera.snapshot(), data.state, budget);
      const auto step = streamed.advance(threshold, camera.snapshot(), data.state, budget);
      require(step.valid && step.change_count == expected.change_count &&
          step.priority_update_count == expected.priority_update_count &&
          step.budget_exhausted == expected.budget_exhausted &&
          step.node_count == expected.node_count, "advance changed native scheduling");
      lod_patch sentinel; sentinel.level = 999U;
      std::size_t written = 99U;
      require(!streamed.read_active_patches(previous.snapshot_revision, 0U, &sentinel, 1U, written) &&
          !written && sentinel.level == 999U, "obsolete snapshot remained readable");
      lod_record_request stale;
      require(!streamed.begin_record_requests(previous.snapshot_revision) &&
          !streamed.read_record_requests(previous.snapshot_revision, &stale, 1U, 1U).valid,
          "obsolete request cursor survived a new advance");
      if (step.snapshot_ready) {
        compare(streamed, step, expected);
        ++coherent;
      } else {
        require(step.budget_exhausted && !step.patch_count &&
            !streamed.read_active_patches(step.snapshot_revision, 0U, &sentinel, 1U, written),
            "incoherent priorities exposed a mixed cut");
        ++interrupted;
      }
      splits += step.change_count;
      previous = step;
      const bool changed = data.receive(expected);
      if (expected.converged && !changed) { settled = true; break; }
    }
    require(settled, "streaming selection did not settle");
    // A stable model may be parked and inspected without allocating or copying
    // a complete cut, even though the native value-returning API still can.
    for (std::size_t idle = 0U; idle < 10U; ++idle) {
      test_allocations::allocations = 0U; test_allocations::measuring = true;
      const auto parked = streamed.advance(threshold, camera.snapshot(), data.state, budget);
      test_allocations::measuring = false;
      require(parked.snapshot_ready && !parked.change_count && !parked.budget_exhausted &&
          test_allocations::allocations == 0U, "parked advance rebuilt a complete cut");
      previous = parked;
    }
  }
  require(coherent > 10U && interrupted > 10U && splits > 10U, "fixture missed split/coarsen continuation");
  camera.set_distance(5000.0);
  budget.maximum_change_count = 0U; budget.maximum_priority_update_count = 0U;
  test_allocations::allocations = 0U; test_allocations::measuring = true;
  const auto stopped = streamed.advance(threshold, camera.snapshot(), data.state, budget);
  test_allocations::measuring = false;
  require(stopped.valid && !stopped.snapshot_ready && stopped.budget_exhausted &&
      test_allocations::allocations == 0U, "zero-credit camera pass copied a retained cut");
  streamed.clear();
  streamed.configure(radius, 64U, 24U, 65536U);
  lod_patch patch;
  std::size_t written = 0U;
  require(!streamed.read_active_patches(previous.snapshot_revision, 0U, &patch, 1U, written),
      "configure revived an old model's snapshot token");
  require(!streamed.advance(std::numeric_limits<float>::quiet_NaN(), camera.snapshot(), data.state, budget).valid,
      "invalid threshold became a snapshot");
  camera.set_distance(8000.0);
  compare_incremental_inputs(data.state, camera.snapshot());
  std::puts("LOD streaming: bounded patches/dependencies, stale revisions, zero-allocation reads, incremental records and inherited heights passed");
  return 0;
}
