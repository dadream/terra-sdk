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
  const char domain[] = "terra.lod-input.v1";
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
    key(row.key); hash.float64_le(row.minimum); hash.float64_le(row.maximum);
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
}

extern "C" {
// 24-byte LE header: magic, version, four counts; then three 16-byte key
// sections and 32-byte key/binary64-range rows. Require canonical unique order.
std::uint32_t test_replay_install(terra_context* context, const std::uint8_t* data, std::uint32_t bytes) {
  if (!context || !data || bytes < 24U || !context->manifest_loaded ||
      context->manifest.transform != TERRA_TRANSFORM_CYLINDRICAL || replays.count(context) || replays.size() >= 8U) return 1U;
  if (context->terrain_work || context->prepared_mesh) return 2U;
  const auto word = [&](std::size_t offset) {
    std::uint32_t value = 0U;
    for (unsigned shift = 0U; shift < 32U; shift += 8U) value |= std::uint32_t(data[offset++]) << shift;
    return value;
  };
  if (word(0U) != 0x54524931U || word(4U) != 1U) return 1U;
  std::array<std::uint32_t, 4U> counts{{word(8U),word(12U),word(16U),word(20U)}};
  const std::uint64_t keys = std::uint64_t(counts[0]) + counts[1] + counts[2];
  if (keys + counts[3] > maximum_records || 24U + keys * 16U + std::uint64_t(counts[3]) * 32U != bytes) return 1U;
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
    range.key = read_key(); range.minimum = read_double(); range.maximum = read_double();
    if (range.key.level > 40U || !std::isfinite(range.minimum) || !std::isfinite(range.maximum) ||
        range.minimum > range.maximum || (!input.height_ranges.empty() && !key_less(input.height_ranges.back().key, range.key))) return 1U;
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
