import type { CrewBriefV3Contract, CrewContractIssue } from "./crewContractTypes";
import { normalizeCrewSeconds } from "./crewValueNormalization";
import { planVideoUnitPartitions } from "./videoUnitPlanning";
import { isNarrationVoice } from "./blockingParticipants";

const PERFORMANCE_KINDS = new Set(["dialogue", "acting", "listener_reaction", "movement", "hold"]);
const PERFORMANCE_READABILITY = new Set(["relationship", "full_body_action", "posture", "gesture_prop", "facial_expression", "eye_detail"]);

function integer(value: unknown, minimum = 0): number | null {
  return Number.isInteger(value) && (value as number) >= minimum ? value as number : null;
}

export function normalizeDirectorNumeric(value: unknown, allowSecondSuffix = false): unknown {
  if (allowSecondSuffix) return normalizeCrewSeconds(value);
  if (typeof value !== "string") return value;
  const source = value.trim();
  const pattern = allowSecondSuffix
    ? /^[-+]?\d+(?:\.\d+)?(?:\s*(?:s|秒))?$/i
    : /^[-+]?\d+(?:\.\d+)?$/;
  if (!pattern.test(source)) return value;
  const number = Number(source.replace(/\s*(?:s|秒)\s*$/i, ""));
  return Number.isFinite(number) ? number : value;
}

function add(issues: CrewContractIssue[], code: string, path: string, message: string, taskId: string): void {
  issues.push({ code, path, message, taskId });
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function strings(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) return null;
  return value.map((item) => String(item).trim());
}

export function normalizeDirectorBriefV3Parts(source: Record<string, unknown>): Pick<
  CrewBriefV3Contract,
  "acting_direction" | "performance_blocks" | "coverage_plan" | "director_shot_plan" | "lighting_beats"
> | null {
  const isCreativeOrDeliveryFirst = source.delivery_policy === 'delivery-first/v1' || source.creative_workflow === 'director-acting-dp/v1';
  const perfBlocksRaw = Array.isArray(source.performance_blocks) ? source.performance_blocks : (isCreativeOrDeliveryFirst ? [] : null);
  const covPlanRaw = Array.isArray(source.coverage_plan) ? source.coverage_plan : (isCreativeOrDeliveryFirst ? [] : null);
  const dirShotPlanRaw = Array.isArray(source.director_shot_plan) ? source.director_shot_plan : (isCreativeOrDeliveryFirst ? [] : null);
  const lightBeatsRaw = Array.isArray(source.lighting_beats) ? source.lighting_beats : (isCreativeOrDeliveryFirst ? [] : null);
  if (!perfBlocksRaw || !covPlanRaw || !dirShotPlanRaw || !lightBeatsRaw) return null;
  const actingSource = record(source.acting_direction) ? source.acting_direction : null;
  const actingCharacters = actingSource && Array.isArray(actingSource.characters)
    ? actingSource.characters.map((item) => record(item) ? {
        name: String(item.name || "").trim(),
        master_profile: String(item.master_profile || "").trim(),
        scene_objective: String(item.scene_objective || "").trim(),
        obstacle_stakes: String(item.obstacle_stakes || "").trim(),
        strategy_and_visible_beats: strings(item.strategy_and_visible_beats) ?? [],
        subtext: String(item.subtext || "").trim(),
        body_breath_business: String(item.body_breath_business || "").trim(),
        eye_life_listening: String(item.eye_life_listening || "").trim(),
        voice_identity: String(item.voice_identity || "").trim(),
        spatial_relationship: String(item.spatial_relationship || "").trim(),
        state_inertia: String(item.state_inertia || "").trim(),
      } : null)
    : [];
  const actingDirection = actingSource && actingCharacters.every(Boolean) ? {
    schema: String(actingSource.schema || "").trim(),
    status: String(actingSource.status || "").trim(),
    not_applicable_reason: String(actingSource.not_applicable_reason || "").trim(),
    characters: actingCharacters,
    ensemble_reaction_chain: strings(actingSource.ensemble_reaction_chain) ?? [],
    timing_constraints: strings(actingSource.timing_constraints) ?? [],
    performance_scale_score: normalizeDirectorNumeric(actingSource.performance_scale_score),
    quality_check_passed: actingSource.quality_check_passed === true,
    risks: strings(actingSource.risks) ?? [],
  } : undefined;
  const performanceBlocks = perfBlocksRaw.map((item) => record(item) ? {
    ...(typeof item.cut_id === 'string' ? { cut_id: item.cut_id } : {}),
    block_id: String(item.block_id || "").trim(),
    kind: String(item.kind || "").trim(),
    start_seconds: normalizeCrewSeconds(item.start_seconds),
    end_seconds: normalizeCrewSeconds(item.end_seconds),
    participants: strings(item.participants) ?? [],
    audible_speaker: String(item.audible_speaker || "").trim(),
    ...(item.text !== undefined ? { text: String(item.text || "").trim() } : {}),
    ...(item.timing_unit !== undefined ? { timing_unit: String(item.timing_unit || "").trim() } : {}),
    ...(item.spoken_units !== undefined ? { spoken_units: normalizeDirectorNumeric(item.spoken_units) } : {}),
    ...(item.units_per_second !== undefined ? { units_per_second: normalizeDirectorNumeric(item.units_per_second) } : {}),
    ...(item.performance_padding_seconds !== undefined ? { performance_padding_seconds: normalizeCrewSeconds(item.performance_padding_seconds) } : {}),
    ...(item.cut_forbidden === true ? { cut_forbidden: true } : {}),
  } : null);
  const coveragePlan = covPlanRaw.map((item) => record(item) ? {
    coverage_id: String(item.coverage_id || "").trim(), start_seconds: normalizeCrewSeconds(item.start_seconds), end_seconds: normalizeCrewSeconds(item.end_seconds),
    visual_subjects: strings(item.visual_subjects) ?? [], audible_speaker: String(item.audible_speaker || "").trim(),
    must_see: strings(item.must_see) ?? [], must_hear: strings(item.must_hear) ?? [],
  } : null);
  const directorShots = dirShotPlanRaw.map((item) => record(item) ? {
    shot_id: String(item.shot_id || "").trim(), start_seconds: normalizeCrewSeconds(item.start_seconds), end_seconds: normalizeCrewSeconds(item.end_seconds),
    coverage_ids: strings(item.coverage_ids) ?? [],
    emotional_pressure: String(item.emotional_pressure || "").trim(),
    audience_effect: String(item.audience_effect || "").trim(),
    visible_beat_change: String(item.visible_beat_change || "").trim(),
    camera_design_request: String(item.camera_design_request || "").trim(),
    must_see_requirements: Array.isArray(item.must_see_requirements) ? item.must_see_requirements.map((requirement) => record(requirement) ? {
      requirement_id: String(requirement.requirement_id || "").trim(),
      time_range: String(requirement.time_range || "").trim(),
      subject: String(requirement.subject || "").trim(),
      dramatic_information: String(requirement.dramatic_information || "").trim(),
      observable_evidence: String(requirement.observable_evidence || "").trim(),
      required_readability: String(requirement.required_readability || "").trim(),
    } : null) : [],
  } : null);
  const lightingBeats = lightBeatsRaw.map((item) => record(item) ? {
    lighting_beat_id: String(item.lighting_beat_id || "").trim(),
    time_range: String(item.time_range || "").trim(),
    dramatic_event: String(item.dramatic_event || "").trim(),
    dramatic_purpose: String(item.dramatic_purpose || "").trim(),
  } : null);
  if (performanceBlocks.some((item) => !item) || coveragePlan.some((item) => !item)
    || directorShots.some((item) => !item || item.must_see_requirements.some((requirement) => !requirement))
    || lightingBeats.some((item) => !item)) return null;
  return {
    ...(actingDirection ? { acting_direction: actingDirection as CrewBriefV3Contract["acting_direction"] } : {}),
    performance_blocks: performanceBlocks as CrewBriefV3Contract["performance_blocks"],
    coverage_plan: coveragePlan as CrewBriefV3Contract["coverage_plan"],
    director_shot_plan: directorShots as CrewBriefV3Contract["director_shot_plan"],
    lighting_beats: lightingBeats as CrewBriefV3Contract["lighting_beats"],
  };
}

/** Second hard gate: revalidate the locked performance/coverage/shot timeline before export. */
export function validateDirectorBriefV3(
  brief: CrewBriefV3Contract,
  issues: CrewContractIssue[],
  taskId: string,
): void {
  const total = integer(brief.total_duration, 1);
  if (brief.task_kind !== "video_prompt" || total === null) {
    add(issues, "director_plan_identity", "brief", "V3 视频导演计划必须具有正整数时长", taskId);
    return;
  }
  if (typeof brief.performance_required !== "boolean") {
    add(issues, "performance_required", "brief.performance_required", "v3 视频必须明确是否需要人物表演", taskId);
  }
  const actingCharacters = new Map<string, NonNullable<CrewBriefV3Contract["acting_direction"]>["characters"][number]>();
  if (brief.performance_required) {
    const acting = brief.acting_direction;
    if (!acting || acting.schema !== "acting-direction-handoff/v2" || acting.status !== "complete") {
      add(issues, "acting_direction_contract", "brief.acting_direction", "需要人物表演时必须保存完整 acting-direction-handoff/v2", taskId);
    } else {
      if (!acting.characters.length || acting.performance_scale_score < 4 || acting.performance_scale_score > 5 || !acting.quality_check_passed) {
        add(issues, "acting_direction_quality", "brief.acting_direction", "表演交接必须包含人物，并通过原版 4+ 表演评分与发送前检查", taskId);
      }
      acting.characters.forEach((character, index) => {
        const path = `brief.acting_direction.characters[${index}]`;
        const required = ["name", "master_profile", "scene_objective", "obstacle_stakes", "subtext",
          "body_breath_business", "eye_life_listening", "spatial_relationship", "state_inertia"] as const;
        for (const field of required) {
          if (!character[field].trim()) add(issues, "acting_character_profile", `${path}.${field}`, `${field} 不能为空；只补齐该字段，保留已写内容`, taskId);
        }
        if (character.master_profile.trim() && character.master_profile.trim().length < 80) {
          add(issues, "acting_character_profile", `${path}.master_profile`, `人物主档至少80字符，当前${character.master_profile.trim().length}字符`, taskId);
        }
        const beats = character.strategy_and_visible_beats;
        if (beats.length < 2 || beats.length > 4) {
          add(issues, "acting_character_profile", `${path}.strategy_and_visible_beats`, `策略分组应为2–4项，当前${beats.length}项；合并或补足策略分组，保留所有已有表演动作与时序`, taskId);
        }
        beats.forEach((beat, beatIndex) => {
          if (!beat.trim()) add(issues, "acting_character_profile", `${path}.strategy_and_visible_beats[${beatIndex}]`, "策略节拍不能为空", taskId);
        });
        if (actingCharacters.has(character.name)) {
          add(issues, "acting_character_profile", `${path}.name`, "人物姓名重复，须与本场唯一人物对应", taskId);
        }
        actingCharacters.set(character.name, character);
      });
      if (acting.characters.length > 1 && acting.ensemble_reaction_chain.length === 0) {
        add(issues, "acting_ensemble_chain", "brief.acting_direction.ensemble_reaction_chain", "多人表演必须明确错峰的群戏反应链", taskId);
      }
    }
  }
  if (!brief.performance_required && brief.acting_direction
    && (brief.acting_direction.status !== "not_applicable" || !brief.acting_direction.not_applicable_reason.trim())) {
    add(issues, "acting_direction_not_applicable", "brief.acting_direction", "无人物表演时，若提供表演交接则必须明确 not_applicable 及理由", taskId);
  }
  if (!brief.lighting_beats.length) {
    add(issues, "lighting_beats_empty", "brief.lighting_beats", "每个视频导演计划至少提出一个戏眼光变判断问题", taskId);
  }
  const lightingBeatIds = new Set<string>();
  brief.lighting_beats.forEach((beat, index) => {
    if (!beat.lighting_beat_id || lightingBeatIds.has(beat.lighting_beat_id) || !beat.time_range
      || !beat.dramatic_event || !beat.dramatic_purpose) {
      add(issues, "lighting_beat", `brief.lighting_beats[${index}]`, "戏眼光变问题必须有唯一 id、时段、戏剧事件和目的", taskId);
    }
    lightingBeatIds.add(beat.lighting_beat_id);
  });
  if ((brief.performance_required && !brief.performance_blocks.length)
    || !brief.coverage_plan.length || !brief.director_shot_plan.length || !brief.cut_plan.length) {
    add(issues, "director_plan_empty", "brief", "表演时间块、覆盖、导演镜头和技术 CUT 均不得为空", taskId);
  }

  const blocks = new Map<string, CrewBriefV3Contract["performance_blocks"][number]>();
  brief.performance_blocks.forEach((block, index) => {
    const start = integer(block.start_seconds);
    const end = integer(block.end_seconds, 1);
    const path = `brief.performance_blocks[${index}]`;
    if (!block.block_id || blocks.has(block.block_id)) {
      add(issues, "performance_block", `${path}.block_id`, `block_id 必须非空且唯一，当前为 ${JSON.stringify(block.block_id)}`, taskId);
      return;
    }
    if (start === null || end === null || start >= end || end > total) {
      add(issues, "performance_block", path,
        `表演块 ${block.block_id} 时间 ${String(block.start_seconds)}–${String(block.end_seconds)} 秒无效；须在 0–${total} 秒内且起点小于终点`, taskId);
      return;
    }
    const audioOnly = block.kind === "dialogue" && (isNarrationVoice(block.audible_speaker)
      || (Array.isArray(brief.audio_only_speakers) && brief.audio_only_speakers.includes(block.audible_speaker)));
    if (!block.participants.length && !audioOnly && block.kind !== "movement" && block.kind !== "hold") {
      add(issues, "performance_block", `${path}.participants`,
        `${block.block_id} 的 ${block.kind} 须有实际表演者；纯旁白可留空，环境运动或空镜应使用 movement/hold`, taskId);
    }
    if (!PERFORMANCE_KINDS.has(block.kind)) {
      add(issues, "performance_kind", `${path}.kind`,
        `kind=${JSON.stringify(block.kind)} 无效；只能是 ${[...PERFORMANCE_KINDS].join("、")}`, taskId);
      // Keep a valid identity in the map so coverage errors do not bury the
      // actual enum mistake under "unknown block" cascades.
      blocks.set(block.block_id, block);
      return;
    }
    if (block.kind === "dialogue") {
      if (!block.text?.trim() || !block.audible_speaker || (!audioOnly && block.participants.length > 0 && !block.participants.includes(block.audible_speaker))) {
        add(issues, "performance_dialogue", path,
          `对白块须有原文；说话人 ${JSON.stringify(block.audible_speaker)} 应属于 participants=${JSON.stringify(block.participants)}，纯旁白可在镜外发声`, taskId);
      }
      const hanCount = [...(block.text || "")].filter((character) => /[\p{Script=Han}]/u.test(character)).length;
      const wordCount = (block.text || "").match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)?/g)?.length ?? 0;
      const spokenUnits = Number(block.spoken_units);
      const rate = Number(block.units_per_second);
      const padding = Number(block.performance_padding_seconds);
      const supportedUnit = new Set(["han_characters", "words", "timed_source_seconds"]).has(String(block.timing_unit));
      if (!supportedUnit) {
        add(issues, "performance_dialogue_timing_unit", `${path}.timing_unit`, "计时单位必须是 han_characters、words 或 timed_source_seconds", taskId);
      }
      if (!Number.isFinite(spokenUnits) || spokenUnits <= 0) {
        add(issues, "performance_dialogue_spoken_units", `${path}.spoken_units`, "spoken_units 必须是正有限数", taskId);
      }
      if (!Number.isFinite(rate) || rate <= 0) {
        add(issues, "performance_dialogue_rate", `${path}.units_per_second`, "units_per_second 必须是正有限数", taskId);
      }
      if (!Number.isFinite(padding) || padding < 0) {
        add(issues, "performance_dialogue_padding", `${path}.performance_padding_seconds`, "performance_padding_seconds 必须是非负有限数", taskId);
      }
      const expectedUnits = block.timing_unit === "han_characters" ? hanCount : wordCount;
      if ((block.timing_unit === "han_characters" || block.timing_unit === "words")
        && Number.isFinite(spokenUnits) && spokenUnits > 0 && spokenUnits !== expectedUnits) {
        const label = block.timing_unit === "han_characters" ? "个汉字" : "个单词";
        add(issues, "performance_dialogue_text_count", `${path}.spoken_units`, `申报 ${spokenUnits}，但文本实际包含 ${expectedUnits}${label}`, taskId);
      }
      if (Number.isFinite(spokenUnits) && spokenUnits > 0 && Number.isFinite(rate) && rate > 0
        && Number.isFinite(padding) && padding >= 0 && end !== null && start !== null) {
        const expectedDuration = Math.ceil(spokenUnits / rate + padding);
        const actualDuration = end - start;
        if (actualDuration !== expectedDuration) {
          add(issues, "performance_dialogue_interval", path, `区间为 ${actualDuration} 秒，但按 ceil(spoken_units / units_per_second + performance_padding_seconds) 应为 ${expectedDuration} 秒`, taskId);
        }
      }
    } else {
      if (block.audible_speaker) {
        add(issues, "performance_speaker", `brief.performance_blocks[${index}]`, "非对白表演块不得声明说话人", taskId);
      }
      if (!block.text?.trim() || block.text.trim().length < 8) {
        add(issues, "performance_observable_behavior", `brief.performance_blocks[${index}].text`, "非对白表演块必须写可观察、可拍摄的具体行为", taskId);
      }
    }
    if (brief.performance_required) {
      const unknown = block.participants.filter((participant) => !actingCharacters.has(participant));
      if (unknown.length) {
        add(issues, "performance_character_profile", `brief.performance_blocks[${index}].participants`, `表演人物缺少主档：${unknown.join("、")}`, taskId);
      }
      if (block.kind === "dialogue" && block.audible_speaker && !audioOnly
        && !actingCharacters.get(block.audible_speaker)?.voice_identity.trim()) {
        add(issues, "performance_voice_identity", `brief.performance_blocks[${index}].audible_speaker`, "说话人物必须有固定 Voice 身份", taskId);
      }
    }
    blocks.set(block.block_id, block);
  });

  const coverageIds = new Set<string>();
  const intervals = new Map<string, Array<[number, number]>>();
  const invalidCoverageRefs = new Set<string>();
  let cursor = 0;
  brief.coverage_plan.forEach((item, index) => {
    const start = integer(item.start_seconds);
    const end = integer(item.end_seconds, 1);
    if (!item.coverage_id || coverageIds.has(item.coverage_id) || start !== cursor || end === null || start === null
      || start >= end || end > total || item.visual_subjects.length === 0) {
      add(issues, "coverage_timeline", `brief.coverage_plan[${index}]`, "覆盖计划必须以可见主体连续铺满时间线", taskId);
      return;
    }
    const referenced = [...item.must_see, ...item.must_hear];
    for (const blockId of referenced) {
      const block = blocks.get(blockId);
      if (!block) {
        add(issues, "coverage_block", `brief.coverage_plan[${index}]`, `引用了不存在的表演块 ${blockId}`, taskId);
        continue;
      }
      if ((block.start_seconds as number) > start || (block.end_seconds as number) < end) {
        invalidCoverageRefs.add(blockId);
        add(issues, "coverage_interval", `brief.coverage_plan[${index}]`,
          `覆盖段 ${start}–${end} 秒越出 ${blockId} 的 ${block.start_seconds}–${block.end_seconds} 秒；按表演块边界拆分覆盖段`, taskId);
      } else {
        intervals.set(blockId, [...(intervals.get(blockId) ?? []), [start, end]]);
      }
    }
    for (const blockId of item.must_see) {
      const block = blocks.get(blockId);
      if (block?.participants.some((participant) => !item.visual_subjects.includes(participant))) {
        add(issues, "coverage_visible_subject", `brief.coverage_plan[${index}]`, `必须看见 ${blockId} 的表演参与者`, taskId);
      }
    }
    const speakers = new Set(item.must_hear.map((id) => blocks.get(id)?.audible_speaker || "").filter(Boolean));
    const expected = speakers.size === 1 ? [...speakers][0] : "";
    if (speakers.size > 1 || item.audible_speaker !== expected) {
      add(issues, "coverage_speaker", `brief.coverage_plan[${index}]`, "覆盖段的可听说话人必须与同时发生的对白一致且至多一人", taskId);
    }
    coverageIds.add(item.coverage_id);
    cursor = end as number;
  });
  if (cursor !== total) add(issues, "coverage_duration", "brief.coverage_plan", "覆盖计划必须精确覆盖总时长", taskId);

  for (const [blockId, block] of blocks) {
    if (invalidCoverageRefs.has(blockId) || !PERFORMANCE_KINDS.has(block.kind)) continue;
    const wanted = block.kind === "dialogue" ? "must_hear" : "must_see";
    let blockCursor = block.start_seconds as number;
    for (const [start, end] of (intervals.get(blockId) ?? []).sort((a, b) => a[0] - b[0])) {
      if (start !== blockCursor) break;
      blockCursor = end;
    }
    if (blockCursor !== block.end_seconds) {
      add(issues, "performance_coverage", "brief.coverage_plan", `${blockId} 未被 ${wanted} 完整覆盖`, taskId);
    }
  }

  const shots = new Map<string, CrewBriefV3Contract["director_shot_plan"][number]>();
  const requirementIds = new Set<string>();
  const usedCoverage: string[] = [];
  cursor = 0;
  brief.director_shot_plan.forEach((shot, index) => {
    const start = integer(shot.start_seconds);
    const end = integer(shot.end_seconds, 1);
    const path = `brief.director_shot_plan[${index}]`;
    let invalid = false;
    if (!shot.shot_id || shots.has(shot.shot_id)) {
      add(issues, "director_shot_id", `${path}.shot_id`, `shot_id 必须非空且唯一，当前值为 ${JSON.stringify(shot.shot_id)}`, taskId);
      invalid = true;
    }
    if (start === null || start !== cursor) {
      add(issues, "director_shot_start", `${path}.start_seconds`, `start_seconds 必须是连续起点 ${cursor}，当前值为 ${JSON.stringify(shot.start_seconds)}`, taskId);
      invalid = true;
    }
    if (end === null || (start !== null && (start >= end || end > total))) {
      add(issues, "director_shot_end", `${path}.end_seconds`, `end_seconds 必须是区间内正整数且不超过总时长 ${total}，当前值为 ${JSON.stringify(shot.end_seconds)}`, taskId);
      invalid = true;
    }
    const unknownCoverage = shot.coverage_ids.filter((id) => !coverageIds.has(id));
    if (!shot.coverage_ids.length || unknownCoverage.length) {
      add(issues, "director_shot_coverage_ids", `${path}.coverage_ids`, `coverage_ids 必须非空且只引用真实覆盖段；未知值：${unknownCoverage.join(", ") || "（空）"}`, taskId);
      invalid = true;
    }
    for (const [field, value] of [
      ["emotional_pressure", shot.emotional_pressure],
      ["audience_effect", shot.audience_effect],
      ["visible_beat_change", shot.visible_beat_change],
    ] as const) {
      if (!String(value || "").trim()) {
        add(issues, "director_shot_emotion", `${path}.${field}`, "导演镜头必须给摄影提供可观察的情绪压力、观众感受与节拍变化", taskId);
        invalid = true;
      }
    }
    if (shot.camera_design_request !== "design_movement_from_emotion") {
      add(issues, "director_shot_camera_request", `${path}.camera_design_request`, "导演必须明确要求摄影根据本镜头情绪与节拍设计运镜", taskId);
      invalid = true;
    }
    shot.must_see_requirements.forEach((requirement, requirementIndex) => {
      const requirementPath = `${path}.must_see_requirements[${requirementIndex}]`;
      if (!requirement.requirement_id || requirementIds.has(requirement.requirement_id) || !requirement.time_range
        || !requirement.subject || !requirement.dramatic_information || !requirement.observable_evidence
        || !PERFORMANCE_READABILITY.has(requirement.required_readability)) {
        add(issues, "must_see_requirement", requirementPath, "必见要求必须有唯一 id、时段、主体、戏剧信息、可观察证据和明确可读尺度", taskId);
        invalid = true;
      }
      requirementIds.add(requirement.requirement_id);
    });
    if (invalid) {
      return;
    }
    shots.set(shot.shot_id, shot);
    usedCoverage.push(...shot.coverage_ids);
    cursor = end as number;
  });
  if (cursor !== total || JSON.stringify(usedCoverage) !== JSON.stringify(brief.coverage_plan.map((item) => item.coverage_id))) {
    add(issues, "director_shot_coverage", "brief.director_shot_plan", "导演镜头必须按顺序无遗漏覆盖 coverage_plan", taskId);
  }
  if (brief.performance_required && requirementIds.size === 0) {
    add(issues, "must_see_requirements_empty", "brief.director_shot_plan", "人物表演任务至少要向摄影和灯光提出一项可验证的必见要求", taskId);
  }

  const cutIds = new Set<string>();
  const segments = new Map<string, typeof brief.cut_plan>();
  cursor = 0;
  brief.cut_plan.forEach((cut, index) => {
    const duration = integer(cut.duration, 1);
    const segmentIndex = integer(cut.segment_index, 1);
    const segmentCount = integer(cut.segment_count, 1);
    const shot = shots.get(cut.director_shot_id || "");
    const boundary = cursor + (duration ?? 0);
    const path = `brief.cut_plan[${index}]`;
    let invalid = false;
    if (!cut.cut_id || cutIds.has(cut.cut_id)) {
      add(issues, "technical_cut_id", `${path}.cut_id`, `cut_id 必须非空且唯一，当前值为 ${JSON.stringify(cut.cut_id)}`, taskId);
      invalid = true;
    }
    if (duration === null || duration > 30) {
      add(issues, "technical_cut_duration_value", `${path}.duration`, `duration 必须是 1–30 的整数，当前值为 ${JSON.stringify(cut.duration)}`, taskId);
      invalid = true;
    }
    if (!shot) {
      add(issues, "technical_cut_shot_id", `${path}.director_shot_id`, `director_shot_id 未绑定真实导演镜头，当前值为 ${JSON.stringify(cut.director_shot_id)}`, taskId);
      invalid = true;
    }
    if (segmentIndex === null || segmentCount === null || segmentIndex > segmentCount) {
      add(issues, "technical_cut_segment", path, `segment_index/segment_count 必须是有效正整数且前者不大于后者，当前为 ${JSON.stringify(cut.segment_index)}/${JSON.stringify(cut.segment_count)}`, taskId);
      invalid = true;
    }
    if (invalid) {
      // Do not derive interval/speaker errors from a structurally invalid cut.
    } else {
      if (cursor < (shot!.start_seconds as number) || boundary > (shot!.end_seconds as number)) {
        add(issues, "technical_cut_shot", `brief.cut_plan[${index}]`, "技术 CUT 超出所绑定导演镜头", taskId);
      }
      for (const block of blocks.values()) {
        if (block.cut_forbidden && boundary === shot!.end_seconds
          && (block.start_seconds as number) < boundary && boundary < (block.end_seconds as number)) {
          add(issues, "forbidden_cut", `brief.cut_plan[${index}]`, `叙事切镜落在不可切表演块 ${block.block_id} 内；技术记账分段本身不等于切镜`, taskId);
        }
      }
      const speakers = new Set(brief.coverage_plan.filter((item) =>
        (item.start_seconds as number) < boundary && (item.end_seconds as number) > cursor,
      ).map((item) => item.audible_speaker).filter(Boolean));
      const expected = speakers.size === 1 ? [...speakers][0] : "";
      if (speakers.size > 1 || String(cut.audible_speaker || "") !== expected) {
        add(issues, "technical_cut_speaker", `brief.cut_plan[${index}]`, "技术 CUT 的说话人必须匹配覆盖区间且至多一人", taskId);
      }
      segments.set(cut.director_shot_id || "", [...(segments.get(cut.director_shot_id || "") ?? []), cut]);
    }
    cutIds.add(cut.cut_id);
    cursor = boundary;
  });
  if (cursor !== total) add(issues, "technical_cut_duration", "brief.cut_plan", "技术 CUT 时长之和必须等于总时长", taskId);
  // Speaker changes may create bookkeeping CUTs inside one uninterrupted shot.
  // Only actual generation boundaries must avoid entire dialogue/protected beats.
  if (cursor === total && brief.cut_plan.length && brief.cut_plan.every(cut => integer(cut.duration, 1) !== null && Number(cut.duration) <= 30)) {
    let time = 0;
    const forbidden = new Set<number>();
    const protectedBlocks = [...blocks.values()].filter(block => block.kind === "dialogue" || block.cut_forbidden);
    const source = brief.cut_plan.map(cut => {
      time += Number(cut.duration);
      const inside = protectedBlocks.some(block => Number(block.start_seconds) < time && time < Number(block.end_seconds));
      const adjacent = protectedBlocks.some(before => Number(before.end_seconds) === time
        && protectedBlocks.some(after => Number(after.start_seconds) === time
          && before.participants.some(participant => after.participants.includes(participant))));
      if (inside || adjacent) forbidden.add(time);
      return { shot_id: cut.cut_id, duration_seconds: Number(cut.duration), audible_speaker: cut.audible_speaker || "" };
    });
    if (!planVideoUnitPartitions(source, 30, forbidden).length) {
      add(issues, "generation_partition_unavailable", "brief.cut_plan", "现有技术边界无法组成每条不超过 30 秒、完整保留对白及不可中断表演且无不足 3 秒孤段的提示词。相邻的不可中断表演块也不能在交界处拆开；请导演重新选择安全边界并检查剩余戏，不得删减、加速或填充表演。整段原本不足 3 秒可独立交付", taskId);
    }
  }
  for (const [shotId, shot] of shots) {
    const parts = segments.get(shotId) ?? [];
    const duration = (shot.end_seconds as number) - (shot.start_seconds as number);
    if (!parts.length || parts.reduce((sum, part) => sum + Number(part.duration), 0) !== duration
      || parts.some((part, index) => part.segment_index !== index + 1 || part.segment_count !== parts.length)) {
      add(issues, "technical_cut_segments", "brief.cut_plan", `导演镜头 ${shotId} 的技术分段未精确覆盖或编号不一致`, taskId);
    }
  }
}
