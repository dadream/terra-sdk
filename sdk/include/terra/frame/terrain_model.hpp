#ifndef TERRA_FRAME_TERRAIN_MODEL_HPP
#define TERRA_FRAME_TERRAIN_MODEL_HPP

#include <terra/frame/terrain_storage.hpp>

namespace terra {
namespace frame {

struct terrain_model_config {
  double radius = 6378137.0, height_scale = 1.0;
  std::uint32_t dimension = 64U;
  std::size_t maximum_level = 40U;
  std::size_t maximum_data_level = 40U;
  core::bounds2d bounds{{{-180.0, -90.0}}, {{180.0, 90.0}}};
  std::uint32_t planar_level = 0U;
  terrain_storage_limits storage;
};

struct terrain_step_budget {
  lod_update_budget lod;
  // Attempts as well as successful reconstructions consume credit. Record
  // decoding is a separate, caller-bounded batch input operation.
  std::size_t maximum_height_operations = 2U;
  std::size_t maximum_input_changes = 32U;
};

struct terrain_progress {
  lod_progress lod;
  std::size_t height_operations = 0U, heights_built = 0U, input_changes = 0U;
  std::size_t pending_height_operations = 0U, pending_input_changes = 0U;
  bool capacity_pending = false;
};

struct terrain_request {
  lod_record_request record;
  terrain_storage_status observation = terrain_storage_status::invalid_argument;
  bool input_present = false, ready = false, failed = false;
};

struct terrain_surface {
  lod_patch patch;
  terrain_height_view height;
};

// Numeric terrain core for the batch adapter. Network, image decoding, GPU
// admission, display/staging ownership and physical request lifetime belong to
// the host pipeline. This model only queues bounded CBDAM reconstruction work.
class terrain_model {
 public:
  explicit terrain_model(const terrain_model_config& config);
  ~terrain_model();
  terrain_model(const terrain_model&) = delete;
  terrain_model& operator=(const terrain_model&) = delete;

  bool configured() const;
  terrain_progress advance(float threshold, const camera_snapshot& camera, const terrain_step_budget& budget);
  bool begin_requests(std::uint64_t revision);
  // Bounded dependency discovery, not a globally sorted full request list.
  // Repeated keys update priority. The host merges them into its request heap.
  lod_record_batch read_requests(std::uint64_t revision, terrain_request* output,
      std::size_t capacity, std::size_t maximum_work_count);
  terrain_storage_status submit(lod_record_kind kind, const lod_detail_key& key,
      const std::uint8_t* data, std::size_t bytes);
  terrain_storage_status confirm_no_data(const lod_detail_key& key, bool descendant_termination = false);
  // Failures retain the coarse surface. false permits a later retry; neither
  // value constitutes a no-data confirmation. A valid late response is usable.
  bool set_failed(lod_record_kind kind, const lod_detail_key& key, bool failed);

  // Capture at most capacity immutable inputs. Each returned height lease can
  // outlive subsequent advances/evictions, without an uncharged payload copy.
  // Waiting may return a prefix; only a fully captured cut may be published.
  terrain_storage_status read_surfaces(std::uint64_t revision, std::size_t first,
      terrain_surface* output, std::size_t capacity, std::size_t& written) const;
  bool erase_record(lod_record_kind kind, const lod_detail_key& key);
  // Cache pressure may only evict nodes outside the current globe topology.
  // Explicit erase_node still allows callers to invalidate required inputs.
  bool evict_inactive_node(const lod_detail_key& key);
  bool erase_node(const lod_detail_key& key);
  terrain_storage_stats stats() const;

 private:
  struct implementation;
  std::unique_ptr<implementation> implementation_;
};

}  // namespace frame
}  // namespace terra
#endif
