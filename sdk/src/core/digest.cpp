#include <terra/core/digest.hpp>

#include <algorithm>
#include <cstring>
#include <limits>

namespace terra {
namespace core {
namespace {
std::uint32_t rotate(std::uint32_t value, unsigned count) {
  return (value >> count) | (value << (32U - count));
}
const std::uint32_t constants[64] = {
  0x428a2f98U,0x71374491U,0xb5c0fbcfU,0xe9b5dba5U,0x3956c25bU,0x59f111f1U,0x923f82a4U,0xab1c5ed5U,
  0xd807aa98U,0x12835b01U,0x243185beU,0x550c7dc3U,0x72be5d74U,0x80deb1feU,0x9bdc06a7U,0xc19bf174U,
  0xe49b69c1U,0xefbe4786U,0x0fc19dc6U,0x240ca1ccU,0x2de92c6fU,0x4a7484aaU,0x5cb0a9dcU,0x76f988daU,
  0x983e5152U,0xa831c66dU,0xb00327c8U,0xbf597fc7U,0xc6e00bf3U,0xd5a79147U,0x06ca6351U,0x14292967U,
  0x27b70a85U,0x2e1b2138U,0x4d2c6dfcU,0x53380d13U,0x650a7354U,0x766a0abbU,0x81c2c92eU,0x92722c85U,
  0xa2bfe8a1U,0xa81a664bU,0xc24b8b70U,0xc76c51a3U,0xd192e819U,0xd6990624U,0xf40e3585U,0x106aa070U,
  0x19a4c116U,0x1e376c08U,0x2748774cU,0x34b0bcb5U,0x391c0cb3U,0x4ed8aa4aU,0x5b9cca4fU,0x682e6ff3U,
  0x748f82eeU,0x78a5636fU,0x84c87814U,0x8cc70208U,0x90befffaU,0xa4506cebU,0xbef9a3f7U,0xc67178f2U
};
}  // namespace

sha256::sha256() : state_{{0x6a09e667U,0xbb67ae85U,0x3c6ef372U,0xa54ff53aU,
                           0x510e527fU,0x9b05688cU,0x1f83d9abU,0x5be0cd19U}} {}

void sha256::block(const std::uint8_t* bytes) {
  std::uint32_t words[64];
  for (std::size_t i = 0U; i < 16U; ++i)
    words[i] = (std::uint32_t(bytes[4U*i]) << 24U) | (std::uint32_t(bytes[4U*i+1U]) << 16U) |
        (std::uint32_t(bytes[4U*i+2U]) << 8U) | bytes[4U*i+3U];
  for (std::size_t i = 16U; i < 64U; ++i) {
    const auto a = words[i-15U], b = words[i-2U];
    words[i] = words[i-16U] + (rotate(a,7U) ^ rotate(a,18U) ^ (a >> 3U)) + words[i-7U] +
        (rotate(b,17U) ^ rotate(b,19U) ^ (b >> 10U));
  }
  auto a=state_[0], b=state_[1], c=state_[2], d=state_[3];
  auto e=state_[4], f=state_[5], g=state_[6], h=state_[7];
  for (std::size_t i = 0U; i < 64U; ++i) {
    const auto first = h + (rotate(e,6U) ^ rotate(e,11U) ^ rotate(e,25U)) +
        ((e & f) ^ (~e & g)) + constants[i] + words[i];
    const auto second = (rotate(a,2U) ^ rotate(a,13U) ^ rotate(a,22U)) +
        ((a & b) ^ (a & c) ^ (b & c));
    h=g; g=f; f=e; e=d+first; d=c; c=b; b=a; a=first+second;
  }
  state_[0]+=a; state_[1]+=b; state_[2]+=c; state_[3]+=d;
  state_[4]+=e; state_[5]+=f; state_[6]+=g; state_[7]+=h;
}

void sha256::append(const void* data, std::size_t count) {
  const auto* bytes = static_cast<const std::uint8_t*>(data);
  bytes_ += count;
  while (count) {
    if (!pending_count_ && count >= pending_.size()) {
      block(bytes); bytes += pending_.size(); count -= pending_.size();
    } else {
      const auto take = std::min(count, pending_.size() - pending_count_);
      std::memcpy(pending_.data() + pending_count_, bytes, take);
      pending_count_ += take; bytes += take; count -= take;
      if (pending_count_ == pending_.size()) { block(pending_.data()); pending_count_ = 0U; }
    }
  }
}

void sha256::uint32_le(std::uint32_t value) {
  std::uint8_t bytes[4];
  for (unsigned i = 0U; i < 4U; ++i) bytes[i] = static_cast<std::uint8_t>(value >> (8U*i));
  append(bytes, sizeof(bytes));
}

void sha256::float64_le(double value) {
  static_assert(sizeof(double) == 8U && std::numeric_limits<double>::is_iec559, "IEEE754 binary64 required");
  if (value == 0.0) value = 0.0;  // Canonical positive zero.
  std::uint64_t bits = 0U;
  std::memcpy(&bits, &value, sizeof(bits));
  uint32_le(static_cast<std::uint32_t>(bits));
  uint32_le(static_cast<std::uint32_t>(bits >> 32U));
}

digest256 sha256::finish() const {
  auto result = *this;
  const auto bits = bytes_ * 8U;
  const std::uint8_t marker = 0x80U, zero = 0U;
  result.append(&marker, 1U);
  while (result.pending_count_ != 56U) result.append(&zero, 1U);
  std::uint8_t length[8];
  for (unsigned i = 0U; i < 8U; ++i) length[i] = static_cast<std::uint8_t>(bits >> (56U - 8U*i));
  result.append(length, sizeof(length));
  digest256 digest{{}};
  for (std::size_t i = 0U; i < result.state_.size(); ++i)
    for (unsigned j = 0U; j < 4U; ++j)
      digest[4U*i+j] = static_cast<std::uint8_t>(result.state_[i] >> (24U - 8U*j));
  return digest;
}
}  // namespace core
}  // namespace terra
