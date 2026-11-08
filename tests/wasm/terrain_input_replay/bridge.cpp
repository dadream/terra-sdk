// Private fixed-input diagnostic. Ordinary entry points execute the original
// implementation. Armed contexts substitute only the LOD metadata at entry;
// record/height production, capacities, mesh publication and receipts stay real.
#define terra_update replay_original_update
#define terra_update_step replay_original_update_step
#define terra_prepare_mesh_frame replay_original_prepare_mesh_frame
#define terra_advance_terrain replay_original_advance_terrain
#define terra_destroy replay_original_destroy
#define terra_load_terrain_manifest replay_original_load_manifest
#include "../../../sdk/src/c_api/terra.cpp"
#undef terra_update
#undef terra_update_step
#undef terra_prepare_mesh_frame
#undef terra_advance_terrain
#undef terra_destroy
#undef terra_load_terrain_manifest

namespace {
struct replay_state {
  terra::core::digest256 expected{};
  std::uint32_t entries = 0U, selections = 0U, checks = 0U, drift = 0U, bytes = 0U;
  std::uint64_t selection_floor = 0U;
  bool check_after = false;
};
std::map<terra_context*, replay_state> replays;
constexpr std::uint32_t maximum_records = 16384U;

terra::core::digest256 input_digest(const terra::frame::lod_resource_state& input) {
  terra::core::sha256 hash;
  const char domain[] = "terra.lod-input.v2";
  hash.append(domain, sizeof(domain));
  const auto key = [&](const terra::frame::lod_detail_key& k) {
    hash.uint32_le(static_cast<std::uint32_t>(k.level));
    for (auto value : k.id) hash.uint32_le(static_cast<std::uint32_t>(value));
  };
  const auto section = [&](std::uint32_t tag, const std::vector<terra::frame::lod_detail_key>& rows) {
    hash.uint32_le(tag); hash.uint32_le(static_cast<std::uint32_t>(rows.size()));
    for (const auto& row : rows) key(row);
  };
  section(1U, input.available_roots); section(2U, input.available_details); section(3U, input.unavailable_details);
  hash.uint32_le(4U); hash.uint32_le(static_cast<std::uint32_t>(input.height_ranges.size()));
  for (const auto& row : input.height_ranges) {
    key(row.key); hash.uint32_le(row.fragment); hash.float64_le(row.minimum); hash.float64_le(row.maximum);
  }
  return hash.finish();
}

bool replay_before(terra_context* context, bool incremental) {
  auto found = replays.find(context);
  if (found == replays.end()) return true;
  auto& state = found->second;
  ++state.entries;
  state.check_after = false;
  if (context->terrain_work) return true; // continuation consumes its original cut
  ++state.selections; ++state.checks;
  if (input_digest(context->terrain_resources) != state.expected) {++state.drift; return false;}
  state.check_after = true;
  // Preserve actual producer revisions. The supplied metadata is immutable;
  // making its revision current skips only the normal live-cache refresh.
  context->terrain_resources.revision = context->record_revision +
      (context->incremental_updates != incremental ? 1U : 0U);
  context->terrain_resources.height_revision = context->height_revision;
  return true;
}

terra_status replay_after(terra_context* context, terra_status status) {
  auto found = replays.find(context);
  if (found == replays.end() || !found->second.check_after) return status;
  auto& state = found->second; state.check_after = false; ++state.checks;
  if (input_digest(context->terrain_resources) != state.expected) {
    ++state.drift; return fail(context,TERRA_STATUS_INVALID_STATE,"private replay metadata drift");
  }
  return status;
}

bool key_less(const terra::frame::lod_detail_key& a, const terra::frame::lod_detail_key& b) {
  return a.level != b.level ? a.level < b.level : a.id < b.id;
}
bool range_less(const terra::frame::lod_height_range& a, const terra::frame::lod_height_range& b) {
  return key_less(a.key, b.key) || (!key_less(b.key, a.key) && a.fragment < b.fragment);
}
}

extern "C" {
// Owned, bounded numeric fragment evidence. This reads production samples and
// provenance; it does not reconstruct, retain or install any height resource.
// Header152 + count*i32LE, with the same consumed-operation identity as capture.
std::uint32_t test_input_height_fragment(terra_context* context, std::uint32_t level,
    std::int32_t i, std::int32_t j, std::int32_t k, std::uint32_t fragment,
    std::uint8_t* out, std::uint32_t capacity) {
  if (!context || !context->manifest_loaded || !context->selection_call_id || fragment > 1U) return 0U;
  const terra_patch_key_v1 key{level,i,j,k};
  const auto found = context->heights.find(key);
  if (found == context->heights.end() || !found->second.has_fragment(fragment)) return 0U;
  const auto& height = found->second;
  const auto& block = height.samples->value();
  const auto& values = block.fragments[fragment].values;
  if (values.empty() || values.size() > 65536U) return 0U;
  const auto bytes = static_cast<std::uint32_t>(152U + 4U * values.size());
  if (!out || capacity < bytes) return bytes;
  double minimum = std::numeric_limits<double>::infinity(), maximum = -minimum;
  terra::core::sha256 hash;
  const char domain[] = "terra.height-fragment.v1";
  hash.append(domain, sizeof(domain));
  hash.uint32_le(static_cast<std::uint32_t>(block.dimension));
  hash.uint32_le(static_cast<std::uint32_t>(values.size()));
  hash.float64_le(context->manifest.height_scale_factor);
  for (const auto value : values) {
    const double metres = value * context->manifest.height_scale_factor;
    minimum = std::min(minimum, metres); maximum = std::max(maximum, metres);
    hash.uint32_le(static_cast<std::uint32_t>(value));
  }
  if (!std::isfinite(minimum) || !std::isfinite(maximum)) return 0U;
  std::size_t offset = 0U;
  const auto word = [&](std::uint32_t value) {
    for (unsigned shift = 0U; shift < 32U; shift += 8U) out[offset++] = static_cast<std::uint8_t>(value >> shift);
  };
  const auto wide = [&](std::uint64_t value) {word(static_cast<std::uint32_t>(value)); word(static_cast<std::uint32_t>(value >> 32U));};
  const auto number = [&](double value) {
    if (value == 0.0) value = 0.0;
    std::uint64_t bits = 0U; std::memcpy(&bits, &value, sizeof(bits)); wide(bits);
  };
  word(0x54484631U); word(1U);
  wide(context->selection_call_id); wide(context->terrain_resources.revision);
  wide(context->terrain_resources.height_revision); wide(context->controller_generation);
  word(level); word(static_cast<std::uint32_t>(i)); word(static_cast<std::uint32_t>(j)); word(static_cast<std::uint32_t>(k));
  word(fragment); word(static_cast<std::uint32_t>(block.dimension)); word(static_cast<std::uint32_t>(values.size()));
  word(height.data_level[fragment]); wide(height.content_revision[fragment]);
  number(height.data_spacing[fragment]); number(minimum); number(maximum); number(context->manifest.height_scale_factor);
  wide(context->height_revision);
  const auto digest = hash.finish();
  for (auto value : digest) out[offset++] = value;
  for (auto value : values) word(static_cast<std::uint32_t>(value));
  return bytes;
}

// Inspect a few explicitly selected range owners. Flags distinguish an exact
// current range from producer state newer than the consumed selection input.
std::uint32_t test_input_height_state(terra_context* context, std::uint32_t level,
    std::int32_t i, std::int32_t j, std::int32_t k, std::uint32_t expected_mask,
    double minimum0, double maximum0, double minimum1, double maximum1) {
  if (!context) return 0U;
  const terra_patch_key_v1 key{level,i,j,k};
  const auto found = context->heights.find(key);
  if (found == context->heights.end()) return 0U;
  const auto& height = found->second;
  std::uint32_t flags = 1U;
  if (height.range_valid) flags |= 2U;
  const auto mask = height.samples ? height.samples->value().fragment_mask & 3U : 0U;
  bool matches = height.range_valid && mask == expected_mask;
  const double minimum[] = {minimum0, minimum1}, maximum[] = {maximum0, maximum1};
  for (std::size_t f = 0U; f < 2U; ++f)
    if (expected_mask & (1U << f)) matches = matches && height.fragment_minimum[f] == minimum[f] && height.fragment_maximum[f] == maximum[f];
  if (matches) flags |= 4U;
  if (context->height_revision == context->terrain_resources.height_revision) flags |= 8U;
  if (detail_height_ready(*context, key)) flags |= 16U;
  if (height.samples) flags |= std::uint32_t(height.samples->value().fragment_mask & 3U) << 8U;
  std::uint32_t valid = 0U;
  for (std::size_t f = 0U; f < 2U; ++f) {
    const auto point = height.diamond.corner(2U * f + 1U);
    if (std::none_of(point.begin(), point.end(), [](std::int32_t value) {
      return value < terra::core::grid_coordinate_min || value > terra::core::grid_coordinate_max;
    })) valid |= 1U << f;
  }
  flags |= valid << 16U;
  const auto refined = context->height_refinements.find(key);
  if (refined != context->height_refinements.end()) flags |= std::uint32_t(refined->second & 3U) << 24U;
  return flags;
}

// Read the exact metadata currently supplied to the selector, without changing
// controller/producer state. Query size with a null destination. The 56-byte
// header contains counts and the selection/controller/resource revisions;
// rows use the same canonical key/range representation as replay installation.
std::uint32_t test_input_capture(terra_context* context, std::uint8_t* out, std::uint32_t capacity) {
  if (!context || !context->manifest_loaded || !context->selection_call_id ||
      context->manifest.transform != TERRA_TRANSFORM_CYLINDRICAL) return 0U;
  const auto& current = context->terrain_resources;
  const auto total = std::uint64_t(current.available_roots.size()) + current.available_details.size() +
      current.unavailable_details.size() + current.height_ranges.size();
  if (total > maximum_records) return 0U;
  terra::frame::lod_resource_state input = current;
  const auto normalize = [](std::vector<terra::frame::lod_detail_key>& rows) {
    std::sort(rows.begin(), rows.end(), key_less);
    rows.erase(std::unique(rows.begin(), rows.end(), [](const terra::frame::lod_detail_key& a,
        const terra::frame::lod_detail_key& b) {return a.level == b.level && a.id == b.id;}), rows.end());
  };
  normalize(input.available_roots); normalize(input.available_details); normalize(input.unavailable_details);
  std::sort(input.height_ranges.begin(), input.height_ranges.end(), range_less);
  for (std::size_t i = 0U; i < input.height_ranges.size(); ++i) {
    const auto& row = input.height_ranges[i];
    if (row.fragment > 1U || !std::isfinite(row.minimum) || !std::isfinite(row.maximum) || row.minimum > row.maximum) return 0U;
    if (i && !range_less(input.height_ranges[i - 1U], row)) return 0U;
  }
  const auto key_count = input.available_roots.size() + input.available_details.size() + input.unavailable_details.size();
  const auto bytes = static_cast<std::uint32_t>(56U + key_count * 16U + input.height_ranges.size() * 36U);
  if (!out || capacity < bytes) return bytes;
  std::size_t offset = 0U;
  const auto word = [&](std::uint32_t value) {
    for (unsigned shift = 0U; shift < 32U; shift += 8U) out[offset++] = static_cast<std::uint8_t>(value >> shift);
  };
  const auto wide = [&](std::uint64_t value) {word(static_cast<std::uint32_t>(value)); word(static_cast<std::uint32_t>(value >> 32U));};
  word(0x54494332U); word(2U);
  word(static_cast<std::uint32_t>(input.available_roots.size())); word(static_cast<std::uint32_t>(input.available_details.size()));
  word(static_cast<std::uint32_t>(input.unavailable_details.size())); word(static_cast<std::uint32_t>(input.height_ranges.size()));
  wide(context->selection_call_id); wide(current.revision); wide(current.height_revision); wide(context->controller_generation);
  const auto key = [&](const terra::frame::lod_detail_key& value) {
    word(static_cast<std::uint32_t>(value.level)); for (auto coordinate : value.id) word(static_cast<std::uint32_t>(coordinate));
  };
  for (const auto* rows : {&input.available_roots, &input.available_details, &input.unavailable_details})
    for (const auto& row : *rows) key(row);
  for (const auto& row : input.height_ranges) {
    key(row.key); word(row.fragment);
    for (double value : {row.minimum, row.maximum}) {
      if (value == 0.0) value = 0.0;
      std::uint64_t bits = 0U; std::memcpy(&bits, &value, sizeof(bits)); wide(bits);
    }
  }
  return bytes;
}

// 24-byte LE header: magic, version, four counts; then three 16-byte key
// sections and36-byte key/fragment/binary64-range rows. Require canonical order.
std::uint32_t test_replay_install(terra_context* context, const std::uint8_t* data, std::uint32_t bytes) {
  if (!context || !data || bytes < 24U || !context->manifest_loaded ||
      context->manifest.transform != TERRA_TRANSFORM_CYLINDRICAL || replays.count(context) || replays.size() >= 8U) return 1U;
  if (context->terrain_work || context->prepared_mesh) return 2U;
  const auto word = [&](std::size_t offset) {
    std::uint32_t value = 0U;
    for (unsigned shift = 0U; shift < 32U; shift += 8U) value |= std::uint32_t(data[offset++]) << shift;
    return value;
  };
  if (word(0U) != 0x54524932U || word(4U) != 2U) return 1U;
  std::array<std::uint32_t, 4U> counts{{word(8U),word(12U),word(16U),word(20U)}};
  const std::uint64_t keys = std::uint64_t(counts[0]) + counts[1] + counts[2];
  if (keys + counts[3] > maximum_records || 24U + keys * 16U + std::uint64_t(counts[3]) * 36U != bytes) return 1U;
  terra::frame::lod_resource_state input;
  std::size_t offset = 24U;
  const auto read_key = [&]() {
    terra::frame::lod_detail_key key;
    key.level = word(offset); offset += 4U;
    for (auto& value : key.id) {const auto bits = word(offset); std::memcpy(&value, &bits, 4U); offset += 4U;}
    return key;
  };
  const auto read_double = [&]() {
    std::uint64_t bits = 0U;
    for (unsigned shift = 0U; shift < 64U; shift += 8U) bits |= std::uint64_t(data[offset++]) << shift;
    double value = 0.0; std::memcpy(&value, &bits, 8U); return value == 0.0 ? 0.0 : value;
  };
  std::array<std::vector<terra::frame::lod_detail_key>*,3U> sections{{
      &input.available_roots,&input.available_details,&input.unavailable_details}};
  for (std::size_t section = 0U; section < sections.size(); ++section) {
    auto& rows = *sections[section]; rows.reserve(counts[section]);
    for (std::uint32_t i = 0U; i < counts[section]; ++i) {
      const auto key = read_key();
      if (key.level > 40U || (!rows.empty() && !key_less(rows.back(), key))) return 1U;
      rows.push_back(key);
    }
  }
  input.height_ranges.reserve(counts[3]);
  for (std::uint32_t i = 0U; i < counts[3]; ++i) {
    terra::frame::lod_height_range range;
    range.key = read_key(); range.fragment = word(offset); offset += 4U; range.minimum = read_double(); range.maximum = read_double();
    if (range.key.level > 40U || range.fragment > 1U || !std::isfinite(range.minimum) || !std::isfinite(range.maximum) ||
        range.minimum > range.maximum || (!input.height_ranges.empty() && !range_less(input.height_ranges.back(), range))) return 1U;
    input.height_ranges.push_back(range);
  }
  replay_state state; state.expected = input_digest(input);
  state.selection_floor = context->selection_call_id;
  state.bytes = static_cast<std::uint32_t>((input.available_roots.capacity() + input.available_details.capacity() +
      input.unavailable_details.capacity()) * sizeof(terra::frame::lod_detail_key) +
      input.height_ranges.capacity() * sizeof(terra::frame::lod_height_range));
  context->terrain_resources = std::move(input);
  ++context->record_revision; ++context->height_revision; // invalidate the old indexed metadata once
  replays.emplace(context, state);
  return 0U;
}

std::uint32_t test_replay_status(terra_context* context, std::uint32_t* out, std::uint32_t capacity) {
  if (!context || !out || capacity < 8U) return 1U;
  auto found = replays.find(context);
  if (found == replays.end()) {std::fill(out, out + 8U, 0U); return 0U;}
  const auto& state = found->second;
  out[0]=1U; out[1]=state.entries; out[2]=state.selections; out[3]=state.checks; out[4]=state.drift; out[5]=state.bytes;
  out[6]=static_cast<std::uint32_t>(state.selection_floor); out[7]=static_cast<std::uint32_t>(state.selection_floor >> 32U);
  return 0U;
}
std::uint32_t test_replay_contexts() {return static_cast<std::uint32_t>(replays.size());}

terra_status terra_update(terra_context* context, float threshold) {
  if (!replay_before(context, false)) return fail(context,TERRA_STATUS_INVALID_STATE,"private replay metadata drift");
  return replay_after(context,replay_original_update(context,threshold));
}
terra_status terra_update_step(terra_context* context, float threshold, const terra_update_budget_v3* budget) {
  if (!replay_before(context, true)) return fail(context,TERRA_STATUS_INVALID_STATE,"private replay metadata drift");
  return replay_after(context,replay_original_update_step(context,threshold,budget));
}
terra_status terra_prepare_mesh_frame(terra_context* context, float threshold, const terra_update_budget_v3* budget, terra_mesh_plan_v2* plan) {
  if (!replay_before(context, true)) return fail(context,TERRA_STATUS_INVALID_STATE,"private replay metadata drift");
  return replay_after(context,replay_original_prepare_mesh_frame(context,threshold,budget,plan));
}
terra_status terra_advance_terrain(terra_context* context, float threshold, const terra_update_budget_v3* budget, terra_update_state_v3* progress) {
  if (!replay_before(context, true)) return fail(context,TERRA_STATUS_INVALID_STATE,"private replay metadata drift");
  return replay_after(context,replay_original_advance_terrain(context,threshold,budget,progress));
}
void terra_destroy(terra_context* context) {replays.erase(context); replay_original_destroy(context);}
terra_status terra_load_terrain_manifest(terra_context* context, const terra_terrain_manifest_v3* manifest) {
  replays.erase(context); return replay_original_load_manifest(context,manifest);
}
}
