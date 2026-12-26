#ifndef TERRA_LIGHTWEIGHT_CONTEXT_HPP
#define TERRA_LIGHTWEIGHT_CONTEXT_HPP

#include <memory>
#include "terra.h"

namespace terra {
namespace lightweight {

struct context_deleter {
  void operator()(terra_context* value) const noexcept { terra_destroy(value); }
};

using context_ptr = std::unique_ptr<terra_context, context_deleter>;

inline context_ptr make_context(const terra_config& config) {
  if (terra_abi_version() != TERRA_BATCH_ABI_VERSION) return {};
  return context_ptr(terra_create(&config));
}

}  // namespace lightweight
}  // namespace terra

#endif
