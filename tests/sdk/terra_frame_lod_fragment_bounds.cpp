#include <terra/frame/camera.hpp>
#include <terra/frame/lod.hpp>

#include <algorithm>
#include <cmath>
#include <iostream>
#include <set>
#include <stdexcept>

namespace {
using namespace terra;
using key = std::pair<std::size_t, core::grid_point>;
void require(bool value, const char* message) { if (!value) throw std::runtime_error(message); }

frame::lod_cut settle(frame::cylindrical_lod_controller& model, frame::lod_resource_state& source,
    const frame::camera_snapshot& camera, float threshold, bool discover) {
  frame::lod_update_budget budget;
  budget.maximum_elapsed_milliseconds = 0.0;
  std::set<key> roots, details;
  for (const auto& row : source.available_roots) roots.insert({row.level, row.id});
  for (const auto& row : source.available_details) details.insert({row.level, row.id});
  for (std::size_t turn = 0U; turn < 20000U; ++turn) {
    const auto cut = model.update_step(threshold, camera, source, budget);
    require(cut.complete && !cut.limited_by_capacity, "fragment bounds exhausted selection capacity");
    bool changed = false;
    if (discover) for (const auto& request : cut.record_requests) {
      const key id{request.patch.level, request.patch.id};
      const bool root = request.kind == frame::lod_record_kind::root;
      if ((root ? roots : details).insert(id).second) {
        (root ? source.available_roots : source.available_details).push_back({id.first, id.second});
        if (root) for (std::uint32_t f = 0U; f < 2U; ++f)
          source.height_ranges.push_back({{id.first, id.second}, f, 0.0, 0.0});
        changed = true;
      }
    }
    if (changed) { ++source.revision; ++source.height_revision; }
    if (!changed && cut.converged && !cut.budget_exhausted) return cut;
  }
  throw std::runtime_error("fragment bounds did not settle");
}

void verify() {
  const double radius = 6378000.0;
  const float fov = 0.5233333333333334F;
  frame::globe_camera camera(static_cast<float>(radius), 960, 497, fov);
  require(camera.set_target_degrees(116.5623, 40.74863), "invalid target");
  camera.set_distance(9567.0); camera.set_tilt_radians(76.3 * std::acos(-1.0) / 180.0);
  const auto view = camera.snapshot();
  const float threshold = 1.25F / 497.0F * 2.0F * std::tan(fov * 0.5F);
  frame::cylindrical_lod_controller model;
  model.configure(radius, 64U, 40U, 65536U);
  frame::lod_resource_state source;
  const auto discovered = settle(model, source, view, threshold, true);
  const auto chosen = std::find_if(discovered.patches.begin(), discovered.patches.end(), [](const frame::lod_patch& patch) {
    return patch.visible && patch.level > 0U && (patch.fragment_mask == 1U || patch.fragment_mask == 2U);
  });
  require(chosen != discovered.patches.end(), "fixture has no visible partial diamond");
  const auto level = chosen->level; const auto id = chosen->id;
  const std::uint32_t active = chosen->fragment_mask == 1U ? 0U : 1U;
  for (std::uint32_t f = 0U; f < 2U; ++f) source.height_ranges.push_back({{level, id}, f, 0.0, 0.0});
  ++source.height_revision;
  const auto baseline = settle(model, source, view, threshold, false);
  const auto patch = [&](const frame::lod_cut& cut) -> const frame::lod_patch& {
    const auto found = std::find_if(cut.patches.begin(), cut.patches.end(), [&](const frame::lod_patch& p) {
      return p.level == level && p.id == id;
    });
    require(found != cut.patches.end(), "parked topology changed"); return *found;
  };
  const float original_error = patch(baseline).priority;
  // Freeze topology credit only for the local numerical assertion; the full
  // route above/below must converge with unchanged public precision/budgets.
  frame::lod_update_budget parked;
  parked.maximum_change_count = 0U; parked.maximum_priority_update_count = 65536U;
  parked.maximum_elapsed_milliseconds = 0.0;
  for (auto& row : source.height_ranges) if (row.key.level == level && row.key.id == id && row.fragment != active)
    row.maximum = 100000.0;
  ++source.height_revision;
  const auto offside = model.update_step(threshold, view, source, parked);
  require(patch(offside).priority == original_error && offside.core_visible.digest == baseline.core_visible.digest &&
          offside.core_all.digest == baseline.core_all.digest, "off-side cache fill changed active geometry/error");
  require(offside.resource_input.digest != baseline.resource_input.digest, "off-side input change was omitted from receipt");
  for (auto& row : source.height_ranges) if (row.key.level == level && row.key.id == id && row.fragment == active)
    row.maximum = 100000.0;
  ++source.height_revision;
  const auto elevated = model.update_step(threshold, view, source, parked);
  require(patch(elevated).priority != original_error, "active-side elevation did not affect error");
  source.height_ranges.erase(std::remove_if(source.height_ranges.begin(), source.height_ranges.end(), [&](const frame::lod_height_range& row) {
    return row.key.level == level && row.key.id == id;
  }), source.height_ranges.end());
  ++source.height_revision;
  const auto removed = model.update_step(threshold, view, source, parked);
  require(patch(removed).priority == original_error && removed.core_visible.digest == baseline.core_visible.digest,
          "removed metadata retained undisclosed elevation history");
  const auto returned = settle(model, source, view, threshold, false);
  frame::cylindrical_lod_controller fresh;
  fresh.configure(radius, 64U, 40U, 65536U);
  const auto reference = settle(fresh, source, view, threshold, false);
  require(returned.core_all.digest == reference.core_all.digest && returned.core_visible.digest == reference.core_visible.digest,
          "retained and fresh fixed-input cuts differ after metadata removal");
  std::cout << "Fragment bounds: off-side isolation, active-side error, removal and fresh/retained convergence passed\n";
}
}
int main() { try { verify(); return 0; } catch (const std::exception& error) { std::cerr << error.what() << '\n'; return 1; } }
