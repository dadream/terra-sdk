#ifndef TERRA_LIGHTWEIGHT_BATCH_TERRA_H
#define TERRA_LIGHTWEIGHT_BATCH_TERRA_H

// Private migration target until the production pipeline cuts over. It is not
// installed beside the old public C API and is never staged in product bundles.
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define TERRA_BATCH_ABI_VERSION 55U
typedef struct terra_context terra_context;
enum { TERRA_OK = 0U, TERRA_WAITING = 1U, TERRA_CAPACITY = 2U, TERRA_INVALID = 3U, TERRA_BAD_RECORD = 4U };
enum { TERRA_RECORD_OK = 0U, TERRA_RECORD_NO_DATA = 1U, TERRA_RECORD_FAILED = 2U, TERRA_RECORD_RETRY = 3U };
enum { TERRA_BATCH_VALID = 1U, TERRA_BATCH_FINISHED = 2U, TERRA_BATCH_CONSISTENT = 4U, TERRA_BATCH_CONVERGED = 8U };
enum { TERRA_BUDGET_TERMINAL_CURVATURE_ONLY = 1U, TERRA_BUDGET_ALLOW_SPECULATIVE = 2U };
#define TERRA_BUDGET_HORIZON_BASE_RING 4U
#define TERRA_DRAW_BASE_RING 4U
#define TERRA_DRAW_TERMINAL_NO_DATA 8U

typedef struct terra_config {
  uint32_t struct_size, api_version, dimension, maximum_level;
  uint32_t maximum_nodes, record_bytes, height_bytes, data_level_count; /* 0 unknown, otherwise declared last DEM level + 1 */
  double radius, height_scale;
  double minimum_u, minimum_v, maximum_u, maximum_v;
  uint32_t planar_level, reserved;
} terra_config;

typedef struct terra_camera {
  uint32_t width, height, model, reserved; /* 0 orbit, 1 fixed eye */
  double longitude, latitude, range, tilt, yaw, target_height, vertical_fov;
} terra_camera;

typedef struct terra_camera_snapshot { double position[3], projection_view[16], range, near_plane, far_plane; } terra_camera_snapshot;

typedef struct terra_budget {
  uint32_t height_operations, input_changes, priority_updates, topology_changes;
  uint32_t request_frontier, maximum_nodes, mesh_bytes, maximum_splits;
  uint32_t coarsening_only, flags; /* bit 0: terminal_curvature_only, bit 1: allow_speculative_requests, bit 2: horizon_base_ring, bits 8..17: max_horizon_fragments */
  double threshold, maximum_milliseconds;
  uint32_t maximum_imagery_anchor_depth, maximum_data_level; /* maximum_data_level: 0=unset/auto from dataset */
  double imagery_anchor_span;
} terra_budget;

typedef struct terra_progress {
  uint64_t revision;
  uint32_t flags; /* valid=1, snapshot=2, work pending=4, capacity pending=8 */
  uint32_t patch_count, node_count, topology_changes, priority_updates, pending_priorities;
  uint32_t height_operations, heights_built, input_changes, pending_heights, pending_inputs, reserved;
  float requested_threshold, feasible_threshold;
} terra_progress;

typedef struct terra_request {
  uint32_t kind, level;
  int32_t i, j, k;
  float priority;
  uint32_t flags; /* input present=1, ready=2, failed=4, speculative=8 */
  uint32_t status;
} terra_request;

typedef struct terra_record {
  uint32_t kind, level;
  int32_t i, j, k;
  uint32_t status, flags, bytes; /* NO_DATA flag 1: declared descendant termination */
  const uint8_t* data;
} terra_record;

typedef struct terra_batch { uint32_t written, work_count, flags, reserved; } terra_batch;
typedef struct terra_cut_progress {
  uint64_t revision;
  uint32_t handle, captured_patches, patch_count, flags; /* complete=1 */
} terra_cut_progress;

typedef struct terra_draw {
  uint32_t slot, level;
  int32_t i, j, k;
  uint32_t fragment, flags, uv_pattern; /* valid=1, visible=2, base_ring=4, terminal_no_data=8; UINT32_MAX: explicit UV */
  int32_t anchor_level, anchor_row, anchor_column;
  uint32_t data_level;
  uint64_t height_revision;
  double origin[3], minimum_height, maximum_height, sample_spacing_metres;
} terra_draw;
typedef struct terra_ground_sample {
  uint32_t next_slot, slot, found, finished;
  double height_metres;
} terra_ground_sample;

typedef struct terra_height_state {
  uint32_t state, reasons, available, level, data_level, peak_bytes, count, terminal;
  double height_metres, spacing_metres, terminal_maximum_metres;
  double terminal_corners[3][3];
} terra_height_state;

uint32_t terra_height_begin(terra_context*, uint32_t id, double u, double v, double spacing,
                            uint32_t maximum_level, uint32_t maximum_bytes);
uint32_t terra_height_step(terra_context*, uint32_t id, const terra_record* record,
                           terra_height_state*, terra_request* requests, uint32_t capacity);
uint32_t terra_height_end(terra_context*, uint32_t id);

typedef struct terra_buffers {
  const void* positions;
  const void* uv;
  uint32_t position_bytes, uv_bytes, first_vertex, vertex_count;
} terra_buffers;
typedef struct terra_shaded_vertex {
  float position[3];
  int8_t normal[4];
} terra_shaded_vertex;
enum { TERRA_GEOMETRY_NORMALS = 1U, TERRA_GEOMETRY_PACK = 2U, TERRA_GEOMETRY_METRIC = 3U };
typedef struct terra_geometry {
  const float* positions; /* (dimension + 1) * (dimension + 2) / 2 xyz triples */
  const uint16_t* sources;
  const double* weights;
  const float* uv;
  const uint8_t* cells;
  const uint16_t* indices;
  int8_t* normals;
  terra_shaded_vertex* vertices;
  double* metric;
  uint32_t dimension, vertex_count, index_count, globe, reserved;
  double origin[3];
} terra_geometry;
typedef struct terra_shared_buffer { const void* data; uint32_t bytes; } terra_shared_buffer;
typedef struct terra_eviction { uint32_t level; int32_t i, j, k; uint32_t kind, node; } terra_eviction;
typedef struct terra_stats {
  uint32_t nodes, record_bytes, height_bytes, work_bytes, record_peak, height_peak;
  uint32_t capture_metadata_bytes, shared_bytes, sample_workspace_bytes, captures;
} terra_stats;

uint32_t terra_abi_version(void);
/* Constant uint32 sizes in declaration order: config/camera/snapshot/budget/
   progress/request/record/batch/cut/draw/buffers/shared/eviction/stats/
   ground/height/geometry. */
const uint32_t* terra_layout(void);
terra_context* terra_create(const terra_config* config);
void terra_destroy(terra_context* context);
uint32_t terra_set_camera(terra_context* context, const terra_camera* camera);
uint32_t terra_get_camera_snapshot(const terra_context* context, terra_camera_snapshot* output);
uint32_t terra_step(terra_context* context, const terra_budget* budget, terra_progress* output);
uint32_t terra_get_pending_requests(terra_context* context, uint32_t revision_low, uint32_t revision_high,
    uint32_t begin, terra_request* output, uint32_t capacity, uint32_t maximum_work, terra_batch* batch);
/* At most 32 records per call. Invalid rows report independently; an invalid
   batch envelope has no effects. FAILED/RETRY never decode or flatten terrain. */
uint32_t terra_submit_records(terra_context* context, const terra_record* records, uint32_t count, uint32_t* statuses);
uint32_t terra_begin_cut(terra_context* context, uint32_t revision_low, uint32_t revision_high, terra_cut_progress* output);
uint32_t terra_capture_cut(terra_context* context, uint32_t handle, uint32_t maximum_patches, terra_cut_progress* output);
uint32_t terra_read_draws(const terra_context* context, uint32_t handle, uint32_t first_slot,
    terra_draw* output, uint32_t capacity, terra_batch* batch);
/* Borrowed views expire at the next Wasm call. Consume/copy synchronously.
   Each operation samples <=1024 vertices into a single reusable workspace. */
uint32_t terra_sample_surface(terra_context* context, uint32_t handle, uint32_t slot,
    uint32_t first_vertex, uint32_t vertex_count, terra_buffers* output);
/* Caller-owned scratch. Run the normal, vertex and metric passes in order.
   Each metric step indexes triangles. Both other passes index vertices. */
uint32_t terra_prepare_geometry(const terra_geometry* geometry, uint32_t pass,
    uint32_t first, uint32_t count);
/* Scan a bounded portion of one immutable cut in geometric slot order. */
uint32_t terra_query_height(const terra_context* context, uint32_t handle, uint32_t first_slot,
    uint32_t maximum_slots, double longitude, double latitude, terra_ground_sample* output);
/* pattern 0..7: shared Float32 UV; UINT32_MAX: Uint16 strip indices. */
uint32_t terra_get_shared_buffer(const terra_context* context, uint32_t pattern, terra_shared_buffer* output);
uint32_t terra_release_cut(terra_context* context, uint32_t handle);
uint32_t terra_evict(terra_context* context, const terra_eviction* entries, uint32_t count, uint32_t* statuses);
uint32_t terra_get_stats(const terra_context* context, terra_stats* output);
void* terra_alloc(uint32_t bytes);
void terra_free(void* pointer);

#ifdef __cplusplus
}
#endif
#endif
