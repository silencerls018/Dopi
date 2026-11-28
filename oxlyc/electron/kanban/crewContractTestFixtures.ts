import { sourceText } from '../i18n/uiText'
import { videoTemplatePrompt } from './videoPromptTemplateFixtures';
import type { CrewBriefContract, CrewDepartment, CrewKanbanTaskRow, CrewKanbanTaskLink } from "./crewContracts";

export const schemas: Record<CrewDepartment, string> = {
  cinematographer: "cinematography-handoff/v2",
  gaffer: "lighting-handoff/v2",
  "production-designer": "production-design-handoff/v2",
};

export function productionCanvas(taskId: string, brief: CrewBriefContract): string {
  return JSON.stringify({
    schema: "production-design-canvas/v1",
    status: "complete",
    task_id: taskId,
    brief_id: brief.brief_id,
    project_id: "project-test",
    asset_groups: [{
      name: "场景｜雨夜月台",
      groupKey: `${brief.brief_id}:1-1:scene:雨夜月台`,
      assetType: "scene",
      parentGroup: { key: `${brief.brief_id}:1-1`, name: "场 1-1｜雨夜月台" },
      nodes: [{ assetId: `${brief.brief_id}:1-1:scene:雨夜月台:场景图`, referenceTag: "@雨夜月台场景", title: sourceText('rainyNightPlatformScene'), prompt: "雨夜月台完整场景图。" }],
    }],
  });
}

export const validVideoPrompt = videoTemplatePrompt([4, 6])
  .replaceAll('雨夜街道', '雨夜月台场景')
  .replace(/^- @林夏：.*\n/mu, '');

export function videoBrief(): CrewBriefContract {
  return {
    schema: "crew-brief/v3",
    brief_id: "t_root",
    brief_hash: "brief-v1:t_root",
    task_kind: "video_prompt",
    format_mode: "single_continuous_take",
    total_duration: 10,
    performance_required: false,
    required_departments: ["cinematographer", "gaffer", "production-designer"],
    performance_blocks: [],
    coverage_plan: [{
      coverage_id: "COV_1", start_seconds: 0, end_seconds: 10,
      visual_subjects: ["林夏"], audible_speaker: "", must_see: [], must_hear: [],
    }],
    director_shot_plan: [{
      shot_id: "SHOT_1", start_seconds: 0, end_seconds: 10, coverage_ids: ["COV_1"],
      emotional_pressure: "林夏压住离开的冲动，手指握紧车票",
      audience_effect: "让观众感到决定尚未说出口的悬念",
      visible_beat_change: "她从看向轨道改为看向月台钟",
      camera_design_request: "design_movement_from_emotion",
      must_see_requirements: [{
        requirement_id: "VIS-01", time_range: "0–4s", subject: "林夏",
        dramatic_information: "林夏仍在犹豫是否离开。",
        observable_evidence: "她先看轨道，再把目光转向月台钟。",
        required_readability: "eye_detail",
      }],
    }],
    lighting_beats: [{
      lighting_beat_id: "LIGHT-BEAT-01", time_range: "4–6s",
      dramatic_event: "林夏决定是否离开", dramatic_purpose: "判断有动机光变或稳定光线哪种更能保护戏眼",
    }],
    cut_plan: [
      { cut_id: "CUT_1", duration: 4, audible_speaker: "", director_shot_id: "SHOT_1", segment_index: 1, segment_count: 2 },
      { cut_id: "CUT_2", duration: 6, audible_speaker: "", director_shot_id: "SHOT_1", segment_index: 2, segment_count: 2 },
    ],
  };
}

export function staticBrief(
  taskKind: "image_generation" | "image_edit" | "asset_design",
  requiredDepartments: CrewDepartment[],
): CrewBriefContract {
  return {
    schema: "crew-brief/v3",
    brief_id: "t_root",
    brief_hash: "brief-v1:t_root",
    task_kind: taskKind,
    format_mode: taskKind === "asset_design" ? "asset_spec" : "still_image",
    total_duration: "",
    performance_required: false,
    required_departments: requiredDepartments,
    performance_blocks: [],
    coverage_plan: [],
    director_shot_plan: [],
    lighting_beats: [],
    cut_plan: [],
  };
}

export function handoff(
  role: CrewDepartment,
  taskId: string,
  brief: CrewBriefContract,
  overrides: Record<string, unknown> = {},
): string {
  const video = brief.task_kind === "video_prompt";
  const professional =
    role === "cinematographer"
      ? {
          shot_intent: video ? "以缓慢推进建立人物与码头空间关系" : "",
          optics: {
            diagonal_fov: "46°",
            camera_distance: "4米",
            visible_outcome: "中景空间压缩",
            anti_drift: "保持人物比例",
          },
          camera: { position: "轨道起点", height_angle_side: "胸高平视左侧", framing: "中景", movement: "缓慢推进" },
          focus_depth: video ? "焦点保持人物眼睛，背景逐渐清晰" : "",
          still_composition: {
            viewpoint: "胸高平视",
            perspective: "轻度压缩",
            subject_placement: "右侧三分线",
            focus: "人物眼睛",
          },
        }
      : role === "gaffer"
        ? {
            motivation: video ? "月台顶灯与远处冷月" : "",
            key_direction: video ? "画面左后方" : "",
            quality_contrast: video ? "柔冷主光、低对比补光" : "",
            exposure: video ? "保住面部与湿地高光" : "",
            color_temperature: video ? "冷青环境配微暖实景灯" : "",
            practicals_and_shadows: [],
            material_response: [],
            dramatic_change_assessments: video ? [{
              lighting_beat_id: "LIGHT-BEAT-01",
              time_range: "4–6s",
              recommendation: "change",
              reason: sourceText('useAMotivatedLightingChangeToEmphasizeThe'),
              motivated_source: "列车经过造成月台实景灯短暂扫动",
              visible_change: "面部侧光短暂抬升后回落",
              continuity_locks: ["主光方向不反转"],
            }] : [],
            still_lighting: {
              source: "冷青月台灯",
              direction: "左后方",
              exposure_priority: "面部",
              shadow_design: "柔和长影",
            },
            camera_interface_constraints: [],
          }
        : {
            location_map: video ? "月台、轨道、雨棚按前中后景排列" : "",
            landmarks_and_set: video ? ["月台钟"] : [],
            props_and_state: [],
            materials_palette: ["湿润石板"],
            costume_appearance: [],
            asset_model_route: [{ asset: "主资产", model: "LIRA", mode: "生成", reason: sourceText('stableIdentity'), ui_settings: {} }],
            asset_prompt_components: ["湿润石板与冷青月台"],
            asset_groups: [{
              name: "场景｜雨夜月台",
              groupKey: `${brief.brief_id}:1-1:scene:雨夜月台`,
              assetType: "scene",
              parentGroup: { key: `${brief.brief_id}:1-1`, name: "场 1-1｜雨夜月台" },
              nodes: [{ assetId: `${taskId}:1-1:scene:雨夜月台:场景图`, referenceTag: "@雨夜月台场景", title: sourceText('rainyNightPlatformScene'), prompt: "雨夜月台完整场景图，湿润石板与冷青月台，空场，16:9" }],
            }],
            surgical_edit: { change: [], preserve_exactly: [] },
            camera_interface_constraints: [],
            lighting_interface_constraints: [],
          };
  return JSON.stringify({
    schema: schemas[role],
    root_task_id: brief.brief_id,
    task_id: taskId,
    brief_id: brief.brief_id,
    brief_hash: brief.brief_hash,
    task_kind: brief.task_kind,
    role,
    status: "complete",
    not_applicable_reason: "",
    format_mode: brief.format_mode,
    total_duration: brief.total_duration,
    ...professional,
    cuts: brief.cut_plan.map((cut, index) => ({
      ...cut,
      ...(role === "cinematographer"
        ? {
            camera: { position: "轨道起点", framing: "中景", movement: "缓慢推进" },
            first_frame_subjects: ["林夏"],
            focus_depth: "焦点保持眼睛",
            emotion_source_shot_id: cut.director_shot_id,
            movement_rationale: "缓慢推进把人物压住的急切逐步传给观众，并在目光变化处保持克制",
            visibility_coverage: index === 0 ? [{
              requirement_id: "VIS-01",
              coverage_status: "covered",
              time_range: "0–4s",
              view_angle_and_subject_orientation: "胸高平视，人物躯干朝向轨道，眼睛转向月台钟。",
              framing_and_scale: "46°对角视场的中景推进至中近景，眼部变化达到可读尺度。",
              occlusion: "人物眼部无遮挡，月台钟保留在视线方向上。",
              focus_and_depth: "焦点锁定人物眼睛，月台钟保持可辨的环境层次。",
              coverage_method: "在CUT_1内持续覆盖目光从轨道转向月台钟的完整变化。",
            }] : [],
          }
        : role === "gaffer"
          ? { key_direction: "左后方", exposure: "保住面部", practicals_and_shadows: [] }
          : { visible_set_and_landmarks: ["月台钟"], props_and_state: [], path_clearance: "轨道路径清晰" }),
      continuity_locks: [],
    })),
    continuity_locks: [],
    risks: [],
    assumptions: [],
    director_decisions_needed: [],
    ...(role === "gaffer" ? { critical_visibility_assessments: video ? [{
      requirement_id: "VIS-01",
      time_range: "0–4s",
      subject_detail: "林夏眼睛从轨道转向月台钟的方向变化。",
      lighting_support: "用左后方月台灯建立轮廓，并以低位柔补光保住眼部反光。",
      readable_result: "眼睛与视线方向保持可辨，湿地高光不过曝。",
      limitations: [],
    }] : [] } : {}),
    ...overrides,
  });
}

export function graph(brief = videoBrief()): {
  finalTaskId: string;
  tasks: CrewKanbanTaskRow[];
  links: CrewKanbanTaskLink[];
} {
  const dispatchedRoles = brief.required_departments;
  const parentRoles = brief.task_kind === "video_prompt"
    ? dispatchedRoles.filter((role) => role !== "production-designer")
    : dispatchedRoles;
  const taskIds = Object.fromEntries(dispatchedRoles.map((role, index) => [role, `t_parent_${index + 1}`])) as Record<CrewDepartment, string>;
  const parentIds = parentRoles.map((role) => taskIds[role]);
  const departmentTasks = dispatchedRoles.map((role) => {
    const canvasOnly = brief.task_kind === "video_prompt" && role === "production-designer";
    const resultSchema = canvasOnly ? "production-design-canvas/v1" : schemas[role];
    return {
    id: taskIds[role],
    title: role,
    assignee: role,
    status: "done",
    parents: [brief.brief_id],
    result: canvasOnly ? productionCanvas(taskIds[role], brief) : handoff(role, taskIds[role], brief),
    runs: [
      {
        profile: role,
        status: "done",
        outcome: "completed",
        metadata: {
          worker_session_id: `worker:${taskIds[role]}`,
          root_task_id: brief.brief_id,
          task_id: taskIds[role],
          brief_id: brief.brief_id,
          brief_hash: brief.brief_hash,
          schema: resultSchema,
          role,
          status: "complete",
        },
      },
    ],
  }});
  const metadata = {
    root_task_id: brief.brief_id,
    brief_id: brief.brief_id,
    brief_hash: brief.brief_hash,
    task_kind: brief.task_kind,
    parent_task_ids: parentIds,
    handoff_schemas: parentRoles.map((role) => schemas[role]),
    resolutions: {},
    language: "zh-CN",
  };
  const rootTask: CrewKanbanTaskRow = {
    id: brief.brief_id,
    title: sourceText('directorRootTask'),
    assignee: "film-director",
    status: "done",
    body: JSON.stringify({ schema: "crew-root-task/v1", stage: "root_orchestration", crew_brief: brief }),
    result: JSON.stringify(brief.task_kind === "video_prompt"
      ? { schema: "director-plan/v1", brief }
      : brief),
    runs: [
      {
        profile: "film-director",
        status: "done",
        outcome: "completed",
        metadata: {
          worker_session_id: `worker:${brief.brief_id}`,
          root_task_id: brief.brief_id,
          brief_id: brief.brief_id,
          brief_hash: brief.brief_hash,
          task_kind: brief.task_kind,
          department_task_map: taskIds,
        },
      },
    ],
  };
  return {
    finalTaskId: "t_final",
    tasks: [
      ...departmentTasks,
      rootTask,
      {
        id: "t_final",
        title: sourceText('finalAssembly'),
        assignee: "film-director",
        status: "done",
        body: JSON.stringify({
          schema: "crew-final-task/v1",
          stage: "final_synthesis",
          crew_brief: brief,
          asset_reference_manifest: {
            schema: "asset-reference-manifest/v1",
            assets: [{
              asset_id: `${brief.brief_id}:1-1:scene:雨夜月台:场景图`,
              name: "雨夜月台场景",
              reference_tag: "@雨夜月台场景",
              asset_type: "scene",
              shot_ids: brief.cut_plan.map((cut) => cut.cut_id),
            }],
          },
        }),
        result: JSON.stringify(brief.task_kind === "video_prompt" ? {
          schema: "final-video-prompts/v3",
          script_title: "夜航",
          first_actor: "林夏",
          shots: brief.cut_plan.map((cut) => ({
            shot_id: cut.cut_id,
            duration_seconds: Number(String(cut.duration).match(/\d+/)?.[0] || 0),
            audible_speaker: cut.audible_speaker || "",
          })),
          variants: {            "30s": [{ unit_id: "30s-001", shot_ids: brief.cut_plan.map((cut) => cut.cut_id), duration_seconds: 10, audible_speaker: "", prompt: validVideoPrompt }],
          },
        } : {
          schema: "final-prompt/v1",
          script_title: "夜航",
          first_actor: "林夏",
          prompt: "雨夜码头的中文图像提示词。",
        }),
        runs: [
          {
            profile: "film-director",
            status: "done",
            outcome: "completed",
            metadata: { ...metadata, worker_session_id: "worker:t_final" },
          },
        ],
      },
    ],
    links: [
      ...parentIds.map((parent_id) => ({ parent_id, child_id: "t_final" })),
      ...Object.values(taskIds).map((child_id) => ({ parent_id: brief.brief_id, child_id })),
    ],
  };
}

// Saved historical fixtures exercise read/format compatibility only.
export const legacyVideoPrompt = [
  "场景语境 / SCENE CONTEXT\n雨夜码头当前十秒生成单元。",
  "当前有效参考素材 / ACTIVE REFERENCES\n@雨夜月台场景：锁定当前场景空间、月台地标与湿地材质，不覆盖本镜头机位、构图或人物站位。",
  "场景空间关系图 / LOCATION MAP\n人物位于中景，月台钟位于画面左后方。",
  "首帧与场面调度 / FIRST FRAME AND SPATIAL BLOCKING\n首帧人物已在右侧三分线，面向轨道。",
  "镜头形式 / FORMAT MODE\n单一连续镜头，实时运动。",
  "镜头光学 / OPTICS\n46°对角视场，保持自然人物比例。",
  "摄影机设计 / CAMERA\n摄影机胸高平视，从轨道起点缓慢推进。",
  "动作时序 / ACTION TIMING\n0:00—0:10，人物停步、观察并握紧车票。",
  "表演指导 / PERFORMANCE DIRECTION\n林夏压低重心，以短促呼吸控制慌乱，目光先于转头落向钟面。",
  "物理表现 / PHYSICS\n脚步有完整重心转移，衣料和雨水服从惯性与重力。",
  "灯光设计 / LIGHTING\n冷青月台灯从左后方照入，保住面部和湿地高光。",
  "声音 / AUDIO\n雨声与远处列车声，无额外对白。",
  "风格 / STYLE\n克制的现实主义/controlled realism，湿冷、低饱和。",
  "质量 / QUALITY\n人物身份稳定，动作连贯，画面无抖动漂移。",
  "正向控制条件 / POSITIVE CONSTRAINTS\n画面稳定、自然色彩、人物与参考一致。",
].join("\n\n");
