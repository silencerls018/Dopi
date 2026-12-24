import type { ActorBlockingPlan } from "./actorBlocking";
import { creativeFinalAssignee } from "./creativeWorkflow";
import { assetReferenceManifestRecord, normalizeAssetReferenceManifest } from "./crewAssetReferenceManifest";
import { canonicalBriefForFinalTask, validateBrief } from "./crewBriefContract";
import type { CrewBriefContract, CrewContractIssue, CrewContractValidationResult, CrewKanbanTaskRow } from "./crewContractTypes";
import { parseBareJsonObject } from "./crewDeliveryNormalization";
import { DELIVERY_FIRST, deliveryIssues } from "./crewDeliveryPolicy";
import { parseFinalPayload } from "./crewFinalValidation";
import { completionEvidence } from "./crewHandoffValidation";
import { hasFinalStage, isCrewFinalSynthesisTask, parentIdsFor, report, sameStringSet, taskMetadata, text } from "./crewTaskRecords";
import { sha256Text } from "./promptExport";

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

export function userCrewRevisionDescriptor(body: unknown): UserCrewRevisionDescriptor | null {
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

export function validateUserCrewRevisionFinalTask(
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
