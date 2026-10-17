#include <terra/frame/camera.hpp>
#include <terra/frame/lod.hpp>

#include <algorithm>
#include <cmath>
#include <iostream>
#include <set>
#include <stdexcept>

namespace {
using key = std::pair<std::size_t, terra::core::grid_point>;
using keys = std::set<key>;
struct selection { keys visible; float error = 0.0F; };

selection solve(double radius, double elevation, double distance) {
  const float fov = 0.5233333333333334F;
  terra::frame::globe_camera camera(static_cast<float>(radius), 960, 519, fov);
  camera.set_target_degrees(116.56230, 40.74863);
  camera.set_target_height(elevation);
  camera.set_distance(distance);
  const auto view = camera.snapshot();
  const float threshold = 1.25F / 519.0F * 2.0F * std::tan(fov * 0.5F);
  terra::frame::cylindrical_lod_controller model;
  model.configure(radius, 64U, 40U, 65536U);
  terra::frame::lod_update_budget budget;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.maximum_change_count = 128U;
  budget.maximum_priority_update_count = 1024U;
  terra::frame::lod_resource_state resources;
  keys roots, details;
  for (const auto& root : terra::core::cylindrical_roots())
    resources.height_ranges.push_back({{0U, root.id()}, elevation, elevation});
  resources.height_revision = 1U;
  for (std::size_t turn = 0U; turn < 5000U; ++turn) {
    const auto cut = model.update_step(threshold, view, resources, budget);
    if (!cut.complete || cut.limited_by_capacity) throw std::runtime_error("elevation equivalence exhausted topology safety limit");
    bool changed = false;
    for (const auto& request : cut.record_requests) {
      const key id{request.patch.level, request.patch.id};
      if (request.kind == terra::frame::lod_record_kind::root) {
        if (roots.insert(id).second) {
          resources.available_roots.push_back({id.first, id.second}); changed = true;
        }
      } else if (details.insert(id).second) {
        resources.available_details.push_back({id.first, id.second}); changed = true;
      }
    }
    if (changed) ++resources.revision;
    if (!cut.converged || changed) continue;
    selection result;
    for (const auto& patch : cut.patches) if (patch.visible) {
      if (patch.level == 40U) throw std::runtime_error("elevation equivalence reached level ceiling");
      result.visible.emplace(patch.level, patch.id);
      result.error = std::max(result.error, patch.priority);
    }
    if (result.error > threshold * 1.001F) throw std::runtime_error("elevation equivalence did not meet error");
    return result;
  }
  throw std::runtime_error("elevation equivalence did not settle");
}
}  // namespace

int main() {
  try {
    // Both descriptions have exactly the same world-space surface and camera:
    // sphere(R) + constant height(H) == sphere(R+H) + zero height.
    // Terrain bounds must not include an unrelated sea-level column.
    for (const double distance : {5000.0, 2000.0}) {
      const auto elevated = solve(6378000.0, 2048.0, distance);
      const auto shifted = solve(6380048.0, 0.0, distance);
      std::cout << "range=" << distance << " elevated=" << elevated.visible.size()
                << " equivalent=" << shifted.visible.size() << '\n';
      if (elevated.visible != shifted.visible || std::abs(elevated.error - shifted.error) > 1e-7F)
        throw std::runtime_error("equivalent elevated terrain produced different visibility/LOD");
    }
  } catch (const std::exception& error) { std::cerr << error.what() << '\n'; return 1; }
  return 0;
}
