#ifndef TERRA_CORE_DIGEST_HPP
#define TERRA_CORE_DIGEST_HPP

#include <array>
#include <cstddef>
#include <cstdint>

namespace terra {
namespace core {

using digest256 = std::array<std::uint8_t, 32U>;

// Bounded streaming SHA-256, with explicit canonical numeric encodings.
// No retained input buffer or platform crypto dependency (including Wasm).
class sha256 {
 public:
  sha256();
  void append(const void* bytes, std::size_t count);
  void uint32_le(std::uint32_t value);
  void float64_le(double value);
  digest256 finish() const;

 private:
  void block(const std::uint8_t* bytes);
  std::array<std::uint32_t, 8U> state_;
  std::array<std::uint8_t, 64U> pending_{{}};
  std::uint64_t bytes_ = 0U;
  std::size_t pending_count_ = 0U;
};

}  // namespace core
}  // namespace terra
#endif
