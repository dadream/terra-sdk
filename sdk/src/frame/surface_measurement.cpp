#include <terra/frame/surface_measurement.hpp>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <limits>
#include <utility>

#if defined(__EMSCRIPTEN__)
extern "C" double terra_monotonic_milliseconds();
#endif

namespace terra { namespace frame {
namespace {
double measurement_clock() {
#if defined(__EMSCRIPTEN__)
  return terra_monotonic_milliseconds();
#else
  return std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
#endif
}
bool waiting(surface_projection_status s) {
  return s==surface_projection_status::waiting_for_workspace||s==surface_projection_status::waiting_for_regions||
    s==surface_projection_status::waiting_for_subdivision;
}
}

surface_measurement_work::surface_measurement_work(surface_model model,triangle_projection_context projection,
    core::payload_budget budget,surface_measurement_options options)
    :model_(std::move(model)),projection_(model_,projection,std::move(budget),std::move(options)) {
  if(!model_)status_=surface_measurement_status::invalid_input;
}
surface_measurement_progress surface_measurement_work::progress(std::size_t operations)const {
  return {status_,operations,required_,regions_,hull_,copied_,hull_copied_,normalized_};
}
bool surface_measurement_work::admit_work(core::payload_budget::credit& credit) {
  if(status_!=surface_measurement_status::waiting_for_work||!projection_.admit(credit))return false;
  status_=surface_measurement_status::measuring;required_=0U;return true;
}
bool surface_measurement_work::admit_input(imagery_controller& destination,const imagery::node_key& source,
    std::uint64_t maximum) {
  if(status_!=surface_measurement_status::waiting_for_input||maximum<required_)return false;
  imagery_input_work next;
  if(!destination.stage_input(next,1U,1U,regions_,hull_,maximum)||
      !next.append_surface(0U,source,regions_,hull_))return false;
  input_=std::move(next);status_=surface_measurement_status::copying;required_=0U;return true;
}
surface_measurement_progress surface_measurement_work::step(std::size_t maximum,double milliseconds) {
  using status=surface_measurement_status;
  std::size_t operations=0U;
  if(!std::isfinite(milliseconds)||milliseconds<0.0){status_=status::invalid_input;return progress(0U);}
  if(status_==status::waiting_for_work||status_==status::measuring) {
    const auto p=projection_.step(maximum,milliseconds);operations=p.operations;
    if(waiting(p.status)){status_=status::waiting_for_work;required_=p.required_work_bytes;}
    else if(p.status==surface_projection_status::complete) {
      summary_=projection_.summary();regions_=p.output_count;hull_=model_.layout().hull_count();
      const auto bytes=imagery_input_work::work_bytes(1U,1U,regions_,hull_);
      if(bytes==std::numeric_limits<std::uint64_t>::max()||bytes>std::numeric_limits<std::size_t>::max())
        status_=status::invalid_input;
      else {required_=std::size_t(bytes);status_=status::waiting_for_input;}
    }else if(p.status==surface_projection_status::allocation_failed)status_=status::allocation_failed;
    else if(p.status==surface_projection_status::invalid_input||p.status==surface_projection_status::source_unavailable)
      status_=status::invalid_input;
    else if(p.status==surface_projection_status::internal_error||p.status==surface_projection_status::resource_limit)
      status_=status::internal_error;
    return progress(operations);
  }
  const auto start=measurement_clock();
  while(operations<maximum&&(status_==status::copying||status_==status::normalizing)) {
    const auto allowance=std::min(std::size_t(256),maximum-operations);
    if(status_==status::copying) {
      if(copied_<regions_) {
        const auto count=std::min(allowance,regions_-copied_);
        if(!input_.append_regions(projection_,copied_,count)){status_=status::internal_error;break;}
        copied_+=count;operations+=count;
      }else if(hull_copied_<hull_) {
        const auto count=std::min(allowance,hull_-hull_copied_);
        if(!input_.append_hull(model_.layout(),hull_copied_,count)){status_=status::internal_error;break;}
        hull_copied_+=count;operations+=count;
      }else {
        projection_.cancel();model_=surface_model();
        status_=status::normalizing;++operations;
      }
    }else {
      std::size_t count=0U;
      if(!input_.normalize_surface(allowance,count)){status_=status::internal_error;break;}
      normalized_+=count;operations+=count;
      if(normalized_==regions_) {
        result_=input_.take_surface();
        status_=result_?status::complete:status::internal_error;
        if(!count)++operations;
      }
    }
    if(milliseconds>0.0&&measurement_clock()-start>=milliseconds)break;
  }
  return progress(operations);
}
std::shared_ptr<const imagery_surface_input> surface_measurement_work::take_input() {
  if(status_!=surface_measurement_status::complete)return {};
  return std::move(result_);
}
void surface_measurement_work::cancel() {
  projection_.cancel();model_=surface_model();input_.cancel();result_.reset();required_=0U;
  status_=surface_measurement_status::cancelled;
}
} }
