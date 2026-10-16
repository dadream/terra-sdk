#include <terra/codec/cbdam_height.hpp>
#include <terra/codec/cbdam_hierarchy.hpp>
#include <terra/frame/camera.hpp>
#include <terra/frame/lod.hpp>
#include <terra/frame/mesh.hpp>
#include <terra/frame/surface_mesh.hpp>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iomanip>
#include <iostream>
#include <limits>
#include <map>
#include <set>
#include <sstream>
#include <stdexcept>
#include <string>

// A fresh core controller per pose, real codec/hierarchy data, no production
// mesh/cache/transition quotas. This measures terrain demand, not GPU latency
// or an independent proof that the CBDAM selection algorithm is correct.
namespace {
using key = std::pair<std::size_t, terra::core::grid_point>;
using clock_type = std::chrono::steady_clock;
using terra::frame::lod_patch;

double elapsed(clock_type::time_point start) {
  return std::chrono::duration<double, std::milli>(clock_type::now() - start).count();
}
void require(bool value, const char* message) { if (!value) throw std::runtime_error(message); }
key identity(const lod_patch& patch) { return {patch.level, patch.id}; }
terra::core::grid_diamond diamond(const lod_patch& patch) {
  return {patch.corners[0], patch.corners[1], patch.corners[2], patch.corners[3]};
}
bool valid_fragment(const terra::core::grid_diamond& value, std::size_t fragment) {
  const auto& point = value.corner(2U * fragment + 1U);
  return std::all_of(point.begin(), point.end(), [](std::int32_t v) {
    return v >= terra::core::grid_coordinate_min && v <= terra::core::grid_coordinate_max;
  });
}
void write_key(const key& value) {
  std::cout << '[' << value.first;
  for (const auto coordinate : value.second) std::cout << ',' << coordinate;
  std::cout << ']';
}

struct height_data {
  terra::codec::height_diamond samples;
  terra::core::grid_diamond geometry;
  std::uint8_t refined_mask = 0U;
};

struct data_source {
  std::uint32_t dimension;
  double scale;
  std::map<key, height_data> heights;
  std::map<std::pair<unsigned, key>, terra::codec::height_patch> records;
  std::set<key> absent;
  std::set<key> inherited_absent;
  terra::frame::lod_resource_state state;
  std::size_t decoded_bytes = 0U, height_bytes = 0U, requested = 0U;
  static constexpr std::size_t safety_bytes = 512U * 1024U * 1024U;

  bool procedural(const key& k) const { return absent.count(k) || inherited_absent.count(k); }
  const terra::codec::height_patch* record(unsigned kind, const lod_patch& patch) {
    const auto k = identity(patch);
    if (kind == 2U && procedural(k)) return nullptr;
    const auto found = records.find({kind, k});
    if (found != records.end()) return &found->second;
    std::cout << "{\"type\":\"request\",\"kind\":" << kind << ",\"key\":";
    write_key(k); std::cout << "}" << std::endl;
    ++requested;
    unsigned status = 0U;
    require(bool(std::cin >> status), "record input ended");
    if (status == 404U && kind == 2U) { absent.insert(k); return nullptr; }
    require(status == 200U, "missing, failed or uncaptured record; reference is incomplete");
    std::string path;
    std::size_t offset = 0U, count = 0U;
    require(bool(std::cin >> std::quoted(path) >> offset >> count), "invalid record input");
    const auto n = dimension + (kind == 1U ? 1U : 0U);
    require(count > 0U && count <= n * n * 16U + 4096U, "record exceeds encoded envelope");
    require(decoded_bytes + height_bytes + n * n * sizeof(std::int32_t) <= safety_bytes,
            "reference safety memory reached; not a precision result");
    std::vector<std::uint8_t> bytes(count);
    std::ifstream input(path, std::ios::binary);
    input.seekg(static_cast<std::streamoff>(offset));
    input.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(count));
    require(bool(input), "cannot read complete record");
    terra::codec::height_patch decoded;
    require(terra::codec::decode_cbdam_height_record_patch(bytes.data(), bytes.size(), n, decoded) ==
        terra::codec::decode_status::ok, "invalid CBDAM record");
    decoded_bytes += decoded.values.size() * sizeof(std::int32_t);
    return &records.emplace(std::make_pair(kind, k), std::move(decoded)).first->second;
  }

  bool receive(const terra::frame::lod_cut& cut) {
    bool changed = false;
    for (const auto& request : cut.record_requests) {
      const auto k = identity(request.patch);
      const bool root = request.kind == terra::frame::lod_record_kind::root;
      const auto* input = record(root ? 1U : 2U, request.patch);
      auto found = heights.find(k);
      if (root) {
        if (found != heights.end()) continue;
        auto& value = heights[k]; value.geometry = diamond(request.patch);
        require(input && terra::codec::make_cbdam_root_height(*input, value.samples) ==
            terra::codec::hierarchy_status::ok, "cannot reconstruct root");
        changed = true;
        continue;
      }
      if (found == heights.end()) continue;
      auto& parent = found->second;
      if (parent.refined_mask == parent.samples.fragment_mask) continue;
      terra::codec::height_patch zero;
      if (!input) {
        zero.rows = zero.columns = dimension;
        zero.values.resize(dimension * dimension, 0);
        input = &zero;
      }
      terra::codec::height_refinement output;
      require(terra::codec::refine_cbdam_height(parent.samples, *input, output) ==
          terra::codec::hierarchy_status::ok, "cannot reconstruct detail");
      for (std::size_t f = 0U; f < 2U; ++f) for (std::size_t c = 0U; c < 2U; ++c) {
        if (!output.has_child(f, c)) continue;
        const auto child = parent.geometry.cylindrical_child_diamond(f, c);
        const key child_key{k.first + 1U, child.id()};
        const std::size_t fragment = child.corner(1U) == k.second ? 0U : 1U;
        auto& value = heights[child_key]; value.geometry = child;
        value.samples.dimension = dimension;
        value.samples.fragment_mask |= std::uint8_t(1U << fragment);
        value.samples.fragments[fragment] = std::move(output.children[2U * f + c]);
        bool inherited = true;
        for (std::size_t side = 0U; side < 2U; ++side) if (valid_fragment(child, side))
          inherited = inherited && procedural({k.first, child.parent_id(side)});
        if (inherited) inherited_absent.insert(child_key);
        else inherited_absent.erase(child_key);
      }
      parent.refined_mask = parent.samples.fragment_mask;
      changed = true;
    }
    if (!changed) return false;
    ++state.revision; ++state.height_revision;
    state.available_roots.clear(); state.available_details.clear(); state.height_ranges.clear();
    height_bytes = 0U;
    for (const auto& entry : heights) {
      const auto& value = entry.second;
      if (entry.first.first == 0U) state.available_roots.push_back({0U, entry.first.second});
      bool complete = value.refined_mask == value.samples.fragment_mask;
      double minimum = std::numeric_limits<double>::infinity(), maximum = -minimum;
      for (std::size_t f = 0U; f < 2U; ++f) {
        if (valid_fragment(value.geometry, f) && !value.samples.has_fragment(f)) complete = false;
        for (const auto sample : value.samples.fragments[f].values) {
          minimum = std::min(minimum, sample * scale); maximum = std::max(maximum, sample * scale);
        }
        height_bytes += value.samples.fragments[f].values.size() * sizeof(std::int32_t);
      }
      if (complete) state.available_details.push_back({entry.first.first, entry.first.second});
      if (minimum <= maximum) state.height_ranges.push_back({{entry.first.first, entry.first.second}, minimum, maximum});
    }
    require(decoded_bytes + height_bytes <= safety_bytes, "reference safety memory reached; not a precision result");
    return true;
  }
};

struct surface_capture {
  std::ofstream file;
  std::size_t bytes = 0U;
  std::map<std::vector<float>, std::size_t> uv_offsets;
  std::ostringstream members;
  std::size_t count = 0U, index_offset = 0U, index_count = 0U;
  explicit surface_capture(const std::string& path, std::uint32_t dimension) {
    if (path.empty()) return;
    const std::uint32_t endian = 1U;
    require(*reinterpret_cast<const unsigned char*>(&endian) == 1U,
            "surface capture requires little-endian storage");
    file.open(path, std::ios::binary);
    require(bool(file), "cannot create surface capture");
    std::vector<std::uint16_t> indices;
    require(terra::frame::make_triangular_patch_strip_indices(dimension, indices) ==
        terra::frame::mesh_index_status::ok, "cannot capture patch indices");
    index_offset = write(indices); index_count = indices.size();
    members << std::setprecision(17);
  }
  template<class T> std::size_t write(const std::vector<T>& values) {
    const std::size_t padding = (4U - bytes % 4U) % 4U;
    const char zero[4] = {};
    file.write(zero, padding); bytes += padding;
    const auto offset = bytes;
    bytes += values.size() * sizeof(T);
    require(bytes <= 128U * 1024U * 1024U, "surface capture safety size exceeded");
    file.write(reinterpret_cast<const char*>(values.data()), values.size() * sizeof(T));
    require(bool(file), "cannot write surface capture");
    return offset;
  }
  void append(const terra::frame::patch_surface_mesh& mesh) {
    if (!file.is_open()) return;
    const auto positions = write(mesh.positions_xyz);
    auto found = uv_offsets.find(mesh.texture_uv);
    if (found == uv_offsets.end())
      found = uv_offsets.emplace(mesh.texture_uv, write(mesh.texture_uv)).first;
    if (count++) members << ',';
    const auto& patch = mesh.patch;
    members << "{\"key\":[" << patch.level;
    for (const auto v : patch.id) members << ',' << v;
    members << "],\"fragment\":" << unsigned(mesh.fragment) << ",\"origin\":["
        << mesh.origin[0] << ',' << mesh.origin[1] << ',' << mesh.origin[2]
        << "],\"textureNode\":{\"level\":" << mesh.texture_node.level
        << ",\"root\":" << mesh.texture_node.root(true) << ",\"row\":" << mesh.texture_node.row
        << ",\"column\":" << mesh.texture_node.column << "},\"positions\":" << positions
        << ",\"uv\":" << found->second << ",\"vertices\":" << mesh.positions_xyz.size() / 3U << '}';
  }
  void print(const terra::frame::camera_snapshot& camera) {
    if (!file.is_open()) return;
    file.close(); require(bool(file), "cannot finish surface capture");
    std::cout << ",\"surfaceSnapshot\":{\"schema\":\"terra.reference-surfaces.v1\",\"bytes\":" << bytes
        << ",\"indices\":{\"offset\":" << index_offset << ",\"count\":" << index_count
        << "},\"projectionView\":[";
    for (std::size_t i = 0U; i < camera.projection_view.size(); ++i) {
      if (i) std::cout << ',';
      std::cout << camera.projection_view[i];
    }
    std::cout << "],\"meshes\":[" << members.str() << "]}";
  }
};

void result(const terra::frame::lod_cut& cut, const data_source& data, double radius,
            float threshold, std::size_t steps, double lod_ms, double maximum_step_ms,
            double data_ms, double wall_ms, const terra::frame::camera_snapshot& camera,
            const std::string& surface_path) {
  surface_capture capture(surface_path, data.dimension);
  std::set<std::pair<key, unsigned>> meshes;
  std::set<std::vector<float>> uv;
  std::size_t position_bytes = 0U, uv_bytes = 0U, visible = 0U, level_limited = 0U;
  float error = 0.0F;
  const auto append = [&](const lod_patch& patch, bool visible_surface) {
    const auto& height = data.heights.at(identity(patch)).samples;
    for (unsigned f = 0U; f < 2U; ++f) {
      if (!patch.has_fragment(f) || !meshes.emplace(identity(patch), f).second) continue;
      require(height.has_fragment(f), "reference cut has missing height coverage");
      terra::frame::patch_surface_mesh mesh;
      require(terra::frame::make_cylindrical_patch_surface(patch, static_cast<std::uint8_t>(f),
          height.fragments[f], data.scale, radius, mesh) == terra::frame::surface_mesh_status::ok,
          "cannot materialize reference surface");
      position_bytes += mesh.positions_xyz.size() * sizeof(float);
      if (uv.insert(mesh.texture_uv).second) uv_bytes += mesh.texture_uv.size() * sizeof(float);
      if (visible_surface) capture.append(mesh);
    }
  };
  for (const auto& patch : cut.patches) if (patch.visible) {
    append(patch, true); error = std::max(error, patch.priority);
    if (patch.level >= 40U) ++level_limited;
  }
  visible = meshes.size();
  for (const auto& request : cut.record_requests)
    if (request.kind == terra::frame::lod_record_kind::root) append(request.patch, false);
  // The current core suppresses priority at its maximum level. Such leaves
  // have no measured error proof; never report their zero priority as success.
  const bool met = !level_limited && !cut.limited_by_capacity && std::isfinite(error) && error <= threshold * 1.001F;
  std::cout << "{\"type\":\"result\",\"targetMet\":" << (met ? "true" : "false")
      << ",\"limitedBySafetyNodes\":" << (cut.limited_by_capacity ? "true" : "false")
      << ",\"unverifiedMaximumLevelLeaves\":" << level_limited
      << ",\"nodes\":" << cut.node_count << ",\"visibleMeshes\":" << visible
      << ",\"meshesWithRoots\":" << meshes.size() << ",\"positionBytes\":" << position_bytes
      << ",\"uniqueUvBytes\":" << uv_bytes << ",\"meshBytesWithRoots\":" << position_bytes + uv_bytes
      << ",\"decodedRecordBytes\":" << data.decoded_bytes << ",\"retainedHeightBytes\":" << data.height_bytes
      << ",\"directNoDataRecords\":" << data.absent.size() << ",\"inheritedNoDataRecords\":" << data.inherited_absent.size()
      << ",\"recordRequests\":" << data.requested << ",\"threshold\":" << threshold << ",\"achievedError\":";
  if (std::isfinite(error)) std::cout << error; else std::cout << "null";
  std::cout << ",\"steps\":" << steps << ",\"lodMs\":" << lod_ms << ",\"maximumLodStepMs\":" << maximum_step_ms
      << ",\"dataAndIOMs\":" << data_ms << ",\"solveWallMs\":" << wall_ms << ",\"visibleKeys\":[";
  bool first = true;
  for (const auto& patch : cut.patches) if (patch.visible) {
    if (!first) std::cout << ',';
    first = false; write_key(identity(patch));
  }
  std::cout << ']';
  capture.print(camera);
  std::cout << '}' << std::endl;
}
}  // namespace

int main(int argc, char** argv) {
  try {
    require(argc == 14 || argc == 15, "expected radius dimension height-scale width height fov longitude latitude target-height range lod-threshold heading-degrees tilt-degrees [surface-file]");
    const double radius = std::stod(argv[1]), scale = std::stod(argv[3]);
    const auto dimension = static_cast<std::uint32_t>(std::stoul(argv[2]));
    const int width = std::stoi(argv[4]), height = std::stoi(argv[5]);
    const float fov = std::stof(argv[6]);
    const double range = std::stod(argv[10]);
    const float threshold = std::stof(argv[11]);
    const double heading = std::stod(argv[12]), tilt = std::stod(argv[13]);
    require(dimension > 0U && dimension <= 256U && scale > 0.0 && width > 0 && height > 0 &&
        radius > 0.0 && range > 0.0 && std::isfinite(range) &&
        threshold > 0.0F && std::isfinite(threshold) && std::isfinite(heading) &&
        std::isfinite(tilt) && tilt >= 0.0 && tilt < 90.0, "invalid reference configuration");
    terra::frame::globe_camera camera(static_cast<float>(radius), width, height, fov);
    require(camera.is_valid() && camera.set_target_degrees(std::stod(argv[7]), std::stod(argv[8])) &&
        camera.set_target_height(std::stod(argv[9])), "invalid reference camera");
    camera.set_distance(range);
    // Public orbit tilt is positive towards the horizon; native camera pitch
    // uses the opposite sign (TerraGlobeRuntime::assignView).
    camera.set_tilt_radians(-tilt * std::acos(-1.0) / 180.0);
    camera.rotate_yaw_radians(heading * std::acos(-1.0) / 180.0);
    const auto snapshot = camera.snapshot();
    require(std::abs(camera.distance() - range) <= range * 1e-8, "reference camera range constrained");
    terra::frame::cylindrical_lod_controller model;
    model.configure(radius, dimension, 40U, 65536U);
    terra::frame::lod_update_budget budget;
    budget.maximum_change_count = 32U; budget.maximum_priority_update_count = 256U;
    budget.maximum_elapsed_milliseconds = 0.0;
    data_source data; data.dimension = dimension; data.scale = scale;
    double lod_ms = 0.0, maximum_step_ms = 0.0, data_ms = 0.0;
    const auto started = clock_type::now();
    for (std::size_t step = 1U; step <= 20000U; ++step) {
      auto at = clock_type::now();
      const auto cut = model.update_step(threshold, snapshot, data.state, budget);
      const double duration = elapsed(at); lod_ms += duration; maximum_step_ms = std::max(maximum_step_ms, duration);
      require(cut.complete, "reference topology safety limit reached");
      at = clock_type::now(); const bool changed = data.receive(cut); data_ms += elapsed(at);
      if (cut.converged && !changed) {
        std::cout << std::setprecision(17);
        result(cut, data, radius, threshold, step, lod_ms, maximum_step_ms, data_ms, elapsed(started),
               snapshot, argc == 15 ? argv[14] : "");
        return 0;
      }
    }
    throw std::runtime_error("reference iteration safety limit reached");
  } catch (const std::exception& error) {
    std::cerr << "Terrain reference failed: " << error.what() << '\n'; return 1;
  }
}
