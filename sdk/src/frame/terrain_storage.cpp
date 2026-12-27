#include <terra/frame/terrain_storage.hpp>
#include <terra/frame/height_query.hpp>

#include <algorithm>
#include <cmath>
#include <limits>
#include <map>
#include <set>
#include <utility>
#include <vector>

namespace terra {
namespace frame {
namespace {
using key_type = std::pair<std::size_t, core::grid_point>;
key_type key_of(const lod_detail_key& key) { return {key.level, key.id}; }
std::size_t child_fragment(const core::grid_diamond& child, const core::grid_point& parent) {
  return child.corner(1U) == parent ? 0U : 1U;
}
bool valid_side(const core::grid_diamond& diamond, std::size_t fragment) {
  const auto& point = diamond.corner(2U * fragment + 1U);
  return std::all_of(point.begin(), point.end(), [](core::grid_value value) {
    return value >= core::grid_coordinate_min && value <= core::grid_coordinate_max;
  });
}
terrain_storage_status convert(codec::hierarchy_status status) {
  return status == codec::hierarchy_status::ok ? terrain_storage_status::ok :
      status == codec::hierarchy_status::resource_limit ? terrain_storage_status::capacity : terrain_storage_status::invalid_record;
}
}  // namespace

struct terrain_storage::implementation {
  struct refined_child {
    std::uint64_t revision = 0U;
    core::grid_point id{{0, 0, 0}};
    std::uint8_t fragment = 0U;
  };
  struct node {
    core::grid_diamond diamond;
    record_storage::handle root, detail;
    height_storage::handle samples;
    bool confirmed_no_data = false, declared_terminal = false, inherited_no_data = false;
    bool detail_received = false;
    std::array<std::uint64_t, 2U> revisions{{0U, 0U}}, refined_revisions{{0U, 0U}};
    std::array<refined_child, 4U> children;
    std::array<std::uint32_t, 2U> data_levels{{0U, 0U}};
    std::array<double, 2U> data_spacing{{0.0, 0.0}};
    std::array<std::uint32_t, 2U> refined_data_levels{{0U, 0U}};
    std::array<double, 2U> minimum{{0.0, 0.0}}, maximum{{0.0, 0.0}};
    std::uint8_t refined_mask = 0U;
    bool no_data() const { return confirmed_no_data || inherited_no_data; }
    bool terminal() const { return declared_terminal || inherited_no_data; }
    bool has_fragment(std::size_t f) const { return samples && samples->has_fragment(f); }
  };
  std::uint32_t dimension;
  double height_scale, radius;
  core::bounds2d bounds;
  terrain_storage_limits limits;
  record_storage records;
  height_storage heights;
  record_storage::handle zero;
  std::map<key_type, node> nodes;
  std::set<key_type> changes;
  std::uint64_t revision = 0U;
  bool valid = false;

  implementation(std::uint32_t n, double scale, const terrain_storage_limits& capacity, double globe_radius, const core::bounds2d& extent)
      : dimension(n), height_scale(scale), radius(globe_radius), bounds(extent), limits(capacity),
        records(capacity.maximum_record_bytes), heights(capacity.maximum_height_bytes, capacity.compact_heights) {
    if (!n || n > codec::maximum_cbdam_patch_dimension || (n & (n - 1U)) || !std::isfinite(radius) || radius < 0.0 ||
        !std::isfinite(scale) || scale <= 0.0 || scale > std::numeric_limits<double>::max() / 2147483648.0 ||
        capacity.maximum_nodes < 8U || capacity.maximum_nodes > std::numeric_limits<std::size_t>::max() / 2U ||
        capacity.maximum_record_bytes < std::size_t(n + 1U) * (n + 1U) * sizeof(std::int32_t) ||
        capacity.maximum_height_bytes < 16U * height_storage::fragment_bytes(n)) return;
    if (radius == 0.0) {
      const auto root = core::planar_root(); nodes[{0U, root.id()}].diamond = root;
    } else for (const auto& root : core::cylindrical_roots()) nodes[{0U, root.id()}].diamond = root;
    valid = true;
  }

  double spacing(const node& value, std::size_t fragment) const {
    return height_sample_spacing(value.diamond, fragment, dimension, radius > 0.0, bounds, radius);
  }
  core::grid_diamond child_of(const core::grid_diamond& diamond, std::size_t side, std::size_t index) const {
    return radius > 0.0 ? diamond.cylindrical_child_diamond(side, index) : diamond.planar_child_diamond(side, index);
  }

  void set_diamond(const key_type& key, node& value, const core::grid_diamond& diamond) {
    bool changed = false;
    if (value.refined_mask) for (std::size_t i = 0U; i < 4U; ++i) {
      if (value.diamond.corner(i) != diamond.corner(i)) { changed = true; break; }
    }
    if (changed) for (std::size_t f = 0U; f < 2U; ++f) if (value.refined_mask & (1U << f)) {
      for (std::size_t c = 0U; c < 2U; ++c) {
        const auto child = child_of(diamond, f, c);
        auto& receipt = value.children[2U * f + c];
        receipt.id = child.id();
        receipt.fragment = static_cast<std::uint8_t>(child_fragment(child, key.second));
      }
    }
    value.diamond = diamond;
  }

  bool admit_changes(const key_type* keys, std::size_t count) const {
    std::size_t added = 0U;
    for (std::size_t i = 0U; i < count; ++i) {
      bool duplicate = changes.count(keys[i]) != 0U;
      for (std::size_t j = 0U; j < i; ++j) duplicate = duplicate || keys[j] == keys[i];
      if (!duplicate) ++added;
    }
    return added <= 2U * limits.maximum_nodes - changes.size();
  }

  bool detail_ready(const key_type& key, const node& value) const {
    if (!value.samples || !value.refined_mask || value.refined_mask != value.samples->value().fragment_mask ||
        value.refined_revisions != value.revisions || value.refined_data_levels != value.data_levels) return false;
    for (std::size_t f = 0U; f < 2U; ++f)
      if (valid_side(value.diamond, f) && !value.has_fragment(f)) return false;
    for (std::size_t f = 0U; f < 2U; ++f) if (value.has_fragment(f)) {
      for (std::size_t c = 0U; c < 2U; ++c) {
        // Reconstruction records where it wrote the fragment. Validation
        // still observes the current child and its height revision.
        const auto& child = value.children[2U * f + c];
        const auto found = nodes.find({key.first + 1U, child.id});
        if (found == nodes.end() || !found->second.has_fragment(child.fragment) ||
            found->second.revisions[child.fragment] != child.revision) return false;
      }
    }
    return true;
  }

  void measure(const key_type& key, node& value, std::size_t fragment) {
    double minimum = std::numeric_limits<double>::infinity(), maximum = -minimum;
    const auto& heights = value.samples->value().fragments[fragment];
    for (std::size_t i = 0; i < heights.sample_count(); ++i) {
      const double metres = heights.sample(i) * height_scale;
      minimum = std::min(minimum, metres); maximum = std::max(maximum, metres);
    }
    value.minimum[fragment] = minimum; value.maximum[fragment] = maximum;
    value.revisions[fragment] = ++revision;
    changes.insert(key);
  }

  void inherit_absence(const key_type& key, node& value) {
    if (key.first == 0U) return;
    bool absent = true;
    for (std::size_t f = 0U; f < 2U; ++f) if (valid_side(value.diamond, f)) {
      const auto parent = nodes.find({key.first - 1U, value.diamond.parent_id(f)});
      absent = absent && parent != nodes.end() && parent->second.terminal();
    }
    // Immutable source content: a proved absence survives cache eviction of
    // its parents. A dataset/content change requires a new storage instance.
    value.inherited_no_data = value.inherited_no_data || (absent && !value.detail_received);
  }
};

terrain_storage::terrain_storage(std::uint32_t dimension, double scale, const terrain_storage_limits& limits, double radius,
    const core::bounds2d& bounds)
    : implementation_(new implementation(dimension, scale, limits, radius, bounds)) {}
terrain_storage::~terrain_storage() = default;
bool terrain_storage::configured() const { return implementation_->valid; }

terrain_storage_status terrain_storage::observe(const lod_patch& patch) {
  auto& state = *implementation_;
  if (!state.valid || patch.level > 40U) return terrain_storage_status::invalid_argument;
  const core::grid_diamond diamond(patch.corners[0U], patch.corners[1U], patch.corners[2U], patch.corners[3U]);
  if (!diamond.is_valid() || diamond.id() != patch.id) return terrain_storage_status::invalid_argument;
  const key_type key(patch.level, patch.id);
  const auto found = state.nodes.find(key);
  if (found != state.nodes.end()) {
    for (std::size_t c = 0U; c < 4U; ++c)
      if (found->second.diamond.corner(c) != diamond.corner(c)) return terrain_storage_status::invalid_argument;
    return terrain_storage_status::ok;
  }
  if (!patch.level) return terrain_storage_status::invalid_argument;
  if (state.nodes.size() == state.limits.maximum_nodes) return terrain_storage_status::capacity;
  auto& entry = state.nodes[key]; entry.diamond = diamond;
  state.inherit_absence(key, entry);
  return terrain_storage_status::ok;
}

terrain_storage_status terrain_storage::submit(lod_record_kind kind, const lod_detail_key& key,
                                               const std::uint8_t* data, std::size_t bytes) {
  auto& state = *implementation_;
  const auto found = state.nodes.find(key_of(key));
  if (!state.valid || found == state.nodes.end() ||
      (kind != lod_record_kind::root && kind != lod_record_kind::detail) ||
      (kind == lod_record_kind::root && key.level != 0U)) return terrain_storage_status::invalid_argument;
  auto& entry = found->second;
  if (kind == lod_record_kind::detail && entry.no_data()) return terrain_storage_status::invalid_record;
  auto& record = kind == lod_record_kind::root ? entry.root : entry.detail;
  const auto n = state.dimension + (kind == lod_record_kind::root ? 1U : 0U);
  const auto result = record ? codec::verify_cbdam_height_record_patch(data, bytes, n)
                             : state.records.decode(data, bytes, n, record);
  if (kind == lod_record_kind::detail && result == codec::decode_status::ok) entry.detail_received = true;
  return result == codec::decode_status::ok ? terrain_storage_status::ok :
      result == codec::decode_status::resource_limit ? terrain_storage_status::capacity : terrain_storage_status::invalid_record;
}

terrain_storage_status terrain_storage::confirm_no_data(const lod_detail_key& key, bool descendant_termination) {
  auto& state = *implementation_;
  const auto found = state.nodes.find(key_of(key));
  if (!state.valid || found == state.nodes.end()) return terrain_storage_status::invalid_argument;
  if (found->second.detail_received) return terrain_storage_status::invalid_record;
  if (descendant_termination) {
    for (std::size_t f = 0U; f < 2U; ++f) for (std::size_t c = 0U; c < 2U; ++c) {
      const auto child = state.child_of(found->second.diamond, f, c);
      const auto child_node = state.nodes.find({key.level + 1U, child.id()});
      if (child_node == state.nodes.end() || !child_node->second.detail_received) continue;
      bool would_terminate = true;
      for (std::size_t side = 0U; side < 2U; ++side) if (valid_side(child, side)) {
        const auto parent_id = child.parent_id(side);
        const auto other = state.nodes.find({key.level, parent_id});
        would_terminate = would_terminate && (parent_id == key.id || (other != state.nodes.end() && other->second.terminal()));
      }
      if (would_terminate) return terrain_storage_status::invalid_record;
    }
  }
  found->second.confirmed_no_data = true;
  found->second.declared_terminal = found->second.declared_terminal || descendant_termination;
  // A child observed before the second parent's confirmation may now have a
  // complete absence proof. Propagate through already-observed descendants.
  if (found->second.terminal()) {
    std::vector<key_type> queue;
    queue.push_back(found->first);
    for (std::size_t head = 0U; head < queue.size(); ++head) {
      const auto current_key = queue[head];
      const auto current = state.nodes.find(current_key);
      if (current == state.nodes.end() || !current->second.terminal()) continue;
      for (std::size_t f = 0U; f < 2U; ++f) for (std::size_t c = 0U; c < 2U; ++c) {
        const auto child = state.child_of(current->second.diamond, f, c);
        const key_type child_key(current_key.first + 1U, child.id());
        const auto child_node = state.nodes.find(child_key);
        if (child_node == state.nodes.end()) continue;
        const bool was_inherited = child_node->second.inherited_no_data;
        state.inherit_absence(child_key, child_node->second);
        if (!was_inherited && child_node->second.inherited_no_data) {
          if (state.admit_changes(&child_key, 1U)) state.changes.insert(child_key);
          queue.push_back(child_key);
        }
      }
    }
  }
  return terrain_storage_status::ok;
}

terrain_input_state terrain_storage::input_state(lod_record_kind kind, const lod_detail_key& key) const {
  const auto& state = *implementation_;
  const auto found = state.nodes.find(key_of(key));
  if (!state.valid || found == state.nodes.end()) return terrain_input_state::missing;
  const auto& entry = found->second;
  if (kind == lod_record_kind::root && !key.level) {
    if (entry.samples) return terrain_input_state::ready;
    if (entry.root) return terrain_input_state::present;
  } else if (kind == lod_record_kind::detail) {
    if (state.detail_ready(found->first, entry)) return terrain_input_state::ready;
    if (entry.detail || entry.no_data()) return terrain_input_state::present;
  }
  return terrain_input_state::missing;
}

bool terrain_storage::has_input(lod_record_kind kind, const lod_detail_key& key) const {
  return input_state(kind, key) != terrain_input_state::missing;
}

bool terrain_storage::ready(lod_record_kind kind, const lod_detail_key& key) const {
  return input_state(kind, key) == terrain_input_state::ready;
}

terrain_storage_status terrain_storage::reconstruct(lod_record_kind kind, const lod_detail_key& key, bool& built) {
  built = false;
  auto& state = *implementation_;
  const auto found = state.nodes.find(key_of(key));
  if (!state.valid || found == state.nodes.end() ||
      (kind != lod_record_kind::root && kind != lod_record_kind::detail) ||
      (kind == lod_record_kind::root && key.level != 0U)) return terrain_storage_status::invalid_argument;
  auto& parent = found->second;
  if (kind == lod_record_kind::root) {
    if (parent.samples) return terrain_storage_status::ok;
    if (!parent.root) return terrain_storage_status::waiting;
    if (!state.admit_changes(&found->first, 1U)) return terrain_storage_status::capacity;
    const auto status = state.heights.root(parent.root->value(), parent.samples);
    if (status != codec::hierarchy_status::ok) return convert(status);
    for (std::size_t f = 0U; f < 2U; ++f) {
      state.measure(found->first, parent, f);
      parent.data_spacing[f] = state.spacing(parent, f);
    }
    built = true;
    return terrain_storage_status::ok;
  }
  if (state.detail_ready(found->first, parent)) return terrain_storage_status::ok;
  if (!parent.samples || (!parent.detail && !parent.no_data())) return terrain_storage_status::waiting;
  for (std::size_t f = 0U; f < 2U; ++f)
    if (valid_side(parent.diamond, f) && !parent.has_fragment(f)) return terrain_storage_status::waiting;
  if (key.level >= 40U) return terrain_storage_status::invalid_argument;
  if (parent.no_data() && !state.zero) {
    const auto status = state.records.zero(state.dimension, state.zero);
    if (status != codec::decode_status::ok) return terrain_storage_status::capacity;
  }
  struct child_target { key_type key; core::grid_diamond diamond; std::size_t side = 0U; bool present = false; };
  std::array<child_target, 4U> targets;
  std::array<key_type, 5U> changed_keys;
  changed_keys[0U] = found->first;
  std::size_t changed_count = 1U;
  std::size_t missing_nodes = 0U, copied = 0U;
  for (std::size_t f = 0U; f < 2U; ++f) if (parent.has_fragment(f)) {
    for (std::size_t c = 0U; c < 2U; ++c) {
      auto& target = targets[2U * f + c];
      target.present = true;
      target.diamond = state.child_of(parent.diamond, f, c);
      target.key = {key.level + 1U, target.diamond.id()};
      changed_keys[changed_count++] = target.key;
      target.side = child_fragment(target.diamond, key.id);
      const auto child = state.nodes.find(target.key);
      if (child == state.nodes.end()) ++missing_nodes;
      else copied += height_storage::copy_bytes(child->second.samples, target.side);
    }
  }
  if (missing_nodes > state.limits.maximum_nodes - state.nodes.size() ||
      !state.admit_changes(changed_keys.data(), changed_count)) return terrain_storage_status::capacity;
  height_storage::refinement production;
  const auto result = state.heights.refine(parent.samples->value(),
      parent.no_data() ? state.zero->value() : parent.detail->value(), copied, production);
  if (result != codec::hierarchy_status::ok) return convert(result);
  for (std::size_t i = 0U; i < targets.size(); ++i) if (targets[i].present) {
    auto& target = targets[i];
    auto& child = state.nodes[target.key];
    state.set_diamond(target.key, child, target.diamond);
    const auto& incoming = production.value().children[i];
    const bool changed = !child.has_fragment(target.side) ||
        !child.samples->value().fragments[target.side].same_samples(incoming);
    if (changed) {
      if (!state.heights.replace(child.samples, target.side, production, i)) return terrain_storage_status::invalid_record;
      state.measure(target.key, child, target.side);
    }
    child.data_levels[target.side] = parent.no_data() ? parent.data_levels[i / 2U] : static_cast<std::uint32_t>(key.level + 1U);
    child.data_spacing[target.side] = parent.no_data() ? parent.data_spacing[i / 2U] : state.spacing(child, target.side);
    state.inherit_absence(target.key, child);
    parent.children[i] = {child.revisions[target.side], target.key.second, static_cast<std::uint8_t>(target.side)};
    state.changes.insert(target.key);
  }
  parent.refined_mask = parent.samples->value().fragment_mask;
  parent.refined_revisions = parent.revisions;
  parent.refined_data_levels = parent.data_levels;
  state.changes.insert(found->first);
  built = true;
  return terrain_storage_status::ok;
}

bool terrain_storage::read_height(const lod_detail_key& key, terrain_height_view& output) const {
  const auto found = implementation_->nodes.find(key_of(key));
  if (found == implementation_->nodes.end() || !found->second.samples) return false;
  const auto& value = found->second;
  output.samples = value.samples; output.diamond = value.diamond;
  output.revisions = value.revisions; output.data_levels = value.data_levels; output.data_spacing = value.data_spacing;
  output.minimum = value.minimum; output.maximum = value.maximum;
  return true;
}

std::size_t terrain_storage::read_changes(terrain_storage_change* output, std::size_t capacity) {
  auto& state = *implementation_;
  if (!output) return 0U;
  std::size_t written = 0U;
  while (written < capacity && !state.changes.empty()) {
    const auto key = *state.changes.begin(); state.changes.erase(state.changes.begin());
    auto& change = output[written++]; change = terrain_storage_change();
    change.key = {key.first, key.second};
    for (std::uint32_t f = 0U; f < 2U; ++f) { change.ranges[f].key = change.key; change.ranges[f].fragment = f; }
    const auto found = state.nodes.find(key);
    if (found == state.nodes.end()) continue;
    const auto& value = found->second;
    change.root_ready = key.first == 0U && value.samples;
    change.detail_ready = state.detail_ready(key, value);
    change.fragment_mask = value.samples ? value.samples->value().fragment_mask : 0U;
    for (std::uint32_t f = 0U; f < 2U; ++f)
      change.ranges[f] = {change.key, f, value.minimum[f], value.maximum[f]};
  }
  return written;
}

std::size_t terrain_storage::pending_change_count() const { return implementation_->changes.size(); }

bool terrain_storage::erase_record(lod_record_kind kind, const lod_detail_key& key) {
  const auto found = implementation_->nodes.find(key_of(key));
  if (found == implementation_->nodes.end()) return false;
  if (kind == lod_record_kind::root && !key.level) found->second.root.reset();
  else if (kind == lod_record_kind::detail) found->second.detail.reset();
  else return false;
  return true;
}

bool terrain_storage::erase_node(const lod_detail_key& key) {
  auto& state = *implementation_;
  const auto found = state.nodes.find(key_of(key));
  if (!key.level || found == state.nodes.end()) return false;
  std::array<key_type, 3U> changed_keys;
  std::size_t changed_count = 1U;
  changed_keys[0U] = found->first;
  for (std::size_t f = 0U; f < 2U; ++f) if (valid_side(found->second.diamond, f)) {
    const key_type parent(key.level - 1U, found->second.diamond.parent_id(f));
    if (state.nodes.count(parent)) changed_keys[changed_count++] = parent;
  }
  if (!state.admit_changes(changed_keys.data(), changed_count)) return false;
  for (std::size_t i = 0U; i < changed_count; ++i) state.changes.insert(changed_keys[i]);
  state.nodes.erase(found); state.changes.insert(key_of(key));
  return true;
}

bool terrain_storage::next_height_node(lod_detail_key& cursor, core::grid_diamond& diamond) const {
  // Store a key across calls so removal of the current entry cannot invalidate
  // the next lookup. A skipped root or empty entry still consumes one probe.
  const auto& nodes = implementation_->nodes;
  auto it = nodes.upper_bound(key_of(cursor));
  if (it == nodes.end()) it = nodes.begin();
  if (it == nodes.end()) return false;
  cursor = {it->first.first, it->first.second};
  if (!cursor.level || !it->second.samples) return false;
  diamond = it->second.diamond;
  return true;
}

terrain_storage_stats terrain_storage::stats() const {
  const auto& state = *implementation_;
  return {state.nodes.size(), state.records.resident_bytes(), state.heights.resident_bytes(),
      state.records.work_bytes() + state.heights.work_bytes(), state.records.peak_bytes(), state.heights.peak_bytes()};
}

}  // namespace frame
}  // namespace terra
