#ifndef TERRA_FRAME_SURFACE_MEASUREMENT_HPP
#define TERRA_FRAME_SURFACE_MEASUREMENT_HPP

#include <terra/frame/imagery_input.hpp>
#include <terra/frame/surface_projection.hpp>

namespace terra { namespace frame {

enum class surface_measurement_status {
  waiting_for_work,measuring,waiting_for_input,copying,normalizing,complete,
  cancelled,invalid_input,allocation_failed,internal_error
};
struct surface_measurement_progress {
  surface_measurement_status status=surface_measurement_status::waiting_for_work;
  std::size_t operations=0U,required_work_bytes=0U,region_count=0U,hull_count=0U;
  std::size_t copied_regions=0U,copied_hull=0U,normalized_regions=0U;
};

// One immutable model/view -> compacted projection -> final canonical input.
// Input admission uses its destination controller's account. Sealing never
// changes that controller's current cut. Production scratch and source/model
// loans retire before normalization/publication; the result owns only numbers.
class surface_measurement_work {
 public:
  surface_measurement_work(surface_model model,triangle_projection_context projection,
      core::payload_budget budget,surface_measurement_options options={});
  surface_measurement_progress step(std::size_t maximum_operations,double maximum_milliseconds=0.0);
  bool admit_work(core::payload_budget::credit& credit);
  bool admit_input(imagery_controller& destination,const imagery::node_key& source,
                   std::uint64_t maximum_work_bytes);
  const surface_projection_summary& summary()const{return summary_;}
  std::size_t allocated_work_bytes()const{return projection_.authorized_bytes();}
  std::shared_ptr<const imagery_surface_input> take_input();
  void cancel();
 private:
  surface_measurement_progress progress(std::size_t operations)const;
  surface_model model_;
  surface_projection_work projection_;
  imagery_input_work input_;
  std::shared_ptr<const imagery_surface_input> result_;
  surface_measurement_status status_=surface_measurement_status::waiting_for_work;
  surface_projection_summary summary_;
  std::size_t required_=0U,regions_=0U,hull_=0U,copied_=0U,hull_copied_=0U,normalized_=0U;
};

} }
#endif
