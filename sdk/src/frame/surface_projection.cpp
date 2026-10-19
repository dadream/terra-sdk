#include <terra/frame/surface_projection.hpp>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <new>
#include <type_traits>
#include <utility>

#if defined(__EMSCRIPTEN__)
extern "C" double terra_monotonic_milliseconds();
#endif

namespace terra {
namespace frame {
namespace {
double milliseconds() {
#if defined(__EMSCRIPTEN__)
  return terra_monotonic_milliseconds();
#else
  return std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count();
#endif
}
constexpr auto complete = surface_projection_status::complete;
constexpr std::size_t maximum_rows = 1048576U;
double minimum(double a,double b) {
  if(std::isnan(a)||std::isnan(b))return std::numeric_limits<double>::quiet_NaN();
  if(a==0.0&&b==0.0)return std::signbit(a)||std::signbit(b)?-0.0:0.0;
  return a<b?a:b;
}
double maximum(double a,double b) {
  if(std::isnan(a)||std::isnan(b))return std::numeric_limits<double>::quiet_NaN();
  if(a==0.0&&b==0.0)return !std::signbit(a)||!std::signbit(b)?0.0:-0.0;
  return a>b?a:b;
}
}

struct surface_projection_work::state {
  static constexpr std::uint32_t page_size = 32U;
  struct page {
    std::uint32_t first = UINT32_MAX;
    float xyz[page_size*3U],uv[page_size*2U];
  } pages[3];
  projected_triangle projected;
  std::size_t cursor = 0U, rows = 0U, fan = 0U;
  measurement_region* input = nullptr;
  core::payload_budget::credit input_credit,compaction_credit;
  typename std::aligned_storage<sizeof(region_compaction_work),alignof(region_compaction_work)>::type compaction_storage;
  bool compaction_live = false;
  region_compaction_work* compactor() {return reinterpret_cast<region_compaction_work*>(&compaction_storage);}
  const region_compaction_work* compactor() const {return reinterpret_cast<const region_compaction_work*>(&compaction_storage);}
  ~state() {
    if(compaction_live)compactor()->~region_compaction_work();
    // Semantic rows are trivially destructible; there is no unbounded element
    // destruction loop or materialized full output. Free storage before credit.
    static_assert(std::is_trivially_destructible<measurement_region>::value,"Row lifetime needs explicit disposal");
    ::operator delete(input); input_credit.clear(); compaction_credit.clear();
  }
  bool sample(const surface_source& source,const std::uint16_t* indices,triangle_projection_input& out) {
    for(std::size_t i=0U;i<3U;++i) {
      const auto id=indices[i];if(id>=source.vertex_count())return false;
      const auto first=id/page_size*page_size;
      auto& page=pages[(first/page_size)%3U];
      if(page.first!=first) {
        if(source.read(first,std::min(std::uint32_t(page_size),source.vertex_count()-first),page.xyz,page.uv)!=surface_mesh_status::ok)return false;
        page.first=first;
      }
      const auto index=id-first;
      std::copy_n(page.xyz+index*3U,3U,out.positions.begin()+i*3U);
      std::copy_n(page.uv+index*2U,2U,out.uv.begin()+i*2U);
    }
    return true;
  }
  bool project(const surface_source& source,const surface_triangle_view& triangles,
               const triangle_projection_context& projection) {
    triangle_projection_input input;
    return sample(source,triangles.indices+cursor*3U,input)&&project_imagery_triangle(projection,input,projected);
  }
  bool visible() const {
    return projected.vertex_count>=3U&&projected.bounds[2]>projected.bounds[0]&&projected.bounds[3]>projected.bounds[1];
  }
};

surface_projection_work::surface_projection_work(surface_source source,surface_triangle_view triangles,
    triangle_projection_context projection,core::payload_budget budget)
    :source_(std::move(source)),triangles_(std::move(triangles)),projection_(std::move(projection)),budget_(std::move(budget)) {
  if(!source_.valid()||!valid_triangle_projection_context(projection_)||projection_.origin!=source_.origin()||
      triangles_.count%3U||(triangles_.count&&!triangles_.indices)||triangles_.count/3U>maximum_rows)
    status_=surface_projection_status::invalid_input;
}
surface_projection_work::~surface_projection_work(){cancel();}
void surface_projection_work::state_deleter::operator()(state* p)const{if(p){p->~state();::operator delete(p);}}

surface_projection_progress surface_projection_work::progress(std::size_t operations) const {
  surface_projection_progress out;out.status=status_;out.operations=operations;out.total_operations=total_operations_;
  out.raw_count=raw_count_;
  if(status_==surface_projection_status::waiting_for_workspace)out.required_work_bytes=sizeof(state);
  if(status_==surface_projection_status::waiting_for_regions)
    out.required_work_bytes=raw_count_*sizeof(measurement_region)+region_compaction_work::work_bytes(raw_count_,raw_count_);
  if(status_==complete&&state_&&state_->compaction_live)out.output_count=state_->compactor()->step(0U).output_count;
  return out;
}
bool surface_projection_work::admit() {
  const auto bytes=progress(0U).required_work_bytes;if(!bytes)return false;
  core::payload_budget::credit credit;if(!budget_.reserve(bytes,credit))return false;
  return admit(credit);
}
bool surface_projection_work::admit(core::payload_budget::credit& credit) {
  const auto bytes=progress(0U).required_work_bytes;
  if(!bytes||!credit.is_work_credit()||!credit.belongs_to(budget_)||credit.bytes()!=bytes)return false;
  if(status_==surface_projection_status::waiting_for_workspace) {
    void* allocation=::operator new(sizeof(state),std::nothrow);
    if(!allocation){status_=surface_projection_status::allocation_failed;return false;}
    state_.reset(::new(allocation) state);state_credit_=std::move(credit);
    status_=surface_projection_status::counting;return true;
  }
  void* allocation=::operator new(raw_count_*sizeof(measurement_region),std::nothrow);
  if(!allocation){status_=surface_projection_status::allocation_failed;return false;}
  state_->input=static_cast<measurement_region*>(allocation);
  // Both destinations were authorized together before raw production. Splitting
  // a grant cannot expose a temporary refund or require double reservation.
  const auto compaction_bytes=region_compaction_work::work_bytes(raw_count_,raw_count_);
  if(!budget_.split_work(credit,compaction_bytes,state_->compaction_credit)) {
    ::operator delete(state_->input);state_->input=nullptr;status_=surface_projection_status::internal_error;return false;
  }
  state_->input_credit=std::move(credit);state_->cursor=state_->rows=state_->fan=0U;
  status_=surface_projection_status::generating;return true;
}

surface_projection_progress surface_projection_work::step(std::size_t maximum_operations,double window) {
  if(!maximum_operations||!std::isfinite(window)||window<0.0)return progress(0U);
  if(status_!=surface_projection_status::counting&&status_!=surface_projection_status::generating&&
      status_!=surface_projection_status::compacting)return progress(0U);
  const auto start=window>0.0?milliseconds():0.0;
  std::size_t operations=0U;
  while(operations<maximum_operations) {
    auto& s=*state_;
    if(status_==surface_projection_status::counting) {
      if(s.cursor==triangles_.count/3U) {
        status_=raw_count_?surface_projection_status::waiting_for_regions:complete;break;
      }
      if(!s.project(source_,triangles_,projection_)){status_=surface_projection_status::source_unavailable;break;}
      ++s.cursor;
      const auto& p=s.projected;
      if(p.vertex_count>=3U)summary_.center_distance=minimum(summary_.center_distance,p.center_distance);
      if(s.visible()) {
        if(std::isnan(p.pixels_per_uv)){status_=surface_projection_status::invalid_input;break;}
        const auto rows=p.vertex_count-2U;
        if(rows>maximum_rows-raw_count_){status_=surface_projection_status::resource_limit;break;}
        if(!summary_.visible) {
          summary_.uv.minimum={{p.bounds[0],p.bounds[1]}};summary_.uv.maximum={{p.bounds[2],p.bounds[3]}};
        }else for(std::size_t axis=0U;axis<2U;++axis) {
          summary_.uv.minimum[axis]=minimum(summary_.uv.minimum[axis],p.bounds[axis]);
          summary_.uv.maximum[axis]=maximum(summary_.uv.maximum[axis],p.bounds[axis+2U]);
        }
        summary_.visible=true;summary_.pixels_per_uv=maximum(summary_.pixels_per_uv,p.pixels_per_uv);raw_count_+=rows;
      }
    }else if(status_==surface_projection_status::generating) {
      if(s.fan) {
        if(s.rows==raw_count_){status_=surface_projection_status::internal_error;break;}
        auto* row=::new(static_cast<void*>(s.input+s.rows++)) measurement_region;
        row->flags=3U;auto& r=row->value;const auto& p=s.projected;
        r.triangle={{p.polygon[0],p.polygon[s.fan],p.polygon[s.fan+1U]}};
        r.projection=p.projection;r.pixels_per_uv=p.pixels_per_uv;
        r.uv.minimum=r.uv.maximum=r.triangle[0];
        for(std::size_t i=1U;i<3U;++i)for(std::size_t axis=0U;axis<2U;++axis) {
          r.uv.minimum[axis]=minimum(r.uv.minimum[axis],r.triangle[i][axis]);
          r.uv.maximum[axis]=maximum(r.uv.maximum[axis],r.triangle[i][axis]);
        }
        if(++s.fan+1U==p.vertex_count)s.fan=0U;
      }else if(s.cursor==triangles_.count/3U) {
        if(s.rows!=raw_count_){status_=surface_projection_status::internal_error;break;}
        ::new(static_cast<void*>(&s.compaction_storage)) region_compaction_work({{},s.input,s.rows},budget_);
        s.compaction_live=true;status_=surface_projection_status::compacting;
      }else {
        if(!s.project(source_,triangles_,projection_)){status_=surface_projection_status::source_unavailable;break;}
        ++s.cursor;if(s.visible())s.fan=1U;
      }
    }else if(status_==surface_projection_status::compacting) {
      const auto remaining=window>0.0?window-(milliseconds()-start):0.0;
      if(window>0.0&&remaining<=0.0)break;
      const auto p=s.compactor()->step(maximum_operations-operations,remaining);
      operations+=p.operations;
      if(p.status==region_compaction_status::waiting_for_capacity) {
        if(operations==maximum_operations)break;
        ++operations;
        if(!s.compactor()->admit(s.compaction_credit)) {
          status_=s.compactor()->step(0U).status==region_compaction_status::allocation_failed
            ?surface_projection_status::allocation_failed:surface_projection_status::internal_error;
        }
      }else if(p.status==region_compaction_status::complete)status_=complete;
      else if(p.status!=region_compaction_status::validating&&p.status!=region_compaction_status::running)
        status_=surface_projection_status::internal_error;
      if(status_==complete||status_==surface_projection_status::internal_error||
          status_==surface_projection_status::allocation_failed||
          (window>0.0&&milliseconds()-start>=window))break;
      continue;
    }else break;
    ++operations;
    if(window>0.0&&operations%64U==0U&&milliseconds()-start>=window)break;
  }
  total_operations_+=operations;return progress(operations);
}
std::size_t surface_projection_work::allocated_bytes() const {
  return state_?sizeof(state)+state_->input_credit.bytes()+
    (state_->compaction_live?state_->compactor()->allocated_bytes():0U):0U;
}
std::size_t surface_projection_work::authorized_bytes() const {
  return allocated_bytes()+(state_?state_->compaction_credit.bytes():0U);
}
bool surface_projection_work::read(std::size_t first,measurement_region* output,std::size_t capacity,std::size_t& count) const {
  count=0U;if(status_!=complete)return false;
  if(state_->compaction_live)return state_->compactor()->read(first,output,capacity,count);
  return !first&&capacity<=256U&&(!capacity||output);
}
void surface_projection_work::cancel() {
  status_=surface_projection_status::cancelled;state_.reset();state_credit_.clear();
  triangles_=surface_triangle_view();source_=surface_source();
}

} // namespace frame
} // namespace terra
