#ifndef TERRA_SERVICE_AVAILABILITY_INDEX_HPP
#define TERRA_SERVICE_AVAILABILITY_INDEX_HPP

#include <terra/core/types.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace vic {
namespace vfs {
class db_repository;
}  // namespace vfs
}  // namespace vic

namespace terra {
namespace service {

struct root_availability_summary {
  std::size_t index = 0U;
  bool has_root = false;
  int max_level = -1;
  std::array<int, 4> quad_max_levels{{-1, -1, -1, -1}};
};

struct availability_summary {
  bool prefix_closed = false;
  int data_max_level = -1;
  int max_detail_record_level = -1;
  std::uint64_t root_patch_count = 0U;
  std::uint64_t detail_patch_count = 0U;
  std::uint64_t unreachable_count = 0U;
  std::uint64_t missing_parent_count = 0U;
  std::vector<std::uint64_t> detail_counts_by_level;
  std::vector<root_availability_summary> roots;
};

availability_summary build_availability_index(
    const core::dataset_metadata& metadata,
    const vic::vfs::db_repository& root_repository,
    const vic::vfs::db_repository& detail_repository,
    int maximum_level);

std::string format_availability_json(const availability_summary& summary);

std::vector<std::uint8_t> build_bootstrap(
    const core::dataset_metadata& metadata,
    const vic::vfs::db_repository& root_repository,
    const vic::vfs::db_repository& detail_repository,
    int bootstrap_level);

}  // namespace service
}  // namespace terra

#endif  // TERRA_SERVICE_AVAILABILITY_INDEX_HPP
