#include <terra/frame/surface_replacement.hpp>

#include <algorithm>
#include <cmath>
#include <limits>
#include <map>
#include <set>
#include <tuple>

namespace terra {
namespace frame {
namespace {
struct line_key {
  std::int64_t dx, dy, intercept;
  bool operator<(const line_key& other) const {
    return std::tie(dx, dy, intercept) < std::tie(other.dx, other.dy, other.intercept);
  }
};
struct edge {
  std::uint32_t node = 0U, next = UINT32_MAX, slot = 0U;
  int direction = 0;
  std::int64_t lo = 0, hi = 0;
  core::vector3d a{}, b{};
};
struct event {
  std::int64_t t = 0;
  std::uint32_t edge_id = 0U;
  bool start = false;
};
struct node { std::uint32_t id = 0U, parent = 0U; bool after = false; };
std::int64_t gcd(std::int64_t a, std::int64_t b) {
  while (b) { const auto next = a % b; a = b; b = next; }
  return a;
}
}

struct surface_replacement_plan::implementation {
  std::size_t maximum_surfaces, maximum_points, maximum_edges;
  bool global, valid = true, begun = false, complete = false;
  std::vector<node> nodes;
  std::vector<edge> edges;
  std::map<line_key, std::uint32_t> lines;
  std::map<line_key, std::uint32_t>::iterator line;
  std::vector<event> events;
  std::vector<std::uint32_t> active;
  std::vector<replacement_member> output;
  std::uint32_t preparing_edge = UINT32_MAX;
  bool preparing = false;

  implementation(std::size_t surfaces, std::size_t points, bool globe)
      : maximum_surfaces(surfaces), maximum_points(points), maximum_edges(surfaces * points), global(globe) {
    if (surface_replacement_plan::payload_bound(surfaces, points) == std::numeric_limits<std::size_t>::max()) {
      valid = false; maximum_surfaces = maximum_points = maximum_edges = 0U; return;
    }
    nodes.reserve(surfaces); edges.reserve(maximum_edges);
    events.reserve(maximum_edges * 2U); active.reserve(maximum_edges);
    output.reserve(surfaces);
  }
  static bool later(const event& a, const event& b) { return a.t > b.t; }
  void enqueue(event value) {
    events.push_back(value);
    std::push_heap(events.begin(), events.end(), later);
  }
  event dequeue() {
    std::pop_heap(events.begin(), events.end(), later);
    const auto value = events.back(); events.pop_back(); return value;
  }
  std::uint32_t root(std::uint32_t id) {
    while (nodes[id].parent != id) {
      nodes[id].parent = nodes[nodes[id].parent].parent;
      id = nodes[id].parent;
    }
    return id;
  }
  void join(std::uint32_t first, std::uint32_t second) { nodes[root(second)].parent = root(first); }
  void compare(std::int64_t lo, std::int64_t hi) {
    bool compatible = true;
    for (const int direction : {-1, 1}) {
      const edge* old = nullptr;
      const edge* next = nullptr;
      std::uint32_t first = UINT32_MAX;
      std::size_t old_count = 0U, next_count = 0U;
      for (const auto id : active) {
        const auto& value = edges[id];
        if (value.direction != direction) continue;
        if (first == UINT32_MAX) first = value.node; else join(first, value.node);
        if (nodes[value.node].after) { next = &value; ++next_count; }
        else { old = &value; ++old_count; }
      }
      if (first == UINT32_MAX) continue;
      if (old_count != 1U || next_count != 1U) { compatible = false; continue; }
      const auto at = [](const edge& value, std::int64_t t, std::size_t axis) {
        return value.a[axis] + (value.b[axis] - value.a[axis]) *
            static_cast<double>(t - value.lo) / static_cast<double>(value.hi - value.lo);
      };
      for (const auto t : {lo, hi}) for (std::size_t axis = 0U; axis < 3U; ++axis)
        if (std::abs(at(*old, t, axis) - at(*next, t, axis)) > 1e-6) compatible = false;
    }
    if (!compatible && !active.empty())
      for (const auto id : active) join(edges[active.front()].node, edges[id].node);
  }
};

std::size_t surface_replacement_plan::payload_bound(std::size_t surfaces, std::size_t points) {
  // Includes worst-case explicit vector capacity, per-line map payload/headroom,
  // output grouping and one boundary's generation/sort scratch. Allocator and
  // container bookkeeping are conservative allowances, not process RSS.
  constexpr std::size_t per_edge = sizeof(edge) + 2U * sizeof(event) + sizeof(std::uint32_t);
  constexpr std::size_t per_surface = sizeof(node) + sizeof(replacement_member) + 64U + 3U * 128U;
  const auto limit = std::numeric_limits<std::size_t>::max();
  if (points < 3U || points > UINT32_MAX || surfaces > UINT32_MAX / points ||
      points > (limit - per_surface) / per_edge || points > (limit - 4096U) / 80U ||
      surfaces > (limit - points * 80U - 4096U) / (points * per_edge + per_surface)) return limit;
  return surfaces * (points * per_edge + per_surface) + points * 80U + 4096U;
}

surface_replacement_plan::surface_replacement_plan(std::size_t surfaces, std::size_t points, bool global)
    : impl_(new implementation(surfaces, points, global)) {}
surface_replacement_plan::~surface_replacement_plan() = default;

bool surface_replacement_plan::add(std::uint32_t id, bool after, std::vector<replacement_point> points) {
  auto& state = *impl_;
  if (!state.valid || state.begun || !id || state.nodes.size() >= state.maximum_surfaces ||
      points.size() < 3U || points.size() > state.maximum_points) return state.valid = false;
  constexpr std::int64_t maximum_coordinate = std::int64_t(4) << 28;
  for (const auto& point : points) {
    if (point.u < 0 || point.v < 0 || point.u > maximum_coordinate || point.v > maximum_coordinate ||
        !std::all_of(point.world.begin(), point.world.end(), [](double v) {return std::isfinite(v);}))
      return state.valid = false;
  }
  // CBDAM supplies its three edges in perimeter order. Normalize winding from
  // local differences, preserving exact tiny triangles at large grid offsets.
  double orientation = 0.0;
  for (std::size_t i = 1U; i + 1U < points.size(); ++i) {
    const auto& a = points[i]; const auto& b = points[i + 1U]; const auto& o = points[0];
    orientation += static_cast<double>(a.u - o.u) * (b.v - o.v) -
        static_cast<double>(a.v - o.v) * (b.u - o.u);
  }
  if (orientation == 0.0) return state.valid = false;
  if (orientation < 0.0) std::reverse(points.begin(), points.end());
  const auto index = static_cast<std::uint32_t>(state.nodes.size());
  state.nodes.push_back({id, index, after});
  for (std::size_t i = 0U; i < points.size(); ++i) {
    const auto& a = points[i]; const auto& b = points[(i + 1U) % points.size()];
    auto dx = b.u - a.u, dy = b.v - a.v;
    const auto divisor = gcd(std::abs(dx), std::abs(dy));
    if (!divisor) return state.valid = false;
    const auto direction = dx > 0 || (dx == 0 && dy > 0) ? 1 : -1;
    dx /= divisor * direction; dy /= divisor * direction;
    auto intercept = dx * a.v - dy * a.u;
    // Match the unified cylindrical model's two copies of the longitude seam.
    if (state.global && dx == 0 && a.u == maximum_coordinate) intercept = 0;
    constexpr std::int64_t exact_limit = std::int64_t(1) << 53;
    if (intercept < -exact_limit || intercept > exact_limit) return state.valid = false;
    const line_key key{dx, dy, intercept};
    auto found = state.lines.find(key);
    if (found == state.lines.end()) {
      if (state.lines.size() >= state.maximum_surfaces * 3U) return state.valid = false;
      found = state.lines.emplace(key, UINT32_MAX).first;
    }
    const auto& lo = direction > 0 ? a : b;
    const auto& hi = direction > 0 ? b : a;
    edge value;
    value.node = index; value.next = found->second; value.direction = direction;
    value.lo = dx ? lo.u : lo.v; value.hi = dx ? hi.u : hi.v; value.a = lo.world; value.b = hi.world;
    found->second = static_cast<std::uint32_t>(state.edges.size());
    state.edges.push_back(value);
  }
  return true;
}

bool surface_replacement_plan::step(std::size_t maximum_events) {
  auto& state = *impl_;
  if (!state.valid || state.complete) return true;
  if (!state.begun) {
    state.begun = true; state.line = state.lines.begin(); state.preparing = true;
    if (state.line != state.lines.end()) state.preparing_edge = state.line->second;
  }
  std::size_t work = 0U;
  while (state.line != state.lines.end() && work < maximum_events) {
    if (state.preparing) {
      while (state.preparing_edge != UINT32_MAX && work++ < maximum_events) {
        const auto id = state.preparing_edge; const auto& value = state.edges[id];
        state.enqueue({value.lo, id, true}); state.enqueue({value.hi, id, false});
        state.preparing_edge = value.next;
      }
      if (state.preparing_edge != UINT32_MAX) break;
      state.preparing = false;
    }
    while (!state.events.empty() && work++ < maximum_events) {
      const auto lo = state.events.front().t;
      do {
        const auto change = state.dequeue();
        auto& value = state.edges[change.edge_id];
        if (change.start) {
          value.slot = static_cast<std::uint32_t>(state.active.size());
          state.active.push_back(change.edge_id);
        } else {
          state.active[value.slot] = state.active.back();
          state.edges[state.active.back()].slot = value.slot;
          state.active.pop_back();
        }
      } while (!state.events.empty() && state.events.front().t == lo);
      if (!state.events.empty()) state.compare(lo, state.events.front().t);
    }
    if (!state.events.empty()) break;
    ++state.line; state.events.clear(); state.active.clear(); state.preparing = true;
    if (state.line != state.lines.end()) state.preparing_edge = state.line->second;
  }
  if (state.line != state.lines.end()) return false;
  std::vector<std::uint32_t> groups(state.nodes.size(), UINT32_MAX);
  std::uint32_t group_count = 0U;
  for (std::size_t i = 0U; i < state.nodes.size(); ++i) {
    const auto root = state.root(static_cast<std::uint32_t>(i));
    if (groups[root] == UINT32_MAX) groups[root] = group_count++;
    state.output.push_back({groups[root], state.nodes[i].after ? 1U : 0U, state.nodes[i].id});
  }
  state.complete = true;
  return true;
}
bool surface_replacement_plan::valid() const {return impl_->valid;}
const std::vector<replacement_member>& surface_replacement_plan::members() const {return impl_->output;}
std::vector<replacement_member> surface_replacement_plan::take_members() {return std::move(impl_->output);}

bool surface_replacement_plan::rebase(const std::vector<replacement_member>& proof,
    const std::vector<std::uint32_t>& submitted, std::vector<replacement_member>& rebased) {
  std::uint32_t groups = 0U, next = 0U;
  for (const auto& member : proof) {
    if (member.group >= proof.size() || member.after > 1U || !member.resource_id) return false;
    groups = std::max(groups, member.group + 1U);
  }
  std::vector<std::set<std::uint32_t>> before(groups), after(groups);
  std::map<std::uint32_t, std::uint32_t> membership;
  for (const auto& member : proof) {
    const auto entry = membership.emplace(member.resource_id, member.group);
    if (entry.first->second != member.group ||
        !(member.after ? after : before)[member.group].insert(member.resource_id).second) return false;
  }
  const std::set<std::uint32_t> displayed(submitted.begin(), submitted.end());
  if (displayed.size() != submitted.size() || displayed.count(0U)) return false;
  auto remaining = displayed;
  std::vector<replacement_member> result;
  for (std::uint32_t group = 0U; group < groups; ++group) {
    std::set<std::uint32_t> current;
    for (const auto* side : {&before[group], &after[group]})
      for (const auto id : *side) if (displayed.count(id)) current.insert(id);
    if (current == after[group]) {
      for (const auto id : current) {
        result.push_back({next, 0U, id}); result.push_back({next++, 1U, id});
      }
    } else if (current == before[group]) {
      for (const auto id : current) result.push_back({next, 0U, id});
      for (const auto id : after[group]) result.push_back({next, 1U, id});
      ++next;
    } else return false;
    for (const auto id : current) remaining.erase(id);
  }
  if (!remaining.empty()) return false;
  rebased = std::move(result);
  return true;
}

}  // namespace frame
}  // namespace terra
