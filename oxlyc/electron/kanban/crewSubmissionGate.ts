import { sourceText } from '../i18n/uiText'
import { CREATIVE_WORKFLOW, creativeBody, creativeFinalAssignee, creativeSchema, departmentLinked, taskResult, validateCreativeHandoff, validateCreativePlan } from './creativeWorkflow';
import { briefRecord, normalizeBrief, validateBrief, validateRootTask, validateCrewFinalTask, isCrewFinalSynthesisTask } from './crewContracts';
import { validateDepartmentHandoff } from './crewHandoffValidation';
import { normalizeCrewDelivery } from './crewDeliveryNormalization';
import type { CrewContractIssue, CrewKanbanTaskRow } from './crewContractTypes';
import { validateDispatchFreshness } from './crewDispatchFreshness';
import { DELIVERY_FIRST, deliveryIssues, hasDeliveryFirstPolicy } from './crewDeliveryPolicy';
import { validateDeliveryPromptContent } from './deliveryPromptFormat';
import { crewAcceptanceEnabled } from './crewAcceptance';
import { validateCrewWorkflowIntegrity } from './crewWorkflowIntegrity';
import { parseUncheckedFinalPrompt } from './promptExport';
import { orderBlockingChanges } from './actorBlocking';
import { validateIntegerTiming } from './integerTiming';
import { DP_FINAL_TIMING, dpFinalTimingBody } from './dpFinalTiming';
import { CREW_PROMPT_TEMPLATE, hasCrewPromptTemplate } from './crewPromptTemplate';
import { parseSwsPromptLayout } from './swsPromptLayout';

type RecordValue = Record<string, unknown>;
export type CrewSubmission = {
  taskId: string;
  tasks: CrewKanbanTaskRow[];
  result: RecordValue;
  metadata: RecordValue;
  workerSessionId: string;
};
export type CrewSubmissionResult = { ok: true; result: RecordValue; metadata: RecordValue }
  | { ok: false; issues: CrewContractIssue[] };

/** Preflight the proposed completion using the SAME contract as export. The
 * projected run is validation-only; Hermes alone writes actual completion evidence. */
export function validateCrewSubmission(input: CrewSubmission): CrewSubmissionResult {
  const issues: CrewContractIssue[] = [];
  const fail = (code: string, message: string, path = 'submission'): CrewSubmissionResult => ({
    ok: false, issues: [{ code, path, message, taskId: input.taskId }],
  });
  const source = input.tasks.find(task => task.id === input.taskId);
  if (!source || !input.workerSessionId) return fail('submission_identity', '缺少可信任务或工作会话');
  let result: RecordValue;
  try { result = normalizeCrewDelivery(input.result); }
  catch (error) {
    if (crewAcceptanceEnabled()) return fail('submission_normalization', String(error), 'result');
    result = structuredClone(input.result);
  }
  const metadata = { ...input.metadata };
  let deliveryFirst = hasDeliveryFirstPolicy(source.body) || creativeBody(source.body);
  const directParents = (source.parents ?? []).map(id => input.tasks.find(task => task.id === id)).filter(Boolean) as CrewKanbanTaskRow[];
  const rootCandidates = source.assignee === 'film-director' && !isCrewFinalSynthesisTask(source)
    ? [source] : [...directParents, ...directParents.flatMap(parent => (parent.parents ?? []).map(id => input.tasks.find(task => task.id === id)).filter(Boolean) as CrewKanbanTaskRow[])];
  const roots = [...new Map(rootCandidates.filter(root => root.assignee === 'film-director' && (hasDeliveryFirstPolicy(root.body) || creativeBody(root.body)) && !isCrewFinalSynthesisTask(root)).map(root => [root.id, root])).values()];
  const root = roots.length === 1 ? roots[0] : undefined;
  if (/^timing_policy:\s*integer-seconds\/v1\s*$/m.test(root?.body || source.body || '')) {
    const timingIssues = validateIntegerTiming(input.result, input.taskId);
    if (timingIssues.length) return { ok: false, issues: timingIssues };
  }
  if (root) {
    deliveryFirst = true;
    const fields = { root_task_id: root.id, brief_id: root.id, brief_hash: `brief-v1:${root.id}`, task_kind: 'video_prompt' };
    for (const [key, value] of Object.entries(fields)) metadata[key] ??= value;
    if (root.id === source.id) {
      const raw = result.schema === 'director-plan/v1' ? (result.brief ?? result) : result;
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const brief = raw as RecordValue;
        brief.brief_id = root.id; brief.brief_hash ??= fields.brief_hash; brief.schema ??= 'crew-brief/v3';
        brief.delivery_policy = DELIVERY_FIRST; if (creativeBody(root.body)) brief.creative_workflow = CREATIVE_WORKFLOW;
        if (dpFinalTimingBody(root.body)) {
          if (brief.timing_owner !== DP_FINAL_TIMING) return fail('timing_owner', '新任务须明确由摄影最终定时', 'result.brief.timing_owner');
        }
      }
      if (!metadata.department_task_map) {
        const children = input.tasks.filter(child => departmentLinked(child, root.id, input.tasks, creativeBody(root.body))
          && ['cinematographer', 'gaffer', 'production-designer'].includes(child.assignee || ''));
        if (new Set(children.map(child => child.assignee)).size === children.length) metadata.department_task_map = Object.fromEntries(children.map(child => [child.assignee, child.id]));
      }
      // Display-role aliases are bookkeeping only. Resolve them against the
      // actual graph and assignee, never a guessed role or invented task id.
      const suppliedMap = metadata.department_task_map;
      if (creativeBody(root.body) && suppliedMap && typeof suppliedMap === 'object' && !Array.isArray(suppliedMap)) {
        const aliases: Record<string, string> = { cinematography: 'cinematographer', performance: 'gaffer', production_design: 'production-designer' };
        const pairs = Object.entries(suppliedMap).map(([role, id]) => {
          const child = input.tasks.find(task => task.id === id && task.assignee === (aliases[role] ?? role)
            && departmentLinked(task, root.id, input.tasks, true));
          return child && ['cinematographer', 'gaffer', 'production-designer'].includes(child.assignee || '') ? [child.assignee!, id] as const : null;
        });
        if (pairs.length && pairs.every(pair => pair !== null) && new Set(pairs.map(pair => pair![0])).size === pairs.length) {
          metadata.department_task_map = Object.fromEntries(pairs as Array<readonly [string, unknown]>);
        }
      }
      const map = metadata.department_task_map;
      if (map && typeof map === 'object' && !Array.isArray(map)) {
        const entries = map as RecordValue;
        const finalId = entries.final_synthesis;
        const final = input.tasks.find(child => child.id === finalId && child.assignee === creativeFinalAssignee(child.body)
          && isCrewFinalSynthesisTask(child));
        const parentIds = Object.entries(entries).filter(([role]) => role !== 'final_synthesis' && role !== 'production-designer').map(([, id]) => id);
        // Only relocate an exact, verified graph edge. Do not invent a missing
        // department or ask the model to dispatch art to fix a misplaced final ID.
        if (final && final.parents?.length === parentIds.length && final.parents.every(id => parentIds.includes(id))
          && (!metadata.final_task_id || metadata.final_task_id === final.id)) {
          metadata.department_task_map = Object.fromEntries(Object.entries(entries).filter(([role]) => role !== 'final_synthesis'));
          metadata.final_task_id = final.id;
        }
      }
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const brief = raw as RecordValue;
        if (brief.task_kind === 'video_prompt' && Array.isArray(brief.cut_plan)) {
          brief.blocking_plan = orderBlockingChanges(brief.blocking_plan,
            (brief.cut_plan as unknown[]).filter((item): item is { cut_id: string; duration: unknown } =>
              Boolean(item) && typeof item === 'object' && !Array.isArray(item)
              && typeof (item as RecordValue).cut_id === 'string' && 'duration' in (item as RecordValue)));
        }
        if (brief.task_kind === 'video_prompt') {
          const entries = Object.entries(metadata.department_task_map ?? {});
          const roles = ['cinematographer', 'gaffer', 'production-designer'];
          if (entries.length > 0 && entries.every(([role, id]) => roles.includes(role)
            && input.tasks.some(child => child.id === id && child.assignee === role
              && departmentLinked(child, root.id, input.tasks, creativeBody(root.body))))) {
            if (brief.required_departments === undefined) brief.required_departments = entries.map(([role]) => role);
            else if (Array.isArray(brief.required_departments) && brief.required_departments.every(role => roles.includes(String(role)))) {
              // Include verified optional art without making it a video-assembly dependency.
              brief.required_departments = [...new Set([...brief.required_departments, ...entries.map(([role]) => role)])];
            }
          }
        }
      }
    } else if (source.assignee === 'cinematographer' || source.assignee === 'gaffer') {
      const parentBrief = briefRecord(root);
      const identity = { ...fields, task_id: source.id, role: source.assignee,
        schema: creativeSchema(source.assignee, parentBrief), format_mode: parentBrief?.format_mode };
      for (const [key, value] of Object.entries(identity)) { result[key] ??= value; metadata[key] ??= result[key]; }
      result.director_decisions_needed ??= [];
      metadata.status ??= result.status;
      if (source.assignee === 'gaffer' && creativeBody(root.body) && parentBrief && Array.isArray(parentBrief.performance_blocks) && Array.isArray(result.cuts)) {
        const blocks = parentBrief.performance_blocks as RecordValue[];
        for (const value of result.cuts) {
          if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
          const cut = value as RecordValue;
          if (!Array.isArray(cut.events)) continue;
          for (const value of cut.events) {
            if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
            const event = value as RecordValue;
            // Restore a redundant label only when both authored subject and
            // exact dialogue already match one verified director block.
            if ('speaker' in event || !event.dialogue) continue;
            const matches = blocks.filter(block => block && typeof block === 'object' && block.kind === 'dialogue'
              && block.text === event.dialogue && block.audible_speaker === event.subject);
            if (matches.length === 1) event.speaker = matches[0].audible_speaker;
          }
        }
      }
    } else if (isCrewFinalSynthesisTask(source)) {
      metadata.language ??= 'zh-CN';
      metadata.parent_task_ids ??= [...(source.parents ?? [])];
      metadata.department_task_map ??= Object.fromEntries(directParents.map(parent => [parent.assignee, parent.id]));
      metadata.handoff_schemas ??= directParents.map(parent => creativeSchema(parent.assignee || '', briefRecord(root)));
    }
  }
  // Identity changes on a replacement card are bookkeeping, never creative edits.
  if (/^crew-repair-scope\/v1 /m.test(source.body || '') && source.created_by === 'oxlyc-production-coordinator') {
    if ('task_id' in result) result.task_id = source.id;
    if ('task_id' in metadata) metadata.task_id = source.id;
  }
  if (isCrewFinalSynthesisTask(source) && source.body?.includes('final-video-prompts/v3')
    && result.schema !== 'final-video-prompts/v3') {
    return fail('video_result_schema', '当前最终卡须交 final-video-prompts/v3 的用户目标时长单版结果，未指定默认30秒', 'result.schema');
  }
  const creativeRoot = rootCandidates.find(t => t.assignee === 'film-director' && creativeBody(t.body) && !isCrewFinalSynthesisTask(t));
  if (creativeRoot) {
    const unwrapSubmission = (obj: unknown): Record<string, unknown> | undefined => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
      const rec = obj as Record<string, unknown>;
      if (rec.submission && typeof rec.submission === 'object' && !Array.isArray(rec.submission)) {
        return { ...rec, ...(rec.submission as Record<string, unknown>) };
      }
      return rec;
    };
    const activeRes = unwrapSubmission(result) || result;
    const rootRes = creativeRoot.id === source.id ? activeRes : (unwrapSubmission(taskResult(creativeRoot)) || taskResult(creativeRoot));
    const rawSource = rootRes.brief ?? (rootRes.schema === 'crew-brief/v3' ? rootRes : (rootRes.cut_plan ? rootRes : undefined));
    const raw = rawSource && typeof rawSource === 'object' && !Array.isArray(rawSource) ? { schema: 'crew-brief/v3', creative_workflow: CREATIVE_WORKFLOW, delivery_policy: DELIVERY_FIRST, brief_id: creativeRoot.id, ...rawSource } : null;
    const brief = raw && typeof raw === 'object' ? normalizeBrief(raw as RecordValue) : null;
    if (brief) brief.creative_workflow = CREATIVE_WORKFLOW;
    if (brief && /^prompt_template_schema:\s*video-prompt-template\/v1\s*$/m.test(creativeRoot.body || '')) {
      brief.prompt_template_required = true;
    }
    const integrity = validateCrewWorkflowIntegrity(source, input.tasks);
    if (integrity.length) return { ok: false, issues: integrity };
    if (brief) {
      validateCreativePlan(brief, issues, creativeRoot.id);
      if (isCrewFinalSynthesisTask(source) && (hasCrewPromptTemplate(brief) || brief.prompt_template_required)) {
        const variants = activeRes.variants && typeof activeRes.variants === 'object' && !Array.isArray(activeRes.variants)
          ? activeRes.variants as RecordValue : {};
        for (const [variant, units] of Object.entries(variants)) {
          if (!Array.isArray(units)) continue;
          for (const [index, unit] of units.entries()) {
            const prompt = unit && typeof unit === 'object' && !Array.isArray(unit) ? (unit as RecordValue).prompt : undefined;
            if (typeof prompt !== 'string' || parseSwsPromptLayout(prompt)?.template !== CREW_PROMPT_TEMPLATE) {
              issues.push({ code: 'creative_contract', taskId: source.id,
                path: `finalTask.result.variants.${variant}[${index}].prompt`,
                message: sourceText('newProductionMustFollowTheConfirmedVideoPrompt') });
            }
          }
        }
      }
      if (source.assignee === 'cinematographer' || source.assignee === 'gaffer') {
        const actor = directParents.find(t => t.assignee === 'gaffer');
        validateCreativeHandoff(result, source.assignee, brief, source.id, issues, actor ? taskResult(actor) : undefined);
      }
    }
    const blocking = deliveryIssues(issues, deliveryFirst);
    if (blocking.length) return { ok: false, issues: blocking };
  }
  if (!crewAcceptanceEnabled()) {
    if ((isCrewFinalSynthesisTask(source) || ['final-prompt/v1', 'final-video-prompts/v2', 'final-video-prompts/v3'].includes(String(result.schema)))
      && !parseUncheckedFinalPrompt(JSON.stringify(result))) {
      return fail('final_storage_format', '最终结果缺少可导出的完整正文；请提交已保存草稿，完成摘要不能替代正文', 'result');
    }
    const integrity = validateCrewWorkflowIntegrity(source, input.tasks);
    if (integrity.length) return { ok: false, issues: integrity };
    metadata.acceptance_disabled = true;
    metadata.delivery_warnings = [...(Array.isArray(metadata.delivery_warnings) ? metadata.delivery_warnings : []),
      ...issues.filter(issue => issue.severity === 'warning')];
    return { ok: true, result, metadata };
  }
  const task: CrewKanbanTaskRow = { ...source, status: 'done', result: JSON.stringify(result), runs: [{
    profile: source.assignee, status: 'done', outcome: 'completed',
    metadata: { ...metadata, worker_session_id: input.workerSessionId },
  }] };
  const tasks = input.tasks.map(item => item.id === task.id ? task : item);
  const tasksById = new Map(tasks.map(item => [item.id, item]));
  if (isCrewFinalSynthesisTask(task)) {
    const checked = validateCrewFinalTask({ finalTaskId: task.id, tasks });
    if (!checked.ok) return checked;
    result = checked.value.finalPayload;
    issues.push(...checked.issues);
    deliveryFirst = checked.value.brief.delivery_policy === DELIVERY_FIRST;
    if (deliveryFirst && checked.value.finalPayload.schema === 'final-video-prompts/v2') {
      for (const [variant, units] of Object.entries(checked.value.finalPayload.variants)) {
        units.forEach((unit, index) => validateDeliveryPromptContent(unit.prompt, issues, task.id,
          `finalTask.result.variants.${variant}[${index}].prompt`));
      }
    }
  } else if (task.assignee === 'film-director' && /(?:^|\n)\s*(?:stage:\s*(?:root_orchestration|director_revision)|plan_gate:\s*director-plan\/v1)/.test(task.body || '')) {
    const raw = briefRecord(task);
    if (raw && (raw.creative_workflow === CREATIVE_WORKFLOW || creativeBody(task.body))) {
      raw.schema ??= 'crew-brief/v3';
      raw.brief_id = task.id;
      raw.delivery_policy = DELIVERY_FIRST;
      raw.creative_workflow = CREATIVE_WORKFLOW;
      raw.task_kind ??= 'video_prompt';
      raw.format_mode ??= 'controlled_multi_shot_sequence';
      raw.required_departments ??= ['gaffer', 'cinematographer', 'production-designer'];
    }
    const brief = raw && normalizeBrief(raw);
    if (!brief) {
      if (raw?.task_kind === 'video_prompt') {
        if (!Array.isArray(raw.required_departments)) issues.push({ code: 'brief_contract', taskId: task.id,
          path: 'rootTask.result.brief.required_departments',
          message: sourceText('requiredDepartmentsMustBeAnArrayOfDispatched') });
        else if (raw.required_departments.some(role => !['cinematographer', 'gaffer', 'production-designer'].includes(String(role)))) {
          issues.push({ code: 'brief_contract', taskId: task.id, path: 'rootTask.result.brief.required_departments',
            message: sourceText('requiredDepartmentsMayContainOnlyCinematographerGafferAnd', { value1: JSON.stringify(raw.required_departments) }) });
        }
        const requiredBriefFields = (raw.creative_workflow === CREATIVE_WORKFLOW || creativeBody(task.body)) ? ['cut_plan'] : ['cut_plan', 'performance_blocks', 'coverage_plan', 'director_shot_plan', 'lighting_beats'];
        for (const field of requiredBriefFields) {
          if (!Array.isArray(raw[field])) issues.push({ code: 'brief_contract', taskId: task.id,
            path: `rootTask.result.brief.${field}`,
            message: sourceText('mustBeAnArrayDirectlyUnderBriefAlongside', { value1: field }) });
          else (raw[field] as unknown[]).forEach((item, index) => {
            if (!item || typeof item !== 'object' || Array.isArray(item)) issues.push({ code: 'brief_contract', taskId: task.id,
              path: `rootTask.result.brief.${field}[${index}]`, message: sourceText('eachEntryInMustBeAnObjectPreserve', { value1: field }) });
          });
        }
        if (Array.isArray(raw.director_shot_plan)) (raw.director_shot_plan as unknown[]).forEach((item, index) => {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            const requirements = (item as RecordValue).must_see_requirements;
            if (Array.isArray(requirements)) requirements.forEach((value, requirementIndex) => {
              if (!value || typeof value !== 'object' || Array.isArray(value)) issues.push({ code: 'brief_contract', taskId: task.id,
                path: `rootTask.result.brief.director_shot_plan[${index}].must_see_requirements[${requirementIndex}]`,
                message: sourceText('eachMustSeeRequirementsEntryMustBeAn') });
            });
          }
        });
        if (issues.length) return { ok: false, issues };
      }
      return fail('brief_contract', '导演根卡须提交完整 crew-brief/v3；核对 schema、task_kind、format_mode、部门枚举及各表条目类型', 'rootTask.result.brief');
    }
    if (brief.brief_id !== task.id) brief.brief_id = task.id;
    validateBrief(brief, issues, task.id);
    validateRootTask(brief, tasksById, issues);
    let map = metadata.department_task_map;
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      const children = tasks.filter(child => departmentLinked(child, task.id, tasks, brief.creative_workflow === CREATIVE_WORKFLOW)
        && ['cinematographer', 'gaffer', 'production-designer'].includes(child.assignee || ''));
      if (children.length > 0) {
        metadata.department_task_map = Object.fromEntries(children.map(child => [child.assignee, child.id]));
        map = metadata.department_task_map;
      }
    }
    if (!map || typeof map !== 'object' || Array.isArray(map)) {
      return fail('root_department_task_map', '须登记本轮真实部门任务', 'metadata.department_task_map');
    }
    const entries = Object.entries(map);
    if (entries.length !== brief.required_departments.length || entries.some(([role]) => !brief.required_departments.includes(role as never))) {
      return fail('root_department_task_map', 'department_task_map 只能包含 required_departments；最终合成 id 放在 final_task_id', 'metadata.department_task_map');
    }
    for (const [role, id] of entries) {
      const child = typeof id === 'string' ? tasksById.get(id) : null;
      if (!child || child.assignee !== role || !departmentLinked(child, task.id, tasks, brief.creative_workflow === CREATIVE_WORKFLOW)) {
        issues.push({ code: 'department_root_link', path: `metadata.department_task_map.${role}`, message: sourceText('departmentsMustBeActualDirectChildrenOfThis'), taskId: task.id });
      } else issues.push(...validateDispatchFreshness(brief, child));
    }
    const expectedParents = entries.filter(([role]) => brief.task_kind !== 'video_prompt' || role !== 'production-designer').map(([, id]) => id);
    const finals = tasks.filter(item => item.assignee === creativeFinalAssignee(item.body) && isCrewFinalSynthesisTask(item)
      && item.parents?.length === expectedParents.length && item.parents.every(id => expectedParents.includes(id)));
    if (finals.length !== 1 || (metadata.final_task_id && metadata.final_task_id !== finals[0]?.id)) {
      issues.push({ code: 'root_final_task', path: 'metadata.final_task_id', message: sourceText('createOneFinalAssemblyCardDependingOnThis'), taskId: task.id });
    } else metadata.final_task_id = finals[0].id;
  } else if (task.assignee === 'cinematographer' || task.assignee === 'gaffer') {
    // Standalone conversations are unaffected. A structured crew handoff must
    // always refer to exactly one completed director plan.
    if (!String(result.schema || '').endsWith('-handoff/v2')) return fail('handoff_schema', '部门卡须提交本岗位 handoff/v2');
    const root = tasksById.get(String(result.root_task_id || ''));
    const raw = root && briefRecord(root);
    const brief = raw && normalizeBrief(raw);
    if (!brief || !root) return fail('brief_contract', '缺少父级导演 brief，停止修补并报告导演', 'parent.root_task_id');
    validateBrief(brief, issues, root.id);
    validateRootTask(brief, tasksById, issues);
    if (deliveryIssues(issues, brief.delivery_policy === DELIVERY_FIRST).length) return { ok: false, issues };
    if (!departmentLinked(task, root.id, tasks, brief.creative_workflow === CREATIVE_WORKFLOW)) return fail('department_root_link', '部门只能直接依赖当前 brief 根卡', 'task.parents');
    if (brief.creative_workflow !== CREATIVE_WORKFLOW) {
      validateDepartmentHandoff({ task, result, brief, department: task.assignee,
        expectedSchema: creativeSchema(task.assignee, brief), issues });
    }
  }
  const errors = deliveryIssues(issues, deliveryFirst);
  if (errors.length) return { ok: false, issues: errors };
  if (deliveryFirst) {
    const warnings = issues.filter(issue => issue.severity === 'warning');
    metadata.delivery_warnings = [...(Array.isArray(metadata.delivery_warnings) ? metadata.delivery_warnings : []), ...warnings];
    if (result.schema === 'final-video-prompts/v2' || result.schema === 'final-video-prompts/v3') {
      // Visible outside the model prompt. Do not send dozens of repeated
      // professional-field diagnoses back into another automatic model turn.
      result.delivery_warnings = [...new Set([
        ...(Array.isArray(result.delivery_warnings) ? result.delivery_warnings.filter((value): value is string => typeof value === 'string') : []),
        ...warnings.map(issue => `${issue.path}：${issue.message}`),
      ])];
    }
  }
  return { ok: true, result, metadata };
}
