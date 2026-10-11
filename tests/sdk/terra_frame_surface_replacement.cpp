#include <terra/frame/surface_replacement.hpp>
#include <algorithm>
#include <limits>
#include <stdexcept>
#include <vector>

using terra::frame::replacement_point;
using terra::frame::surface_replacement_plan;
using points = std::vector<replacement_point>;
using groups = std::vector<std::vector<std::uint32_t>>;
void expect(bool value) { if (!value) throw std::runtime_error("replacement boundary contract failed"); }
points triangle(std::int64_t ax, std::int64_t ay, std::int64_t bx, std::int64_t by,
                std::int64_t cx, std::int64_t cy) {
  points result;
  const std::int64_t x[] = {ax,bx,cx}, y[] = {ay,by,cy};
  for (int i = 0; i < 3; ++i) {
    const int j = (i + 1) % 3;
    result.push_back({x[i],y[i],{{double(x[i]),double(y[i]),0.0}}});
    const auto u = (x[i]+x[j])/2, v = (y[i]+y[j])/2;
    result.push_back({u,v,{{double(u),double(v),0.0}}});
  }
  return result;
}
groups finish(surface_replacement_plan& plan) {
  std::size_t steps = 0;
  while (!plan.step(1)) expect(++steps < 10000);
  expect(plan.valid());
  groups result;
  for (const auto& m : plan.members()) {
    if (result.size() <= m.group) result.resize(m.group + 1U);
    result[m.group].push_back(m.resource_id);
  }
  for (auto& group : result) std::sort(group.begin(), group.end());
  std::sort(result.begin(), result.end());
  return result;
}
int main() {
  const auto a = triangle(0,0,4,0,0,4), b = triangle(4,4,0,4,4,0);
  surface_replacement_plan reversed(2,6,false);
  auto backwards = a; std::reverse(backwards.begin(), backwards.end());
  expect(reversed.add(1,false,a) && reversed.add(3,true,backwards));
  expect(finish(reversed) == groups{{1,3}});
  for (const bool changed : {false,true}) {
    auto c = a, d = b;
    if (changed) for (auto* p : {&c,&d}) for (auto& point : *p)
      if (point.u == 2 && point.v == 2) point.world[2] = 0.1;
    surface_replacement_plan plan(4,6,false);
    expect(plan.add(1,false,a) && plan.add(2,false,b) && plan.add(3,true,c) && plan.add(4,true,d));
    expect(finish(plan) == (changed ? groups{{1,2,3,4}} : groups{{1,3},{2,4}}));
  }
  for (const bool reverse : {false,true}) {
    surface_replacement_plan plan(5,6,false);
    expect(plan.add(1,reverse,a) && plan.add(2,reverse,b) &&
      plan.add(5,!reverse,triangle(0,0,4,0,2,2)) && plan.add(6,!reverse,triangle(0,0,2,2,0,4)) &&
      plan.add(2,!reverse,b));
    expect(finish(plan) == groups{{1,5,6},{2,2}});
  }
  constexpr std::int64_t seam = std::int64_t(4)<<28;
  auto east = triangle(seam-4,0,seam,0,seam,4), west = a;
  auto next_east = east, next_west = west;
  for (auto& p : next_east) if (p.u == seam) p.world[2] = 0.1;
  for (auto& p : next_west) if (p.u == 0) p.world[2] = 0.1;
  surface_replacement_plan globe(4,6,true);
  expect(globe.add(10,false,east) && globe.add(11,false,west) && globe.add(12,true,next_east) && globe.add(13,true,next_west));
  expect(finish(globe) == groups{{10,11,12,13}});
  surface_replacement_plan invalid(1,6,false);
  expect(!invalid.add(1,false,{{0,0,{{0,0,0}}},{0,0,{{0,0,0}}},{0,1,{{0,1,0}}}}));
  expect(!invalid.valid());
  expect(surface_replacement_plan::payload_bound(1000,192) < 32U*1024U*1024U);
  expect(surface_replacement_plan::payload_bound(std::numeric_limits<std::size_t>::max(),192) == std::numeric_limits<std::size_t>::max());
  surface_replacement_plan empty(0,6,false); expect(finish(empty).empty());
}
