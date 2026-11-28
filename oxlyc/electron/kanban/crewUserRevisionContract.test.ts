import { describe, expect, it } from "vitest";

import { validateCrewFinalTask } from "./crewContracts";
import { sha256Text } from "./promptExport";
import { videoTemplatePrompt } from './videoPromptTemplateFixtures';

const sourceResult = JSON.stringify({
  schema: "final-prompt/v1",
  script_title: "测试片",
  first_actor: "甲",
  prompt: "旧版中文提示词",
});
const brief = {
  schema: "crew-brief/v3",
  brief_id: "t_root",
  brief_hash: "brief-v1:t_root",
  task_kind: "asset_design",
  format_mode: "asset_spec",
  total_duration: "",
  required_departments: ["production-designer"],
  performance_blocks: [],
  coverage_plan: [],
  director_shot_plan: [],
  cut_plan: [],
};

function revisionGraph(hash = sha256Text(sourceResult)) {
  const request = {
    schema: "crew-user-rework-request/v1",
    origin_role: "production-designer",
    origin_work_completed: true,
    redispatch_origin_role: "forbidden",
    request_id: "request-1",
    message_id: "assistant-1",
    user_request: "把衣服改成红色",
    department_proposal: "衣服调整为暗红色，其余不变。",
  };
  return {
    finalTaskId: "t_revision",
    tasks: [
      {
        id: "t_root",
        title: "导演根任务",
        body: "stage: root_orchestration",
        assignee: "film-director",
        status: "done",
        result: JSON.stringify(brief),
      },
      {
        id: "t_source",
        title: "旧最终结果",
        body: "stage: final_synthesis",
        assignee: "film-director",
        status: "done",
        result: sourceResult,
        session_id: "oxlyc:role:project-1:film-director:creation:active",
        metadata: { root_task_id: "t_root", brief_id: "t_root", brief_hash: "brief-v1:t_root" },
      },
      {
        id: "t_revision",
        title: "导演局部合成",
        body: [
          `crew-user-rework/v1 project_id=project-1 source_task_id=t_source source_result_hash=${hash}`,
          "stage: final_synthesis",
          "revision_mode: user_department_handoff",
          `revision_request_json: ${JSON.stringify(request)}`,
        ].join("\n"),
        assignee: "film-director",
        created_by: "oxlyc-user-revision-coordinator",
        status: "done",
        result: JSON.stringify({
          schema: "final-prompt/v1",
          script_title: "测试片",
          first_actor: "甲",
          prompt: "新版中文提示词，衣服调整为暗红色。",
        }),
        parents: ["t_source"],
        runs: [{
          profile: "film-director",
          status: "done",
          outcome: "completed",
          metadata: {
            worker_session_id: "worker-1",
            revision_schema: "crew-user-rework/v1",
            source_final_task_id: "t_source",
            source_result_hash: hash,
            origin_role: "production-designer",
            language: "zh-CN",
          },
        }],
      },
    ],
  };
}

describe("crew-user-rework/v1", () => {
  it("accepts one completed department handoff followed by one director synthesis", () => {
    expect(validateCrewFinalTask(revisionGraph())).toMatchObject({ ok: true, issues: [] });
  });

  it("rejects a changed source result hash", () => {
    const result = validateCrewFinalTask(revisionGraph("wrong-hash"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.issues.map((issue) => issue.code)).toContain("revision_source_hash");
  });

  it("inherits the video brief across consecutive department revisions", () => {
    const prompt = videoTemplatePrompt([8]).replaceAll('雨夜街道', '测试场景').replaceAll('林夏', '甲').replace(/^- @甲：.*\n/mu, '')
      .replace('持续的雨声与远处车轮声。', '持续的雨声。甲说：“测试台词”。');
    const videoResult = JSON.stringify({
      schema: "final-video-prompts/v3",
      script_title: "测试片",
      first_actor: "甲",
      shots: [{ shot_id: "CUT-01", duration_seconds: 8, audible_speaker: "甲" }],
      variants: {        "8s": [{ unit_id: "8s-001", shot_ids: ["CUT-01"], duration_seconds: 8, audible_speaker: "甲", prompt }],
      },
    });
    const videoBrief = {
      schema: "crew-brief/v3",
      brief_id: "t_root_video",
      brief_hash: "brief-v1:t_root_video",
      task_kind: "video_prompt",
      format_mode: "single_continuous_take",
      total_duration: 8,
      performance_required: true,
      required_departments: ["cinematographer", "gaffer", "production-designer"],
      acting_direction: {
        schema: "acting-direction-handoff/v2",
        status: "complete",
        not_applicable_reason: "",
        characters: [{
          name: "甲",
          master_profile: "甲长期以克制和沉默保护自己，习惯先观察出口再作决定；说话低沉缓慢，压力升高时会收紧下颌并缩短呼吸，走路略微前倾，表面冷静的面具会在被追问去留时裂开，而真正能让他放松的是对方不带逼迫的等待。",
          scene_objective: "让对方相信自己会留下，同时不暴露内心的迟疑。",
          obstacle_stakes: "一旦被看穿，他将失去谈判主动权和最后的退路。",
          strategy_and_visible_beats: ["先稳住呼吸看向门口，装作仍握有离开的选择", "策略失效后把视线压向桌面，避免与对方对视"],
          subtext: "嘴上承诺留下，身体仍在为离开作准备。",
          body_breath_business: "肩背保持不动，呼吸先短后慢，右手指腹轻压桌沿。",
          eye_life_listening: "听到对方追问时先看门，再把目光落回桌面。",
          voice_identity: "固定为低沉、克制、句尾略收紧的城市口音。",
          spatial_relationship: "站在桌边但身体重心仍偏向门口。",
          state_inertia: "上一拍的戒备延续到开口后，不因一句台词立刻放松。",
        }],
        ensemble_reaction_chain: [],
        timing_constraints: ["0—8秒内完成看门、承诺、回看桌面的变化"],
        performance_scale_score: 4,
        quality_check_passed: true,
        risks: [],
      },
      performance_blocks: [{
        block_id: "PERF-01", kind: "dialogue", start_seconds: 0, end_seconds: 8,
        participants: ["甲"], audible_speaker: "甲", text: "测试台词",
        timing_unit: "timed_source_seconds", spoken_units: 7, units_per_second: 1,
        performance_padding_seconds: 1,
      }],
      coverage_plan: [{
        coverage_id: "COV-01", start_seconds: 0, end_seconds: 8,
        visual_subjects: ["甲"], audible_speaker: "甲", must_see: [], must_hear: ["PERF-01"],
      }],
      director_shot_plan: [{
        shot_id: "SHOT-01", start_seconds: 0, end_seconds: 8, coverage_ids: ["COV-01"],
        emotional_pressure: "甲压住离开的冲动", audience_effect: "观众感到悬念",
        visible_beat_change: "视线从门移向桌面", camera_design_request: "design_movement_from_emotion",
        must_see_requirements: [{
          requirement_id: "VIS-01", time_range: "0—8秒", subject: "甲",
          dramatic_information: "甲口头承诺留下，但仍保留逃离冲动。",
          observable_evidence: "甲的视线先落向门口，再压回桌面。",
          required_readability: "eye_detail",
        }],
      }],
      lighting_beats: [{
        lighting_beat_id: "LIGHT-BEAT-01", time_range: "0—8秒",
        dramatic_event: "甲从看门转为回避对视。",
        dramatic_purpose: "让观众在不改变空间逻辑的前提下读清他的迟疑。",
      }],
      cut_plan: [{
        cut_id: "CUT-01", duration: 8, audible_speaker: "甲", director_shot_id: "SHOT-01",
        segment_index: 1, segment_count: 1,
      }],
    };
    const request = (role: string, id: string) => ({
      schema: "crew-user-rework-request/v1",
      origin_role: role,
      origin_work_completed: true,
      redispatch_origin_role: "forbidden",
      request_id: `request-${id}`,
      message_id: `assistant-${id}`,
      user_request: "修改本部门方案",
      department_proposal: "只修改本部门直接影响的内容。",
    });
    const revision = (
      id: string,
      sourceId: string,
      sourceHash: string,
      role: string,
      result: string,
    ) => ({
      id,
      title: `导演局部合成：${role}`,
      body: [
        `crew-user-rework/v1 project_id=project-1 source_task_id=${sourceId} source_result_hash=${sourceHash}`,
        "stage: final_synthesis",
        `revision_request_json: ${JSON.stringify(request(role, id))}`,
      ].join("\n"),
      assignee: "film-director",
      created_by: "oxlyc-user-revision-coordinator",
      status: "done",
      result,
      parents: [sourceId],
      runs: [{
        profile: "film-director",
        status: "done",
        outcome: "completed",
        metadata: {
          worker_session_id: `worker-${id}`,
          revision_schema: "crew-user-rework/v1",
          source_final_task_id: sourceId,
          source_result_hash: sourceHash,
          origin_role: role,
          language: "zh-CN",
        },
      }],
    });
    const base = {
      id: "t_base_video",
      title: "原始导演最终合成",
      body: `stage: final_synthesis\n${JSON.stringify({
        crew_brief: videoBrief,
        asset_reference_manifest: {
          schema: "asset-reference-manifest/v1",
          assets: [{
            asset_id: "scene-test", name: "测试场景", reference_tag: "@测试场景",
            asset_type: "scene", shot_ids: ["CUT-01"],
          }],
        },
      })}`,
      assignee: "film-director",
      status: "done",
      result: videoResult,
      session_id: "oxlyc:role:project-1:film-director:creation:active",
      metadata: { root_task_id: "t_root_video", brief_id: "t_root_video", brief_hash: "brief-v1:t_root_video" },
    };
    const photography = revision(
      "t_photography_revision",
      base.id,
      sha256Text(base.result),
      "cinematographer",
      videoResult,
    );
    const lighting = revision(
      "t_lighting_revision",
      photography.id,
      sha256Text(photography.result),
      "gaffer",
      videoResult,
    );

    expect(validateCrewFinalTask({
      finalTaskId: lighting.id,
      tasks: [{
        id: "t_root_video",
        title: "导演根任务",
        body: "stage: root_orchestration\nplan_gate: director-plan/v1",
        assignee: "film-director",
        status: "done",
        result: JSON.stringify({ schema: "director-plan/v1", brief: videoBrief }),
      }, base, photography, lighting],
    })).toMatchObject({ ok: true, issues: [] });
  });
});
