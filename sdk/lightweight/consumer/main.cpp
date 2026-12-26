#include <terra/lightweight/context.hpp>

int main() {
  terra_config config{sizeof(terra_config), TERRA_BATCH_ABI_VERSION, 64, 4, 4096,
    4 * 1024 * 1024, 16 * 1024 * 1024, 1, 6378137.0, 1.0, -180, -90, 180, 90, 0, 0};
  auto context = terra::lightweight::make_context(config);
  if (!context) return 1;
  --config.api_version;
  if (terra::lightweight::make_context(config)) return 2;
  terra_stats stats{};
  if (terra_get_stats(context.get(), &stats) != TERRA_OK || stats.captures) return 3;
  if (terra_prepare_geometry(nullptr, TERRA_GEOMETRY_NORMALS, 0, 0) != TERRA_INVALID) return 4;
  return 0;
}
