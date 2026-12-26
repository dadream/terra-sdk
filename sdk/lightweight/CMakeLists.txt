cmake_minimum_required(VERSION 3.16)
if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
    file(STRINGS "${CMAKE_CURRENT_SOURCE_DIR}/../../CMakeLists.txt" _version
        REGEX "^project\\(TerraSdk VERSION ")
    string(REGEX MATCH "[0-9]+\\.[0-9]+\\.[0-9]+" _version "${_version}")
    project(TerraLightweight VERSION "${_version}" LANGUAGES C CXX)
endif()
include(GNUInstallDirs)
include(CMakePackageConfigHelpers)
include(../cmake/LightweightSources.cmake)
get_filename_component(_root "${CMAKE_CURRENT_SOURCE_DIR}/../.." ABSOLUTE)
set(_adapter "${_root}/adapters/wasm/lightweight")

add_library(terra_lightweight STATIC "${_adapter}/terra.cpp" "${_adapter}/surface_geometry.cpp")
add_library(Terra::lightweight ALIAS terra_lightweight)
foreach(_name IN LISTS TERRA_LIGHTWEIGHT_SOURCES)
    target_sources(terra_lightweight PRIVATE "${_root}/sdk/src/${_name}.cpp")
endforeach()
target_include_directories(terra_lightweight PRIVATE "${_root}/sdk/include"
    INTERFACE "$<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>")
target_compile_features(terra_lightweight PRIVATE cxx_std_14)
set_target_properties(terra_lightweight PROPERTIES CXX_EXTENSIONS OFF
    POSITION_INDEPENDENT_CODE ON EXPORT_NAME lightweight)
if(CMAKE_CXX_COMPILER_ID MATCHES "GNU|Clang")
    target_compile_options(terra_lightweight PRIVATE -Wall -Wextra -ffp-contract=off)
endif()

set(_package "${CMAKE_INSTALL_LIBDIR}/cmake/TerraLightweight")
write_basic_package_version_file("${CMAKE_CURRENT_BINARY_DIR}/TerraLightweightConfigVersion.cmake"
    VERSION "${PROJECT_VERSION}" COMPATIBILITY ExactVersion)
install(TARGETS terra_lightweight EXPORT TerraLightweightTargets
    ARCHIVE DESTINATION "${CMAKE_INSTALL_LIBDIR}" COMPONENT TerraLightweight)
install(EXPORT TerraLightweightTargets FILE TerraLightweightConfig.cmake
    NAMESPACE Terra:: DESTINATION "${_package}" COMPONENT TerraLightweight)
install(FILES "${CMAKE_CURRENT_BINARY_DIR}/TerraLightweightConfigVersion.cmake"
    DESTINATION "${_package}" COMPONENT TerraLightweight)
install(FILES "${_adapter}/terra.h" context.hpp
    DESTINATION "${CMAKE_INSTALL_INCLUDEDIR}/terra/lightweight" COMPONENT TerraLightweight)
if(EXISTS "${_root}/sdk/LICENSE")
    set(_license "${_root}/sdk/LICENSE")
else()
    set(_license "${_root}/LICENSE")
endif()
install(FILES "${_license}" README.md DESTINATION . COMPONENT TerraLightweight)
