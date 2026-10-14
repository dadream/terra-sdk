#include <terra/frame/height_storage.hpp>

#include <algorithm>
#include <cassert>
#include <utility>

namespace terra {
namespace frame {
namespace {
std::size_t bytes(const codec::height_fragment& value) {
  return value.values.capacity() * sizeof(std::int32_t);
}
std::size_t bytes(const codec::height_diamond& value) {
  return bytes(value.fragments[0]) + bytes(value.fragments[1]);
}
}  // namespace

struct height_storage::state {
  std::size_t maximum = 0U, resident = 0U, work = 0U, peak = 0U;
};

height_storage::credit::credit(credit&& other) noexcept { *this = std::move(other); }
height_storage::credit& height_storage::credit::operator=(credit&& other) noexcept {
  if (this != &other) {
    clear(); owner_ = std::move(other.owner_); bytes_ = other.bytes_; resident_ = other.resident_;
    other.bytes_ = 0U;
  }
  return *this;
}
height_storage::credit::~credit() { clear(); }
void height_storage::credit::clear() { shrink(0U); owner_.reset(); }
void height_storage::credit::shrink(std::size_t value) {
  assert(value <= bytes_);
  if (owner_) (resident_ ? owner_->resident : owner_->work) -= bytes_ - value;
  bytes_ = value;
}

height_storage::height_storage(std::size_t maximum) : state_(std::make_shared<state>()) {
  state_->maximum = maximum;
}
height_storage::handle height_storage::empty() const {
  auto result = std::make_shared<block>();
  result->allocation_.owner_ = state_; result->allocation_.resident_ = true;
  return result;
}
std::size_t height_storage::fragment_bytes(std::size_t n) {
  return (n + 1U) * (n + 2U) / 2U * sizeof(std::int32_t);
}
std::size_t height_storage::workspace_bytes(std::size_t n) {
  return (2U * (n + 1U) * (n + 1U) + n * n + (2U * n + 1U) * (2U * n + 1U)) * sizeof(std::int32_t);
}
std::size_t height_storage::resident_bytes() const { return state_->resident; }
std::size_t height_storage::work_bytes() const { return state_->work; }
std::size_t height_storage::peak_bytes() const { return state_->peak; }
std::size_t height_storage::maximum_bytes() const { return state_->maximum; }
bool height_storage::reserve(std::size_t value, credit& output) {
  assert(!output.owner_);
  const auto occupied = state_->resident + state_->work;
  if (occupied > state_->maximum || value > state_->maximum - occupied) return false;
  output.owner_ = state_; output.bytes_ = value;
  state_->work += value; state_->peak = std::max(state_->peak, occupied + value);
  return true;
}
void height_storage::adopt(credit& source, credit& destination, std::size_t value) {
  assert(source.owner_ == state_ && !source.resident_ && source.bytes_ >= value);
  assert(destination.owner_ == state_ && destination.resident_);
  source.shrink(source.bytes_ - value);
  destination.bytes_ += value; state_->resident += value;
}
codec::hierarchy_status height_storage::root(const codec::height_patch& record, handle& output) {
  if (record.rows < 2U || record.rows > codec::maximum_cbdam_patch_dimension + 1U ||
      record.rows != record.columns) return codec::hierarchy_status::invalid_shape;
  credit work;
  if (!reserve(2U * fragment_bytes(record.rows - 1U), work)) return codec::hierarchy_status::resource_limit;
  auto result = empty();
  const auto status = codec::make_cbdam_root_height(record, result->value_);
  if (status != codec::hierarchy_status::ok) return status;
  adopt(work, result->allocation_, bytes(result->value_));
  output = std::move(result);
  return status;
}
codec::hierarchy_status height_storage::refine(const codec::height_diamond& parent,
    const codec::height_patch& detail, std::size_t copies, refinement& output) {
  if (output.allocation_.owner_ || parent.dimension == 0U || parent.dimension > codec::maximum_cbdam_patch_dimension)
    return codec::hierarchy_status::invalid_shape;
  const auto payload = 4U * fragment_bytes(parent.dimension);
  if (payload > state_->maximum || copies > state_->maximum - payload) return codec::hierarchy_status::resource_limit;
  if (!reserve(payload + std::max(workspace_bytes(parent.dimension), copies), output.allocation_))
    return codec::hierarchy_status::resource_limit;
  const auto status = codec::refine_cbdam_height(parent, detail, output.value_);
  if (status != codec::hierarchy_status::ok) {
    output.value_ = codec::height_refinement(); output.allocation_.clear(); return status;
  }
  std::size_t produced = 0U;
  for (const auto& child : output.value_.children) produced += bytes(child);
  // Codec scratch is gone. Keep destinations and admitted copies through
  // their transfer; another producer cannot spend their remaining credit.
  output.allocation_.shrink(produced + copies);
  output.copy_remaining_ = copies;
  return status;
}
std::size_t height_storage::copy_bytes(const handle& destination, std::size_t fragment) {
  return destination && !destination.unique() && fragment < 2U
      ? bytes(destination->value_.fragments[1U - fragment]) : 0U;
}
bool height_storage::replace(handle& destination, std::size_t fragment,
                             refinement& source, std::size_t child) {
  if (fragment >= 2U || child >= 4U || !source.value_.has_child(child / 2U, child % 2U) ||
      source.allocation_.owner_ != state_ ||
      (destination && (destination->allocation_.owner_ != state_ ||
        (destination->value_.dimension && destination->value_.dimension != source.value_.dimension)))) return false;
  const auto copied = copy_bytes(destination, fragment);
  auto& incoming = source.value_.children[child];
  const auto transferred = bytes(incoming);
  if (copied > source.copy_remaining_ || source.allocation_.bytes_ < copied + transferred) return false;
  if (!destination) destination = empty();
  else if (!destination.unique()) {
    auto fresh = empty();
    fresh->value_.dimension = destination->value_.dimension; fresh->value_.fragment_mask = destination->value_.fragment_mask;
    fresh->value_.fragments[1U - fragment] = destination->value_.fragments[1U - fragment];
    adopt(source.allocation_, fresh->allocation_, bytes(fresh->value_.fragments[1U - fragment]));
    source.copy_remaining_ -= copied;
    destination = std::move(fresh);
  }
  auto& target = destination->value_;
  const auto previous = bytes(target.fragments[fragment]);
  // Drop the replaced array before returning its charge. Shared old blocks
  // remain untouched and charged until their own final reader releases them.
  target.fragments[fragment] = codec::height_fragment();
  destination->allocation_.shrink(destination->allocation_.bytes_ - previous);
  target.fragments[fragment] = std::move(incoming);
  adopt(source.allocation_, destination->allocation_, transferred);
  target.dimension = source.value_.dimension;
  target.fragment_mask |= std::uint8_t(1U << fragment);
  source.value_.child_mask &= std::uint8_t(~(1U << child));
  return true;
}

}  // namespace frame
}  // namespace terra
