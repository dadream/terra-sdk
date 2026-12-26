#include <terra/lightweight/terra.h>

int main(void) {
  terra_config config = {sizeof(terra_config), TERRA_BATCH_ABI_VERSION, 64, 4, 4096,
    4 * 1024 * 1024, 16 * 1024 * 1024, 1, 6378137.0, 1.0, -180, -90, 180, 90, 0, 0};
  const terra_camera camera = {800, 480, 0, 0, 116, 40, 9000, 0, 0, 0, 0.52};
  terra_camera_snapshot snapshot = {0};
  const uint32_t* layout = terra_layout();
  if (terra_abi_version() != 55 || layout[0] != sizeof(config) ||
      layout[1] != sizeof(camera) || layout[16] != sizeof(terra_geometry)) return 1;
  terra_context* context = terra_create(&config);
  if (!context) return 2;
  const int success = terra_set_camera(context, &camera) == TERRA_OK &&
    terra_get_camera_snapshot(context, &snapshot) == TERRA_OK &&
    snapshot.range == camera.range && snapshot.far_plane > snapshot.near_plane;
  terra_destroy(context);
  return success ? 0 : 3;
}
