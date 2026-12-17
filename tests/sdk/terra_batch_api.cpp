#include "../../adapters/wasm/lightweight/terra.h"
#include "observed_allocations.hpp"
#include <terra/core/digest.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <iterator>
#include <memory>
#include <stdexcept>
#include <vector>

namespace {
void require(bool condition, const char* message) { if (!condition) throw std::runtime_error(message); }
std::vector<uint8_t> read(const char* path) {
  std::ifstream input(path, std::ios::binary); require(bool(input), "cannot read batch fixture");
  return std::vector<uint8_t>(std::istreambuf_iterator<char>(input), {});
}
uint32_t low(uint64_t value) { return uint32_t(value); }
uint32_t high(uint64_t value) { return uint32_t(value >> 32U); }
}

int main(int argc, char** argv) {
  require(argc == 3, "expected batch fixture records");
  const auto roots = read(argv[1]), details = read(argv[2]);
  terra_config config{sizeof(terra_config), TERRA_BATCH_ABI_VERSION, 64U, 4U, 4096U,
      4U * 1024U * 1024U, 16U * 1024U * 1024U, 0U, 6378000.0, 0.015625, -180.0, -90.0, 180.0, 90.0, 0U, 0U};
  --config.api_version;
  require(!terra_create(&config), "mismatched ABI was accepted");
  ++config.api_version;
  std::unique_ptr<terra_context, decltype(&terra_destroy)> context(terra_create(&config), terra_destroy);
  require(bool(context), "batch context creation failed");
  const auto ctx = context.get();
  // A point query works before any camera, cut or selected-height cache exists.
  require(terra_height_begin(ctx, 7U, 9.0, 47.0, 1.0, 0U, 2097152U) == TERRA_OK, "independent height startup failed");
  terra_height_state height{};
  std::array<terra_request, 8U> frontier{};
  terra_record query_record{};
  bool have_input = false;
  for (uint32_t step = 0U; step < 10000U && height.state < 4U; ++step) {
    require(terra_height_step(ctx, 7U, have_input ? &query_record : nullptr, &height,
        frontier.data(), frontier.size()) == TERRA_OK, "independent height step failed");
    have_input = height.count != 0U;
    if (have_input) {
      const auto& r = frontier[0];
      const auto& bytes = r.kind == 1U ? roots : details;
      query_record = {r.kind, r.level, r.i, r.j, r.k, TERRA_RECORD_OK, 0U, uint32_t(bytes.size()), bytes.data()};
    }
  }
  require(height.state == 5U && height.available && height.spacing_metres > 1.0 &&
      std::isfinite(height.height_metres) && height.peak_bytes <= 2097152U, "coarse height masqueraded as exact");
  require(terra_height_end(ctx, 8U) == TERRA_INVALID && terra_height_end(ctx, 7U) == TERRA_OK, "stale height release accepted");
  terra_camera camera{1280U, 720U, 0U, 0U, 116.5623, 40.74863, 9567.0,
      -76.3 * std::acos(-1.0) / 180.0, 0.0, 0.0, std::acos(-1.0) / 6.0};
  require(terra_set_camera(ctx, &camera) == TERRA_OK, "batch camera failed");
  terra_camera_snapshot snapshot;
  require(terra_get_camera_snapshot(ctx, &snapshot) == TERRA_OK && snapshot.range == camera.range,
      "batch camera snapshot changed orbit range");
  terra_budget budget{1U, 2U, 16U, 2U, 32U, 0U, 0U, 0U, 0U, 0U, 0.002, 0.0, 0U, 0U, 0.0};
  terra_progress progress;
  bool settled = false;
  for (std::size_t step = 0U; step < 10000U; ++step) {
    require(terra_step(ctx, &budget, &progress) == TERRA_OK, "batch advance failed");
    require(progress.height_operations <= 1U && progress.input_changes <= 2U &&
        progress.priority_updates <= 16U && progress.topology_changes <= 2U, "ABI did not preserve work bounds");
    if (!(progress.flags & 2U)) continue;
    bool begin = true, supplied = false;
    terra_batch batch;
    std::array<terra_request, 7U> requests;
    std::size_t reads = 0U;
    do {
      require(++reads < 10000U, "ABI request cursor stalled");
      require(terra_get_pending_requests(ctx, low(progress.revision), high(progress.revision), begin ? 1U : 0U,
          requests.data(), requests.size(), 3U, &batch) == TERRA_OK, "batch request traversal failed");
      begin = false;
      require(batch.work_count <= 3U && batch.written <= 3U, "ABI request work cap ignored");
      for (std::size_t i = 0U; i < batch.written; ++i) if (!(requests[i].flags & 1U)) {
        const auto& r = requests[i]; const auto& bytes = r.kind == 1U ? roots : details;
        const terra_record record{r.kind, r.level, r.i, r.j, r.k, TERRA_RECORD_OK, 0U, uint32_t(bytes.size()), bytes.data()};
        uint32_t status = TERRA_INVALID;
        require(terra_submit_records(ctx, &record, 1U, &status) == TERRA_OK && status == TERRA_OK, "batch record submission failed");
        supplied = true;
      }
    } while (!(batch.flags & TERRA_BATCH_FINISHED));
    if ((batch.flags & TERRA_BATCH_CONVERGED) && !(progress.flags & 4U) && !supplied) { settled = true; break; }
  }
  require(settled && progress.patch_count > 8U, "batch terrain did not converge");
  terra_cut_progress cut;
  require(terra_begin_cut(ctx, low(progress.revision), high(progress.revision), &cut) == TERRA_OK, "cannot open cut capture");
  while (!(cut.flags & 1U)) {
    const auto before = cut.captured_patches;
    require(terra_capture_cut(ctx, cut.handle, 3U, &cut) == TERRA_OK && cut.captured_patches - before <= 3U,
        "cut capture did not preserve bounded progress");
  }
  terra::core::sha256 digest;
  std::array<terra_draw, 7U> parity_draws;
  terra_batch parity_batch;
  uint32_t first_slot = 0U;
  do {
    require(terra_read_draws(ctx, cut.handle, first_slot, parity_draws.data(), parity_draws.size(), &parity_batch) == TERRA_OK,
        "cannot read parity draws");
    first_slot += parity_batch.written;
    for (std::size_t i = 0U; i < parity_batch.written; ++i) {
      const auto& row = parity_draws[i];
      for (auto v : {row.level, uint32_t(row.i), uint32_t(row.j), uint32_t(row.k), row.fragment, row.flags, row.uv_pattern})
        digest.uint32_le(v);
      if (!(row.flags & 1U)) continue;
      require(row.sample_spacing_metres > 0.0 && std::isfinite(row.sample_spacing_metres), "missing captured source spacing");
      const uint32_t vertices = (config.dimension + 1U) * (config.dimension + 2U) / 2U;
      for (uint32_t first = 0U; first < vertices; first += 256U) {
        terra_buffers buffers;
        require(terra_sample_surface(ctx, cut.handle, row.slot, first, std::min(256U, vertices - first), &buffers) == TERRA_OK,
            "cannot sample parity geometry");
        digest.append(buffers.positions, buffers.position_bytes);
        if (buffers.uv_bytes) digest.append(buffers.uv, buffers.uv_bytes);
      }
    }
  } while (!(parity_batch.flags & TERRA_BATCH_FINISHED));
  terra_ground_sample ground{};
  do {
    const auto first = ground.next_slot;
    require(terra_query_height(ctx, cut.handle, first, 3U, 0.0, 0.0, &ground) == TERRA_OK &&
        ground.next_slot > first && ground.next_slot <= first + 3U, "unbounded ground lookup");
  } while (!ground.finished);
  require(ground.found && std::isfinite(ground.height_metres), "complete cut did not cover ground coordinate");
  require(terra_query_height(ctx, cut.handle, 0U, 0U, 0.0, 0.0, &ground) == TERRA_INVALID &&
      terra_query_height(ctx, cut.handle, 0U, 4U, 0.0, 91.0, &ground) == TERRA_INVALID, "invalid query accepted");
  for (uint32_t pattern = 0U; pattern < 8U; ++pattern) {
    terra_shared_buffer shared;
    require(terra_get_shared_buffer(ctx, pattern, &shared) == TERRA_OK, "cannot read parity UV layout");
    digest.append(shared.data, shared.bytes);
  }
  // A complete capture is an immutable input lease, independent of model
  // cursor expiration and camera movement. The next sample allocates nothing.
  camera.longitude = -77.0;
  require(terra_set_camera(ctx, &camera) == TERRA_OK && terra_step(ctx, &budget, &progress) == TERRA_OK, "camera update failed");
  std::array<terra_draw, 9U> draws;
  terra_batch batch;
  require(terra_read_draws(ctx, cut.handle, 0U, draws.data(), draws.size(), &batch) == TERRA_OK && batch.written,
      "complete snapshot expired on advance");
  const auto valid = std::find_if(draws.begin(), draws.begin() + batch.written, [](const terra_draw& row) { return row.flags & 1U; });
  require(valid != draws.begin() + batch.written, "captured cut has no valid fragments");
  terra_buffers sample;
  test_allocations::allocations = 0U; test_allocations::measuring = true;
  const auto sample_status = terra_sample_surface(ctx, cut.handle, valid->slot, 0U, 256U, &sample);
  test_allocations::measuring = false;
  require(sample_status == TERRA_OK && !test_allocations::allocations && sample.position_bytes == 256U * 3U * sizeof(float),
      "borrowed sample allocated a mesh or returned the wrong slice");
  const auto* positions = static_cast<const float*>(sample.positions);
  require(std::all_of(positions, positions + 256U * 3U, [](float value) { return std::isfinite(value); }), "invalid borrowed positions");
  terra_stats stats;
  require(terra_get_stats(ctx, &stats) == TERRA_OK && stats.captures == 1U && stats.capture_metadata_bytes && !stats.work_bytes,
      "snapshot/working memory statistics lost ownership");
  require(terra_release_cut(ctx, cut.handle) == TERRA_OK && terra_release_cut(ctx, cut.handle) == TERRA_INVALID &&
      terra_sample_surface(ctx, cut.handle, valid->slot, 0U, 1U, &sample) == TERRA_INVALID, "released capture handle remained usable");
  require(terra_get_stats(ctx, &stats) == TERRA_OK && !stats.captures && !stats.capture_metadata_bytes,
      "released snapshot retained metadata");
  const terra_record invalid_root{1U, 0U, 0, 134217728, 134217728, TERRA_RECORD_NO_DATA, 0U, 0U, nullptr};
  uint32_t row_status = TERRA_OK;
  require(terra_submit_records(ctx, &invalid_root, 1U, &row_status) == TERRA_OK && row_status == TERRA_INVALID,
      "NO_DATA root was accepted");
  std::array<terra_record, 32U> max_batch{};
  std::array<uint32_t, 32U> max_statuses{};
  max_batch.fill(invalid_root);
  require(terra_submit_records(ctx, max_batch.data(), 32U, max_statuses.data()) == TERRA_OK &&
      std::all_of(max_statuses.begin(), max_statuses.end(), [](uint32_t s) { return s == TERRA_INVALID; }),
      "32-record ABI 55 batch was rejected");
  require(terra_submit_records(ctx, max_batch.data(), 33U, max_statuses.data()) == TERRA_INVALID,
      "oversized decode batch (>32) was accepted before validating its envelope");
  // Verify ABI 55 view-budget flags (terminal curvature + speculative + horizon base ring) and maximum_data_level cap.
  terra_budget abi55_budget = budget;
  abi55_budget.flags = TERRA_BUDGET_TERMINAL_CURVATURE_ONLY | TERRA_BUDGET_ALLOW_SPECULATIVE |
      TERRA_BUDGET_HORIZON_BASE_RING | (72U << 8U);
  abi55_budget.maximum_data_level = 2U;
  abi55_budget.maximum_imagery_anchor_depth = 15U;
  abi55_budget.imagery_anchor_span = 0.001;
  require(terra_step(ctx, &abi55_budget, &progress) == TERRA_OK, "ABI 55 budget flags rejected");
  abi55_budget.flags = 8U;
  require(terra_step(ctx, &abi55_budget, &progress) == TERRA_INVALID, "unknown ABI 55 budget flag accepted");
  abi55_budget.flags = 1U << 18U;
  require(terra_step(ctx, &abi55_budget, &progress) == TERRA_INVALID, "out-of-range horizon fragment bits accepted");
  abi55_budget.flags = 0U; abi55_budget.maximum_data_level = 41U;
  require(terra_step(ctx, &abi55_budget, &progress) == TERRA_INVALID, "out-of-range maximum_data_level accepted");
  // Deliberately excludes pointer addresses and platform-dependent metadata
  // sizes. The entire ordered cut, Float32 geometry and shared UV bytes must
  // match when this identical C++ program runs as Native and Wasm32.
  for (auto value : digest.finish()) std::cout << std::hex << std::setfill('0') << std::setw(2) << unsigned(value);
  std::cout << '\n';
  return 0;
}
