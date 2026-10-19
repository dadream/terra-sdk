#include <terra/c_api/terra.h>
#include <stddef.h>

int main(void) {
  terra_terrain_manifest_v3 manifest = {0};
  manifest.struct_size = (uint32_t)sizeof(manifest);
  return terra_abi_version() == TERRA_C_API_VERSION &&
                 terra_sizeof_terrain_manifest_v3() == sizeof(manifest) &&
                 terra_sizeof_imagery_region_v4() == 176U &&
                 offsetof(terra_imagery_region_v4, flags) == 168U &&
                 offsetof(terra_imagery_region_v4, domain) == 172U
             ? 0
             : 1;
}
