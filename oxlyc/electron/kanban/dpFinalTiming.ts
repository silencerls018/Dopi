import type { CrewBriefContract, CrewContractIssue } from './crewContractTypes';
import { validateDirectorTemplate, validateTemplateUnit, validateTemplateCamera } from './crewPromptTemplate';
import { DEFAULT_PROMPT_TARGET_DURATION_SECONDS, promptTargetDurationSeconds } from '../shared/promptDuration';

export const DP_FINAL_TIMING = 'dp-final-timing/v1';
type Rec = Record<string, unknown>;
const rows = (value: unknown): Rec[] => Array.isArray(value) ? value.map(item => item && typeof item === 'object' && !Array.isArray(item) ? item as Rec : {}) : [];
const visualShotCount = (cut?: Rec): number => rows(cut?.visual_shots).length || 1;
const visualFormatMode = (count: number): 'single_continuous_take' | 'controlled_multi_shot_sequence' =>
  count === 1 ? 'single_continuous_take' : 'controlled_multi_shot_sequence';
export const dpFinalTiming = (brief: { timing_owner?: unknown }) => brief.timing_owner === DP_FINAL_TIMING;
export const dpFinalTimingBody = (body?: string | null) => /^\s*timing_owner:\s*dp-final-timing\/v1\s*$/m.test(body || '');

/** Only materialize a schedule from a validated DP handoff, never from defaults. */
export function resolveDpTiming(brief: CrewBriefContract, dp: Rec, acting?: Rec): CrewBriefContract {
  if (!dpFinalTiming(brief)) throw new Error('只接受摄影最终定时的当前流程');
  const cuts = rows(dp.cuts);
  const plan = dp.prompt_plan as Rec;
  return { ...brief, total_duration: dp.total_duration,
    format_mode: visualFormatMode(cuts.reduce((count, cut) => count + visualShotCount(cut), 0)),
    cut_plan: brief.cut_plan.map((cut, index) => {
      const events = rows(rows(acting?.cuts).find(c => c.cut_id === cut.cut_id)?.events);
      const speakers = [...new Set(events.filter(e => e.dialogue).map(e => String(e.speaker)))];
      return { ...cut, duration: cuts[index]?.duration,
        ...(acting ? { audible_speaker: speakers[0] || '', audible_speakers: speakers } : {}) };
    }),
    prompt_plan: { ...plan, units: rows(plan?.units).map(unit => ({ ...unit,
      format_mode: visualFormatMode((Array.isArray(unit.shot_ids) ? unit.shot_ids : []).reduce<number>(
        (count, id) => count + visualShotCount(cuts.find(cut => cut.cut_id === id)), 0)),
    })) } };
}

export function validateUntimedDirector(brief: CrewBriefContract, issues: CrewContractIssue[], taskId: string): void {
  validateDirectorTemplate(brief as unknown as Rec, issues, taskId);
  const fail = (path: string, message: string) => issues.push({ code: 'creative_contract', path, message, taskId });
  const style = (path: string, message: string) => issues.push({ code: 'creative_style', severity: 'warning', path, message, taskId });
  const cuts = rows(brief.cut_plan), blocks = rows(brief.performance_blocks);
  if (brief.target_duration_seconds !== undefined && promptTargetDurationSeconds(brief.target_duration_seconds) === null) fail('brief.target_duration_seconds', '目标时长须为正整数秒');
  const ids = cuts.map(c => c.cut_id);
  if (!ids.length || ids.some(id => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) fail('brief.cut_plan', '导演须提供有序、唯一的分镜标识');
  if (cuts.some(c => c.duration !== undefined && c.duration !== null && c.duration !== '')
    || (brief.total_duration !== undefined && brief.total_duration !== 0 && brief.total_duration !== null && brief.total_duration !== '')
    || brief.prompt_plan !== undefined) style('brief', '导演交接附有秒数或分组；保留原创作，最终时长与分组以摄影交接为准');
  for (const [i, cut] of cuts.entries()) {
    for (const key of ['dramatic_intent', 'acting_focus', 'physical_anchor']) {
      if (typeof cut[key] !== 'string' || !String(cut[key]).trim()) fail(`brief.cut_plan[${i}].${key}`, '交接须说明戏剧目的、表演重点和人物物理位置');
    }
  }
  for (const block of blocks) {
    if (!ids.includes(block.cut_id)) fail('brief.performance_blocks.cut_id', '表演重点须引用本轮分镜');
    if (block.start_seconds !== undefined || block.end_seconds !== undefined) style('brief.performance_blocks', '导演表演重点附有时间窗；最终时间窗由摄影安排，保留原文供复核');
    if (block.kind === 'dialogue' && (!block.text || !block.audible_speaker)) fail('brief.performance_blocks', '对白须保留原文与说话人');
  }
}

export function validateDpSchedule(dp: Rec, acting: Rec | undefined, issues: CrewContractIssue[], taskId: string, brief?: CrewBriefContract): void {
  const fail = (path: string, message: string) => issues.push({ code: 'creative_contract', path, message, taskId });
  const difference = (path: string, message: string) => issues.push({ code: 'creative_difference', severity: 'warning', path, message, taskId });
  const style = (path: string, message: string) => issues.push({ code: 'creative_style', severity: 'warning', path, message, taskId });
  const target = promptTargetDurationSeconds(brief?.target_duration_seconds) ?? DEFAULT_PROMPT_TARGET_DURATION_SECONDS;
  const cuts = rows(dp.cuts), ids = cuts.map(c => c.cut_id), units = rows((dp.prompt_plan as Rec)?.units);
  if (!ids.length || ids.some(id => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) fail('result.cuts', '摄影分镜标识须非空且唯一');
  const actualDurations = cuts.map(cut => cut.duration);
  if (actualDurations.some(value => promptTargetDurationSeconds(value) === null)
    || promptTargetDurationSeconds(dp.total_duration) === null
    || dp.total_duration !== actualDurations.reduce<number>((sum, value) => sum + Number(value), 0)) fail('result.total_duration', '摄影实际正整数时长须等于全部镜头之和');
  if (!units.length || JSON.stringify(units.flatMap(u => u.shot_ids)) !== JSON.stringify(ids)) fail('result.prompt_plan.units', '摄影最终分组须按顺序完整覆盖每个镜头一次');
  for (const [i, unit] of units.entries()) {
    const group = Array.isArray(unit.shot_ids) ? unit.shot_ids : [];
    const visualCount = group.reduce((count: number, id: unknown) => count + visualShotCount(cuts.find(cut => cut.cut_id === id)), 0);
    const duration = group.reduce((sum: number, id: unknown) => sum + Number(cuts.find(c => c.cut_id === id)?.duration || 0), 0);
    const path = `result.prompt_plan.units[${i}]`;
    if (!group.length || !Number.isSafeInteger(duration) || duration <= 0) fail(path, '摄影最终生成单元须有完整镜头和正整数实际秒数');
    else if (duration !== target) difference(path, `最新单元实际 ${duration} 秒，目标 ${target} 秒；保留完整剧情并提醒差异`);
    if (unit.format_mode !== visualFormatMode(visualCount)) style(path, '实际视觉镜头数量与所标单元形式不同；保留最新分组并提醒复核');
    if (brief) validateTemplateUnit(brief as unknown as Rec, unit, issues, taskId, path);
    else fail(path, '缺少本轮导演模板');
    const previous = units[i - 1];
    if (previous && previous.context_id === unit.context_id) {
      const merged = [...(Array.isArray(previous.shot_ids) ? previous.shot_ids : []), ...group];
      const total = merged.reduce((sum: number, id: unknown) => sum + Number(cuts.find(c => c.cut_id === id)?.duration || 0), 0);
      if (total <= target && !String(unit.split_reason ?? '').trim()) style(path, `同语境相邻单元合计 ${total} 秒，可按 ${target} 秒目标考虑合并；保留最新分组并提醒复核`);
    }
  }

  for (const [i, cut] of cuts.entries()) {
    const path = `result.cuts[${i}]`;
    const actorCut = rows(acting?.cuts).find(c => c.cut_id === cut.cut_id);
    if (typeof cut.editorial_reason !== 'string' || !cut.editorial_reason.trim()) {
      style(path + '.editorial_reason', '摄影未说明保留一镜或拆分多镜的节奏判断；保留交付并提醒复核');
    }
    if (cut.visual_shots !== undefined) {
      const visuals = rows(cut.visual_shots);
      if (!Array.isArray(cut.visual_shots) || !visuals.length) fail(path + '.visual_shots', '可选视觉子镜须为非空数组；保留一镜可省略本栏目');
      if (visuals.some(shot => promptTargetDurationSeconds(shot.duration) === null)
        || visuals.reduce((sum, shot) => sum + Number(shot.duration), 0) !== cut.duration) {
        fail(path + '.visual_shots.duration', '视觉子镜须为正整数秒，其时长之和须等于原分镜时长');
      }
      for (const [j, shot] of visuals.entries()) {
        const shotPath = `${path}.visual_shots[${j}]`;
        if (shot.visual_shots !== undefined) fail(shotPath + '.visual_shots', '视觉子镜不能再嵌套子镜');
        validateTemplateCamera(shot, issues, taskId, shotPath);
        for (const key of ['performance', 'continuity_in', 'continuity_out']) {
          if (typeof shot[key] !== 'string' || !String(shot[key]).trim()) fail(shotPath + '.' + key, '视觉子镜须交代可见表演与前后连续状态');
        }
      }
    }
    if (cut.continuous_audio_event_ids !== undefined) {
      const audioIds = cut.continuous_audio_event_ids;
      const events = rows(actorCut?.events);
      if (!Array.isArray(audioIds) || new Set(audioIds).size !== audioIds.length
        || audioIds.some(id => typeof id !== 'string' || !id.trim()
          || !events.some(event => event.event_id === id && ['voiceover_text', 'dialogue'].some(key => typeof event[key] === 'string' && String(event[key]).trim())))) {
        fail(path + '.continuous_audio_event_ids', '连续声音须引用本分镜真实且唯一的旁白或对白事件');
      }
      if (Array.isArray(audioIds) && audioIds.length && !rows(cut.visual_shots).length) {
        fail(path + '.continuous_audio_event_ids', '连续声音分离须同时提供视觉子镜，避免整段表演重复朗读');
      }
    }
    for (const sync of rows(cut.performance_sync)) {
      const event = rows(actorCut?.events).find(e => e.event_id === sync.event_id);
      const start = sync.start_seconds, end = sync.end_seconds;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || Number(start) < 0 || Number(end) <= Number(start)
        || Number(end) > Number(cut.duration)) fail(`result.cuts[${i}].performance_sync`, '摄影须给每个事件安排镜头内的整数时间窗');
      if (event && Number(end) - Number(start) < Number(event.end_seconds) - Number(event.start_seconds)) difference(`result.cuts[${i}].performance_sync`, '最新摄影时间窗短于原表演估时；保留交付并提醒表演与摄影复核');
    }
    const keys = ['sound'];
    for (const key of keys) if (typeof cut[key] !== 'string' || !String(cut[key]).trim()) fail(`result.cuts[${i}].${key}`, '须交代本镜构图层次与声音触发');
    if (brief) validateTemplateCamera(cut, issues, taskId, `result.cuts[${i}]`);
  }
}
