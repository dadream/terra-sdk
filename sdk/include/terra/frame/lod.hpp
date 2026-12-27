#ifndef TERRA_FRAME_LOD_HPP
#define TERRA_FRAME_LOD_HPP

#include <terra/core/grid.hpp>
#include <terra/frame/camera.hpp>
#include <terra/frame/input_identity.hpp>

#include <cstddef>
#include <cstdint>
#include <memory>
#include <vector>

namespace terra {
namespace frame {

struct lod_patch {
  std::size_t level = 0U;
  core::grid_point id{{0, 0, 0}};
  bool visible = false;
  bool base_ring = false;
  bool terminal_no_data = false;
  float priority = 0.0F;
  std::array<core::grid_point, 4> corners{{}};
  std::uint8_t fragment_mask = 0U;

  bool has_fragment(std::size_t fragment) const {
    return fragment < 2U &&
           (fragment_mask & (std::uint8_t(1U) << fragment)) != 0U;
  }
};

enum class lod_record_kind : std::uint8_t {
  root = 1U,
  detail = 2U
};

struct lod_detail_key {
  std::size_t level = 0U;
  core::grid_point id{{0, 0, 0}};
};

struct lod_record_request {
  lod_record_kind kind = lod_record_kind::detail;
  lod_patch patch;
  bool speculative = false;
};

struct lod_cut {
  // Actual indexed inputs consumed by this call, not post-production caches.
  lod_input_receipt resource_input;
  membership_receipt core_all, core_visible;
  bool complete = false;
  bool converged = false;
  std::size_t change_count = 0U;
  std::size_t priority_update_count = 0U;
  std::size_t pending_priority_update_count = 0U;
  // Another bounded slice can resume interrupted work; waiting for records
  // alone does not exhaust a work budget, even if cut construction was slow.
  bool budget_exhausted = false;
  bool limited_by_capacity = false;
  float requested_threshold = 0.0F;
  float feasible_threshold = 0.0F;
  std::size_t node_count = 0U;
  std::size_t graph_level_count = 0U;
  std::vector<std::size_t> leaf_count_by_level;
  std::vector<lod_patch> patches;
  std::vector<lod_record_request> record_requests;
};

struct lod_height_range {
  // Reconstructed samples of one fragment. Cached data on the other side and
  // descendant relief are outside this fragment's visibility/error domain.
  lod_detail_key key;
  std::uint32_t fragment = 0U;
  double minimum = 0.0;
  double maximum = 0.0;
};

struct lod_resource_state {
  // A nonzero revision lets a resource owner avoid rebuilding the index on
  // unchanged steps. Zero retains compatibility with callers using vectors.
  std::uint64_t revision = 0U;
  std::vector<lod_detail_key> available_roots;
  std::vector<lod_detail_key> available_details;
  std::vector<lod_detail_key> unavailable_details;
  std::uint64_t height_revision = 0U;
  std::vector<lod_height_range> height_ranges;
};

struct lod_update_budget {
  std::size_t maximum_change_count = 32U;
  std::size_t maximum_priority_update_count = 256U;
  // Bound dependency discovery independently of this slice's topology credit.
  // A paused publication must retain the inputs its next slice still needs.
  // Zero disables speculative requests, not inputs of the selected surface.
  std::size_t maximum_request_frontier_count = 32U;
  // Zero disables the clock limit, allowing deterministic native/Wasm tests.
  double maximum_elapsed_milliseconds = 4.0;
  // Capacity limits admission of data-ready local splits, never the requested
  // error. Unmet demand survives until coarsening or a budget change frees space.
  std::size_t maximum_node_count = 0U;
  // Positions plus unique certified UV layouts, including persistent roots.
  // Old display cuts and production overlap have separate resource admission.
  std::size_t maximum_visible_mesh_bytes = 0U;
  std::size_t maximum_split_count = 0U;
  // Recover publication capacity without adding another refinement dependency.
  bool coarsening_only = false;
  // Optional angular span covered by the two image cells across an anchor.
  // Zero leaves the fixed-terrain-SSE reference path unchanged.
  double imagery_anchor_span = 0.0;
  std::size_t maximum_imagery_anchor_depth = 0U;
  // Optional per-view DEM data-level ceiling (0 = unset / auto from dataset).
  std::size_t maximum_data_level = 0U;
  // When true, zero-residual nodes past data_level + 1 switch to spherical
  // chord sagitta error and stop forcing even-patch imagery subdivision.
  bool terminal_curvature_only = false;
  // When true, emit bounded +1 speculative child detail requests strictly
  // below effective maximum_data_level.
  bool allow_speculative_requests = false;
  // Unified omnidirectional HorizonBaseRing for off-frustum front-hemisphere
  // surround (0 disables ring).
  double base_ring_radius_metres = 0.0;
  float base_ring_threshold = 0.0F;
  std::size_t max_horizon_fragments = 150U;
  std::size_t horizon_max_level = 18U;
};

struct lod_progress {
  bool valid = false;
  // Priority evaluation must be coherent before a caller may read this cut.
  // This does not mean refinement has converged or geometry has been uploaded.
  bool snapshot_ready = false;
  bool budget_exhausted = false;
  bool limited_by_capacity = false;
  std::uint64_t snapshot_revision = 0U;
  std::size_t change_count = 0U;
  std::size_t priority_update_count = 0U;
  std::size_t pending_priority_update_count = 0U;
  std::size_t node_count = 0U;
  std::size_t patch_count = 0U;
  float requested_threshold = 0.0F;
  float feasible_threshold = 0.0F;
};

struct lod_record_batch {
  bool valid = false;
  bool finished = false;
  bool consistent = true;
  // Meaningful only when finished. Includes the advance's work/capacity state.
  bool converged = false;
  std::size_t written = 0U;
  std::size_t work_count = 0U;
};

// "blocked" retains the coarse leaf; it never authorizes zero residuals.
// The record/height owner marks ready only after valid inputs are usable.
enum class lod_record_state { missing, ready, blocked };

class cylindrical_lod_controller {
 public:
  cylindrical_lod_controller();
  ~cylindrical_lod_controller();

  cylindrical_lod_controller(const cylindrical_lod_controller&) = delete;
  cylindrical_lod_controller& operator=(
      const cylindrical_lod_controller&) = delete;

  void clear();
  void configure(double radius, std::uint32_t patch_dimension,
                 std::size_t maximum_level = 40U,
                 std::size_t maximum_node_count = 65536U);
  lod_cut update(float threshold, const camera_snapshot& camera,
                 const lod_resource_state& resources,
                 std::size_t maximum_change_count = 32U);
  lod_cut update_step(float threshold, const camera_snapshot& camera,
                      const lod_resource_state& resources,
                      const lod_update_budget& budget);
  // Advance priority/topology work without copying, sorting or hashing a cut.
  // Resource-index synchronization is still separate from those work bounds.
  lod_progress advance(float threshold, const camera_snapshot& camera,
                       const lod_resource_state& resources,
                       const lod_update_budget& budget);
  // Incremental input mode: select it after configure, instead of supplying
  // full resource vectors. Mixing modes is rejected until clear/configure.
  // Each edit invalidates the snapshot; inherited height updates are charged
  // to the next advance's priority-work budget, one node at a time.
  bool set_record_state(lod_record_kind kind, const lod_detail_key& key,
                        lod_record_state state);
  bool set_height_range(const lod_height_range& range, bool present = true);
  // Dataset DEM depth (0 = unknown, otherwise last DEM level + 1) and per-node
  // reconstructed data_level / terminal-absence state for post-DEM stopping.
  void set_data_level_count(std::size_t count);
  bool set_node_data_level(const lod_detail_key& key, std::uint32_t data_level,
                           bool terminal, bool present = true);
  lod_progress advance(float threshold, const camera_snapshot& camera,
                       const lod_update_budget& budget);
  // Copy at most capacity members in dense order, without allocation. The
  // revision expires on every advance/update, clear or configure. A stale
  // revision or invalid range returns false and writes no output members.
  bool read_active_patches(std::uint64_t revision, std::size_t first,
                           lod_patch* output, std::size_t capacity,
                           std::size_t& written) const;
  // One request cursor per controller, invalidated by the same revision rules.
  // Duplicate keys are priority updates: retain their maximum priority. The
  // bounded traversal covers roots, active ancestors and the requested frontier.
  bool begin_record_requests(std::uint64_t revision);
  lod_record_batch read_record_requests(std::uint64_t revision,
                                        lod_record_request* output,
                                        std::size_t capacity,
                                        std::size_t maximum_work_count);

 private:
  friend class terrain_model;
  bool contains_node(const lod_detail_key& key) const;
  lod_progress advance(float threshold, const camera_snapshot& camera,
                       const lod_update_budget& budget, const class step_clock& clock);
  struct implementation;
  std::unique_ptr<implementation> implementation_;
};

lod_cut select_procedural_cylindrical_lod(
    double radius, std::uint32_t patch_dimension, float threshold,
    const camera_snapshot& camera, std::size_t maximum_level = 40U,
    std::size_t maximum_node_count = 65536U);

lod_cut select_procedural_cylindrical_lod(
    double radius, std::uint32_t patch_dimension, float threshold,
    const camera_snapshot& camera, std::size_t maximum_level,
    std::size_t maximum_node_count,
    const std::vector<lod_detail_key>& unavailable_details);

lod_cut select_fixed_planar_lod(
    std::uint32_t patch_dimension, std::size_t target_level,
    std::size_t maximum_level = 12U,
    std::size_t maximum_node_count = 65536U);

}  // namespace frame
}  // namespace terra

#endif  // TERRA_FRAME_LOD_HPP
