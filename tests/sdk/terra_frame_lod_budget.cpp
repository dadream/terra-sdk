#include <terra/frame/camera.hpp>
#include <terra/frame/lod.hpp>

#include <algorithm>
#include <cmath>
#include <numeric>
#include <set>
#include <stdexcept>
#include <utility>

namespace {

using resource_key = std::pair<std::size_t, terra::core::grid_point>;

void require(bool condition, const char* message) {
  if (!condition) {
    throw std::runtime_error(message);
  }
}

struct resources {
  std::set<resource_key> roots;
  std::set<resource_key> details;
  terra::frame::lod_resource_state state;

  bool receive(const terra::frame::lod_cut& cut) {
    bool changed = false;
    for (const auto& request : cut.record_requests) {
      const resource_key key(request.patch.level, request.patch.id);
      changed = (request.kind == terra::frame::lod_record_kind::root
          ? roots.insert(key).second : details.insert(key).second) || changed;
    }
    if (changed) {
      ++state.revision;
      state.available_roots.clear();
      state.available_details.clear();
      for (const auto& key : roots) {
        state.available_roots.push_back({key.first, key.second});
      }
      for (const auto& key : details) {
        state.available_details.push_back({key.first, key.second});
      }
    }
    return changed;
  }
};

std::set<resource_key> visible_keys(const terra::frame::lod_cut& cut) {
  std::set<resource_key> result;
  for (const auto& patch : cut.patches) {
    if (patch.visible) {
      result.emplace(patch.level, patch.id);
    }
  }
  return result;
}

terra::frame::lod_cut settle(terra::frame::cylindrical_lod_controller& model,
                            float threshold,
                            const terra::frame::camera_snapshot& camera,
                            resources& data,
                            const terra::frame::lod_update_budget& budget) {
  for (std::size_t step = 0U; step < 20000U; ++step) {
    const auto cut = model.update_step(threshold, camera, data.state, budget);
    require(cut.complete, "a bounded step lost the complete display cut");
    require(cut.change_count <= budget.maximum_change_count,
            "dependency refinement exceeded the topology budget");
    require(cut.priority_update_count <= budget.maximum_priority_update_count,
            "a priority scan exceeded its resumable work budget");
    require(std::accumulate(cut.leaf_count_by_level.begin(),
                           cut.leaf_count_by_level.end(), std::size_t(0U)) ==
                cut.patches.size(),
            "a partial step published mismatched leaf accounting");
    const bool received = data.receive(cut);
    if (cut.converged && !received) {
      return cut;
    }
  }
  throw std::runtime_error("bounded LOD steps did not converge");
}

}  // namespace

int main() {
  const double radius = 6378000.0;
  const float fov = static_cast<float>(45.0 * 3.14159265358979323846 / 180.0);
  terra::frame::globe_camera camera(static_cast<float>(radius), 1740, 958, fov);
  require(camera.set_target_degrees(118.81039, 31.62401),
          "failed to set the regression camera");
  const float threshold = 1.25F / 958.0F * 2.0F * std::tan(fov * 0.5F);
  terra::frame::cylindrical_lod_controller model;
  model.configure(radius, 64U, 30U, 65536U);
  resources data;
  terra::frame::lod_update_budget budget;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.maximum_priority_update_count = 2U;
  budget.maximum_change_count = 1U;
  const auto partial = model.update_step(threshold, camera.snapshot(),
                                         data.state, budget);
  require(partial.complete && partial.patches.size() == 8U &&
              partial.priority_update_count == 2U &&
              partial.pending_priority_update_count == 6U &&
              partial.budget_exhausted && !partial.converged,
          "an incomplete priority scan did not retain root coverage");
  data.receive(partial);
  budget.maximum_priority_update_count = 17U;
  budget.maximum_change_count = 4U;
  settle(model, threshold, camera.snapshot(), data, budget);

  camera.set_distance(6424237.5);
  const auto reference = terra::frame::select_procedural_cylindrical_lod(
      radius, 64U, threshold, camera.snapshot(), 30U, 65536U);
  const auto near = settle(model, threshold, camera.snapshot(), data, budget);
  require(visible_keys(near) == visible_keys(reference),
          "bounded dependency updates differ from the one-shot reference");
  const auto unchanged = model.update_step(threshold, camera.snapshot(),
                                           data.state, budget);
  require(unchanged.converged && unchanged.change_count == 0U &&
              unchanged.priority_update_count == 0U &&
              unchanged.pending_priority_update_count == 0U,
          "a settled view rebuilt priorities instead of retaining its queues");

  camera.set_distance(radius * 2.5);
  budget.maximum_priority_update_count = 3U;
  const auto moving = model.update_step(threshold, camera.snapshot(),
                                        data.state, budget);
  require(moving.budget_exhausted && !moving.converged &&
              visible_keys(moving) == visible_keys(near),
          "a new camera published a partially evaluated terrain cut");
  budget.maximum_priority_update_count = 17U;
  settle(model, threshold, camera.snapshot(), data, budget);
  camera.set_distance(6424237.5);
  require(visible_keys(settle(model, threshold, camera.snapshot(), data, budget))
              == visible_keys(reference),
          "coarsening invalidated persistent candidates for a cached return");
  terra::frame::cylindrical_lod_controller bounded;
  bounded.configure(radius, 64U, 30U, 65536U);
  resources bounded_data;
  budget.maximum_node_count = 96U;
  const auto limited = settle(bounded, threshold, camera.snapshot(), bounded_data, budget);
  require(limited.limited_by_capacity && limited.feasible_threshold > threshold &&
              limited.node_count <= budget.maximum_node_count,
          "capacity did not select a globally feasible terrain threshold");
  const auto feasible_reference = terra::frame::select_procedural_cylindrical_lod(
      radius, 64U, limited.feasible_threshold, camera.snapshot(), 30U, 65536U);
  require(visible_keys(limited) == visible_keys(feasible_reference),
          "capacity produced an isolated finer region instead of one feasible cut");
  camera.set_distance(radius * 2.5);
  settle(bounded, threshold, camera.snapshot(), bounded_data, budget);
  camera.set_distance(6424237.5);
  const auto returned = settle(bounded, threshold, camera.snapshot(), bounded_data, budget);
  require(returned.node_count <= budget.maximum_node_count &&
              visible_keys(returned) == visible_keys(limited),
          "a repeated interaction exceeded capacity or changed the feasible cut");
  return 0;
}
