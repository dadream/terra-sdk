cmake_minimum_required(VERSION 3.16)
project(TerraLightweightMigration LANGUAGES C CXX)
if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "The lightweight migration target requires Emscripten")
endif()
get_filename_component(TERRA_SDK_SOURCE_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../.." ABSOLUTE)
add_executable(terra_batch terra.cpp surface_geometry.cpp)
set(_sources
    core/coordinate_transform core/grid core/wmts core/payload_budget core/digest
    imagery/model codec/cbdam_height codec/cbdam_hierarchy
    frame/camera frame/input_identity frame/lod frame/mesh frame/surface_mesh frame/height_query frame/height_demand frame/height_session
    frame/record_storage frame/height_storage frame/terrain_storage frame/terrain_model)
foreach(_source IN LISTS _sources)
    target_sources(terra_batch PRIVATE "${TERRA_SDK_SOURCE_ROOT}/sdk/src/${_source}.cpp")
    list(APPEND _core_sources "${TERRA_SDK_SOURCE_ROOT}/sdk/src/${_source}.cpp")
endforeach()
target_include_directories(terra_batch PRIVATE "${TERRA_SDK_SOURCE_ROOT}/sdk/include")
target_compile_features(terra_batch PRIVATE cxx_std_14)
target_compile_definitions(terra_batch PRIVATE TERRA_SDK_NO_EXCEPTIONS=1)
target_compile_options(terra_batch PRIVATE -Oz -flto -Wall -Wextra -fno-exceptions)
# Preserve throughput in the wavelet and geometry arithmetic. LTO still removes
# unused Native full-value APIs and their receipt/imagery coordination paths.
set_source_files_properties(
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/codec/cbdam_height.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/codec/cbdam_hierarchy.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/frame/surface_mesh.cpp"
    PROPERTIES COMPILE_OPTIONS "-O2")
set_source_files_properties(surface_geometry.cpp PROPERTIES COMPILE_OPTIONS "-O2;-ffp-contract=off")
target_link_options(terra_batch PRIVATE -Oz -flto --no-entry
    "-sSTANDALONE_WASM=1" "-sFILESYSTEM=0" "-sALLOW_MEMORY_GROWTH=1" "-sABORTING_MALLOC=0" "-sIMPORTED_MEMORY=1"
    "-sINITIAL_MEMORY=16777216" "-sMAXIMUM_MEMORY=268435456" "-sERROR_ON_UNDEFINED_SYMBOLS=1"
    "--js-library=${TERRA_SDK_SOURCE_ROOT}/adapters/wasm/clock.js"
    "-sEXPORTED_FUNCTIONS=_terra_abi_version,_terra_layout,_terra_create,_terra_destroy,_terra_set_camera,_terra_get_camera_snapshot,_terra_step,_terra_get_pending_requests,_terra_submit_records,_terra_begin_cut,_terra_capture_cut,_terra_read_draws,_terra_sample_surface,_terra_prepare_geometry,_terra_query_height,_terra_height_begin,_terra_height_step,_terra_height_end,_terra_get_shared_buffer,_terra_release_cut,_terra_evict,_terra_get_stats,_terra_alloc,_terra_free")
set_target_properties(terra_batch PROPERTIES CXX_EXTENSIONS OFF SUFFIX ".wasm")

# The identical Native ABI contract also executes on Wasm32. Its filesystem,
# allocation observer and SHA oracle are test-only and do not enter terra_batch.
add_executable(terra_batch_contract terra.cpp surface_geometry.cpp ${_core_sources}
    "${TERRA_SDK_SOURCE_ROOT}/tests/sdk/terra_batch_api.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/tests/sdk/observed_allocations.cpp")
target_include_directories(terra_batch_contract PRIVATE "${TERRA_SDK_SOURCE_ROOT}/sdk/include")
target_compile_features(terra_batch_contract PRIVATE cxx_std_14)
target_compile_definitions(terra_batch_contract PRIVATE TERRA_SDK_NO_EXCEPTIONS=1)
target_compile_options(terra_batch_contract PRIVATE -Oz -flto -Wall -Wextra)
target_link_options(terra_batch_contract PRIVATE -Oz -flto
    "-sENVIRONMENT=node" "-sWASM_ASYNC_COMPILATION=0" "-sEXIT_RUNTIME=1"
    "-sALLOW_MEMORY_GROWTH=1" "-sINITIAL_MEMORY=16777216" "-sMAXIMUM_MEMORY=134217728"
    "--embed-file=${TERRA_SDK_SOURCE_ROOT}/testdata/miniprogram/golden/globe_root_0_record.bin@/root.bin"
    "--embed-file=${TERRA_SDK_SOURCE_ROOT}/testdata/miniprogram/golden/globe_root_0_detail_record.bin@/detail.bin"
    "--js-library=${TERRA_SDK_SOURCE_ROOT}/adapters/wasm/clock.js")
set_target_properties(terra_batch_contract PROPERTIES CXX_EXTENSIONS OFF SUFFIX ".js")
