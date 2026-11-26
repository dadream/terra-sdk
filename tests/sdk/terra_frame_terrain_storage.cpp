#include <terra/frame/terrain_storage.hpp>

#include <array>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <vector>

namespace {
using namespace terra::frame;
using status = terrain_storage_status;
void require(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}
std::vector<std::uint8_t> read(const char* path) {
  std::ifstream input(path, std::ios::binary);
  require(input.good(), "cannot read CBDAM fixture");
  return std::vector<std::uint8_t>(std::istreambuf_iterator<char>(input), {});
}
lod_detail_key root_key(const terra::core::grid_diamond& root) { return {0U, root.id()}; }
std::size_t side(const terra::core::grid_diamond& child, const terra::core::grid_point& parent) {
  return child.corner(1U) == parent ? 0U : 1U;
}
void reconstruct(terrain_storage& storage, lod_record_kind kind, const lod_detail_key& key) {
  bool built = false;
  require(storage.reconstruct(kind, key, built) == status::ok && built, "expected one successful height build");
  require(storage.stats().work_bytes == 0U, "height operation retained scratch");
  require(storage.reconstruct(kind, key, built) == status::ok && !built, "unchanged input rebuilt heights");
}
}  // namespace

int main(int argc, char** argv) {
  require(argc == 3, "expected root and detail record fixtures");
  const auto root_bytes = read(argv[1]), detail_bytes = read(argv[2]);
  const auto roots = terra::core::cylindrical_roots();
  const auto first_key = root_key(roots[0U]);
  const auto child = roots[0U].cylindrical_child_diamond(0U, 0U);
  const lod_detail_key child_key{1U, child.id()};
  const auto first_side = side(child, first_key.id);
  const auto fragment_bytes = height_storage::fragment_bytes(64U);
  std::size_t neighbour = roots.size(), neighbour_fragment = 0U, neighbour_child = 0U;
  for (std::size_t r = 1U; r < roots.size(); ++r) for (std::size_t f = 0U; f < 2U; ++f)
    for (std::size_t c = 0U; c < 2U; ++c) if (roots[r].cylindrical_child_diamond(f, c).id() == child.id()) {
      neighbour = r; neighbour_fragment = f; neighbour_child = c;
    }
  require(neighbour < roots.size(), "fixture has no shared child");
  const auto neighbour_key = root_key(roots[neighbour]);
  terra::codec::height_patch root_record, detail_record;
  require(terra::codec::decode_cbdam_height_record_patch(root_bytes.data(), root_bytes.size(), 65U, root_record) ==
      terra::codec::decode_status::ok, "independent root decode failed");
  require(terra::codec::decode_cbdam_height_record_patch(detail_bytes.data(), detail_bytes.size(), 64U, detail_record) ==
      terra::codec::decode_status::ok, "independent detail decode failed");
  terra::codec::height_diamond reference_root;
  terra::codec::height_refinement reference_children;
  require(terra::codec::make_cbdam_root_height(root_record, reference_root) == terra::codec::hierarchy_status::ok &&
      terra::codec::refine_cbdam_height(reference_root, detail_record, reference_children) == terra::codec::hierarchy_status::ok,
      "independent reconstruction failed");
  terrain_storage_limits limits;
  terrain_storage storage(64U, 0.01, limits);
  require(storage.configured(), "storage configuration failed");
  for (const auto key : {first_key, neighbour_key}) {
    require(storage.submit(lod_record_kind::root, key, root_bytes.data(), root_bytes.size()) == status::ok, "root input failed");
    reconstruct(storage, lod_record_kind::root, key);
    require(storage.submit(lod_record_kind::detail, key, detail_bytes.data(), detail_bytes.size()) == status::ok, "detail input failed");
    if (key.id == first_key.id) reconstruct(storage, lod_record_kind::detail, key);
  }
  terrain_height_view old_child;
  require(storage.read_height(child_key, old_child) && old_child.samples->has_fragment(first_side) &&
      !old_child.samples->has_fragment(1U - first_side), "first parent did not produce one child side");
  require(old_child.samples->value().fragments[first_side].values == reference_children.children[0U].values,
      "cached child differs from independent CBDAM refinement");
  const auto old_mask = old_child.samples->value().fragment_mask;
  reconstruct(storage, lod_record_kind::detail, neighbour_key);
  terrain_height_view fresh_child;
  require(storage.read_height(child_key, fresh_child) && fresh_child.samples->value().fragment_mask == 3U,
      "second parent did not complete the shared child");
  require(old_child.samples->value().fragment_mask == old_mask &&
      old_child.samples->value().fragments[first_side].values == reference_children.children[0U].values,
      "second-parent arrival mutated a leased height input");
  require(fresh_child.samples->value().fragments[1U - first_side].values ==
      reference_children.children[2U * neighbour_fragment + neighbour_child].values, "opposite side used the wrong parent");
  auto bytes = storage.stats().height_bytes;
  require(storage.erase_node(child_key) && storage.stats().height_bytes == bytes, "eviction refunded leased heights");
  fresh_child.samples.reset();
  require(storage.stats().height_bytes == bytes - 2U * fragment_bytes, "final full-child lease did not refund physical payload");
  old_child.samples.reset();
  require(storage.stats().height_bytes == bytes - 3U * fragment_bytes, "old partial-child lease did not refund payload");
  require(!storage.has_input(lod_record_kind::detail, child_key), "evicted child remained available");
  reconstruct(storage, lod_record_kind::detail, first_key);
  reconstruct(storage, lod_record_kind::detail, neighbour_key);
  require(!storage.erase_node(first_key), "root coverage was evicted");
  require(storage.erase_record(lod_record_kind::detail, first_key) &&
      storage.has_input(lod_record_kind::detail, first_key), "raw-record eviction lost usable reconstructed children");
  require(storage.confirm_no_data(first_key) == status::invalid_record, "known data was later reclassified as absent");
  std::array<terrain_storage_change, 1U> updates;
  std::size_t changes = 0U;
  while (storage.read_changes(updates.data(), updates.size())) {
    require(++changes <= storage.stats().nodes + 1U, "changes were not coalesced");
    for (std::uint32_t f = 0U; f < 2U; ++f) if (updates[0U].fragment_mask & (1U << f))
      require(updates[0U].ranges[f].minimum <= updates[0U].ranges[f].maximum, "invalid reconstructed height range");
  }
  require(changes > 4U, "storage omitted incremental changes");
  // Confirmed local absence permits only this refinement. Deeper inheritance
  // requires the source's separate termination guarantee on both parents.
  terrain_storage absent(64U, 0.01, limits);
  require(absent.submit(lod_record_kind::root, first_key, root_bytes.data(), root_bytes.size()) == status::ok,
      "absence fixture root failed");
  reconstruct(absent, lod_record_kind::root, first_key);
  require(absent.confirm_no_data(first_key) == status::ok, "confirmed local absence rejected");
  reconstruct(absent, lod_record_kind::detail, first_key);
  terrain_height_view coarse, procedural;
  require(absent.read_height(first_key, coarse) && absent.read_height(child_key, procedural) &&
      coarse.data_spacing[0U] > 0.0 && procedural.data_spacing[first_side] == coarse.data_spacing[0U] &&
      old_child.data_spacing[first_side] < procedural.data_spacing[first_side], "procedural subdivision invented source resolution");
  require(!absent.has_input(lod_record_kind::detail, child_key), "local absence silently flattened unknown descendants");
  require(absent.confirm_no_data(first_key, true) == status::ok && !absent.has_input(lod_record_kind::detail, child_key),
      "one terminating parent erased the other parent's unknown data");
  require(absent.confirm_no_data(neighbour_key, true) == status::ok && absent.has_input(lod_record_kind::detail, child_key),
      "two declared terminating parents did not propagate absence");
  require(absent.submit(lod_record_kind::detail, child_key, detail_bytes.data(), detail_bytes.size()) == status::invalid_record,
      "contradictory data replaced a proven terminal region");
  // All permanent roots fit exactly; a refinement cannot borrow future release
  // credit or mutate the cache before its full codec peak is admitted.
  limits.maximum_height_bytes = 16U * fragment_bytes;
  terrain_storage bounded(64U, 0.01, limits);
  for (const auto& root : roots) {
    const auto key = root_key(root);
    require(bounded.submit(lod_record_kind::root, key, root_bytes.data(), root_bytes.size()) == status::ok, "bounded root input failed");
    reconstruct(bounded, lod_record_kind::root, key);
  }
  require(bounded.submit(lod_record_kind::detail, first_key, detail_bytes.data(), detail_bytes.size()) == status::ok, "bounded detail input failed");
  bool built = true;
  require(bounded.reconstruct(lod_record_kind::detail, first_key, built) == status::capacity && !built &&
      bounded.stats().nodes == 8U && bounded.stats().height_bytes == limits.maximum_height_bytes &&
      bounded.stats().work_bytes == 0U, "capacity refusal modified resident geometry or retained scratch");
  return 0;
}
