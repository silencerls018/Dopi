import { sourceText } from "../i18n/uiText";
import { desktopT } from "../i18n";
import { selectedPromptVariant } from "../shared/promptDuration";
import { CREATIVE_WORKFLOW, creativeFinalAssignee, creativeSchema, departmentLinked, validateCreativeHandoff } from "./creativeWorkflow";
import { extendCrewArtReferenceManifest } from "./crewArtReferenceManifest";
import { assetReferenceManifestRecord, normalizeAssetReferenceManifest } from "./crewAssetReferenceManifest";
import { canonicalBriefForFinalTask, validateBrief, validateRootTask } from "./crewBriefContract";
import {
  CREW_DEPARTMENTS,
  VIDEO_FINAL_HANDOFF_DEPARTMENTS,
  type CrewContractIssue,
  type CrewContractValidationResult,
  type CrewDepartment,
  type CrewKanbanTaskRow,
  type ValidateCrewFinalTaskInput,
} from "./crewContractTypes";
import { parseBareJsonObject } from "./crewDeliveryNormalization";
import { DELIVERY_FIRST, deliveryIssues } from "./crewDeliveryPolicy";
import { parseFinalPayload, resolvedDecisionIds } from "./crewFinalValidation";
import { completionEvidence, validateDepartmentHandoff } from "./crewHandoffValidation";
import { DEPARTMENTS, hasFinalStage, isRecord, parentIdsFor, report, sameStringSet, stringArray, text } from "./crewTaskRecords";
import { userCrewRevisionDescriptor, validateUserCrewRevisionFinalTask } from "./crewUserRevisionContract";
import { crewDurationSeconds as durationSeconds } from "./crewValueNormalization";
import { dpFinalTiming, resolveDpTiming } from "./dpFinalTiming";
import { validateUnitPerformanceCoverage } from "./videoUnitPlanning";

export { briefRecord, normalizeBrief, validateBrief, validateRootTask } from "./crewBriefContract";
export { CREW_DEPARTMENTS } from "./crewContractTypes";
export type * from "./crewContractTypes";
export { isCrewFinalSynthesisTask } from "./crewTaskRecords";

const HANDOFF_SCHEMAS: Record<CrewDepartment, string> = {
  cinematographer: "cinematography-handoff/v2",
  gaffer: "lighting-handoff/v2",
  "production-designer": "production-design-handoff/v2",
};

function handoffSchemaArray(value: unknown, expectedRoles: readonly CrewDepartment[]): string[] | null {
  const array = stringArray(value);
  if (array) return array;
  if (!isRecord(value) || !sameStringSet(Object.keys(value), expectedRoles)) return null;
  const schemas = expectedRoles.map((role) => value[role]);
  if (schemas.some((schema) => typeof schema !== "string" || !schema.trim())) return null;
  return schemas.map((schema) => String(schema).trim());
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
