#include <terra/core/coordinate_transform.hpp>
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
  // A mountain can remain visible above a plane which excludes the ellipsoid.
  // Height arrival alone must change visibility without a camera or record change.
  terra::frame::cylindrical_lod_controller mountains;
  mountains.configure(radius, 64U, 30U, 65536U);
  terra::frame::camera_snapshot grazing;
  const auto root_id = terra::core::cylindrical_roots()[0U].id();
  const auto up = terra::core::coordinate_transform::cylindrical(radius).up_from_uvh({{-135.0, 45.0, 0.0}});
  for (std::size_t i = 0U; i < 3U; ++i) grazing.position[i] = up[i] * (radius + 20000.0);
  for (auto& plane : grazing.clip_planes) plane = {{0.0, 0.0, 0.0, 1.0}};
  grazing.clip_planes[0U] = {{up[0], up[1], up[2], -(radius + 5000.0)}};
  const auto root_visible = [&root_id](const terra::frame::lod_cut& cut) {
    return std::any_of(cut.patches.begin(), cut.patches.end(), [&root_id](const terra::frame::lod_patch& patch) {
      return patch.id == root_id && patch.visible;
    });
  };
  terra::frame::lod_resource_state elevation;
  elevation.revision = 1U;
  const auto flat = mountains.update(0.005F, grazing, elevation);
  require(!root_visible(flat), "grazing fixture did not exclude the zero-height root");
  for (const auto& patch : flat.patches) {
    if (patch.id != root_id) continue;
    terra::frame::lod_height_range range;
    range.key = {patch.level, patch.id};
    range.minimum = 0.0;
    range.maximum = 9000.0;
    elevation.height_ranges.push_back(range);
  }
  ++elevation.height_revision;
  const auto elevated = mountains.update(0.005F, grazing, elevation);
  require(root_visible(elevated), "real terrain height was ignored by frustum selection");
  const auto stable_elevated = mountains.update(0.005F, grazing, elevation);
  require(stable_elevated.priority_update_count == 0U, "unchanged elevation rebuilt priorities");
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

  camera.set_distance(46237.5);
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

  camera.set_distance(radius * 1.5);
  budget.maximum_priority_update_count = 3U;
  const auto moving = model.update_step(threshold, camera.snapshot(),
                                        data.state, budget);
  require(moving.budget_exhausted && !moving.converged &&
              visible_keys(moving) == visible_keys(near),
          "a new camera published a partially evaluated terrain cut");
  budget.maximum_priority_update_count = 17U;
  settle(model, threshold, camera.snapshot(), data, budget);
  camera.set_distance(46237.5);
  require(visible_keys(settle(model, threshold, camera.snapshot(), data, budget))
              == visible_keys(reference),
          "coarsening invalidated persistent candidates for a cached return");
  terra::frame::cylindrical_lod_controller bounded;
  bounded.configure(radius, 64U, 30U, 65536U);
  resources bounded_data;
  budget.maximum_node_count = 96U;
  const auto limited = settle(bounded, threshold, camera.snapshot(), bounded_data, budget);
  require(limited.limited_by_capacity && limited.feasible_threshold == threshold &&
              limited.node_count <= budget.maximum_node_count,
          "local admission lost the requested terrain precision or exceeded capacity");
  const auto parked = bounded.update_step(threshold, camera.snapshot(), bounded_data.state, budget);
  require(parked.converged && parked.limited_by_capacity && !parked.budget_exhausted &&
              parked.change_count == 0U && parked.priority_update_count == 0U &&
              visible_keys(parked) == visible_keys(limited) &&
              parked.record_requests.size() == limited.record_requests.size(),
          "an unchanged capacity limit lost its retained demand or quality state");
  const auto limited_visible = visible_keys(limited);
  budget.maximum_node_count = 65536U;
  const auto resumed = settle(bounded, threshold, camera.snapshot(), bounded_data, budget);
  require(!resumed.limited_by_capacity && visible_keys(resumed) == visible_keys(reference) &&
              visible_keys(resumed) != limited_visible,
          "capacity recovery did not resume the original refinement demand");
  budget.maximum_node_count = 96U;
  camera.set_distance(radius * 1.5);
  settle(bounded, threshold, camera.snapshot(), bounded_data, budget);
  camera.set_distance(46237.5);
  const auto returned = settle(bounded, threshold, camera.snapshot(), bounded_data, budget);
  require(returned.node_count <= budget.maximum_node_count &&
              returned.limited_by_capacity && returned.feasible_threshold == threshold,
          "a repeated interaction exceeded capacity or changed the feasible cut");
  terra::frame::cylindrical_lod_controller grazing_model;
  grazing_model.configure(radius, 64U, 30U, 65536U);
  resources grazing_data;
  require(camera.set_target_degrees(116.56230, 40.74863), "invalid reported target");
  camera.set_distance(6378.0);
  camera.set_tilt_radians(-76.3 * 3.14159265358979323846 / 180.0);
  camera.rotate_yaw_radians(14.5 * 3.14159265358979323846 / 180.0);
  budget.maximum_visible_fragment_count = 64U;
  budget.maximum_node_count = 1024U;
  const auto reported = settle(grazing_model, threshold, camera.snapshot(), grazing_data, budget);
  require(reported.complete && reported.feasible_threshold == threshold && reported.node_count > 8U,
          "a camera inside conservative bounds stopped data-ready local refinement");

  // Reclaim a settled graph without moving the camera. The previous round's
  // protected dependency splits must become eligible when capacity changes.
  // Repeating shrink/grow at tiny work budgets exercises shared child fragments
  // and interrupted priority scans; validate against the returned cut, not the
  // scheduler's private accounting.
  terra::frame::cylindrical_lod_controller resizing;
  resizing.configure(radius, 64U, 30U, 65536U);
  resources resizing_data;
  for (std::size_t round = 0; round < 6U; ++round) {
    budget.maximum_priority_update_count = 3U;
    budget.maximum_change_count = 1U;
    budget.maximum_node_count = round % 2U ? 96U : 1024U;
    budget.maximum_visible_fragment_count = round % 2U ? 40U : 128U;
    budget.maximum_split_count = round % 2U ? 24U : 256U;
    const auto cut = settle(resizing, threshold, camera.snapshot(), resizing_data, budget);
    std::size_t fragments = 16U;
    for (const auto& patch : cut.patches) {
      if (patch.visible) fragments += (patch.has_fragment(0U) ? 1U : 0U) +
                                     (patch.has_fragment(1U) ? 1U : 0U);
    }
    require(fragments <= budget.maximum_visible_fragment_count,
            "repeated capacity change lost visible-fragment accounting");
    require(cut.node_count - cut.patches.size() <= budget.maximum_split_count &&
                cut.node_count <= budget.maximum_node_count,
            "same-view capacity reclamation stalled or lost split accounting");
    if (round % 2U == 0U) require(cut.node_count > 96U,
        "restored capacity did not resume the retained fine demand");
  }
  return 0;
}
