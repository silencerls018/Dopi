import { parseActorBlocking, type ActorBlockingPlan } from "./actorBlocking";
import { blockingParticipants } from "./blockingParticipants";
import { CREATIVE_WORKFLOW, creativeBody, validateCreativePlan } from "./creativeWorkflow";
import {
  CREW_DEPARTMENTS,
  VIDEO_FINAL_HANDOFF_DEPARTMENTS,
  type CrewBriefContract,
  type CrewContractIssue,
  type CrewCutContract,
  type CrewDepartment,
  type CrewKanbanTaskRow,
  type CrewTaskKind,
} from "./crewContractTypes";
import { normalizeCrewDelivery } from "./crewDeliveryNormalization";
import { DELIVERY_FIRST, hasDeliveryFirstPolicy, asDeliveryWarnings } from "./crewDeliveryPolicy";
import { completionEvidence } from "./crewHandoffValidation";
import {
  DEPARTMENTS,
  embeddedJsonRecords,
  findNestedRecord,
  hasStage,
  isRecord,
  parseObjectLike,
  report,
  sameStringSet,
  stringArray,
  taskMetadata,
  text,
} from "./crewTaskRecords";
import { crewDurationSeconds as durationSeconds, normalizeCrewSeconds } from "./crewValueNormalization";
import { normalizeDirectorBriefV3Parts, normalizeDirectorNumeric, validateDirectorBriefV3 } from "./directorPlanContract";
import { dpFinalTiming } from "./dpFinalTiming";

const TASK_KINDS = new Set<CrewTaskKind>(["video_prompt", "image_generation", "image_edit", "asset_design"]);

export function briefRecord(task: CrewKanbanTaskRow): Record<string, unknown> | null {
  const raw = rawBriefRecord(task);
  // Task policy is application-owned. A model cannot upgrade an old task by
  // putting a permissive marker inside its proposed result.
  if (!raw) return null;
  const brief = { ...raw };
  if (/^prompt_template_schema:\s*video-prompt-template\/v2\s*$/m.test(task.body || '')) brief.prompt_template_required = true;
  const isCreative = brief.creative_workflow === CREATIVE_WORKFLOW || creativeBody(task.body);
  if (hasDeliveryFirstPolicy(task.body) || isCreative || brief.delivery_policy === DELIVERY_FIRST) {
    return { ...brief, delivery_policy: DELIVERY_FIRST, ...(isCreative ? { creative_workflow: CREATIVE_WORKFLOW } : {}) };
  }
  delete brief.delivery_policy;
  return hasDeliveryFirstPolicy(task.body) && brief.task_kind === 'video_prompt'
    ? { ...brief, delivery_policy: DELIVERY_FIRST } : brief;
}

function rawBriefRecord(task: CrewKanbanTaskRow): Record<string, unknown> | null {
  const isBrief = (value: unknown): value is Record<string, unknown> =>
    isRecord(value) && (value.schema === "crew-brief/v3" || (Array.isArray(value.cut_plan) && Boolean(value.prompt_plan)));
  const parsed = parseObjectLike(task.result);
  let result: Record<string, unknown> | null = parsed;
  try {
    if (parsed) result = normalizeCrewDelivery(parsed);
  } catch {
    return null;
  }
  if (result?.schema === "director-plan/v1") {
    if (isRecord(result.brief) && isBrief(result.brief)) return { schema: "crew-brief/v3", ...result.brief };
    if (Array.isArray(result.cut_plan)) return { schema: "crew-brief/v3", ...result };
  }
  if (isBrief(result)) return result;
  if (isBrief(task.crew_brief)) return task.crew_brief;
  const trustedMetadataBrief = taskMetadata(task).crew_brief;
  if (isBrief(trustedMetadataBrief)) return trustedMetadataBrief;
  const body = String(task.body || "");
  for (const candidate of embeddedJsonRecords(body)) {
    const found = findNestedRecord(candidate, (record) => record.schema === "crew-brief/v3");
    if (found) return found;
  }
  return null;
}

export function normalizeBrief(record: Record<string, unknown>): CrewBriefContract | null {
  if (record.schema !== "crew-brief/v3" && !(Array.isArray(record.cut_plan) && Boolean(record.prompt_plan))) return null;
  const isCreative = record.creative_workflow === CREATIVE_WORKFLOW;
  const deliveryFirst = (record.delivery_policy === DELIVERY_FIRST || isCreative) && (record.task_kind === 'video_prompt' || record.task_kind === undefined);
  if (deliveryFirst) record = { performance_blocks: [], coverage_plan: [], director_shot_plan: [], lighting_beats: [], task_kind: 'video_prompt', format_mode: 'controlled_multi_shot_sequence', required_departments: ['gaffer', 'cinematographer', 'production-designer'], ...record, schema: 'crew-brief/v3' };
  const taskKind = text(record.task_kind);
  const formatMode = text(record.format_mode);
  const departments = stringArray(record.required_departments);
  if (!TASK_KINDS.has(taskKind as CrewTaskKind) || !departments) return null;
  if (
    !new Set(["single_continuous_take", "controlled_multi_shot_sequence", "still_image", "asset_spec"]).has(formatMode)
  ) {
    return null;
  }
  if (departments.some((department) => !DEPARTMENTS.has(department))) return null;
  if (!Array.isArray(record.cut_plan)) return null;
  const cuts = record.cut_plan.map((item) => {
    if (!isRecord(item)) return null;
    return {
      ...(dpFinalTiming(record) ? item : {}),
      cut_id: text(item.cut_id), duration: normalizeCrewSeconds(item.duration), audible_speaker: text(item.audible_speaker),
      ...(Array.isArray(item.audible_speakers) ? { audible_speakers: item.audible_speakers as string[] } : {}),
      ...(item.director_shot_id !== undefined ? { director_shot_id: text(item.director_shot_id) } : {}),
      ...(item.segment_index !== undefined ? { segment_index: normalizeDirectorNumeric(item.segment_index) } : {}),
      ...(item.segment_count !== undefined ? { segment_count: normalizeDirectorNumeric(item.segment_count) } : {}),
    };
  });
  if (cuts.some((cut) => !cut)) return null;
  const base = {
    ...(record.target_duration_seconds !== undefined ? { target_duration_seconds: record.target_duration_seconds as number } : {}),
    ...(record.prompt_template !== undefined ? { prompt_template: record.prompt_template as Record<string, unknown> } : {}),
    ...(record.prompt_template_required === true ? { prompt_template_required: true } : {}),
    ...(dpFinalTiming(record) ? { timing_owner: String(record.timing_owner) } : {}),
    ...(record.creative_workflow === CREATIVE_WORKFLOW ? { creative_workflow: CREATIVE_WORKFLOW, prompt_plan: record.prompt_plan as Record<string, unknown> } : {}),
    ...(deliveryFirst ? { delivery_policy: DELIVERY_FIRST,
      ...(record.blocking_plan ? { blocking_plan: record.blocking_plan as ActorBlockingPlan } : {}),
      ...(record.audio_only_speakers !== undefined ? { audio_only_speakers: record.audio_only_speakers as string[] } : {}),
    } : {}),
    brief_id: text(record.brief_id),
    brief_hash: text(record.brief_hash),
    task_kind: taskKind as CrewTaskKind,
    format_mode: formatMode as CrewBriefContract["format_mode"],
    total_duration: normalizeDirectorNumeric(record.total_duration, true) ?? cuts.reduce<number>((sum, cut) => sum + (typeof cut?.duration === "number" ? cut.duration : (durationSeconds(cut?.duration) ?? 0)), 0),
    ...(typeof record.performance_required === "boolean" ? { performance_required: record.performance_required } : {}),
    required_departments: departments as CrewDepartment[],
    cut_plan: cuts as CrewCutContract[],
  };
  const directorPlan = taskKind === "video_prompt"
    ? normalizeDirectorBriefV3Parts(record)
    : [record.performance_blocks, record.coverage_plan, record.director_shot_plan].every(
        (value) => value === undefined || (Array.isArray(value) && value.length === 0),
      )
      ? { performance_blocks: [], coverage_plan: [], director_shot_plan: [], lighting_beats: [] }
      : null;
  return directorPlan ? { schema: "crew-brief/v3", ...base, ...directorPlan } : null;
}

/**
 * The director root owns the immutable structured brief. Final cards may carry
 * a human-readable projection for the worker, but export never reparses that
 * duplicate as the source of truth.
 */
export function canonicalBriefForFinalTask(
  finalTask: CrewKanbanTaskRow,
  metadata: Record<string, unknown>,
  tasksById: Map<string, CrewKanbanTaskRow>,
): CrewBriefContract | null {
  const rootTaskId = text(metadata.root_task_id ?? metadata.brief_id);
  const root = rootTaskId ? tasksById.get(rootTaskId) : undefined;
  if (root) {
    const rawRootBrief = briefRecord(root);
    return rawRootBrief ? normalizeBrief(rawRootBrief) : null;
  }
  const rawFinalBrief = briefRecord(finalTask);
  return rawFinalBrief ? normalizeBrief(rawFinalBrief) : null;
}

export function validateBrief(brief: CrewBriefContract, issues: CrewContractIssue[], finalTaskId: string): void {
  if (!brief.brief_id) {
    report(issues, "brief_id", "brief.brief_id", "brief_id 不得为空", finalTaskId);
  }
  if (brief.brief_hash !== `brief-v1:${brief.brief_id}`) {
    report(issues, "brief_hash", "brief.brief_hash", "brief_hash 必须等于 brief-v1:<root task id>", finalTaskId);
  }
  if (new Set(brief.required_departments).size !== brief.required_departments.length) {
    report(
      issues,
      "required_departments_duplicate",
      "brief.required_departments",
      "required_departments 不得重复",
      finalTaskId,
    );
  }
  if (brief.creative_workflow === CREATIVE_WORKFLOW && brief.task_kind === "video_prompt") {
    validateCreativePlan(brief, issues, finalTaskId);
    return;
  }
  if (brief.task_kind === "video_prompt") {
    if (brief.delivery_policy === DELIVERY_FIRST) {
      const professional: CrewContractIssue[] = [];
      validateDirectorBriefV3(brief, professional, finalTaskId);
      const required = new Set([
        'performance_block', 'performance_kind', 'performance_dialogue', 'performance_speaker',
        'performance_observable_behavior', 'forbidden_cut', 'generation_partition_unavailable',
      ]);
      issues.push(...professional.filter(issue => required.has(issue.code)),
        ...asDeliveryWarnings(professional.filter(issue => !required.has(issue.code))));
      const actors = blockingParticipants(brief, issues, finalTaskId);
      if (brief.blocking_plan || actors.length || (brief.performance_required && !brief.performance_blocks.length)) {
        const plan = parseActorBlocking(brief.blocking_plan, brief.cut_plan, issues, finalTaskId);
        const present = new Set(plan?.scenes.flatMap(scene => scene.actors.map(actor => actor.actor)));
        const missing = actors.filter(actor => !present.has(actor));
        if (plan && missing.length) report(issues, 'actor_blocking', 'brief.blocking_plan.scenes',
          `站位表缺少实际在场人物：${missing.join('、')}。请在所属场景 actors 中补充 actor、position、facing、gaze；纯旁白无需站位。`, finalTaskId);
      }
      for (const speaker of new Set(brief.cut_plan.map(cut => cut.audible_speaker).filter(Boolean))) {
        if (!brief.performance_blocks.some(block => block.kind === 'dialogue' && block.audible_speaker === speaker && block.text?.trim())) {
          report(issues, 'performance_dialogue', 'brief.performance_blocks', `须保留 ${speaker} 的对白原文，才能核对最终声音`, finalTaskId);
        }
      }
    } else validateDirectorBriefV3(brief, issues, finalTaskId);
    if (!new Set(["single_continuous_take", "controlled_multi_shot_sequence"]).has(brief.format_mode)) {
      report(
        issues,
        "brief_format_mode",
        "brief.format_mode",
        "视频 format_mode 必须是单镜头或受控多镜头",
        finalTaskId,
      );
    }
    if (
      !sameStringSet(brief.required_departments, CREW_DEPARTMENTS) &&
      !sameStringSet(brief.required_departments, VIDEO_FINAL_HANDOFF_DEPARTMENTS)
    ) {
      report(
        issues,
        "video_required_departments",
        "brief.required_departments",
        "视频 required_departments 必须是最终交接的摄影与灯光，或包含并行画布美术",
        finalTaskId,
      );
    }
    if (brief.cut_plan.length === 0) {
      report(issues, "brief_cuts_empty", "brief.cut_plan", "视频 brief 至少需要一个 CUT", finalTaskId);
      return;
    }
    const ids = brief.cut_plan.map((cut) => cut.cut_id);
    if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
      report(issues, "brief_cut_ids", "brief.cut_plan", "视频 CUT id 必须非空且唯一", finalTaskId);
    }
    const total = durationSeconds(brief.total_duration);
    const cutDurations = brief.cut_plan.map((cut) => durationSeconds(cut.duration));
    if (total === null || cutDurations.some((duration) => duration === null)) {
      report(issues, "brief_duration", "brief.cut_plan", "视频总时长与每段 CUT 时长必须可解析", finalTaskId);
    } else {
      if ((cutDurations as number[]).some((duration) => !Number.isInteger(duration) || duration < 1 || duration > 30)) {
        report(issues, "brief_cut_duration_limit", "brief.cut_plan", "每个原子 CUT 必须为 1–30 秒整数", finalTaskId);
      }
      const sum = (cutDurations as number[]).reduce((value, duration) => value + duration, 0);
      if (Math.abs(sum - total) >= 0.000001) {
        report(issues, "brief_duration_sum", "brief.cut_plan",
          `CUT 合计 ${sum} 秒，brief.total_duration 为 ${total} 秒，相差 ${sum - total} 秒；按真实剧情节拍校准，不得为凑数删减或填充表演`, finalTaskId);
      }
    }
  } else {
    const expectedFormatMode = brief.task_kind === "asset_design" ? "asset_spec" : "still_image";
    if (brief.format_mode !== expectedFormatMode) {
      report(
        issues,
        "brief_format_mode",
        "brief.format_mode",
        `${brief.task_kind} 的 format_mode 必须是 ${expectedFormatMode}`,
        finalTaskId,
      );
    }
    if (brief.required_departments.length === 0) {
      report(
        issues,
        "image_required_departments",
        "brief.required_departments",
        "图像/资产任务至少需要一个真实相关部门",
        finalTaskId,
      );
    }
    if (brief.task_kind === "asset_design" && !sameStringSet(brief.required_departments, ["production-designer"])) {
      report(
        issues,
        "asset_required_departments",
        "brief.required_departments",
        "asset_design 必须且只能派 production-designer",
        finalTaskId,
      );
    }
    if (
      brief.task_kind === "image_generation" &&
      !sameStringSet(brief.required_departments, ["production-designer"]) &&
      !sameStringSet(brief.required_departments, CREW_DEPARTMENTS)
    ) {
      report(
        issues,
        "image_generation_departments",
        "brief.required_departments",
        "资产生图只派美术，电影成片静帧必须派摄影、灯光、美术",
        finalTaskId,
      );
    }
    if (brief.cut_plan.length !== 0 || text(brief.total_duration)) {
      report(
        issues,
        "still_timeline",
        "brief.cut_plan",
        "图像/资产 brief 的 cut_plan 与 total_duration 必须为空",
        finalTaskId,
      );
    }
  }
}

function sameBrief(left: CrewBriefContract, right: CrewBriefContract): boolean {
  if (
    left.schema !== right.schema ||
    left.brief_id !== right.brief_id ||
    left.brief_hash !== right.brief_hash ||
    left.task_kind !== right.task_kind ||
    left.format_mode !== right.format_mode ||
    left.performance_required !== right.performance_required ||
    !sameStringSet(left.required_departments, right.required_departments) ||
    left.cut_plan.length !== right.cut_plan.length
  ) {
    return false;
  }
  const durationEqual =
    left.task_kind === "video_prompt"
      ? durationSeconds(left.total_duration) === durationSeconds(right.total_duration)
      : text(left.total_duration) === text(right.total_duration);
  return (
    durationEqual &&
    left.cut_plan.every(
      (cut, index) =>
        cut.cut_id === right.cut_plan[index]?.cut_id &&
        durationSeconds(cut.duration) === durationSeconds(right.cut_plan[index]?.duration) &&
        String(cut.audible_speaker || "").trim() === String(right.cut_plan[index]?.audible_speaker || "").trim(),
    ) && (
      JSON.stringify(left.blocking_plan) === JSON.stringify(right.blocking_plan) &&
      JSON.stringify(left.performance_blocks) === JSON.stringify(right.performance_blocks) &&
      JSON.stringify(left.coverage_plan) === JSON.stringify(right.coverage_plan) &&
      JSON.stringify(left.director_shot_plan) === JSON.stringify(right.director_shot_plan)
    )
  );
}

export function validateRootTask(
  brief: CrewBriefContract,
  tasksById: Map<string, CrewKanbanTaskRow>,
  issues: CrewContractIssue[],
): { task: CrewKanbanTaskRow; metadata: Record<string, unknown> } | null {
  const root = tasksById.get(brief.brief_id);
  if (!root) {
    report(issues, "root_task_missing", "brief.brief_id", "brief_id 对应的真实根卡不存在", brief.brief_id);
    return null;
  }
  if (text(root.assignee) !== "film-director") {
    report(issues, "root_assignee", "rootTask.assignee", "根卡 assignee 必须是 film-director", root.id);
  }
  if (!new Set(["done", "archived"]).has(text(root.status).toLowerCase())) {
    report(issues, "root_status", "rootTask.status", "根卡必须已完成", root.id);
  }
  const metadata = completionEvidence(root, "film-director", issues) ?? {};
  if (!hasStage(root, metadata, "root_orchestration") && !hasStage(root, metadata, "director_revision")) {
    report(issues, "root_stage", "rootTask.body", "根卡 stage 必须是 root_orchestration 或 director_revision", root.id);
  }
  const rawRootBrief = briefRecord(root);
  const rootBrief = rawRootBrief ? normalizeBrief(rawRootBrief) : null;
  if (!rootBrief || !sameBrief(rootBrief, brief)) {
    report(issues, "root_brief_mismatch", "rootTask.result", "根卡必须保存与最终任务标识一致的 crew-brief/v3", root.id);
  }
  const expectedMetadata: [string, unknown][] = [
    ["root_task_id", brief.brief_id],
    ["brief_id", brief.brief_id],
    ["brief_hash", brief.brief_hash],
    ["task_kind", brief.task_kind],
  ];
  for (const [field, wanted] of expectedMetadata) {
    if (metadata[field] !== wanted) {
      report(
        issues,
        `root_metadata_${field}`,
        `rootTask.runs[-1].metadata.${field}`,
        `${field} 必须与 brief 一致`,
        root.id,
      );
    }
  }
  return { task: root, metadata };
}
