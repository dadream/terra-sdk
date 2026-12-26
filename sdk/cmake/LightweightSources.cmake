# Translation units shared by the standalone library and Wasm.
set(TERRA_LIGHTWEIGHT_SOURCES
    core/coordinate_transform core/grid core/wmts core/payload_budget core/digest
    imagery/model codec/cbdam_height codec/cbdam_hierarchy
    frame/camera frame/input_identity frame/lod frame/mesh frame/surface_mesh frame/height_query frame/height_demand frame/height_session
    frame/record_storage frame/height_storage frame/terrain_storage frame/terrain_model)
