cmake_minimum_required(VERSION 3.16)
project(TerraLodStreamContract LANGUAGES C CXX)
if(NOT EMSCRIPTEN)
    message(FATAL_ERROR "The LOD Wasm contract requires Emscripten")
endif()
get_filename_component(TERRA_SDK_SOURCE_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../.." ABSOLUTE)
add_executable(lod_stream_contract
    "${TERRA_SDK_SOURCE_ROOT}/tests/sdk/terra_frame_lod_stream.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/tests/sdk/observed_allocations.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/core/coordinate_transform.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/core/grid.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/core/wmts.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/core/digest.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/imagery/model.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/frame/camera.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/frame/input_identity.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/frame/lod.cpp"
    "${TERRA_SDK_SOURCE_ROOT}/sdk/src/frame/surface_mesh.cpp")
target_include_directories(lod_stream_contract PRIVATE "${TERRA_SDK_SOURCE_ROOT}/sdk/include")
target_compile_features(lod_stream_contract PRIVATE cxx_std_14)
target_compile_definitions(lod_stream_contract PRIVATE TERRA_SDK_NO_EXCEPTIONS=1)
target_compile_options(lod_stream_contract PRIVATE -O3 -flto -Wall -Wextra)
target_link_options(lod_stream_contract PRIVATE -O3 -flto
    "-sENVIRONMENT=node" "-sWASM_ASYNC_COMPILATION=0" "-sEXIT_RUNTIME=1"
    "-sALLOW_MEMORY_GROWTH=1" "-sINITIAL_MEMORY=16777216" "-sMAXIMUM_MEMORY=134217728"
    "--js-library=${TERRA_SDK_SOURCE_ROOT}/adapters/wasm/clock.js")
set_target_properties(lod_stream_contract PROPERTIES CXX_EXTENSIONS OFF SUFFIX ".js")
