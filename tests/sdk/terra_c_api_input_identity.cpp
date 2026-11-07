#include <terra/c_api/terra.h>
#include <terra/frame/input_identity.hpp>

#include <algorithm>
#include <cstring>
#include <fstream>
#include <iostream>
#include <iterator>
#include <memory>
#include <stdexcept>
#include <vector>

namespace {
void require(bool value, const char* message) { if (!value) throw std::runtime_error(message); }
void ok(terra_status status, const char* message) { if (status != TERRA_STATUS_OK) throw std::runtime_error(
    std::string(message) + ": " + std::to_string(status)); }
std::vector<terra_request_v1> requests(terra_context* context) {
  std::size_t count=0U;
  const auto status=terra_get_requests(context,nullptr,0U,&count);
  require(status==TERRA_STATUS_BUFFER_TOO_SMALL || status==TERRA_STATUS_OK,"request sizing");
  std::vector<terra_request_v1> rows(count);
  ok(terra_get_requests(context,rows.data(),rows.size(),&count),"requests");
  return rows;
}
void run(const std::vector<std::uint8_t>& bytes) {
  std::unique_ptr<terra_context,decltype(&terra_destroy)> owner(terra_create(),terra_destroy);
  auto* context=owner.get();
  require(context,"context");
  terra_terrain_manifest_v3 manifest{};
  manifest.struct_size=sizeof(manifest); manifest.api_version=TERRA_C_API_VERSION;
  manifest.format_version=1U; manifest.patch_dimension=64U; manifest.transform=TERRA_TRANSFORM_CYLINDRICAL;
  manifest.height_scale_factor=0.001953125; manifest.radius=6378000.0;
  manifest.minimum_u=-180.0; manifest.minimum_v=-90.0; manifest.maximum_u=180.0; manifest.maximum_v=90.0;
  ok(terra_load_terrain_manifest(context,&manifest),"manifest");
  terra_viewport_v1 viewport{};
  viewport.struct_size=sizeof(viewport); viewport.width=960U; viewport.height=519U; viewport.vertical_fov_radians=0.52;
  ok(terra_set_viewport(context,&viewport),"viewport");
  terra_update_budget_v3 budget{};
  budget.struct_size=sizeof(budget); budget.api_version=TERRA_UPDATE_API_VERSION;
  budget.maximum_priority_update_count=65536U;
  terra_update_state_v3 first{}; first.struct_size=sizeof(first);
  ok(terra_advance_terrain(context,0.0025F,&budget,&first),"initial selection");
  require(first.selection_receipt.selection_call_id==1U && first.selection_receipt.controller_generation==1U &&
      first.selection_receipt.flags==(TERRA_SELECTION_INPUT_VALID|TERRA_SELECTION_CORE_VALID) &&
      first.packet_receipt.flags==0U,"initial model receipt");
  const auto needed=requests(context);
  std::size_t roots=0U;
  terra_request_v1 detail{};
  for (const auto& request:needed) {
    if (request.kind==TERRA_REQUEST_ROOT) {
      ok(terra_submit_record(context,request.kind,&request.key,bytes.data(),bytes.size()),"root arrival"); ++roots;
    } else detail=request;
  }
  require(roots==8U && detail.kind==TERRA_REQUEST_DETAIL,"root/detail fixture");
  ok(terra_set_height_work_limit(context,0U,1U),"pause height production");
  terra_update_state_v3 second{}; second.struct_size=sizeof(second);
  require(terra_advance_terrain(context,0.0025F,&budget,&second)==TERRA_STATUS_WORK_PENDING,"height continuation fixture");
  ok(terra_fail_record(context,detail.kind,&detail.key),"arrival during frozen height work");
  ok(terra_set_height_work_limit(context,32U*1024U*1024U,UINT32_MAX),"resume height production");
  ok(terra_advance_terrain(context,0.0025F,&budget,&second),"complete frozen work");
  require(second.selection_receipt.selection_call_id==2U && second.selection_receipt.roots_count==8U &&
      second.selection_receipt.unavailable_count==0U && second.selection_receipt.height_ranges_count==0U,
      "continuation receipt observed later arrival/height cache");
  terra_update_state_v3 next{}; next.struct_size=sizeof(next);
  ok(terra_advance_terrain(context,0.0025F,&budget,&next),"next input epoch");
  require(next.selection_receipt.selection_call_id==3U && next.selection_receipt.unavailable_count==1U &&
      next.selection_receipt.height_ranges_count>=8U &&
      std::memcmp(next.selection_receipt.input_digest,second.selection_receipt.input_digest,32U)!=0,
      "next selection failed to consume changed input");
  terra_mesh_plan_v2 plan{}; plan.struct_size=sizeof(plan);
  ok(terra_prepare_mesh_frame(context,0.0025F,&budget,&plan),"prepare candidate");
  const auto selected=plan.state.selection_receipt;
  require(plan.state.packet_receipt.flags&TERRA_PACKET_MEMBERSHIP_VALID,"prepared membership missing");
  require(plan.state.packet_receipt.plan_id==plan.plan_id && plan.state.packet_receipt.selection_revision==1U,
      "prepared plan receipt identity");
  ok(terra_retry_record(context,detail.kind,&detail.key),"retry after prepared selection");
  ok(terra_advance_terrain(context,0.0025F,&budget,&next),"background lookahead");
  require(next.selection_receipt.selection_call_id>selected.selection_call_id &&
      std::memcmp(next.selection_receipt.input_digest,selected.input_digest,32U)!=0,
      "lookahead did not create independently consumed input");
  std::size_t count=0U;
  require(terra_get_prepared_mesh_resources(context,plan.plan_id,nullptr,0U,&count)==TERRA_STATUS_BUFFER_TOO_SMALL,
      "prepared membership sizing");
  std::vector<terra_mesh_resource_v3> meshes(count);
  ok(terra_get_prepared_mesh_resources(context,plan.plan_id,meshes.data(),meshes.size(),&count),"prepared members");
  std::vector<terra::frame::terrain_member> terrain,coverage;
  for(const auto& resource:meshes) {
    const auto& draw=resource.draw;
    (draw.flags&TERRA_DRAW_FLAG_COVERAGE?coverage:terrain).push_back(
        {draw.key.level,{{draw.key.i,draw.key.j,draw.key.k}},draw.fragment});
  }
  const auto target=terra::frame::terrain_membership(std::move(terrain));
  const auto root_members=terra::frame::terrain_membership(std::move(coverage));
  require(target.count==plan.state.packet_receipt.terrain_count &&
      std::equal(target.digest.begin(),target.digest.end(),plan.state.packet_receipt.terrain_digest) &&
      std::equal(root_members.digest.begin(),root_members.digest.end(),plan.state.packet_receipt.coverage_digest),
      "packet digest describes target rather than actual output");
  std::uint32_t complete=0U;
  for (unsigned turn=0U;!complete && turn<32U;++turn)
    ok(terra_step_mesh_frame(context,plan.plan_id,UINT32_MAX,&complete),"materialize");
  require(complete,"materialization bound");
  const auto boundary_bytes=terra_mesh_replacement_work_bytes(context,plan.plan_id,nullptr,0U);
  require(boundary_bytes>0U,"boundary fixture quote");
  ok(terra_begin_mesh_replacement(context,plan.plan_id,nullptr,0U,boundary_bytes),"begin group proof");
  complete=0U;
  for(unsigned turn=0U;!complete && turn<10000U;++turn)
    ok(terra_step_mesh_replacement(context,plan.plan_id,512U,&complete),"group proof slice");
  require(complete,"group proof bound");
  ok(terra_end_mesh_replacement(context,plan.plan_id),"finish group proof");
  count=0U;
  require(terra_get_mesh_replacement(context,plan.plan_id,nullptr,0U,&count)==TERRA_STATUS_BUFFER_TOO_SMALL,
      "group members sizing");
  std::vector<terra_replacement_member_v1> groups(count);
  ok(terra_get_mesh_replacement(context,plan.plan_id,groups.data(),groups.size(),&count),"group members");
  require(!groups.empty(),"group proof has no selectable membership");
  const auto group=groups.front().group;
  ok(terra_select_mesh_groups(context,plan.plan_id,&group,1U,&plan),"select actual group output");
  require(plan.state.packet_receipt.selection_revision==2U &&
      std::memcmp(&plan.state.selection_receipt,&selected,sizeof(selected))==0,
      "group selection relabeled input or failed to revise packet");
  const auto packet_after_group=plan.state.packet_receipt;
  std::uint32_t invalid_group=UINT32_MAX;
  require(terra_select_mesh_groups(context,plan.plan_id,&invalid_group,1U,&plan)==TERRA_STATUS_INVALID_ARGUMENT,
      "invalid group accepted");
  require(std::memcmp(&plan.state.packet_receipt,&packet_after_group,sizeof(packet_after_group))==0,
      "failed group query changed its output receipt");
  count=0U;
  require(terra_get_prepared_mesh_resources(context,plan.plan_id,nullptr,0U,&count)==TERRA_STATUS_BUFFER_TOO_SMALL,
      "selected membership sizing");
  meshes.resize(count);
  ok(terra_get_prepared_mesh_resources(context,plan.plan_id,meshes.data(),meshes.size(),&count),"selected members");
  terrain.clear(); coverage.clear();
  for(const auto& resource:meshes) {
    const auto& draw=resource.draw;
    (draw.flags&TERRA_DRAW_FLAG_COVERAGE?coverage:terrain).push_back(
        {draw.key.level,{{draw.key.i,draw.key.j,draw.key.k}},draw.fragment});
  }
  const auto actual_target=terra::frame::terrain_membership(std::move(terrain));
  const auto actual_coverage=terra::frame::terrain_membership(std::move(coverage));
  require(actual_target.count==plan.state.packet_receipt.terrain_count &&
      std::equal(actual_target.digest.begin(),actual_target.digest.end(),plan.state.packet_receipt.terrain_digest) &&
      std::equal(actual_coverage.digest.begin(),actual_coverage.digest.end(),plan.state.packet_receipt.coverage_digest),
      "reselected receipt describes the original target");
  require(bool(plan.state.packet_receipt.flags&TERRA_PACKET_MIXED)==bool(plan.state.pending_mesh_group_count),
      "mixed packet diagnostic disagrees with group ownership");
  complete=0U;
  for(unsigned turn=0U;!complete && turn<32U;++turn)
    ok(terra_step_mesh_frame(context,plan.plan_id,UINT32_MAX,&complete),"materialize selected group");
  require(complete,"selected group production bound");
  ok(terra_commit_mesh_frame(context,plan.plan_id),"commit");
  terra_update_state_v3 accepted{}; accepted.struct_size=sizeof(accepted);
  ok(terra_get_update_state(context,&accepted),"accepted receipt");
  require(std::memcmp(&accepted.selection_receipt,&selected,sizeof(selected))==0 &&
      std::memcmp(&accepted.packet_receipt,&plan.state.packet_receipt,sizeof(accepted.packet_receipt))==0,
      "commit relabeled an old candidate with newer input");
  require(terra_commit_mesh_frame(context,plan.plan_id)==TERRA_STATUS_INVALID_STATE,"stale plan acceptance");
  require(terra_select_mesh_groups(context,plan.plan_id,&group,1U,&plan)==TERRA_STATUS_INVALID_STATE,
      "stale group selection accepted");
  ok(terra_load_terrain_manifest(context,&manifest),"reload");
  ok(terra_set_viewport(context,&viewport),"reload viewport");
  require(terra_get_prepared_mesh_resources(context,plan.plan_id,nullptr,0U,&count)==TERRA_STATUS_INVALID_STATE,
      "old source plan survived reload");
  ok(terra_advance_terrain(context,0.0025F,&budget,&next),"new controller selection");
  require(next.selection_receipt.controller_generation==2U &&
      next.selection_receipt.selection_call_id>selected.selection_call_id,"reset reused input owner identity");
}
}  // namespace
int main(int argc,char** argv) {
  try {
    require(argc==2,"root record fixture required");
    std::ifstream input(argv[1],std::ios::binary);
    const std::vector<std::uint8_t> bytes((std::istreambuf_iterator<char>(input)),std::istreambuf_iterator<char>());
    require(!bytes.empty(),"root record unavailable");
    run(bytes); std::cout<<"C API input identity contracts passed\n"; return 0;
  } catch(const std::exception& error) {std::cerr<<error.what()<<'\n';return 1;}
}
