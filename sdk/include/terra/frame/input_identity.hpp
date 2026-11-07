#ifndef TERRA_FRAME_INPUT_IDENTITY_HPP
#define TERRA_FRAME_INPUT_IDENTITY_HPP

#include <terra/core/digest.hpp>
#include <terra/core/grid.hpp>

#include <cstdint>
#include <vector>

namespace terra {
namespace frame {

struct membership_receipt {
  bool valid = false;
  std::uint32_t count = 0U;
  core::digest256 digest{{}};
};

struct terrain_member {
  std::uint32_t level = 0U;
  core::grid_point id{{0, 0, 0}};
  std::uint32_t fragment = 0U;
};

// SHA256("terra.terrain-members.v1\0", count:u32LE, unique sorted members).
// A member is level:u32LE, i/j/k:i32LE, fragment:u32LE. Numeric tuple order.
// Temporary sorting storage is moved in; no membership or payload is retained.
membership_receipt terrain_membership(std::vector<terrain_member> members);

struct lod_input_receipt {
  bool valid = false;
  std::uint32_t roots = 0U, details = 0U, unavailable = 0U, height_ranges = 0U;
  core::digest256 digest{{}};
};

}  // namespace frame
}  // namespace terra
#endif
