#include <terra/service/terrain_service.hpp>

#include "availability_index.hpp"

#include <terra/codec/cbdam_height.hpp>
#include <terra/core/grid.hpp>
#include <terra/core/metadata.hpp>

#include <vic/vfs/db_repository.hpp>
#include <vic/xml/document.hpp>

#include <algorithm>
#include <cerrno>
#include <cctype>
#include <cstdlib>
#include <fstream>
#include <iomanip>
#include <limits>
#include <locale>
#include <sstream>

namespace terra {
namespace service {
namespace {

const char* manifest_media_type =
    "application/vnd.terra.dataset+json;version=1";
const char* patch_media_type = "application/octet-stream";
const char* png_media_type = "image/png";
const char* problem_media_type = "application/problem+json";
const char* checksum_prefix = "fnv1a64:";

std::string lower_ascii(const std::string& value) {
  std::string result(value);
  std::transform(result.begin(), result.end(), result.begin(),
                 [](unsigned char character) {
                   return static_cast<char>(std::tolower(character));
                 });
  return result;
}

std::string header_value(const http_headers& headers,
                         const std::string& name) {
  const std::string expected = lower_ascii(name);
  for (const auto& header : headers) {
    if (lower_ascii(header.first) == expected) {
      return header.second;
    }
  }
  return std::string();
}

void set_header(http_response& response, const std::string& name,
                const std::string& value) {
  response.headers.emplace_back(name, value);
}

std::vector<std::uint8_t> bytes(const std::string& value) {
  return std::vector<std::uint8_t>(value.begin(), value.end());
}

std::string json_escape(const std::string& value) {
  std::ostringstream output;
  output << '"';
  for (unsigned char character : value) {
    switch (character) {
      case '"':
        output << "\\\"";
        break;
      case '\\':
        output << "\\\\";
        break;
      case '\b':
        output << "\\b";
        break;
      case '\f':
        output << "\\f";
        break;
      case '\n':
        output << "\\n";
        break;
      case '\r':
        output << "\\r";
        break;
      case '\t':
        output << "\\t";
        break;
      default:
        if (character < 0x20U) {
          output << "\\u00" << std::hex << std::setw(2)
                 << std::setfill('0') << static_cast<unsigned int>(character)
                 << std::dec << std::setfill(' ');
        } else {
          output << static_cast<char>(character);
        }
        break;
    }
  }
  output << '"';
  return output.str();
}

std::uint64_t fnv1a64(const std::uint8_t* payload, std::size_t size) {
  std::uint64_t hash = UINT64_C(14695981039346656037);
  for (std::size_t i = 0; i < size; ++i) {
    hash ^= payload[i];
    hash *= UINT64_C(1099511628211);
  }
  return hash;
}

std::string hex64(std::uint64_t value) {
  std::ostringstream output;
  output << std::hex << std::nouppercase << std::setw(16)
         << std::setfill('0') << value;
  return output.str();
}

std::string checksum(const std::vector<std::uint8_t>& payload) {
  return std::string(checksum_prefix) + hex64(fnv1a64(payload.data(), payload.size()));
}

http_response payload_response(const std::uint8_t* data, std::size_t size,
                               const std::string& type, bool head,
                               const std::string& if_none_match, bool immutable = true) {
  const std::string hash = hex64(fnv1a64(data, size));
  const std::string length = std::to_string(size);
  const std::string etag = "\"fnv1a64-" + hash + "-" + length + "\"";
  http_response response;
  set_header(response, "Content-Length", length);
  set_header(response, "X-Terra-Format-Version", "1");
  set_header(response, "X-Terra-Checksum", std::string(checksum_prefix) + hash);
  set_header(response, "ETag", etag);
  set_header(response, "Cache-Control", immutable ?
      "public, max-age=31536000, immutable" : "public, max-age=60");
  set_header(response, "X-Content-Type-Options", "nosniff");
  if (if_none_match == etag) {
    response.status = 304;
    response.content_type.clear();
  } else {
    response.status = 200;
    response.content_type = type;
    if (!head) response.body.assign(data, data + size);
  }
  return response;
}

bool parse_size(const std::string& value, std::size_t& result) {
  if (value.empty() ||
      !std::all_of(value.begin(), value.end(), [](unsigned char character) {
        return std::isdigit(character);
      })) {
    return false;
  }
  errno = 0;
  char* end = nullptr;
  const unsigned long long parsed = std::strtoull(value.c_str(), &end, 10);
  if (errno != 0 || !end || *end != '\0' ||
      parsed > std::numeric_limits<std::size_t>::max()) {
    return false;
  }
  result = static_cast<std::size_t>(parsed);
  return true;
}

bool parse_grid_value(const std::string& value, core::grid_value& result) {
  if (value.empty() || value[0] == '+') {
    return false;
  }
  errno = 0;
  char* end = nullptr;
  const long long parsed = std::strtoll(value.c_str(), &end, 10);
  if (errno != 0 || !end || *end != '\0' ||
      parsed < core::grid_coordinate_min ||
      parsed > core::grid_coordinate_max) {
    return false;
  }
  result = static_cast<core::grid_value>(parsed);
  return true;
}

bool safe_identifier(const std::string& value) {
  if (value.empty() || value.size() > 64U) {
    return false;
  }
  return std::all_of(value.begin(), value.end(), [](unsigned char character) {
    const bool ascii_alphanumeric =
        (character >= 'a' && character <= 'z') ||
        (character >= 'A' && character <= 'Z') ||
        (character >= '0' && character <= '9');
    return ascii_alphanumeric || character == '-' || character == '_';
  });
}

std::vector<std::string> split_path(const std::string& target) {
  std::vector<std::string> result;
  if (target.empty() || target[0] != '/' ||
      target.find('?') != std::string::npos ||
      target.find('#') != std::string::npos) {
    return result;
  }
  std::size_t begin = 1U;
  while (begin <= target.size()) {
    const std::size_t end = target.find('/', begin);
    const std::size_t count =
        end == std::string::npos ? target.size() - begin : end - begin;
    if (count == 0U) {
      return std::vector<std::string>();
    }
    result.push_back(target.substr(begin, count));
    if (end == std::string::npos) {
      break;
    }
    begin = end + 1U;
  }
  return result;
}

http_response problem(int status, const std::string& code,
                      const std::string& message) {
  http_response response;
  response.status = status;
  response.content_type = problem_media_type;
  const std::string body =
      std::string("{\"error\":{") +
      "\"code\":" + json_escape(code) + ',' +
      "\"message\":" + json_escape(message) + "}}\n";
  response.body = bytes(body);
  set_header(response, "Cache-Control", "no-store");
  set_header(response, "Content-Length", std::to_string(response.body.size()));
  set_header(response, "X-Content-Type-Options", "nosniff");
  return response;
}

http_response prefix_closed_patch_not_found() {
  http_response response;
  response.status = 404;
  response.content_type = problem_media_type;
  const std::string body =
      std::string("{\"error\":{") +
      "\"code\":\"patch_not_found\"," +
      "\"message\":" +
      json_escape("detail patch was not found") +
      ",\"descendants\":\"none\"}}\n";
  response.body = bytes(body);
  set_header(response, "Cache-Control",
             "public, max-age=31536000, immutable");
  set_header(response, "X-Terra-No-Descendants", "1");
  set_header(response, "Content-Length", std::to_string(response.body.size()));
  set_header(response, "X-Content-Type-Options", "nosniff");
  return response;
}

bool read_file(const std::string& path, std::vector<std::uint8_t>& payload,
               std::string& error) {
  std::ifstream input(path.c_str(), std::ios::in | std::ios::binary);
  if (!input) {
    error = "unable to open texture file";
    return false;
  }
  input.seekg(0, std::ios::end);
  const std::streamoff length = input.tellg();
  if (length <= 0 ||
      static_cast<std::uintmax_t>(length) >
          static_cast<std::uintmax_t>(
              std::numeric_limits<std::size_t>::max())) {
    error = "texture file is empty or too large";
    return false;
  }
  input.seekg(0, std::ios::beg);
  payload.resize(static_cast<std::size_t>(length));
  input.read(reinterpret_cast<char*>(payload.data()), length);
  if (!input) {
    error = "unable to read texture file";
    payload.clear();
    return false;
  }
  if (payload.size() < 8U || payload[0] != 0x89U || payload[1] != 0x50U ||
      payload[2] != 0x4eU || payload[3] != 0x47U || payload[4] != 0x0dU ||
      payload[5] != 0x0aU || payload[6] != 0x1aU || payload[7] != 0x0aU) {
    error = "texture file is not a PNG image";
    payload.clear();
    return false;
  }
  return true;
}

bool read_metadata(const std::string& path, core::dataset_metadata& metadata,
                   std::size_t& root_count, std::string& error) {
  std::ifstream input(path.c_str(), std::ios::in);
  if (!input) {
    error = "unable to open terrain metadata";
    return false;
  }

  vic::xml::document document;
  document.parse(input);
  if (document.error()) {
    error = "unable to parse terrain metadata";
    return false;
  }
  vic::xml::node_iterator root = document.first_root("cbdam");
  if (root.is_null()) {
    error = "terrain metadata has no cbdam root";
    return false;
  }

  bool found_info = false;
  bool found_transform = false;
  metadata = core::dataset_metadata();
  metadata.format_version = 1U;
  for (vic::xml::node_iterator child = root.down(); !child.is_null();
       child = child.next()) {
    if (!child.is_element_node()) {
      continue;
    }
    if (child.tag() == "info") {
      if (!child.has_attribute("patch_dim") ||
          !child.has_attribute("height_scale_factor") ||
          !child.has_attribute("srs")) {
        error = "terrain metadata info is incomplete";
        return false;
      }
      const long patch_dimension = child.attributei("patch_dim");
      if (child.error() || patch_dimension < 0L ||
          static_cast<unsigned long>(patch_dimension) >
              std::numeric_limits<std::uint32_t>::max()) {
        error = "terrain patch dimension is invalid";
        return false;
      }
      metadata.patch_dimension =
          static_cast<std::uint32_t>(patch_dimension);
      metadata.height_scale_factor =
          child.attributed("height_scale_factor");
      metadata.srs = child.attribute("srs");
      metadata.about = child.attribute("about", "");
      if (child.error()) {
        error = "terrain metadata info is invalid";
        return false;
      }
      found_info = true;
    } else if (child.tag() == "coordinate_transform") {
      if (!child.has_attribute("type")) {
        error = "terrain transform type is missing";
        return false;
      }
      const std::string kind = child.attribute("type");
      if (kind == "planar") {
        const char* names[] = {"u0", "v0", "u1", "v1"};
        for (const char* name : names) {
          if (!child.has_attribute(name)) {
            error = "planar terrain bounds are incomplete";
            return false;
          }
        }
        metadata.transform = core::coordinate_transform_kind::planar;
        metadata.bounds.minimum =
            {{child.attributed("u0"), child.attributed("v0")}};
        metadata.bounds.maximum =
            {{child.attributed("u1"), child.attributed("v1")}};
        metadata.radius = 0.0;
      } else if (kind == "cylindrical") {
        if (!child.has_attribute("radius")) {
          error = "cylindrical terrain radius is missing";
          return false;
        }
        metadata.transform = core::coordinate_transform_kind::cylindrical;
        metadata.bounds.minimum = {{-180.0, -90.0}};
        metadata.bounds.maximum = {{180.0, 90.0}};
        metadata.radius = child.attributed("radius");
      } else {
        error = "terrain transform is unsupported by service v1";
        return false;
      }
      if (child.error()) {
        error = "terrain transform attributes are invalid";
        return false;
      }
      found_transform = true;
    }
  }
  if (!found_info || !found_transform) {
    error = "terrain metadata is incomplete";
    return false;
  }

  const core::metadata_validation validation =
      core::validate_dataset_metadata(metadata);
  if (!validation.valid()) {
    error = core::metadata_status_message(validation.status);
    return false;
  }
  root_count = validation.root_count;
  return true;
}

std::string manifest_json(const terrain_dataset_config& config,
                          const core::dataset_metadata& metadata,
                          std::size_t root_count,
                          const availability_summary& availability) {
  const bool planar =
      metadata.transform == core::coordinate_transform_kind::planar;
  const std::string base = "/terra/v1/datasets/" + config.dataset_id;
  std::ostringstream output;
  output.imbue(std::locale::classic());
  output << std::setprecision(17);
  output << "{\n"
         << "  \"schema\": \"terra.dataset-manifest\",\n"
         << "  \"schema_version\": 1,\n"
         << "  \"dataset_id\": " << json_escape(config.dataset_id)
         << ",\n"
         << "  \"format_version\": " << metadata.format_version << ",\n"
         << "  \"patch_dim\": " << metadata.patch_dimension << ",\n"
         << "  \"height_scale\": " << metadata.height_scale_factor
         << ",\n"
         << "  \"srs\": " << json_escape(metadata.srs) << ",\n"
         << "  \"about\": " << json_escape(metadata.about) << ",\n"
         << "  \"transform\": {\n"
         << "    \"kind\": \"" << (planar ? "planar" : "cylindrical")
         << "\",\n"
         << "    \"bounds\": [[" << metadata.bounds.minimum[0] << ", "
         << metadata.bounds.minimum[1] << "], ["
         << metadata.bounds.maximum[0] << ", "
         << metadata.bounds.maximum[1] << "]],\n"
         << "    \"radius\": " << metadata.radius << ",\n"
         << "    \"root_count\": " << root_count << "\n"
         << "  },\n"
         << "  \"levels\": {\"minimum\": " << config.minimum_level
         << ", \"maximum\": " << config.maximum_level << "},\n"
         << "  \"codec\": {\n"
         << "    \"name\": \"cbdam-quantized-height\",\n"
         << "    \"version\": 1,\n"
         << "    \"record_framing\": "
            "\"uint32le-length-prefixed-fragments\",\n"
         << "    \"checksum\": \"fnv1a64\"\n"
         << "  },\n"
         << "  \"endpoints\": {\n"
         << "    \"root\": "
         << json_escape(base + "/roots/{i}/{j}/{k}") << ",\n"
         << "    \"detail\": "
         << json_escape(base + "/patches/{i}/{j}/{k}") << "\n"
         << "  },\n"
         << "  \"textures\": [";
  for (std::size_t index = 0; index < config.textures.size(); ++index) {
    const texture_descriptor& texture = config.textures[index];
    if (index != 0U) {
      output << ',';
    }
    output << "\n    {\"id\": " << json_escape(texture.id)
           << ", \"kind\": " << json_escape(texture.kind)
           << ", \"manifest_url\": "
           << json_escape(texture.manifest_url)
           << ", \"url_template\": "
           << json_escape(texture.url_template)
           << ", \"matrix_level_offset\": "
           << texture.matrix_level_offset << ", \"maximum_level\": "
           << texture.maximum_level << '}';
  }
  if (!config.textures.empty()) {
    output << '\n' << "  ";
  }
  output << "]";
  if (config.prefix_closed) {
    output << ",\n  \"availability\": "
           << format_availability_json(availability);
  }
  output << "\n}\n";
  return output.str();
}

}  // namespace

class terrain_service::implementation {
 public:
  struct texture_asset {
    std::string id;
    std::string content_type;
    std::vector<std::uint8_t> payload;
  };

  terrain_dataset_config config;
  core::dataset_metadata metadata;
  std::size_t root_count = 0U;
  std::vector<core::grid_point> required_roots;
  std::vector<std::uint8_t> manifest;
  availability_summary availability;
  vic::vfs::db_repository root_repository;
  vic::vfs::db_repository detail_repository;
  std::vector<texture_asset> texture_assets;
  bool opened = false;

  http_response record_response(bool root, const core::grid_point& key,
                                bool head,
                                const std::string& if_none_match) const {
    const vic::vfs::db_repository& repository =
        root ? root_repository : detail_repository;
    const vic::vfs::db_repository::key_t repository_key(
        key[0], key[1], key[2]);
    using status = vic::vfs::db_repository::read_status;
    std::uint32_t size = 0U;
    const std::uint8_t* data = nullptr;
    const auto result = repository.lookup(repository_key, data, size);
    if (result == status::missing) {
      if (root && std::find(required_roots.begin(), required_roots.end(), key) !=
                      required_roots.end()) {
        return problem(500, "repository_read_failed", "required root is missing");
      }
      if (!root && availability.prefix_closed) return prefix_closed_patch_not_found();
      return problem(404, "patch_not_found",
                     root ? "root patch was not found" : "detail patch was not found");
    }
    const auto dimension = metadata.patch_dimension + (root ? 1U : 0U);
    const auto check = config.verify_records ? codec::verify_cbdam_height_record_patch
                                             : codec::validate_cbdam_height_record_patch;
    if (result == status::error || check(data, size, dimension) != codec::decode_status::ok) {
      return problem(500, "repository_read_failed", "unable to read a valid patch record");
    }
    return payload_response(data, size, patch_media_type, head, if_none_match);
  }

  http_response texture_response(const std::string& id, bool head,
                                 const std::string& if_none_match) const {
    const auto asset = std::find_if(
        texture_assets.begin(), texture_assets.end(),
        [&id](const texture_asset& candidate) { return candidate.id == id; });
    if (asset == texture_assets.end()) {
      return problem(404, "texture_not_found", "texture was not found");
    }

    return payload_response(asset->payload.data(), asset->payload.size(),
                            asset->content_type, head, if_none_match);
  }
};

std::string http_response::header(const std::string& name) const {
  return header_value(headers, name);
}

payload_validation_status validate_payload(
    const std::vector<std::uint8_t>& payload,
    const std::string& expected_length,
    const std::string& expected_checksum) {
  std::size_t length = 0U;
  if (!parse_size(expected_length, length)) {
    return payload_validation_status::invalid_length;
  }
  if (expected_checksum.size() != std::char_traits<char>::length(checksum_prefix) +
                                      16U ||
      expected_checksum.compare(0U,
                                std::char_traits<char>::length(checksum_prefix),
                                checksum_prefix) != 0) {
    return payload_validation_status::invalid_checksum;
  }
  for (std::size_t index = std::char_traits<char>::length(checksum_prefix);
       index < expected_checksum.size(); ++index) {
    if (!std::isxdigit(static_cast<unsigned char>(expected_checksum[index]))) {
      return payload_validation_status::invalid_checksum;
    }
  }
  if (payload.size() != length) {
    return payload_validation_status::length_mismatch;
  }
  if (lower_ascii(expected_checksum) != checksum(payload)) {
    return payload_validation_status::checksum_mismatch;
  }
  return payload_validation_status::ok;
}

const char* payload_validation_status_message(
    payload_validation_status status) {
  switch (status) {
    case payload_validation_status::ok:
      return "ok";
    case payload_validation_status::invalid_length:
      return "invalid content length";
    case payload_validation_status::invalid_checksum:
      return "invalid payload checksum";
    case payload_validation_status::length_mismatch:
      return "payload length mismatch";
    case payload_validation_status::checksum_mismatch:
      return "payload checksum mismatch";
  }
  return "unknown payload validation status";
}

terrain_service::terrain_service()
    : implementation_(new implementation()) {}

terrain_service::~terrain_service() = default;
terrain_service::terrain_service(terrain_service&& other) noexcept = default;
terrain_service& terrain_service::operator=(terrain_service&& other) noexcept =
    default;

bool terrain_service::open(const terrain_dataset_config& config,
                           std::string& error) {
  implementation_.reset(new implementation());
  if (!safe_identifier(config.dataset_id)) {
    error = "dataset ID must contain only letters, digits, hyphens, or underscores";
    return false;
  }
  if (config.terrain_base_path.empty()) {
    error = "terrain base path is missing";
    return false;
  }
  if (config.minimum_level < 0 ||
      config.maximum_level < config.minimum_level ||
      config.maximum_level >= 40) {
    error = "terrain level range is invalid";
    return false;
  }
  for (const texture_descriptor& texture : config.textures) {
    if (!safe_identifier(texture.id) || texture.kind.empty() ||
        texture.url_template.empty() || texture.matrix_level_offset < 0 ||
        texture.maximum_level < 0 || texture.maximum_level > 28) {
      error = "texture descriptor is invalid";
      return false;
    }
  }
  for (const texture_descriptor& texture : config.textures) {
    if (texture.local_file_path.empty()) {
      continue;
    }
    implementation::texture_asset asset;
    asset.id = texture.id;
    asset.content_type = png_media_type;
    if (!read_file(texture.local_file_path, asset.payload, error)) {
      return false;
    }
    implementation_->texture_assets.push_back(std::move(asset));
  }

  if (!read_metadata(config.terrain_base_path + ".xml",
                     implementation_->metadata,
                     implementation_->root_count, error)) {
    return false;
  }
  implementation_->root_repository.open_read(
      config.terrain_base_path + ".root");
  if (!implementation_->root_repository.is_open()) {
    error = "unable to open terrain root repository";
    return false;
  }
  implementation_->detail_repository.open_read(
      config.terrain_base_path + ".data");
  if (!implementation_->detail_repository.is_open()) {
    error = "unable to open terrain detail repository";
    return false;
  }
  auto& state = *implementation_;
  if (state.metadata.transform == core::coordinate_transform_kind::planar) {
    state.required_roots.push_back(core::planar_root().id());
  } else {
    for (const auto& root : core::cylindrical_roots()) state.required_roots.push_back(root.id());
  }
  if (config.prefix_closed) {
    try {
      state.availability = build_availability_index(state.metadata, state.root_repository,
                                                   state.detail_repository, config.maximum_level);
    } catch (const std::exception& exception) {
      error = exception.what();
      return false;
    }
  }
  state.config = config;
  state.manifest = bytes(manifest_json(config, state.metadata, state.root_count, state.availability));
  state.opened = true;
  if (!ready()) {
    state.opened = false;
    error = "required terrain roots are missing or unreadable";
    return false;
  }
  error.clear();
  return true;
}

bool terrain_service::is_open() const {
  return implementation_ && implementation_->opened;
}

bool terrain_service::open_reader(const terrain_service& primary, std::string& error) {
  if (this == &primary || !primary.is_open()) {
    error = "invalid primary terrain reader";
    return false;
  }
  const auto& source = *primary.implementation_;
  auto config = source.config;
  config.prefix_closed = false;
  if (!open(config, error)) return false;
  implementation_->config.prefix_closed = source.config.prefix_closed;
  implementation_->availability = source.availability;
  implementation_->manifest = source.manifest;
  return true;
}

bool terrain_service::ready() const {
  if (!is_open()) return false;
  const auto& state = *implementation_;
  for (const auto& id : state.required_roots) {
    const vic::vfs::db_repository::key_t key(id[0], id[1], id[2]);
    std::uint32_t size = 0;
    const std::uint8_t* data = nullptr;
    if (state.root_repository.lookup(key, data, size) != vic::vfs::db_repository::read_status::found ||
        codec::verify_cbdam_height_record_patch(data, size, state.metadata.patch_dimension + 1U) !=
            codec::decode_status::ok) return false;
    const auto detail = state.detail_repository.lookup(key, data, size);
    if (detail == vic::vfs::db_repository::read_status::error ||
        (detail == vic::vfs::db_repository::read_status::found &&
         codec::verify_cbdam_height_record_patch(data, size, state.metadata.patch_dimension) !=
             codec::decode_status::ok)) return false;
  }
  return true;
}

bool terrain_service::export_index(const std::string& output_base, int bootstrap_level,
                                   std::string& error) const {
  if (!is_open() || output_base.empty()) {
    error = "missing terrain dataset or index destination";
    return false;
  }
  const auto& state = *implementation_;
  try {
    const auto summary = state.config.prefix_closed ? state.availability :
        build_availability_index(state.metadata, state.root_repository,
                                 state.detail_repository, state.config.maximum_level);
    const auto boot = build_bootstrap(state.metadata, state.root_repository,
                                      state.detail_repository, bootstrap_level);
    std::ofstream binary(output_base + ".bootstrap.bin", std::ios::binary);
    binary.write(reinterpret_cast<const char*>(boot.data()), boot.size());
    binary.close();
    if (!binary) {
      error = "failed to write bootstrap binary";
      return false;
    }
    std::ofstream json(output_base + ".availability.json", std::ios::binary);
    json << format_availability_json(summary) << '\n';
    json.close();
    if (!json) {
      error = "failed to write availability metadata";
      return false;
    }
  } catch (const std::exception& exception) {
    error = exception.what();
    return false;
  }
  error.clear();
  return true;
}

const core::dataset_metadata& terrain_service::metadata() const {
  return implementation_->metadata;
}

http_response terrain_service::handle(const http_request& request) const {
  if (!is_open()) {
    return problem(503, "service_unavailable",
                   "terrain dataset is not open");
  }
  const bool head = request.method == "HEAD";
  if (request.method != "GET" && !head) {
    http_response response =
        problem(405, "method_not_allowed", "only GET and HEAD are supported");
    set_header(response, "Allow", "GET, HEAD");
    return response;
  }

  const std::vector<std::string> segments = split_path(request.target);
  if (segments.size() < 5U || segments[0] != "terra" ||
      segments[1] != "v1" || segments[2] != "datasets") {
    return problem(400, "malformed_path",
                   "request path does not match the terrain v1 contract");
  }
  if (segments[3] != implementation_->config.dataset_id) {
    return problem(404, "dataset_not_found", "dataset was not found");
  }

  const std::string if_none_match =
      header_value(request.headers, "If-None-Match");
  if (segments.size() == 5U && segments[4] == "manifest") {
    const auto& payload = implementation_->manifest;
    return payload_response(payload.data(), payload.size(), manifest_media_type,
                            head, if_none_match, false);
  }

  if (segments.size() == 6U && segments[4] == "textures") {
    return implementation_->texture_response(segments[5], head,
                                             if_none_match);
  }

  if (segments.size() != 8U ||
      (segments[4] != "roots" && segments[4] != "patches")) {
    return problem(400, "malformed_path",
                   "request path does not match a terrain patch endpoint");
  }
  core::grid_point key = {{0, 0, 0}};
  if (!parse_grid_value(segments[5], key[0]) ||
      !parse_grid_value(segments[6], key[1]) ||
      !parse_grid_value(segments[7], key[2])) {
    return problem(400, "malformed_patch_key",
                   "patch key must contain three bounded decimal integers");
  }
  auto response = implementation_->record_response(
      segments[4] == "roots", key, head, if_none_match);
  if (head) response.body.clear();
  return response;
}

}  // namespace service
}  // namespace terra
