#include <terra/frame/input_identity.hpp>

#include <algorithm>
#include <limits>

namespace terra {
namespace frame {
membership_receipt terrain_membership(std::vector<terrain_member> members) {
  membership_receipt receipt;
  const auto less = [](const terrain_member& a, const terrain_member& b) {
    return a.level != b.level ? a.level < b.level : a.id != b.id ? a.id < b.id : a.fragment < b.fragment;
  };
  std::sort(members.begin(), members.end(), less);
  members.erase(std::unique(members.begin(), members.end(), [](const terrain_member& a, const terrain_member& b) {
    return a.level == b.level && a.id == b.id && a.fragment == b.fragment;
  }), members.end());
  if (members.size() > std::numeric_limits<std::uint32_t>::max()) return receipt;
  core::sha256 digest;
  const char domain[] = "terra.terrain-members.v1";
  digest.append(domain, sizeof(domain));
  digest.uint32_le(static_cast<std::uint32_t>(members.size()));
  for (const auto& member : members) {
    digest.uint32_le(member.level);
    for (auto value : member.id) digest.uint32_le(static_cast<std::uint32_t>(value));
    digest.uint32_le(member.fragment);
  }
  receipt.valid = true;
  receipt.count = static_cast<std::uint32_t>(members.size());
  receipt.digest = digest.finish();
  return receipt;
}
}  // namespace frame
}  // namespace terra
