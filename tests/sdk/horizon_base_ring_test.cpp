#include <terra/frame/camera.hpp>
#include <terra/frame/lod.hpp>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <iostream>
#include <stdexcept>
#include <vector>

namespace {

using namespace terra::frame;

void require(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

std::size_t popcount_mask(std::uint8_t mask) {
  return std::size_t((mask & 1U) != 0U) + std::size_t((mask & 2U) != 0U);
}

camera_snapshot make_taian_camera(double range, double tilt_degrees) {
  const double pi = std::acos(-1.0);
  globe_camera cam(6378000.0F, 1280, 720, static_cast<float>(pi / 6.0));
  require(cam.is_valid(), "globe_camera invalid");
  require(cam.set_target_degrees(117.107, 36.256), "set_target_degrees failed");
  cam.set_distance(range);
  cam.set_tilt_radians(-tilt_degrees * pi / 180.0);
  return cam.snapshot();
}

struct cut_summary {
  std::size_t visible_fragments = 0U;
  std::size_t visible_l0_fragments = 0U;
  std::size_t visible_l8_to_l18_fragments = 0U;
  std::size_t ring_fragments = 0U;
  std::size_t closure_ring_fragments = 0U;
  std::size_t ring_max_level = 0U;
  std::size_t ring_min_level = 99U;
  std::size_t total_patches = 0U;
  std::array<std::size_t, 41U> visible_by_level{{}};
  std::array<std::size_t, 41U> ring_by_level{{}};
};

cut_summary summarize_cut(const cylindrical_lod_controller& lod,
                          std::uint64_t revision,
                          std::size_t patch_count,
                          std::size_t ring_level_cap = 18U) {
  cut_summary s;
  s.total_patches = patch_count;
  std::vector<lod_patch> patches(patch_count);
  std::size_t written = 0U;
  require(lod.read_active_patches(revision, 0U, patches.data(), patches.size(), written) &&
          written == patch_count, "read_active_patches failed");
  for (const auto& p : patches) {
    require(!(p.visible && p.base_ring), "visible and base_ring must be mutually exclusive");
    const std::size_t frags = popcount_mask(p.fragment_mask);
    require(frags > 0U, "active patch had zero fragments");
    if (p.visible) {
      s.visible_fragments += frags;
      s.visible_by_level[p.level] += frags;
      if (p.level == 0U) s.visible_l0_fragments += frags;
      if (p.level >= 8U && p.level <= 18U) s.visible_l8_to_l18_fragments += frags;
    } else if (p.base_ring) {
      s.ring_by_level[p.level] += frags;
      if (p.level <= ring_level_cap) {
        s.ring_fragments += frags;
        s.ring_max_level = std::max(s.ring_max_level, p.level);
        s.ring_min_level = std::min(s.ring_min_level, p.level);
      } else {
        s.closure_ring_fragments += frags;
      }
    }
  }
  return s;
}

struct converge_stats {
  lod_progress last;
  bool converged = false;
  std::size_t steps = 0U;
  std::size_t max_ring_detail_request_level = 0U;
  std::size_t speculative_ring_requests = 0U;
};

converge_stats run_to_convergence(cylindrical_lod_controller& lod,
                                  float threshold,
                                  const camera_snapshot& cam,
                                  const lod_update_budget& budget,
                                  std::size_t max_steps = 4000U) {
  converge_stats stats;
  for (std::size_t step = 0U; step < max_steps; ++step) {
    stats.steps = step + 1U;
    stats.last = lod.advance(threshold, cam, budget);
    require(stats.last.valid, "advance returned invalid progress");
    if (!stats.last.snapshot_ready) continue;
    require(lod.begin_record_requests(stats.last.snapshot_revision), "begin_record_requests failed");
    std::array<lod_record_request, 64U> reqs;
    std::vector<lod_record_request> collected;
    lod_record_batch batch;
    do {
      batch = lod.read_record_requests(stats.last.snapshot_revision, reqs.data(), reqs.size(), 256U);
      require(batch.valid && batch.consistent, "read_record_requests inconsistent");
      for (std::size_t i = 0U; i < batch.written; ++i) {
        const auto& r = reqs[i];
        if (r.speculative && (!r.patch.visible || r.patch.base_ring)) {
          ++stats.speculative_ring_requests;
        }
        if (r.kind == lod_record_kind::detail && r.patch.base_ring && !r.patch.visible) {
          stats.max_ring_detail_request_level =
              std::max(stats.max_ring_detail_request_level, r.patch.level);
        }
        collected.push_back(r);
      }
    } while (!batch.finished);
    for (const auto& r : collected) {
      const lod_detail_key key{r.patch.level, r.patch.id};
      require(lod.set_record_state(r.kind, key, lod_record_state::ready),
              "set_record_state failed");
    }
    if (batch.converged && !stats.last.budget_exhausted && stats.last.change_count == 0U) {
      // One extra confirm step with zero mutations proves stability.
      const auto confirm = lod.advance(threshold, cam, budget);
      if (confirm.valid && confirm.snapshot_ready && !confirm.budget_exhausted && confirm.change_count == 0U) {
        stats.last = confirm;
        stats.converged = true;
        break;
      }
    }
  }
  return stats;
}

void test_instant_tilt_horizon_continuity() {
  const double range = 7400.0;
  const float threshold = 0.002F;
  const camera_snapshot nadir = make_taian_camera(range, 0.0);
  const camera_snapshot tilted = make_taian_camera(range, 78.0);

  cylindrical_lod_controller lod;
  lod.configure(6378000.0, 64U, 24U, 8192U);

  lod_update_budget budget;
  budget.maximum_change_count = 64U;
  budget.maximum_priority_update_count = 4096U;
  budget.maximum_request_frontier_count = 64U;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.base_ring_radius_metres = std::min(600000.0, std::max(40000.0, 25.0 * range));
  budget.base_ring_threshold = std::max(threshold * 12.0F, 0.015F);
  budget.max_horizon_fragments = 150U;
  budget.horizon_max_level = 18U;

  const auto nadir_stats = run_to_convergence(lod, threshold, nadir, budget);
  require(nadir_stats.converged, "nadir with HorizonBaseRing did not converge");
  const cut_summary nadir_cut = summarize_cut(lod, nadir_stats.last.snapshot_revision, nadir_stats.last.patch_count);
  std::cout << "nadir_ring_fragments=" << nadir_cut.ring_fragments
            << " ring_levels=[" << nadir_cut.ring_min_level << "," << nadir_cut.ring_max_level << "]"
            << " visible_fragments=" << nadir_cut.visible_fragments << std::endl;
  for (std::size_t l = 0U; l <= 24U; ++l) {
    if (nadir_cut.visible_by_level[l] || nadir_cut.ring_by_level[l]) {
      std::cout << "  L" << l << ": vis=" << nadir_cut.visible_by_level[l]
                << " ring=" << nadir_cut.ring_by_level[l] << std::endl;
    }
  }
  require(nadir_cut.ring_fragments > 0U, "expected off-frustum HorizonBaseRing fragments at nadir");
  require(nadir_cut.ring_fragments <= 150U, "HorizonBaseRing exceeded 150 fragment cap at nadir");
  require(nadir_cut.ring_max_level <= 18U, "HorizonBaseRing exceeded horizon_max_level 18");
  require(nadir_cut.closure_ring_fragments > 0U,
          "expected L19-L24 off-frustum CBDAM closure leaves to keep base_ring=true (no frustum-edge moat)");

  // Frame #0 after instantaneous 0 -> 78 deg tilt: ZERO topology splits allowed!
  lod_update_budget frame0_budget = budget;
  frame0_budget.maximum_change_count = 0U;
  frame0_budget.maximum_priority_update_count = 4096U;
  lod_progress frame0;
  for (int i = 0; i < 8; ++i) {
    frame0 = lod.advance(threshold, tilted, frame0_budget);
    require(frame0.valid && frame0.change_count == 0U, "frame0 performed unexpected topology changes");
    if (frame0.snapshot_ready) break;
  }
  require(frame0.snapshot_ready, "frame0 priority scan did not complete");
  const cut_summary frame0_cut = summarize_cut(lod, frame0.snapshot_revision, frame0.patch_count);
  const double l0_pct = frame0_cut.visible_fragments
      ? (100.0 * static_cast<double>(frame0_cut.visible_l0_fragments) /
         static_cast<double>(frame0_cut.visible_fragments))
      : 100.0;
  std::cout << "frame0_tilt78_visible=" << frame0_cut.visible_fragments
            << " l0=" << frame0_cut.visible_l0_fragments
            << " (" << l0_pct << "%)"
            << " l8_to_l18=" << frame0_cut.visible_l8_to_l18_fragments
            << " ring=" << frame0_cut.ring_fragments << "\n";
  require(frame0_cut.visible_fragments > 0U, "frame0 after tilt had zero visible fragments");
  require(l0_pct <= 5.0, "frame0 after 0->78 tilt exceeded 5% L0 terrain");
  require(frame0_cut.visible_l8_to_l18_fragments > 0U,
          "frame0 after 0->78 tilt did not expose pre-refined L8-L18 horizon geometry");
}

void test_fragment_caps_profiles() {
  const double range = 7400.0;
  const float threshold = 0.002F;
  const camera_snapshot nadir = make_taian_camera(range, 0.0);

  // Test fresh start at Mini cap (48), Mobile cap (72), Desktop cap (150),
  // and dynamic shrink Desktop (150) -> Mobile (72) -> Mini (48).
  for (std::size_t cap : {std::size_t(48U), std::size_t(72U), std::size_t(150U)}) {
    cylindrical_lod_controller lod;
    lod.configure(6378000.0, 64U, 24U, 8192U);
    lod_update_budget budget;
    budget.maximum_change_count = 64U;
    budget.maximum_priority_update_count = 4096U;
    budget.maximum_request_frontier_count = 64U;
    budget.maximum_elapsed_milliseconds = 0.0;
    budget.base_ring_radius_metres = 185000.0;
    budget.base_ring_threshold = 0.015F; // Tight threshold to force cap enforcement
    budget.max_horizon_fragments = cap;
    budget.horizon_max_level = 18U;
    const auto stats = run_to_convergence(lod, threshold, nadir, budget);
    require(stats.converged, "profile cap test did not converge");
    const cut_summary cut = summarize_cut(lod, stats.last.snapshot_revision, stats.last.patch_count);
    std::cout << "cap=" << cap << " ring_fragments=" << cut.ring_fragments
              << " steps=" << stats.steps << "\n";
    require(cut.ring_fragments > 0U && cut.ring_fragments <= cap,
            "HorizonBaseRing exceeded configured max_horizon_fragments cap");
  }

  // Include odd limits. A leaf containing both fragments cannot be split
  // when only one slot remains.
  cylindrical_lod_controller lod;
  lod.configure(6378000.0, 64U, 24U, 8192U);
  lod_update_budget budget;
  budget.maximum_change_count = 64U;
  budget.maximum_priority_update_count = 4096U;
  budget.maximum_request_frontier_count = 64U;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.base_ring_radius_metres = 185000.0;
  budget.base_ring_threshold = 0.015F;
  budget.horizon_max_level = 18U;
  for (std::size_t cap : {std::size_t(150U), std::size_t(73U), std::size_t(72U), std::size_t(49U), std::size_t(48U)}) {
    budget.max_horizon_fragments = cap;
    const auto stats = run_to_convergence(lod, threshold, nadir, budget);
    require(stats.converged, "dynamic cap shrink did not converge");
    const cut_summary cut = summarize_cut(lod, stats.last.snapshot_revision, stats.last.patch_count);
    require(cut.ring_fragments <= cap, "dynamic cap shrink left excess ring fragments");
  }
}

void test_zero_404_data_cap_and_no_speculative_ring() {
  const double range = 20000.0;
  const float threshold = 0.005F;
  const camera_snapshot nadir = make_taian_camera(range, 0.0);

  cylindrical_lod_controller lod;
  lod.configure(6378000.0, 64U, 24U, 8192U);
  lod.set_data_level_count(13U); // effective_maximum_data_level = 12

  lod_update_budget budget;
  budget.maximum_change_count = 64U;
  budget.maximum_priority_update_count = 4096U;
  budget.maximum_request_frontier_count = 64U;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.maximum_data_level = 12U;
  budget.terminal_curvature_only = true;
  budget.allow_speculative_requests = true;
  budget.base_ring_radius_metres = 500000.0;
  budget.base_ring_threshold = 0.015F;
  budget.max_horizon_fragments = 150U;
  budget.horizon_max_level = 18U;

  const auto stats = run_to_convergence(lod, threshold, nadir, budget);
  require(stats.converged, "data-capped HorizonBaseRing did not converge");
  const cut_summary cut = summarize_cut(lod, stats.last.snapshot_revision, stats.last.patch_count, 12U);
  std::cout << "data_cap_12 ring_fragments=" << cut.ring_fragments
            << " ring_max_level=" << cut.ring_max_level
            << " max_ring_req_level=" << stats.max_ring_detail_request_level
            << " spec_ring_reqs=" << stats.speculative_ring_requests << std::endl;
  require(cut.ring_fragments > 0U && cut.ring_fragments <= 150U, "invalid ring count in data-cap test");
  require(cut.ring_max_level <= 12U, "base_ring refined beyond effective_maximum_data_level");
  require(stats.max_ring_detail_request_level < 12U,
          "base_ring emitted detail request at/above effective_maximum_data_level");
  require(stats.speculative_ring_requests == 0U,
          "emitted speculative request on off-frustum/base_ring node");
}

void test_ring_cap_convergence_no_waiting_stall() {
  // Regression for Beijing 14 km nadir stall (#123): when horizon_ring_fragments
  // hits max_horizon_fragments (e.g. 149/150) and 1-fragment base_ring leaves
  // have missing-side parents whose split exceeds the cap, read_record_requests
  // must converge cleanly (converged == true while budget_exhausted == false).
  const double pi = std::acos(-1.0);
  globe_camera cam(6378000.0F, 1280, 757, static_cast<float>(pi / 6.0));
  require(cam.is_valid() && cam.set_target_degrees(116.5623, 40.7486),
          "beijing camera invalid");
  cam.set_distance(14000.0);
  cam.set_tilt_radians(0.0);
  const camera_snapshot snapshot = cam.snapshot();
  const float threshold = 0.0012956924F;

  for (bool term_curv : {true, false}) {
    for (int width : {1280, 880}) {
      const int height = width == 880 ? 517 : 757;
      globe_camera cam2(6378000.0F, width, height, static_cast<float>(pi / 6.0));
      require(cam2.is_valid() && cam2.set_target_degrees(116.5623, 40.7486),
              "beijing camera invalid");
      cam2.set_distance(14000.0);
      cam2.set_tilt_radians(0.0);
      const camera_snapshot snap2 = cam2.snapshot();
      for (std::size_t cap : {std::size_t(150U), std::size_t(73U), std::size_t(72U), std::size_t(49U), std::size_t(48U)}) {
        if (width == 880 && cap != 150U) continue;
        cylindrical_lod_controller lod;
        lod.configure(6378000.0, 64U, 30U, 8192U);

        lod_update_budget budget;
        budget.maximum_change_count = 32U;
        budget.maximum_priority_update_count = 2048U;
        budget.maximum_request_frontier_count = 64U;
        budget.maximum_elapsed_milliseconds = 0.0;
        budget.imagery_anchor_span = 0.001;
        budget.maximum_imagery_anchor_depth = 16U;
        budget.terminal_curvature_only = term_curv;
        budget.base_ring_radius_metres = std::min(600000.0, std::max(40000.0, 25.0 * 14000.0));
        budget.base_ring_threshold = std::max(threshold * 12.0F, 0.015F);
        budget.max_horizon_fragments = cap;
        budget.horizon_max_level = 18U;

        const auto stats = run_to_convergence(lod, threshold, snap2, budget, 400U);
        require(stats.converged,
                "Beijing 14km HorizonBaseRing stalled or oscillated");
        const cut_summary cut = summarize_cut(lod, stats.last.snapshot_revision, stats.last.patch_count);
        std::cout << "beijing_14km " << width << "x" << height << " tc=" << term_curv
                  << " cap=" << cap << " ring_fragments=" << cut.ring_fragments
                  << " visible=" << cut.visible_fragments << " steps=" << stats.steps << std::endl;
        require(cut.ring_fragments > 0U && cut.ring_fragments <= cap,
                "Beijing 14km HorizonBaseRing exceeded cap");
      }
    }
  }
  (void)snapshot;
}

void test_ring_boundary_exchange_converges() {
  // On this oblique view a parent at the ring boundary has only two
  // charged children. Restoring both parent fragments frees no capacity.
  const double pi = std::acos(-1.0);
  globe_camera cam(6378000.0F, 1920, 937, static_cast<float>(pi / 6.0));
  require(cam.set_target_degrees(117.0876, 36.2159), "ring boundary camera invalid");
  cam.set_distance(16500.0);
  cam.set_tilt_radians(-pi / 4.0);
  cylindrical_lod_controller lod;
  lod.configure(6378000.0, 64U, 40U, 8192U);
  lod.set_data_level_count(31U);
  const double threshold = 2.0 * std::tan(pi / 12.0) / 937.0 * 1.25;
  lod_update_budget budget;
  budget.maximum_change_count = 32U;
  budget.maximum_priority_update_count = 256U;
  budget.maximum_request_frontier_count = 32U;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.imagery_anchor_span = threshold * 256.0;
  budget.maximum_imagery_anchor_depth = 15U;
  budget.terminal_curvature_only = true;
  budget.base_ring_radius_metres = 25.0 * 16500.0;
  budget.base_ring_threshold = 0.015F;
  budget.max_horizon_fragments = 150U;
  budget.horizon_max_level = 18U;
  const auto stats = run_to_convergence(lod, static_cast<float>(threshold), cam.snapshot(), budget, 320U);
  require(stats.converged, "ring boundary kept alternating between split and merge");
  const auto cut = summarize_cut(lod, stats.last.snapshot_revision, stats.last.patch_count);
  require(cut.ring_fragments > 0U && cut.ring_fragments <= budget.max_horizon_fragments,
          "ring boundary exchange violated fragment budget");
}

void test_oblique_131km_tilt45_convergence() {
  // Regression for interaction-coherent-worker (#127/#128): 131.3 km nadir ->
  // zoom-in -> zoom-out -> oblique tilt=45 deg must never stall in waiting or
  // oscillate on L19+ closure parents.
  const double pi = std::acos(-1.0);
  const double lon = 117.0 + 4.0 / 60.0 + 8.9 / 3600.0;
  const double lat = 36.0 + 13.0 / 60.0 + 21.2 / 3600.0;
  const double range = 131368.6;
  const float threshold = static_cast<float>(2.0 * std::tan(pi / 12.0) / 980.0 * 1.5);
  const auto make_cam = [&](double r, double tilt_deg) {
    globe_camera cam(6378000.0F, 1700, 980, static_cast<float>(pi / 6.0));
    require(cam.is_valid() && cam.set_target_degrees(lon, lat), "oblique camera invalid");
    cam.set_distance(r);
    cam.set_tilt_radians(-tilt_deg * pi / 180.0);
    return cam.snapshot();
  };

  cylindrical_lod_controller lod;
  lod.configure(6378000.0, 64U, 30U, 8192U);

  lod_update_budget budget;
  budget.maximum_change_count = 8U;
  budget.maximum_priority_update_count = 256U;
  budget.maximum_request_frontier_count = 32U;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.imagery_anchor_span = 2.0 * std::tan(pi / 12.0) / 980.0 * 1.25 * 256.0;
  budget.maximum_imagery_anchor_depth = 15U;
  budget.terminal_curvature_only = true;
  budget.base_ring_radius_metres = 600000.0;
  budget.base_ring_threshold = std::max(threshold * 12.0F, 0.015F);
  budget.max_horizon_fragments = 150U;
  budget.horizon_max_level = 18U;

  const auto s0 = run_to_convergence(lod, threshold, make_cam(range, 0.0), budget, 600U);
  require(s0.converged, "131km nadir did not converge");
  const auto s1 = run_to_convergence(lod, threshold, make_cam(range * 0.6, 0.0), budget, 600U);
  require(s1.converged, "131km zoom-in did not converge");
  const auto s2 = run_to_convergence(lod, threshold, make_cam(range, 0.0), budget, 600U);
  require(s2.converged, "131km zoom-out did not converge");
  const auto s3 = run_to_convergence(lod, threshold, make_cam(range, 45.0), budget, 600U);
  require(s3.converged, "131km oblique tilt=45 stalled or oscillated");
  const cut_summary cut = summarize_cut(lod, s3.last.snapshot_revision, s3.last.patch_count);
  std::cout << "oblique_131km_tilt45 visible=" << cut.visible_fragments
            << " ring=" << cut.ring_fragments
            << " closure_ring=" << cut.closure_ring_fragments
            << " steps=" << s3.steps << std::endl;
  require(cut.visible_fragments > 0U && cut.ring_fragments <= 150U,
          "131km oblique tilt=45 ring count out of bounds");
}

void test_visible_strictly_prioritized_over_base_ring() {
  // Cold startup at Taian 7.4 km: while in-frustum visible terrain still has
  // unmet demand, read_record_requests must NEVER emit off-frustum base_ring
  // frontier requests ahead of visible foreground.
  const double range = 7400.0;
  const float threshold = 0.002F;
  const camera_snapshot nadir = make_taian_camera(range, 0.0);

  cylindrical_lod_controller lod;
  lod.configure(6378000.0, 64U, 24U, 8192U);
  for (const auto& root : terra::core::cylindrical_roots()) {
    require(lod.set_record_state(lod_record_kind::root, {0U, root.id()}, lod_record_state::ready),
            "root ready failed");
  }

  lod_update_budget budget;
  budget.maximum_change_count = 8U;
  budget.maximum_priority_update_count = 4096U;
  budget.maximum_request_frontier_count = 32U;
  budget.maximum_elapsed_milliseconds = 0.0;
  budget.base_ring_radius_metres = 185000.0;
  budget.base_ring_threshold = std::max(threshold * 12.0F, 0.015F);
  budget.max_horizon_fragments = 150U;
  budget.horizon_max_level = 18U;

  const auto p = lod.advance(threshold, nadir, budget);
  require(p.valid && p.snapshot_ready, "initial cold advance failed");
  require(lod.begin_record_requests(p.snapshot_revision), "begin_record_requests failed");
  std::array<lod_record_request, 64U> reqs;
  std::size_t visible_frontier_reqs = 0U;
  std::size_t ring_frontier_reqs = 0U;
  lod_record_batch batch;
  do {
    batch = lod.read_record_requests(p.snapshot_revision, reqs.data(), reqs.size(), 256U);
    require(batch.valid && batch.consistent, "cold read_record_requests failed");
    for (std::size_t i = 0U; i < batch.written; ++i) {
      const auto& r = reqs[i];
      if (r.kind != lod_record_kind::detail || r.patch.priority <= 0.0F) continue;
      if (r.patch.visible) ++visible_frontier_reqs;
      else if (r.patch.base_ring) ++ring_frontier_reqs;
    }
  } while (!batch.finished);
  std::cout << "cold_priority visible_reqs=" << visible_frontier_reqs
            << " ring_reqs=" << ring_frontier_reqs << std::endl;
  require(visible_frontier_reqs > 0U && ring_frontier_reqs == 0U,
          "off-frustum base_ring requests competed with unmet visible demand on cold startup");
}

}  // namespace

int main() {
  test_instant_tilt_horizon_continuity();
  test_fragment_caps_profiles();
  test_zero_404_data_cap_and_no_speculative_ring();
  test_ring_cap_convergence_no_waiting_stall();
  test_ring_boundary_exchange_converges();
  test_oblique_131km_tilt45_convergence();
  test_visible_strictly_prioritized_over_base_ring();
  std::cout << "HorizonBaseRing native C++ tests passed\n";
  return 0;
}
