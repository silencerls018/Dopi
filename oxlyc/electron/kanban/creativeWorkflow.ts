import { validateTemplatePerformance } from './crewPromptTemplate';
import type { CrewBriefContract, CrewContractIssue, CrewKanbanTaskRow } from './crewContractTypes';
import { crewDurationSeconds } from './crewValueNormalization';
import { dpFinalTiming, validateUntimedDirector, validateDpSchedule } from './dpFinalTiming';
export const CREATIVE_WORKFLOW = 'director-acting-dp/v1';
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : {};
const list = (v: unknown): Rec[] => Array.isArray(v) ? v.map(rec) : [];
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const creativeBody = (body?: string | null) => /^\s*creative_workflow:\s*director-acting-dp\/v1\s*$/m.test(body || '');
export const PROGRAM_ASSEMBLER = 'oxlyc-program-assembly';
export const programAssemblyBody = (body?: string | null) => /^\s*execution_mode:\s*program_assembly\/v1\s*$/m.test(body || '');
export const creativeFinalAssignee = (body?: string | null) => programAssemblyBody(body) ? PROGRAM_ASSEMBLER : 'film-director';
export function taskResult(task?: CrewKanbanTaskRow): Rec {
  try { return rec(JSON.parse(task?.result || '{}')); } catch { return {}; }
}
export function creativeSchema(role: string, brief?: { creative_workflow?: unknown } | null): string {
  return role === 'gaffer' ? brief?.creative_workflow === CREATIVE_WORKFLOW ? 'performance-handoff/v2' : 'lighting-handoff/v2'
    : role === 'cinematographer' ? 'cinematography-handoff/v2' : 'production-design-canvas/v1';
}
export function departmentLinked(task: CrewKanbanTaskRow, rootId: string, tasks: readonly CrewKanbanTaskRow[], creative: boolean): boolean {
  const ids = task.parents ?? task.parent_ids ?? [];
  if (!creative || task.assignee !== 'cinematographer') return ids.length === 1 && ids[0] === rootId;
  if (ids.length !== 2 || !ids.includes(rootId) || new Set(ids).size !== 2) return false;
  const actor = tasks.find(t => t.id === ids.find(id => id !== rootId));
  return actor?.assignee === 'gaffer' && departmentLinked(actor, rootId, tasks, false);
}
function reporter(issues: CrewContractIssue[], taskId: string) {
  return (path: string, message: string) => issues.push({ code: 'creative_contract', path, message, taskId });
}
export function validateCreativePlan(brief: Rec | CrewBriefContract, issues: CrewContractIssue[], taskId: string): void {
  if (!dpFinalTiming(brief)) reporter(issues, taskId)('brief.timing_owner', '只接受当前摄影最终定时流程');
  validateUntimedDirector(brief as CrewBriefContract, issues, taskId);
}
export function validateCreativeHandoff(result: Rec, role: string, brief: CrewBriefContract, taskId: string, issues: CrewContractIssue[], acting?: Rec): void {
  const fail = reporter(issues, taskId);
  const difference = (path: string, message: string) => issues.push({ code: 'creative_difference', severity: 'warning', path, message, taskId });
  if (!dpFinalTiming(brief)) fail('brief.timing_owner', '旧流程不能进入当前交接');
  for (const [key, value] of Object.entries({ schema: creativeSchema(role, brief), role, task_id: taskId,
    root_task_id: brief.brief_id, brief_id: brief.brief_id, brief_hash: brief.brief_hash,
    task_kind: brief.task_kind, format_mode: brief.format_mode })) {
    if (result[key] !== value) fail(`result.${key}`, `${key} 与本轮交接身份不一致`);
  }
  if (result.status !== 'complete') fail('result.status', '本岗正式交接须标记 complete');
  if (!Array.isArray(result.director_decisions_needed)) fail('result.director_decisions_needed', '导演待裁决事项须为数组');
  else if (result.director_decisions_needed.length) difference('result.director_decisions_needed', '最新交付仍有导演待裁决事项；保留交付并提醒复核');
  if (!Array.isArray(result.continuity_locks)) fail('result.continuity_locks', '须提交连续性约束数组');
  const cuts = list(result.cuts), seen = new Set<string>();
  {
    const durations = cuts.map(c => c.duration);
    if (durations.some(d => !Number.isSafeInteger(d) || Number(d) <= 0)
      || !Number.isSafeInteger(result.total_duration)
      || result.total_duration !== durations.reduce<number>((sum, d) => sum + Number(d), 0)) fail('result.total_duration', '本岗实际时长须为正整数，总时长须等于全部分镜之和；不按目标截断剧情');
    if (role === 'cinematographer') validateDpSchedule(result, acting, issues, taskId, brief);
  }
  if (!equal(cuts.map(c => c.cut_id), brief.cut_plan.map(c => c.cut_id))) fail('result.cuts', '交接须按原顺序覆盖全部分镜');
  const text = (r: Rec, key: string, path: string) => { if (typeof r[key] !== 'string' || !String(r[key]).trim()) fail(path + '.' + key, '须提供具体创作描述'); };
  cuts.forEach((c, i) => {
    const path = `result.cuts[${i}]`, duration = crewDurationSeconds(c.duration) || 0;
    for (const key of ['continuity_in', 'continuity_out']) text(c, key, path);
    if (role === 'gaffer') {
      validateTemplatePerformance(c, issues, taskId, path);
      if (!Array.isArray(c.events)) fail(path + '.events', '表演事件须为数组');
      const events = list(c.events);
      if (!events.length) text(c, 'not_applicable_reason', path);
      let previous = -1;
      for (const e of events) {
        if (typeof e.event_id !== 'string' || !e.event_id || seen.has(e.event_id)) fail(path + '.events', '事件标识须非空且整份交接唯一');
        seen.add(String(e.event_id));
        for (const k of ['subject', 'trigger', 'action', 'continuity_in', 'continuity_out']) text(e, k, path + '.events');
        const a = e.start_seconds, b = e.end_seconds;
        if (typeof a !== 'number' || typeof b !== 'number' || !Number.isSafeInteger(a) || !Number.isSafeInteger(b)
          || a < 0 || a < previous || a >= b || b > duration) fail(path + '.events', '事件按开始时间排列，正整数秒时间窗须在本分镜内');
        previous = Number(a);
        if (!['must_show', 'optional', 'withhold'].includes(String(e.visibility))) fail(path + '.events', '须指定事件可见性');
        if (e.dialogue) for (const k of ['speaker', 'dialogue', 'delivery']) text(e, k, path + '.events');
      }
    } else {
      for (const k of ['framing', 'angle', 'focus', 'movement']) text(rec(c.camera), k, path + '.camera');
      text(c, 'lighting', path);
      if (!Array.isArray(c.performance_sync)) fail(path + '.performance_sync', '须提交逐事件摄影响应数组');
      const syncs = list(c.performance_sync);
      const events = list(list(acting?.cuts).find(x => x.cut_id === c.cut_id)?.events);
      if (acting && !equal(syncs.map(s => s.event_id).sort(), events.map(e => e.event_id).sort())) fail(path, '摄影必须逐一覆盖本分镜的表演事件');
      for (const [syncIndex, s] of syncs.entries()) {
        for (const k of ['framing_and_visibility', 'focus', 'movement', 'trigger']) text(s, k, path + '.performance_sync');
        const event = events.find(e => e.event_id === s.event_id);
        const coveragePath = `${path}.performance_sync[${syncIndex}].coverage_status`;
        if (!['covered', 'partial', 'not_covered', 'withheld'].includes(String(s.coverage_status))) {
          fail(coveragePath, `事件 ${s.event_id} 的 coverage_status 无效；只允许 covered、partial、not_covered、withheld`);
        } else if (event?.visibility === 'must_show' && s.coverage_status !== 'covered') {
          difference(coveragePath, `事件 ${s.event_id} 原要求 must_show，最新摄影覆盖为 ${s.coverage_status}；保留最新交付并提醒导演复核`);
        } else if (event?.visibility === 'withhold' && s.coverage_status !== 'withheld') {
          difference(coveragePath, `事件 ${s.event_id} 原要求 withhold，最新摄影覆盖为 ${s.coverage_status}；保留最新交付并提醒导演复核`);
        }
      }
    }
  });
  if (role === 'cinematographer' && acting && result.performance_source_task_id !== acting.task_id) fail('result.performance_source_task_id', '摄影读取的表演任务与真实依赖不一致');
  if (role === 'gaffer') {
    const cleanSpeaker = (s: unknown) => String(s || '').trim();
    const cleanDialogue = (s: unknown) => String(s || '').trim();
    const expected = brief.performance_blocks.filter(b => b.kind === 'dialogue').map(b => [cleanSpeaker(b.audible_speaker), cleanDialogue(b.text)]);
    const actual = cuts.flatMap(c => list(c.events)).filter(e => e.dialogue).map(e => [cleanSpeaker(e.speaker), cleanDialogue(e.dialogue)]);
    {
      const expectedCuts = brief.performance_blocks.filter(b => b.kind === 'dialogue').map(b => b.cut_id);
      const actualCuts = cuts.flatMap(c => list(c.events).filter(e => e.dialogue).map(() => c.cut_id));
      if (!equal(expectedCuts, actualCuts)) difference('result.cuts.events.dialogue', '最新台词所属分镜与导演原交接不同；保留最新交付并提醒差异');
    }
    if (expected.length !== actual.length) {
      difference('result.cuts.events.dialogue', `对白事件数量不同：导演 ${expected.length} 条，最新表演 ${actual.length} 条；保留最新交付并提醒复核`);
    } else {
      expected.forEach(([speaker, dialogue], index) => {
        if (speaker !== actual[index]?.[0]) difference('result.cuts.events.dialogue', `第 ${index + 1} 条对白说话人与导演原交接不同（原为“${speaker}”）；保留最新交付并提醒复核`);
        if (dialogue !== actual[index]?.[1]) difference('result.cuts.events.dialogue', `第 ${index + 1} 条对白与导演原文不同；保留最新台词并提醒差异`);
      });
    }
  }
}
