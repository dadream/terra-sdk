#ifndef TERRA_FRAME_TERRAIN_STORAGE_HPP
#define TERRA_FRAME_TERRAIN_STORAGE_HPP

#include <terra/frame/height_storage.hpp>
#include <terra/frame/lod.hpp>
#include <terra/frame/record_storage.hpp>

#include <array>
#include <cstddef>
#include <cstdint>
#include <memory>

namespace terra {
namespace frame {

struct terrain_storage_limits {
  std::size_t maximum_nodes = 4096U;
  std::size_t maximum_record_bytes = 4U * 1024U * 1024U;
  std::size_t maximum_height_bytes = 16U * 1024U * 1024U;
  bool compact_heights = false;
};

enum class terrain_storage_status { ok, waiting, capacity, invalid_argument, invalid_record };
enum class terrain_input_state { missing, present, ready };

struct terrain_height_view {
  // An immutable lease. Cache eviction/reconstruction cannot change its data
  // or refund its physical payload while a snapshot still holds this handle.
  std::shared_ptr<const height_storage::block> samples;
  core::grid_diamond diamond;
  std::array<std::uint64_t, 2U> revisions{{0U, 0U}};
  std::array<std::uint32_t, 2U> data_levels{{0U, 0U}};
  std::array<double, 2U> data_spacing{{0.0, 0.0}};
  std::array<double, 2U> minimum{{0.0, 0.0}}, maximum{{0.0, 0.0}};
};

struct terrain_storage_change {
  lod_detail_key key;
  bool root_ready = false, detail_ready = false;
  std::uint8_t fragment_mask = 0U;
  std::array<lod_height_range, 2U> ranges;
};

struct terrain_storage_stats {
  std::size_t nodes = 0U;
  std::size_t record_bytes = 0U, height_bytes = 0U, work_bytes = 0U;
  std::size_t record_peak_bytes = 0U, height_peak_bytes = 0U;
};

// Bounded CBDAM input/reconstruction storage. It owns no camera, network,
// renderer, scheduler or display cut. Its caller chooses demand and eviction;
// incremental changes feed the LOD controller without rebuilding input vectors.
class terrain_storage {
 public:
  terrain_storage(std::uint32_t dimension, double height_scale, const terrain_storage_limits& limits, double radius = 6378137.0,
      const core::bounds2d& bounds = core::bounds2d({{-180.0, -90.0}}, {{180.0, 90.0}}));
  ~terrain_storage();
  terrain_storage(const terrain_storage&) = delete;
  terrain_storage& operator=(const terrain_storage&) = delete;

  bool configured() const;
  terrain_storage_status observe(const lod_patch& patch);
  // One record decode per call; encoded input is borrowed only during the call.
  terrain_storage_status submit(lod_record_kind kind, const lod_detail_key& key,
                                 const std::uint8_t* data, std::size_t bytes);
  // Only a confirmed DETAIL absence (or declared dataset termination) may call
  // this. A generic HTTP failure must not enter this storage as zero residuals.
  // Local absence alone says nothing about finer residuals. Inheritance also
  // requires the source's explicit descendant-termination guarantee.
  terrain_storage_status confirm_no_data(const lod_detail_key& key, bool descendant_termination = false);
  terrain_input_state input_state(lod_record_kind kind, const lod_detail_key& key) const;
  bool has_input(lod_record_kind kind, const lod_detail_key& key) const;
  bool ready(lod_record_kind kind, const lod_detail_key& key) const;
  // At most one root reconstruction or four-child wavelet refinement. A caller
  // must separately bound the number of these non-preemptible operations.
  terrain_storage_status reconstruct(lod_record_kind kind, const lod_detail_key& key, bool& built);
  bool read_height(const lod_detail_key& key, terrain_height_view& output) const;
  std::size_t read_changes(terrain_storage_change* output, std::size_t capacity);
  std::size_t pending_change_count() const;
  bool erase_record(lod_record_kind kind, const lod_detail_key& key);
  // Root coverage is permanent. Other nodes may be removed only after the
  // caller removes them from its required inputs. Existing leases stay valid.
  bool erase_node(const lod_detail_key& key);
  terrain_storage_stats stats() const;

 private:
  friend class terrain_model;
  bool next_height_node(lod_detail_key& cursor, core::grid_diamond& diamond) const;
  struct implementation;
  std::unique_ptr<implementation> implementation_;
};

}  // namespace frame
}  // namespace terra

#endif
