import { sourceText } from '../i18n/uiText'
import type { CrewBriefContract, CrewContractIssue, CrewKanbanTaskRow } from './crewContractTypes';
import { lightingRequirementIds } from './crewLightingProjection';

/** Comments are discussion, not the department's machine-readable projection. */
export function validateDispatchFreshness(brief: CrewBriefContract, task: CrewKanbanTaskRow): CrewContractIssue[] {
  const body = task.body || '';
  const issues: CrewContractIssue[] = [];
  const issue = (field: string, message: string) => issues.push({ code: 'dispatch_projection_stale',
    path: `department.${task.id}.body.${field}`, taskId: brief.brief_id,
    message: sourceText('firstUseKanbanShowToObtainBodyVersion', { value1: message }) });
  const duration = body.match(/^\s*total_duration:\s*(\d+(?:\.\d+)?)/m);
  if (duration && Number(duration[1]) !== brief.total_duration) issue('total_duration', '部门卡时长与当前 brief 不一致');
  for (const field of ['brief_id', 'brief_hash'] as const) {
    const match = body.match(new RegExp(`^\\s*${field}:\\s*(\\S+)`, 'm'));
    if (match && match[1] !== brief[field]) issue(field, '部门卡引用了旧版 brief');
  }
  if (brief.creative_workflow !== 'director-acting-dp/v1' && task.assignee === 'gaffer' && lightingRequirementIds(brief, body).includes('__invalid_lighting_projection__')) {
    issue('lighting_requirement_ids', '灯光卡仍含当前 brief 中不存在的必见要求');
  }
  return issues;
}
