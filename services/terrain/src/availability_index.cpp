#include "availability_index.hpp"

#include <terra/core/grid.hpp>

#include <vic/vfs/repository.hpp>

#include <algorithm>
#include <locale>
#include <sstream>
#include <unordered_map>
#include <unordered_set>

namespace terra {
namespace service {
namespace {

struct grid_point_hash {
  std::size_t operator()(const core::grid_point& point) const noexcept {
    std::uint64_t hash = UINT64_C(14695981039346656037);
    for (std::size_t index = 0U; index < 3U; ++index) {
      const std::uint32_t value = static_cast<std::uint32_t>(point[index]);
      hash ^= static_cast<std::uint64_t>(value);
      hash *= UINT64_C(1099511628211);
    }
    return static_cast<std::size_t>(hash);
  }
};

bool in_grid_bounds(const core::grid_point& point) {
  for (std::size_t index = 0U; index < 3U; ++index) {
    if (point[index] < core::grid_coordinate_min ||
        point[index] > core::grid_coordinate_max) {
      return false;
    }
  }
  return true;
}

core::grid_diamond child_diamond(const core::grid_diamond& parent, bool planar,
                                 std::size_t parent_index,
                                 std::size_t child_index) {
  return planar ? parent.planar_child_diamond(parent_index, child_index)
                : parent.cylindrical_child_diamond(parent_index, child_index);
}

int scan_detail_subtree(
    const core::grid_diamond& diamond, int level, int maximum_level,
    bool planar, const vic::vfs::repository& detail_repository,
    std::unordered_map<core::grid_point, int, grid_point_hash>& subtree_max,
    std::unordered_set<core::grid_point, grid_point_hash>& missing_keys) {
  const core::grid_point id = diamond.id();
  const auto existing = subtree_max.find(id);
  if (existing != subtree_max.end()) {
    return existing->second;
  }

  // Insert base level first so repeated visits cannot recurse infinitely.
  subtree_max[id] = level;
  int max_level = level;

  if (level < maximum_level) {
    for (std::size_t parent_index = 0U; parent_index < 2U; ++parent_index) {
      for (std::size_t child_index = 0U; child_index < 2U; ++child_index) {
        const core::grid_diamond child =
            child_diamond(diamond, planar, parent_index, child_index);
        if (!child.is_valid()) {
          continue;
        }
        const core::grid_point child_key = child.id();
        if (child_key == id || !in_grid_bounds(child_key)) {
          continue;
        }
        const auto cached = subtree_max.find(child_key);
        if (cached != subtree_max.end()) {
          max_level = std::max(max_level, cached->second);
          continue;
        }
        if (missing_keys.find(child_key) != missing_keys.end()) {
          continue;
        }
        const vic::vfs::repository::key_t repository_key(
            child_key[0], child_key[1], child_key[2]);
        if (!detail_repository.has_data(repository_key)) {
          missing_keys.insert(child_key);
          continue;
        }
        const int child_max = scan_detail_subtree(
            child, level + 1, maximum_level, planar, detail_repository,
            subtree_max, missing_keys);
        max_level = std::max(max_level, child_max);
      }
    }
  }

  subtree_max[id] = max_level;
  return max_level;
}

}  // namespace

availability_summary build_availability_index(
    const core::dataset_metadata& metadata,
    const vic::vfs::repository& root_repository,
    const vic::vfs::repository& detail_repository,
    int maximum_level) {
  availability_summary summary;
  summary.prefix_closed = true;

  const bool planar =
      metadata.transform == core::coordinate_transform_kind::planar;
  std::vector<core::grid_diamond> roots;
  if (planar) {
    roots.push_back(core::planar_root());
  } else {
    const std::array<core::grid_diamond, 8> cylindrical =
        core::cylindrical_roots();
    roots.assign(cylindrical.begin(), cylindrical.end());
  }

  std::unordered_map<core::grid_point, int, grid_point_hash> subtree_max;
  std::unordered_set<core::grid_point, grid_point_hash> missing_keys;

  summary.roots.reserve(roots.size());
  for (std::size_t root_index = 0U; root_index < roots.size(); ++root_index) {
    const core::grid_diamond& root = roots[root_index];
    root_availability_summary root_summary;
    root_summary.index = root_index;

    const core::grid_point root_key = root.id();
    const vic::vfs::repository::key_t repository_key(
        root_key[0], root_key[1], root_key[2]);
    if (root_repository.has_data(repository_key)) {
      root_summary.has_root = true;
      root_summary.max_level = 0;
      ++summary.root_patch_count;

      if (maximum_level >= 1) {
        for (std::size_t parent_index = 0U; parent_index < 2U; ++parent_index) {
          for (std::size_t child_index = 0U; child_index < 2U; ++child_index) {
            const std::size_t quad_index = parent_index * 2U + child_index;
            const core::grid_diamond child =
                child_diamond(root, planar, parent_index, child_index);
            if (!child.is_valid()) {
              continue;
            }
            const core::grid_point child_key = child.id();
            if (child_key == root_key || !in_grid_bounds(child_key)) {
              continue;
            }
            const auto cached = subtree_max.find(child_key);
            if (cached != subtree_max.end()) {
              root_summary.quad_max_levels[quad_index] = cached->second;
              root_summary.max_level =
                  std::max(root_summary.max_level, cached->second);
              continue;
            }
            if (missing_keys.find(child_key) != missing_keys.end()) {
              continue;
            }
            const vic::vfs::repository::key_t child_repo_key(
                child_key[0], child_key[1], child_key[2]);
            if (!detail_repository.has_data(child_repo_key)) {
              missing_keys.insert(child_key);
              continue;
            }
            const int child_max = scan_detail_subtree(
                child, 1, maximum_level, planar, detail_repository,
                subtree_max, missing_keys);
            root_summary.quad_max_levels[quad_index] = child_max;
            root_summary.max_level =
                std::max(root_summary.max_level, child_max);
          }
        }
      }
      summary.data_max_level =
          std::max(summary.data_max_level, root_summary.max_level);
    }

    summary.roots.push_back(root_summary);
  }

  summary.detail_patch_count = static_cast<std::uint64_t>(subtree_max.size());
  return summary;
}

std::string format_availability_json(const availability_summary& summary) {
  std::ostringstream output;
  output.imbue(std::locale::classic());
  output << "{\n"
         << "    \"prefix_closed\": "
         << (summary.prefix_closed ? "true" : "false") << ",\n"
         << "    \"data_max_level\": " << summary.data_max_level << ",\n"
         << "    \"root_patch_count\": " << summary.root_patch_count << ",\n"
         << "    \"detail_patch_count\": " << summary.detail_patch_count
         << ",\n"
         << "    \"roots\": [";
  for (std::size_t index = 0U; index < summary.roots.size(); ++index) {
    const root_availability_summary& root = summary.roots[index];
    if (index != 0U) {
      output << ',';
    }
    output << "\n      {\"index\": " << root.index
           << ", \"has_root\": " << (root.has_root ? "true" : "false")
           << ", \"max_level\": " << root.max_level
           << ", \"quad_max_levels\": ["
           << root.quad_max_levels[0] << ", "
           << root.quad_max_levels[1] << ", "
           << root.quad_max_levels[2] << ", "
           << root.quad_max_levels[3] << "]}";
  }
  if (!summary.roots.empty()) {
    output << "\n    ";
  }
  output << "]\n  }";
  return output.str();
}

}  // namespace service
}  // namespace terra
