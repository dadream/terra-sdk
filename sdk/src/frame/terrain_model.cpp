#include <terra/frame/terrain_model.hpp>
#include "step_clock.hpp"

#include <algorithm>
#include <cmath>
#include <set>
#include <tuple>

namespace terra {
namespace frame {
namespace {
using node_key = std::pair<std::size_t, core::grid_point>;
using work_key = std::tuple<std::size_t, lod_record_kind, core::grid_point>;
work_key work(lod_record_kind kind, const lod_detail_key& key) { return {key.level, kind, key.id}; }
lod_detail_key key_of(const work_key& key) { return {std::get<0U>(key), std::get<2U>(key)}; }
}  // namespace

struct terrain_model::implementation {
  terrain_model_config config;
  terrain_storage storage;
  cylindrical_lod_controller lod;
  std::array<lod_cut, 2U> planar_cuts;
  const lod_cut* planar_cut = nullptr;
  std::size_t planar_request = 0U;
  std::uint64_t planar_revision = 0U;
  std::set<work_key> pending, waiting, failed, record_changes;
  // Failure state is admitted only for observed requests, so arbitrary input
  // cannot grow a detached error/retry table beyond the node capacity.
  std::set<node_key> observed;
  lod_detail_key reclaim_cursor;
  std::size_t effective_maximum_data_level = 40U;
  bool valid = false;

  explicit implementation(const terrain_model_config& value)
      : config(value), storage(value.dimension, value.height_scale, value.storage, value.radius, value.bounds),
        effective_maximum_data_level(value.maximum_data_level) {
    if (!storage.configured() || !std::isfinite(value.radius) || value.radius < 0.0 ||
        !value.maximum_level || value.maximum_level > 40U) return;
    if (value.radius == 0.0) {
      if (value.planar_level > 2U) return;
      for (std::size_t i = 0U; i < 2U; ++i) {
        planar_cuts[i] = select_fixed_planar_lod(value.dimension, i ? value.planar_level : 0U,
            value.maximum_level, value.storage.maximum_nodes);
        if (!planar_cuts[i].complete) return;
      }
      observed.emplace(0U, core::planar_root().id()); valid = true; return;
    }
    lod.configure(value.radius, value.dimension, value.maximum_level, value.storage.maximum_nodes);
    if (value.maximum_data_level < 40U) lod.set_data_level_count(value.maximum_data_level + 1U);
    for (const auto& root : core::cylindrical_roots()) observed.emplace(0U, root.id());
    valid = true;
  }

  bool known(lod_record_kind kind, const lod_detail_key& key) const {
    return valid && (kind == lod_record_kind::root || kind == lod_record_kind::detail) &&
        (kind != lod_record_kind::root || !key.level) && observed.count({key.level, key.id});
  }

  void enqueue_pending(lod_record_kind kind, const lod_detail_key& key) {
    const auto item = work(kind, key); waiting.erase(item); pending.insert(item);
  }

  void enqueue(lod_record_kind kind, const lod_detail_key& key) {
    if (storage.input_state(kind, key) == terrain_input_state::present) enqueue_pending(kind, key);
  }

  void update_record(lod_record_kind kind, const lod_detail_key& key) {
    if (!config.radius) return;
    const auto state = storage.ready(kind, key) ? lod_record_state::ready :
        kind == lod_record_kind::detail && failed.count(work(kind, key)) ? lod_record_state::blocked : lod_record_state::missing;
    // All keys/ranges come from this controller's validated request topology
    // and the storage shares its node limit, so these edits are bounded.
    if (!lod.set_record_state(kind, key, state)) valid = false;
  }

  void changed(const terrain_storage_change& change) {
    if (!change.key.level) update_record(lod_record_kind::root, change.key);
    update_record(lod_record_kind::detail, change.key);
    if (config.radius) {
      terrain_height_view height;
      if (change.fragment_mask && storage.read_height(change.key, height)) {
        std::uint32_t data_level = 0U;
        for (std::uint32_t f = 0U; f < 2U; ++f) {
          if (change.fragment_mask & (1U << f)) data_level = std::max(data_level, height.data_levels[f]);
        }
        const bool terminal = (change.key.level > data_level && storage.has_input(lod_record_kind::detail, change.key)) ||
            (effective_maximum_data_level < 40U && change.key.level >= effective_maximum_data_level);
        if (!lod.set_node_data_level(change.key, data_level, terminal, true)) valid = false;
      } else {
        if (!lod.set_node_data_level(change.key, 0U, false, false)) valid = false;
      }
      for (std::uint32_t f = 0U; f < 2U; ++f)
        if (!lod.set_height_range(change.ranges[f], (change.fragment_mask & (1U << f)) != 0U)) valid = false;
    }
    // Only wake an actual waiting job. An eviction must not automatically
    // resurrect a parent's children after the host removed their demand.
    if (waiting.erase(work(lod_record_kind::detail, change.key))) enqueue(lod_record_kind::detail, change.key);
  }

  void reclaim_heights() {
    if (!config.radius) return;
    const auto usage = storage.stats();
    if (usage.nodes <= config.storage.maximum_nodes / 2U &&
        usage.height_bytes <= config.storage.maximum_height_bytes / 2U) return;
    // Each refinement can create four height nodes whose detail records the
    // host never requests. Revisit a bounded slice, including entries that
    // were still in the active topology when their original view retired.
    constexpr std::size_t probes_per_refinement = 12U;
    for (std::size_t i = 0U; i < probes_per_refinement; ++i) {
      core::grid_diamond diamond;
      if (!storage.next_height_node(reclaim_cursor, diamond)) continue;
      const auto& key = reclaim_cursor;
      if (observed.count({key.level, key.id}) || lod.contains_node(key)) continue;
      const auto item = work(lod_record_kind::detail, key);
      if (pending.count(item) || waiting.count(item)) continue;
      // A shared child can supply either parent during the next split.
      if (lod.contains_node({key.level - 1U, diamond.parent_id(0U)}) ||
          lod.contains_node({key.level - 1U, diamond.parent_id(1U)})) continue;
      // This also invalidates both producers through the bounded change queue.
      // Captured cuts retain their own immutable, fully charged height leases.
      storage.erase_node(key);
    }
  }

  std::size_t pending_changes() const { return storage.pending_change_count() + record_changes.size(); }
};

terrain_model::terrain_model(const terrain_model_config& config) : implementation_(new implementation(config)) {}
terrain_model::~terrain_model() = default;
bool terrain_model::configured() const { return implementation_->valid; }

terrain_progress terrain_model::advance(float threshold, const camera_snapshot& camera, const terrain_step_budget& budget) {
  auto& state = *implementation_;
  terrain_progress progress;
  if (!state.valid) return progress;
  state.effective_maximum_data_level = budget.lod.maximum_data_level
      ? std::min(state.config.maximum_data_level, budget.lod.maximum_data_level)
      : state.config.maximum_data_level;
  // Complete each bounded input edit before advancing topology. Otherwise a
  // half-applied four-child refinement could appear as a coherent new cut.
  if (!state.config.radius && state.pending_changes()) state.planar_cut = nullptr;
  // Reconstruction and its input edits share the deadline with topology.
  // Complete one indivisible edit before checking the clock to ensure progress.
  const step_clock clock(budget.lod.maximum_elapsed_milliseconds);
  bool exhausted = false;
  while (state.valid) {
    if ((progress.input_changes || progress.height_operations) && clock.expired()) {
      exhausted = true;
      break;
    }
    if (state.pending_changes()) {
      if (progress.input_changes == budget.maximum_input_changes) break;
      if (state.storage.pending_change_count()) {
        terrain_storage_change change;
        state.storage.read_changes(&change, 1U);
        state.changed(change);
      } else {
        const auto key = *state.record_changes.begin(); state.record_changes.erase(state.record_changes.begin());
        state.update_record(std::get<1U>(key), key_of(key));
      }
      ++progress.input_changes;
      continue;
    }
    if (state.pending.empty() || progress.height_operations == budget.maximum_height_operations) break;
    const auto key = *state.pending.begin(); state.pending.erase(state.pending.begin());
    bool built = false;
    const auto result = state.storage.reconstruct(std::get<1U>(key), key_of(key), built);
    ++progress.height_operations;
    progress.heights_built += std::size_t(built);
    if (built) state.reclaim_heights();
    if (result == terrain_storage_status::capacity) {
      state.pending.insert(key);
      progress.capacity_pending = true;
      break;
    }
    if (result == terrain_storage_status::waiting) state.waiting.insert(key);
    if (result == terrain_storage_status::invalid_record || result == terrain_storage_status::invalid_argument) {
      state.failed.insert(key); state.record_changes.insert(key);
    }
  }
  progress.pending_height_operations = state.pending.size();
  progress.pending_input_changes = state.pending_changes();
  if (state.valid && !progress.pending_input_changes && !state.config.radius) {
    state.planar_cut = &state.planar_cuts[budget.lod.maximum_change_count ? 1U : 0U];
    progress.lod.valid = progress.lod.snapshot_ready = true; progress.lod.snapshot_revision = ++state.planar_revision;
    progress.lod.patch_count = state.planar_cut->patches.size(); progress.lod.node_count = state.storage.stats().nodes;
    progress.lod.requested_threshold = progress.lod.feasible_threshold = threshold; state.planar_request = 0U;
  }
  else if (state.valid && !progress.pending_input_changes && !exhausted)
    progress.lod = state.lod.advance(threshold, camera, budget.lod, clock);
  else { progress.lod.valid = state.valid; progress.lod.budget_exhausted = state.valid; }
  return progress;
}

bool terrain_model::begin_requests(std::uint64_t revision) {
  if (!implementation_->config.radius) {
    implementation_->planar_request = 0U;
    return implementation_->valid && implementation_->planar_cut && revision == implementation_->planar_revision;
  }
  return implementation_->valid && implementation_->lod.begin_record_requests(revision);
}

lod_record_batch terrain_model::read_requests(std::uint64_t revision, terrain_request* output,
    std::size_t capacity, std::size_t maximum_work_count) {
  auto& state = *implementation_;
  lod_record_batch result;
  if (!state.valid || (capacity && !output)) return result;
  // A one-row cursor preserves the exact caller work credit without a batch
  // scratch allocation. Observation itself is constant-size per emitted row.
  do {
    lod_record_request request;
    lod_record_batch batch;
    if (state.config.radius) batch = state.lod.read_record_requests(revision, &request,
        result.written < capacity ? 1U : 0U, maximum_work_count - result.work_count);
    else {
      if (!state.planar_cut || state.planar_revision != revision) return result;
      batch.valid = true;
      const auto& records = state.planar_cut->record_requests;
      if (state.planar_request < records.size() && result.written < capacity && result.work_count < maximum_work_count) {
        request = records[state.planar_request++]; batch.written = batch.work_count = 1U;
      }
      batch.converged = batch.finished = state.planar_request == records.size();
    }
    if (!batch.valid) return lod_record_batch();
    result.valid = true; result.finished = batch.finished;
    result.consistent = batch.consistent; result.converged = batch.converged;
    result.work_count += batch.work_count;
    if (batch.written) {
      auto& row = output[result.written++]; row = terrain_request(); row.record = request;
      row.observation = state.storage.observe(request.patch);
      const lod_detail_key key{request.patch.level, request.patch.id};
      if (row.observation == terrain_storage_status::ok) {
        auto input = state.storage.input_state(request.kind, key);
        if (request.kind == lod_record_kind::detail && key.level >= state.effective_maximum_data_level &&
            input == terrain_input_state::missing) {
          row.observation = state.storage.confirm_no_data(key, true);
          input = state.storage.input_state(request.kind, key);
        }
        row.ready = input == terrain_input_state::ready;
        row.input_present = input != terrain_input_state::missing;
        // Only an input requested from the host may have a late response.
        // Internally inherited absence and the DEM ceiling need no such pin.
        if (!row.input_present) state.observed.emplace(key.level, key.id);
        row.failed = state.failed.count(work(request.kind, key)) != 0U;
        if (input == terrain_input_state::present) state.enqueue_pending(request.kind, key);
      }
    }
  } while (!result.finished && result.written < capacity && result.work_count < maximum_work_count);
  return result;
}

terrain_storage_status terrain_model::submit(lod_record_kind kind, const lod_detail_key& key,
    const std::uint8_t* data, std::size_t bytes) {
  auto& state = *implementation_;
  if (!state.known(kind, key)) return terrain_storage_status::invalid_argument;
  const auto result = state.storage.submit(kind, key, data, bytes);
  if (result == terrain_storage_status::ok) {
    if (state.failed.erase(work(kind, key))) state.record_changes.insert(work(kind, key));
    state.enqueue(kind, key);
  } else if (result == terrain_storage_status::invalid_record) {
    const auto item = work(kind, key);
    if (state.failed.insert(item).second) state.record_changes.insert(item);
  }
  return result;
}

terrain_storage_status terrain_model::confirm_no_data(const lod_detail_key& key, bool descendants) {
  auto& state = *implementation_;
  if (!state.known(lod_record_kind::detail, key)) return terrain_storage_status::invalid_argument;
  const auto result = state.storage.confirm_no_data(key, descendants);
  if (result == terrain_storage_status::ok) {
    const auto item = work(lod_record_kind::detail, key);
    if (state.failed.erase(item)) state.record_changes.insert(item);
    state.enqueue(lod_record_kind::detail, key);
  }
  return result;
}

bool terrain_model::set_failed(lod_record_kind kind, const lod_detail_key& key, bool failed) {
  auto& state = *implementation_;
  if (!state.known(kind, key)) return false;
  const auto item = work(kind, key);
  const bool changed = failed ? state.failed.insert(item).second : state.failed.erase(item) != 0U;
  if (changed) state.record_changes.insert(item);
  return true;
}

terrain_storage_status terrain_model::read_surfaces(std::uint64_t revision, std::size_t first,
    terrain_surface* output, std::size_t capacity, std::size_t& written) const {
  written = 0U;
  const auto& state = *implementation_;
  if (!state.valid || (capacity && !output)) return terrain_storage_status::invalid_argument;
  lod_patch patch;
  std::size_t count = 0U;
  if (state.config.radius ? !state.lod.read_active_patches(revision, first, &patch, 0U, count) :
      !state.planar_cut || state.planar_revision != revision || first > state.planar_cut->patches.size())
    return terrain_storage_status::invalid_argument;
  while (written < capacity) {
    if (state.config.radius) {
      if (!state.lod.read_active_patches(revision, first + written, &patch, 1U, count)) return terrain_storage_status::invalid_argument;
    } else {
      count = first + written < state.planar_cut->patches.size() ? 1U : 0U;
      if (count) patch = state.planar_cut->patches[first + written];
    }
    if (!count) break;
    terrain_height_view height;
    if (!state.storage.read_height({patch.level, patch.id}, height) ||
        (height.samples->value().fragment_mask & patch.fragment_mask) != patch.fragment_mask)
      return terrain_storage_status::waiting;
    auto& row = output[written++]; row.patch = patch; row.height = std::move(height);
  }
  return terrain_storage_status::ok;
}

bool terrain_model::erase_record(lod_record_kind kind, const lod_detail_key& key) {
  return implementation_->storage.erase_record(kind, key);
}

bool terrain_model::evict_inactive_node(const lod_detail_key& key) {
  // The request frontier can omit resident ancestors and offscreen leaves.
  // A complete cut still needs their heights, even after a camera change.
  const auto& state = *implementation_;
  if (state.config.radius && state.lod.contains_node(key)) return false;
  return erase_node(key);
}

bool terrain_model::erase_node(const lod_detail_key& key) {
  auto& state = *implementation_;
  if (!state.storage.erase_node(key)) return false;
  for (auto kind : {lod_record_kind::root, lod_record_kind::detail}) {
    const auto item = work(kind, key);
    state.pending.erase(item); state.waiting.erase(item); state.failed.erase(item); state.record_changes.erase(item);
  }
  state.observed.erase({key.level, key.id});
  return true;
}

terrain_storage_stats terrain_model::stats() const { return implementation_->storage.stats(); }

}  // namespace frame
}  // namespace terra
