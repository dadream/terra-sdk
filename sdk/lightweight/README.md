# Terra Lightweight Native preview

The library provides the terrain and camera core with batch ABI 55. The host
supplies input records, rendering, scheduling and event handling. Use one
context on one thread at a time. Keep input buffers alive through the call.
Release captures and end queries before destroying the context.

Use `find_package(TerraLightweight CONFIG REQUIRED)` and link the
`Terra::lightweight` target. C clients include `<terra/lightweight/terra.h>`
and link with the C++ runtime. C++14 clients can include
`<terra/lightweight/context.hpp>` for automatic context destruction.
The source distribution includes C and C++ programs in
`sdk/lightweight/consumer/`.

Initialize `terra_config.struct_size` and `api_version`. Check
`terra_abi_version()` and the pointer-size-specific `terra_layout()`
before passing buffers across a language boundary. Use the installed header
for the target architecture. A full SDK C API library exports overlapping
symbols and must stay in a different executable. This preview is a static
library for the tested toolchain and architecture. Its package version and
batch ABI are separate values.
