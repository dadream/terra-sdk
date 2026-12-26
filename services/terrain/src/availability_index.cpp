#include "availability_index.hpp"

#include <terra/codec/cbdam_height.hpp>
#include <terra/core/grid.hpp>

#include <vic/vfs/db_repository.hpp>

#include <algorithm>
#include <locale>
#include <map>
#include <set>
#include <sstream>
#include <stdexcept>
#include <unordered_map>

namespace terra {
namespace service {
namespace {

using database = vic::vfs::db_repository;
using point = core::grid_point;
using diamond = core::grid_diamond;

struct grid_point_hash {
  std::size_t operator()(const point& id) const noexcept {
    std::uint64_t hash = UINT64_C(14695981039346656037);
    for (const auto component : id) {
      hash ^= static_cast<std::uint32_t>(component);
      hash *= UINT64_C(1099511628211);
    }
    return static_cast<std::size_t>(hash);
  }
};

bool in_bounds(const point& id) {
  return std::all_of(id.begin(), id.end(), [](core::grid_value value) {
    return value >= core::grid_coordinate_min && value <= core::grid_coordinate_max;
  });
}

std::vector<diamond> roots(bool planar) {
  if (planar) return {core::planar_root()};
  const auto globe = core::cylindrical_roots();
  return {globe.begin(), globe.end()};
}

template<class Visitor>
void visit_children(const diamond& parent, bool planar, const Visitor& visit) {
  for (std::size_t side = 0; side != 2; ++side) {
    // At the north/south and planar boundaries only one fragment exists.
    if (!in_bounds(parent.parent_id(side))) continue;
    for (std::size_t i = 0; i != 2; ++i) {
      const auto child = planar ? parent.planar_child_diamond(side, i)
                                : parent.cylindrical_child_diamond(side, i);
      if (child.is_valid() && in_bounds(child.id()) && child.id() != parent.id()) {
        visit(child, 2U * side + i);
      }
    }
  }
}

int trailing_zeroes(std::uint32_t coordinate) {
  if (coordinate == 0U) return 32;
  int bits = 0;
  while ((coordinate & 1U) == 0U) {
    coordinate >>= 1U;
    ++bits;
  }
  return bits;
}

// A diamond center is on a face of the cylindrical grid (or on the plane).
// Measured from the lower corner, even levels have odd/odd grid coordinates,
// odd levels have odd/even coordinates. The grid step halves every two levels.
// Derive the physical key level independently of reachability so a missing
// parent cannot hide deeper detail records from the inventory.
int detail_level(const point& id, bool planar) {
  constexpr int edge = core::grid_coordinate_max;
  constexpr int half = edge / 2;
  if (!in_bounds(id)) return -1;
  int u = id[0] + edge, v = id[1] + edge;
  if (planar) {
    if (id[2] != edge) return -1;
  } else {
    if (id[0] < -half || id[0] > half || id[2] < -half || id[2] > half) return -1;
    u = id[1] + edge;
    if (id[0] == -half || id[0] == half) v = id[2] + half;
    else if (id[2] == -half || id[2] == half) v = id[0] + half;
    else return -1;
  }
  const int a = trailing_zeroes(u), b = trailing_zeroes(v);
  const int bits = int(core::grid_subdivision_bits) - (planar ? 0 : 1);
  return 2 * (bits - std::min(a, b)) + (a != b ? 1 : 0);
}

struct detail_node {
  int level;
  int subtree_max = -1;
};
using detail_map = std::unordered_map<point, detail_node, grid_point_hash>;

int scan(const diamond& node, int level, bool planar, int maximum,
         detail_map& records, availability_summary& summary,
         root_availability_summary* root) {
  const auto found = records.find(node.id());
  if (found == records.end()) return -1;
  auto& entry = found->second;
  if (entry.level != level) throw std::runtime_error("inconsistent terrain key level");
  if (entry.subtree_max >= 0) return entry.subtree_max;

  // Shared children must have BOTH in-bounds parents. Reachability from a
  // single root alone does not prove the absence of any subtree.
  if (level != 0) {
    for (std::size_t side = 0; side != 2; ++side) {
      const auto key = node.parent_id(side);
      if (!in_bounds(key)) continue;
      const auto parent = records.find(key);
      if (parent == records.end() || parent->second.level != level - 1) {
        ++summary.missing_parent_count;
      }
    }
  }
  --summary.unreachable_count;
  // A detail at L refines its parent surface to L+1. A root alone provides L0.
  entry.subtree_max = std::min(maximum, level + 1);
  if (level < summary.max_detail_record_level) {
    visit_children(node, planar, [&](const diamond& child, std::size_t quadrant) {
      const int depth = scan(child, level + 1, planar, maximum, records, summary, nullptr);
      if (root && level + 1 < maximum) root->quad_max_levels[quadrant] = depth;
      entry.subtree_max = std::max(entry.subtree_max, depth);
    });
  }
  return entry.subtree_max;
}

void put32(std::vector<std::uint8_t>& bytes, std::size_t at, std::uint32_t value) {
  for (unsigned i = 0; i < 4; ++i) bytes[at + i] = std::uint8_t(value >> (8U * i));
}

}  // namespace

availability_summary build_availability_index(
    const core::dataset_metadata& metadata, const database& root_repository,
    const database& detail_repository, int maximum_level) {
  availability_summary summary;
  const bool planar = metadata.transform == core::coordinate_transform_kind::planar;
  const auto expected = roots(planar);
  std::set<point> actual;
  if (!root_repository.visit_records([&](const database::key_t& key,
                                          const std::uint8_t* data, std::uint32_t size) {
        return codec::verify_cbdam_height_record_patch(data, size, metadata.patch_dimension + 1) ==
                   codec::decode_status::ok && actual.insert(point{{key[0], key[1], key[2]}}).second;
      }) || actual.size() != expected.size()) {
    throw std::runtime_error("invalid or incomplete terrain root inventory");
  }
  summary.root_patch_count = actual.size();
  detail_map records;
  if (!detail_repository.visit_records([&](const database::key_t& key,
                                            const std::uint8_t* data, std::uint32_t size) {
        const point id{{key[0], key[1], key[2]}};
        const int level = detail_level(id, planar);
        if (level < 0 || level >= 40 ||
            codec::verify_cbdam_height_record_patch(data, size, metadata.patch_dimension) !=
                codec::decode_status::ok) return false;
        if (level > summary.max_detail_record_level) {
          summary.max_detail_record_level = level;
          summary.detail_counts_by_level.resize(level + 1U);
        }
        ++summary.detail_counts_by_level[level];
        return records.emplace(id, detail_node{level}).second;
      })) {
    throw std::runtime_error("invalid terrain detail inventory or database read failure");
  }
  summary.detail_patch_count = records.size();
  summary.unreachable_count = records.size();
  for (const auto& node : expected) {
    if (!actual.count(node.id())) throw std::runtime_error("missing required terrain root");
    root_availability_summary root;
    root.index = summary.roots.size();
    root.has_root = true;
    root.max_level = std::max(0, scan(node, 0, planar, maximum_level, records, summary, &root));
    summary.data_max_level = std::max(summary.data_max_level, root.max_level);
    summary.roots.push_back(root);
  }
  summary.prefix_closed = summary.unreachable_count == 0 && summary.missing_parent_count == 0;
  if (!summary.prefix_closed) {
    // Never publish a truncated bound, even to consumers ignoring prefix_closed.
    summary.data_max_level = -1;
    summary.roots.clear();
  }
  return summary;
}

std::string format_availability_json(const availability_summary& summary) {
  std::ostringstream output;
  output.imbue(std::locale::classic());
  const std::string level = summary.data_max_level < 0 ? "null" : std::to_string(summary.data_max_level);
  output << "{\n"
         << "    \"prefix_closed\": " << (summary.prefix_closed ? "true" : "false") << ",\n"
         << "    \"data_max_level\": " << level << ",\n"
         << "    \"max_reconstructable_level\": " << level << ",\n"
         << "    \"max_detail_record_level\": " << summary.max_detail_record_level << ",\n"
         << "    \"root_patch_count\": " << summary.root_patch_count << ",\n"
         << "    \"detail_patch_count\": " << summary.detail_patch_count << ",\n"
         << "    \"unreachable_count\": " << summary.unreachable_count << ",\n"
         << "    \"missing_parent_count\": " << summary.missing_parent_count << ",\n"
         << "    \"detail_counts_by_level\": [";
  for (std::size_t i = 0; i < summary.detail_counts_by_level.size(); ++i) {
    if (i) output << ", ";
    output << summary.detail_counts_by_level[i];
  }
  output << "],\n    \"roots\": [";
  for (const auto& root : summary.roots) {
    if (root.index) output << ',';
    output << "\n      {\"index\": " << root.index
           << ", \"has_root\": " << (root.has_root ? "true" : "false")
           << ", \"max_level\": " << root.max_level
           << ", \"quad_max_levels\": ["
           << root.quad_max_levels[0] << ", " << root.quad_max_levels[1] << ", "
           << root.quad_max_levels[2] << ", " << root.quad_max_levels[3] << "]}";
  }
  if (!summary.roots.empty()) output << "\n    ";
  output << "]\n  }";
  return output.str();
}

std::vector<std::uint8_t> build_bootstrap(
    const core::dataset_metadata& metadata, const database& root_repository,
    const database& detail_repository, int bootstrap_level) {
  if (bootstrap_level < 0 || bootstrap_level > 4) {
    throw std::runtime_error("invalid terrain bootstrap level");
  }
  std::vector<std::uint8_t> output{'T', 'B', 'T', '1', 0, 0, 0, 0};
  std::uint32_t count = 0;
  const auto append = [&](bool root, int level, const point& id) {
    const auto& repository = root ? root_repository : detail_repository;
    const database::key_t key(id[0], id[1], id[2]);
    const std::uint8_t* bytes = nullptr;
    std::uint32_t size = 0;
    const auto status = repository.lookup(key, bytes, size);
    const auto dimension = metadata.patch_dimension + (root ? 1U : 0U);
    if (status == database::read_status::error ||
        (root && status == database::read_status::missing) ||
        (status == database::read_status::found &&
         codec::verify_cbdam_height_record_patch(bytes, size, dimension) != codec::decode_status::ok)) {
      throw std::runtime_error("unreadable terrain bootstrap record");
    }
    if (++count > 4096U || output.size() + 18U + size > 4U * 1024U * 1024U) {
      throw std::runtime_error("terrain bootstrap exceeds transport limits");
    }
    const auto start = output.size();
    output.resize(start + 18U);
    output[start] = root ? 1U : 2U;
    output[start + 1] = static_cast<std::uint8_t>(level);
    for (std::size_t i = 0; i < 3; ++i) put32(output, start + 2 + i * 4, id[i]);
    put32(output, start + 14, size);
    if (size) output.insert(output.end(), bytes, bytes + size);
  };

  // Enumerate the complete shallow grid, including exact misses and the
  // detail at the root's own key. Never infer misses from a parent.
  const bool planar = metadata.transform == core::coordinate_transform_kind::planar;
  std::map<point, diamond> current;
  for (const auto& root : roots(planar)) {
    append(true, 0, root.id());
    current.emplace(root.id(), root);
  }
  for (int level = 0; level <= bootstrap_level; ++level) {
    std::map<point, diamond> next;
    for (const auto& entry : current) {
      append(false, level, entry.first);
      if (level < bootstrap_level) {
        visit_children(entry.second, planar, [&](const diamond& child, std::size_t) {
          next.emplace(child.id(), child);
        });
      }
    }
    current.swap(next);
  }
  put32(output, 4, count);
  return output;
}

}  // namespace service
}  // namespace terra
