import { describe, expect, it } from "vitest";

import type { CrewBriefV3Contract, CrewContractIssue } from "./crewContractTypes";
import { normalizeDirectorBriefV3Parts, normalizeDirectorNumeric, validateDirectorBriefV3 } from "./directorPlanContract";

function brief(simultaneous = true): CrewBriefV3Contract {
  const total = simultaneous ? 3 : 5;
  const coverage = simultaneous ? [
    { coverage_id: "C1", start_seconds: 0, end_seconds: 2, visual_subjects: ["乙"], audible_speaker: "甲", must_see: ["R"], must_hear: ["D"] },
    { coverage_id: "C2", start_seconds: 2, end_seconds: 3, visual_subjects: ["乙"], audible_speaker: "甲", must_see: [], must_hear: ["D"] },
  ] : [
    { coverage_id: "C1", start_seconds: 0, end_seconds: 3, visual_subjects: ["甲"], audible_speaker: "甲", must_see: [], must_hear: ["D"] },
    { coverage_id: "C2", start_seconds: 3, end_seconds: 5, visual_subjects: ["乙"], audible_speaker: "", must_see: ["R"], must_hear: [] },
  ];
  return {
    schema: "crew-brief/v3",
    brief_id: "root",
    brief_hash: "brief-v1:root",
    task_kind: "video_prompt",
    format_mode: "controlled_multi_shot_sequence",
    performance_required: true,
    acting_direction: {
      schema: "acting-direction-handoff/v2",
      status: "complete",
      not_applicable_reason: "",
      characters: ["甲", "乙"].map((name) => ({
        name,
        master_profile: `${name}长期以克制的身体重心隐藏压力，呼吸、步态、眼神和说话节奏都保持稳定身份；受到对方直接逼问时，平静面具会短暂裂开，随后用手上动作重新取得控制。他在陌生空间总会先确认出口，面对沉默则放慢语速，并把真正的软弱藏在礼貌停顿之后。`,
        scene_objective: name === "甲" ? "让乙承认自己迟到的真实原因" : "让甲停止追问并接受表面解释",
        obstacle_stakes: "对方不肯让步，失败会暴露两人的信任裂缝",
        strategy_and_visible_beats: ["先维持平静并观察对方", "旧策略失败后移开目光再重新锁定对方"],
        subtext: "嘴上保持平静，身体却泄露对答案的恐惧",
        body_breath_business: "低重心站立，以呼吸和手中物件控制停顿",
        eye_life_listening: "听到关键字前眼睛先移向对方，保持自然眨眼和微扫视",
        voice_identity: name === "甲" ? "固定低沉、克制的城市口音" : "",
        spatial_relationship: "两人保持一米距离，地位随目光回避发生变化",
        state_inertia: "被触发后的呼吸和目光迟疑延续到下一节拍",
      })),
      ensemble_reaction_chain: ["甲先停住呼吸，乙半拍后移开目光"],
      timing_constraints: ["乙的反应在甲尾句结束前开始"],
      performance_scale_score: 4,
      quality_check_passed: true,
      risks: [],
    },
    total_duration: total,
    required_departments: ["cinematographer", "gaffer", "production-designer"],
    performance_blocks: [
      {
        block_id: "D", kind: "dialogue", start_seconds: 0, end_seconds: 3,
        participants: ["甲"], audible_speaker: "甲", text: "你终于来了。",
        timing_unit: "han_characters", spoken_units: 5, units_per_second: 2, performance_padding_seconds: 0,
      },
      { block_id: "R", kind: "listener_reaction", start_seconds: simultaneous ? 0 : 3, end_seconds: simultaneous ? 2 : 5, participants: ["乙"], audible_speaker: "", text: "乙在尾句结束前收紧呼吸，先移开目光，再缓慢重新看向甲。" },
    ],
    coverage_plan: coverage,
    director_shot_plan: [{
      shot_id: "SHOT", start_seconds: 0, end_seconds: total, coverage_ids: ["C1", "C2"],
      emotional_pressure: "甲压住急切，乙的迟疑从目光中泄露",
      audience_effect: "让观众先感到等待，再接住乙的反应",
      visible_beat_change: "乙在尾句前移开目光，随后重新看向甲",
      camera_design_request: "design_movement_from_emotion",
      must_see_requirements: [{
        requirement_id: "VIS-1", time_range: "0–2s", subject: "乙",
        dramatic_information: "乙已经听懂甲真正的质问",
        observable_evidence: "乙在尾句结束前收紧呼吸并移开目光",
        required_readability: "eye_detail",
      }],
    }],
    lighting_beats: [{
      lighting_beat_id: "LIGHT-1", time_range: "0–2s",
      dramatic_event: "乙提前听懂甲的质问", dramatic_purpose: "判断稳定光线还是有动机光变更能保护反应",
    }],
    cut_plan: simultaneous ? [
      { cut_id: "CUT", duration: 3, audible_speaker: "甲", director_shot_id: "SHOT", segment_index: 1, segment_count: 1 },
    ] : [
      { cut_id: "CUT-A", duration: 3, audible_speaker: "甲", director_shot_id: "SHOT", segment_index: 1, segment_count: 2 },
      { cut_id: "CUT-B", duration: 2, audible_speaker: "", director_shot_id: "SHOT", segment_index: 2, segment_count: 2 },
    ],
  };
}

function issuesFor(value: CrewBriefV3Contract): CrewContractIssue[] {
  const issues: CrewContractIssue[] = [];
  validateDirectorBriefV3(value, issues, "final");
  return issues;
}

describe("director plan contract", () => {
  it("pinpoints the invalid acting field instead of requesting both profiles again", () => {
    const value = brief();
    value.acting_direction!.characters[0].strategy_and_visible_beats = ["一", "二", "三", "四", "五"];
    value.acting_direction!.characters[1].eye_life_listening = "";
    const issues: CrewContractIssue[] = [];
    validateDirectorBriefV3(value, issues, "root");
    const profiles = issues.filter(issue => issue.code === "acting_character_profile");
    expect(profiles).toHaveLength(2);
    expect(profiles[0]).toMatchObject({path:"brief.acting_direction.characters[0].strategy_and_visible_beats"});
    expect(profiles[0].message).toContain("当前5项");
    expect(profiles[0].message).toContain("保留所有已有表演动作");
    expect(profiles[1]).toMatchObject({path:"brief.acting_direction.characters[1].eye_life_listening"});
  });

  it("canonicalizes Chinese second suffix and v3 timeline scalars", () => {
    expect(normalizeDirectorNumeric("10秒", true)).toBe(10);
    expect(normalizeDirectorNumeric("10s", true)).toBe(10);
    const normalized = normalizeDirectorBriefV3Parts({
      performance_blocks: [{ block_id: "B", kind: "hold", start_seconds: "0秒", end_seconds: "10S", participants: ["甲"], audible_speaker: "" }],
      coverage_plan: [{ coverage_id: "C", start_seconds: "0 s", end_seconds: "10 seconds", visual_subjects: ["甲"], audible_speaker: "", must_see: ["B"], must_hear: [] }],
      director_shot_plan: [{
        shot_id: "S", start_seconds: "00:00", end_seconds: "１０秒", coverage_ids: ["C"],
        emotional_pressure: "人物压住动作", audience_effect: "等待",
        visible_beat_change: "目光改变", camera_design_request: "design_movement_from_emotion",
        must_see_requirements: [],
      }],
      lighting_beats: [],
    });
    expect(normalized?.performance_blocks[0]).toMatchObject({ start_seconds: 0, end_seconds: 10 });
    expect(normalized?.coverage_plan[0]).toMatchObject({ start_seconds: 0, end_seconds: 10 });
    expect(normalized?.director_shot_plan[0]).toMatchObject({ start_seconds: 0, end_seconds: 10 });
  });

  it("counts simultaneous 3s dialogue and 2s listener reaction as 3s", () => {
    expect(issuesFor(brief(true))).toEqual([]);
  });

  it("counts sequential 3s dialogue and 2s reaction as 5s", () => {
    expect(issuesFor(brief(false))).toEqual([]);
  });

  it("names an unsupported performance kind without unknown-block cascades", () => {
    const value = brief(false);
    value.performance_blocks[1].kind = "action" as CrewBriefV3Contract["performance_blocks"][number]["kind"];
    const issues = issuesFor(value);
    expect(issues.find(issue => issue.code === "performance_kind")).toMatchObject({
      path: "brief.performance_blocks[1].kind",
      message: expect.stringContaining('kind="action"'),
    });
    expect(issues.some(issue => issue.code === "coverage_block")).toBe(false);
  });

  it("accepts disembodied narration and environmental movement without inventing actors", () => {
    const value = brief(true);
    value.performance_blocks[0].participants = [];
    value.performance_blocks[0].audible_speaker = "旁白（OV）";
    value.performance_blocks[1].kind = "movement";
    value.performance_blocks[1].participants = [];
    value.performance_blocks[1].text = "雪原上破损的攻城塔逐渐被飞雪掩住，木片仍在风中晃动。";
    const issues = issuesFor(value);
    expect(issues.filter(issue => ["performance_block", "performance_dialogue", "performance_voice_identity"].includes(issue.code))).toEqual([]);
  });

  it("pinpoints a missing performer for acting rather than rejecting the whole block", () => {
    const value = brief(true);
    value.performance_blocks[1].kind = "acting";
    value.performance_blocks[1].participants = [];
    expect(issuesFor(value)).toContainEqual(expect.objectContaining({
      code: "performance_block", path: "brief.performance_blocks[1].participants",
      message: expect.stringContaining("须有实际表演者"),
    }));
  });

  it("shows the exact interval when coverage spans sequential performance blocks", () => {
    const value = brief(false);
    value.coverage_plan = [{ coverage_id: "C", start_seconds: 0, end_seconds: 5,
      visual_subjects: ["甲", "乙"], audible_speaker: "甲", must_see: ["R"], must_hear: ["D"] }];
    value.director_shot_plan[0].coverage_ids = ["C"];
    expect(issuesFor(value).find(issue => issue.code === "coverage_interval")?.message)
      .toContain("覆盖段 0–5 秒越出 R 的 3–5 秒");
  });

  it("reports the declared and actual Han-character counts", () => {
    const value = brief(true);
    value.performance_blocks[0].text = "他不会来啦";
    value.performance_blocks[0].spoken_units = 6;
    const issue = issuesFor(value).find((item) => item.code === "performance_dialogue_text_count");
    expect(issue?.message).toBe("申报 6，但文本实际包含 5个汉字");
  });

  it("accepts a matching five-Han-character dialogue interval", () => {
    const value = brief(true);
    value.performance_blocks[0].text = "他不会来啦";
    value.performance_blocks[0].spoken_units = 5;
    expect(issuesFor(value)).toEqual([]);
  });

  it("requires the listener to be visible during must-see reaction coverage", () => {
    const value = brief(true);
    value.coverage_plan[0].visual_subjects = ["甲"];
    expect(issuesFor(value).map((issue) => issue.code)).toContain("coverage_visible_subject");
  });

  it("allows speaker bookkeeping inside an uninterrupted reaction when one prompt holds the full performance", () => {
    const value = brief(false);
    value.acting_direction!.characters[1].voice_identity = "固定清亮、压低音量的城市口音";
    value.performance_blocks[1].start_seconds = 0;
    value.performance_blocks[1].cut_forbidden = true;
    value.performance_blocks.push({
      block_id: "D2", kind: "dialogue", start_seconds: 3, end_seconds: 5, participants: ["乙"],
      audible_speaker: "乙", text: "别问了。", timing_unit: "han_characters", spoken_units: 3,
      units_per_second: 2, performance_padding_seconds: 0,
    });
    value.coverage_plan[0].visual_subjects = ["乙"];
    value.coverage_plan[0].must_see = ["R"];
    value.coverage_plan[1].audible_speaker = "乙";
    value.coverage_plan[1].must_hear = ["D2"];
    value.cut_plan[1].audible_speaker = "乙";
    expect(issuesFor(value)).toEqual([]);
  });

  it("still rejects an actual director shot change inside a protected reaction", () => {
    const value = brief(true);
    value.performance_blocks[1].end_seconds = 3;
    value.performance_blocks[1].cut_forbidden = true;
    value.coverage_plan[1].must_see = ["R"];
    const first = value.director_shot_plan[0];
    first.end_seconds = 2;
    first.coverage_ids = ["C1"];
    value.director_shot_plan.push({ ...first, shot_id: "SHOT2", start_seconds: 2, end_seconds: 3, coverage_ids: ["C2"], must_see_requirements: [] });
    value.cut_plan = [
      { cut_id: "A", duration: 2, audible_speaker: "甲", director_shot_id: "SHOT", segment_index: 1, segment_count: 1 },
      { cut_id: "B", duration: 1, audible_speaker: "甲", director_shot_id: "SHOT2", segment_index: 1, segment_count: 1 },
    ];
    expect(issuesFor(value).map(issue => issue.code)).toContain("forbidden_cut");
  });

  it("rejects a protected performance that no 30-second generation partition can hold", () => {
    const value = brief(true);
    value.total_duration = 31;
    value.performance_blocks = [{ block_id: "M", kind: "movement", start_seconds: 0, end_seconds: 31, participants: ["甲"], audible_speaker: "", text: "甲持续顶住阻力向前移动，重心逐步下沉但动作从不中断。", cut_forbidden: true }];
    value.coverage_plan = [{ coverage_id: "C", start_seconds: 0, end_seconds: 31, visual_subjects: ["甲"], audible_speaker: "", must_see: ["M"], must_hear: [] }];
    value.director_shot_plan = [{
      shot_id: "SHOT", start_seconds: 0, end_seconds: 31, coverage_ids: ["C"],
      emotional_pressure: "动作承受持续阻力", audience_effect: "不可中断的压迫",
      visible_beat_change: "重心下沉但动作不停", camera_design_request: "design_movement_from_emotion",
      must_see_requirements: [{
        requirement_id: "VIS-M", time_range: "0–31s", subject: "甲",
        dramatic_information: "甲在阻力下仍不停止", observable_evidence: "重心持续下沉但移动不中断",
        required_readability: "full_body_action",
      }],
    }];
    value.cut_plan = [
      { cut_id: "A", duration: 16, audible_speaker: "", director_shot_id: "SHOT", segment_index: 1, segment_count: 2 },
      { cut_id: "B", duration: 15, audible_speaker: "", director_shot_id: "SHOT", segment_index: 2, segment_count: 2 },
    ];
    expect(issuesFor(value).map((issue) => issue.code)).toContain("generation_partition_unavailable");
  });

  it("keeps adjacent protected acting beats together across a 30-second unit boundary", () => {
    const value = brief(true);
    value.total_duration = 36;
    value.performance_blocks = [
      { block_id: "A", kind: "acting", start_seconds: 0, end_seconds: 20, participants: ["甲"], audible_speaker: "", text: "甲看见照片后慢慢露出真诚笑意，直到笑声被截住。", cut_forbidden: true },
      { block_id: "B", kind: "acting", start_seconds: 20, end_seconds: 36, participants: ["甲"], audible_speaker: "", text: "甲仍带残笑，泪水涌出，最后把照片贴在胸口。", cut_forbidden: true },
    ];
    value.coverage_plan = [
      { coverage_id: "C1", start_seconds: 0, end_seconds: 20, visual_subjects: ["甲"], audible_speaker: "", must_see: ["A"], must_hear: [] },
      { coverage_id: "C2", start_seconds: 20, end_seconds: 36, visual_subjects: ["甲"], audible_speaker: "", must_see: ["B"], must_hear: [] },
    ];
    value.director_shot_plan[0].end_seconds = 36;
    value.cut_plan = [
      { cut_id: "CUT-A", duration: 20, audible_speaker: "", director_shot_id: "SHOT", segment_index: 1, segment_count: 2 },
      { cut_id: "CUT-B", duration: 16, audible_speaker: "", director_shot_id: "SHOT", segment_index: 2, segment_count: 2 },
    ];
    expect(issuesFor(value).map(issue => issue.code)).toContain("generation_partition_unavailable");
  });

  it("allows an explicit person-free video without fabricated performance blocks", () => {
    const value = brief(true);
    value.performance_required = false;
    value.acting_direction = undefined;
    value.performance_blocks = [];
    value.coverage_plan = [{
      coverage_id: "C1", start_seconds: 0, end_seconds: 3, visual_subjects: ["环境"],
      audible_speaker: "", must_see: [], must_hear: [],
    }];
    value.director_shot_plan = [{
      shot_id: "SHOT", start_seconds: 0, end_seconds: 3, coverage_ids: ["C1"],
      emotional_pressure: "空环境中的静止等待", audience_effect: "安静悬念",
      visible_beat_change: "远处门影略过", camera_design_request: "design_movement_from_emotion",
      must_see_requirements: [],
    }];
    value.cut_plan = [{
      cut_id: "CUT", duration: 3, audible_speaker: "", director_shot_id: "SHOT", segment_index: 1, segment_count: 1,
    }];
    expect(issuesFor(value)).toEqual([]);
  });
});
