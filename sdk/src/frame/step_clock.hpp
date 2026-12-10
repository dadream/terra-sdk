#ifndef TERRA_FRAME_STEP_CLOCK_HPP
#define TERRA_FRAME_STEP_CLOCK_HPP

#if defined(__EMSCRIPTEN__)
extern "C" double terra_monotonic_milliseconds();
#else
#include <chrono>
#endif

namespace terra {
namespace frame {

class step_clock {
 public:
  explicit step_clock(double maximum) : deadline_(maximum > 0.0 ? now() + maximum : 0.0) {}
  bool expired() const { return deadline_ > 0.0 && now() >= deadline_; }

 private:
  static double now() {
#if defined(__EMSCRIPTEN__)
    return terra_monotonic_milliseconds();
#else
    return std::chrono::duration<double, std::milli>(
        std::chrono::steady_clock::now().time_since_epoch()).count();
#endif
  }
  double deadline_;
};

}  // namespace frame
}  // namespace terra
#endif
