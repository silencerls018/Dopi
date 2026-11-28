import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { CrewBriefContract, CrewDepartment, CrewKanbanTaskRow, CrewTaskKind } from "./crewContracts";
import { validVideoPrompt } from "./crewContractTestFixtures";
import { sha256Text } from "./promptExport";
import { isCrewFinalSynthesisTask } from './crewContracts';
import { listAllKanbanTasks, validateProductionCrewCandidate, requestProductionCrewRework } from './promptExportRuntime';
import { promptExportStatusSnapshot, type PromptExportLedgerEntry } from './promptExportLedger';
import { writeHistoricalPromptFixture } from '../../tests/support/historicalPromptFixture';
import { singlePromptMarkdown } from "./promptMarkdown";

const ROLE_SCHEMAS: Record<CrewDepartment, string> = {
  cinematographer: "cinematography-handoff/v2",
  gaffer: "lighting-handoff/v2",
  "production-designer": "production-design-handoff/v2",
};

const ROLE_TASK_IDS: Record<CrewDepartment, string> = {
  cinematographer: "t_camera",
  gaffer: "t_light",
  "production-designer": "t_production",
};

const VIDEO_PROMPT = validVideoPrompt.replaceAll('雨夜月台场景', '雨夜码头场景图');
const ASSET_PROMPT = "雨夜码头，保持人物身份与湿润石板反光，使用中长焦重构画面。";
const PROJECT_ID = "project-1";

type CrewGraphFixture = {
  tasks: CrewKanbanTaskRow[];
  shows: Record<
    string,
    {
      task: CrewKanbanTaskRow;
      parents: string[];
      runs: Array<{ profile: string; status: string; outcome: string; metadata: Record<string, unknown> }>;
    }
  >;
};

type TempRoots = {
  root: string;
  project: string;
  desktop: string;
  ledger: string;
};

const tempDirectories: string[] = [];

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function createTempRoots(): TempRoots {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-crew-eval-"));
  const project = path.join(root, "project");
  const desktop = path.join(root, "desktop");
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(desktop, { recursive: true });
  tempDirectories.push(root);
  return { root, project, desktop, ledger: path.join(root, "state", "prompt-export-ledger.json") };
}

function makeBrief(taskKind: CrewTaskKind, requiredDepartments: CrewDepartment[]): CrewBriefContract {
  const video = taskKind === "video_prompt";
  return {
    schema: "crew-brief/v3",
    brief_id: `t_root_${taskKind}`,
    brief_hash: `brief-v1:t_root_${taskKind}`,
    task_kind: taskKind,
    format_mode: video ? "single_continuous_take" : taskKind === "asset_design" ? "asset_spec" : "still_image",
    total_duration: video ? 10 : "",
    performance_required: false,
    required_departments: [...requiredDepartments],
    performance_blocks: [],
    coverage_plan: video ? [{
      coverage_id: "COV_1", start_seconds: 0, end_seconds: 10,
      visual_subjects: ["林夏"], audible_speaker: "", must_see: [], must_hear: [],
    }] : [],
    director_shot_plan: video ? [{
      shot_id: "SHOT_1", start_seconds: 0, end_seconds: 10, coverage_ids: ["COV_1"],
      emotional_pressure: "林夏压住离开的冲动", audience_effect: "观众感到未决的悬念",
      visible_beat_change: "她从轨道转看月台钟", camera_design_request: "design_movement_from_emotion",
      must_see_requirements: [{
        requirement_id: "VIS-01", time_range: "0–4s", subject: "林夏",
        dramatic_information: "林夏仍在犹豫是否离开。",
        observable_evidence: "她先看轨道，再把目光转向月台钟。",
        required_readability: "eye_detail",
      }],
    }] : [],
    lighting_beats: video ? [{
      lighting_beat_id: "LIGHT-BEAT-01", time_range: "4–6s",
      dramatic_event: "林夏作出决定", dramatic_purpose: "判断光变或稳定光线哪种更能服务决定时刻",
    }] : [],
    cut_plan: video
      ? [
          { cut_id: "CUT_1", duration: 4, audible_speaker: "", director_shot_id: "SHOT_1", segment_index: 1, segment_count: 2 },
          { cut_id: "CUT_2", duration: 6, audible_speaker: "", director_shot_id: "SHOT_1", segment_index: 2, segment_count: 2 },
        ]
      : [],
  };
}

function makeHandoff(role: CrewDepartment, brief: CrewBriefContract): CrewKanbanTaskRow {
  const taskId = ROLE_TASK_IDS[role];
  const video = brief.task_kind === "video_prompt";
  const canvasOnly = video && role === "production-designer";
  const professional =
    role === "cinematographer"
      ? {
          shot_intent: video ? "沿轨道推进建立夜航空间" : "",
          optics: {
            diagonal_fov: "46°",
            camera_distance: "4米",
            visible_outcome: "中景空间压缩",
            anti_drift: "保持人物比例",
          },
          camera: { position: "轨道起点", height_angle_side: "胸高平视左侧", framing: "中景", movement: "缓慢推进" },
          focus_depth: video ? "焦点保持人物眼睛" : "",
          still_composition: {
            viewpoint: "胸高平视",
            perspective: "轻度压缩",
            subject_placement: "右侧三分线",
            focus: "人物眼睛",
          },
        }
      : role === "gaffer"
        ? {
            motivation: video ? "码头顶灯与冷月" : "",
            key_direction: video ? "左后方" : "",
            quality_contrast: video ? "柔冷主光" : "",
            exposure: video ? "保住面部与湿地高光" : "",
            color_temperature: video ? "冷青环境配微暖实景灯" : "",
            practicals_and_shadows: [],
            material_response: [],
            dramatic_change_assessments: video ? [{
              lighting_beat_id: "LIGHT-BEAT-01",
              time_range: "4–6s",
              recommendation: "change",
              reason: "决定发生时强化戏眼",
              motivated_source: "码头实景灯扫过",
              visible_change: "人物边缘光短暂增强后恢复",
              continuity_locks: ["主光方向不反转"],
            }] : [],
            still_lighting: {
              source: "冷青顶灯",
              direction: "左后方",
              exposure_priority: "面部",
              shadow_design: "柔和长影",
            },
            camera_interface_constraints: [],
          }
        : {
            location_map: video ? "码头、轨道与仓库按前中后景排列" : "",
            landmarks_and_set: video ? ["码头钟"] : [],
            props_and_state: [],
            materials_palette: ["湿润石板"],
            costume_appearance: [],
            asset_model_route: [{ asset: "主资产", model: "LIRA", mode: "生成", reason: "身份稳定", ui_settings: {} }],
            asset_prompt_components: ["湿润石板与冷青码头"],
            asset_groups: [{
              name: "场景｜雨夜码头",
              groupKey: `${brief.brief_id}:1-1:scene:雨夜码头`,
              assetType: "scene",
              parentGroup: { key: `${brief.brief_id}:1-1`, name: "场 1-1｜雨夜码头" },
              nodes: [{ assetId: `${taskId}:1-1:scene:雨夜码头:场景图`, referenceTag: "@雨夜码头场景图", title: "雨夜码头场景图", prompt: "雨夜码头完整场景图，湿润石板与冷青码头，空场，16:9" }],
            }],
            surgical_edit: { change: [], preserve_exactly: [] },
            camera_interface_constraints: [],
            lighting_interface_constraints: [],
          };
  const result = canvasOnly ? {
    schema: "production-design-canvas/v1",
    status: "complete",
    task_id: taskId,
    brief_id: brief.brief_id,
    project_id: PROJECT_ID,
    asset_groups: [{
      name: "场景｜雨夜码头",
      groupKey: `${brief.brief_id}:1-1:scene:雨夜码头`,
      assetType: "scene",
      parentGroup: { key: `${brief.brief_id}:1-1`, name: "场 1-1｜雨夜码头" },
      nodes: [{ assetId: `${brief.brief_id}:1-1:scene:雨夜码头:场景图`, referenceTag: "@雨夜码头场景图", title: "雨夜码头场景图", prompt: "雨夜码头完整场景图。" }],
    }],
  } : {
    schema: ROLE_SCHEMAS[role],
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
            focus_depth: "人物眼睛",
            ...(video ? {
              emotion_source_shot_id: cut.director_shot_id,
              movement_rationale: "缓慢推进把人物压住的急切逐步传给观众",
              visibility_coverage: index === 0 ? [{
                requirement_id: "VIS-01",
                coverage_status: "covered",
                time_range: "0–4s",
                view_angle_and_subject_orientation: "胸高平视，人物躯干朝向轨道，眼睛转向码头钟。",
                framing_and_scale: "46°对角视场由中景推进至中近景，眼部变化达到可读尺度。",
                occlusion: "人物眼部无遮挡，码头钟保留在视线方向上。",
                focus_and_depth: "焦点锁定人物眼睛，码头钟保持可辨的环境层次。",
                coverage_method: "在CUT_1内持续覆盖目光从轨道转向码头钟的完整变化。",
              }] : [],
            } : {}),
          }
        : role === "gaffer"
          ? { key_direction: "左后方", exposure: "保住面部", practicals_and_shadows: [] }
          : { visible_set_and_landmarks: ["码头钟"], props_and_state: [], path_clearance: "轨道路径清晰" }),
      continuity_locks: [],
    })),
    continuity_locks: [],
    risks: [],
    assumptions: [],
    director_decisions_needed: [],
    ...(role === "gaffer" ? { critical_visibility_assessments: video ? [{
      requirement_id: "VIS-01",
      time_range: "0–4s",
      subject_detail: "林夏眼睛从轨道转向码头钟的方向变化。",
      lighting_support: "以左后方码头灯勾出轮廓，并用低位柔补光保住眼部反光。",
      readable_result: "眼睛与视线方向可辨，湿地高光不过曝。",
      limitations: [],
    }] : [] } : {}),
  };
  return {
    id: taskId,
    title: role,
    assignee: role,
    status: "done",
    parents: [brief.brief_id],
    result: JSON.stringify(result),
    runs: [
      {
        profile: role,
        status: "done",
        outcome: "completed",
        metadata: {
          worker_session_id: `worker:${taskId}`,
          root_task_id: brief.brief_id,
          task_id: taskId,
          brief_id: brief.brief_id,
          brief_hash: brief.brief_hash,
          schema: canvasOnly ? "production-design-canvas/v1" : ROLE_SCHEMAS[role],
          role,
          status: "complete",
        },
      },
    ],
  };
}

function makeCrewGraph(options: {
  taskKind: "video_prompt" | "asset_design";
  requiredDepartments: CrewDepartment[];
  prompt: string;
}): CrewGraphFixture {
  const brief = makeBrief(options.taskKind, options.requiredDepartments);
  const departmentTasks = options.requiredDepartments.map((role) => makeHandoff(role, brief));
  const parents = options.taskKind === "video_prompt"
    ? departmentTasks.filter((task) => task.assignee !== "production-designer")
    : departmentTasks;
  const parentIds = parents.map((task) => task.id);
  const finalTask: CrewKanbanTaskRow = {
    id: `t_final_${options.taskKind}`,
    title: "导演最终合成",
    body: JSON.stringify({
      schema: "crew-final-task/v1",
      stage: "final_synthesis",
      crew_brief: brief,
      ...(options.taskKind === "video_prompt" ? {
        asset_reference_manifest: {
          schema: "asset-reference-manifest/v1",
          assets: [{
            asset_id: `${brief.brief_id}:1-1:scene:雨夜码头:场景图`,
            name: "雨夜码头场景图",
            reference_tag: "@雨夜码头场景图",
            asset_type: "scene",
            shot_ids: brief.cut_plan.map((cut) => cut.cut_id),
          }],
        },
      } : {}),
    }),
    assignee: "film-director",
    status: "done",
    result: JSON.stringify(options.taskKind === "video_prompt" ? {
      schema: "final-video-prompts/v3",
      script_title: "夜航",
      first_actor: "林夏",
      shots: [
        { shot_id: "CUT_1", duration_seconds: 4, audible_speaker: "" },
        { shot_id: "CUT_2", duration_seconds: 6, audible_speaker: "" },
      ],
      variants: {        "30s": [{ unit_id: "30s-001", shot_ids: ["CUT_1", "CUT_2"], duration_seconds: 10, audible_speaker: "", prompt: options.prompt }],
      },
    } : {
      schema: "final-prompt/v1",
      script_title: "夜航",
      first_actor: "林夏",
      prompt: options.prompt,
    }),
    project_id: PROJECT_ID,
    session_id: `oxlyc:role:${PROJECT_ID}:film-director:creation:active`,
    completed_at: 100,
  };
  const metadata = {
    root_task_id: brief.brief_id,
    brief_id: brief.brief_id,
    brief_hash: brief.brief_hash,
    task_kind: brief.task_kind,
    parent_task_ids: parentIds,
    handoff_schemas: parents.map((task) => ROLE_SCHEMAS[task.assignee as CrewDepartment]),
    resolutions: {},
    language: "zh-CN",
  };
  const rootTask: CrewKanbanTaskRow = {
    id: brief.brief_id,
    title: "导演根任务",
    body: JSON.stringify({ schema: "crew-root-task/v1", stage: "root_orchestration", crew_brief: brief }),
    assignee: "film-director",
    status: "done",
    result: JSON.stringify(options.taskKind === "video_prompt"
      ? { schema: "director-plan/v1", brief }
      : brief),
    project_id: PROJECT_ID,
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
          department_task_map: Object.fromEntries(departmentTasks.map((task) => [task.assignee, task.id])),
        },
      },
    ],
  };
  const finalRun = {
    profile: "film-director",
    status: "done",
    outcome: "completed",
    metadata: { ...metadata, worker_session_id: `worker:${finalTask.id}` },
  };
  const shows: CrewGraphFixture["shows"] = {
    [rootTask.id]: {
      task: rootTask,
      parents: [],
      runs: [...(rootTask.runs ?? [])] as CrewGraphFixture["shows"][string]["runs"],
    },
    [finalTask.id]: { task: finalTask, parents: parentIds, runs: [finalRun] },
  };
  for (const task of departmentTasks) {
    shows[task.id] = {
      task,
      parents: [brief.brief_id],
      runs: [...(task.runs ?? [])] as CrewGraphFixture["shows"][string]["runs"],
    };
  }
  return {
    tasks: [rootTask, ...departmentTasks, finalTask],
    shows,
  };
}

async function validateAndWriteFixture(graph: CrewGraphFixture) {
  const paths = createTempRoots();
  const calls: string[][] = [];
  const options = { runCli: async (args: string[]) => {
    calls.push(args);
    if (args[3] === 'list') return { code: 0, stdout: JSON.stringify(graph.tasks), stderr: '' };
    if (args[3] === 'show') { const shown = graph.shows[String(args[4])]; return shown ? {code:0,stdout:JSON.stringify(shown),stderr:''} : {code:2,stdout:'',stderr:'missing task'}; }
    if (args[3] === 'create') return {code:0,stdout:JSON.stringify({id:'t_rework_'+args[args.indexOf('--assignee')+1]}),stderr:''};
    return {code:2,stdout:'',stderr:'unexpected command'};
  } };
  const tasks = await listAllKanbanTasks(options);
  const task = graph.tasks.find(task => isCrewFinalSynthesisTask(task) && task.status === 'done')!;
  const validation = await validateProductionCrewCandidate(task, tasks, options);
  if (!validation.ok) {
    if (validation.issues?.length) await requestProductionCrewRework(task.id, validation.issues, options);
    return { entry: null, paths, calls, validation };
  }
  const { entry } = writeHistoricalPromptFixture({ result: task.result!, taskId: task.id, taskTitle: task.title || '', sessionId: task.session_id || '',
    projectId: PROJECT_ID, boardId: 'film-crew-eval', projectRoot: paths.project, desktopRoot: paths.desktop });
  return { entry, paths, calls, validation };
}

function expectListThenShow(
  calls: string[][],
  finalTaskId: string,
  parentIds: string[],
  rootTaskId: string,
  additionalIds: string[] = [],
): void {
  expect(calls).toEqual([
    ["-m", "hermes_cli.main", "kanban", "list", "--archived", "--json"],
    ["-m", "hermes_cli.main", "kanban", "show", finalTaskId, "--json"],
    ...parentIds.map((parentId) => ["-m", "hermes_cli.main", "kanban", "show", parentId, "--json"]),
    ["-m", "hermes_cli.main", "kanban", "show", rootTaskId, "--json"],
    ...additionalIds.map((taskId) => ["-m", "hermes_cli.main", "kanban", "show", taskId, "--json"]),
  ]);
}

function expectIdenticalDualWrite(entry: PromptExportLedgerEntry, paths: TempRoots, expectedPrompt: string): void {
  const projectPath = entry.destinations.project?.path || "";
  const desktopPath = entry.destinations.desktop?.path || "";
  const projectContent = fs.readFileSync(projectPath);
  const desktopContent = fs.readFileSync(desktopPath);

  expect(projectPath).toContain(path.join(paths.project, ".oxlyc", "prompts"));
  expect(desktopPath).toContain(paths.desktop);
  expect(projectContent).toEqual(desktopContent);
  expect(projectContent.toString("utf8")).toBe(singlePromptMarkdown(expectedPrompt));
  expect(projectContent.toString("utf8")).toMatch(/\p{Script=Han}/u);
  expect(entry.destinations.project?.sha256).toBe(sha256Text(projectContent));
  expect(entry.destinations.desktop?.sha256).toBe(sha256Text(desktopContent));
  expect(entry.destinations.project?.sha256).toBe(entry.destinations.desktop?.sha256);
  expect(promptExportStatusSnapshot({ schema: "prompt-export-ledger/v2", updatedAt: 1, entries: [entry] }, PROJECT_ID).tasks[0]).toMatchObject({ state: "saved" });
}

function expectThirtySecondWrite(entry: PromptExportLedgerEntry, paths: TempRoots): void {
  for (const destination of [entry.destinations.project, entry.destinations.desktop]) {
    const file30 = destination?.files?.["30s"]?.path || "";
    expect(Object.keys(destination?.files ?? {})).toEqual(['30s']);
    expect(file30).toContain("30秒版");
    expect(fs.readFileSync(file30, "utf8")).toContain("```text");
    expect(fs.readFileSync(file30, "utf8")).toContain(VIDEO_PROMPT);
    expect(file30).toContain(destination === entry.destinations.project ? path.join(paths.project, ".oxlyc", "prompts") : paths.desktop);
  }
  expect(promptExportStatusSnapshot({ schema: "prompt-export-ledger/v2", updatedAt: 1, entries: [entry] }, PROJECT_ID).tasks[0]).toMatchObject({ state: "saved" });
}

describe("film crew contract and historical delivery compatibility", () => {
  it("exports a video prompt after camera and gaffer handoffs without feeding the parallel art payload to the final director", async () => {
    const graph = makeCrewGraph({
      taskKind: "video_prompt",
      requiredDepartments: ["cinematographer", "gaffer", "production-designer"],
      prompt: VIDEO_PROMPT,
    });
    const finalShow = graph.shows.t_final_video_prompt;
    expect(finalShow.parents).toHaveLength(2);
    expect(finalShow.parents.map((parentId) => graph.tasks.find((task) => task.id === parentId)?.assignee)).toEqual([
      "cinematographer",
      "gaffer",
    ]);

    const { entry, paths, calls, validation } = await validateAndWriteFixture(graph);
    expect(validation).toEqual({ ok: true });
    expect(entry).not.toBeNull();
    expectListThenShow(calls, "t_final_video_prompt", finalShow.parents, "t_root_video_prompt", ["t_production"]);
    expect(entry).toMatchObject({
      boardId: "film-crew-eval",
      taskId: "t_final_video_prompt",
      state: "complete",
    });
    expectThirtySecondWrite(entry!, paths);
  });

  it("exports an asset-design prompt with production-designer as its only parent", async () => {
    const graph = makeCrewGraph({
      taskKind: "asset_design",
      requiredDepartments: ["production-designer"],
      prompt: ASSET_PROMPT,
    });
    const finalShow = graph.shows.t_final_asset_design;
    expect(finalShow.parents).toEqual(["t_production"]);

    const { entry, paths, calls, validation } = await validateAndWriteFixture(graph);

    expect(validation).toEqual({ ok: true });
    expect(entry).not.toBeNull();
    expectListThenShow(calls, "t_final_asset_design", finalShow.parents, "t_root_asset_design");
    expect(entry).toMatchObject({
      taskId: "t_final_asset_design",
      state: "complete",
    });
    expectIdenticalDualWrite(entry!, paths, ASSET_PROMPT);
  });

  it.each([
    {
      label: "unresolved director decision",
      issueCode: "unresolved_director_decision",
      expectedState: "rejected" as const,
      expectsRework: true,
      mutate: (graph: CrewGraphFixture) => {
        const camera = graph.tasks.find((task) => task.id === "t_camera");
        const handoff = JSON.parse(camera?.result || "{}") as Record<string, unknown>;
        handoff.status = "needs_director_decision";
        handoff.director_decisions_needed = [{ decision_id: "camera-vs-light", question: "机位与光向冲突" }];
        if (camera) camera.result = JSON.stringify(handoff);
      },
    },
    {
      label: "wrong parent graph",
      issueCode: "parent_role_set",
      expectedState: "rejected" as const,
      expectsRework: false,
      mutate: (graph: CrewGraphFixture) => {
        graph.shows.t_final_video_prompt.parents = graph.shows.t_final_video_prompt.parents.slice(0, 1);
      },
    },
  ])("blocks $label without writing either destination", async ({ issueCode, expectedState, expectsRework, mutate }) => {
    const graph = makeCrewGraph({
      taskKind: "video_prompt",
      requiredDepartments: ["cinematographer", "gaffer", "production-designer"],
      prompt: VIDEO_PROMPT,
    });
    mutate(graph);

    const { entry, paths, calls, validation } = await validateAndWriteFixture(graph);

    expect(validation).toMatchObject({ ok: false, disposition: expectedState, error: expect.stringContaining(issueCode) });
    expect(entry).toBeNull();
    expect(calls[0]).toEqual(["-m", "hermes_cli.main", "kanban", "list", "--archived", "--json"]);
    expect(calls.some((args) => args[3] === "create" && args.includes("film-director"))).toBe(
      expectsRework,
    );
    expect(fs.existsSync(path.join(paths.project, ".oxlyc", "prompts"))).toBe(false);
    expect(fs.readdirSync(paths.desktop)).toEqual([]);
  });
});
