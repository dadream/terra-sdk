#include <terra/frame/imagery.hpp>

#include <algorithm>
#include <cmath>
#include <limits>
#include <map>
#include <set>
#include <string>
#include <utility>

namespace terra {
namespace frame {
namespace {

std::string tile_key(const core::wmts_tile_key& tile) {
  return std::to_string(tile.level) + "/" + std::to_string(tile.matrix) +
      "/" + std::to_string(tile.row) + "/" + std::to_string(tile.column);
}

core::bounds2d cell_bounds(const core::wmts_tile_key& source,
                          const core::wmts_tile_key& tile) {
  const double scale = std::ldexp(1.0, tile.level - source.level);
  const double u = static_cast<double>(tile.column) / scale - source.column;
  const double v = static_cast<double>(tile.row) / scale - source.row;
  return core::bounds2d(core::vector2d{{u, v}},
                        core::vector2d{{u + 1.0 / scale, v + 1.0 / scale}});
}

bool intersects(const core::bounds2d& left, const core::bounds2d& right) {
  return left.minimum[0] < right.maximum[0] &&
      left.maximum[0] > right.minimum[0] &&
      left.minimum[1] < right.maximum[1] &&
      left.maximum[1] > right.minimum[1];
}

bool intersects_hull(const std::vector<core::vector2d>& hull,
                     const core::bounds2d& cell) {
  if (hull.size() < 3U) return true;
  for (std::size_t i = 0U; i < hull.size(); ++i) {
    const auto& a = hull[i];
    const auto& b = hull[(i + 1U) % hull.size()];
    const double dx = b[0] - a[0], dy = b[1] - a[1];
    const double u = dy > 0.0 ? cell.minimum[0] : cell.maximum[0];
    const double v = dx > 0.0 ? cell.maximum[1] : cell.minimum[1];
    if (dx * (v - a[1]) - dy * (u - a[0]) <= 0.0) return false;
  }
  return true;
}

}  // namespace

struct imagery_controller::implementation {
  struct reference {
    std::size_t surface = 0U;
    std::vector<std::size_t> regions;
  };
  struct node {
    core::wmts_tile_key tile;
    std::vector<reference> refs;
    double error = 0.0;
    std::uint64_t revision = 0U;
    std::uint64_t children_revision = 0U;
    std::vector<node*> children;
  };
  std::map<std::string, node> nodes;
  std::set<std::string> previous_splits;
  std::uint64_t revision = 0U;

  node& measure(const core::wmts_tile_key& tile, std::vector<reference> refs,
                const std::vector<imagery_surface>& surfaces,
                const imagery_budget& budget) {
    node& result = nodes[tile_key(tile)];
    result.tile = tile;
    result.refs = std::move(refs);
    result.error = 0.0;
    result.revision = revision;
    result.children_revision = 0U;
    for (const auto& ref : result.refs) {
      const auto& surface = surfaces[ref.surface];
      const double divisor = budget.tile_size *
          std::ldexp(1.0, tile.level - surface.source.level);
      for (const auto region : ref.regions) {
        result.error = std::max(result.error,
            surface.regions[region].pixels_per_uv / divisor);
      }
    }
    return result;
  }

  std::vector<node*> children(node& parent,
                              const std::vector<imagery_surface>& surfaces,
                              const imagery_budget& budget) {
    std::vector<node*> result;
    if (parent.children_revision == revision) return parent.children;
    parent.children_revision = revision;
    if (parent.tile.column > (std::numeric_limits<int>::max() - 1) / 2 ||
        parent.tile.row > (std::numeric_limits<int>::max() - 1) / 2) return result;
    for (int row = 0; row < 2; ++row) {
      for (int column = 0; column < 2; ++column) {
        const core::wmts_tile_key tile(parent.tile.level + 1, parent.tile.matrix + 1,
            parent.tile.row * 2 + row, parent.tile.column * 2 + column);
        std::vector<reference> refs;
        for (const auto& source_ref : parent.refs) {
          const auto& surface = surfaces[source_ref.surface];
          const auto cell = cell_bounds(surface.source, tile);
          if (!intersects_hull(surface.hull, cell)) continue;
          reference ref;
          ref.surface = source_ref.surface;
          for (const auto index : source_ref.regions) {
            if (intersects(surface.regions[index].uv, cell)) ref.regions.push_back(index);
          }
          if (!ref.regions.empty()) refs.push_back(std::move(ref));
        }
        if (!refs.empty()) result.push_back(&measure(tile, std::move(refs), surfaces, budget));
      }
    }
    parent.children = result;
    return result;
  }

  imagery_cut plan(const std::vector<imagery_surface>& surfaces,
                    const imagery_budget& budget) {
    imagery_cut result;
    if (!std::isfinite(budget.requested_pixel_error) || budget.requested_pixel_error <= 0.0 ||
        budget.tile_size == 0U || budget.maximum_level > 28U ||
        budget.maximum_texture_count == 0U || budget.maximum_draw_count == 0U) return result;
    result.requested_pixel_error = budget.requested_pixel_error;
    result.feasible_pixel_error = budget.requested_pixel_error;
    ++revision;
    bool projection_limited = false;
    std::map<std::string, std::pair<core::wmts_tile_key, std::vector<reference>>> roots;
    for (std::size_t i = 0U; i < surfaces.size(); ++i) {
      const auto& surface = surfaces[i];
      if (!surface.source.is_valid() || surface.source.level > 28) return result;
      const int divisor = 1 << surface.source.level;
      const core::wmts_tile_key root(0, surface.source.matrix - surface.source.level,
          surface.source.row / divisor, surface.source.column / divisor);
      reference ref;
      ref.surface = i;
      for (std::size_t r = 0U; r < surface.regions.size(); ++r) {
        const auto& region = surface.regions[r];
        if (std::isnan(region.pixels_per_uv) || region.pixels_per_uv < 0.0 ||
            !std::isfinite(region.uv.minimum[0]) || !std::isfinite(region.uv.minimum[1]) ||
            !std::isfinite(region.uv.maximum[0]) || !std::isfinite(region.uv.maximum[1])) return result;
        projection_limited = projection_limited || !std::isfinite(region.pixels_per_uv);
        ref.regions.push_back(r);
      }
      if (ref.regions.empty()) continue;
      auto& entry = roots[tile_key(root)];
      entry.first = root;
      entry.second.push_back(std::move(ref));
    }
    std::map<std::string, node*> leaves;
    std::size_t draws = 0U;
    for (auto& root : roots) {
      node& value = measure(root.second.first, std::move(root.second.second), surfaces, budget);
      leaves.emplace(root.first, &value);
      draws += value.refs.size();
    }
    std::set<std::string> splits;
    if (leaves.size() > budget.maximum_texture_count || draws > budget.maximum_draw_count) return result;
    for (;;) {
      // An unbounded projection cannot define a finite refinement target.
      // Preserve a uniform root coverage cut until measurement is valid again.
      if (projection_limited) break;
      node* selected = nullptr;
      std::string selected_key;
      std::vector<node*> selected_children;
      std::size_t selected_draws = draws;
      for (const auto& leaf : leaves) {
        node& value = *leaf.second;
        const double threshold = budget.requested_pixel_error *
            (previous_splits.count(leaf.first) != 0U ? 0.8 : 1.0);
        if (value.error <= threshold) continue;
        if (value.tile.level >= static_cast<int>(budget.maximum_level)) {
          result.limited_by_level = result.limited_by_level || value.error > budget.requested_pixel_error;
          continue;
        }
        auto children_of_node = children(value, surfaces, budget);
        if (children_of_node.empty()) continue;
        std::size_t next_draws = draws - value.refs.size();
        for (const auto* child : children_of_node) next_draws += child->refs.size();
        const bool textures_fit = leaves.size() - 1U + children_of_node.size() <= budget.maximum_texture_count;
        const bool draws_fit = next_draws <= budget.maximum_draw_count;
        if (!textures_fit || !draws_fit) {
          result.limited_by_texture_budget = result.limited_by_texture_budget ||
              (!textures_fit && value.error > budget.requested_pixel_error);
          result.limited_by_draw_budget = result.limited_by_draw_budget ||
              (!draws_fit && value.error > budget.requested_pixel_error);
          continue;
        }
        if (selected == nullptr || value.error > selected->error ||
            (value.error == selected->error && leaf.first < selected_key)) {
          selected = &value;
          selected_key = leaf.first;
          selected_children = std::move(children_of_node);
          selected_draws = next_draws;
        }
      }
      if (selected == nullptr) break;
      leaves.erase(selected_key);
      for (node* child : selected_children) leaves[tile_key(child->tile)] = child;
      splits.insert(selected_key);
      draws = selected_draws;
    }
    for (const auto& leaf : leaves) {
      const node& value = *leaf.second;
      result.maximum_pixel_error = std::max(result.maximum_pixel_error, value.error);
      for (const auto& ref : value.refs) {
        imagery_draw draw;
        draw.draw_index = surfaces[ref.surface].draw_index;
        draw.tile = value.tile;
        draw.pixel_error = value.error;
        result.draws.push_back(draw);
      }
    }
    result.selected_texture_count = leaves.size();
    result.feasible_pixel_error = std::max(result.requested_pixel_error, result.maximum_pixel_error);
    result.complete = true;
    previous_splits = std::move(splits);
    while (nodes.size() > 4096U) {
      auto oldest = nodes.end();
      for (auto it = nodes.begin(); it != nodes.end(); ++it) {
        if (it->second.revision == revision) continue;
        if (oldest == nodes.end() || it->second.revision < oldest->second.revision) oldest = it;
      }
      if (oldest == nodes.end()) break;
      nodes.erase(oldest);
    }
    result.cached_node_count = nodes.size();
    return result;
  }
};

imagery_controller::imagery_controller() : implementation_(new implementation()) {}
imagery_controller::~imagery_controller() = default;
void imagery_controller::clear() { implementation_.reset(new implementation()); }
imagery_cut imagery_controller::plan(const std::vector<imagery_surface>& surfaces,
                                      const imagery_budget& budget) {
  imagery_cut result = implementation_->plan(surfaces, budget);
  if (result.complete && std::isfinite(result.maximum_pixel_error) &&
      result.maximum_pixel_error > budget.requested_pixel_error &&
      (result.limited_by_texture_budget || result.limited_by_draw_budget)) {
    // Apply one feasible error to the entire visible surface. Spending the
    // remaining slots on isolated finer tiles would make equal-error regions
    // unnecessarily inconsistent and increase transfer/partition work.
    imagery_budget feasible = budget;
    feasible.requested_pixel_error = result.maximum_pixel_error;
    implementation_->previous_splits.clear();
    imagery_cut uniform = implementation_->plan(surfaces, feasible);
    if (uniform.complete) {
      uniform.requested_pixel_error = budget.requested_pixel_error;
      uniform.feasible_pixel_error = std::max(budget.requested_pixel_error, uniform.maximum_pixel_error);
      uniform.limited_by_texture_budget = result.limited_by_texture_budget;
      uniform.limited_by_draw_budget = result.limited_by_draw_budget;
      uniform.limited_by_level = uniform.limited_by_level || result.limited_by_level;
      return uniform;
    }
  }
  return result;
}

}  // namespace frame
}  // namespace terra
