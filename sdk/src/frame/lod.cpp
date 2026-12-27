#include <terra/frame/lod.hpp>

#include <terra/core/coordinate_transform.hpp>
#include <terra/frame/surface_mesh.hpp>
#include "step_clock.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <iterator>
#include <limits>
#include <map>
#include <new>
#include <set>
#include <utility>

namespace terra {
namespace frame {
namespace {

using vector3 = core::vector3d;

vector3 add(const vector3& left, const vector3& right) {
  return {{left[0] + right[0], left[1] + right[1], left[2] + right[2]}};
}

vector3 subtract(const vector3& left, const vector3& right) {
  return {{left[0] - right[0], left[1] - right[1], left[2] - right[2]}};
}

vector3 scale(const vector3& value, double factor) {
  return {{value[0] * factor, value[1] * factor, value[2] * factor}};
}

double dot(const vector3& left, const vector3& right) {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

vector3 cross(const vector3& left, const vector3& right) {
  return {{left[1] * right[2] - left[2] * right[1],
           left[2] * right[0] - left[0] * right[2],
           left[0] * right[1] - left[1] * right[0]}};
}

double length(const vector3& value) {
  return std::sqrt(dot(value, value));
}

vector3 normalized(const vector3& value) {
  const double value_length = length(value);
  return value_length == 0.0 ? vector3{{0.0, 0.0, 0.0}}
                             : scale(value, 1.0 / value_length);
}

struct morton_less {
  bool operator()(const core::grid_point& left,
                  const core::grid_point& right) const {
    const auto offset = static_cast<std::uint32_t>(-core::grid_coordinate_min);
    std::uint32_t left_greater = 0U;
    std::uint32_t right_greater = 0U;
    // At each bit position the highest differing axis wins (z, then y, then x).
    // Keep that axis's comparison in the masks. The most significant differing
    // position then decides the order of the inverted Morton codes.
    for (std::size_t axis = 0U; axis < left.size(); ++axis) {
      const auto a = offset + static_cast<std::uint32_t>(left[axis]);
      const auto b = offset + static_cast<std::uint32_t>(right[axis]);
      const auto equal_bits = ~(a ^ b);
      left_greater = (left_greater & equal_bits) | (a & ~b);
      right_greater = (right_greater & equal_bits) | (b & ~a);
    }
    return left_greater > right_greater;
  }
};

std::uint64_t priority_order_key(float priority, float threshold) {
  if (!std::isfinite(priority) || priority <= 0.0F) {
    return 0U;
  }
  const double unit = std::max(std::fabs(static_cast<double>(threshold)),
                               1.0e-12);
  const double scaled =
      static_cast<double>(priority) * 4096.0 / unit;
  const double maximum =
      static_cast<double>(std::numeric_limits<std::uint64_t>::max());
  if (scaled >= maximum) {
    return std::numeric_limits<std::uint64_t>::max();
  }
  return static_cast<std::uint64_t>(scaled + 0.5);
}

struct oriented_box {
  vector3 center{{0.0, 0.0, 0.0}};
  std::array<vector3, 3> axes{{vector3{{1.0, 0.0, 0.0}},
                               vector3{{0.0, 1.0, 0.0}},
                               vector3{{0.0, 0.0, 1.0}}}};
  vector3 half_side{{0.0, 0.0, 0.0}};
};

bool valid_fragment(const core::grid_diamond& diamond, std::size_t fragment) {
  const core::grid_point& point = diamond.corner(2U * fragment + 1U);
  for (std::size_t axis = 0U; axis < 3U; ++axis) {
    if (point[axis] < core::grid_coordinate_min ||
        point[axis] > core::grid_coordinate_max) {
      return false;
    }
  }
  return true;
}

std::size_t fragment_from_parent(const core::grid_diamond& diamond,
                                 const core::grid_point& parent) {
  return diamond.corner(1U) == parent ? 0U : 1U;
}

core::vector3d uvh_from_grid(const core::grid_point& point) {
  const double grid_to_degrees =
      90.0 / static_cast<double>(core::grid_coordinate_max);
  const core::grid_value half_root = core::grid_coordinate_max / 2;
  double longitude_grid = 0.0;
  if (point[2] == half_root) {
    longitude_grid = -2.0 * core::grid_coordinate_max +
                     static_cast<double>(point[0] + half_root);
  } else if (point[0] == half_root) {
    longitude_grid = -1.0 * core::grid_coordinate_max +
                     static_cast<double>(-point[2] + half_root);
  } else if (point[2] == -half_root) {
    longitude_grid = static_cast<double>(-point[0] + half_root);
  } else if (point[0] == -half_root) {
    longitude_grid = core::grid_coordinate_max +
                     static_cast<double>(point[2] + half_root);
  }
  return {{longitude_grid * grid_to_degrees,
           static_cast<double>(point[1]) * grid_to_degrees, 0.0}};
}

vector3 xyz_from_grid(const core::coordinate_transform& transform,
                      const core::grid_point& point, double height = 0.0) {
  auto uvh = uvh_from_grid(point);
  uvh[2] = height;
  return transform.xyz_from_uvh(uvh);
}

oriented_box make_box(const core::grid_diamond& diamond,
                      const core::coordinate_transform& transform,
                      double minimum_height, double maximum_height) {
  const vector3 normal = transform.up_from_uvh(uvh_from_grid(diamond.id()));
  // The bound encloses the measured elevation interval. Including a sea-level
  // center here extrudes every elevated patch down to zero, inflating both
  // visibility and projected error even after its real heights are available.
  const vector3 center_point = xyz_from_grid(transform, diamond.id(), minimum_height);
  const vector3 p0 = xyz_from_grid(transform, diamond.corner(0U));
  const vector3 p1 = xyz_from_grid(
      transform, valid_fragment(diamond, 0U) ? diamond.corner(1U)
                                             : diamond.corner(3U));

  const vector3 direction = normalized(subtract(p1, p0));
  const vector3 x = normalized(subtract(direction, scale(normal, dot(normal, direction))));
  const vector3 z = normal;
  const vector3 y = scale(cross(x, z), -1.0);
  const std::array<vector3, 3> axes{{x, y, z}};
  const core::grid_point grid_points[] = {diamond.id(), diamond.corner(0U),
      valid_fragment(diamond, 0U) ? diamond.corner(1U) : diamond.corner(3U), diamond.corner(2U),
      valid_fragment(diamond, 1U) ? diamond.corner(3U) : diamond.corner(1U)};
  vector3 minimum{{dot(center_point, axes[0]), dot(center_point, axes[1]), dot(center_point, axes[2])}};
  vector3 maximum = minimum;
  for (const auto& grid_point : grid_points) {
    for (const double height : {minimum_height, maximum_height}) {
      const auto point = xyz_from_grid(transform, grid_point, height);
      for (std::size_t axis = 0U; axis < 3U; ++axis) {
        const double local = dot(point, axes[axis]);
        minimum[axis] = std::min(minimum[axis], local);
        maximum[axis] = std::max(maximum[axis], local);
      }
    }
  }

  oriented_box result;
  result.axes = axes;
  vector3 local_center{{0.0, 0.0, 0.0}};
  for (std::size_t axis = 0U; axis < 3U; ++axis) {
    result.half_side[axis] = 0.5 * (maximum[axis] - minimum[axis]);
    local_center[axis] = 0.5 * (maximum[axis] + minimum[axis]);
    result.center = add(result.center,
                        scale(result.axes[axis], local_center[axis]));
  }
  return result;
}

bool is_visible(const oriented_box& box,
                const std::array<plane4d, 6>& planes) {
  for (const plane4d& plane : planes) {
    const vector3 normal{{plane[0], plane[1], plane[2]}};
    double far_distance = dot(normal, box.center) + plane[3];
    for (std::size_t axis = 0U; axis < 3U; ++axis) {
      far_distance += std::fabs(dot(normal, box.axes[axis])) *
                      box.half_side[axis];
    }
    if (far_distance <= 0.0) {
      return false;
    }
  }
  return true;
}

double distance_to(const oriented_box& box, const vector3& point) {
  const vector3 relative = subtract(point, box.center);
  double squared_distance = 0.0;
  for (std::size_t axis = 0U; axis < 3U; ++axis) {
    const double local = dot(relative, box.axes[axis]);
    if (local < -box.half_side[axis]) {
      const double delta = local + box.half_side[axis];
      squared_distance += delta * delta;
    } else if (local > box.half_side[axis]) {
      const double delta = local - box.half_side[axis];
      squared_distance += delta * delta;
    }
  }
  return std::sqrt(squared_distance);
}

double projected_area(const oriented_box& box, const vector3& direction) {
  double area = 0.0;
  for (std::size_t axis = 0U; axis < 3U; ++axis) {
    const std::size_t side0 = (axis + 1U) % 3U;
    const std::size_t side1 = (axis + 2U) % 3U;
    const double side_area = 4.0 * box.half_side[side0] * box.half_side[side1];
    area += std::fabs(dot(direction, box.axes[axis])) * side_area;
  }
  return area;
}

struct node {
  core::grid_diamond diamond;
  bool leaf = true;
  bool blocked = false;
  std::array<bool, 2> has_fragment{{false, false}};
  std::array<oriented_box, 2> bounds;
  std::array<double, 2> fragment_minimum{{0.0, 0.0}};
  std::array<double, 2> fragment_maximum{{0.0, 0.0}};
  // 0..7 are certified shared UV patterns; 8 is an independent allocation.
  std::array<std::uint8_t, 2> texture_patterns{{8U, 8U}};
  std::uint8_t accounted_fragment_mask = 0U;
  std::uint8_t accounted_ring_fragment_mask = 0U;
  std::size_t active_leaf_slot = std::numeric_limits<std::size_t>::max();
  std::size_t active_parent_slot = std::numeric_limits<std::size_t>::max();
  bool accounted_split = false;
  bool base_ring_suppressed = false;
};

void refresh_bounds(node& value, const core::coordinate_transform& transform) {
  for (std::size_t f = 0U; f < 2U; ++f) {
    if (f && value.fragment_minimum[0] == value.fragment_minimum[1] && value.fragment_maximum[0] == value.fragment_maximum[1])
      value.bounds[1] = value.bounds[0];
    else value.bounds[f] = make_box(value.diamond, transform, value.fragment_minimum[f], value.fragment_maximum[f]);
  }
}

using level_map = std::map<core::grid_point, node, morton_less>;

struct mesh_cut_cost {
  std::size_t fragments = 0U;
  std::array<std::size_t, 9> coordinates{{}};

  void add(std::uint8_t pattern) { ++fragments; ++coordinates[pattern]; }
  void remove(std::uint8_t pattern) { --fragments; --coordinates[pattern]; }
  std::size_t bytes(std::uint32_t dimension) const {
    std::size_t unique_coordinates = coordinates[8U];
    for (std::size_t i = 0U; i < 8U; ++i) unique_coordinates += coordinates[i] ? 1U : 0U;
    const std::size_t vertices = (std::size_t(dimension) + 1U) * (dimension + 2U) / 2U;
    return vertices * sizeof(float) * (3U * fragments + 2U * unique_coordinates);
  }
};

struct node_dem_state {
  std::uint32_t data_level = 0U;
  bool terminal = false;
};

vector3 compute_ground_target(const camera_snapshot& camera, double radius) {
  if (camera.distance > 0.0) {
    const vector3 target = inverse_rigid_transform_point(
        camera.view, vector3{{0.0, 0.0, -camera.distance}});
    if (std::isfinite(target[0]) && std::isfinite(target[1]) &&
        std::isfinite(target[2]) && length(target) > 0.5 * radius) {
      return target;
    }
  }
  const double pos_len = length(camera.position);
  return pos_len > 0.0 ? scale(camera.position, radius / pos_len)
                       : vector3{{0.0, 0.0, 0.0}};
}

double compute_ring_range(const camera_snapshot& camera, double radius) {
  if (camera.distance > 0.0) return std::max(1.0, camera.distance);
  return std::max(1.0, length(camera.position) - radius);
}

struct selection_context {
  core::coordinate_transform transform;
  double radius = 0.0;
  std::uint32_t patch_dimension;
  const camera_snapshot& camera;
  std::size_t maximum_level;
  std::size_t maximum_node_count;
  std::size_t node_count;
  std::vector<level_map> levels;
  const std::vector<lod_detail_key>& unavailable_details;
  double imagery_span = 0.0;
  float terrain_threshold = 0.0F;
  std::size_t maximum_imagery_anchor_depth = 0U;
  std::size_t effective_maximum_data_level = 40U;
  bool terminal_curvature_only = false;
  double base_ring_radius_metres = 0.0;
  float base_ring_threshold = 0.0F;
  std::size_t horizon_max_level = 18U;
  double ring_range = 1.0;
  vector3 ground_target{{0.0, 0.0, 0.0}};
  const std::map<std::pair<std::size_t, core::grid_point>, node_dem_state>* node_dem_states = nullptr;

  selection_context(double radius_value, std::uint32_t patch_dimension_value,
                    const camera_snapshot& camera_value,
                    std::size_t maximum_level_value,
                    std::size_t maximum_node_count_value,
                    const std::vector<lod_detail_key>& unavailable)
      : transform(core::coordinate_transform::cylindrical(radius_value)),
        radius(radius_value),
        patch_dimension(patch_dimension_value),
        camera(camera_value),
        maximum_level(maximum_level_value),
        maximum_node_count(maximum_node_count_value),
        node_count(0U),
        unavailable_details(unavailable),
        ring_range(compute_ring_range(camera_value, radius_value)),
        ground_target(compute_ground_target(camera_value, radius_value)) {}
};

lod_patch priority(std::size_t level, const node& value,
                   const selection_context& context) {
  lod_patch result;
  result.level = level;
  result.id = value.diamond.id();
  for (std::size_t corner = 0U; corner < result.corners.size(); ++corner) {
    result.corners[corner] = value.diamond.corner(corner);
  }
  for (std::size_t fragment = 0U; fragment < value.has_fragment.size();
       ++fragment) {
    if (value.has_fragment[fragment]) {
      result.fragment_mask |= std::uint8_t(1U) << fragment;
    }
  }
  bool has_node_dem = false;
  std::size_t node_data_level = level;
  bool node_terminal = false;
  if (context.node_dem_states) {
    const auto found = context.node_dem_states->find({level, value.diamond.id()});
    if (found != context.node_dem_states->end()) {
      has_node_dem = true;
      node_data_level = found->second.data_level;
      node_terminal = found->second.terminal;
    }
  }
  const bool post_dem = (has_node_dem && level > node_data_level) ||
                        (context.effective_maximum_data_level < 40U &&
                         level >= context.effective_maximum_data_level + 1U);
  result.terminal_no_data = node_terminal || post_dem;
  double imagery_span_scale = 0.0;
  if (context.imagery_span > 0.0) {
    if ((level & 1U) != 0U) {
      if (level / 2U < context.maximum_imagery_anchor_depth) imagery_span_scale = 1.0;
    } else if (!post_dem && !context.terminal_curvature_only) {
      if (level / 2U < context.maximum_imagery_anchor_depth) imagery_span_scale = 1.0;
    } else if (level / 2U + 6U <= context.maximum_imagery_anchor_depth) {
      // Shallow even leaves (e.g. L <= 18 on Tianditu maxDepth=15) split only
      // when dyadic subtiles cannot meet target error; keep L <= 16 at 4x span
      // (k <= 3) so grazing horizon quadrants stay within tile budget, L=18 at
      // 32x span (k <= 6), and L >= 20 never splits for imagery.
      imagery_span_scale = level <= 16U ? 4.0 : 32.0;
    }
  }
  const bool allow_imagery_split = imagery_span_scale > 0.0;
  const bool ring_enabled = context.base_ring_radius_metres > 0.0 &&
                            context.base_ring_threshold > 0.0F;
  const std::size_t ring_max_level = std::min(
      context.maximum_level,
      std::min(context.horizon_max_level, context.effective_maximum_data_level));
  float ring_priority = 0.0F;
  bool in_ring = false;
  for (std::size_t f = 0U; f < 2U; ++f) {
    if (f && value.has_fragment[0] && value.fragment_minimum[0] == value.fragment_minimum[1] &&
        value.fragment_maximum[0] == value.fragment_maximum[1]) continue;
    if (!value.has_fragment[f]) continue;
    const auto& bounds = value.bounds[f];
    if (is_visible(bounds, context.camera.clip_planes)) {
      result.visible = true;
      if (level >= context.maximum_level) continue;
      const double distance = distance_to(bounds, context.camera.position);
      if (distance == 0.0) {
        if (!(post_dem && context.terminal_curvature_only && !allow_imagery_split)) {
          result.priority = std::max(result.priority, static_cast<float>(std::uint32_t(1) << 30U));
        }
        continue;
      }
      const vector3 direction = normalized(subtract(bounds.center, context.camera.position));
      if (allow_imagery_split) {
        double extent = 0.0;
        for (std::size_t axis = 0U; axis < 3U; ++axis) {
          const double alignment = dot(direction, bounds.axes[axis]);
          extent += 2.0 * bounds.half_side[axis] * std::sqrt(std::max(0.0, 1.0 - alignment * alignment));
        }
        // Only visible, spatially oversized fragments compete for a split.
        // The ordinary dependency and complete-cut budgets still admit it.
        result.priority = std::max(result.priority, static_cast<float>(
            context.terrain_threshold * extent / (distance * imagery_span_scale * context.imagery_span)));
      }
      if (post_dem && context.terminal_curvature_only) {
        // Spherical chord sagitta error for zero-residual patches past DEM + 1:
        // e_curve = (edge / N)^2 / (8 * R), projected by 1 / distance.
        const double edge = std::max(2.0 * bounds.half_side[0U], 2.0 * bounds.half_side[1U]);
        const double step = edge / static_cast<double>(context.patch_dimension);
        const double sagitta = (step * step) / (8.0 * context.radius);
        result.priority = std::max(result.priority, static_cast<float>(sagitta / distance));
      } else {
        result.priority = std::max(result.priority, static_cast<float>(
            std::sqrt(projected_area(bounds, direction)) /
            (static_cast<double>(context.patch_dimension) * distance)));
      }
    } else if (ring_enabled && !result.visible) {
      if (dot(bounds.center, context.camera.position) <= 0.0) continue;
      const double d_target = distance_to(bounds, context.ground_target);
      if (d_target > context.base_ring_radius_metres) continue;
      in_ring = true;
      if (level < ring_max_level && !result.terminal_no_data) {
        const double ring_area = 4.0 * bounds.half_side[0U] * bounds.half_side[1U];
        const double denom = static_cast<double>(context.patch_dimension) *
                             std::max(d_target, context.ring_range);
        if (denom > 0.0 && ring_area > 0.0) {
          const double raw = std::sqrt(ring_area) / denom;
          const double scaled = raw * (static_cast<double>(context.terrain_threshold) /
                                       static_cast<double>(context.base_ring_threshold));
          ring_priority = std::max(ring_priority, static_cast<float>(scaled));
        }
      }
    }
  }
  if (!result.visible && in_ring) {
    result.base_ring = true;
    result.priority = ring_priority;
  }
  return result;
}

bool detail_is_unavailable(const selection_context& context,
                           std::size_t level,
                           const core::grid_point& id) {
  return std::any_of(
      context.unavailable_details.begin(),
      context.unavailable_details.end(),
      [level, &id](const lod_detail_key& key) {
        return key.level == level && key.id == id;
      });
}

bool refine(selection_context& context, std::size_t level,
            const core::grid_point& id,
            std::vector<std::pair<std::size_t, core::grid_point>>* affected = nullptr) {
  if (level >= context.maximum_level || level >= context.levels.size() ||
      context.node_count + 4U > context.maximum_node_count) {
    return false;
  }
  level_map::iterator current = context.levels[level].find(id);
  if (current == context.levels[level].end() || !current->second.leaf) {
    return false;
  }

  if (detail_is_unavailable(context, level, id)) {
    return false;
  }

  if (level > 0U) {
    for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
      current = context.levels[level].find(id);
      if (!current->second.has_fragment[fragment] &&
          valid_fragment(current->second.diamond, fragment)) {
        const core::grid_point parent =
            current->second.diamond.parent_id(fragment);
        refine(context, level - 1U, parent, affected);
      }
    }
  }

  current = context.levels[level].find(id);
  for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
    if (!current->second.has_fragment[fragment] &&
        valid_fragment(current->second.diamond, fragment)) {
      return false;
    }
  }
  if (context.node_count + 4U > context.maximum_node_count) {
    return false;
  }
  const core::grid_diamond parent_diamond = current->second.diamond;
  const std::array<bool, 2> parent_fragments = current->second.has_fragment;
  current->second.leaf = false;
  if (affected) affected->emplace_back(level, id);
  if (context.levels.size() == level + 1U) {
    context.levels.push_back(level_map());
  }

  for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
    if (!parent_fragments[fragment]) {
      continue;
    }
    for (std::size_t child_index = 0U; child_index < 2U; ++child_index) {
      const core::grid_diamond child =
          parent_diamond.cylindrical_child_diamond(fragment, child_index);
      const core::grid_point child_id = child.id();
      const std::size_t child_fragment =
          fragment_from_parent(child, parent_diamond.id());
      std::pair<level_map::iterator, bool> inserted =
          context.levels[level + 1U].emplace(child_id, node());
      if (inserted.second) {
        ++context.node_count;
        inserted.first->second.diamond = child;
      }
      inserted.first->second.has_fragment[child_fragment] = true;
      inserted.first->second.fragment_minimum[child_fragment] = current->second.fragment_minimum[fragment];
      inserted.first->second.fragment_maximum[child_fragment] = current->second.fragment_maximum[fragment];
      refresh_bounds(inserted.first->second, context.transform);
      if (affected) affected->emplace_back(level + 1U, child_id);
    }
  }
  return true;
}

lod_patch fixed_patch(std::size_t level, const node& value) {
  lod_patch result;
  result.level = level;
  result.id = value.diamond.id();
  result.visible = true;
  for (std::size_t corner = 0U; corner < result.corners.size(); ++corner) {
    result.corners[corner] = value.diamond.corner(corner);
  }
  for (std::size_t fragment = 0U; fragment < value.has_fragment.size();
       ++fragment) {
    if (value.has_fragment[fragment]) {
      result.fragment_mask |= std::uint8_t(1U) << fragment;
    }
  }
  return result;
}

bool refine_planar(std::vector<level_map>& levels, std::size_t& node_count,
                   std::size_t maximum_node_count, std::size_t level,
                   const core::grid_point& id) {
  if (level >= levels.size() || node_count + 4U > maximum_node_count) {
    return false;
  }
  level_map::iterator current = levels[level].find(id);
  if (current == levels[level].end() || !current->second.leaf) {
    return false;
  }
  if (level > 0U) {
    for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
      current = levels[level].find(id);
      if (!current->second.has_fragment[fragment] &&
          valid_fragment(current->second.diamond, fragment)) {
        const core::grid_point parent =
            current->second.diamond.parent_id(fragment);
        static_cast<void>(refine_planar(
            levels, node_count, maximum_node_count, level - 1U, parent));
      }
    }
  }
  current = levels[level].find(id);
  for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
    if (!current->second.has_fragment[fragment] &&
        valid_fragment(current->second.diamond, fragment)) {
      return false;
    }
  }
  if (node_count + 4U > maximum_node_count) {
    return false;
  }
  const core::grid_diamond parent_diamond = current->second.diamond;
  const std::array<bool, 2> parent_fragments = current->second.has_fragment;
  current->second.leaf = false;
  if (levels.size() == level + 1U) {
    levels.push_back(level_map());
  }
  for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
    if (!parent_fragments[fragment]) {
      continue;
    }
    for (std::size_t child_index = 0U; child_index < 2U; ++child_index) {
      const core::grid_diamond child =
          parent_diamond.planar_child_diamond(fragment, child_index);
      const core::grid_point child_id = child.id();
      const std::size_t child_fragment =
          fragment_from_parent(child, parent_diamond.id());
      std::pair<level_map::iterator, bool> inserted =
          levels[level + 1U].emplace(child_id, node());
      if (inserted.second) {
        ++node_count;
        inserted.first->second.diamond = child;
      }
      inserted.first->second.has_fragment[child_fragment] = true;
    }
  }
  return true;
}

}  // namespace

struct cylindrical_lod_controller::implementation {
  enum class refinement_readiness {
    ready,
    waiting,
    unavailable,
    inconsistent
  };

  using record_request_key =
      std::pair<lod_record_kind,
                std::pair<std::size_t, core::grid_point>>;
  using record_request_index = std::map<record_request_key, std::size_t>;
  using resource_key = std::pair<std::size_t, core::grid_point>;

  struct candidate {
    std::size_t level = 0U;
    core::grid_point id{{0, 0, 0}};
    std::uint64_t error_order = 0U;
    bool visible = true;
  };

  struct refine_less {
    bool operator()(const candidate& left, const candidate& right) const {
      if (left.visible != right.visible) {
        return left.visible;
      }
      if (left.error_order != right.error_order) {
        return left.error_order > right.error_order;
      }
      if (left.level != right.level) {
        return left.level < right.level;
      }
      return morton_less()(left.id, right.id);
    }
  };

  struct coarsen_less {
    bool operator()(const candidate& left, const candidate& right) const {
      if (left.level != right.level) {
        return left.level > right.level;
      }
      if (left.error_order != right.error_order) {
        return left.error_order < right.error_order;
      }
      return morton_less()(left.id, right.id);
    }
  };

  struct resource_index {
    std::set<resource_key> available_roots;
    std::set<resource_key> available_details;
    std::set<resource_key> unavailable_details;
    using height_key = std::pair<resource_key, std::uint32_t>;
    std::map<height_key, lod_height_range> height_ranges;
    bool identity_valid = true, identity_ready = false;
    lod_input_receipt identity;

    resource_index() = default;

    explicit resource_index(const lod_resource_state& resources) {
      for (const lod_detail_key& key : resources.available_roots) {
        available_roots.emplace(key.level, key.id);
      }
      for (const lod_detail_key& key : resources.available_details) {
        available_details.emplace(key.level, key.id);
      }
      for (const lod_detail_key& key : resources.unavailable_details) {
        unavailable_details.emplace(key.level, key.id);
      }
      for (const auto& range : resources.height_ranges) {
        if (range.fragment <= 1U && std::isfinite(range.minimum) && std::isfinite(range.maximum) && range.minimum <= range.maximum) {
          const auto inserted = height_ranges.emplace(height_key({range.key.level, range.key.id}, range.fragment), range);
          if (!inserted.second && (inserted.first->second.minimum != range.minimum ||
                                  inserted.first->second.maximum != range.maximum)) identity_valid = false;
        } else identity_valid = false;
      }
    }

    const lod_input_receipt& receipt() {
      if (identity_ready) return identity;
      identity_ready = true;
      const auto limit = std::numeric_limits<std::uint32_t>::max();
      if (available_roots.size() > limit || available_details.size() > limit ||
          unavailable_details.size() > limit || height_ranges.size() > limit) return identity;
      identity.roots = static_cast<std::uint32_t>(available_roots.size());
      identity.details = static_cast<std::uint32_t>(available_details.size());
      identity.unavailable = static_cast<std::uint32_t>(unavailable_details.size());
      identity.height_ranges = static_cast<std::uint32_t>(height_ranges.size());
      if (!identity_valid) return identity;
      core::sha256 digest;
      const char domain[] = "terra.lod-input.v2";
      digest.append(domain, sizeof(domain));
      const auto key = [&](std::size_t level, const core::grid_point& id) {
        if (level > limit) identity_valid = false;
        digest.uint32_le(static_cast<std::uint32_t>(level));
        for (auto value : id) digest.uint32_le(static_cast<std::uint32_t>(value));
      };
      const auto section = [&](std::uint32_t tag, const std::set<resource_key>& values) {
        digest.uint32_le(tag); digest.uint32_le(static_cast<std::uint32_t>(values.size()));
        for (const auto& value : values) key(value.first, value.second);
      };
      section(1U, available_roots); section(2U, available_details); section(3U, unavailable_details);
      digest.uint32_le(4U); digest.uint32_le(identity.height_ranges);
      for (const auto& entry : height_ranges) {
        const auto& range = entry.second;
        key(range.key.level, range.key.id);
        digest.uint32_le(range.fragment);
        digest.float64_le(range.minimum); digest.float64_le(range.maximum);
      }
      if (identity_valid) { identity.valid = true; identity.digest = digest.finish(); }
      return identity;
    }

    bool same_unavailable(const std::vector<lod_detail_key>& values) const {
      if (values.empty()) return unavailable_details.empty();
      if (values.size() < unavailable_details.size()) return false;
      const auto equal = [](const lod_detail_key& a, const resource_key& b) {
        return a.level == b.first && a.id == b.second;
      };
      // The C API publishes an ordered, unique vector. That common case needs
      // no allocation. Other native callers may reorder or duplicate keys.
      if (values.size() == unavailable_details.size() &&
          std::equal(values.begin(), values.end(), unavailable_details.begin(), equal)) return true;
      for (const auto& value : values) {
        if (!unavailable_details.count(resource_key(value.level, value.id))) return false;
      }
#if !defined(TERRA_SDK_NO_EXCEPTIONS)
      try {
#endif
        std::vector<resource_key> keys;
        keys.reserve(values.size());
        for (const auto& value : values) keys.emplace_back(value.level, value.id);
        std::sort(keys.begin(), keys.end());
        keys.erase(std::unique(keys.begin(), keys.end()), keys.end());
        return keys.size() == unavailable_details.size() &&
            std::equal(keys.begin(), keys.end(), unavailable_details.begin());
#if !defined(TERRA_SDK_NO_EXCEPTIONS)
      } catch (const std::bad_alloc&) { return false; }
#endif
    }

    const lod_height_range* height_range(const resource_key& key, std::uint32_t fragment) const {
      const auto found = height_ranges.find({key, fragment});
      return found == height_ranges.end() ? nullptr : &found->second;
    }

    bool detail_available(std::size_t level,
                          const core::grid_point& id) const {
      return available_details.count(resource_key(level, id)) != 0U;
    }

    bool detail_unavailable(std::size_t level,
                            const core::grid_point& id) const {
      return unavailable_details.count(resource_key(level, id)) != 0U;
    }

    bool root_available(const core::grid_point& id) const {
      return available_roots.count(resource_key(0U, id)) != 0U;
    }
  };

  double radius = 0.0;
  std::uint32_t patch_dimension = 0U;
  std::size_t maximum_level = 0U;
  std::size_t maximum_node_count = 0U;
  std::size_t admission_node_count = 0U;
  std::size_t visible_mesh_capacity = 0U;
  std::size_t split_capacity = 0U;
  mesh_cut_cost visible_mesh_cost;
  std::size_t horizon_ring_fragments = 0U;
  bool any_ring_suppressed = false;
  std::size_t admitted_splits = 0U;
  bool admission_limited = false;
  bool coarsening_only = false;
  std::size_t node_count = 0U;
  std::vector<level_map> levels;
  std::map<resource_key, lod_patch> evaluated_patches;
  struct active_node {
    std::size_t level;
    node* state;
  };
  // Dense membership changes with each atomic topology mutation. Map nodes
  // keep stable addresses while level maps move in the outer vector.
  std::vector<active_node> active_leaves, active_parents;
  struct ring_candidate {
    active_node leaf;
    double distance;
  };
  std::vector<ring_candidate> ring_order;
  std::set<candidate, refine_less> desired_refinements;
  std::set<candidate, refine_less> ready_refinements;
  std::set<candidate, coarsen_less> ready_coarsenings;
  // Capacity reclamation orders complete sibling closures by error rather
  // than the level-first order used by normal threshold coarsening.
  std::set<candidate, refine_less> reclaimable_coarsenings;
  std::set<candidate, refine_less> reclaimable_ring_coarsenings;
  std::set<resource_key> dirty_nodes;
  std::set<resource_key> ring_cap_blocked;
  // A split is protected on behalf of an unfinished requesting diamond, not
  // forever for this camera. Completed requests release their dependency pins.
  std::map<resource_key, resource_key> refinement_protected;
  // Coarsening is one side of a capacity exchange. Do not immediately refine
  // its victims again before the requesting split has consumed the freed room.
  std::map<resource_key, resource_key> coarsening_requests;
  bool reclaim_cursor_valid = false;
  resource_key reclaim_goal;
  candidate reclaim_after;
  resource_index indexed_resources;
  enum class resource_mode { unselected, vectors, incremental };
  resource_mode input_mode = resource_mode::unselected;
  std::set<resource_key> pending_height_changes;
  bool incremental_resources_changed = false;
  bool resources_initialized = false;
  std::uint64_t resource_revision = 0U;
  std::uint64_t height_revision = 0U;
  camera_snapshot evaluated_camera;
  float evaluated_threshold = 0.0F;
  double evaluated_imagery_span = 0.0;
  std::size_t evaluated_imagery_depth = 0U;
  std::size_t data_level_count = 0U;
  std::size_t evaluated_maximum_data_level = 40U;
  bool evaluated_terminal_curvature_only = false;
  bool evaluated_allow_speculative = false;
  bool evaluated_has_data_cap = false;
  double evaluated_base_ring_radius_metres = 0.0;
  float evaluated_base_ring_threshold = 0.0F;
  std::size_t evaluated_max_horizon_fragments = 150U;
  std::size_t evaluated_horizon_max_level = 18U;
  std::map<resource_key, node_dem_state> node_dem_states;
  bool view_initialized = false;
  bool scanning_priorities = false;
  std::size_t scan_level = 0U;
  std::size_t scan_remaining = 0U;
  level_map::const_iterator scan_position;
  lod_cut published_cut;
  std::size_t published_request_frontier_count = 0U;
  bool unpublished_topology = false;
  lod_progress progress;
  std::uint64_t snapshot_revision = 0U;
  bool publication_dirty = true;
  struct dependency_frame {
    resource_key key;
    // 0: enter; 1/2: visit a missing side; 3: visit the local detail.
    std::uint8_t stage = 0U;
    refinement_readiness readiness = refinement_readiness::ready;
  };
  struct request_cursor {
    std::uint64_t revision = 0U;
    level_map::const_iterator root;
    std::size_t parent = 0U;
    std::set<candidate, refine_less>::const_iterator frontier;
    std::size_t frontier_count = 0U;
    float inherited_priority = 0.0F;
    bool inherited_visible = false;
    bool visible_demand_pending = false;
    std::array<dependency_frame, 41U> path;
    std::size_t depth = 0U;
    std::array<lod_record_request, 16U> speculative;
    std::size_t speculative_total = 0U;
    std::size_t speculative_emitted = 0U;
    bool consistent = true, converged = true, finished = false;
  } requests;

  void invalidate_snapshot() {
    // Zero is reserved for an invalid token. Keep the generation across clear
    // and configure so a new model cannot validate an old model's cursor.
    if (++snapshot_revision == 0U) ++snapshot_revision;
    progress = lod_progress();
    requests.revision = 0U;
  }

  bool configured() const {
    return std::isfinite(radius) && radius > 0.0 &&
           patch_dimension > 0U && maximum_level > 0U &&
           maximum_node_count >= 8U && !levels.empty();
  }

  void reset() {
    invalidate_snapshot();
    publication_dirty = true;
    coarsening_only = false;
    radius = 0.0;
    patch_dimension = 0U;
    maximum_level = 0U;
    maximum_node_count = 0U;
    node_count = 0U;
    levels.clear();
    evaluated_patches.clear();
    active_leaves.clear();
    active_parents.clear();
    desired_refinements.clear();
    ready_refinements.clear();
    ready_coarsenings.clear();
    reclaimable_coarsenings.clear();
    reclaimable_ring_coarsenings.clear();
    visible_mesh_cost = mesh_cut_cost();
    horizon_ring_fragments = 0U;
    any_ring_suppressed = false;
    admitted_splits = 0U;
    dirty_nodes.clear();
    ring_cap_blocked.clear();
    refinement_protected.clear();
    coarsening_requests.clear();
    reclaim_cursor_valid = false;
    indexed_resources = resource_index();
    input_mode = resource_mode::unselected;
    pending_height_changes.clear();
    incremental_resources_changed = false;
    resources_initialized = false;
    resource_revision = 0U;
    height_revision = 0U;
    view_initialized = false;
    data_level_count = 0U;
    evaluated_maximum_data_level = 40U;
    evaluated_terminal_curvature_only = false;
    evaluated_allow_speculative = false;
    evaluated_has_data_cap = false;
    evaluated_base_ring_radius_metres = 0.0;
    evaluated_base_ring_threshold = 0.0F;
    evaluated_max_horizon_fragments = 150U;
    evaluated_horizon_max_level = 18U;
    node_dem_states.clear();
    scanning_priorities = false;
    scan_level = 0U;
    scan_remaining = 0U;
    published_cut = lod_cut();
    published_request_frontier_count = 0U;
    unpublished_topology = false;
  }

  void initialize(double radius_value,
                  std::uint32_t patch_dimension_value,
                  std::size_t maximum_level_value,
                  std::size_t maximum_node_count_value) {
    reset();
    if (!std::isfinite(radius_value) || radius_value <= 0.0 ||
        patch_dimension_value == 0U || maximum_level_value == 0U ||
        maximum_node_count_value < 8U) {
      return;
    }
    radius = radius_value;
    patch_dimension = patch_dimension_value;
    maximum_level = std::min<std::size_t>(maximum_level_value, 40U);
    maximum_node_count = maximum_node_count_value;
    active_leaves.reserve(maximum_node_count);
    active_parents.reserve(maximum_node_count);
    levels.push_back(level_map());
    const core::coordinate_transform transform =
        core::coordinate_transform::cylindrical(radius);
    const std::array<core::grid_diamond, 8> roots =
        core::cylindrical_roots();
    for (const core::grid_diamond& root : roots) {
      node root_node;
      root_node.diamond = root;
      root_node.has_fragment = {{true, true}};
      describe_texture_patterns(0U, root_node);
      // Root coverage survives every cut, including when its normal draw is
      // invisible or refined. A visible root aliases that same physical mesh.
      for (const auto pattern : root_node.texture_patterns) visible_mesh_cost.add(pattern);
      refresh_bounds(root_node, transform);
      levels[0U].emplace(root.id(), root_node);
      account_node(0U, levels[0U].at(root.id()), true);
      ++node_count;
      const lod_patch patch = fixed_patch(0U, root_node);
      published_cut.patches.push_back(patch);
      lod_record_request request;
      request.kind = lod_record_kind::root;
      request.patch = patch;
      published_cut.record_requests.push_back(request);
    }
    published_cut.complete = true;
    published_cut.graph_level_count = 1U;
    published_cut.leaf_count_by_level.push_back(8U);
  }

  std::size_t current_ring_max_level() const {
    return std::min(maximum_level,
                    std::min(evaluated_horizon_max_level, evaluated_maximum_data_level));
  }

  static candidate make_candidate(const lod_patch& patch, float threshold) {
    candidate result;
    result.level = patch.level;
    result.id = patch.id;
    result.error_order = priority_order_key(patch.priority, threshold);
    result.visible = patch.visible;
    return result;
  }

  candidate make_reclaim_candidate(const lod_patch& patch) const {
    auto result = make_candidate(patch, evaluated_threshold);
    result.error_order = ~result.error_order;
    result.visible = true;
    return result;
  }

  void erase_candidates(const lod_patch& patch) {
    const candidate refine_key = make_candidate(patch, evaluated_threshold);
    desired_refinements.erase(refine_key);
    ready_refinements.erase(refine_key);
    ready_coarsenings.erase(make_candidate(patch, evaluated_threshold));
    const candidate reclaim_key = make_reclaim_candidate(patch);
    reclaimable_coarsenings.erase(reclaim_key);
    reclaimable_ring_coarsenings.erase(reclaim_key);
  }

  void classify(const lod_patch& patch, const node& state) {
    if (state.leaf && (patch.visible || patch.base_ring) &&
        patch.priority > evaluated_threshold && patch.level < maximum_level) {
      const candidate key = make_candidate(patch, evaluated_threshold);
      desired_refinements.insert(key);
      if (!refinement_deferred({patch.level, patch.id}, {patch.level, patch.id}) &&
          !indexed_resources.detail_unavailable(patch.level, patch.id) &&
          (indexed_resources.detail_available(patch.level, patch.id) ||
           (patch.level > 0U && ((!state.has_fragment[0U] && valid_fragment(state.diamond, 0U)) ||
                               (!state.has_fragment[1U] && valid_fragment(state.diamond, 1U))))) &&
          (patch.level != 0U || indexed_resources.root_available(patch.id))) {
        ready_refinements.insert(key);
      }
    }
    if (!state.leaf && can_coarsen(patch.level, state)) {
      const candidate reclaim_key = make_reclaim_candidate(patch);
      reclaimable_coarsenings.insert(reclaim_key);
      if (!patch.visible && patch.base_ring && patch.level < current_ring_max_level()) {
        reclaimable_ring_coarsenings.insert(reclaim_key);
      }
      // Selection has one requested error, like the desktop CBDAM cut. A
      // parent already meeting it must not retain optional finer children
      // forever after zooming out. Persistent queues, dependency protection
      // and bounded publication remain responsible for incremental updates;
      // the renderer owns the old surface until replacement is presented.
      if (patch.priority < evaluated_threshold &&
          protected_priority({patch.level, patch.id}) == 0.0F) {
        ready_coarsenings.insert(make_candidate(patch, evaluated_threshold));
      }
    }
  }

  void describe_texture_patterns(std::size_t level, node& state) const {
    auto patch = fixed_patch(level, state);
    patch.fragment_mask = 3U;
    for (std::uint8_t fragment = 0U; fragment < 2U; ++fragment) {
      texture_grid_pattern pattern;
      state.texture_patterns[fragment] = describe_cylindrical_texture_pattern(
          patch, fragment, patch_dimension, pattern) ? static_cast<std::uint8_t>(pattern.orientation) : 8U;
    }
  }

  static void track_membership(std::vector<active_node>& members,
                               std::size_t node::* member_slot,
                               std::size_t level, node& state, bool active) {
    auto& slot = state.*member_slot;
    const auto absent = std::numeric_limits<std::size_t>::max();
    if (active && slot == absent) {
      slot = members.size();
      members.push_back({level, &state});
    } else if (!active && slot != absent) {
      members[slot] = members.back();
      members[slot].state->*member_slot = slot;
      members.pop_back();
      slot = absent;
    }
  }

  void account_node(std::size_t level, node& state, bool visible, bool base_ring = false) {
    const bool present = state.has_fragment[0U] || state.has_fragment[1U];
    track_membership(active_leaves, &node::active_leaf_slot, level, state, present && state.leaf);
    track_membership(active_parents, &node::active_parent_slot, level, state, present && !state.leaf);
    admitted_splits -= state.accounted_split ? 1U : 0U;
    const bool active_visible = visible || base_ring;
    const bool ring_eligible = state.leaf && base_ring && !visible &&
        level <= current_ring_max_level();
    for (std::uint8_t fragment = 0U; fragment < 2U; ++fragment) {
      const auto bit = std::uint8_t(1U << fragment);
      if (state.accounted_fragment_mask & bit) visible_mesh_cost.remove(state.texture_patterns[fragment]);
      const bool charged = level > 0U && state.leaf && active_visible && state.has_fragment[fragment];
      if (charged) visible_mesh_cost.add(state.texture_patterns[fragment]);
      state.accounted_fragment_mask = charged ? state.accounted_fragment_mask | bit
          : state.accounted_fragment_mask & ~bit;
      if (state.accounted_ring_fragment_mask & bit) --horizon_ring_fragments;
      const bool ring_charged = ring_eligible && state.has_fragment[fragment];
      if (ring_charged) ++horizon_ring_fragments;
      state.accounted_ring_fragment_mask = ring_charged ? state.accounted_ring_fragment_mask | bit
          : state.accounted_ring_fragment_mask & ~bit;
    }
    state.accounted_split = !state.leaf;
    admitted_splits += state.accounted_split ? 1U : 0U;
  }

  void account_mutation(std::size_t level, node& state) {
    const auto patch = evaluated_patches.find({level, state.diamond.id()});
    // New children reserve visible fragments until their bounded priority
    // work proves them invisible. Existing nodes retain their evaluated view.
    account_node(level, state,
        patch == evaluated_patches.end() || patch->second.visible,
        patch != evaluated_patches.end() && patch->second.base_ring);
  }

  void refresh_node(const resource_key& key, const selection_context& view) {
    reclaim_cursor_valid = false;
    const auto previous = evaluated_patches.find(key);
    if (previous != evaluated_patches.end()) {
      erase_candidates(previous->second);
    }
    if (key.first >= levels.size()) {
      evaluated_patches.erase(key);
      return;
    }
    const auto found = levels[key.first].find(key.second);
    if (found == levels[key.first].end()) {
      evaluated_patches.erase(key);
      return;
    }
    const lod_patch patch = priority(key.first, found->second, view);
    account_node(key.first, found->second, patch.visible, patch.base_ring);
    evaluated_patches[key] = patch;
    if (request_priority(key) == 0.0F) release_refinement_request(key);
    classify(patch, found->second);
  }

  void dirty_node_and_parents(std::size_t level, const core::grid_point& id) {
    dirty_nodes.emplace(level, id);
    if (level == 0U || level >= levels.size()) {
      return;
    }
    const auto found = levels[level].find(id);
    if (found == levels[level].end()) {
      return;
    }
    for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
      if (valid_fragment(found->second.diamond, fragment)) {
        dirty_nodes.emplace(level - 1U,
                            found->second.diamond.parent_id(fragment));
      }
    }
  }

  bool same_view(float threshold, const camera_snapshot& camera) const {
    return view_initialized && threshold == evaluated_threshold &&
        camera.position == evaluated_camera.position &&
        camera.clip_planes == evaluated_camera.clip_planes &&
        (evaluated_base_ring_radius_metres == 0.0 ||
         (camera.distance == evaluated_camera.distance &&
          camera.view == evaluated_camera.view));
  }

  void start_priority_scan(float threshold, const camera_snapshot& camera) {
    evaluated_threshold = threshold;
    evaluated_camera = camera;
    view_initialized = true;
    scanning_priorities = true;
    scan_level = 0U;
    scan_remaining = node_count;
    scan_position = levels[0U].begin();
    desired_refinements.clear();
    ready_refinements.clear();
    ready_coarsenings.clear();
    reclaimable_coarsenings.clear();
    reclaimable_ring_coarsenings.clear();
    // A full scan includes any mutations left by the previous step.
    dirty_nodes.clear();
    ring_cap_blocked.clear();
    refinement_protected.clear();
    coarsening_requests.clear();
    reclaim_cursor_valid = false;
  }

  bool synchronize_height(std::size_t level, node& value) {
    const auto old_minimum = value.fragment_minimum, old_maximum = value.fragment_maximum;
    for (std::uint32_t f = 0U; f < 2U; ++f) {
      double minimum = 0.0, maximum = 0.0;
      const auto* measured = indexed_resources.height_range({level, value.diamond.id()}, f);
      if (measured) {
        minimum = measured->minimum; maximum = measured->maximum;
      } else if (level) {
        // A missing local interval inherits only its actual producing side.
        // Recompute this on removal as well; retained cache history is not an
        // extra, undisclosed input to the selector's numerical certificate.
        const auto parent = levels[level - 1U].find(value.diamond.parent_id(f));
        if (parent != levels[level - 1U].end()) {
          for (std::size_t side = 0U; side < 2U; ++side) {
            for (std::size_t child = 0U; child < 2U; ++child) {
              if (parent->second.diamond.cylindrical_child_diamond(side, child).id() == value.diamond.id()) {
                minimum = parent->second.fragment_minimum[side];
                maximum = parent->second.fragment_maximum[side];
              }
            }
          }
        }
      }
      value.fragment_minimum[f] = minimum; value.fragment_maximum[f] = maximum;
    }
    const bool changed = old_minimum != value.fragment_minimum || old_maximum != value.fragment_maximum;
    if (changed) refresh_bounds(value, core::coordinate_transform::cylindrical(radius));
    return changed;
  }

  void propagate_height(const resource_key& key, std::set<resource_key>& pending) {
    if (key.first >= levels.size()) return;
    const auto found = levels[key.first].find(key.second);
    if (found == levels[key.first].end()) return;
    node& value = found->second;
    if (!synchronize_height(key.first, value)) return;
    dirty_nodes.insert(key);
    if (value.leaf || key.first + 1U >= levels.size()) return;
    for (std::size_t f = 0U; f < 2U; ++f) {
      for (std::size_t c = 0U; c < 2U; ++c) {
        const auto child = value.diamond.cylindrical_child_diamond(f, c);
        const resource_key child_key{key.first + 1U, child.id()};
        const auto side = static_cast<std::uint32_t>(fragment_from_parent(child, value.diamond.id()));
        if (levels[key.first + 1U].count(child.id()) && !indexed_resources.height_range(child_key, side))
          pending.insert(child_key);
      }
    }
  }

  bool valid_resource_key(const lod_detail_key& key) const {
    return key.level <= maximum_level && std::all_of(key.id.begin(), key.id.end(), [](core::grid_value value) {
      return value >= core::grid_coordinate_min && value <= core::grid_coordinate_max;
    });
  }

  void changed_incremental_input() {
    invalidate_snapshot();
    input_mode = resource_mode::incremental;
    incremental_resources_changed = true;
    publication_dirty = true;
    reclaim_cursor_valid = false;
    indexed_resources.identity_ready = false;
    indexed_resources.identity = lod_input_receipt();
  }

  bool set_record_state(lod_record_kind kind, const lod_detail_key& key, lod_record_state state) {
    if (!configured() || input_mode == resource_mode::vectors || !valid_resource_key(key) ||
        (kind != lod_record_kind::root && kind != lod_record_kind::detail) ||
        (state != lod_record_state::missing && state != lod_record_state::ready && state != lod_record_state::blocked) ||
        (kind == lod_record_kind::root && (key.level != 0U || state == lod_record_state::blocked ||
                                         !levels[0U].count(key.id)))) return false;
    const resource_key index_key(key.level, key.id);
    auto& ready = kind == lod_record_kind::root ? indexed_resources.available_roots : indexed_resources.available_details;
    const bool is_ready = ready.count(index_key) != 0U;
    const bool is_blocked = kind == lod_record_kind::detail && indexed_resources.unavailable_details.count(index_key) != 0U;
    // Bound index metadata independently of encoded/decoded payload credit.
    if (state == lod_record_state::ready && !is_ready && ready.size() >= maximum_node_count) return false;
    if (state == lod_record_state::blocked && !is_blocked &&
        indexed_resources.unavailable_details.size() >= maximum_node_count) return false;
    input_mode = resource_mode::incremental;
    if (is_ready == (state == lod_record_state::ready) && is_blocked == (state == lod_record_state::blocked)) return true;
    changed_incremental_input();
    if (state == lod_record_state::ready) ready.insert(index_key); else ready.erase(index_key);
    if (kind == lod_record_kind::detail) {
      if (state == lod_record_state::blocked) indexed_resources.unavailable_details.insert(index_key);
      else indexed_resources.unavailable_details.erase(index_key);
    }
    // A camera scan subsumes this local readiness update; otherwise the same
    // bounded priority queue revisits it before any topology can mutate.
    if (key.level < levels.size() && levels[key.level].count(key.id)) dirty_nodes.insert(index_key);
    return true;
  }

  bool set_height_range(const lod_height_range& range, bool present) {
    if (!configured() || input_mode == resource_mode::vectors || !valid_resource_key(range.key) || range.fragment > 1U ||
        (present && (!std::isfinite(range.minimum) || !std::isfinite(range.maximum) || range.minimum > range.maximum))) return false;
    const resource_key key(range.key.level, range.key.id);
    const resource_index::height_key indexed(key, range.fragment);
    const auto found = indexed_resources.height_ranges.find(indexed);
    if (present && found == indexed_resources.height_ranges.end() &&
        indexed_resources.height_ranges.size() / 2U >= maximum_node_count) return false;
    input_mode = resource_mode::incremental;
    if ((!present && found == indexed_resources.height_ranges.end()) ||
        (present && found != indexed_resources.height_ranges.end() &&
         found->second.minimum == range.minimum && found->second.maximum == range.maximum)) return true;
    changed_incremental_input();
    if (present) indexed_resources.height_ranges[indexed] = range;
    else indexed_resources.height_ranges.erase(indexed);
    if (key.first < levels.size() && levels[key.first].count(key.second)) pending_height_changes.insert(key);
    return true;
  }

  void set_data_level_count(std::size_t count) {
    data_level_count = std::min<std::size_t>(count, 41U);
  }

  bool set_node_data_level(const lod_detail_key& key, std::uint32_t data_level, bool terminal, bool present) {
    if (!configured() || input_mode == resource_mode::vectors || !valid_resource_key(key) ||
        (present && data_level > maximum_level)) return false;
    const resource_key index_key(key.level, key.id);
    const auto found = node_dem_states.find(index_key);
    if (present && found == node_dem_states.end() && node_dem_states.size() >= maximum_node_count) return false;
    input_mode = resource_mode::incremental;
    if ((!present && found == node_dem_states.end()) ||
        (present && found != node_dem_states.end() &&
         found->second.data_level == data_level && found->second.terminal == terminal)) return true;
    changed_incremental_input();
    if (present) node_dem_states[index_key] = {data_level, terminal};
    else node_dem_states.erase(found);
    if (key.level < levels.size() && levels[key.level].count(key.id)) dirty_nodes.insert(index_key);
    return true;
  }

  void synchronize_resources(const lod_resource_state& resources) {
    if (resources_initialized && resources.revision != 0U &&
        resources.revision == resource_revision && resources.height_revision == height_revision) {
      return;
    }
    reclaim_cursor_valid = false;
    resource_index next(resources);
    std::set<resource_key> changed;
    const auto collect_changed = [&changed](
        const std::set<resource_key>& previous,
        const std::set<resource_key>& current) {
      std::set_symmetric_difference(previous.begin(), previous.end(),
                                    current.begin(), current.end(),
                                    std::inserter(changed, changed.end()));
    };
    collect_changed(indexed_resources.available_roots, next.available_roots);
    collect_changed(indexed_resources.available_details, next.available_details);
    collect_changed(indexed_resources.unavailable_details,
                    next.unavailable_details);
    std::set<resource_key> height_changed;
    // Both indexes are canonical: one merge detects additions, removals and
    // changes. Avoid repeating a binary search for every row at every arrival.
    const auto& before = indexed_resources.height_ranges;
    const auto& after = next.height_ranges;
    auto old_row = before.begin(), new_row = after.begin();
    while (old_row != before.end() || new_row != after.end()) {
      if (old_row == before.end() || (new_row != after.end() && new_row->first < old_row->first)) {
        height_changed.insert(new_row->first.first); ++new_row;
      } else if (new_row == after.end() || old_row->first < new_row->first) {
        height_changed.insert(old_row->first.first); ++old_row;
      } else {
        if (old_row->second.minimum != new_row->second.minimum || old_row->second.maximum != new_row->second.maximum)
          height_changed.insert(new_row->first.first);
        ++old_row; ++new_row;
      }
    }
    indexed_resources = std::move(next);
    resources_initialized = true;
    resource_revision = resources.revision;
    height_revision = resources.height_revision;
    // Numeric level order propagates changed inherited bounds to children
    // without rescanning unrelated measured nodes. Each diamond combines only
    // its active sides; an off-side cache fill cannot inflate its error.
    for (const auto& key : height_changed) propagate_height(key, height_changed);
    // Data arrival changes readiness, not projected error. Do not rescan the
    // model or invalidate mesh resources just because a record arrived.
    for (const resource_key& key : changed) {
      if (indexed_resources.detail_unavailable(key.first, key.second)) release_refinement_request(key);
      const auto cached = evaluated_patches.find(key);
      if (cached == evaluated_patches.end() || key.first >= levels.size()) {
        continue;
      }
      const auto state = levels[key.first].find(key.second);
      if (state != levels[key.first].end()) {
        erase_candidates(cached->second);
        classify(cached->second, state->second);
      }
    }
  }

  bool can_coarsen(std::size_t level, const node& parent,
                   std::size_t* ring_gain = nullptr) const {
    if (parent.leaf || level + 1U >= levels.size()) {
      return false;
    }
    const auto& children = levels[level + 1U];
    int gain = 0;
    for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
      if (!parent.has_fragment[fragment]) {
        continue;
      }
      --gain;  // Restoring this parent fragment consumes one ring slot.
      for (std::size_t child_index = 0U; child_index < 2U;
           ++child_index) {
        // Cylindrical wrapping changes the child's parent corners only.
        const auto child_id = parent.diamond.child_id(fragment, child_index);
        const auto found = children.find(child_id);
        if (found == children.end() || !found->second.leaf) {
          return false;
        }
        // Ring membership is per diamond. Only the side owned by this
        // parent disappears, even if the other side is also charged.
        if (found->second.accounted_ring_fragment_mask) ++gain;
      }
    }
    // A zero-gain merge is still valid for ordinary terrain coarsening.
    if (ring_gain) *ring_gain = static_cast<std::size_t>(std::max(0, gain));
    return true;
  }

  std::size_t ring_savings(const candidate& victim) const {
    // Look up the current masks after the priority scan. A parent can be
    // classified before its children on a camera change.
    const auto& nodes = levels[victim.level];
    const auto parent = nodes.find(victim.id);
    std::size_t gain = 0U;
    if (parent != nodes.end()) can_coarsen(victim.level, parent->second, &gain);
    return gain;
  }

  bool can_reduce_ring(const candidate& victim) const {
    return protected_priority({victim.level, victim.id}) == 0.0F && ring_savings(victim);
  }

  float request_priority(const resource_key& request) const {
    if (request.first >= levels.size()) return 0.0F;
    const auto state = levels[request.first].find(request.second);
    const auto patch = evaluated_patches.find(request);
    return state != levels[request.first].end() && state->second.leaf &&
        patch != evaluated_patches.end() && (patch->second.visible || patch->second.base_ring) &&
        patch->second.priority > evaluated_threshold &&
        !indexed_resources.detail_unavailable(request.first, request.second)
        ? patch->second.priority : 0.0F;
  }

  float protected_priority(const resource_key& key) const {
    const auto guard = refinement_protected.find(key);
    return guard == refinement_protected.end() ? 0.0F : request_priority(guard->second);
  }

  bool refinement_deferred(const resource_key& key, const resource_key& request) const {
    const auto found = coarsening_requests.find(key);
    if (found == coarsening_requests.end() || found->second == request) return false;
    const auto req_patch = evaluated_patches.find(request);
    const auto owner_patch = evaluated_patches.find(found->second);
    if (req_patch != evaluated_patches.end() && req_patch->second.visible &&
        owner_patch != evaluated_patches.end() && !owner_patch->second.visible) {
      return false;
    }
    const float owner_prio = request_priority(found->second);
    return owner_prio > 0.0F && owner_prio >= request_priority(request);
  }

  void release_refinement_request(const resource_key& request) {
    for (auto it = refinement_protected.begin(); it != refinement_protected.end();) {
      if (it->second == request) {
        dirty_nodes.insert(it->first);
        it = refinement_protected.erase(it);
      } else ++it;
    }
    for (auto it = coarsening_requests.begin(); it != coarsening_requests.end();) {
      if (it->second == request) {
        dirty_nodes.insert(it->first);
        it = coarsening_requests.erase(it);
      } else ++it;
    }
  }

  bool coarsen(std::size_t level, const core::grid_point& id, bool capacity = false) {
    if (level >= levels.size() ||
        (!capacity && protected_priority({level, id}) > 0.0F)) {
      return false;
    }
    level_map::iterator parent = levels[level].find(id);
    if (parent == levels[level].end() ||
        !can_coarsen(level, parent->second)) {
      return false;
    }
    const core::grid_diamond parent_diamond = parent->second.diamond;
    const std::array<bool, 2> parent_fragments =
        parent->second.has_fragment;
    for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
      if (!parent_fragments[fragment]) {
        continue;
      }
      for (std::size_t child_index = 0U; child_index < 2U;
           ++child_index) {
        const core::grid_diamond child =
            parent_diamond.cylindrical_child_diamond(
                fragment, child_index);
        const auto child_id = child.id();
        level_map::iterator found =
            levels[level + 1U].find(child_id);
        if (found == levels[level + 1U].end()) {
          return false;
        }
        const std::size_t child_fragment =
            fragment_from_parent(child, id);
        dirty_node_and_parents(level + 1U, child_id);
        found->second.has_fragment[child_fragment] = false;
        account_mutation(level + 1U, found->second);
        if (!found->second.has_fragment[0U] &&
            !found->second.has_fragment[1U]) {
          const resource_key child_key(level + 1U, child_id);
          const auto cached = evaluated_patches.find(child_key);
          if (cached != evaluated_patches.end()) {
            erase_candidates(cached->second);
            evaluated_patches.erase(cached);
          }
          levels[level + 1U].erase(found);
          refinement_protected.erase(child_key);
          coarsening_requests.erase(child_key);
          release_refinement_request(child_key);
          --node_count;
        }
      }
    }
    parent = levels[level].find(id);
    parent->second.leaf = true;
    unpublished_topology = true;
    refinement_protected.erase({level, id});
    ring_cap_blocked.clear();
    reclaim_cursor_valid = false;
    account_mutation(level, parent->second);
    dirty_node_and_parents(level, id);
    return true;
  }

  using refinement_path = std::array<core::grid_point, 41>;

  bool visible_mesh_over_capacity() const {
    return visible_mesh_capacity && visible_mesh_cost.bytes(patch_dimension) > visible_mesh_capacity;
  }

  mesh_cut_cost cost_after_split(std::size_t level, const node& parent) const {
    auto cost = visible_mesh_cost;
    for (std::uint8_t fragment = 0U; fragment < 2U; ++fragment) {
      if (parent.accounted_fragment_mask & (1U << fragment)) cost.remove(parent.texture_patterns[fragment]);
      if (!parent.has_fragment[fragment]) continue;
      for (std::size_t index = 0U; index < 2U; ++index) {
        node child;
        child.diamond = parent.diamond.cylindrical_child_diamond(fragment, index);
        const auto child_fragment = fragment_from_parent(child.diamond, parent.diamond.id());
        const node* existing = nullptr;
        if (level + 1U < levels.size()) {
          const auto found = levels[level + 1U].find(child.diamond.id());
          if (found != levels[level + 1U].end()) existing = &found->second;
        }
        const auto patch = evaluated_patches.find({level + 1U, child.diamond.id()});
        // Match account_mutation: an unmeasured child is reserved as visible.
        // An existing child can already be owned by the neighbouring parent.
        if (patch != evaluated_patches.end() && !patch->second.visible && !patch->second.base_ring) continue;
        if (existing) {
          if (existing->leaf && !existing->has_fragment[child_fragment]) cost.add(existing->texture_patterns[child_fragment]);
        } else {
          describe_texture_patterns(level + 1U, child);
          cost.add(child.texture_patterns[child_fragment]);
        }
      }
    }
    return cost;
  }

  bool reclaim_for_refinement(const resource_key& request, std::size_t active_level,
                              const refinement_path& path, std::size_t& changes,
                              const step_clock& clock, bool ring_only = false) {
    const auto goal = evaluated_patches.find(request);
    if (goal == evaluated_patches.end()) return false;
    const float maximum_loss = goal->second.priority * 0.75F;
    const auto affordable_error = [&](float error) {
      // Returning to a parent that meets the target cannot introduce a
      // competing refinement. Keep the separate exchange hysteresis for
      // capacity-driven swaps that lose precision.
      return error <= evaluated_threshold || error < maximum_loss;
    };
    const auto& pool = ring_only ? reclaimable_ring_coarsenings : reclaimable_coarsenings;
    auto it = !ring_only && reclaim_cursor_valid && reclaim_goal == request
        ? pool.upper_bound(reclaim_after) : pool.begin();
    while (it != pool.end()) {
      if (clock.expired()) return false;
      const candidate victim = *it++;
      if (!ring_only) { reclaim_goal = request; reclaim_after = victim; reclaim_cursor_valid = true; }
      const auto found = evaluated_patches.find({victim.level, victim.id});
      if (found == evaluated_patches.end()) continue;
      // Heap order is increasing own error; unfinished requests can only raise
      // that loss. Required refinement dependencies remain protected.
      if (!affordable_error(found->second.priority)) break;
      if (!affordable_error(protected_priority({victim.level, victim.id}))) continue;
      if (ring_only && !ring_savings(victim)) continue;
      if (victim.level + 1U >= active_level && victim.level + 1U <= request.first) {
        const auto child = levels[victim.level + 1U].find(path[victim.level + 1U]);
        if (child != levels[victim.level + 1U].end()) {
          bool dependency = false;
          for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
            dependency = dependency || (valid_fragment(child->second.diamond, fragment) &&
                child->second.diamond.parent_id(fragment) == victim.id);
          }
          if (dependency) continue;
        }
      }
      if (!coarsen(victim.level, victim.id, true)) continue;
      coarsening_requests[{victim.level, victim.id}] = request;
      ++changes;
      return true;
    }
    if (!ring_only) reclaim_cursor_valid = false;
    return false;
  }

  selection_context make_view_context(
      const camera_snapshot& camera, float threshold,
      const std::vector<lod_detail_key>& unavailable) const {
    selection_context view(radius, patch_dimension, camera, maximum_level,
                           maximum_node_count, unavailable);
    view.imagery_span = evaluated_imagery_span;
    view.terrain_threshold = threshold;
    view.maximum_imagery_anchor_depth = evaluated_imagery_depth;
    view.effective_maximum_data_level = evaluated_maximum_data_level;
    view.terminal_curvature_only = evaluated_terminal_curvature_only;
    view.base_ring_radius_metres = evaluated_base_ring_radius_metres;
    view.base_ring_threshold = evaluated_base_ring_threshold;
    view.horizon_max_level = evaluated_horizon_max_level;
    view.node_dem_states = &node_dem_states;
    return view;
  }

  std::size_t count_closure_splits(std::size_t level, const core::grid_point& id,
                                   std::array<resource_key, 32U>& visited,
                                   std::size_t& visited_count) const {
    if (level >= levels.size() || visited_count >= visited.size()) return 0U;
    const resource_key key(level, id);
    for (std::size_t i = 0U; i < visited_count; ++i) {
      if (visited[i] == key) return 0U;
    }
    visited[visited_count++] = key;
    const auto found = levels[level].find(id);
    if (found == levels[level].end() || !found->second.leaf) return 0U;
    std::size_t splits = 1U;
    if (level > 0U) {
      for (std::size_t f = 0U; f < 2U; ++f) {
        if (!found->second.has_fragment[f] && valid_fragment(found->second.diamond, f)) {
          splits += count_closure_splits(level - 1U, found->second.diamond.parent_id(f), visited, visited_count);
        }
      }
    }
    return splits;
  }

  std::size_t ring_fragments_after_split(std::size_t level, const node& parent,
                                         const selection_context& view) const {
    std::size_t count = horizon_ring_fragments;
    const std::size_t ring_max = current_ring_max_level();
    for (std::uint8_t f = 0U; f < 2U; ++f) {
      if (parent.accounted_ring_fragment_mask & (1U << f)) --count;
      if (!parent.has_fragment[f] || level + 1U > ring_max) continue;
      for (std::size_t c = 0U; c < 2U; ++c) {
        const core::grid_diamond child = parent.diamond.cylindrical_child_diamond(f, c);
        const auto child_id = child.id();
        const auto child_fragment = fragment_from_parent(child, parent.diamond.id());
        const node* existing = nullptr;
        if (level + 1U < levels.size()) {
          const auto found = levels[level + 1U].find(child_id);
          if (found != levels[level + 1U].end()) existing = &found->second;
        }
        if (existing) {
          if (!existing->leaf || existing->has_fragment[child_fragment]) continue;
          const auto patch = evaluated_patches.find({level + 1U, child_id});
          if (patch == evaluated_patches.end() || (patch->second.base_ring && !patch->second.visible)) ++count;
        } else {
          const oriented_box child_box = make_box(child, view.transform,
              parent.fragment_minimum[f], parent.fragment_maximum[f]);
          if (!is_visible(child_box, view.camera.clip_planes) &&
              dot(child_box.center, view.camera.position) > 0.0 &&
              distance_to(child_box, view.ground_target) <= view.base_ring_radius_metres) {
            ++count;
          }
        }
      }
    }
    return count;
  }

  std::size_t projected_ring_fragments(std::size_t level, const node& leaf,
                                       const selection_context& view) const {
    if (level > 0U && ((!leaf.has_fragment[0U] && valid_fragment(leaf.diamond, 0U)) ||
                       (!leaf.has_fragment[1U] && valid_fragment(leaf.diamond, 1U)))) {
      std::array<resource_key, 32U> visited{};
      std::size_t visited_count = 0U;
      return horizon_ring_fragments + 2U * count_closure_splits(level, leaf.diamond.id(), visited, visited_count);
    }
    return ring_fragments_after_split(level, leaf, view);
  }

  bool ring_capacity(float request_prio, std::size_t projected,
                     const request_cursor* cursor = nullptr) const {
    if (projected <= evaluated_max_horizon_fragments) return true;
    const float maximum_loss = request_prio * 0.75F;
    std::size_t available = evaluated_max_horizon_fragments;
    for (const candidate& victim : reclaimable_ring_coarsenings) {
      const auto found = evaluated_patches.find({victim.level, victim.id});
      if (found == evaluated_patches.end()) continue;
      if (found->second.priority > evaluated_threshold &&
          found->second.priority >= maximum_loss) break;
      const float prot = protected_priority({victim.level, victim.id});
      if (prot > evaluated_threshold && prot >= maximum_loss) continue;
      if (cursor) {
        bool on_path = false;
        for (std::size_t i = 0U; i < cursor->depth && !on_path; ++i) {
          const auto& frame = cursor->path[i];
          if (frame.key.first != victim.level + 1U || frame.key.first >= levels.size()) continue;
          const auto child = levels[frame.key.first].find(frame.key.second);
          if (child == levels[frame.key.first].end()) continue;
          for (std::size_t f = 0U; f < 2U; ++f) {
            if (valid_fragment(child->second.diamond, f) &&
                child->second.diamond.parent_id(f) == victim.id) on_path = true;
          }
        }
        if (on_path) continue;
      }
      available += ring_savings(victim);
      if (available >= projected) return true;
    }
    return false;
  }

  bool refine(std::size_t level, const core::grid_point& id,
              const resource_index& resources,
              const selection_context& view,
              bool request_is_base_ring,
              std::size_t& change_count,
              std::size_t maximum_change_count,
              const step_clock& clock, const resource_key& request,
              refinement_path& path, bool& reclaimed, bool& ring_blocked) {
    if (level >= maximum_level || level >= levels.size() ||
        change_count >= maximum_change_count ||
        clock.expired() ||
        resources.detail_unavailable(level, id) || refinement_deferred({level, id}, request)) {
      return false;
    }
    level_map::iterator current = levels[level].find(id);
    if (current == levels[level].end() || !current->second.leaf) {
      return false;
    }
    path[level] = id;
    if (level == 0U && !resources.root_available(id)) {
      return false;
    }
    if (request_is_base_ring && level == request.first && id == request.second &&
        evaluated_base_ring_radius_metres > 0.0 && evaluated_max_horizon_fragments > 0U) {
      const std::size_t projected = projected_ring_fragments(level, current->second, view);
      if (projected > evaluated_max_horizon_fragments) {
        const auto goal = evaluated_patches.find(request);
        if (goal != evaluated_patches.end() && ring_capacity(goal->second.priority, projected)) {
          reclaimed = reclaim_for_refinement(request, level, path, change_count, clock, true);
        }
        if (!reclaimed) {
          ring_blocked = true;
          release_refinement_request(request);
        }
        return false;
      }
    }

    if (level > 0U) {
      for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
        current = levels[level].find(id);
        if (!current->second.has_fragment[fragment] &&
            valid_fragment(current->second.diamond, fragment)) {
          const core::grid_point parent_id =
              current->second.diamond.parent_id(fragment);
          const bool ready = refine(level - 1U, parent_id, resources, view,
              request_is_base_ring, change_count, maximum_change_count, clock,
              request, path, reclaimed, ring_blocked);
          // Preserve one unresolved dependency path. Completing a different
          // branch must not reclaim the first branch while its data is pending.
          if (!ready) return false;
        }
      }
    }

    current = levels[level].find(id);
    if (current == levels[level].end() || !current->second.leaf) {
      return false;
    }
    for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
      if (!current->second.has_fragment[fragment] &&
          valid_fragment(current->second.diamond, fragment)) {
        return false;
      }
    }
    if (!resources.detail_available(level, id) || change_count >= maximum_change_count || clock.expired()) return false;
    if (request_is_base_ring && evaluated_base_ring_radius_metres > 0.0 &&
        evaluated_max_horizon_fragments > 0U &&
        ring_fragments_after_split(level, current->second, view) > evaluated_max_horizon_fragments) {
      reclaimed = reclaim_for_refinement(request, level, path, change_count, clock, true);
      if (!reclaimed) {
        ring_blocked = true;
        release_refinement_request(request);
      }
      return false;
    }
    // Quote this local closure with the same layout certificate as production.
    // This is a target-cut cost, not a refund of the displayed parent's buffers.
    if (node_count + 4U > admission_node_count ||
        (split_capacity && admitted_splits + 1U > split_capacity) ||
        (visible_mesh_capacity && cost_after_split(level, current->second).bytes(patch_dimension) > visible_mesh_capacity)) {
      admission_limited = true;
      reclaimed = reclaim_for_refinement(request, level, path, change_count, clock);
      return false;
    }
    const core::grid_diamond parent_diamond =
        current->second.diamond;
    const std::array<bool, 2> parent_fragments =
        current->second.has_fragment;
    current->second.leaf = false;
    account_mutation(level, current->second);
    if (levels.size() == level + 1U) {
      levels.push_back(level_map());
    }
    const core::coordinate_transform transform =
        core::coordinate_transform::cylindrical(radius);
    for (std::size_t fragment = 0U; fragment < 2U; ++fragment) {
      if (!parent_fragments[fragment]) {
        continue;
      }
      for (std::size_t child_index = 0U; child_index < 2U;
           ++child_index) {
        const core::grid_diamond child =
            parent_diamond.cylindrical_child_diamond(
                fragment, child_index);
        const std::size_t child_fragment =
            fragment_from_parent(child, parent_diamond.id());
        std::pair<level_map::iterator, bool> inserted =
            levels[level + 1U].emplace(child.id(), node());
        if (inserted.second) {
          ++node_count;
          inserted.first->second.diamond = child;
          describe_texture_patterns(level + 1U, inserted.first->second);
        }
        inserted.first->second.has_fragment[child_fragment] = true;
        const bool bounds_changed = synchronize_height(level + 1U, inserted.first->second);
        if (inserted.second && !bounds_changed) refresh_bounds(inserted.first->second, transform);
        if (view.base_ring_radius_metres > 0.0) {
          const lod_patch child_patch = priority(level + 1U, inserted.first->second, view);
          account_node(level + 1U, inserted.first->second, child_patch.visible, child_patch.base_ring);
        } else {
          account_mutation(level + 1U, inserted.first->second);
        }
        dirty_node_and_parents(level + 1U, child.id());
      }
    }
    ++change_count;
    unpublished_topology = true;
    // Bounded work may stop between a dependency and its requesting split.
    // The request owns those pins until it completes or ceases to be demand.
    refinement_protected[{level, id}] = request;
    coarsening_requests.erase({level, id});
    release_refinement_request({level, id});
    ring_cap_blocked.clear();
    reclaim_cursor_valid = false;
    dirty_node_and_parents(level, id);
    return true;
  }

  lod_patch cached_patch(std::size_t level, const node& state,
                         const selection_context& view) const {
    const auto found = evaluated_patches.find(
        resource_key(level, state.diamond.id()));
    return found == evaluated_patches.end()
        ? priority(level, state, view) : found->second;
  }

  static void append_record_request(
      std::vector<lod_record_request>& requests,
      record_request_index& request_index,
      lod_record_kind kind, const lod_patch& patch,
      float inherited_priority = 0.0F) {
    const record_request_key key(
        kind, std::make_pair(patch.level, patch.id));
    const record_request_index::const_iterator existing =
        request_index.find(key);
    if (existing != request_index.end()) {
      lod_record_request& request = requests[existing->second];
      request.patch.priority = std::max(
          request.patch.priority, inherited_priority);
      return;
    }
    lod_record_request request;
    request.kind = kind;
    request.patch = patch;
    request.patch.priority = std::max(request.patch.priority,
                                      inherited_priority);
    request_index.emplace(key, requests.size());
    requests.push_back(request);
  }

  bool begin_record_requests(std::uint64_t revision, bool frontier_only = false) {
    if (!progress.snapshot_ready || revision != snapshot_revision) return false;
    requests = request_cursor();
    requests.revision = revision;
    requests.root = frontier_only ? levels[0U].end() : levels[0U].begin();
    requests.parent = frontier_only ? active_parents.size() : 0U;
    requests.frontier = desired_refinements.begin();
    requests.converged = progress.change_count == 0U;
    return true;
  }

  void finish_dependency(refinement_readiness readiness) {
    --requests.depth;
    if (requests.depth) {
      auto& parent = requests.path[requests.depth - 1U];
      if (readiness != refinement_readiness::ready) parent.readiness = readiness;
    } else if (readiness == refinement_readiness::inconsistent) {
      requests.consistent = false;
      requests.converged = false;
    } else if (readiness != refinement_readiness::unavailable) {
      requests.converged = false;
      if (requests.inherited_visible) requests.visible_demand_pending = true;
      ++requests.frontier_count;
    }
  }

  lod_record_batch read_record_requests(std::uint64_t revision,
                                        lod_record_request* output,
                                        std::size_t capacity,
                                        std::size_t maximum_work_count) {
    lod_record_batch batch;
    if (!progress.snapshot_ready || revision != snapshot_revision ||
        revision != requests.revision || (capacity && !output)) return batch;
    batch.valid = true;
    const auto emit = [&](lod_record_kind kind, const resource_key& key, float inherited_priority) {
      auto& item = output[batch.written++];
      item.kind = kind;
      item.patch = evaluated_patches.at(key);
      item.patch.priority = std::max(item.patch.priority, inherited_priority);
      item.speculative = false;
    };
    const auto queue_speculative = [&](std::size_t level, const node& parent, float parent_priority) {
      if (!evaluated_allow_speculative || !evaluated_has_data_cap ||
          evaluated_maximum_data_level >= 40U ||
          level + 1U >= evaluated_maximum_data_level || level + 1U >= maximum_level ||
          parent_priority <= 2.0F * evaluated_threshold ||
          requests.speculative_total >= requests.speculative.size()) return;
      const core::coordinate_transform transform = core::coordinate_transform::cylindrical(radius);
      for (std::size_t f = 0U; f < 2U && requests.speculative_total < requests.speculative.size(); ++f) {
        if (!parent.has_fragment[f]) continue;
        for (std::size_t c = 0U; c < 2U && requests.speculative_total < requests.speculative.size(); ++c) {
          const core::grid_diamond child = parent.diamond.cylindrical_child_diamond(f, c);
          const core::grid_point child_id = child.id();
          if (indexed_resources.detail_available(level + 1U, child_id) ||
              indexed_resources.detail_unavailable(level + 1U, child_id)) continue;
          bool duplicate = false;
          for (std::size_t s = 0U; s < requests.speculative_total; ++s) {
            if (requests.speculative[s].patch.level == level + 1U &&
                requests.speculative[s].patch.id == child_id) {
              requests.speculative[s].patch.priority = std::max(
                  requests.speculative[s].patch.priority, parent_priority * 0.5F);
              duplicate = true;
              break;
            }
          }
          if (duplicate) continue;
          const oriented_box child_box = make_box(child, transform,
              parent.fragment_minimum[f], parent.fragment_maximum[f]);
          if (!is_visible(child_box, evaluated_camera.clip_planes)) continue;
          auto& req = requests.speculative[requests.speculative_total++];
          req = lod_record_request();
          req.kind = lod_record_kind::detail;
          req.speculative = true;
          req.patch.level = level + 1U;
          req.patch.id = child_id;
          req.patch.visible = true;
          req.patch.priority = parent_priority * 0.5F;
          for (std::size_t corner = 0U; corner < 4U; ++corner) req.patch.corners[corner] = child.corner(corner);
          req.patch.fragment_mask = std::uint8_t(1U) << fragment_from_parent(child, parent.diamond.id());
        }
      }
    };
    static const std::vector<lod_detail_key> no_unavailable;
    const selection_context ring_view = make_view_context(
        evaluated_camera, evaluated_threshold, no_unavailable);
    while (!requests.finished && batch.work_count < maximum_work_count && batch.written < capacity) {
      ++batch.work_count;
      if (requests.root != levels[0U].end()) {
        emit(lod_record_kind::root, {0U, requests.root->first}, 0.0F);
        ++requests.root;
        continue;
      }
      if (requests.parent < active_parents.size()) {
        const auto& parent = active_parents[requests.parent++];
        emit(lod_record_kind::detail, {parent.level, parent.state->diamond.id()}, 0.0F);
        continue;
      }
      if (!requests.depth) {
        if (requests.frontier == desired_refinements.end() ||
            requests.frontier_count >= published_request_frontier_count) {
          if (requests.frontier != desired_refinements.end()) requests.converged = false;
          if (requests.speculative_emitted < requests.speculative_total) {
            output[batch.written++] = requests.speculative[requests.speculative_emitted++];
            continue;
          }
          requests.finished = true;
          continue;
        }
        const auto& next = *requests.frontier++;
        const resource_key key(next.level, next.id);
        const auto patch = evaluated_patches.find(key);
        if (patch == evaluated_patches.end()) {
          requests.consistent = false; requests.converged = false;
          continue;
        }
        if (!patch->second.visible && patch->second.base_ring &&
            evaluated_base_ring_radius_metres > 0.0) {
          if (requests.visible_demand_pending ||
              (!ready_refinements.empty() && ready_refinements.begin()->visible)) {
            requests.converged = false;
            requests.frontier = desired_refinements.end();
            continue;
          }
          if (evaluated_max_horizon_fragments > 0U && next.level < levels.size()) {
            if (ring_cap_blocked.count(key) != 0U) continue;
            const auto node_it = levels[next.level].find(next.id);
            if (node_it != levels[next.level].end()) {
              const std::size_t projected = projected_ring_fragments(next.level, node_it->second, ring_view);
              if (!ring_capacity(patch->second.priority, projected)) {
                continue;
              }
            }
          }
        }
        requests.inherited_priority = patch->second.priority;
        requests.inherited_visible = patch->second.visible;
        requests.path[requests.depth++] = {key, 0U, refinement_readiness::ready};
        continue;
      }
      auto& current = requests.path[requests.depth - 1U];
      const auto level = current.key.first;
      const auto& id = current.key.second;
      if (current.readiness == refinement_readiness::inconsistent ||
          current.readiness == refinement_readiness::unavailable) {
        finish_dependency(current.readiness);
        continue;
      }
      if (level >= levels.size()) { finish_dependency(refinement_readiness::inconsistent); continue; }
      const auto found = levels[level].find(id);
      if (found == levels[level].end() || !found->second.leaf) {
        finish_dependency(refinement_readiness::inconsistent);
        continue;
      }
      if (current.stage == 0U) {
        if (!requests.inherited_visible &&
            evaluated_base_ring_radius_metres > 0.0 &&
            evaluated_max_horizon_fragments > 0U &&
            !ring_capacity(requests.inherited_priority,
                           ring_fragments_after_split(level, found->second, ring_view), &requests)) {
          finish_dependency(refinement_readiness::unavailable);
          continue;
        }
        if (indexed_resources.detail_unavailable(level, id)) {
          emit(lod_record_kind::detail, current.key, requests.inherited_priority);
          finish_dependency(refinement_readiness::unavailable);
        } else if (level == 0U) {
          const bool available = indexed_resources.detail_available(level, id);
          if (!available) {
            emit(lod_record_kind::detail, current.key, requests.inherited_priority);
            if (requests.inherited_visible) {
              queue_speculative(level, found->second, requests.inherited_priority);
            }
          }
          finish_dependency(available && indexed_resources.root_available(id)
              ? refinement_readiness::ready : refinement_readiness::waiting);
        } else current.stage = 1U;
      } else if (current.stage <= 2U) {
        const auto fragment = current.stage++ - 1U;
        if (!found->second.has_fragment[fragment] && valid_fragment(found->second.diamond, fragment)) {
          if (requests.depth == requests.path.size()) {
            finish_dependency(refinement_readiness::inconsistent);
            continue;
          }
          const resource_key parent(level - 1U, found->second.diamond.parent_id(fragment));
          requests.path[requests.depth++] = {parent, 0U, refinement_readiness::ready};
        }
      } else if (indexed_resources.detail_available(level, id)) {
        emit(lod_record_kind::detail, current.key, requests.inherited_priority);
        finish_dependency(current.readiness);
      } else if (current.readiness == refinement_readiness::waiting) {
        finish_dependency(current.readiness);
      } else {
        emit(lod_record_kind::detail, current.key, requests.inherited_priority);
        if (requests.inherited_visible) {
          queue_speculative(level, found->second, requests.inherited_priority);
        }
        finish_dependency(refinement_readiness::waiting);
      }
    }
    batch.finished = requests.finished;
    batch.consistent = requests.consistent;
    batch.converged = requests.finished && requests.converged;
    if (requests.finished && progress.limited_by_capacity && !progress.change_count && !progress.budget_exhausted)
      batch.converged = true;
    if (progress.budget_exhausted || (coarsening_only && !ready_refinements.empty())) batch.converged = false;
    return batch;
  }

  void refresh_emitted_ring_cap(const selection_context& view) {
    if (evaluated_base_ring_radius_metres <= 0.0 ||
        evaluated_max_horizon_fragments == 0U ||
        horizon_ring_fragments <= evaluated_max_horizon_fragments) {
      if (any_ring_suppressed) {
        for (const auto& leaf : active_leaves) leaf.state->base_ring_suppressed = false;
        any_ring_suppressed = false;
      }
      return;
    }
    const std::size_t ring_max = current_ring_max_level();
    // This pass completes the snapshot, after the cooperative time checks.
    // Compute each eligible leaf's distance once, even when the camera moves
    // across a large ring. The nearest whole leaf that fits still wins.
    ring_order.clear();
    for (const auto& leaf : active_leaves) {
      leaf.state->base_ring_suppressed =
          leaf.level <= ring_max && leaf.state->accounted_ring_fragment_mask != 0U;
      if (!leaf.state->base_ring_suppressed) continue;
      double d = std::numeric_limits<double>::max();
      for (std::size_t f = 0U; f < 2U; ++f) {
        if (leaf.state->has_fragment[f])
          d = std::min(d, distance_to(leaf.state->bounds[f], view.ground_target));
      }
      ring_order.push_back({leaf, d});
    }
    const auto farther = [](const ring_candidate& a, const ring_candidate& b) {
      if (a.distance != b.distance) return a.distance > b.distance;
      if (a.leaf.level != b.leaf.level) return a.leaf.level > b.leaf.level;
      return morton_less()(b.leaf.state->diamond.id(), a.leaf.state->diamond.id());
    };
    std::make_heap(ring_order.begin(), ring_order.end(), farther);
    std::size_t kept = 0U;
    while (kept < evaluated_max_horizon_fragments && !ring_order.empty()) {
      auto* best = ring_order.front().leaf.state;
      std::pop_heap(ring_order.begin(), ring_order.end(), farther);
      ring_order.pop_back();
      const std::size_t best_frags = best->has_fragment[0] + best->has_fragment[1];
      if (kept + best_frags > evaluated_max_horizon_fragments) continue;
      best->base_ring_suppressed = false;
      kept += best_frags;
    }
    ring_order.clear();
    any_ring_suppressed = true;
  }

  lod_cut make_cut(const camera_snapshot& camera,
                   const lod_resource_state& resources,
                   bool converged,
                   std::size_t change_count,
                   std::size_t maximum_request_frontier_count) {
    lod_cut result;
    if (!configured()) {
      return result;
    }
    const selection_context view = make_view_context(
        camera, evaluated_threshold, resources.unavailable_details);
    std::size_t graph_level_count = levels.size();
    while (graph_level_count > 1U &&
           levels[graph_level_count - 1U].empty()) {
      --graph_level_count;
    }
    result.complete = true;
    result.converged = converged;
    result.change_count = change_count;
    result.graph_level_count = graph_level_count;
    result.leaf_count_by_level.assign(graph_level_count, 0U);

    const auto canonical_order = [](const lod_patch& a, const lod_patch& b) {
      return a.level != b.level ? a.level < b.level : morton_less()(a.id, b.id);
    };
    result.patches.reserve(active_leaves.size());
    for (const auto& leaf : active_leaves) {
      ++result.leaf_count_by_level[leaf.level];
      lod_patch p = cached_patch(leaf.level, *leaf.state, view);
      if (leaf.state->base_ring_suppressed) p.base_ring = false;
      result.patches.push_back(p);
    }
    // Complete publication still copies and sorts all current members for
    // the existing contract. It is distinct from O(changes) membership work.
    std::sort(result.patches.begin(), result.patches.end(), canonical_order);

    record_request_index request_index;
    for (const auto& root : levels[0U]) {
      append_record_request(result.record_requests,
                            request_index,
                            lod_record_kind::root, cached_patch(0U, root.second, view));
    }
    std::vector<lod_patch> parents;
    parents.reserve(active_parents.size());
    for (const auto& parent : active_parents)
      parents.push_back(cached_patch(parent.level, *parent.state, view));
    std::sort(parents.begin(), parents.end(), canonical_order);
    for (const auto& patch : parents)
      append_record_request(result.record_requests, request_index,
                            lod_record_kind::detail, patch);
    published_request_frontier_count = maximum_request_frontier_count;
    begin_record_requests(snapshot_revision, true);
    std::array<lod_record_request, 32U> batch;
    lod_record_batch read;
    do {
      read = read_record_requests(snapshot_revision, batch.data(), batch.size(), 256U);
      for (std::size_t i = 0U; i < read.written; ++i)
        append_record_request(result.record_requests, request_index, batch[i].kind, batch[i].patch,
                              batch[i].patch.priority);
    } while (!read.finished);
    result.complete = read.consistent;
    result.converged = read.converged;
    return result;
  }

  bool flush_priorities(const selection_context& view,
                        const lod_update_budget& budget,
                        const step_clock& clock,
                        std::size_t& priority_update_count) {
    while (!pending_height_changes.empty()) {
      if (priority_update_count >= budget.maximum_priority_update_count || clock.expired()) return false;
      const auto key = *pending_height_changes.begin();
      pending_height_changes.erase(pending_height_changes.begin());
      propagate_height(key, pending_height_changes);
      ++priority_update_count;
    }
    while (scanning_priorities) {
      if (scan_position == levels[scan_level].end()) {
        ++scan_level;
        if (scan_level == levels.size()) {
          scanning_priorities = false;
          break;
        }
        scan_position = levels[scan_level].begin();
        continue;
      }
      if (priority_update_count >= budget.maximum_priority_update_count ||
          clock.expired()) {
        return false;
      }
      const resource_key key(scan_level, scan_position->first);
      ++scan_position;
      refresh_node(key, view);
      ++priority_update_count;
      --scan_remaining;
    }
    while (!dirty_nodes.empty()) {
      if (priority_update_count >= budget.maximum_priority_update_count ||
          clock.expired()) {
        return false;
      }
      const resource_key key = *dirty_nodes.begin();
      dirty_nodes.erase(dirty_nodes.begin());
      refresh_node(key, view);
      ++priority_update_count;
    }
    return true;
  }

  lod_progress advance(float threshold, const camera_snapshot& camera,
                        const lod_resource_state* resources,
                        const lod_update_budget& budget, const step_clock& clock) {
    const auto previous_progress = progress;
    invalidate_snapshot();
    if (!configured() || !std::isfinite(threshold) || threshold < 0.0F ||
        !std::isfinite(budget.maximum_elapsed_milliseconds) ||
        budget.maximum_elapsed_milliseconds < 0.0 ||
        !std::isfinite(budget.base_ring_radius_metres) ||
        budget.base_ring_radius_metres < 0.0 ||
        !std::isfinite(budget.base_ring_threshold) ||
        budget.base_ring_threshold < 0.0F ||
        (resources && input_mode == resource_mode::incremental) ||
        (!resources && input_mode == resource_mode::vectors)) {
      return progress;
    }
    const auto previous_capacity = admission_node_count;
    const auto previous_mesh_bytes = visible_mesh_capacity;
    const auto previous_splits = split_capacity;
    const auto previous_max_horizon_fragments = evaluated_max_horizon_fragments;
    admission_node_count = budget.maximum_node_count == 0U ? maximum_node_count
        : std::min(maximum_node_count, budget.maximum_node_count);
    if (admission_node_count < 8U) return progress;
    const float requested_threshold = threshold;
    input_mode = resources ? resource_mode::vectors : resource_mode::incremental;
    const bool resources_changed = resources
        ? (!resources_initialized || resources->revision == 0U ||
           resources->revision != resource_revision || resources->height_revision != height_revision)
        : incremental_resources_changed;
    if (resources) synchronize_resources(*resources);
    incremental_resources_changed = false;
    std::size_t priority_updates = 0U;
    visible_mesh_capacity = budget.maximum_visible_mesh_bytes;
    split_capacity = budget.maximum_split_count;
    evaluated_max_horizon_fragments = budget.max_horizon_fragments;
    admission_limited = false;
    const bool capacity_changed = coarsening_only != budget.coarsening_only || previous_capacity != admission_node_count ||
        previous_mesh_bytes != visible_mesh_capacity || previous_splits != split_capacity ||
        previous_max_horizon_fragments != evaluated_max_horizon_fragments;
    coarsening_only = budget.coarsening_only;
    if (capacity_changed) {
      for (const auto& guard : refinement_protected) dirty_nodes.insert(guard.first);
      refinement_protected.clear();
      for (const auto& waiting : coarsening_requests) dirty_nodes.insert(waiting.first);
      coarsening_requests.clear();
      ring_cap_blocked.clear();
      reclaim_cursor_valid = false;
    }
    std::size_t effective_data_level = data_level_count ? data_level_count - 1U : 40U;
    if (budget.maximum_data_level > 0U) {
      effective_data_level = std::min(effective_data_level, budget.maximum_data_level);
    }
    const bool has_data_cap =
        (budget.maximum_data_level > 0U && budget.maximum_data_level < 40U) ||
        (data_level_count > 0U && data_level_count - 1U < maximum_level);
    const bool speculative_changed = evaluated_allow_speculative != budget.allow_speculative_requests ||
                                     evaluated_has_data_cap != has_data_cap;
    evaluated_allow_speculative = budget.allow_speculative_requests;
    evaluated_has_data_cap = has_data_cap;
    const double ring_radius = budget.base_ring_radius_metres > 0.0 && budget.base_ring_threshold > 0.0F
        ? budget.base_ring_radius_metres : 0.0;
    const float ring_threshold = ring_radius > 0.0 ? budget.base_ring_threshold : 0.0F;
    const std::size_t ring_max_level = std::min<std::size_t>(budget.horizon_max_level, maximum_level);
    if (!same_view(threshold, camera) || evaluated_imagery_span != budget.imagery_anchor_span ||
        evaluated_imagery_depth != budget.maximum_imagery_anchor_depth ||
        evaluated_maximum_data_level != effective_data_level ||
        evaluated_terminal_curvature_only != budget.terminal_curvature_only ||
        evaluated_base_ring_radius_metres != ring_radius ||
        evaluated_base_ring_threshold != ring_threshold ||
        evaluated_horizon_max_level != ring_max_level) {
      evaluated_imagery_span = budget.imagery_anchor_span;
      evaluated_imagery_depth = budget.maximum_imagery_anchor_depth;
      evaluated_maximum_data_level = effective_data_level;
      evaluated_terminal_curvature_only = budget.terminal_curvature_only;
      evaluated_base_ring_radius_metres = ring_radius;
      evaluated_base_ring_threshold = ring_threshold;
      evaluated_horizon_max_level = ring_max_level;
      start_priority_scan(threshold, camera);
    }
    static const std::vector<lod_detail_key> no_unavailable;
    const selection_context view = make_view_context(
        evaluated_camera, threshold,
        resources ? resources->unavailable_details : no_unavailable);
    std::size_t changes = 0U;
    const auto report = [&](bool ready, bool exhausted) {
      progress.valid = true;
      progress.snapshot_ready = ready;
      progress.snapshot_revision = snapshot_revision;
      progress.budget_exhausted = exhausted;
      progress.change_count = changes;
      progress.priority_update_count = priority_updates;
      progress.pending_priority_update_count = scan_remaining + dirty_nodes.size() + pending_height_changes.size();
      progress.requested_threshold = requested_threshold;
      progress.feasible_threshold = threshold;
      progress.limited_by_capacity = admission_limited;
      progress.node_count = node_count;
      progress.patch_count = ready ? active_leaves.size() : 0U;
      return progress;
    };
    if (!resources_changed && !capacity_changed && !speculative_changed &&
        published_request_frontier_count == budget.maximum_request_frontier_count &&
        previous_progress.snapshot_ready && previous_progress.change_count == 0U &&
        !previous_progress.budget_exhausted &&
        !scanning_priorities && dirty_nodes.empty() && pending_height_changes.empty()) {
      // A settled or I/O-blocked cut is stable until camera, data or admission
      // changes. Preparing it with zero topology credit must not turn waiting
      // dependency candidates back into runnable work. Keep unmet demand and
      // its non-converged state without reclassifying it as budget exhaustion.
      // A cut that just changed topology still needs its final convergence pass.
      admission_limited = previous_progress.limited_by_capacity;
      return report(true, false);
    }
    publication_dirty = true;
    if (!flush_priorities(view, budget, clock, priority_updates)) {
      return report(false, true);
    }

    // A previous slice already changed the graph. Once its dirty priorities
    // are coherent, publish that checkpoint before starting another mutation.
    // Otherwise a small priority/time budget can perpetually replace the last
    // dirty closure with a new one while rendering only the old complete cut.
    const bool publish_checkpoint = unpublished_topology;

    // Coarsening reclaims topology before admitting refinement. Every local
    // mutation updates only its nodes and neighbours in the persistent sets.
    while (!publish_checkpoint && !ready_coarsenings.empty() &&
           changes < budget.maximum_change_count && !clock.expired()) {
      const candidate next = *ready_coarsenings.begin();
      ready_coarsenings.erase(ready_coarsenings.begin());
      if (coarsen(next.level, next.id)) {
        ++changes;
      }
      if (!flush_priorities(view, budget, clock, priority_updates)) {
        return report(false, true);
      }
    }

    // A reduced budget reclaims the least urgent complete sibling closure.
    // It does not change the requested threshold or discard pending demand.
    while (!publish_checkpoint && (node_count > admission_node_count ||
            visible_mesh_over_capacity() ||
            (split_capacity && admitted_splits > split_capacity)) &&
           changes < budget.maximum_change_count && !clock.expired()) {
      if (reclaimable_coarsenings.empty()) break;
      const auto victim = *reclaimable_coarsenings.begin();
      reclaimable_coarsenings.erase(reclaimable_coarsenings.begin());
      if (!coarsen(victim.level, victim.id, true)) continue;
      ++changes;
      admission_limited = true;
      if (!flush_priorities(view, budget, clock, priority_updates))
        return report(false, true);
    }
    // Reclaim excess off-frustum HorizonBaseRing parents if the ring fragment
    // count exceeds max_horizon_fragments (e.g. after camera rotation or budget shrink).
    bool excess_ring_reclaimed = false;
    while (!publish_checkpoint &&
           evaluated_base_ring_radius_metres > 0.0 &&
           evaluated_max_horizon_fragments > 0U &&
           horizon_ring_fragments > evaluated_max_horizon_fragments &&
           changes < budget.maximum_change_count && !clock.expired()) {
      bool coarsened_any = false;
      for (auto it = reclaimable_ring_coarsenings.begin();
           it != reclaimable_ring_coarsenings.end(); ++it) {
        const auto victim = *it;
        if (!can_reduce_ring(victim)) continue;
        if (coarsen(victim.level, victim.id, true)) {
          ++changes;
          coarsened_any = true;
          excess_ring_reclaimed = true;
          break;
        }
      }
      if (!coarsened_any) break;
      if (!flush_priorities(view, budget, clock, priority_updates))
        return report(false, true);
    }
    if (!publish_checkpoint && !coarsening_only && budget.maximum_change_count > 0U) {
      ring_cap_blocked.clear();
    }
    std::vector<candidate> blocked;
    bool reclaimed_for_refinement = false;
    bool refinement_interrupted = false;
    while (!publish_checkpoint && !coarsening_only && !ready_refinements.empty() &&
           changes < budget.maximum_change_count && !clock.expired()) {
      const candidate next = *ready_refinements.begin();
      ready_refinements.erase(ready_refinements.begin());
      const auto next_patch = evaluated_patches.find({next.level, next.id});
      const bool next_is_base_ring = next_patch != evaluated_patches.end() &&
          next_patch->second.base_ring && !next_patch->second.visible;
      if (excess_ring_reclaimed && next_is_base_ring) {
        blocked.push_back(next);
        ring_cap_blocked.insert({next.level, next.id});
        continue;
      }
      refinement_path path{};
      bool ring_blocked = false;
      if (!refine(next.level, next.id, indexed_resources, view, next_is_base_ring,
                  changes, budget.maximum_change_count, clock, {next.level, next.id},
                  path, reclaimed_for_refinement, ring_blocked)) {
        blocked.push_back(next);
        if (ring_blocked) ring_cap_blocked.insert({next.level, next.id});
        // A recursive dependency can yield after removing its requesting
        // candidate. Preserve that continuation separately from data waits.
        refinement_interrupted = changes >= budget.maximum_change_count || clock.expired();
      }
      if (!flush_priorities(view, budget, clock, priority_updates)) {
        // Readiness entries remain reusable while the last complete cut is
        // displayed. Incomplete priority scans are never published.
        for (const candidate& waiting : blocked) {
          ready_refinements.insert(waiting);
        }
        return report(false, true);
      }
      if (reclaimed_for_refinement) break;
    }
    // Only unfinished runnable work requests another slice. In particular,
    // generating the complete cut below can itself overrun the clock while
    // every refinement is waiting for records. Retrying that identical cut
    // cannot make progress; record arrival will dirty its priorities instead.
    // Inspect the queues before restoring attempted, blocked refinements.
    const bool ring_over_cap = evaluated_base_ring_radius_metres > 0.0 &&
        evaluated_max_horizon_fragments > 0U &&
        horizon_ring_fragments > evaluated_max_horizon_fragments &&
        std::any_of(reclaimable_ring_coarsenings.begin(),
                    reclaimable_ring_coarsenings.end(),
                    [&](const candidate& c) { return can_reduce_ring(c); });
    const bool topology_pending = !ready_coarsenings.empty() ||
        (!coarsening_only && !ready_refinements.empty()) ||
        ring_over_cap ||
        (!reclaimable_coarsenings.empty() &&
         (node_count > admission_node_count ||
          visible_mesh_over_capacity() ||
          (split_capacity && admitted_splits > split_capacity)));
    const bool work_interrupted = topology_pending || refinement_interrupted || reclaimed_for_refinement;
    for (const candidate& waiting : blocked) {
      const resource_key key(waiting.level, waiting.id);
      const auto state = levels[waiting.level].find(waiting.id);
      const auto patch = evaluated_patches.find(key);
      if (state != levels[waiting.level].end() &&
          patch != evaluated_patches.end()) {
        classify(patch->second, state->second);
      }
    }
    published_request_frontier_count = budget.maximum_request_frontier_count;
    unpublished_topology = false;
    refresh_emitted_ring_cap(view);
    return report(true, work_interrupted);
  }

  bool read_active_patches(std::uint64_t revision, std::size_t first,
                           lod_patch* output, std::size_t capacity,
                           std::size_t& written) const {
    written = 0U;
    if (!progress.snapshot_ready || revision != snapshot_revision ||
        first > active_leaves.size() || (capacity && !output)) return false;
    const auto count = std::min(capacity, active_leaves.size() - first);
    for (std::size_t i = 0U; i < count; ++i) {
      const auto& leaf = active_leaves[first + i];
      // A coherent priority pass evaluated every present leaf. Reading only
      // cached rows keeps this operation independent of camera evaluation.
      lod_patch p = evaluated_patches.at({leaf.level, leaf.state->diamond.id()});
      if (leaf.state->base_ring_suppressed) p.base_ring = false;
      output[i] = p;
    }
    written = count;
    return true;
  }

  lod_cut update_step(float threshold, const camera_snapshot& camera,
                      const lod_resource_state& resources,
                      const lod_update_budget& budget) {
    const auto step = advance(threshold, camera, &resources, budget, step_clock(budget.maximum_elapsed_milliseconds));
    if (!step.valid) return lod_cut();
    // The existing native API explicitly asks for a complete value. Streaming
    // users call advance/read_active_patches and avoid this publication cost.
    if (step.snapshot_ready && publication_dirty) {
      auto next_cut = make_cut(camera, resources,
                             step.change_count == 0U, step.change_count,
                             budget.maximum_request_frontier_count);
      if (next_cut.patches.size() == published_cut.patches.size() &&
          std::equal(next_cut.patches.begin(), next_cut.patches.end(), published_cut.patches.begin(),
            [](const lod_patch& a, const lod_patch& b) {
              return a.level == b.level && a.id == b.id && a.fragment_mask == b.fragment_mask &&
                     a.visible == b.visible && a.base_ring == b.base_ring;
            })) {
        next_cut.core_all = published_cut.core_all;
        next_cut.core_visible = published_cut.core_visible;
      }
      published_cut = std::move(next_cut);
      publication_dirty = false;
    }
    auto result = published_cut;
    result.priority_update_count = step.priority_update_count;
    result.pending_priority_update_count = step.pending_priority_update_count;
    result.change_count = step.change_count;
    result.requested_threshold = step.requested_threshold;
    result.feasible_threshold = step.feasible_threshold;
    result.limited_by_capacity = step.limited_by_capacity;
    result.node_count = step.node_count;
    if (step.limited_by_capacity && step.change_count == 0U && !step.budget_exhausted) result.converged = true;
    result.budget_exhausted = step.budget_exhausted;
    if (result.budget_exhausted) result.converged = false;
    // A completed recovery is not a precision-converged model. Normal updates
    // must resume its retained refinement demand after publication succeeds.
    if (coarsening_only && !ready_refinements.empty()) result.converged = false;
    // Cache only scalar status. The owned vectors above already describe the
    // last complete publication, including when this step retained it.
    published_cut.converged = result.converged;
    return result;
  }

  lod_cut describe(lod_cut cut, const lod_resource_state& resources) {
    // Diagnostics run after the selection's timed slice. Never spend its
    // topology/priority clock on hashing. Resource receipts reuse the actual
    // synchronized index, even if a caller mutates vectors without revision.
    if (resources_initialized) {
      cut.resource_input = indexed_resources.receipt();
      // Selection also reads this raw unavailable vector. If a caller changes
      // it without advancing its revision, no single four-set input represents
      // both the cached index and that view. Invalidate only this call's copy.
      if (!indexed_resources.same_unavailable(resources.unavailable_details)) {
        cut.resource_input.valid = false;
        cut.resource_input.digest = {};
      }
    }
    if (cut.complete && (!cut.core_all.valid || !cut.core_visible.valid)) {
#if !defined(TERRA_SDK_NO_EXCEPTIONS)
      try {
#endif
      std::vector<terrain_member> all, visible;
      all.reserve(cut.patches.size() * 2U); visible.reserve(cut.patches.size() * 2U);
      for (const auto& patch : cut.patches) for (std::uint32_t fragment = 0U; fragment < 2U; ++fragment) {
        if (!patch.has_fragment(fragment)) continue;
        terrain_member member{static_cast<std::uint32_t>(patch.level), patch.id, fragment};
        all.push_back(member);
        if (patch.visible) visible.push_back(member);
      }
      cut.core_all = terrain_membership(std::move(all));
      cut.core_visible = terrain_membership(std::move(visible));
      published_cut.core_all = cut.core_all;
      published_cut.core_visible = cut.core_visible;
#if !defined(TERRA_SDK_NO_EXCEPTIONS)
      } catch (const std::bad_alloc&) {
        // An unavailable diagnostic is not a failed or different LOD cut.
        cut.core_all = {}; cut.core_visible = {};
      }
#endif
    }
    return cut;
  }
};

cylindrical_lod_controller::cylindrical_lod_controller()
    : implementation_(new implementation()) {}

cylindrical_lod_controller::~cylindrical_lod_controller() = default;

void cylindrical_lod_controller::clear() {
  implementation_->reset();
}

void cylindrical_lod_controller::configure(
    double radius, std::uint32_t patch_dimension,
    std::size_t maximum_level, std::size_t maximum_node_count) {
  implementation_->initialize(radius, patch_dimension, maximum_level,
                              maximum_node_count);
}

lod_cut cylindrical_lod_controller::update(
    float threshold, const camera_snapshot& camera,
    const lod_resource_state& resources,
    std::size_t maximum_change_count) {
  lod_update_budget budget;
  budget.maximum_change_count =
      std::max<std::size_t>(1U, maximum_change_count);
  budget.maximum_priority_update_count =
      std::numeric_limits<std::size_t>::max();
  budget.maximum_elapsed_milliseconds = 0.0;
  return implementation_->describe(implementation_->update_step(threshold, camera, resources, budget), resources);
}

lod_cut cylindrical_lod_controller::update_step(
    float threshold, const camera_snapshot& camera,
    const lod_resource_state& resources, const lod_update_budget& budget) {
  return implementation_->describe(implementation_->update_step(threshold, camera, resources, budget), resources);
}

lod_progress cylindrical_lod_controller::advance(
    float threshold, const camera_snapshot& camera,
    const lod_resource_state& resources, const lod_update_budget& budget) {
  return implementation_->advance(threshold, camera, &resources, budget, step_clock(budget.maximum_elapsed_milliseconds));
}

lod_progress cylindrical_lod_controller::advance(
    float threshold, const camera_snapshot& camera, const lod_update_budget& budget) {
  return advance(threshold, camera, budget, step_clock(budget.maximum_elapsed_milliseconds));
}

lod_progress cylindrical_lod_controller::advance(
    float threshold, const camera_snapshot& camera, const lod_update_budget& budget, const step_clock& clock) {
  return implementation_->advance(threshold, camera, nullptr, budget, clock);
}

bool cylindrical_lod_controller::set_record_state(
    lod_record_kind kind, const lod_detail_key& key, lod_record_state state) {
  return implementation_->set_record_state(kind, key, state);
}

bool cylindrical_lod_controller::set_height_range(const lod_height_range& range, bool present) {
  return implementation_->set_height_range(range, present);
}

void cylindrical_lod_controller::set_data_level_count(std::size_t count) {
  implementation_->set_data_level_count(count);
}

bool cylindrical_lod_controller::set_node_data_level(const lod_detail_key& key,
                                                     std::uint32_t data_level,
                                                     bool terminal,
                                                     bool present) {
  return implementation_->set_node_data_level(key, data_level, terminal, present);
}

bool cylindrical_lod_controller::contains_node(const lod_detail_key& key) const {
  const auto& levels = implementation_->levels;
  return key.level < levels.size() && levels[key.level].count(key.id);
}

bool cylindrical_lod_controller::read_active_patches(
    std::uint64_t revision, std::size_t first, lod_patch* output,
    std::size_t capacity, std::size_t& written) const {
  return implementation_->read_active_patches(revision, first, output, capacity, written);
}

bool cylindrical_lod_controller::begin_record_requests(std::uint64_t revision) {
  return implementation_->begin_record_requests(revision);
}

lod_record_batch cylindrical_lod_controller::read_record_requests(
    std::uint64_t revision, lod_record_request* output, std::size_t capacity,
    std::size_t maximum_work_count) {
  return implementation_->read_record_requests(revision, output, capacity, maximum_work_count);
}

lod_cut select_procedural_cylindrical_lod(
    double radius, std::uint32_t patch_dimension, float threshold,
    const camera_snapshot& camera, std::size_t maximum_level,
    std::size_t maximum_node_count) {
  static const std::vector<lod_detail_key> no_unavailable_details;
  return select_procedural_cylindrical_lod(
      radius, patch_dimension, threshold, camera, maximum_level,
      maximum_node_count, no_unavailable_details);
}

lod_cut select_procedural_cylindrical_lod(
    double radius, std::uint32_t patch_dimension, float threshold,
    const camera_snapshot& camera, std::size_t maximum_level,
    std::size_t maximum_node_count,
    const std::vector<lod_detail_key>& unavailable_details) {
  lod_cut result;
  bool camera_is_finite = true;
  for (double coordinate : camera.position) {
    camera_is_finite = camera_is_finite && std::isfinite(coordinate);
  }
  for (const plane4d& plane : camera.clip_planes) {
    for (double coefficient : plane) {
      camera_is_finite = camera_is_finite && std::isfinite(coefficient);
    }
  }
  if (!std::isfinite(radius) || radius <= 0.0 || patch_dimension == 0U ||
      !std::isfinite(threshold) || threshold < 0.0F ||
      maximum_level == 0U || maximum_node_count < 8U ||
      !camera_is_finite) {
    return result;
  }

  const std::size_t compatible_maximum_level =
      std::min<std::size_t>(maximum_level, 40U);
  selection_context context(radius, patch_dimension, camera,
                            compatible_maximum_level, maximum_node_count,
                            unavailable_details);
  context.levels.resize(1U);
  const std::array<core::grid_diamond, 8> roots = core::cylindrical_roots();
  for (const core::grid_diamond& root : roots) {
    node root_node;
    root_node.diamond = root;
    root_node.has_fragment = {{true, true}};
    refresh_bounds(root_node, context.transform);
    context.levels[0U].emplace(root.id(), root_node);
    ++context.node_count;
  }

  while (true) {
    bool found = false;
    lod_patch candidate;
    morton_less is_less;
    for (std::size_t level = 0U; level < context.levels.size(); ++level) {
      for (const level_map::value_type& entry : context.levels[level]) {
        if (!entry.second.leaf || entry.second.blocked) {
          continue;
        }
        if (detail_is_unavailable(context, level, entry.first)) {
          continue;
        }
        const lod_patch current = priority(level, entry.second, context);
        if (current.priority <= threshold) {
          continue;
        }
        if (!found || current.priority > candidate.priority ||
            (current.priority == candidate.priority &&
             is_less(candidate.id, current.id))) {
          candidate = current;
          found = true;
        }
      }
    }
    if (!found) {
      result.complete = true;
      result.converged = true;
      break;
    }
    if (!refine(context, candidate.level, candidate.id)) {
      if (context.node_count + 4U > context.maximum_node_count) {
        break;
      }
      level_map::iterator blocked =
          context.levels[candidate.level].find(candidate.id);
      if (blocked == context.levels[candidate.level].end()) {
        break;
      }
      blocked->second.blocked = true;
    }
  }

  while (context.levels.size() > 1U && context.levels.back().empty()) {
    context.levels.pop_back();
  }
  result.graph_level_count = context.levels.size();
  result.leaf_count_by_level.assign(result.graph_level_count, 0U);
  for (std::size_t level = 0U; level < context.levels.size(); ++level) {
    for (const level_map::value_type& entry : context.levels[level]) {
      if (!entry.second.leaf) {
        continue;
      }
      ++result.leaf_count_by_level[level];
      result.patches.push_back(priority(level, entry.second, context));
    }
    for (const level_map::value_type& entry : context.levels[level]) {
      const lod_patch patch = priority(level, entry.second, context);
      if (level == 0U) {
        lod_record_request root_request;
        root_request.kind = lod_record_kind::root;
        root_request.patch = patch;
        result.record_requests.push_back(root_request);
      }
      if (!entry.second.leaf) {
        lod_record_request detail_request;
        detail_request.kind = lod_record_kind::detail;
        detail_request.patch = patch;
        result.record_requests.push_back(detail_request);
      }
    }
  }
  return result;
}

lod_cut select_fixed_planar_lod(
    std::uint32_t patch_dimension, std::size_t target_level,
    std::size_t maximum_level, std::size_t maximum_node_count) {
  lod_cut result;
  if (patch_dimension == 0U || maximum_level == 0U ||
      target_level >= maximum_level || maximum_level > 40U ||
      maximum_node_count == 0U) {
    return result;
  }

  std::vector<level_map> levels(1U);
  std::size_t node_count = 1U;
  node root_node;
  root_node.diamond = core::planar_root();
  root_node.has_fragment = {{true, true}};
  levels[0U].emplace(root_node.diamond.id(), root_node);

  for (std::size_t level = 0U; level < target_level; ++level) {
    std::vector<core::grid_point> leaves;
    for (const level_map::value_type& entry : levels[level]) {
      if (entry.second.leaf) {
        leaves.push_back(entry.first);
      }
    }
    for (const core::grid_point& id : leaves) {
      if (!refine_planar(levels, node_count, maximum_node_count,
                         level, id)) {
        return result;
      }
    }
  }

  result.complete = true;
  result.converged = true;
  result.graph_level_count = levels.size();
  result.leaf_count_by_level.assign(levels.size(), 0U);
  for (std::size_t level = 0U; level < levels.size(); ++level) {
    for (const level_map::value_type& entry : levels[level]) {
      if (!entry.second.leaf) {
        continue;
      }
      ++result.leaf_count_by_level[level];
      result.patches.push_back(fixed_patch(level, entry.second));
    }
    for (const level_map::value_type& entry : levels[level]) {
      const lod_patch patch = fixed_patch(level, entry.second);
      if (level == 0U) {
        lod_record_request root_request;
        root_request.kind = lod_record_kind::root;
        root_request.patch = patch;
        result.record_requests.push_back(root_request);
      }
      if (!entry.second.leaf) {
        lod_record_request detail_request;
        detail_request.kind = lod_record_kind::detail;
        detail_request.patch = patch;
        result.record_requests.push_back(detail_request);
      }
    }
  }
  return result;
}

}  // namespace frame
}  // namespace terra
