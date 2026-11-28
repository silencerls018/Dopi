import { sourceText } from '../i18n/uiText'
import { desktopT } from "../i18n";
import { DELIVERY_FIRST, hasDeliveryFirstPolicy, deliveryIssues, asDeliveryWarnings } from './crewDeliveryPolicy';
import { parseActorBlocking, type ActorBlockingPlan } from './actorBlocking';
import { blockingParticipants } from './blockingParticipants';
import { parseLegacyStoredObject } from "./legacyStoredObject";
import { normalizeCrewDelivery } from './crewDeliveryNormalization';
import { validateUnitPerformanceCoverage } from './videoUnitPlanning';
import { parseFinalPayload, resolvedDecisionIds } from "./crewFinalValidation";
import { CREATIVE_WORKFLOW, creativeBody, creativeFinalAssignee, creativeSchema, departmentLinked, validateCreativePlan, validateCreativeHandoff } from './creativeWorkflow';
import { dpFinalTiming, resolveDpTiming } from './dpFinalTiming';
import { isAssetReferenceTag } from '../shared/assetReferenceName';
import { selectedPromptVariant } from '../shared/promptDuration';
import { extendCrewArtReferenceManifest } from './crewArtReferenceManifest';
import { completionEvidence, validateDepartmentHandoff } from "./crewHandoffValidation";
import { normalizeDirectorBriefV3Parts, normalizeDirectorNumeric, validateDirectorBriefV3 } from "./directorPlanContract";
import { crewDurationSeconds as durationSeconds, normalizeCrewSeconds } from "./crewValueNormalization";
import { sha256Text } from "./promptExport";
import type { VideoPromptReferenceAsset } from "./videoPromptPackage";
import {
  CREW_DEPARTMENTS,
  VIDEO_FINAL_HANDOFF_DEPARTMENTS,
  type CrewBriefContract,
  type CrewContractIssue,
  type CrewContractValidationResult,
  type CrewCutContract,
  type CrewDepartment,
  type CrewKanbanTaskLink,
  type CrewKanbanTaskRow,
  type CrewTaskKind,
  type ValidateCrewFinalTaskInput,
} from "./crewContractTypes";

export { CREW_DEPARTMENTS } from "./crewContractTypes";
export type * from "./crewContractTypes";

const HANDOFF_SCHEMAS: Record<CrewDepartment, string> = {
  cinematographer: "cinematography-handoff/v2",
  gaffer: "lighting-handoff/v2",
  "production-designer": "production-design-handoff/v2",
};
const TASK_KINDS = new Set<CrewTaskKind>(["video_prompt", "image_generation", "image_edit", "asset_design"]);
const DEPARTMENTS = new Set<string>(CREW_DEPARTMENTS);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function report(issues: CrewContractIssue[], code: string, path: string, message: string, taskId?: string): void {
  issues.push({ code, path, message, ...(taskId ? { taskId } : {}) });
}

function stringArray(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) return null;
  return value.map((item) => String(item).trim());
}

function handoffSchemaArray(value: unknown, expectedRoles: readonly CrewDepartment[]): string[] | null {
  const array = stringArray(value);
  if (array) return array;
  if (!isRecord(value) || !sameStringSet(Object.keys(value), expectedRoles)) return null;
  const schemas = expectedRoles.map((role) => value[role]);
  if (schemas.some((schema) => typeof schema !== "string" || !schema.trim())) return null;
  return schemas.map((schema) => String(schema).trim());
}

function parseBareJsonObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string") return null;
  const source = value.trim();
  if (!source.startsWith("{") || !source.endsWith("}")) return null;
  try {
    const parsed: unknown = JSON.parse(source);
    return isRecord(parsed) ? normalizeCrewDelivery(parsed) : null;
  } catch {
    return null;
  }
}

function parseObjectLike(value: unknown): Record<string, unknown> | null {
  if (isRecord(value)) return value;
  return parseBareJsonObject(value) ?? (typeof value === "string" ? parseLegacyStoredObject(value) : null);
}

function embeddedJsonRecords(source: string): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = [];
  const direct = parseBareJsonObject(source);
  if (direct) records.push(direct);

  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === "\\") escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') {
      quoted = true;
      continue;
    }
    if (character === "{") {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === "}" && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const parsed = parseBareJsonObject(source.slice(start, index + 1));
        if (parsed && !records.includes(parsed)) records.push(parsed);
        start = -1;
      }
    }
  }
  return records;
}

function findNestedRecord(
  value: unknown,
  predicate: (record: Record<string, unknown>) => boolean,
): Record<string, unknown> | null {
  if (!isRecord(value)) return null;
  if (predicate(value)) return value;
  for (const nested of Object.values(value)) {
    if (isRecord(nested)) {
      const found = findNestedRecord(nested, predicate);
      if (found) return found;
    } else if (Array.isArray(nested)) {
      for (const item of nested) {
        const found = findNestedRecord(item, predicate);
        if (found) return found;
      }
    }
  }
  return null;
}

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


function assetReferenceManifestRecord(task: CrewKanbanTaskRow): Record<string, unknown> | null {
  const metadata = taskMetadata(task);
  if (isRecord(metadata.asset_reference_manifest) && metadata.asset_reference_manifest.schema === "asset-reference-manifest/v1") {
    return metadata.asset_reference_manifest;
  }
  const result = parseObjectLike(task.result);
  if (result) {
    const brief = result.schema === "director-plan/v1" && isRecord(result.brief) ? result.brief : result;
    const briefManifest = brief.asset_reference_manifest;
    if (Array.isArray(briefManifest)) {
      return { schema: "asset-reference-manifest/v1", assets: briefManifest };
    }
    if (isRecord(briefManifest) && briefManifest.schema === "asset-reference-manifest/v1") {
      return briefManifest;
    }
    const found = findNestedRecord(result, (record) => record.schema === "asset-reference-manifest/v1");
    if (found) return found;
  }
  const body = String(task.body || "");
  for (const candidate of embeddedJsonRecords(body)) {
    const found = findNestedRecord(candidate, (record) => record.schema === "asset-reference-manifest/v1");
    if (found) return found;
  }
  // Some director runs persisted the canonical manifest as an exact,
  // human-readable projection in the final card instead of as JSON. Accept
  // only that bounded format; normalizeAssetReferenceManifest still applies
  // every identity, tag, type, shot and coverage check below.
  if (/asset-reference-manifest\/v1/u.test(body)) {
    const assets = body.split(/\r?\n/u).flatMap((line) => {
      const match = line.trim().match(
        /^-\s*asset_id:\s*([^|]+?)\s*\|\s*name:\s*([^|]+?)\s*\|\s*reference_tag:\s*([^|]+?)\s*\|\s*asset_type:\s*(character|scene|prop|staging)\s*\|\s*shot_ids:\s*\[([^\]]+)\]\s*$/u,
      );
      if (!match) return [];
      return [{
        asset_id: match[1].trim(),
        name: match[2].trim(),
        reference_tag: match[3].trim(),
        asset_type: match[4],
        shot_ids: match[5].split(",").map((value) => value.trim()).filter(Boolean),
      }];
    });
    if (assets.length > 0) return { schema: "asset-reference-manifest/v1", assets };
  }
  return null;
}

function normalizeAssetReferenceManifest(
  task: CrewKanbanTaskRow,
  brief: CrewBriefContract,
  issues: CrewContractIssue[],
): VideoPromptReferenceAsset[] | null {
  const manifest = assetReferenceManifestRecord(task);
  if (!manifest) {
    if (brief.creative_workflow === CREATIVE_WORKFLOW) return [];
    report(
      issues,
      "asset_reference_manifest",
      "finalTask.body.asset_reference_manifest",
      "视频最终任务必须包含 asset-reference-manifest/v1；稳定 @标签在资产规划阶段确定",
      task.id,
    );
    return null;
  }
  if (!Array.isArray(manifest.assets) || manifest.assets.length === 0) {
    if (brief.creative_workflow === CREATIVE_WORKFLOW && Array.isArray(manifest.assets)) return [];
    report(issues, "asset_reference_assets", "finalTask.body.asset_reference_manifest.assets", "资产引用清单必须包含至少一个资产", task.id);
    return null;
  }
  const shotIds = new Set(brief.cut_plan.map((cut) => cut.cut_id));
  const assetIds = new Set<string>();
  const tags = new Set<string>();
  const coveredShots = new Set<string>();
  const assets: VideoPromptReferenceAsset[] = [];
  manifest.assets.forEach((raw, index) => {
    const path = `finalTask.body.asset_reference_manifest.assets[${index}]`;
    if (!isRecord(raw)) {
      report(issues, "asset_reference_entry", path, "资产引用项必须是对象", task.id);
      return;
    }
    const assetId = text(raw.asset_id);
    const name = text(raw.name);
    const referenceTag = text(raw.reference_tag);
    const assetType = text(raw.asset_type);
    const activeShotIds = stringArray(raw.shot_ids);
    if (!assetId || !name || !isAssetReferenceTag(referenceTag) || !new Set(["character", "scene", "prop", "staging"]).has(assetType) || !activeShotIds?.length) {
      report(
        issues,
        "asset_reference_entry",
        path,
        "每项必须包含 asset_id、name、合法 reference_tag、asset_type(character|scene|prop|staging) 和非空 shot_ids",
        task.id,
      );
      return;
    }
    if (referenceTag !== `@${name}`) {
      report(
        issues,
        "asset_reference_name_mismatch",
        `${path}.reference_tag`,
        `reference_tag 必须精确等于画布资产名称 @${name}；不得使用内部机器键`,
        task.id,
      );
      return;
    }
    if (assetIds.has(assetId) || tags.has(referenceTag)) {
      report(issues, "asset_reference_duplicate", path, "asset_id 与 reference_tag 在当前项目清单中必须唯一", task.id);
      return;
    }
    const unknownShots = activeShotIds.filter((shotId) => !shotIds.has(shotId));
    if (unknownShots.length > 0) {
      report(issues, "asset_reference_shots", `${path}.shot_ids`, `引用了 brief 中不存在的镜头：${unknownShots.join("、")}`, task.id);
      return;
    }
    assetIds.add(assetId);
    tags.add(referenceTag);
    activeShotIds.forEach((shotId) => coveredShots.add(shotId));
    assets.push({
      asset_id: assetId,
      name,
      reference_tag: referenceTag,
      asset_type: assetType as VideoPromptReferenceAsset["asset_type"],
      shot_ids: activeShotIds,
    });
  });
  const uncovered = [...shotIds].filter((shotId) => !coveredShots.has(shotId));
  if (uncovered.length > 0) {
    report(
      issues,
      "asset_reference_shot_coverage",
      "finalTask.body.asset_reference_manifest.assets",
      `每个镜头必须在资产规划阶段绑定至少一个美术资产；未覆盖：${uncovered.join("、")}`,
      task.id,
    );
  }
  return assets.length === manifest.assets.length && (uncovered.length === 0 || brief.delivery_policy === DELIVERY_FIRST) ? assets : null;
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

function hasStage(task: CrewKanbanTaskRow, metadata: Record<string, unknown>, stage: string): boolean {
  if (task.stage === stage || metadata.stage === stage) return true;
  if (isRecord(metadata.crew_brief) && metadata.crew_brief.stage === stage) return true;
  const body = String(task.body || "");
  // `stage` is a machine token, but director-authored card bodies may append a
  // parenthesized human note or an inline comment. Ignore only those bounded
  // annotations; arbitrary suffixes still fail closed.
  const stageLine = new RegExp(
    `^\\s*stage:\\s*["']?${stage}["']?\\s*(?:[（(][^\\r\\n]*[）)]\\s*)?(?:(?:#|//)[^\\r\\n]*)?$`,
    "m",
  );
  if (stageLine.test(body)) return true;
  const parenthesizedStage = new RegExp(
    `[（(]\\s*stage:\\s*["']?${stage}["']?\\s*[）)]`,
    "m",
  );
  if (parenthesizedStage.test(body)) return true;
  return embeddedJsonRecords(body).some((candidate) =>
    Boolean(findNestedRecord(candidate, (record) => record.stage === stage)),
  );
}

function hasFinalStage(task: CrewKanbanTaskRow, metadata: Record<string, unknown>): boolean {
  return hasStage(task, metadata, "final_synthesis");
}

/** Shared candidate gate: only explicit final_synthesis cards may reach prompt export. */
export function isCrewFinalSynthesisTask(task: CrewKanbanTaskRow): boolean {
  return hasFinalStage(task, taskMetadata(task));
}

function taskMetadata(task: CrewKanbanTaskRow): Record<string, unknown> {
  const candidates: unknown[] = [task.metadata, task.completion_metadata, task.latest_run?.metadata];
  if (task.runs?.length) candidates.push(task.runs[task.runs.length - 1]?.metadata);
  for (const candidate of candidates) {
    const parsed = parseObjectLike(candidate);
    if (parsed) return parsed;
  }
  return {};
}

/**
 * The director root owns the immutable structured brief. Final cards may carry
 * a human-readable projection for the worker, but export never reparses that
 * duplicate as the source of truth.
 */
function canonicalBriefForFinalTask(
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

function parentIdsFor(
  task: CrewKanbanTaskRow,
  links: readonly CrewKanbanTaskLink[],
  issues: CrewContractIssue[],
  pathPrefix = "finalTask",
): string[] {
  const declaredValue = task.parents ?? task.parent_ids;
  const declared = declaredValue == null ? null : stringArray(declaredValue);
  if (declaredValue != null && !declared) {
    report(issues, "parent_links_invalid", `${pathPrefix}.parents`, "parents 必须是非空 task id 数组", task.id);
  }
  const linked = links
    .filter((link) => text(link.child_id ?? link.childId) === task.id)
    .map((link) => text(link.parent_id ?? link.parentId))
    .filter(Boolean);
  if (declared && linked.length > 0 && !sameStringSet(declared, linked)) {
    report(issues, "parent_links_mismatch", "links", `${pathPrefix} 的 parents 与 task_links 不一致`, task.id);
  }
  const selected = declared ?? linked;
  if (new Set(selected).size !== selected.length) {
    report(issues, "parent_links_duplicate", "links", "最终任务存在重复 parent link", task.id);
  }
  return [...new Set(selected)];
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  const leftSet = new Set(left);
  const rightSet = new Set(right);
  return (
    leftSet.size === rightSet.size && leftSet.size === left.length && [...leftSet].every((item) => rightSet.has(item))
  );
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

type UserCrewRevisionDescriptor = {
  projectId: string;
  sourceTaskId: string;
  sourceResultHash: string;
  originRole: string;
  request: Record<string, unknown>;
};

function decodedMarker(value: string): string {
  try {
    return decodeURIComponent(value).trim();
  } catch {
    return "";
  }
}

function userCrewRevisionDescriptor(body: unknown): UserCrewRevisionDescriptor | null {
  if (typeof body !== "string") return null;
  const marker = body.match(
    /^crew-user-rework\/v1\s+project_id=([^\s]+)\s+source_task_id=([^\s]+)\s+source_result_hash=([^\s]+)\s*$/m,
  );
  const requestLine = body.match(/^revision_request_json:\s*(\{.*\})\s*$/m);
  if (!marker || !requestLine) return null;
  let request: Record<string, unknown> | null = null;
  try {
    const parsed = JSON.parse(requestLine[1]);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) request = parsed as Record<string, unknown>;
  } catch {
    request = null;
  }
  if (!request) return null;
  const originRole = text(request.origin_role);
  return {
    projectId: decodedMarker(marker[1]),
    sourceTaskId: decodedMarker(marker[2]),
    sourceResultHash: decodedMarker(marker[3]),
    originRole,
    request,
  };
}

function projectIdFromTask(task: CrewKanbanTaskRow): string {
  const direct = text(task.project_id);
  if (direct) return direct;
  const session = text(task.session_id);
  const sessionProject = session.match(/^oxlyc:role:(.+?):[^:]+:(?:creation|generation):/)?.[1];
  if (sessionProject) return sessionProject.trim();
  const revisionProject = String(task.body || "").match(/^crew-user-rework\/v1\s+project_id=([^\s]+)/m)?.[1];
  return revisionProject ? decodedMarker(revisionProject) : "";
}

const MAX_USER_REVISION_DEPTH = 32;

/**
 * A user revision card intentionally carries only its delta and points at the
 * previous final card. Consecutive revisions therefore inherit the immutable
 * crew brief from the first non-revision final card in that source chain.
 */
function inheritedRevisionBrief(
  source: CrewKanbanTaskRow,
  tasksById: Map<string, CrewKanbanTaskRow>,
  projectId: string,
  issues: CrewContractIssue[],
): CrewBriefContract | null {
  let current: CrewKanbanTaskRow | undefined = source;
  let latestBlocking: ActorBlockingPlan | undefined;
  const visited = new Set<string>();

  for (let depth = 0; current && depth < MAX_USER_REVISION_DEPTH; depth += 1) {
    if (visited.has(current.id)) {
      report(issues, "revision_source_cycle", "sourceTask.source_task_id", "用户修订来源链存在循环", current.id);
      return null;
    }
    visited.add(current.id);

    const revision = userCrewRevisionDescriptor(current.body);
    if (!revision) {
      const brief = canonicalBriefForFinalTask(current, taskMetadata(current), tasksById);
      return brief?.delivery_policy === DELIVERY_FIRST && latestBlocking ? { ...brief, blocking_plan: latestBlocking } : brief;
    }
    if (!latestBlocking) {
      const result = parseBareJsonObject(current.result);
      if (result?.delivery_policy === DELIVERY_FIRST && result.blocking_plan) latestBlocking = result.blocking_plan as ActorBlockingPlan;
    }
    if (revision.projectId !== projectId) {
      report(issues, "revision_project", "sourceTask.project_id", "用户修订来源链不能跨项目", current.id);
      return null;
    }
    const parentIds = parentIdsFor(current, [], issues, "sourceTask");
    if (!sameStringSet(parentIds, [revision.sourceTaskId])) {
      report(issues, "revision_source_parent", "sourceTask.parents", "修订来源链必须且只能依赖上一版最终任务", current.id);
      return null;
    }
    const previous = tasksById.get(revision.sourceTaskId);
    if (!previous) {
      report(issues, "revision_source_missing", "sourceTask.source_task_id", "修订来源链中的上一版最终任务不存在", revision.sourceTaskId);
      return null;
    }
    if (text(previous.assignee) !== creativeFinalAssignee(previous.body) || !isCrewFinalSynthesisTask(previous)) {
      report(issues, "revision_source_kind", "sourceTask", "修订来源链必须由导演最终合成卡组成", previous.id);
      return null;
    }
    if (sha256Text(String(previous.result || "")) !== revision.sourceResultHash) {
      report(issues, "revision_source_hash", "sourceTask.source_result_hash", "修订来源链中的结果哈希不匹配", previous.id);
      return null;
    }
    const previousProjectId = projectIdFromTask(previous);
    if (previousProjectId && previousProjectId !== projectId) {
      report(issues, "revision_project", "sourceTask.project_id", "用户修订来源链不能跨项目", previous.id);
      return null;
    }
    current = previous;
  }

  if (current) {
    report(issues, "revision_source_depth", "sourceTask.source_task_id", "用户修订来源链超过安全深度", current.id);
  }
  return null;
}

function inheritedRevisionAssetManifestTask(
  source: CrewKanbanTaskRow,
  tasksById: Map<string, CrewKanbanTaskRow>,
  projectId: string,
): CrewKanbanTaskRow | null {
  let current: CrewKanbanTaskRow | undefined = source;
  const visited = new Set<string>();
  for (let depth = 0; current && depth < MAX_USER_REVISION_DEPTH; depth += 1) {
    if (visited.has(current.id)) return null;
    visited.add(current.id);
    const rootTaskId = text(taskMetadata(current).root_task_id);
    const root = rootTaskId ? tasksById.get(rootTaskId) : undefined;
    if (root && assetReferenceManifestRecord(root)) return root;
    if (assetReferenceManifestRecord(current)) return current;
    const revision = userCrewRevisionDescriptor(current.body);
    if (!revision || revision.projectId !== projectId) return null;
    current = tasksById.get(revision.sourceTaskId);
  }
  return null;
}

function validateUserCrewRevisionFinalTask(
  finalTask: CrewKanbanTaskRow,
  tasksById: Map<string, CrewKanbanTaskRow>,
  descriptor: UserCrewRevisionDescriptor,
): CrewContractValidationResult {
  const issues: CrewContractIssue[] = [];
  const metadata = completionEvidence(finalTask, "film-director", issues) ?? {};
  const supportedRoles = new Set(["cinematographer", "gaffer", "screenwriter", "production-designer"]);
  if (!hasFinalStage(finalTask, metadata)) {
    report(issues, "final_stage", "finalTask.body", "用户修订最终任务 stage 必须是 final_synthesis", finalTask.id);
  }
  if (text(finalTask.assignee) !== "film-director") {
    report(issues, "final_assignee", "finalTask.assignee", "用户修订最终任务 assignee 必须是 film-director", finalTask.id);
  }
  if (text(finalTask.created_by) !== "oxlyc-user-revision-coordinator") {
    report(issues, "revision_creator", "finalTask.created_by", "用户修订卡必须由 Dopi 协调器创建", finalTask.id);
  }
  if (!new Set(["done", "archived"]).has(text(finalTask.status).toLowerCase())) {
    report(issues, "final_status", "finalTask.status", "用户修订最终任务必须已完成", finalTask.id);
  }
  if (!descriptor.projectId || !descriptor.sourceTaskId || !descriptor.sourceResultHash) {
    report(issues, "revision_marker", "finalTask.body", "用户修订来源标记不完整", finalTask.id);
  }
  if (!supportedRoles.has(descriptor.originRole)) {
    report(issues, "revision_origin_role", "revision_request.origin_role", "用户修订来源角色不受支持", finalTask.id);
  }
  if (
    descriptor.request.schema !== "crew-user-rework-request/v1" ||
    descriptor.request.origin_work_completed !== true ||
    descriptor.request.redispatch_origin_role !== "forbidden" ||
    !text(descriptor.request.request_id) ||
    !text(descriptor.request.message_id) ||
    !text(descriptor.request.user_request) ||
    !text(descriptor.request.department_proposal)
  ) {
    report(issues, "revision_request", "revision_request_json", "用户修订交接记录不完整", finalTask.id);
  }

  const parentTaskIds = parentIdsFor(finalTask, [], issues);
  if (!sameStringSet(parentTaskIds, [descriptor.sourceTaskId])) {
    report(issues, "revision_parent", "finalTask.parents", "用户修订卡必须且只能依赖原最终任务", finalTask.id);
  }
  if (descriptor.sourceTaskId === finalTask.id) {
    report(issues, "revision_self_reference", "source_task_id", "用户修订卡不能引用自身", finalTask.id);
  }
  const source = tasksById.get(descriptor.sourceTaskId);
  if (!source) {
    report(issues, "revision_source_missing", "source_task_id", "找不到原最终任务", descriptor.sourceTaskId);
  } else {
    if (!new Set(["done", "archived"]).has(text(source.status).toLowerCase()) || !text(source.result)) {
      report(issues, "revision_source_status", "sourceTask.status", "原最终任务必须已完成且结果完整", source.id);
    }
    if (text(source.assignee) !== creativeFinalAssignee(source.body) || !isCrewFinalSynthesisTask(source)) {
      report(issues, "revision_source_kind", "sourceTask", "用户修订来源必须是导演最终合成卡", source.id);
    }
    if (sha256Text(String(source.result || "")) !== descriptor.sourceResultHash) {
      report(issues, "revision_source_hash", "source_result_hash", "原最终结果哈希不匹配", source.id);
    }
    const sourceProjectId = projectIdFromTask(source);
    if (sourceProjectId && sourceProjectId !== descriptor.projectId) {
      report(issues, "revision_project", "project_id", "用户修订不能跨项目引用最终结果", source.id);
    }
  }

  const brief = source ? inheritedRevisionBrief(source, tasksById, descriptor.projectId, issues) : null;
  if (!brief) report(issues, "brief_contract", "sourceTask.rootTask.result", "原最终任务找不到导演根卡中的 crew-brief/v3", source?.id);
  else validateBrief(brief, issues, finalTask.id);

  const expectedMetadata: [string, unknown][] = [
    ["revision_schema", "crew-user-rework/v1"],
    ["source_final_task_id", descriptor.sourceTaskId],
    ["source_result_hash", descriptor.sourceResultHash],
    ["origin_role", descriptor.originRole],
    ["language", "zh-CN"],
  ];
  for (const [field, wanted] of expectedMetadata) {
    if (metadata[field] !== wanted) {
      report(issues, `revision_metadata_${field}`, `finalTask.metadata.${field}`, `${field} 必须与修订交接一致`, finalTask.id);
    }
  }
  // A missing brief is a contract/configuration failure, not evidence that the
  // result is a v1 prompt. Do not cascade into misleading result/schema errors.
  const manifestTask = brief?.task_kind === "video_prompt" && source
    ? inheritedRevisionAssetManifestTask(source, tasksById, descriptor.projectId) ?? source
    : null;
  const referenceAssets = brief?.task_kind === "video_prompt" && manifestTask
    ? normalizeAssetReferenceManifest(manifestTask, brief, issues)
    : undefined;
  // This is an explicit user-authorized revision, so a new blocking plan may
  // replace the inherited one. The source result and root stay immutable.
  const revisionResult = parseBareJsonObject(finalTask.result);
  const revisionBrief = brief?.delivery_policy === DELIVERY_FIRST && revisionResult?.blocking_plan
    ? { ...brief, blocking_plan: revisionResult.blocking_plan as ActorBlockingPlan } : brief;
  const finalPayload = brief
    ? parseFinalPayload(finalTask.result, issues, finalTask.id, brief.task_kind, referenceAssets ?? undefined, revisionBrief ?? undefined)
    : null;
  if (deliveryIssues(issues, brief?.delivery_policy === DELIVERY_FIRST).length > 0 || !brief || !finalPayload || !source) return { ok: false, issues };
  return {
    ok: true,
    issues,
    value: {
      finalTask,
      parentTasks: [source],
      parentTaskIds,
      brief,
      handoffs: {},
      finalPayload,
      metadata,
    },
  };
}

// Pure export gate. Full result strings are never sliced to the 4 KB summary cap.
export function validateCrewFinalTask(input: ValidateCrewFinalTaskInput): CrewContractValidationResult {
  const issues: CrewContractIssue[] = [];
  const tasksById = new Map<string, CrewKanbanTaskRow>();
  for (const task of input.tasks) {
    if (!task?.id?.trim()) continue;
    if (tasksById.has(task.id)) {
      report(issues, "task_id_duplicate", "tasks", `重复 task id: ${task.id}`, task.id);
    }
    tasksById.set(task.id, task);
  }
  const finalTask = tasksById.get(input.finalTaskId);
  if (!finalTask) {
    return {
      ok: false,
      issues: [
        {
          code: "final_task_missing",
          path: "finalTaskId",
          message: desktopT("crewContract.finalTaskMissing"),
          taskId: input.finalTaskId,
        },
      ],
    };
  }
  const userRevision = userCrewRevisionDescriptor(finalTask.body);
  if (userRevision) return validateUserCrewRevisionFinalTask(finalTask, tasksById, userRevision);
  const expectedAssignee = creativeFinalAssignee(finalTask.body);
  const metadata = completionEvidence(finalTask, expectedAssignee, issues) ?? {};
  if (!hasFinalStage(finalTask, metadata)) {
    report(issues, "final_stage", "finalTask.body", "最终任务 stage 必须是 final_synthesis", finalTask.id);
  }
  if (text(finalTask.assignee) !== expectedAssignee) {
    report(issues, "final_assignee", "finalTask.assignee", `最终任务 assignee 必须是 ${expectedAssignee}`, finalTask.id);
  }
  if (!new Set(["done", "archived"]).has(text(finalTask.status).toLowerCase())) {
    report(issues, "final_status", "finalTask.status", "最终任务必须已完成", finalTask.id);
  }

  const brief = canonicalBriefForFinalTask(finalTask, metadata, tasksById);
  const rootEvidence = brief ? validateRootTask(brief, tasksById, issues) : null;
  if (!brief) {
    report(issues, "brief_contract", "rootTask.result", "找不到导演根卡中的完整 crew-brief/v3", finalTask.id);
  } else {
    validateBrief(brief, issues, brief.brief_id);
    if (metadata.language !== "zh-CN") {
      report(
        issues,
        "metadata_language",
        "finalTask.metadata.language",
        "最终 metadata.language 必须是 zh-CN",
        finalTask.id,
      );
    }
    if (metadata.task_kind !== brief.task_kind) {
      report(
        issues,
        "metadata_task_kind",
        "finalTask.metadata.task_kind",
        "最终 metadata.task_kind 必须与 brief 一致",
        finalTask.id,
      );
    }
    for (const key of ["root_task_id", "brief_id"] as const) {
      if (metadata[key] !== brief.brief_id) {
        report(issues, `metadata_${key}`, `finalTask.metadata.${key}`, `${key} 必须与 brief_id 一致`, finalTask.id);
      }
    }
    if (metadata.brief_hash !== brief.brief_hash) {
      report(
        issues,
        "metadata_brief_hash",
        "finalTask.metadata.brief_hash",
        "最终 metadata.brief_hash 必须与 brief 一致",
        finalTask.id,
      );
    }
  }

  // Diagnose the canonical plan first. A broken plan otherwise produces dozens
  // of misleading downstream department/prompt errors and unrelated rework.
  if (!brief || deliveryIssues(issues, brief.delivery_policy === DELIVERY_FIRST).some(issue => issue.taskId === brief.brief_id)) return { ok: false, issues };

  const allParentTaskIds = parentIdsFor(finalTask, input.links ?? [], issues);
  // Completed art/root prerequisites are allowed; only acting and camera are
  // video truth sources. Never force asset nodes into a video handoff schema.
  const parentTaskIds = allParentTaskIds.filter(parentId => {
    const parent = tasksById.get(parentId);
    const extra = brief?.creative_workflow === CREATIVE_WORKFLOW && brief.task_kind === 'video_prompt'
      && (parent?.id === brief.brief_id || parent?.assignee === 'production-designer');
    if (!extra) return true;
    if (!parent || !['done', 'archived'].includes(String(parent.status)) || !parent.result?.trim()
      || (parent.id !== brief.brief_id && !departmentLinked(parent, brief.brief_id, input.tasks, true))) {
      report(issues, 'parent_status', 'task.parents', '附加依赖须为本轮已完成导演或美术任务', parentId);
    }
    return false;
  });
  const parentTasks: CrewKanbanTaskRow[] = [];
  const roles: string[] = [];
  const handoffs: Partial<Record<CrewDepartment, Record<string, unknown>>> = {};
  const decisions: { id: string; taskId: string }[] = [];
  for (const parentId of parentTaskIds) {
    const parent = tasksById.get(parentId);
    if (!parent) {
      report(issues, "parent_missing", "links", `找不到 parent task ${parentId}`, finalTask.id);
      continue;
    }
    parentTasks.push(parent);
    if (brief) {
      const departmentParents = parentIdsFor(parent, input.links ?? [], issues, `tasks.${parent.id}`);
      if (!departmentLinked({ ...parent, parents: departmentParents }, brief.brief_id, input.tasks, brief.creative_workflow === CREATIVE_WORKFLOW)) {
        report(
          issues,
          "department_root_link",
          `tasks.${parent.id}.parents`,
          "每张部门卡必须且只能直接依赖 brief_id 对应的根卡",
          parent.id,
        );
      }
    }
    const role = text(parent.assignee);
    roles.push(role);
    if (!new Set(["done", "archived"]).has(text(parent.status).toLowerCase())) {
      report(issues, "parent_status", "parent.status", `parent ${parent.id} 必须是 done 或 archived`, parent.id);
    }
    if (!DEPARTMENTS.has(role)) {
      report(issues, "parent_role", "parent.assignee", `非法剧组 parent assignee: ${role || "(empty)"}`, parent.id);
      continue;
    }
    const department = role as CrewDepartment;
    const result = parseBareJsonObject(parent.result);
    if (!result) {
      report(
        issues,
        "handoff_json",
        "parent.result",
        "部门 result 必须是完整、无 Markdown 围栏的 JSON 对象",
        parent.id,
      );
      continue;
    }
    handoffs[department] = result;
    if (brief) {
      const parentDecisionIds = validateDepartmentHandoff({
        department,
        result,
        task: parent,
        brief,
        expectedSchema: brief.creative_workflow === CREATIVE_WORKFLOW && department !== 'production-designer' ? creativeSchema(department, brief) : HANDOFF_SCHEMAS[department],
        issues,
      });
      decisions.push(...parentDecisionIds.map((id) => ({ id, taskId: parent.id })));
    }
  }

  if (brief?.creative_workflow === CREATIVE_WORKFLOW && handoffs.cinematographer && handoffs.gaffer) {
    validateCreativeHandoff(handoffs.cinematographer, 'cinematographer', brief, String(handoffs.cinematographer.task_id), issues, handoffs.gaffer);
  }
  if (new Set(roles).size !== roles.length) {
    report(issues, "parent_assignee_duplicate", "parents", "每个 parent 的 assignee 必须唯一", finalTask.id);
  }
  if (brief) {
    const expectedRoles = brief.task_kind === "video_prompt"
      ? [...VIDEO_FINAL_HANDOFF_DEPARTMENTS]
      : brief.required_departments;
    if (!sameStringSet(roles, expectedRoles)) {
      report(
        issues,
        "parent_role_set",
        "parents",
        brief.task_kind === "video_prompt"
          ? "视频最终任务只能依赖摄影与灯光；美术结果由本地画布消费"
          : "parent 角色集合必须与 required_departments 完全一致",
        finalTask.id,
      );
    }
    // `real_parent_task_ids` is an older lossless spelling emitted by the
    // director contract. Treat it as equivalent after verifying the real graph.
    const metadataParents = stringArray(metadata.parent_task_ids ?? metadata.real_parent_task_ids);
    if (!metadataParents || !sameStringSet(metadataParents, parentTaskIds)) {
      report(
        issues,
        "metadata_parent_task_ids",
        "finalTask.metadata.parent_task_ids",
        "metadata.parent_task_ids 必须与真实 links 完全一致",
        finalTask.id,
      );
    }
    // Older/direct model runs sometimes emit the same lossless mapping as
    // { department: schema } instead of a string array. This is a mechanical
    // representation difference, not grounds for spending a model rework.
    const metadataSchemas = handoffSchemaArray(metadata.handoff_schemas, expectedRoles);
    const expectedSchemas = expectedRoles.map(role => brief.creative_workflow === CREATIVE_WORKFLOW && role !== 'production-designer' ? creativeSchema(role, brief) : HANDOFF_SCHEMAS[role]);
    if (!metadataSchemas || !sameStringSet(metadataSchemas, expectedSchemas)) {
      report(
        issues,
        "metadata_handoff_schemas",
        "finalTask.runs[-1].metadata.handoff_schemas",
        "metadata.handoff_schemas 必须与真实部门 handoff 完全一致",
        finalTask.id,
      );
    }
    const departmentTaskMap = rootEvidence?.metadata.department_task_map;
    const dispatchedRoles = brief.required_departments;
    const mappedRoles = isRecord(departmentTaskMap) ? Object.keys(departmentTaskMap) : [];
    const validDepartmentMap = brief.task_kind === "video_prompt"
      ? sameStringSet(mappedRoles, VIDEO_FINAL_HANDOFF_DEPARTMENTS) || sameStringSet(mappedRoles, CREW_DEPARTMENTS)
      : sameStringSet(mappedRoles, dispatchedRoles);
    if (!isRecord(departmentTaskMap) || !validDepartmentMap) {
      report(
        issues,
        "root_department_task_map",
        "rootTask.runs[-1].metadata.department_task_map",
        "根卡 department_task_map 必须恰好列出本轮所需部门",
        rootEvidence?.task.id ?? brief.brief_id,
      );
    } else {
      for (const role of dispatchedRoles) {
        const mappedTaskId = text(departmentTaskMap[role]);
        const task = input.tasks.find((candidate) => candidate.id === mappedTaskId && candidate.assignee === role);
        if (!task || departmentTaskMap[role] !== task.id) {
          report(
            issues,
            "root_department_task_id",
            `rootTask.runs[-1].metadata.department_task_map.${role}`,
            "根卡记录的部门 task id 必须与真实图一致",
            rootEvidence?.task.id ?? brief.brief_id,
          );
        } else {
          const mappedParents = parentIdsFor(task, input.links ?? [], issues, `tasks.${task.id}`);
          if (!departmentLinked({ ...task, parents: mappedParents }, brief.brief_id, input.tasks, brief.creative_workflow === CREATIVE_WORKFLOW)) {
            report(
              issues,
              "department_root_link",
              `tasks.${task.id}.parents`,
              "每张部门卡必须且只能直接依赖 brief_id 对应的根卡",
              task.id,
            );
          }
        }
      }
    }
  }

  const resolutions = resolvedDecisionIds(metadata);
  for (const decision of decisions) {
    if (!resolutions.has(decision.id)) {
      report(
        issues,
        "unresolved_director_decision",
        "finalTask.metadata.resolutions",
        `未解决导演裁决 ${decision.id}`,
        decision.taskId,
      );
    }
  }

  // Fail closed on an unknown task contract. Falling back to final-prompt/v1
  // here used to turn one missing brief into several false content failures and
  // an expensive, unnecessary director rework.
  const manifestTask = rootEvidence?.task && assetReferenceManifestRecord(rootEvidence.task)
    ? rootEvidence.task
    : finalTask;
  const originalReferenceAssets = brief?.task_kind === "video_prompt"
    ? normalizeAssetReferenceManifest(manifestTask, brief, issues)
    : undefined;
  const referenceAssets = brief && rootEvidence?.task
    ? extendCrewArtReferenceManifest(originalReferenceAssets, { rootTask: rootEvidence.task, brief, tasks: input.tasks, links: input.links })
    : originalReferenceAssets;
  const finalPayload = brief
    ? parseFinalPayload(finalTask.result, issues, finalTask.id, brief.task_kind, referenceAssets ?? undefined, brief)
    : null;
  if (brief?.task_kind === "video_prompt" && (finalPayload?.schema === "final-video-prompts/v2" || finalPayload?.schema === "final-video-prompts/v3")) {
    if (finalPayload.schema === "final-video-prompts/v2") {
      if (finalPayload.generation_plan || brief.delivery_policy === DELIVERY_FIRST) {
        validateUnitPerformanceCoverage({ "15s": finalPayload.variants["15s"] ?? [], "30s": finalPayload.variants["30s"] }, brief.performance_blocks, issues, finalTask.id);
      }
      if (brief.delivery_policy !== DELIVERY_FIRST && /^generation_policy:\s*performance-first\/v1\s*$/m.test(finalTask.body || '') && !finalPayload.generation_plan) {
        report(issues, 'video_generation_plan_required', 'finalTask.result.generation_plan',
          '本卡要求分别规划 15/30 秒版本，并提供多人声音列表与逐字一致的首尾同镜状态；不得沿用旧逐 CUT 文件', finalTask.id);
      }
    }
    const timedBrief = dpFinalTiming(brief) && handoffs.cinematographer
      ? resolveDpTiming(brief, handoffs.cinematographer, handoffs.gaffer) : brief;
    const briefShots = timedBrief.cut_plan.map((cut) => ({
      shot_id: cut.cut_id,
      duration_seconds: durationSeconds(cut.duration),
      audible_speaker: String(cut.audible_speaker || "").trim(),
    }));
    const finalShots = finalPayload.shots;
    if (dpFinalTiming(brief)) {
      const planned = (timedBrief.prompt_plan?.units ?? []) as Array<{ shot_ids?: unknown }>;
      const selected = selectedPromptVariant(finalPayload);
      if (!selected || JSON.stringify(finalPayload.variants[selected.key]?.map(unit => unit.shot_ids)) !== JSON.stringify(planned.map(unit => unit.shot_ids))) {
        report(issues, 'final_video_grouping_mismatch', 'finalTask.result.variants', '成品分组必须使用摄影的本轮最终分组', finalTask.id);
      }
    }
    const matchesBrief = briefShots.length === finalShots.length && briefShots.every((shot, index) =>
      shot.shot_id === finalShots[index]?.shot_id &&
      shot.duration_seconds === finalShots[index]?.duration_seconds
    );
    if (!matchesBrief) {
      report(
        issues,
        "final_video_shots_mismatch",
        "finalTask.result.shots",
        "视频最终包的 shots 必须逐项匹配本轮来源的 CUT id 与实际整数时长",
        finalTask.id,
      );
    }
    if (matchesBrief && briefShots.some((shot, index) => shot.audible_speaker !== finalShots[index]?.audible_speaker)) {
      issues.push({ code: 'creative_difference', path: 'finalTask.result.shots', taskId: finalTask.id,
        message: sourceText('theLatestDeliveryChangesSpeakersFromTheUpstream'), severity: 'warning', autoRework: false });
    }
  }
  if (deliveryIssues(issues, brief?.delivery_policy === DELIVERY_FIRST).length > 0 || !brief || !finalPayload) return { ok: false, issues };
  return {
    ok: true,
    issues,
    value: { finalTask, parentTasks, parentTaskIds, brief, handoffs, finalPayload, metadata },
  };
}
