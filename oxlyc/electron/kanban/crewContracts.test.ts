import { describe, expect, it } from "vitest";

import {
  validateCrewFinalTask,
  type CrewBriefContract,
  type CrewDepartment,
} from "./crewContracts";

import { validVideoPrompt, videoBrief, staticBrief, handoff, graph } from "./crewContractTestFixtures";

function issueCodes(value: ReturnType<typeof validateCrewFinalTask>): string[] {
  return value.issues.map((issue) => issue.code);
}

describe("crew final contract", () => {
  it('accepts a current template result with only the 30s variant', () => {
    const input = graph();
    const final = input.tasks.find((task) => task.id === 't_final')!;
    const old = JSON.parse(final.result || '{}');
    const prompt = validVideoPrompt;
    final.result = JSON.stringify({ ...old, schema: 'final-video-prompts/v3', variants: {
      '30s': [{ unit_id: '30s-001', shot_ids: ['CUT_1', 'CUT_2'], duration_seconds: 10, audible_speaker: '', prompt }],
    } });
    const validated = validateCrewFinalTask(input);
    expect(validated.ok).toBe(true);
    if (validated.ok) expect(validated.value.finalPayload.schema).toBe('final-video-prompts/v3');
  });
  it('accepts equivalent duration spelling across the graph without changing stored results', () => {
    const input = graph();
    const convert = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(convert);
      if (!value || typeof value !== 'object') return value;
      return Object.fromEntries(Object.entries(value).map(([key, child]) => [key,
        ['duration', 'duration_seconds', 'total_duration', 'start_seconds', 'end_seconds', 'performance_padding_seconds'].includes(key)
          && typeof child === 'number' ? `${child} 秒` : convert(child),
      ]));
    };
    for (const task of input.tasks) {
      if (task.result) task.result = JSON.stringify(convert(JSON.parse(task.result)));
    }
    const original = JSON.stringify(input);
    expect(validateCrewFinalTask(input).ok).toBe(true);
    expect(JSON.stringify(input)).toBe(original);
    const camera = input.tasks.find(task => task.assignee === 'cinematographer')!;
    const handoff = JSON.parse(camera.result!);
    handoff.cuts[0].duration = '5秒';
    camera.result = JSON.stringify(handoff);
    expect(issueCodes(validateCrewFinalTask(input))).toContain('handoff_cut_duration');
  });
  it("accepts a lossless legacy root representation but still rejects missing required facts", () => {
    const input = graph();
    const root = input.tasks.find(task => task.id === videoBrief().brief_id)!;
    const original = JSON.parse(root.result as string);
    const repr = (value: unknown): string => {
      if (value === null) return "None";
      if (typeof value === "boolean") return value ? "True" : "False";
      if (Array.isArray(value)) return `[${value.map(repr).join(",")}]`;
      if (typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).map(([key, child]) => `'${key}':${repr(child)}`).join(",")}}`;
      return JSON.stringify(value);
    };
    root.result = repr(original);
    expect(validateCrewFinalTask(input).ok).toBe(true);
    delete original.brief.cut_plan;
    root.result = repr(original);
    expect(validateCrewFinalTask(input).ok).toBe(false);
  });
  it("rejects a bilingual assignment whose handoff omits professional answers", () => {
    const input = graph();
    const camera = input.tasks.find(task => task.assignee === "cinematographer")!;
    expect(validateCrewFinalTask(input).ok).toBe(true);
    camera.body = "professional_language: zh-CN+en";
    const handoff = JSON.parse(camera.result as string);
    handoff.camera.aspect_ratio = '';
    camera.result = JSON.stringify(handoff);
    const result = validateCrewFinalTask(input);
    expect(result.ok).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({
      code: "handoff_professional_language", path: "parent.result.camera.aspect_ratio", taskId: camera.id,
    }));
  });

  it("rejects an internal machine reference tag that does not equal the canvas asset name", () => {
    const input = graph();
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const body = JSON.parse(finalTask.body || "{}") as {
      asset_reference_manifest: { assets: Array<{ reference_tag: string }> };
    };
    body.asset_reference_manifest.assets[0].reference_tag = "@loc_project_scene_v1";
    finalTask.body = JSON.stringify(body);

    expect(issueCodes(validateCrewFinalTask(input))).toContain("asset_reference_name_mismatch");
  });

  it("accepts a complete video graph and reads a handoff larger than 4 KB", () => {
    const input = graph();
    const parent = input.tasks[0];
    const parsed = JSON.parse(parent.result || "{}") as Record<string, unknown>;
    parsed.long_camera_notes = "摄影连续性锁定。".repeat(900);
    parent.result = JSON.stringify(parsed);
    expect(Buffer.byteLength(parent.result, "utf8")).toBeGreaterThan(4 * 1024);

    const result = validateCrewFinalTask(input);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.parentTaskIds).toHaveLength(2);
      expect(result.value.handoffs.cinematographer?.long_camera_notes).toBe(parsed.long_camera_notes);
      expect(result.value.finalPayload.schema).toBe("final-video-prompts/v3");
      if (result.value.finalPayload.schema === "final-video-prompts/v3") {
        expect(result.value.finalPayload.variants["30s"][0].prompt).toContain("林夏在雨夜街口停下");
      }
    }
  });

  it("does not read the parallel production canvas payload during video synthesis", () => {
    const input = graph();
    const production = input.tasks.find((task) => task.assignee === "production-designer");
    const payload = JSON.parse(production?.result || "{}") as Record<string, unknown>;
    expect(payload.schema).toBe("production-design-canvas/v1");
    payload.asset_groups = [];
    if (production) production.result = JSON.stringify(payload);
    const result = validateCrewFinalTask(input);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.handoffs["production-designer"]).toBeUndefined();
  });

  it("uses the structured director root brief when the final body is only human-readable context", () => {
    const input = graph();
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const manifest = (JSON.parse(finalTask.body || "{}") as Record<string, unknown>).asset_reference_manifest;
    finalTask.body = [
      "stage: final_synthesis",
      "导演最终合成只读取本卡岗位投影。",
      "完整 crew brief 由 root_task_id 指向的导演根卡持有。",
      JSON.stringify(manifest),
    ].join("\n");

    expect(validateCrewFinalTask(input).ok).toBe(true);
  });

  it("accepts the bounded human-readable asset manifest projection", () => {
    const input = graph();
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    finalTask.body = [
      "stage: final_synthesis",
      "【asset-reference-manifest/v1｜稳定资产引用】",
      "- asset_id: t_root:1-1:scene:雨夜月台:场景图 | name: 雨夜月台场景 | reference_tag: @雨夜月台场景 | asset_type: scene | shot_ids: [CUT_1, CUT_2]",
    ].join("\n");

    expect(validateCrewFinalTask(input)).toMatchObject({ ok: true, issues: [expect.objectContaining({ code: 'video_unit_target_duration', severity: 'warning' })] });
  });

  it("uses the structured root asset manifest when the final body contains no machine manifest", () => {
    const input = graph();
    const root = input.tasks.find((task) => task.id === "t_root")!;
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const finalBody = JSON.parse(finalTask.body || "{}") as Record<string, unknown>;
    const rootResult = JSON.parse(root.result || "{}") as Record<string, unknown>;
    rootResult.asset_reference_manifest = finalBody.asset_reference_manifest;
    root.result = JSON.stringify(rootResult);
    finalTask.body = "stage: final_synthesis\n资产引用说明由导演根卡持有。";

    expect(validateCrewFinalTask(input)).toMatchObject({ ok: true, issues: [expect.objectContaining({ code: 'video_unit_target_duration', severity: 'warning' })] });
  });

  it("accepts the canonical asset array stored inside director-plan/v1 brief", () => {
    const input = graph();
    const root = input.tasks.find((task) => task.id === "t_root")!;
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const finalBody = JSON.parse(finalTask.body || "{}") as Record<string, unknown>;
    const manifest = finalBody.asset_reference_manifest as { assets: unknown[] };
    const rootResult = JSON.parse(root.result || "{}") as { brief: Record<string, unknown> };
    rootResult.brief.asset_reference_manifest = manifest.assets;
    root.result = JSON.stringify(rootResult);
    finalTask.body = "stage: final_synthesis\n资产引用说明由导演根卡持有。";

    expect(validateCrewFinalTask(input)).toMatchObject({ ok: true, issues: [expect.objectContaining({ code: 'video_unit_target_duration', severity: 'warning' })] });
  });

  it("accepts bounded human annotations after machine stage tokens", () => {
    const input = graph();
    const rootTask = input.tasks.find((task) => task.id === "t_root")!;
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const rootBody = JSON.parse(rootTask.body || "{}") as Record<string, unknown>;
    const finalBody = JSON.parse(finalTask.body || "{}") as Record<string, unknown>;
    delete rootBody.stage;
    delete finalBody.stage;
    rootTask.body = `stage: root_orchestration（本卡由导演根 worker 执行）\n${JSON.stringify(rootBody)}`;
    finalTask.body = `stage: final_synthesis（以本字段为准，不靠标题猜测）\n${JSON.stringify(finalBody)}`;

    expect(validateCrewFinalTask(input).ok).toBe(true);
  });

  it("accepts a bounded stage token inside the director's markdown heading", () => {
    const input = graph();
    const rootTask = input.tasks.find((task) => task.id === "t_root")!;
    const rootBody = JSON.parse(rootTask.body || "{}") as Record<string, unknown>;
    delete rootBody.stage;
    rootTask.body = `## 根编排任务（stage: root_orchestration）\n${JSON.stringify(rootBody)}`;

    expect(validateCrewFinalTask(input).ok).toBe(true);
  });

  it("accepts the current video workflow when the trusted root metadata carries stage and art is canvas-only", () => {
    const input = graph();
    const finalHandoffBrief = {
      ...videoBrief(),
      required_departments: ["cinematographer", "gaffer"] as CrewDepartment[],
    };
    const rootTask = input.tasks.find((task) => task.id === "t_root")!;
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const manifest = (JSON.parse(finalTask.body || "{}") as Record<string, unknown>).asset_reference_manifest;
    rootTask.body = "oxlyc 普通对话编排根任务（stage: root_orchestration）。";
    const rootMetadata = rootTask.runs?.[0]?.metadata as Record<string, unknown>;
    rootMetadata.crew_brief = { ...finalHandoffBrief, stage: "root_orchestration" };
    finalTask.body = JSON.stringify({
      schema: "crew-final-task/v1",
      stage: "final_synthesis",
      crew_brief: finalHandoffBrief,
      asset_reference_manifest: manifest,
    });

    expect(validateCrewFinalTask(input)).toMatchObject({ ok: true, issues: [expect.objectContaining({ code: 'video_unit_target_duration', severity: 'warning' })] });
  });

  it("rejects arbitrary text appended to a machine stage token", () => {
    const input = graph();
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const finalBody = JSON.parse(finalTask.body || "{}") as Record<string, unknown>;
    delete finalBody.stage;
    finalTask.body = `stage: final_synthesis_wrong\n${JSON.stringify(finalBody)}`;

    expect(issueCodes(validateCrewFinalTask(input))).toContain("final_stage");
  });

  it("accepts the lossless real_parent_task_ids metadata alias", () => {
    const input = graph();
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const metadata = finalTask.runs?.[0]?.metadata as Record<string, unknown>;
    metadata.real_parent_task_ids = metadata.parent_task_ids;
    delete metadata.parent_task_ids;

    expect(validateCrewFinalTask(input).ok).toBe(true);
  });

  it("accepts a parenthesized CUT sum after a department total duration", () => {
    const input = graph();
    const lighting = input.tasks.find((task) => task.assignee === "gaffer")!;
    const result = JSON.parse(lighting.result || "{}") as Record<string, unknown>;
    result.total_duration = "10秒（CUT_1 4秒 + CUT_2 6秒）";
    lighting.result = JSON.stringify(result);

    expect(validateCrewFinalTask(input).ok).toBe(true);
  });

  it("rejects a video lighting handoff that never answers the dramatic light-change question", () => {
    const input = graph();
    const lighting = input.tasks.find((task) => task.assignee === "gaffer")!;
    const result = JSON.parse(lighting.result || "{}") as Record<string, unknown>;
    result.dramatic_change_assessments = [];
    lighting.result = JSON.stringify(result);

    expect(issueCodes(validateCrewFinalTask(input))).toContain("handoff_lighting_dramatic_change_missing");
  });

  it("rejects a cinematography handoff that does not prove the director's must-see requirement", () => {
    const input = graph();
    const camera = input.tasks.find((task) => task.assignee === "cinematographer")!;
    const result = JSON.parse(camera.result || "{}") as { cuts: Array<{ visibility_coverage: unknown[] }> };
    result.cuts.forEach((cut) => { cut.visibility_coverage = []; });
    camera.result = JSON.stringify(result);

    expect(issueCodes(validateCrewFinalTask(input))).toContain("handoff_camera_visibility_coverage");
  });

  it("rejects a lighting handoff that omits the director's critical visibility requirement", () => {
    const input = graph();
    const lighting = input.tasks.find((task) => task.assignee === "gaffer")!;
    const result = JSON.parse(lighting.result || "{}") as Record<string, unknown>;
    result.critical_visibility_assessments = [];
    lighting.result = JSON.stringify(result);

    expect(issueCodes(validateCrewFinalTask(input))).toContain("handoff_lighting_visibility_coverage");
  });

  it("rejects a lighting answer attached to the wrong dramatic beat", () => {
    const input = graph();
    const lighting = input.tasks.find((task) => task.assignee === "gaffer")!;
    const result = JSON.parse(lighting.result || "{}") as {
      dramatic_change_assessments: Array<{ lighting_beat_id: string }>;
    };
    result.dramatic_change_assessments[0].lighting_beat_id = "LIGHT-BEAT-WRONG";
    lighting.result = JSON.stringify(result);

    expect(issueCodes(validateCrewFinalTask(input))).toContain("handoff_lighting_beat_coverage");
  });

  it("mechanically recovers unescaped dialogue quotes in the legacy image final envelope", () => {
    const input = graph(staticBrief("asset_design", ["production-designer"]));
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const prompt = '中文图像中人物说"停下"。';
    finalTask.result = JSON.stringify({
      schema: "final-prompt/v1",
      script_title: "夜航",
      first_actor: "林夏",
      prompt,
    }).replaceAll('\\"停下\\"', '"停下"');

    const result = validateCrewFinalTask(input);
    expect(result.ok).toBe(true);
    if (result.ok && result.value.finalPayload.schema === "final-prompt/v1") {
      expect(result.value.finalPayload.prompt).toContain('人物说"停下"');
    }
  });

  it("accepts an equivalent department-to-schema metadata mapping", () => {
    const input = graph();
    const finalTask = input.tasks.find((task) => task.id === input.finalTaskId);
    const run = finalTask?.runs?.[0];
    expect(run).toBeDefined();
    if (!run) return;
    run.metadata = {
      ...(run.metadata as Record<string, unknown>),
      handoff_schemas: {
        cinematographer: "cinematography-handoff/v2",
        gaffer: "lighting-handoff/v2",
      },
    };

    expect(validateCrewFinalTask(input)).toMatchObject({ ok: true, issues: [expect.objectContaining({ code: 'video_unit_target_duration', severity: 'warning' })] });
  });

  it("accepts the finalized root brief from trusted completion metadata", () => {
    const input = graph();
    const root = input.tasks.find((task) => task.id === "t_root");
    expect(root).toBeDefined();
    if (!root?.runs?.[0]) return;
    root.body = "stage: root_orchestration\n\n用户原始请求；brief 由根 worker 固化。";
    root.result = null;
    root.runs[0].metadata = { ...(root.runs[0].metadata as object), crew_brief: videoBrief() };

    expect(validateCrewFinalTask(input)).toMatchObject({ ok: true, issues: [expect.objectContaining({ code: 'video_unit_target_duration', severity: 'warning' })] });
  });

  it("reads a new v3 root brief from director-plan result without duplicating it in metadata", () => {
    const brief: CrewBriefContract = {
      schema: "crew-brief/v3",
      brief_id: "t_root",
      brief_hash: "brief-v1:t_root",
      task_kind: "video_prompt",
      format_mode: "single_continuous_take",
      performance_required: false,
      total_duration: 10,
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
    const input = graph(brief);
    const root = input.tasks.find((task) => task.id === "t_root")!;
    root.body = "stage: root_orchestration\nplan_gate: director-plan/v1";
    root.result = JSON.stringify({ schema: "director-plan/v1", brief });
    expect((root.runs?.[0]?.metadata as Record<string, unknown>).crew_brief).toBeUndefined();

    expect(validateCrewFinalTask(input)).toMatchObject({ ok: true, issues: [expect.objectContaining({ code: 'video_unit_target_duration', severity: 'warning' })] });
  });

  it("accepts a production-design-only image graph with no timeline", () => {
    const brief = staticBrief("image_generation", ["production-designer"]);
    expect(validateCrewFinalTask(graph(brief))).toMatchObject({ ok: true, issues: [] });
  });

  it("accepts a camera-only image edit routed to the only relevant department", () => {
    const brief = staticBrief("image_edit", ["cinematographer"]);
    expect(validateCrewFinalTask(graph(brief))).toMatchObject({ ok: true, issues: [] });
  });

  it("requires a real completed root card and exact root-to-department links", () => {
    const missingRoot = graph();
    missingRoot.tasks = missingRoot.tasks.filter((task) => task.id !== "t_root");
    expect(issueCodes(validateCrewFinalTask(missingRoot))).toContain("root_task_missing");

    const missingLink = graph();
    missingLink.tasks[0].parents = [];
    missingLink.links = missingLink.links.filter(
      (link) => !(link.parent_id === "t_root" && link.child_id === missingLink.tasks[0].id),
    );
    expect(issueCodes(validateCrewFinalTask(missingLink))).toContain("department_root_link");
  });

  it("rejects missing professional fields and untrusted completion evidence", () => {
    const incomplete = graph();
    const payload = JSON.parse(incomplete.tasks[0].result || "{}") as Record<string, unknown>;
    delete payload.optics;
    incomplete.tasks[0].result = JSON.stringify(payload);
    expect(issueCodes(validateCrewFinalTask(incomplete))).toContain("handoff_professional_field");

    const fakeCompletion = graph();
    fakeCompletion.tasks[0].runs = [];
    expect(issueCodes(validateCrewFinalTask(fakeCompletion))).toContain("completion_run_missing");
  });

  it("rejects a wrong handoff schema and a role that disagrees with its assignee", () => {
    const wrongSchema = graph();
    const schemaPayload = JSON.parse(wrongSchema.tasks[0].result || "{}") as Record<string, unknown>;
    schemaPayload.schema = "cinematography-handoff/v1";
    wrongSchema.tasks[0].result = JSON.stringify(schemaPayload);
    expect(issueCodes(validateCrewFinalTask(wrongSchema))).toContain("handoff_schema");

    const wrongRole = graph();
    const rolePayload = JSON.parse(wrongRole.tasks[1].result || "{}") as Record<string, unknown>;
    rolePayload.role = "cinematographer";
    wrongRole.tasks[1].result = JSON.stringify(rolePayload);
    expect(issueCodes(validateCrewFinalTask(wrongRole))).toContain("handoff_role");
  });

  it("rejects missing, extra, and duplicate parent roles", () => {
    const missing = graph();
    missing.links = missing.links.filter(
      (link) => !(link.child_id === missing.finalTaskId && link.parent_id === "t_parent_1"),
    );
    expect(issueCodes(validateCrewFinalTask(missing))).toContain("parent_role_set");

    const duplicate = graph();
    duplicate.tasks[1].assignee = "cinematographer";
    expect(issueCodes(validateCrewFinalTask(duplicate))).toEqual(
      expect.arrayContaining(["parent_assignee_duplicate", "parent_role_set"]),
    );

    const imageBrief = staticBrief("asset_design", ["production-designer"]);
    const image = graph(imageBrief);
    image.links.push({ parent_id: "t_extra", child_id: "t_final" });
    image.tasks.push({
      id: "t_extra",
      assignee: "gaffer",
      status: "done",
      result: handoff("gaffer", "t_extra", imageBrief),
    });
    expect(issueCodes(validateCrewFinalTask(image))).toContain("parent_role_set");
  });

  it("rejects a changed CUT id, changed CUT duration, and an inconsistent brief total", () => {
    const wrongCut = graph();
    const cutPayload = JSON.parse(wrongCut.tasks[0].result || "{}") as { cuts: { cut_id: string }[] };
    cutPayload.cuts[1].cut_id = "CUT_3";
    wrongCut.tasks[0].result = JSON.stringify(cutPayload);
    expect(issueCodes(validateCrewFinalTask(wrongCut))).toContain("handoff_cut_ids");

    const wrongDuration = graph();
    const durationPayload = JSON.parse(wrongDuration.tasks[1].result || "{}") as { cuts: { duration: string }[] };
    durationPayload.cuts[0].duration = "5s";
    wrongDuration.tasks[1].result = JSON.stringify(durationPayload);
    expect(issueCodes(validateCrewFinalTask(wrongDuration))).toContain("handoff_cut_duration");

    const badBrief = videoBrief();
    badBrief.total_duration = "11s";
    expect(issueCodes(validateCrewFinalTask(graph(badBrief)))).toContain("brief_duration_sum");
  });

  it("requires a revised department handoff even when the director writes a resolution", () => {
    const unresolved = graph();
    const parentPayload = JSON.parse(unresolved.tasks[0].result || "{}") as Record<string, unknown>;
    parentPayload.status = "needs_director_decision";
    parentPayload.director_decisions_needed = [{ decision_id: "camera-vs-light", question: "机位与光向冲突" }];
    unresolved.tasks[0].result = JSON.stringify(parentPayload);
    const parentMetadata = unresolved.tasks[0].runs?.at(-1)?.metadata as Record<string, unknown>;
    parentMetadata.status = "needs_director_decision";
    expect(issueCodes(validateCrewFinalTask(unresolved))).toContain("unresolved_director_decision");

    const metadata = unresolved.tasks.at(-1)?.runs?.at(-1)?.metadata as Record<string, unknown>;
    metadata.resolutions = { "camera-vs-light": "保留叙事机位，灯光改为同侧柔光。" };
    expect(issueCodes(validateCrewFinalTask(unresolved))).toContain("department_revision_required");
    expect(validateCrewFinalTask(unresolved).ok).toBe(false);
  });

  it("rejects non-bare handoffs and a final result with any extra key", () => {
    const fenced = graph();
    fenced.tasks[0].result = `\`\`\`json\n${fenced.tasks[0].result}\n\`\`\``;
    expect(issueCodes(validateCrewFinalTask(fenced))).toContain("handoff_json");

    const extraFinalKey = graph();
    const final = extraFinalKey.tasks.at(-1);
    const finalPayload = JSON.parse(final?.result || "{}") as Record<string, unknown>;
    finalPayload.language = "zh-CN";
    if (final) final.result = JSON.stringify(finalPayload);
    expect(issueCodes(validateCrewFinalTask(extraFinalKey))).toContain("video_result_schema");
  });

  it("reports only the missing brief contract instead of guessing a v1 result schema", () => {
    const input = graph();
    const final = input.tasks.find((task) => task.id === input.finalTaskId)!;
    const root = input.tasks.find((task) => task.id === "t_root")!;
    final.body = "stage: final_synthesis";
    root.body = "stage: root_orchestration";
    root.result = null;
    const codes = issueCodes(validateCrewFinalTask(input));
    expect(codes).toContain("brief_contract");
    expect(codes).not.toContain("final_result_keys");
    expect(codes).not.toContain("final_result_schema");
    expect(codes).not.toContain("final_prompt_empty");
  });

  it("rejects the retired crew-brief/v2 contract", () => {
    const input = graph();
    const root = input.tasks.find((task) => task.id === "t_root")!;
    const retired = { ...videoBrief(), schema: "crew-brief/v2" };
    root.body = JSON.stringify({ stage: "root_orchestration", crew_brief: retired });
    root.result = JSON.stringify(retired);

    expect(issueCodes(validateCrewFinalTask(input))).toContain("brief_contract");
  });

  it("requires non-empty Chinese prompt content", () => {
    const input = graph();
    const final = input.tasks.at(-1);
    const payload = JSON.parse(final?.result || "{}") as Record<string, unknown>;
    const variants = payload.variants as Record<string, Array<Record<string, unknown>>>;
    variants["30s"][0].prompt = "A cinematic dolly shot.";
    if (final) final.result = JSON.stringify(payload);
    expect(issueCodes(validateCrewFinalTask(input))).toEqual(expect.arrayContaining([expect.stringMatching(/^video_unit_prompt/)]));
  });

  it("requires the fixed Chinese video prompt sections with no preface", () => {
    const missing = graph();
    const missingFinal = missing.tasks.at(-1);
    const missingPayload = JSON.parse(missingFinal?.result || "{}") as Record<string, unknown>;
    const missingVariants = missingPayload.variants as Record<string, Array<Record<string, unknown>>>;
    missingVariants["30s"][0].prompt = validVideoPrompt.replace(/^- 镜头与景深.*\n/mu, "");
    if (missingFinal) missingFinal.result = JSON.stringify(missingPayload);
    expect(issueCodes(validateCrewFinalTask(missing))).toEqual(expect.arrayContaining([expect.stringMatching(/^video_unit_prompt/)]));

    const reordered = graph();
    const reorderedFinal = reordered.tasks.at(-1);
    const reorderedPayload = JSON.parse(reorderedFinal?.result || "{}") as Record<string, unknown>;
    const reorderedVariants = reorderedPayload.variants as Record<string, Array<Record<string, unknown>>>;
    reorderedVariants["30s"][0].prompt = validVideoPrompt
      .replace("剧情概述 / Scene Summary", "临时标题 / TEMP HEADING")
      .replace("当前有效参考素材 / ACTIVE REFERENCES", "剧情概述 / Scene Summary")
      .replace("临时标题 / TEMP HEADING", "当前有效参考素材 / ACTIVE REFERENCES");
    if (reorderedFinal) reorderedFinal.result = JSON.stringify(reorderedPayload);
    expect(issueCodes(validateCrewFinalTask(reordered))).toEqual(expect.arrayContaining([expect.stringMatching(/^video_unit_prompt/)]));

    const prefaced = graph();
    const prefacedFinal = prefaced.tasks.at(-1);
    const prefacedPayload = JSON.parse(prefacedFinal?.result || "{}") as Record<string, unknown>;
    const prefacedVariants = prefacedPayload.variants as Record<string, Array<Record<string, unknown>>>;
    prefacedVariants["30s"][0].prompt = `这是导演说明。\n${validVideoPrompt}`;
    if (prefacedFinal) prefacedFinal.result = JSON.stringify(prefacedPayload);
    expect(issueCodes(validateCrewFinalTask(prefaced))).toEqual(expect.arrayContaining([expect.stringMatching(/^video_unit_prompt/)]));
  });
});
