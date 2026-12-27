#include <terra/frame/terrain_model.hpp>

#include "../benchmarks/support/terrain_replay.hpp"
#include "observed_allocations.hpp"

#include <array>
#include <fstream>
#include <iterator>
#include <set>

namespace {
using namespace terra::frame;
using terra_benchmark::require;
using key_type = terra_benchmark::key;
using status = terrain_storage_status;

std::vector<std::uint8_t> read(const char* path) {
  std::ifstream input(path, std::ios::binary);
  require(bool(input), "cannot read record fixture");
  return std::vector<std::uint8_t>(std::istreambuf_iterator<char>(input), {});
}

struct fixture {
  std::vector<std::uint8_t> root, detail;
  terra::codec::height_patch decoded_root, decoded_detail;
  fixture(const char* r, const char* d) : root(read(r)), detail(read(d)) {
    require(terra::codec::decode_cbdam_height_record_patch(root.data(), root.size(), 65U, decoded_root) ==
        terra::codec::decode_status::ok, "invalid root fixture");
    require(terra::codec::decode_cbdam_height_record_patch(detail.data(), detail.size(), 64U, decoded_detail) ==
        terra::codec::decode_status::ok, "invalid detail fixture");
  }
  void submit(terrain_model& model, const lod_record_request& request) const {
    const auto& bytes = request.kind == lod_record_kind::root ? root : detail;
    require(model.submit(request.kind, {request.patch.level, request.patch.id}, bytes.data(), bytes.size()) == status::ok,
        "bounded model refused fixture input");
  }
};

lod_cut solve_reference(const terrain_model_config& config, const camera_snapshot& camera,
    float threshold, const fixture& input, terra_benchmark::data_source& data) {
  cylindrical_lod_controller model;
  model.configure(config.radius, config.dimension, config.maximum_level, config.storage.maximum_nodes);
  data.dimension = config.dimension; data.scale = config.height_scale;
  lod_update_budget budget; budget.maximum_elapsed_milliseconds = 0.0;
  for (std::size_t i = 0U; i < 2000U; ++i) {
    auto cut = model.update_step(threshold, camera, data.state, budget);
    for (const auto& request : cut.record_requests) {
      const bool root = request.kind == lod_record_kind::root;
      data.records.emplace(std::make_pair(root ? 1U : 2U, terra_benchmark::identity(request.patch)),
          root ? input.decoded_root : input.decoded_detail);
    }
    const bool changed = data.receive(cut);
    if (cut.converged && !changed) return cut;
  }
  throw std::runtime_error("complete-value reference did not settle");
}

terrain_progress solve(terrain_model& model, const camera_snapshot& camera, float threshold,
    const fixture& input, bool& saw_waiting, bool& saw_pending) {
  terrain_step_budget budget;
  budget.lod.maximum_elapsed_milliseconds = 0.0;
  budget.lod.maximum_priority_update_count = 7U; budget.lod.maximum_change_count = 1U;
  budget.maximum_height_operations = 1U; budget.maximum_input_changes = 1U;
  for (std::size_t i = 0U; i < 30000U; ++i) {
    auto progress = model.advance(threshold, camera, budget);
    require(progress.lod.valid && !progress.capacity_pending, "terrain model stopped with invalid/capacity state");
    require(progress.height_operations <= 1U && progress.heights_built <= progress.height_operations &&
        progress.input_changes <= 1U && progress.lod.priority_update_count <= 7U &&
        progress.lod.change_count <= 1U, "terrain work escaped atomic count limits");
    require(model.stats().work_bytes == 0U, "model retained an atomic workspace");
    saw_pending = saw_pending || progress.pending_input_changes;
    if (progress.pending_input_changes) require(!progress.lod.snapshot_ready, "partially applied input exposed a cut");
    if (!progress.lod.snapshot_ready) continue;
    std::size_t written = 0U;
    terrain_surface surface;
    if (model.read_surfaces(progress.lod.snapshot_revision, 0U, &surface, 1U, written) == status::waiting) saw_waiting = true;
    require(model.begin_requests(progress.lod.snapshot_revision), "request cursor refused coherent cut");
    std::vector<lod_record_request> missing;
    std::array<terrain_request, 3U> rows;
    lod_record_batch batch;
    std::size_t reads = 0U;
    do {
      require(++reads < 10000U, "bounded request cursor stalled");
      batch = model.read_requests(progress.lod.snapshot_revision, rows.data(), rows.size(), 2U);
      require(batch.valid && batch.work_count <= 2U && batch.written <= 2U, "request cursor exceeded bounded work");
      for (std::size_t j = 0U; j < batch.written; ++j) {
        require(rows[j].observation == status::ok, "valid request could not be observed");
        if (!rows[j].input_present) missing.push_back(rows[j].record);
      }
    } while (!batch.finished);
    // Intentionally deliver descendants/details before earlier root requests.
    for (auto it = missing.rbegin(); it != missing.rend(); ++it) input.submit(model, *it);
    if (batch.converged && missing.empty() && !progress.pending_height_operations && !progress.pending_input_changes)
      return progress;
  }
  throw std::runtime_error("incremental terrain model did not settle");
}

void exercise_height_reclamation(const fixture& input) {
  // A root-only DEM still needs geometric refinement. None of the synthetic
  // details appears in the host's download list, even across many views.
  terrain_model_config config;
  config.radius = 6378000.0;
  config.height_scale = 0.015625;
  config.maximum_level = 8U;
  config.maximum_data_level = 0U;
  config.storage.maximum_nodes = 512U;
  terrain_model model(config);
  globe_camera view(float(config.radius), 640, 360, float(std::acos(-1.0) / 6.0));
  view.set_distance(45000.0);
  std::set<key_type> visited, first;
  terrain_height_view lease;
  bool waiting = false, pending = false;
  for (std::size_t pass = 0U; pass <= 24U; ++pass) {
    const double longitude = -165.0 + 15.0 * (pass % 24U);
    require(view.set_target_degrees(longitude, pass % 2U ? 25.0 : -25.0), "invalid moving view");
    const auto result = solve(model, view.snapshot(), 0.002F, input, waiting, pending);
    std::set<key_type> cut;
    for (std::size_t i = 0U; i < result.lod.patch_count; ++i) {
      terrain_surface surface;
      std::size_t written = 0U;
      require(model.read_surfaces(result.lod.snapshot_revision, i, &surface, 1U, written) == status::ok &&
          written == 1U, "height reclamation removed an active surface");
      const auto key = terra_benchmark::identity(surface.patch);
      visited.insert(key);
      cut.insert(key);
      if (!pass && surface.patch.level == config.maximum_level) lease = surface.height;
    }
    if (!pass) first = cut;
    if (pass == 24U) require(cut == first, "revisiting an evicted region changed the final cut");
    require(model.stats().nodes <= config.storage.maximum_nodes, "height reclamation exceeded the node budget");
  }
  require(visited.size() > config.storage.maximum_nodes, "fixture never exceeded the resident node count");
  require(lease.samples && lease.samples->value().fragment_mask, "historical surface lease was lost");
}
}  // namespace

int main(int argc, char** argv) {
  require(argc == 3, "expected two CBDAM fixtures");
  fixture input(argv[1], argv[2]);
  terrain_model_config config; config.radius = 6378000.0; config.height_scale = 0.015625;
  config.maximum_level = 4U; config.storage.maximum_nodes = 4096U;
  terra::frame::globe_camera view(float(config.radius), 1280, 720, float(std::acos(-1.0) / 6.0));
  require(view.set_target_degrees(116.5623, 40.74863), "invalid camera");
  view.set_distance(9567.0); view.set_tilt_radians(-76.3 * std::acos(-1.0) / 180.0);
  const auto camera = view.snapshot(); const float threshold = 0.002F;
  terrain_model model(config);
  const auto roots = terra::core::cylindrical_roots();
  const lod_detail_key root{0U, roots[0U].id()};
  // Ordinary root failure must remain retryable, never poison the model or
  // become zero heights. A valid late root response clears the failure.
  require(model.set_failed(lod_record_kind::root, root, true), "root failure rejected");
  terrain_step_budget budget; budget.lod.maximum_elapsed_milliseconds = 0.0;
  auto progress = model.advance(threshold, camera, budget);
  require(progress.lod.valid, "root failure invalidated the numeric model");
  terrain_surface untouched; untouched.patch.level = 99U;
  std::size_t written = 0U;
  require(model.read_surfaces(progress.lod.snapshot_revision, 0U, &untouched, 1U, written) == status::waiting &&
      !written && untouched.patch.level == 99U, "missing root was published as flat geometry");
  bool waiting = false, pending = false;
  progress = solve(model, camera, threshold, input, waiting, pending);
  require(waiting && pending, "fixture did not exercise missing roots and partial input propagation");
  terra_benchmark::data_source reference_data;
  const auto reference = solve_reference(config, camera, threshold, input, reference_data);
  std::map<key_type, lod_patch> expected;
  for (const auto& patch : reference.patches) expected.emplace(terra_benchmark::identity(patch), patch);
  require(expected.size() == progress.lod.patch_count && expected.size() > 8U, "streamed model changed the settled cut");
  std::array<terrain_surface, 3U> rows;
  terrain_surface saved;
  std::size_t first = 0U;
  while (first < progress.lod.patch_count) {
    test_allocations::allocations = 0U; test_allocations::measuring = true;
    const auto result = model.read_surfaces(progress.lod.snapshot_revision, first, rows.data(), rows.size(), written);
    test_allocations::measuring = false;
    require(result == status::ok && written && written <= rows.size() && !test_allocations::allocations,
        "surface input capture allocated a mesh/cut copy or lost coverage");
    for (std::size_t i = 0U; i < written; ++i) {
      const auto& row = rows[i]; const auto key = terra_benchmark::identity(row.patch);
      require(!model.evict_inactive_node({key.first, key.second}),
          "cache pressure evicted an active surface from the current cut");
      const auto match = expected.find(key);
      require(match != expected.end() && match->second.corners == row.patch.corners &&
          match->second.fragment_mask == row.patch.fragment_mask && match->second.visible == row.patch.visible,
          "incremental model diverged from full-value native topology");
      const auto& heights = reference_data.heights.at(key).samples;
      for (std::size_t f = 0U; f < 2U; ++f) if (row.patch.has_fragment(f)) {
        require(row.height.samples->value().fragments[f].values == heights.fragments[f].values,
            "incremental reconstruction differs from independent codec replay");
      }
      if (row.patch.level) saved = row;
      expected.erase(match);
    }
    first += written;
  }
  require(expected.empty() && saved.height.samples, "missing final surface inputs");
  const auto saved_samples = saved.height.samples->value().fragments;
  const auto old_revision = progress.lod.snapshot_revision;
  require(model.erase_node({saved.patch.level, saved.patch.id}), "cannot evict leased nonroot node");
  const auto resident_nodes = model.stats().nodes;
  progress = model.advance(threshold, camera, budget);
  require(model.stats().nodes == resident_nodes, "eviction automatically resurrected a no-longer-demanded child");
  require(saved.height.samples->value().fragments[0U].values == saved_samples[0U].values &&
      saved.height.samples->value().fragments[1U].values == saved_samples[1U].values, "advance/eviction mutated a captured snapshot");
  require(model.read_surfaces(old_revision, 0U, rows.data(), rows.size(), written) == status::invalid_argument && !written,
      "old cursor survived advancement");
  progress = solve(model, camera, threshold, input, waiting, pending);
  require(progress.lod.patch_count == reference.patches.size(), "evicted required inputs did not recover");
  // Blocked details keep a complete coarse surface and can recover on a later
  // valid response without classifying an ordinary failure as no-data.
  terrain_model blocked(config);
  for (const auto& r : roots) {
    const lod_detail_key key{0U, r.id()};
    require(blocked.submit(lod_record_kind::root, key, input.root.data(), input.root.size()) == status::ok &&
        blocked.set_failed(lod_record_kind::detail, key, true), "blocked root setup failed");
  }
  for (std::size_t i = 0U; i < 30U; ++i) progress = blocked.advance(threshold, camera, budget);
  require(progress.lod.valid && progress.lod.snapshot_ready && progress.lod.patch_count == 8U,
      "failed detail refined a root using invented residuals");
  progress = solve(blocked, camera, threshold, input, waiting, pending);
  require(progress.lod.patch_count == reference.patches.size(), "valid late detail did not recover blocked refinement");
  exercise_height_reclamation(input);
  return 0;
}
