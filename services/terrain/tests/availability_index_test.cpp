#include "availability_index.hpp"

#include <terra/service/terrain_service.hpp>

#include <vic/vfs/repository.hpp>

#include <algorithm>
#include <iostream>
#include <stdexcept>
#include <string>

namespace {

void require(bool condition, const std::string& message) {
  if (!condition) {
    throw std::runtime_error(message);
  }
}

terra::service::http_response request(
    const terra::service::terrain_service& service,
    const std::string& method, const std::string& target,
    const terra::service::http_headers& headers = {}) {
  terra::service::http_request value;
  value.method = method;
  value.target = target;
  value.headers = headers;
  return service.handle(value);
}

std::string text(const terra::service::http_response& response) {
  return std::string(response.body.begin(), response.body.end());
}

}  // namespace

int main(int argc, char** argv) {
  try {
    require(argc == 2, "expected terrain base path argument");
    const std::string terrain_base = argv[1];

    // 1. Default v1 mode: no availability field, no X-Terra-No-Descendants.
    terra::service::terrain_dataset_config v1_config;
    v1_config.dataset_id = "ps-1k";
    v1_config.terrain_base_path = terrain_base;
    v1_config.minimum_level = 0;
    v1_config.maximum_level = 30;
    require(!v1_config.prefix_closed, "prefix_closed must default to false");

    terra::service::terrain_service v1_service;
    std::string error;
    require(v1_service.open(v1_config, error),
            "v1 service open failed: " + error);

    const auto v1_manifest =
        request(v1_service, "GET", "/terra/v1/datasets/ps-1k/manifest");
    require(v1_manifest.status == 200, "v1 manifest failed");
    const std::string v1_manifest_text = text(v1_manifest);
    require(v1_manifest_text.find("\"availability\"") == std::string::npos,
            "v1 default manifest must not include availability");

    const auto v1_missing_detail = request(
        v1_service, "GET", "/terra/v1/datasets/ps-1k/patches/123/456/789");
    require(v1_missing_detail.status == 404, "v1 missing detail was not 404");
    require(v1_missing_detail.header("X-Terra-No-Descendants").empty(),
            "v1 default 404 must not emit X-Terra-No-Descendants");
    require(v1_missing_detail.header("Cache-Control") == "no-store",
            "v1 default 404 Cache-Control changed");
    require(text(v1_missing_detail) ==
                "{\"error\":{\"code\":\"patch_not_found\","
                "\"message\":\"detail patch was not found\"}}\n",
            "v1 default 404 body changed");

    const auto v1_missing_root = request(
        v1_service, "GET",
        "/terra/v1/datasets/ps-1k/roots/-268435456/0/268435456");
    require(v1_missing_root.status == 404, "v1 missing root was not 404");
    require(v1_missing_root.header("X-Terra-No-Descendants").empty(),
            "v1 default root 404 must not emit X-Terra-No-Descendants");
    require(v1_missing_root.header("Cache-Control") == "no-store",
            "v1 default root 404 Cache-Control changed");

    // 2. Direct availability_index calculation on real ps_1k repository.
    vic::vfs::repository root_repo;
    vic::vfs::repository detail_repo;
    root_repo.open_read(terrain_base + ".root");
    detail_repo.open_read(terrain_base + ".data");
    require(root_repo.is_open() && detail_repo.is_open(),
            "failed to open ps_1k repositories");

    const terra::service::availability_summary full_summary =
        terra::service::build_availability_index(
            v1_service.metadata(), root_repo, detail_repo, 30);
    require(full_summary.prefix_closed, "summary prefix_closed was false");
    require(full_summary.root_patch_count == 1U,
            "expected exactly 1 root patch in ps_1k");
    require(full_summary.detail_patch_count > 0U,
            "expected detail patches in ps_1k");
    require(full_summary.data_max_level > 0 &&
                full_summary.data_max_level <= 30,
            "unexpected data_max_level for ps_1k");
    require(full_summary.roots.size() == 1U,
            "expected 1 planar root summary");
    require(full_summary.roots[0].index == 0U &&
                full_summary.roots[0].has_root &&
                full_summary.roots[0].max_level == full_summary.data_max_level,
            "root summary inconsistent with data_max_level");
    const int max_quad_level = *std::max_element(
        full_summary.roots[0].quad_max_levels.begin(),
        full_summary.roots[0].quad_max_levels.end());
    require(max_quad_level == full_summary.data_max_level,
            "max quad_max_levels did not match data_max_level");

    // Capped scans at maximum_level=0 and maximum_level=1.
    const terra::service::availability_summary cap0 =
        terra::service::build_availability_index(
            v1_service.metadata(), root_repo, detail_repo, 0);
    require(cap0.data_max_level == 0 && cap0.root_patch_count == 1U &&
                cap0.detail_patch_count == 0U,
            "maximum_level=0 scan did not stop at roots");
    for (int quad_level : cap0.roots[0].quad_max_levels) {
      require(quad_level == -1, "maximum_level=0 quad should be -1");
    }

    const terra::service::availability_summary cap1 =
        terra::service::build_availability_index(
            v1_service.metadata(), root_repo, detail_repo, 1);
    require(cap1.data_max_level == 1 && cap1.detail_patch_count > 0U &&
                cap1.detail_patch_count <= 4U,
            "maximum_level=1 scan did not cap at level 1");

    const std::string formatted =
        terra::service::format_availability_json(full_summary);
    require(formatted.find("\"prefix_closed\": true") != std::string::npos,
            "formatted availability missing prefix_closed");
    require(formatted.find("\"data_max_level\": " +
                           std::to_string(full_summary.data_max_level)) !=
                std::string::npos,
            "formatted availability missing data_max_level");

    // 3. v1.1 --prefix-closed service mode.
    terra::service::terrain_dataset_config v11_config = v1_config;
    v11_config.prefix_closed = true;

    terra::service::terrain_service v11_service;
    require(v11_service.open(v11_config, error),
            "v1.1 service open failed: " + error);

    const auto v11_manifest =
        request(v11_service, "GET", "/terra/v1/datasets/ps-1k/manifest");
    require(v11_manifest.status == 200, "v1.1 manifest failed");
    require(v11_manifest.content_type ==
                "application/vnd.terra.dataset+json;version=1",
            "v1.1 manifest media type must remain v1 compatible");
    require(terra::service::validate_payload(
                v11_manifest.body, v11_manifest.header("Content-Length"),
                v11_manifest.header("X-Terra-Checksum")) ==
                terra::service::payload_validation_status::ok,
            "v1.1 manifest integrity validation failed");
    require(v11_manifest.header("ETag") != v1_manifest.header("ETag"),
            "v1.1 manifest ETag should differ from v1 manifest ETag");
    const auto v11_manifest_304 = request(
        v11_service, "GET", "/terra/v1/datasets/ps-1k/manifest",
        {{"If-None-Match", v11_manifest.header("ETag")}});
    require(v11_manifest_304.status == 304 && v11_manifest_304.body.empty(),
            "v1.1 manifest conditional request did not return 304");

    const std::string v11_manifest_text = text(v11_manifest);
    require(v11_manifest_text.find("\"schema_version\": 1") !=
                std::string::npos,
            "v1.1 manifest schema_version changed");
    require(v11_manifest_text.find("\"availability\":") != std::string::npos,
            "v1.1 manifest missing availability object");
    require(v11_manifest_text.find("\"prefix_closed\": true") !=
                std::string::npos,
            "v1.1 manifest missing prefix_closed=true");
    require(v11_manifest_text.find("\"data_max_level\": " +
                                   std::to_string(full_summary.data_max_level)) !=
                std::string::npos,
            "v1.1 manifest missing exact data_max_level");
    require(v11_manifest_text.find("\"quad_max_levels\": [") !=
                std::string::npos,
            "v1.1 manifest missing quad_max_levels");

    // 404 patch_not_found in --prefix-closed mode.
    const auto v11_missing_detail = request(
        v11_service, "GET", "/terra/v1/datasets/ps-1k/patches/123/456/789");
    require(v11_missing_detail.status == 404,
            "v1.1 missing detail was not 404");
    require(v11_missing_detail.content_type == "application/problem+json",
            "v1.1 missing detail content type changed");
    require(v11_missing_detail.header("X-Terra-No-Descendants") == "1",
            "v1.1 missing detail lacked X-Terra-No-Descendants: 1");
    require(v11_missing_detail.header("Cache-Control") ==
                "public, max-age=31536000, immutable",
            "v1.1 missing detail lacked immutable Cache-Control");
    require(v11_missing_detail.header("Content-Length") ==
                std::to_string(v11_missing_detail.body.size()),
            "v1.1 missing detail Content-Length mismatch");
    require(v11_missing_detail.header("X-Content-Type-Options") == "nosniff",
            "v1.1 missing detail lacked nosniff header");
    require(text(v11_missing_detail) ==
                "{\"error\":{\"code\":\"patch_not_found\","
                "\"message\":\"detail patch was not found\","
                "\"descendants\":\"none\"}}\n",
            "v1.1 missing detail problem envelope mismatch");

    const auto v11_missing_root = request(
        v11_service, "GET",
        "/terra/v1/datasets/ps-1k/roots/-268435456/0/268435456");
    require(v11_missing_root.status == 404, "v1.1 missing root was not 404");
    require(v11_missing_root.header("X-Terra-No-Descendants") == "1",
            "v1.1 missing root lacked X-Terra-No-Descendants: 1");
    require(v11_missing_root.header("Cache-Control") ==
                "public, max-age=31536000, immutable",
            "v1.1 missing root lacked immutable Cache-Control");
    require(text(v11_missing_root) ==
                "{\"error\":{\"code\":\"patch_not_found\","
                "\"message\":\"root patch was not found\","
                "\"descendants\":\"none\"}}\n",
            "v1.1 missing root problem envelope mismatch");

    // Non-patch 404 (dataset_not_found) must NOT get X-Terra-No-Descendants.
    const auto v11_missing_dataset = request(
        v11_service, "GET", "/terra/v1/datasets/unknown/manifest");
    require(v11_missing_dataset.status == 404,
            "v1.1 missing dataset was not 404");
    require(v11_missing_dataset.header("X-Terra-No-Descendants").empty(),
            "dataset_not_found must not emit X-Terra-No-Descendants");
    require(v11_missing_dataset.header("Cache-Control") == "no-store",
            "dataset_not_found must remain no-store");

    // Real root & detail patch lookups remain identical in v1.1 mode.
    const auto v1_root = request(
        v1_service, "GET", "/terra/v1/datasets/ps-1k/roots/0/0/268435456");
    const auto v11_root = request(
        v11_service, "GET", "/terra/v1/datasets/ps-1k/roots/0/0/268435456");
    require(v11_root.status == 200 && v11_root.body == v1_root.body,
            "v1.1 root patch payload diverged from v1");
    require(v11_root.header("X-Terra-No-Descendants").empty(),
            "200 root patch must not emit X-Terra-No-Descendants");

    const auto v1_detail = request(
        v1_service, "GET",
        "/terra/v1/datasets/ps-1k/patches/-268435456/0/268435456");
    const auto v11_detail = request(
        v11_service, "GET",
        "/terra/v1/datasets/ps-1k/patches/-268435456/0/268435456");
    require(v11_detail.status == 200 && v11_detail.body == v1_detail.body,
            "v1.1 detail patch payload diverged from v1");
    require(v11_detail.header("X-Terra-No-Descendants").empty(),
            "200 detail patch must not emit X-Terra-No-Descendants");

    std::cout << "Terrain service v1.1 availability index tests passed "
              << "(data_max_level=" << full_summary.data_max_level
              << ", detail_patches=" << full_summary.detail_patch_count
              << ").\n";
    return 0;
  } catch (const std::exception& exception) {
    std::cerr << exception.what() << '\n';
    return 1;
  }
}
