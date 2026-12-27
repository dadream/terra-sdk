#include "terra.h"
#include <terra/frame/height_session.hpp>
#include <terra/frame/height_query.hpp>

#include <terra/frame/mesh.hpp>
#include <terra/frame/surface_mesh.hpp>
#include <terra/frame/terrain_model.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdlib>
#include <limits>
#include <memory>
#include <vector>

namespace {
using namespace terra::frame;
constexpr uint32_t batch_limit = 128U;
constexpr uint32_t capture_limit = 3U;
const terra::core::bounds2d globe_bounds{{{-180.0, -90.0}}, {{180.0, 90.0}}};
uint64_t revision(uint32_t low, uint32_t high) { return uint64_t(low) | (uint64_t(high) << 32U); }
uint32_t status(terrain_storage_status result) { return static_cast<uint32_t>(result); }
bool valid_number(double value) { return std::isfinite(value); }
terrain_model_config model_config(const terra_config& source) {
  terrain_model_config value;
  value.radius = source.radius; value.height_scale = source.height_scale; value.dimension = source.dimension;
  value.maximum_level = source.maximum_level;
  value.maximum_data_level = source.data_level_count ? source.data_level_count - 1U : 40U;
  if (!source.radius) value.bounds = {{{source.minimum_u, source.minimum_v}}, {{source.maximum_u, source.maximum_v}}};
  value.planar_level = source.planar_level;
  value.storage.maximum_nodes = source.maximum_nodes;
  value.storage.compact_heights = true;
  value.storage.maximum_record_bytes = source.record_bytes; value.storage.maximum_height_bytes = source.height_bytes;
  return value;
}
struct captured_cut {
  uint32_t handle = 0U;
  uint64_t revision = 0U;
  std::size_t count = 0U;
  std::vector<terrain_surface> surfaces;
  bool complete() const { return surfaces.size() == count; }
  void progress(terra_cut_progress& output) const {
    output = {revision, handle, uint32_t(surfaces.size()), uint32_t(count), complete() ? 1U : 0U};
  }
};
}  // namespace

struct terra_context {
  terra_config config;
  terra::core::bounds2d bounds;
  terrain_model model;
  camera_snapshot camera;
  std::unique_ptr<height_session> query;
  uint32_t query_id = 0U;
  bool camera_ready = false;
  lod_progress latest;
  std::array<std::unique_ptr<captured_cut>, capture_limit> cuts;
  uint32_t next_handle = 0U;
  std::vector<uint16_t> indices;
  std::array<std::vector<float>, 8U> uv;
  std::array<float, 3U * maximum_surface_sample_vertices> positions;
  std::array<float, 2U * maximum_surface_sample_vertices> sample_uv;

  explicit terra_context(const terra_config& value) : config(value), bounds(value.radius ? globe_bounds :
      terra::core::bounds2d({{value.minimum_u, value.minimum_v}}, {{value.maximum_u, value.maximum_v}})), model(model_config(value)) {}
  captured_cut* find(uint32_t handle) const {
    for (const auto& cut : cuts) if (cut && cut->handle == handle) return cut.get();
    return nullptr;
  }
};

extern "C" {
uint32_t terra_abi_version(void) { return TERRA_BATCH_ABI_VERSION; }
const uint32_t* terra_layout(void) {
  static const uint32_t sizes[] = {sizeof(terra_config), sizeof(terra_camera), sizeof(terra_camera_snapshot),
      sizeof(terra_budget), sizeof(terra_progress), sizeof(terra_request), sizeof(terra_record), sizeof(terra_batch),
      sizeof(terra_cut_progress), sizeof(terra_draw), sizeof(terra_buffers), sizeof(terra_shared_buffer),
      sizeof(terra_eviction), sizeof(terra_stats), sizeof(terra_ground_sample), sizeof(terra_height_state),
      sizeof(terra_geometry)};
  return sizes;
}
terra_context* terra_create(const terra_config* config) {
  if (!config || config->struct_size != sizeof(terra_config) || config->api_version != TERRA_BATCH_ABI_VERSION ||
      config->reserved || config->data_level_count > 41U || config->dimension > 256U || config->maximum_nodes > 65536U ||
      (!config->radius && (config->planar_level > 2U || !valid_number(config->minimum_u) || !valid_number(config->minimum_v) ||
          !valid_number(config->maximum_u) || !valid_number(config->maximum_v) ||
          config->maximum_u <= config->minimum_u || config->maximum_v <= config->minimum_v)) ||
      !valid_number(config->radius) || config->radius > std::numeric_limits<float>::max()) return nullptr;
  auto context = std::unique_ptr<terra_context>(new terra_context(*config));
  if (!context->model.configured()) return nullptr;
  if (make_triangular_patch_strip_indices(config->dimension, context->indices) != mesh_index_status::ok) return nullptr;
  const uint32_t vertices = (config->dimension + 1U) * (config->dimension + 2U) / 2U;
  for (uint32_t orientation = 0U; orientation < 8U; ++orientation) {
    auto& values = context->uv[orientation]; values.resize(2U * vertices);
    texture_grid_pattern pattern{config->dimension, orientation};
    for (uint32_t first = 0U; first < vertices; first += maximum_surface_sample_vertices)
      if (!pattern.sample(first, std::min(maximum_surface_sample_vertices, vertices - first), values.data() + 2U * first)) return nullptr;
  }
  return context.release();
}
void terra_destroy(terra_context* context) { delete context; }

uint32_t terra_set_camera(terra_context* context, const terra_camera* input) {
  if (!context || !input || !input->width || !input->height || input->width > 16384U || input->height > 16384U ||
      input->model > 1U || input->reserved || !valid_number(input->longitude) || !valid_number(input->latitude) ||
      !valid_number(input->range) || !valid_number(input->tilt) || !valid_number(input->yaw) || !valid_number(input->target_height) ||
      !valid_number(input->vertical_fov) || input->vertical_fov <= 0.0 || input->vertical_fov >= 3.14 ||
      (input->model == 0U ? input->range <= 0.0 : input->range != 0.0)) return TERRA_INVALID;
  if (!context->config.radius) {
    planar_camera camera(context->bounds, int(input->width), int(input->height), float(input->vertical_fov));
    if (input->model || !camera.is_valid() || !camera.set_target(input->longitude, input->latitude) ||
        !camera.set_target_height(input->target_height)) return TERRA_INVALID;
    camera.set_distance(input->range); camera.set_tilt_radians(input->tilt); camera.rotate_yaw_radians(input->yaw);
    context->camera = camera.snapshot(); context->camera_ready = true; return TERRA_OK;
  }
  globe_camera camera(float(context->config.radius), int(input->width), int(input->height), float(input->vertical_fov));
  if (!camera.is_valid()) return TERRA_INVALID;
  if (input->model == 0U) {
    if (!camera.set_target_degrees(input->longitude, input->latitude) || !camera.set_target_height(input->target_height)) return TERRA_INVALID;
    camera.set_distance(input->range); camera.set_tilt_radians(input->tilt); camera.rotate_yaw_radians(input->yaw);
  } else if (!camera.set_eye(input->longitude, input->latitude, input->target_height,
      input->yaw, -std::acos(-1.0) / 2.0 - input->tilt)) return TERRA_INVALID;
  context->camera = camera.snapshot(); context->camera_ready = true;
  return TERRA_OK;
}

uint32_t terra_get_camera_snapshot(const terra_context* context, terra_camera_snapshot* output) {
  if (!context || !output || !context->camera_ready) return TERRA_INVALID;
  std::copy(context->camera.position.begin(), context->camera.position.end(), output->position);
  std::copy(context->camera.projection_view.begin(), context->camera.projection_view.end(), output->projection_view);
  output->range = context->camera.distance; output->near_plane = context->camera.near_plane; output->far_plane = context->camera.far_plane;
  return TERRA_OK;
}

uint32_t terra_step(terra_context* context, const terra_budget* input, terra_progress* output) {
  constexpr uint32_t valid_budget_flags = TERRA_BUDGET_TERMINAL_CURVATURE_ONLY |
      TERRA_BUDGET_ALLOW_SPECULATIVE | TERRA_BUDGET_HORIZON_BASE_RING | (0x3FFU << 8U);
  if (!context || !input || !output || !context->camera_ready ||
      (input->flags & ~valid_budget_flags) ||
      input->coarsening_only > 1U ||
      input->height_operations > 32U || input->input_changes > 512U || input->priority_updates > 4096U ||
      input->topology_changes > 128U || input->request_frontier > 256U || input->maximum_data_level > 40U ||
      input->maximum_imagery_anchor_depth > 27U || !valid_number(input->imagery_anchor_span) || input->imagery_anchor_span < 0.0 ||
      !valid_number(input->threshold) || input->threshold <= 0.0 || input->threshold > std::numeric_limits<float>::max() ||
      !valid_number(input->maximum_milliseconds) || input->maximum_milliseconds < 0.0) return TERRA_INVALID;
  terrain_step_budget budget;
  budget.maximum_height_operations = input->height_operations; budget.maximum_input_changes = input->input_changes;
  budget.lod.maximum_change_count = input->topology_changes; budget.lod.maximum_priority_update_count = input->priority_updates;
  budget.lod.maximum_request_frontier_count = input->request_frontier; budget.lod.maximum_node_count = input->maximum_nodes;
  budget.lod.maximum_visible_mesh_bytes = input->mesh_bytes; budget.lod.maximum_split_count = input->maximum_splits;
  budget.lod.coarsening_only = input->coarsening_only != 0U; budget.lod.maximum_elapsed_milliseconds = input->maximum_milliseconds;
  budget.lod.maximum_imagery_anchor_depth = input->maximum_imagery_anchor_depth;
  budget.lod.maximum_data_level = input->maximum_data_level;
  budget.lod.terminal_curvature_only = (input->flags & TERRA_BUDGET_TERMINAL_CURVATURE_ONLY) != 0U;
  budget.lod.allow_speculative_requests = (input->flags & TERRA_BUDGET_ALLOW_SPECULATIVE) != 0U;
  budget.lod.imagery_anchor_span = input->imagery_anchor_span;
  if (context->config.radius > 0.0 && (input->flags & TERRA_BUDGET_HORIZON_BASE_RING) != 0U) {
    const double pos_len = std::sqrt(
        context->camera.position[0] * context->camera.position[0] +
        context->camera.position[1] * context->camera.position[1] +
        context->camera.position[2] * context->camera.position[2]);
    const double range = context->camera.distance > 0.0
        ? context->camera.distance : std::max(0.0, pos_len - context->config.radius);
    if (range <= 150000.0) {
      budget.lod.base_ring_radius_metres = std::min(600000.0, std::max(40000.0, 25.0 * range));
      budget.lod.base_ring_threshold = std::max(float(input->threshold) * 12.0F, 0.015F);
      const uint32_t packed_frags = (input->flags >> 8U) & 0x3FFU;
      budget.lod.max_horizon_fragments = packed_frags ? packed_frags : 150U;
    }
  }
  const auto result = context->model.advance(float(input->threshold), context->camera, budget);
  context->latest = result.lod;
  *output = terra_progress();
  output->revision = result.lod.snapshot_revision;
  output->flags = (result.lod.valid ? 1U : 0U) | (result.lod.snapshot_ready ? 2U : 0U) |
      (result.lod.budget_exhausted || result.pending_height_operations || result.pending_input_changes ? 4U : 0U) |
      (result.capacity_pending || result.lod.limited_by_capacity ? 8U : 0U);
  output->patch_count = uint32_t(result.lod.patch_count); output->node_count = uint32_t(result.lod.node_count);
  output->topology_changes = uint32_t(result.lod.change_count); output->priority_updates = uint32_t(result.lod.priority_update_count);
  output->pending_priorities = uint32_t(result.lod.pending_priority_update_count);
  output->height_operations = uint32_t(result.height_operations); output->heights_built = uint32_t(result.heights_built);
  output->input_changes = uint32_t(result.input_changes); output->pending_heights = uint32_t(result.pending_height_operations);
  output->pending_inputs = uint32_t(result.pending_input_changes);
  output->requested_threshold = result.lod.requested_threshold; output->feasible_threshold = result.lod.feasible_threshold;
  return result.lod.valid ? TERRA_OK : TERRA_INVALID;
}

uint32_t terra_get_pending_requests(terra_context* context, uint32_t low, uint32_t high,
    uint32_t begin, terra_request* output, uint32_t capacity, uint32_t maximum_work, terra_batch* batch) {
  if (!context || !batch || (capacity && !output) || capacity > batch_limit || maximum_work > 4096U || begin > 1U) return TERRA_INVALID;
  if (begin && !context->model.begin_requests(revision(low, high))) return TERRA_INVALID;
  std::array<terrain_request, batch_limit> rows;
  const auto result = context->model.read_requests(revision(low, high), rows.data(), capacity, maximum_work);
  if (!result.valid) return TERRA_INVALID;
  for (std::size_t i = 0U; i < result.written; ++i) {
    const auto& r = rows[i]; const auto& p = r.record.patch;
    output[i] = {uint32_t(r.record.kind), uint32_t(p.level), p.id[0], p.id[1], p.id[2], p.priority,
        (r.input_present ? 1U : 0U) | (r.ready ? 2U : 0U) | (r.failed ? 4U : 0U) | (r.record.speculative ? 8U : 0U),
        status(r.observation)};
  }
  *batch = {uint32_t(result.written), uint32_t(result.work_count), TERRA_BATCH_VALID |
      (result.finished ? uint32_t(TERRA_BATCH_FINISHED) : 0U) | (result.consistent ? uint32_t(TERRA_BATCH_CONSISTENT) : 0U) |
      (result.converged ? uint32_t(TERRA_BATCH_CONVERGED) : 0U), 0U};
  return TERRA_OK;
}

uint32_t terra_height_begin(terra_context* context, uint32_t id, double u, double v, double spacing,
                            uint32_t maximum_level, uint32_t maximum_bytes) {
  if (!context || !id || context->query || !maximum_bytes || maximum_bytes > 32U * 1024U * 1024U ||
      maximum_level >= 40U || !valid_number(u) || !valid_number(v) || !valid_number(spacing) || spacing <= 0.0)
    return TERRA_INVALID;
  height_demand_request request;
  request.cylindrical = context->config.radius > 0.0; request.bounds = context->bounds;
  request.radius = context->config.radius; request.patch_dimension = context->config.dimension;
  request.u = u; request.v = v; request.sample_spacing_metres = spacing;
  request.maximum_level = context->config.data_level_count ?
      std::min(maximum_level, context->config.data_level_count - 1U) : maximum_level;
  std::unique_ptr<height_session> session(new height_session());
  if (session->begin(request, context->config.height_scale, maximum_bytes) == height_session_state::failed)
    return TERRA_INVALID;
  context->query = std::move(session); context->query_id = id;
  return TERRA_OK;
}
uint32_t terra_height_step(terra_context* context, uint32_t id, const terra_record* row,
                           terra_height_state* output, terra_request* requests, uint32_t capacity) {
  if (!context || !context->query || context->query_id != id || !output || !requests ||
      capacity < height_session::maximum_requests || capacity > batch_limit) return TERRA_INVALID;
  auto& session = *context->query;
  if (row) {
    if ((row->kind != 1U && row->kind != 2U) || row->level >= 40U || row->flags) return TERRA_INVALID;
    const height_session_request requested{row->level, {{row->i, row->j, row->k}}, row->kind == 1U};
    const auto state = session.input_state(requested);
    if (state == height_input_state::unknown) return TERRA_INVALID;
    if (state == height_input_state::pending) {
      if (row->status == TERRA_RECORD_OK) {
        const uint32_t dimension = context->config.dimension + (requested.root ? 1U : 0U);
        if (!row->data || !row->bytes || row->bytes > dimension * dimension * 16U + 4096U) return TERRA_INVALID;
        if (!session.can_decode(requested)) return TERRA_CAPACITY;
        terra::codec::height_patch decoded;
        if (terra::codec::decode_cbdam_height_record_patch(row->data, row->bytes, dimension, decoded) !=
            terra::codec::decode_status::ok) return TERRA_BAD_RECORD;
        if (!session.submit(requested, std::move(decoded))) return TERRA_CAPACITY;
      } else if ((row->status != TERRA_RECORD_FAILED && (requested.root || row->status != TERRA_RECORD_NO_DATA)) ||
                 row->bytes || row->data || !session.unavailable(requested, row->status == TERRA_RECORD_FAILED))
        return TERRA_INVALID;
    }
  }
  session.step(1U);
  const auto& sample = session.sample();
  const auto& pending = session.requests();
  if (pending.size() > capacity) return TERRA_INVALID;
  *output = {uint32_t(session.state()), sample.reasons, sample.available ? 1U : 0U, sample.level,
      sample.data_level, uint32_t(session.peak_bytes()), uint32_t(pending.size()), 0U,
      sample.height_metres, sample.sample_spacing_metres, 0.0, {}};
  // A coarse maximum cannot bound residuals not yet read. Publish the
  // reconstructed source-surface envelope only for the completed terminal
  // fragment, with every required input resolved (404 residuals are zero).
  const auto& region = session.region();
  if ((session.state() == height_session_state::ready || session.state() == height_session_state::limited) &&
      sample.available && context->config.data_level_count &&
      sample.level == context->config.data_level_count - 1U &&
      !(sample.reasons & (height_request_failed | height_capacity | height_invalid)) &&
      !region.heights.values.empty()) {
    output->terminal = 1U;
    output->terminal_maximum_metres = *std::max_element(region.heights.values.begin(), region.heights.values.end()) *
        region.height_scale;
    for (std::size_t i = 0; i < 3U; ++i)
      std::copy(region.corners[i].begin(), region.corners[i].end(), output->terminal_corners[i]);
  }
  for (std::size_t i = 0; i < pending.size(); ++i) {
    const auto& request = pending[i];
    requests[i] = {request.root ? 1U : 2U, request.level, request.id[0], request.id[1], request.id[2], 0.0f, 0U, 0U};
  }
  return TERRA_OK;
}
uint32_t terra_height_end(terra_context* context, uint32_t id) {
  if (!context || !id || (context->query && context->query_id != id)) return TERRA_INVALID;
  context->query.reset(); context->query_id = 0U;
  return TERRA_OK;
}

uint32_t terra_submit_records(terra_context* context, const terra_record* records, uint32_t count, uint32_t* statuses) {
  if (!context || count > 32U || (count && (!records || !statuses))) return TERRA_INVALID;
  for (uint32_t i = 0U; i < count; ++i) {
    const auto& row = records[i]; const auto kind = static_cast<lod_record_kind>(row.kind);
    const lod_detail_key key{row.level, {{row.i, row.j, row.k}}};
    statuses[i] = TERRA_INVALID;
    if ((row.kind != 1U && row.kind != 2U) || row.level > context->config.maximum_level ||
        (row.flags && (row.status != TERRA_RECORD_NO_DATA || row.flags != 1U))) continue;
    if (row.status == TERRA_RECORD_OK) {
      const uint32_t n = context->config.dimension + (row.kind == 1U ? 1U : 0U);
      if (!row.data || !row.bytes || row.bytes > n * n * 16U + 4096U) continue;
      statuses[i] = status(context->model.submit(kind, key, row.data, row.bytes));
    } else if (row.bytes || row.data) continue;
    else if (row.status == TERRA_RECORD_NO_DATA && row.kind == 2U)
      statuses[i] = status(context->model.confirm_no_data(key, row.flags == 1U));
    else if (row.status == TERRA_RECORD_FAILED || row.status == TERRA_RECORD_RETRY)
      statuses[i] = context->model.set_failed(kind, key, row.status == TERRA_RECORD_FAILED) ? TERRA_OK : TERRA_INVALID;
  }
  return TERRA_OK;
}

uint32_t terra_begin_cut(terra_context* context, uint32_t low, uint32_t high, terra_cut_progress* output) {
  if (!context || !output || !context->latest.snapshot_ready || context->latest.snapshot_revision != revision(low, high)) return TERRA_INVALID;
  for (auto& entry : context->cuts) if (!entry) {
    // Handles never wrap and alias a released capture in this context.
    if (context->next_handle == std::numeric_limits<uint32_t>::max()) return TERRA_CAPACITY;
    auto cut = std::unique_ptr<captured_cut>(new captured_cut());
    cut->handle = ++context->next_handle; cut->revision = revision(low, high); cut->count = context->latest.patch_count;
    cut->surfaces.reserve(cut->count);
    cut->progress(*output); entry = std::move(cut); return TERRA_OK;
  }
  return TERRA_CAPACITY;
}

uint32_t terra_capture_cut(terra_context* context, uint32_t handle, uint32_t maximum_patches, terra_cut_progress* output) {
  if (!context || !output || maximum_patches > batch_limit) return TERRA_INVALID;
  auto* cut = context->find(handle);
  if (!cut) return TERRA_INVALID;
  for (uint32_t i = 0U; i < maximum_patches && !cut->complete(); ++i) {
    terrain_surface surface; std::size_t written = 0U;
    const auto result = context->model.read_surfaces(cut->revision, cut->surfaces.size(), &surface, 1U, written);
    if (result != terrain_storage_status::ok) { cut->progress(*output); return status(result); }
    if (!written) return TERRA_INVALID;
    cut->surfaces.push_back(std::move(surface));
  }
  cut->progress(*output); return TERRA_OK;
}

uint32_t terra_read_draws(const terra_context* context, uint32_t handle, uint32_t first,
    terra_draw* output, uint32_t capacity, terra_batch* batch) {
  if (!context || !batch || capacity > batch_limit || (capacity && !output)) return TERRA_INVALID;
  const auto* cut = context->find(handle);
  if (!cut || !cut->complete() || first > cut->count * 2U) return TERRA_INVALID;
  const auto count = std::min(std::size_t(capacity), cut->count * 2U - first);
  for (std::size_t i = 0U; i < count; ++i) {
    const auto slot = uint32_t(first + i), f = slot % 2U;
    const auto& surface = cut->surfaces[slot / 2U]; const auto& patch = surface.patch;
    auto& row = output[i]; row = terra_draw(); row.slot = slot; row.level = uint32_t(patch.level);
    row.i = patch.id[0]; row.j = patch.id[1]; row.k = patch.id[2]; row.fragment = f;
    if (!patch.has_fragment(f)) continue;
    patch_surface_mesh description;
    if (describe_patch_surface(patch, uint8_t(f), context->config.dimension, context->config.radius > 0.0, context->config.radius,
        context->bounds, description) != surface_mesh_status::ok) return TERRA_INVALID;
    row.flags = 1U | (patch.visible ? 2U : 0U) | (patch.base_ring ? TERRA_DRAW_BASE_RING : 0U) |
        (patch.terminal_no_data ? TERRA_DRAW_TERMINAL_NO_DATA : 0U);
    texture_grid_pattern pattern;
    row.uv_pattern = context->config.radius && describe_cylindrical_texture_pattern(patch, uint8_t(f), context->config.dimension, pattern)
        ? pattern.orientation : std::numeric_limits<uint32_t>::max();
    row.anchor_level = description.texture_node.level; row.anchor_row = description.texture_node.row;
    row.anchor_column = description.texture_node.column;
    row.data_level = surface.height.data_levels[f]; row.height_revision = surface.height.revisions[f];
    std::copy(description.origin.begin(), description.origin.end(), row.origin);
    row.minimum_height = surface.height.minimum[f]; row.maximum_height = surface.height.maximum[f];
    row.sample_spacing_metres = surface.height.data_spacing[f];
  }
  *batch = {uint32_t(count), uint32_t(count), TERRA_BATCH_VALID | TERRA_BATCH_CONSISTENT |
      (first + count == cut->count * 2U ? uint32_t(TERRA_BATCH_FINISHED) : 0U), 0U};
  return TERRA_OK;
}

uint32_t terra_sample_surface(terra_context* context, uint32_t handle, uint32_t slot,
    uint32_t first, uint32_t count, terra_buffers* output) {
  if (!context || !output || count > maximum_surface_sample_vertices) return TERRA_INVALID;
  const auto* cut = context->find(handle);
  if (!cut || !cut->complete() || slot >= cut->count * 2U) return TERRA_INVALID;
  const auto& surface = cut->surfaces[slot / 2U]; const uint8_t f = uint8_t(slot % 2U);
  if (!surface.patch.has_fragment(f)) return TERRA_INVALID;
  if (sample_patch_positions(surface.patch, f, surface.height.samples->value().fragments[f], context->config.height_scale,
      context->config.radius > 0.0, context->config.radius, context->bounds, first, count, context->positions.data()) != surface_mesh_status::ok) return TERRA_INVALID;
  texture_grid_pattern pattern;
  const bool shared = context->config.radius && describe_cylindrical_texture_pattern(surface.patch, f, context->config.dimension, pattern);
  if (!shared && sample_patch_texture_coordinates(surface.patch, f, context->config.dimension, context->config.radius > 0.0, context->bounds,
      first, count, context->sample_uv.data()) != surface_mesh_status::ok) return TERRA_INVALID;
  *output = {context->positions.data(), shared ? nullptr : context->sample_uv.data(),
      3U * count * uint32_t(sizeof(float)), shared ? 0U : 2U * count * uint32_t(sizeof(float)), first, count};
  return TERRA_OK;
}

uint32_t terra_query_height(const terra_context* context, uint32_t handle, uint32_t first, uint32_t maximum,
    double longitude, double latitude, terra_ground_sample* output) {
  if (!context || !output || !maximum || maximum > 128U || !std::isfinite(longitude) || !std::isfinite(latitude) ||
      longitude < context->bounds.minimum[0] || longitude > context->bounds.maximum[0] ||
      latitude < context->bounds.minimum[1] || latitude > context->bounds.maximum[1]) return TERRA_INVALID;
  const auto* cut = context->find(handle);
  if (!cut || !cut->complete() || first > cut->count * 2U) return TERRA_INVALID;
  const auto point = height_query_grid(longitude, latitude, context->config.radius > 0.0, context->bounds);
  const auto end = std::min(cut->count * 2U, std::size_t(first) + maximum);
  *output = terra_ground_sample();
  for (std::size_t slot = first; slot < end; ++slot) {
    const auto& surface = cut->surfaces[slot / 2U];
    const auto fragment = slot % 2U;
    double height = 0.0;
    if (!surface.patch.has_fragment(fragment) || !surface.height.samples ||
        !sample_height_fragment(surface.height.diamond, fragment, surface.height.samples->value().fragments[fragment], point, height)) continue;
    output->found = 1U; output->slot = uint32_t(slot); output->height_metres = height * context->config.height_scale;
    break;
  }
  output->next_slot = uint32_t(end);
  output->finished = output->found || end == cut->count * 2U;
  return TERRA_OK;
}

uint32_t terra_get_shared_buffer(const terra_context* context, uint32_t pattern, terra_shared_buffer* output) {
  if (!context || !output) return TERRA_INVALID;
  if (pattern == std::numeric_limits<uint32_t>::max()) {
    *output = {context->indices.data(), uint32_t(context->indices.size() * sizeof(uint16_t))}; return TERRA_OK;
  }
  if (pattern >= context->uv.size()) return TERRA_INVALID;
  *output = {context->uv[pattern].data(), uint32_t(context->uv[pattern].size() * sizeof(float))}; return TERRA_OK;
}

uint32_t terra_release_cut(terra_context* context, uint32_t handle) {
  if (!context) return TERRA_INVALID;
  for (auto& entry : context->cuts) if (entry && entry->handle == handle) { entry.reset(); return TERRA_OK; }
  return TERRA_INVALID;
}

uint32_t terra_evict(terra_context* context, const terra_eviction* entries, uint32_t count, uint32_t* statuses) {
  if (!context || count > batch_limit || (count && (!entries || !statuses))) return TERRA_INVALID;
  for (uint32_t i = 0U; i < count; ++i) {
    const auto& row = entries[i]; const lod_detail_key key{row.level, {{row.i, row.j, row.k}}};
    const bool valid = row.node <= 1U && (row.node ? row.kind == 0U : row.kind == 1U || row.kind == 2U);
    statuses[i] = valid && (row.node ? context->model.evict_inactive_node(key)
        : context->model.erase_record(static_cast<lod_record_kind>(row.kind), key)) ? TERRA_OK : TERRA_INVALID;
  }
  return TERRA_OK;
}

uint32_t terra_get_stats(const terra_context* context, terra_stats* output) {
  if (!context || !output) return TERRA_INVALID;
  const auto state = context->model.stats(); *output = terra_stats();
  output->nodes = uint32_t(state.nodes); output->record_bytes = uint32_t(state.record_bytes);
  output->height_bytes = uint32_t(state.height_bytes); output->work_bytes = uint32_t(state.work_bytes);
  output->record_peak = uint32_t(state.record_peak_bytes); output->height_peak = uint32_t(state.height_peak_bytes);
  for (const auto& cut : context->cuts) if (cut) {
    ++output->captures; output->capture_metadata_bytes += uint32_t(sizeof(captured_cut) + cut->surfaces.capacity() * sizeof(terrain_surface));
  }
  output->shared_bytes = uint32_t(context->indices.capacity() * sizeof(uint16_t));
  for (const auto& values : context->uv) output->shared_bytes += uint32_t(values.capacity() * sizeof(float));
  output->sample_workspace_bytes = uint32_t(sizeof(context->positions) + sizeof(context->sample_uv));
  return TERRA_OK;
}
void* terra_alloc(uint32_t bytes) { return bytes ? std::malloc(bytes) : nullptr; }
void terra_free(void* pointer) { std::free(pointer); }
}  // extern C

static_assert(sizeof(terra_config) == 88U && sizeof(terra_camera) == 72U && sizeof(terra_budget) == 72U, "batch input layout changed");
static_assert(sizeof(terra_progress) == 64U && sizeof(terra_request) == 32U && sizeof(terra_draw) == 104U &&
              sizeof(terra_ground_sample) == 24U, "batch output layout changed");
