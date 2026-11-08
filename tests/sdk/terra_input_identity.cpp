#include <terra/core/digest.hpp>
#include <terra/frame/lod.hpp>

#include <algorithm>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>

namespace {
void require(bool value, const char* message) { if (!value) throw std::runtime_error(message); }
std::string hex(const terra::core::digest256& digest) {
  const char* digits = "0123456789abcdef";
  std::string result;
  for (auto byte : digest) { result += digits[byte >> 4U]; result += digits[byte & 15U]; }
  return result;
}
void sha_vectors() {
  terra::core::sha256 digest;
  require(hex(digest.finish()) == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "empty SHA256");
  digest.append("a", 1U); digest.append("bc", 2U);
  require(hex(digest.finish()) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "streaming SHA256 abc");
  require(hex(digest.finish()) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "SHA256 finish mutated input");
  terra::core::sha256 padding;
  const std::string message="abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
  padding.append(message.data(),message.size());
  require(hex(padding.finish()) == "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1", "SHA256 two-block padding");
  terra::core::sha256 long_digest;
  const std::string block(1000U, 'a');
  for (unsigned i=0U; i<1000U; ++i) long_digest.append(block.data(), block.size());
  require(hex(long_digest.finish()) == "cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0", "SHA256 million-a");
}
void members() {
  using namespace terra::frame;
  const auto empty = terrain_membership({});
  require(empty.valid && !empty.count && hex(empty.digest) ==
      "5d9049d1dbf30f216952b6e7fdd2f10c1cd320d4fe73683c8e212670c73887d2", "empty canonical membership");
  const auto result = terrain_membership({{2U,{{-4,5,6}},1U},{0U,{{0,1,-2}},0U},{2U,{{-4,5,6}},1U}});
  // Independently encoded with Python struct.pack('<IiiiI') and hashlib.
  require(result.valid && result.count == 2U && hex(result.digest) ==
      "1fc85a6dfb73cdd85ced9f2fe3554548a841529e6af66ff4008a6f7660bfe109", "sorted unique membership encoding");
  const auto wide_fragment = terrain_membership({{0U,{{0,1,-2}},0xffffffffU}});
  require(wide_fragment.valid && hex(wide_fragment.digest) ==
      "804685e1d210c3fcc7596ab4bc3c7680d09bdce783b025cdb3d2c9135e05c098", "canonical fragment is not uint32");
}
void inputs() {
  using namespace terra::frame;
  cylindrical_lod_controller model;
  model.configure(6378000.0, 64U);
  globe_camera camera(6378000.0F, 960, 519, 0.52F);
  camera.set_distance(25000000.0);
  lod_resource_state resources;
  lod_update_budget budget;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.maximum_change_count = 0U;
  budget.maximum_priority_update_count = 65536U;
  const auto step = [&]() { return model.update_step(1.0F, camera.snapshot(), resources, budget); };
  const auto empty = step();
  require(empty.complete && empty.resource_input.valid && hex(empty.resource_input.digest) ==
      "9c0fedb141221225816b0bfa0f5842bd047e86442077a1ee855f2beec4537e1a", "empty consumed input encoding");
  require(empty.core_all.valid && empty.core_visible.valid, "missing core cut receipt");
  for (const auto& root : terra::core::cylindrical_roots()) resources.available_roots.push_back({0U,root.id()});
  resources.available_details.push_back(resources.available_roots[0]);
  resources.unavailable_details.push_back(resources.available_roots[1]);
  resources.height_ranges.push_back({resources.available_roots[0],0U,-0.0,12.25});
  ++resources.revision; ++resources.height_revision;
  const auto original = step();
  require(original.resource_input.valid && original.resource_input.roots == 8U &&
      original.resource_input.details == 1U && original.resource_input.unavailable == 1U &&
      original.resource_input.height_ranges == 1U, "actual input membership counts");
  resources.height_ranges[0].fragment = 1U; ++resources.height_revision;
  require(step().resource_input.digest != original.resource_input.digest, "fragment ownership was omitted from input identity");
  resources.height_ranges[0].fragment = 0U; ++resources.height_revision;
  require(step().resource_input.digest == original.resource_input.digest, "restoring fragment ownership changed canonical input");
  std::reverse(resources.available_roots.begin(),resources.available_roots.end());
  resources.available_details.push_back(resources.available_details.front());
  resources.height_ranges.push_back(resources.height_ranges.front());
  resources.height_ranges.back().minimum = 0.0;
  ++resources.revision; ++resources.height_revision;
  require(step().resource_input.digest == original.resource_input.digest,
      "ordering, duplicates or zero sign changed canonical identity");
  resources.available_details.push_back(resources.available_roots[0]);
  require(step().resource_input.digest == original.resource_input.digest,
      "receipt hashed ignored vectors instead of the consumed revision-cached index");
  ++resources.revision;
  auto changed = step();
  require(changed.resource_input.digest != original.resource_input.digest && changed.resource_input.details == 2U,
      "available detail content change was hidden");
  const auto cached_unavailable = resources.unavailable_details;
  resources.unavailable_details.push_back(resources.available_roots[0]);
  auto mixed_input = step();
  require(mixed_input.complete && !mixed_input.resource_input.valid &&
      mixed_input.resource_input.digest == terra::core::digest256{},
      "mixed cached/raw unavailable input produced a false identity");
  resources.unavailable_details = cached_unavailable;
  require(step().resource_input.valid && step().resource_input.digest == changed.resource_input.digest,
      "one inconsistent call poisoned the reusable indexed receipt");
  resources.unavailable_details.push_back(resources.unavailable_details.front());
  require(step().resource_input.valid && step().resource_input.digest == changed.resource_input.digest,
      "duplicate unavailable key changed input identity");
  resources.unavailable_details = cached_unavailable;
  resources.unavailable_details.push_back(resources.available_roots[0]);
  ++resources.revision;
  const auto consistent_unavailable = step();
  require(consistent_unavailable.resource_input.valid && consistent_unavailable.resource_input.unavailable == 2U,
      "revision update did not restore a consistent unavailable identity");
  std::reverse(resources.unavailable_details.begin(), resources.unavailable_details.end());
  require(step().resource_input.valid && step().resource_input.digest == consistent_unavailable.resource_input.digest,
      "reordered unavailable keys changed input identity");
  resources.unavailable_details.back() = resources.unavailable_details.front();
  require(!step().resource_input.valid, "duplicate key hid a missing cached unavailable key");
  resources.unavailable_details = cached_unavailable;
  ++resources.revision;
  changed = step();
  const auto previous = changed.resource_input.digest;
  resources.unavailable_details.clear(); ++resources.revision;
  changed = step();
  require(changed.resource_input.digest != previous && !changed.resource_input.unavailable, "unavailable change was hidden");
  const auto unavailable_changed = changed.resource_input.digest;
  resources.height_ranges.resize(1U); resources.height_ranges[0].maximum = 12.5; ++resources.height_revision;
  changed = step();
  require(changed.resource_input.digest != unavailable_changed, "height range change was hidden");
  const auto height_changed = changed.resource_input.digest;
  resources.available_roots.pop_back(); ++resources.revision;
  require(step().resource_input.digest != height_changed, "available root removal was hidden");
  resources.height_ranges.push_back(resources.height_ranges[0]);
  resources.height_ranges.back().maximum += 1.0; ++resources.height_revision;
  require(!step().resource_input.valid, "conflicting duplicate height range got a valid receipt");
  resources.height_ranges.resize(1U);
  resources.height_ranges[0].maximum = std::numeric_limits<double>::quiet_NaN(); ++resources.height_revision;
  const auto invalid = step();
  require(invalid.complete && !invalid.resource_input.valid, "invalid diagnostics changed selection success");
}
}  // namespace
int main() {
  try { sha_vectors(); members(); inputs(); std::cout << "input identity contracts passed\n"; return 0; }
  catch (const std::exception& error) { std::cerr << error.what() << '\n'; return 1; }
}
