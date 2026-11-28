import { sourceText } from '../i18n/uiText'
import { CREATIVE_WORKFLOW, validateCreativeHandoff } from './creativeWorkflow';
import type {
  CrewBriefContract,
  CrewContractIssue,
  CrewDepartment,
  CrewKanbanRunRow,
  CrewKanbanTaskRow,
} from "./crewContracts";
import { professionalHandoffIssues } from "./crewProfessionalLanguage";
import { crewDurationSeconds as durationSeconds } from "./crewValueNormalization";
import { lightingRequirementIds } from './crewLightingProjection';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function report(issues: CrewContractIssue[], code: string, path: string, message: string, taskId: string): void {
  issues.push({ code, path, message, taskId });
}

function parseMetadata(value: unknown): JsonRecord | null {
  if (isRecord(value)) return value;
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function completionRuns(task: CrewKanbanTaskRow): CrewKanbanRunRow[] {
  if (task.runs?.length) return [...task.runs];
  return task.latest_run ? [task.latest_run] : [];
}

/** Require trusted Hermes completion evidence, not caller-supplied task metadata. */
export function completionEvidence(
  task: CrewKanbanTaskRow,
  expectedProfile: string,
  issues: CrewContractIssue[],
): JsonRecord | null {
  const run = completionRuns(task).at(-1);
  if (!run) {
    report(issues, "completion_run_missing", "task.runs", "任务必须有真实 Hermes 完成 run", task.id);
    return null;
  }
  if (text(run.profile) !== expectedProfile) {
    report(
      issues,
      "completion_profile",
      "task.runs[-1].profile",
      `完成 run.profile 必须是 ${expectedProfile}`,
      task.id,
    );
  }
  if (text(run.status).toLowerCase() !== "done" || text(run.outcome).toLowerCase() !== "completed") {
    report(issues, "completion_outcome", "task.runs[-1]", "完成 run 必须是 status=done、outcome=completed", task.id);
  }
  const metadata = parseMetadata(run.metadata);
  if (!metadata) {
    report(issues, "completion_metadata", "task.runs[-1].metadata", "完成 run 必须包含结构化 metadata", task.id);
    return null;
  }
  if (!text(metadata.worker_session_id)) {
    report(
      issues,
      "completion_worker_session",
      "task.runs[-1].metadata.worker_session_id",
      "完成 metadata 必须含 Hermes 可信 worker_session_id",
      task.id,
    );
  }
  if (expectedProfile === 'oxlyc-program-assembly'
    && (metadata.assembly_engine !== 'oxlyc-program-assembly/v1'
      || metadata.worker_session_id !== `program:${task.id}`)) {
    report(issues, 'program_assembly_evidence', 'task.runs[-1].metadata',
      '程序最终卡缺少可信的组装来源标记', task.id);
  }
  return metadata;
}

function requireString(
  record: JsonRecord,
  key: string,
  issues: CrewContractIssue[],
  taskId: string,
  nonEmpty = true,
  pathPrefix = "parent.result",
): void {
  if (typeof record[key] !== "string" || (nonEmpty && !text(record[key]))) {
    report(
      issues,
      "handoff_professional_field",
      `${pathPrefix}.${key}`,
      `${key} 必须是${nonEmpty ? "非空" : ""}字符串`,
      taskId,
    );
  }
}

function requireArray(
  record: JsonRecord,
  key: string,
  issues: CrewContractIssue[],
  taskId: string,
  pathPrefix = "parent.result",
): unknown[] {
  const value = record[key];
  if (!Array.isArray(value)) {
    report(issues, "handoff_professional_field", `${pathPrefix}.${key}`, `${key} 必须是数组`, taskId);
    return [];
  }
  return value;
}

function requireRecord(
  record: JsonRecord,
  key: string,
  issues: CrewContractIssue[],
  taskId: string,
  pathPrefix = "parent.result",
): JsonRecord {
  const value = record[key];
  if (!isRecord(value)) {
    report(issues, "handoff_professional_field", `${pathPrefix}.${key}`, `${key} 必须是对象`, taskId);
    return {};
  }
  return value;
}

function requireRecordStrings(
  record: JsonRecord,
  fields: string[],
  issues: CrewContractIssue[],
  taskId: string,
  pathPrefix: string,
): void {
  for (const field of fields) requireString(record, field, issues, taskId, true, pathPrefix);
}

function durationMatches(left: unknown, right: unknown): boolean {
  const leftSeconds = durationSeconds(left);
  const rightSeconds = durationSeconds(right);
  return leftSeconds !== null && rightSeconds !== null && Math.abs(leftSeconds - rightSeconds) < 0.000001;
}

function decisionIds(value: unknown, issues: CrewContractIssue[], taskId: string): string[] {
  if (!Array.isArray(value)) {
    report(
      issues,
      "handoff_decisions",
      "parent.result.director_decisions_needed",
      "director_decisions_needed 必须是数组",
      taskId,
    );
    return [];
  }
  return value.flatMap((item, index) => {
    const id = typeof item === "string" ? item.trim() : isRecord(item) ? text(item.decision_id) : "";
    if (!id) {
      report(
        issues,
        "handoff_decision_id",
        `parent.result.director_decisions_needed[${index}]`,
        "每项导演裁决必须有稳定 decision_id",
        taskId,
      );
      return [];
    }
    return [id];
  });
}

function validateCamera(result: JsonRecord, video: boolean, issues: CrewContractIssue[], taskId: string): void {
  requireString(result, "shot_intent", issues, taskId, video);
  const optics = requireRecord(result, "optics", issues, taskId);
  const camera = requireRecord(result, "camera", issues, taskId);
  const still = requireRecord(result, "still_composition", issues, taskId);
  requireString(result, "focus_depth", issues, taskId, video);
  requireRecordStrings(
    optics,
    ["diagonal_fov", "camera_distance", "visible_outcome", "anti_drift"],
    issues,
    taskId,
    "parent.result.optics",
  );
  requireRecordStrings(
    camera,
    ["position", "height_angle_side", "framing", "movement"],
    issues,
    taskId,
    "parent.result.camera",
  );
  if (!video) {
    requireRecordStrings(
      still,
      ["viewpoint", "perspective", "subject_placement", "focus"],
      issues,
      taskId,
      "parent.result.still_composition",
    );
  }
}

function validateLighting(result: JsonRecord, video: boolean, issues: CrewContractIssue[], taskId: string): void {
  for (const field of ["motivation", "key_direction", "quality_contrast", "exposure", "color_temperature"]) {
    requireString(result, field, issues, taskId, video);
  }
  requireArray(result, "practicals_and_shadows", issues, taskId);
  requireArray(result, "material_response", issues, taskId);
  const still = requireRecord(result, "still_lighting", issues, taskId);
  if (!video) {
    requireRecordStrings(
      still,
      ["source", "direction", "exposure_priority", "shadow_design"],
      issues,
      taskId,
      "parent.result.still_lighting",
    );
  }
  requireArray(result, "camera_interface_constraints", issues, taskId);
  const assessments = requireArray(result, "dramatic_change_assessments", issues, taskId);
  if (video && assessments.length === 0) {
    report(
      issues,
      "handoff_lighting_dramatic_change_missing",
      "parent.result.dramatic_change_assessments",
      "视频灯光 handoff 必须回答至少一个戏眼处是否采用有动机的可见光线变化",
      taskId,
    );
  }
  assessments.forEach((rawAssessment, index) => {
    const assessment = isRecord(rawAssessment) ? rawAssessment : {};
    const prefix = `parent.result.dramatic_change_assessments[${index}]`;
    requireRecordStrings(
      assessment,
      ["lighting_beat_id", "time_range", "recommendation", "reason", "motivated_source", "visible_change"],
      issues,
      taskId,
      prefix,
    );
    if (!new Set(["change", "hold"]).has(text(assessment.recommendation))) {
      report(
        issues,
        "handoff_lighting_dramatic_change_recommendation",
        `${prefix}.recommendation`,
        "戏眼光变建议只能是 change 或 hold",
        taskId,
      );
    }
    requireArray(assessment, "continuity_locks", issues, taskId, prefix);
  });
}

function expectedMustSeeIds(brief: CrewBriefContract): string[] {
  return brief.director_shot_plan.flatMap((shot) => shot.must_see_requirements.map((item) => item.requirement_id));
}

function compareExactIds(
  expected: string[],
  actual: string[],
  code: string,
  path: string,
  label: string,
  issues: CrewContractIssue[],
  taskId: string,
): void {
  const counts = new Map<string, number>();
  actual.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1));
  const missing = expected.filter((id) => !counts.has(id));
  const unexpected = [...counts.keys()].filter((id) => !expected.includes(id));
  const duplicated = [...counts].filter(([, count]) => count !== 1).map(([id]) => id);
  if (missing.length || unexpected.length || duplicated.length) {
    report(
      issues,
      code,
      path,
      `${label}必须逐项且只回答一次；缺少：${missing.join("、") || "无"}；多余：${unexpected.join("、") || "无"}；重复：${duplicated.join("、") || "无"}`,
      taskId,
    );
  }
}

function validateCameraVisibilityCoverage(
  result: JsonRecord,
  brief: CrewBriefContract,
  issues: CrewContractIssue[],
  taskId: string,
): void {
  const actualIds: string[] = [];
  const cuts = Array.isArray(result.cuts) ? result.cuts : [];
  cuts.forEach((rawCut, cutIndex) => {
    const cut = isRecord(rawCut) ? rawCut : {};
    const coverage = requireArray(cut, "visibility_coverage", issues, taskId, `parent.result.cuts[${cutIndex}]`);
    coverage.forEach((rawItem, itemIndex) => {
      const item = isRecord(rawItem) ? rawItem : {};
      const prefix = `parent.result.cuts[${cutIndex}].visibility_coverage[${itemIndex}]`;
      requireRecordStrings(item, [
        "requirement_id",
        "coverage_status",
        "time_range",
        "view_angle_and_subject_orientation",
        "framing_and_scale",
        "occlusion",
        "focus_and_depth",
        "coverage_method",
      ], issues, taskId, prefix);
      const id = text(item.requirement_id);
      if (id) actualIds.push(id);
      const status = text(item.coverage_status);
      if (!new Set(["covered", "partial", "not_covered"]).has(status)) {
        report(issues, "handoff_camera_coverage_status", `${prefix}.coverage_status`, "摄影覆盖状态只能是 covered、partial 或 not_covered", taskId);
      }
      if (text(result.status) === "complete" && status !== "covered") {
        report(issues, "handoff_camera_uncovered", prefix, "摄影 handoff 为 complete 时，每项必见要求都必须真实 covered", taskId);
      }
    });
  });
  compareExactIds(expectedMustSeeIds(brief), actualIds, "handoff_camera_visibility_coverage", "parent.result.cuts.visibility_coverage", "摄影覆盖", issues, taskId);
}

function validateLightingCoverage(
  result: JsonRecord,
  brief: CrewBriefContract,
  issues: CrewContractIssue[],
  taskId: string,
  body?: string | null,
): void {
  const visibility = requireArray(result, "critical_visibility_assessments", issues, taskId);
  const visibilityIds: string[] = [];
  visibility.forEach((rawItem, index) => {
    const item = isRecord(rawItem) ? rawItem : {};
    const prefix = `parent.result.critical_visibility_assessments[${index}]`;
    requireRecordStrings(item, ["requirement_id", "time_range", "subject_detail", "lighting_support", "readable_result"], issues, taskId, prefix);
    requireArray(item, "limitations", issues, taskId, prefix);
    const id = text(item.requirement_id);
    if (id) visibilityIds.push(id);
  });
  compareExactIds(lightingRequirementIds(brief, body), visibilityIds, "handoff_lighting_visibility_coverage", "parent.result.critical_visibility_assessments", "灯光可读性评估", issues, taskId);

  const changeIds = (Array.isArray(result.dramatic_change_assessments) ? result.dramatic_change_assessments : [])
    .map((item) => isRecord(item) ? text(item.lighting_beat_id) : "").filter(Boolean);
  compareExactIds(
    brief.lighting_beats.map((beat) => beat.lighting_beat_id),
    changeIds,
    "handoff_lighting_beat_coverage",
    "parent.result.dramatic_change_assessments",
    "戏眼光变判断",
    issues,
    taskId,
  );
}

function validateProduction(result: JsonRecord, video: boolean, issues: CrewContractIssue[], taskId: string): void {
  requireString(result, "location_map", issues, taskId, false);
  const contributionArrays = [
    "landmarks_and_set",
    "props_and_state",
    "materials_palette",
    "costume_appearance",
    "asset_model_route",
    "asset_prompt_components",
  ].map((field) => requireArray(result, field, issues, taskId));
  const surgical = requireRecord(result, "surgical_edit", issues, taskId);
  const changes = requireArray(surgical, "change", issues, taskId, "parent.result.surgical_edit");
  requireArray(surgical, "preserve_exactly", issues, taskId, "parent.result.surgical_edit");
  requireArray(result, "camera_interface_constraints", issues, taskId);
  requireArray(result, "lighting_interface_constraints", issues, taskId);
  const hasContribution =
    Boolean(text(result.location_map)) || contributionArrays.some((items) => items.length > 0) || changes.length > 0;
  if (!hasContribution) {
    report(
      issues,
      "handoff_professional_empty",
      "parent.result",
      `美术 ${video ? "视频" : "图像/资产"} handoff 必须包含至少一项可整合的专业贡献`,
      taskId,
    );
  }
  const assetGroups = requireArray(result, "asset_groups", issues, taskId);
  if (assetGroups.length === 0) {
    report(
      issues,
      "handoff_asset_groups_empty",
      "parent.result.asset_groups",
      "美术完成结果必须包含可立即落画布的人物、场景或重要道具资产组",
      taskId,
    );
  }
  assetGroups.forEach((rawGroup, groupIndex) => {
    const group = isRecord(rawGroup) ? rawGroup : {};
    const prefix = `parent.result.asset_groups[${groupIndex}]`;
    requireString(group, "name", issues, taskId, true, prefix);
    requireString(group, "groupKey", issues, taskId, true, prefix);
    requireString(group, "assetType", issues, taskId, true, prefix);
    const parent = requireRecord(group, "parentGroup", issues, taskId, prefix);
    requireRecordStrings(parent, ["key", "name"], issues, taskId, `${prefix}.parentGroup`);
    const nodes = requireArray(group, "nodes", issues, taskId, prefix);
    if (nodes.length === 0) report(issues, "handoff_asset_nodes_empty", `${prefix}.nodes`, "资产组必须包含至少一个提示词节点", taskId);
    nodes.forEach((rawNode, nodeIndex) => {
      const node = isRecord(rawNode) ? rawNode : {};
      requireRecordStrings(node, ["assetId", "referenceTag", "title", "prompt"], issues, taskId, `${prefix}.nodes[${nodeIndex}]`);
      const title = text(node.title);
      const referenceTag = text(node.referenceTag);
      if (title && referenceTag && referenceTag !== `@${title}`) {
        report(
          issues,
          "handoff_asset_reference_name",
          `${prefix}.nodes[${nodeIndex}].referenceTag`,
          `美术资产 referenceTag 必须精确等于画布标题 @${title}`,
          taskId,
        );
      }
    });
  });
}

function validateProfessionalCut(
  department: CrewDepartment,
  cut: JsonRecord,
  issues: CrewContractIssue[],
  taskId: string,
  index: number,
  requireEmotionCameraResponse = false,
): void {
  const prefix = `parent.result.cuts[${index}]`;
  requireArray(cut, "continuity_locks", issues, taskId, prefix);
  if (department === "cinematographer") {
    const camera = requireRecord(cut, "camera", issues, taskId, prefix);
    requireRecordStrings(camera, ["position", "framing", "movement"], issues, taskId, `${prefix}.camera`);
    requireArray(cut, "first_frame_subjects", issues, taskId, prefix);
    requireString(cut, "focus_depth", issues, taskId, true, prefix);
    if (requireEmotionCameraResponse) {
      requireString(cut, "emotion_source_shot_id", issues, taskId, true, prefix);
      requireString(cut, "movement_rationale", issues, taskId, true, prefix);
    }
  } else if (department === "gaffer") {
    requireString(cut, "key_direction", issues, taskId, true, prefix);
    requireString(cut, "exposure", issues, taskId, true, prefix);
    requireArray(cut, "practicals_and_shadows", issues, taskId, prefix);
  } else {
    requireArray(cut, "visible_set_and_landmarks", issues, taskId, prefix);
    requireArray(cut, "props_and_state", issues, taskId, prefix);
    requireString(cut, "path_clearance", issues, taskId, true, prefix);
  }
}

function validateCompletionMetadata(
  task: CrewKanbanTaskRow,
  department: CrewDepartment,
  result: JsonRecord,
  issues: CrewContractIssue[],
): void {
  const metadata = completionEvidence(task, department, issues);
  if (!metadata) return;
  for (const field of ["root_task_id", "task_id", "brief_id", "brief_hash", "schema", "role", "status"]) {
    if (metadata[field] !== result[field]) {
      report(
        issues,
        `completion_metadata_${field}`,
        `task.runs[-1].metadata.${field}`,
        `完成 metadata.${field} 必须与完整 handoff 一致`,
        task.id,
      );
    }
  }
}

export function validateDepartmentHandoff(input: Parameters<typeof validateDepartmentHandoffStrict>[0]): string[] {
  if (input.brief.delivery_policy !== 'delivery-first/v1' || input.department === 'production-designer') return validateDepartmentHandoffStrict(input);
  const local: CrewContractIssue[] = [];
  const decisions = validateDepartmentHandoffStrict({ ...input, issues: local });
  for (const issue of local) {
    if (/^handoff_(?:professional_|camera_|lighting_|decisions$|decision_id$)/.test(issue.code)) {
      issue.severity = 'warning'; issue.autoRework = false;
    }
  }
  // There still must be actual professional work, not only a success envelope.
  const hasContent = (value: unknown): boolean => typeof value === 'string' ? Boolean(value.trim())
    : Array.isArray(value) ? value.some(hasContent) : isRecord(value) && Object.values(value).some(hasContent);
  const bookkeeping = new Set(['cut_id', 'duration', 'emotion_source_shot_id', 'continuity_locks', 'risks', 'assumptions', 'visibility_coverage']);
  const cuts = Array.isArray(input.result.cuts) ? input.result.cuts : [];
  if (!cuts.length) local.push({ code: 'handoff_empty', path: 'parent.result.cuts', message: sourceText('provideTheActualDepartmentalPlanNotOnlyIdentity'), taskId: input.task.id });
  cuts.forEach((cut, index) => {
    if (!isRecord(cut) || !Object.entries(cut).some(([key, value]) => !bookkeeping.has(key) && hasContent(value))) {
      local.push({ code: 'handoff_empty', path: `parent.result.cuts[${index}]`,
        message: sourceText('isMissingTheDepartmentalPlanCompleteThisSection', { value1: isRecord(cut) ? text(cut.cut_id) : index }), taskId: input.task.id });
    }
  });
  input.issues.push(...local);
  return decisions;
}

function validateDepartmentHandoffStrict(input: {
  department: CrewDepartment;
  result: JsonRecord;
  task: CrewKanbanTaskRow;
  brief: CrewBriefContract;
  expectedSchema: string;
  issues: CrewContractIssue[];
}): string[] {
  const { department, result, task, brief, expectedSchema, issues } = input;
  if (brief.creative_workflow === CREATIVE_WORKFLOW && department !== 'production-designer') {
    validateCreativeHandoff(result, department, brief, task.id, issues);
    validateCompletionMetadata(task, department, result, issues);
    return [];
  }
  for (const issue of professionalHandoffIssues(task.body, department, result)) {
    report(issues, "handoff_professional_language", `parent.result.${issue.path}`, issue.message, task.id);
  }
  const expected: [string, unknown][] = [
    ["schema", expectedSchema],
    ["role", department],
    ["root_task_id", brief.brief_id],
    ["task_id", task.id],
    ["brief_id", brief.brief_id],
    ["brief_hash", brief.brief_hash],
    ["task_kind", brief.task_kind],
    ["format_mode", brief.format_mode],
  ];
  for (const [field, wanted] of expected) {
    if (result[field] !== wanted) {
      report(issues, `handoff_${field}`, `parent.result.${field}`, `${field} 必须是 ${String(wanted)}`, task.id);
    }
  }
  requireString(result, "not_applicable_reason", issues, task.id, false);
  for (const field of ["continuity_locks", "risks", "assumptions"]) requireArray(result, field, issues, task.id);
  const status = text(result.status);
  if (!new Set(["complete", "needs_director_decision"]).has(status)) {
    report(
      issues,
      "handoff_status",
      "parent.result.status",
      "required department 只能 complete 或 needs_director_decision",
      task.id,
    );
  }
  const decisions = decisionIds(result.director_decisions_needed, issues, task.id);
  if (status === "needs_director_decision") {
    report(
      issues,
      "department_revision_required",
      "parent.result.status",
      "问题报告不能用于最终提示词；须取得导演裁决后同一版本的 complete 部门交接，metadata.resolutions 不能代替部门复核",
      task.id,
    );
  }
  if (status === "complete" && decisions.length > 0) {
    report(
      issues,
      "handoff_status_decisions",
      "parent.result.status",
      "存在待裁决项时 status 必须是 needs_director_decision",
      task.id,
    );
  }
  if (status === "needs_director_decision" && decisions.length === 0) {
    report(
      issues,
      "handoff_decision_required",
      "parent.result.director_decisions_needed",
      "needs_director_decision 必须列出待裁决项",
      task.id,
    );
  }

  const video = brief.task_kind === "video_prompt";
  if (department === "cinematographer") validateCamera(result, video, issues, task.id);
  else if (department === "gaffer") validateLighting(result, video, issues, task.id);
  else validateProduction(result, video, issues, task.id);

  if (video) {
    if (!durationMatches(result.total_duration, brief.total_duration)) {
      report(issues, "handoff_total_duration", "parent.result.total_duration", "部门总时长必须与 brief 一致", task.id);
    }
    const cuts = Array.isArray(result.cuts) ? result.cuts : null;
    if (!cuts) {
      report(issues, "handoff_cuts", "parent.result.cuts", "视频 handoff.cuts 必须是数组", task.id);
    } else {
      if (cuts.length !== brief.cut_plan.length) {
        report(issues, "handoff_cut_ids", "parent.result.cuts", "部门 CUT 数必须与 brief 一致", task.id);
      }
      for (let index = 0; index < Math.max(cuts.length, brief.cut_plan.length); index += 1) {
        const actual = cuts[index];
        const wanted = brief.cut_plan[index];
        if (!wanted || !isRecord(actual) || text(actual.cut_id) !== wanted.cut_id) {
          report(
            issues,
            "handoff_cut_ids",
            `parent.result.cuts[${index}].cut_id`,
            "部门 CUT id 与顺序必须和 brief 完全一致",
            task.id,
          );
          continue;
        }
        if (!durationMatches(actual.duration, wanted.duration)) {
          report(
            issues,
            "handoff_cut_duration",
            `parent.result.cuts[${index}].duration`,
            "部门 CUT 时长必须与 brief 一致",
            task.id,
          );
        }
        if (department === "cinematographer" && brief.schema === "crew-brief/v3"
          && text(actual.emotion_source_shot_id) !== text(wanted.director_shot_id)) {
          report(
            issues,
            "handoff_camera_emotion_source",
            `parent.result.cuts[${index}].emotion_source_shot_id`,
            `摄影 CUT 必须指回导演镜头 ${text(wanted.director_shot_id)}`,
            task.id,
          );
        }
        validateProfessionalCut(
          department,
          actual,
          issues,
          task.id,
          index,
          brief.schema === "crew-brief/v3",
        );
      }
    }
    if (department === "cinematographer") validateCameraVisibilityCoverage(result, brief, issues, task.id);
    if (department === "gaffer") validateLightingCoverage(result, brief, issues, task.id, task.body);
  } else if (!Array.isArray(result.cuts) || result.cuts.length !== 0 || text(result.total_duration)) {
    report(
      issues,
      "handoff_still_timeline",
      "parent.result.cuts",
      "图像/资产 handoff 的 cuts 与 total_duration 必须为空",
      task.id,
    );
  }
  validateCompletionMetadata(task, department, result, issues);
  return decisions;
}
