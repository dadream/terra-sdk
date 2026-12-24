#include "terra.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>

namespace {
using vector3 = std::array<double, 3U>;
constexpr uint32_t metric_bins = 4U;
constexpr uint32_t metric_fields = 7U;
constexpr uint32_t metric_values = 4U * metric_bins * metric_fields;
constexpr uint32_t maximum_vertex_step = 512U;
constexpr uint32_t maximum_metric_step = 256U;

double dot(const vector3& a, const vector3& b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

double scaled_length(const vector3& values) {
  const double scale = std::max({std::abs(values[0]), std::abs(values[1]), std::abs(values[2])});
  if (!scale || !std::isfinite(scale)) return scale;
  double sum = 0.0, correction = 0.0;
  for (const double value : values) {
    const double scaled = value / scale;
    const double addend = scaled * scaled - correction;
    const double next = sum + addend;
    correction = (next - sum) - addend;
    sum = next;
  }
  return std::sqrt(sum) * scale;
}

int8_t pack_normal(double component) {
  if (!std::isfinite(component)) return 0;
  const double integral = std::floor(component);
  // The previous byte layout rounds halves toward positive infinity.
  return static_cast<int8_t>(static_cast<int>(integral) + static_cast<int>(component - integral >= 0.5));
}

vector3 difference(const float* positions, uint32_t end, uint32_t begin) {
  return {{double(positions[end]) - positions[begin],
           double(positions[end + 1U]) - positions[begin + 1U],
           double(positions[end + 2U]) - positions[begin + 2U]}};
}

void make_normals(const terra_geometry& geometry, uint32_t first, uint32_t count) {
  const uint32_t dimension = geometry.dimension;
  uint32_t row = 0U, y = 0U, width = dimension + 1U;
  while (row + width <= first) {
    row += width;
    --width;
    ++y;
  }
  const uint32_t limit = first + count;
  for (uint32_t vertex = first; vertex < limit;) {
    const uint32_t previous = y ? row - width - 1U : row;
    const uint32_t next = row + width;
    for (uint32_t x = vertex - row; x < width && vertex < limit; ++x, ++vertex) {
      const uint32_t at = vertex * 3U;
      const bool right_edge = x + 1U == width;
      const uint32_t left = x ? at - 3U : at, right = right_edge ? at : at + 3U;
      const uint32_t base = 3U * (previous + x), top = right_edge ? at : 3U * (next + x);
      // The tips still need two independent edges along the original grid.
      const uint32_t a = left == right ? 3U * (previous + x + 1U) : right;
      const uint32_t b = base == top ? 3U * (next + x - 1U) : top;
      const auto dx = difference(geometry.positions, a, left);
      const auto dy = difference(geometry.positions, b, base);
      vector3 normal{{dx[1]*dy[2] - dx[2]*dy[1],
                      dx[2]*dy[0] - dx[0]*dy[2],
                      dx[0]*dy[1] - dx[1]*dy[0]}};
      vector3 up{{0.0, 0.0, 1.0}};
      if (geometry.globe) for (uint32_t axis = 0U; axis < 3U; ++axis)
        up[axis] = geometry.origin[axis] + geometry.positions[at + axis];
      double length = std::sqrt(dot(normal, normal));
      if (length < 1e-12) {
        normal = up;
        length = scaled_length(normal);
        if (!length || std::isnan(length)) length = 1.0;
      }
      const double scale = (dot(normal, up) < 0.0 ? -127.0 : 127.0) / length;
      for (uint32_t axis = 0U; axis < 3U; ++axis)
        geometry.normals[at + axis] = pack_normal(normal[axis] * scale);
    }
    row = next;
    --width;
    ++y;
  }
}

bool pack_vertices(const terra_geometry& geometry, uint32_t samples, uint32_t first, uint32_t count) {
  for (uint32_t vertex = first; vertex < first + count; ++vertex) {
    vector3 position{}, normal{};
    for (uint32_t corner = 0U; corner < 3U; ++corner) {
      const uint32_t index = 3U * vertex + corner, source = geometry.sources[index];
      if (source >= samples) return false;
      const double weight = geometry.weights[index];
      // Most grid vertices map to a single sample. Check all three indices
      // but avoid two redundant position and normal accumulations.
      if (weight == 0.0) {
        const auto* position = geometry.positions + 3U * source;
        if (std::isfinite(position[0]) && std::isfinite(position[1]) && std::isfinite(position[2])) continue;
      }
      for (uint32_t axis = 0U; axis < 3U; ++axis) {
        position[axis] += geometry.positions[3U * source + axis] * weight;
        normal[axis] += geometry.normals[3U * source + axis] * weight;
      }
    }
    double length = std::sqrt(dot(normal, normal));
    if (!length || std::isnan(length)) length = 1.0;
    const double scale = 127.0 / length;
    auto& output = geometry.vertices[vertex];
    for (uint32_t axis = 0U; axis < 3U; ++axis) {
      output.position[axis] = static_cast<float>(position[axis]);
      output.normal[axis] = pack_normal(normal[axis] * scale);
    }
    output.normal[3] = 0;
  }
  return true;
}

// Match the signed zero chosen by the JS bounds and propagate invalid values.
double lower(double a, double b) {
#ifdef __wasm32__
  return __builtin_wasm_min_f64(a, b);
#else
  if (std::isnan(a) || std::isnan(b)) return std::numeric_limits<double>::quiet_NaN();
  if (a == b && a == 0.0 && std::signbit(b)) return b;
  return std::min(a, b);
#endif
}
double upper(double a, double b) {
#ifdef __wasm32__
  return __builtin_wasm_max_f64(a, b);
#else
  if (std::isnan(a) || std::isnan(b)) return std::numeric_limits<double>::quiet_NaN();
  if (a == b && a == 0.0 && !std::signbit(b)) return b;
  return std::max(a, b);
#endif
}

bool accumulate_metric(const terra_geometry& geometry, uint32_t first, uint32_t count) {
  auto* out = geometry.metric;
  if (!first) for (uint32_t i = 0U; i < metric_values; i += metric_fields) {
    for (uint32_t axis = 0U; axis < 3U; ++axis) {
      out[i + axis] = std::numeric_limits<double>::infinity();
      out[i + 3U + axis] = -std::numeric_limits<double>::infinity();
    }
    out[i + 6U] = 0.0;
  }
  const auto* uv = geometry.uv;
  for (uint32_t triangle = first; triangle < first + count; ++triangle) {
    const uint32_t i = 3U * triangle;
    const uint32_t a = geometry.indices[i], b = geometry.indices[i + 1U], c = geometry.indices[i + 2U];
    if (std::max({a, b, c}) >= geometry.vertex_count) return false;
    const uint32_t x = geometry.cells[2U*a], y = geometry.cells[2U*a + 1U];
    if (x > 1U || y > 1U) return false;
    const double u0 = uv[2U*a], v0 = uv[2U*a + 1U];
    const double ub = uv[2U*b], vb = uv[2U*b + 1U], uc = uv[2U*c], vc = uv[2U*c + 1U];
    const bool right = u0 + ub + uc > 3.0*(x*0.5 + 0.25);
    const bool bottom = v0 + vb + vc > 3.0*(y*0.5 + 0.25);
    const uint32_t offset = ((x + 2U*y)*metric_bins + uint32_t(right) + 2U*uint32_t(bottom))*metric_fields;
    const double u1 = ub-u0, v1 = vb-v0, u2 = uc-u0, v2 = vc-v0;
    const double det = u1*v2-u2*v1;
    const bool derivative = det && !std::isnan(det);
    double uu = 0.0, vv = 0.0, cross = 0.0;
    for (uint32_t axis = 0U; axis < 3U; ++axis) {
      const double p = geometry.vertices[a].position[axis];
      const double q = geometry.vertices[b].position[axis];
      const double r = geometry.vertices[c].position[axis];
      out[offset + axis] = lower(lower(lower(out[offset + axis], p), q), r);
      out[offset + 3U + axis] = upper(upper(upper(out[offset + 3U + axis], p), q), r);
      if (!derivative) continue;
      const double du = ((q-p)*v2 - (r-p)*v1)/det, dv = ((r-p)*u1 - (q-p)*u2)/det;
      uu += du*du;
      vv += dv*dv;
      cross += du*dv;
    }
    if (derivative) {
      const double delta = uu-vv, twice_cross = 2.0*cross;
      const double squared = delta*delta + twice_cross*twice_cross;
      const double radius = std::isfinite(squared) ? std::sqrt(squared) : scaled_length({{delta, twice_cross, 0.0}});
      out[offset + 6U] = upper(out[offset + 6U], (uu+vv+radius)*0.5);
    }
  }
  if (first + count == geometry.index_count / 3U)
    for (uint32_t i = 6U; i < metric_values; i += metric_fields) out[i] = std::sqrt(out[i]);
  return true;
}

bool within(uint32_t first, uint32_t count, uint32_t limit) {
  return first <= limit && count <= limit - first;
}
}  // namespace

extern "C" uint32_t terra_prepare_geometry(const terra_geometry* data, uint32_t pass,
    uint32_t first, uint32_t count) {
  if (!data || !data->dimension || data->dimension > 256U || !data->vertex_count ||
      data->vertex_count > 65536U || data->globe > 1U || data->reserved)
    return TERRA_INVALID;
  const uint32_t samples = (data->dimension + 1U) * (data->dimension + 2U) / 2U;
  switch (pass) {
  case TERRA_GEOMETRY_NORMALS:
    if (!count || count > maximum_vertex_step || !within(first, count, samples) || !data->positions || !data->normals)
      return TERRA_INVALID;
    make_normals(*data, first, count);
    return TERRA_OK;
  case TERRA_GEOMETRY_PACK:
    if (!count || count > maximum_vertex_step || !within(first, count, data->vertex_count) ||
        !data->positions || !data->normals || !data->vertices || !data->sources || !data->weights)
      return TERRA_INVALID;
    return pack_vertices(*data, samples, first, count) ? TERRA_OK : TERRA_INVALID;
  case TERRA_GEOMETRY_METRIC:
    if (count > maximum_metric_step || (!count && data->index_count) || data->index_count % 3U ||
        !within(first, count, data->index_count / 3U) ||
        !data->metric || !data->vertices || !data->uv || !data->cells || !data->indices)
      return TERRA_INVALID;
    return accumulate_metric(*data, first, count) ? TERRA_OK : TERRA_INVALID;
  default:
    return TERRA_INVALID;
  }
}

static_assert(sizeof(terra_shaded_vertex) == 16U, "packed geometry layout changed");
#ifdef __wasm32__
static_assert(sizeof(terra_geometry) == 80U, "Wasm geometry layout changed");
#endif
