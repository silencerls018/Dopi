import { sourceText } from '../i18n/uiText'
import { VIDEO_PROMPT_SECTION_HEADINGS } from './videoPromptHeadings';

export const VIDEO_UNIT_PLAN_POLICY = 'performance-first/v1';
export type UnitFrame = { shot_id: string; state: string };
export type GenerationPlan = {
  schema: 'performance-unit-plan/v1';
  variants: Record<'15s' | '30s', { selection_reason: string; extra_unit_reason?: string }>;
};
type Shot = { shot_id: string; duration_seconds: number; audible_speaker: string };
type Unit = { unit_id: string; shot_ids: string[]; duration_seconds: number; prompt: string;
  audible_speakers?: string[]; start_frame?: UnitFrame; end_frame?: UnitFrame; end_reason?: string };
type Issue = { code: string; path: string; message: string; taskId?: string };
const record = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** A unit may contain alternating voices. Atomic CUTs retain their original
 * speaker; an empty or invented unit voice list cannot erase dialogue. */
export function unitSpeakers(value: Record<string, unknown>): string[] | null {
  if ('audible_speakers' in value) {
    if ('audible_speaker' in value || !Array.isArray(value.audible_speakers)
      || value.audible_speakers.some(v => typeof v !== 'string' || !v.trim())) return null;
    const names = value.audible_speakers.map(v => String(v).trim());
    return new Set(names).size === names.length ? names : null;
  }
  return typeof value.audible_speaker === 'string' ? (value.audible_speaker.trim() ? [value.audible_speaker.trim()] : []) : null;
}

export type UnitPartition = { shot_groups: string[][]; durations: number[] };
/** Search the entire remaining sequence instead of greedily filling this unit.
 * Three seconds is an editorial short-tail preference, not a provider limit.
 * Never modify, pad or drop a source interval to make a partition fit. */
export function planVideoUnitPartitions(shots: readonly Shot[], limit: 15 | 30,
  forbiddenBoundaryTimes: ReadonlySet<number> = new Set()): UnitPartition[] {
  type Candidate = UnitPartition & { cost: number };
  const plans: Candidate[][] = Array.from({ length: shots.length + 1 }, () => []);
  plans[shots.length] = [{ shot_groups: [], durations: [], cost: 0 }];
  const total = shots.reduce((sum, s) => sum + s.duration_seconds, 0);
  if (shots.some(s => !Number.isInteger(s.duration_seconds) || s.duration_seconds <= 0)) return [];
  let elapsed = 0;
  const ends = shots.map(s => (elapsed += s.duration_seconds));
  for (let i = shots.length - 1; i >= 0; i--) {
    let duration = 0;
    const candidates: Candidate[] = [];
    for (let j = i; j < shots.length; j++) {
      duration += shots[j].duration_seconds;
      if (duration > limit) break;
      if (duration < 3 && total >= 3) continue;
      if (j < shots.length - 1 && forbiddenBoundaryTimes.has(ends[j])) continue;
      for (const suffix of plans[j + 1]) candidates.push({
        shot_groups: [shots.slice(i, j + 1).map(s => s.shot_id), ...suffix.shot_groups],
        durations: [duration, ...suffix.durations], cost: (limit - duration) ** 2 + suffix.cost,
      });
    }
    candidates.sort((a, b) => a.durations.length - b.durations.length || a.cost - b.cost);
    plans[i] = candidates.slice(0, 3);
  }
  return plans[0].map(({ shot_groups, durations }) => ({ shot_groups, durations }));
}

function section(prompt: string, index: number): string {
  const start = prompt.indexOf(VIDEO_PROMPT_SECTION_HEADINGS[index]);
  if (start < 0) return '';
  const end = prompt.indexOf(VIDEO_PROMPT_SECTION_HEADINGS[index + 1] || '\u0000', start + 1);
  return prompt.slice(start + VIDEO_PROMPT_SECTION_HEADINGS[index].length, end < 0 ? undefined : end);
}

function validFrame(frame: unknown): frame is UnitFrame {
  if (!record(frame)) return false;
  const state = frame.state;
  return Object.keys(frame).sort().join(',') === 'shot_id,state'
    && typeof frame.shot_id === 'string' && Boolean(frame.shot_id.trim())
    && typeof state === 'string' && state.trim().length >= 40
    && ['机位', '人物', '道具', '光线', '表演', '声音'].every(label => state.includes(label));
}

/** Shared by submission, disk export and canvas parsing. Historical packages
 * remain readable; newly dispatched final tasks require this plan explicitly. */
export function validateGenerationPlan(plan: unknown, shots: readonly Shot[], variants: Record<'15s' | '30s', Unit[]>,
  issues: Issue[], taskId: string): plan is GenerationPlan {
  const before = issues.length;
  const fail = (code: string, path: string, message: string) => issues.push({ code, path, message, taskId });
  if (!record(plan) || plan.schema !== 'performance-unit-plan/v1' || !record(plan.variants)
    || Object.keys(plan).sort().join(',') !== 'schema,variants'
    || Object.keys(plan.variants).sort().join(',') !== '15s,30s') {
    fail('video_generation_plan', 'finalTask.result.generation_plan', '新交付须包含 performance-unit-plan/v1 的两版独立分段判断');
    return false;
  }
  const allIds = [...variants['15s'], ...variants['30s']].map(u => u.unit_id);
  const framesAtTime = new Map<number, UnitFrame>();
  if (new Set(allIds).size !== allIds.length) fail('video_unit_identity', 'finalTask.result.variants', '两版 unit_id 必须全局唯一');
  for (const limit of [15, 30] as const) {
    const variant = `${limit}s` as const, units = variants[variant], decision = plan.variants[variant];
    let elapsed = 0;
    const base = `finalTask.result.variants.${variant}`;
    if (!record(decision) || typeof decision.selection_reason !== 'string' || decision.selection_reason.trim().length < 12
      || Object.keys(decision).some(k => !['selection_reason', 'extra_unit_reason'].includes(k))) {
      fail('video_grouping_reason', `finalTask.result.generation_plan.variants.${variant}`, '分别说明此版断点保护了哪些对白、动作、反应以及后续剩余戏；不能只说不必填满');
    }
    const alternatives = planVideoUnitPartitions(shots, limit);
    if (units.length > 1 && units.some(u => u.duration_seconds < 3)) {
      fail('video_short_tail', base, alternatives.length
        ? `存在可避免的不足 3 秒短单元；完整保留表演并改用安全分组，例如 ${alternatives[0].durations.join('+')} 秒`
        : '当前技术 CUT 无法避免不足 3 秒短单元；请导演在完整时间轴中前移安全边界，不得删戏、加停顿或加速表演');
    }
    if (alternatives.length && units.length > alternatives[0].durations.length
      && (!record(decision) || typeof decision.extra_unit_reason !== 'string' || decision.extra_unit_reason.trim().length < 24)) {
      fail('video_fragmented_units', base, `本版可完整分为 ${alternatives[0].durations.join('+')} 秒；如须保留更多单元，在 extra_unit_reason 具体解释为何这些可行合并损害表演，禁止按 CUT 或说话人机械拆条`);
    }
    for (let i = 0; i < units.length; i++) {
      const unit = units[i], path = `${base}[${i}]`, previous = units[i - 1];
      const startTime = elapsed;
      elapsed += unit.duration_seconds;
      if (!unit.audible_speakers) fail('video_unit_speakers', `${path}.audible_speakers`, '新单元必须使用 audible_speakers 数组，按首次发声顺序列全人物；无人说话用 []');
      if (typeof unit.end_reason !== 'string' || unit.end_reason.trim().length < 8) fail('video_boundary_reason', `${path}.end_reason`, '说明此处为何适合交接，以及后续动作/反应如何完整保留；末条说明剧情收束');
      if (!validFrame(unit.start_frame) || !validFrame(unit.end_frame)) {
        fail('video_boundary_frame', path, 'start_frame/end_frame 须包含 shot_id 和完整 state；state 明写机位、人物、道具、光线、表演、声音的可见可听状态');
        continue;
      }
      const expectedStart = previous?.end_frame?.shot_id ?? unit.shot_ids[0];
      if (unit.start_frame.shot_id !== expectedStart || unit.end_frame.shot_id !== unit.shot_ids.at(-1)) {
        fail('video_boundary_shot', path, '末帧属于本单元最后一个 CUT；后条首帧必须使用前条末帧的同一镜头，叙事切镜放入后条内部');
      }
      if (previous && (!validFrame(previous.end_frame) || unit.start_frame.state !== previous.end_frame.state
        || unit.start_frame.shot_id !== previous.end_frame.shot_id)) {
        fail('video_boundary_mismatch', `${path}.start_frame`, '相邻提示词的末帧与首帧必须逐字一致，禁止机位、人物手位、光线或表演状态跳变');
      }
      for (const [time, frame] of [[startTime, unit.start_frame], [elapsed, unit.end_frame]] as const) {
        const shared = framesAtTime.get(time);
        if (shared && (shared.shot_id !== frame.shot_id || shared.state !== frame.state)) {
          fail('video_variant_state_mismatch', path, `两版在同一剧情时刻 ${time} 秒的画面状态不一致；只能改变分组，不能改变机位、站位或表演事实`);
        } else framesAtTime.set(time, frame);
      }
      if (!section(unit.prompt, 3).includes(unit.start_frame.state)) fail('video_boundary_start_prompt', `${path}.prompt`, '把 start_frame.state 完整写入首帧与场面调度；不能只在 metadata 声称连续');
      if (!section(unit.prompt, 14).includes(unit.end_frame.state)) fail('video_boundary_end_prompt', `${path}.prompt`, '把 end_frame.state 完整写入正向约束的末帧锁定；交接状态必须进入实际投喂正文');
    }
  }
  return issues.length === before;
}

/** Check the actual prompt text against the director's immutable performance
 * timeline, not merely its declared CUT ids and total duration. */
export function validateUnitPerformanceCoverage(variants: Record<'15s' | '30s', Unit[]>, blocks: readonly {
  block_id: string; kind: string; start_seconds: unknown; end_seconds: unknown; text?: string; cut_forbidden?: boolean;
}[], issues: Issue[], taskId: string): void {
  const compact = (v: string) => v.replace(/\s/gu, '');
  for (const variant of ['15s', '30s'] as const) {
    let start = 0;
    variants[variant].forEach((unit, index) => {
      const end = start + unit.duration_seconds, path = `finalTask.result.variants.${variant}[${index}].prompt`;
      const expectedLines = new Map<string, number>();
      for (const block of blocks) {
        const from = Number(block.start_seconds), to = Number(block.end_seconds);
        if (from >= end || to <= start) continue;
        if ((block.kind === 'dialogue' || block.cut_forbidden) && (from < start || to > end)) {
          issues.push({ code: 'video_unit_splits_performance', path, taskId,
            message: sourceText('theGenerationBoundaryCutsOffSCompleteDialogue', { value1: block.block_id }) });
        }
        if (block.kind === 'dialogue' && block.text && from >= start && to <= end) {
          const line = compact(block.text);
          if (line) expectedLines.set(line, (expectedLines.get(line) || 0) + 1);
        }
      }
      const audio = compact(section(unit.prompt, 11));
      for (const [line, count] of expectedLines) if (audio.split(line).length - 1 < count) {
        issues.push({ code: 'video_unit_dialogue_missing', path, taskId,
          message: sourceText('preserveAllDialogueAndRepetitionsVerbatimInThe', { value1: line }) });
      }
      start = end;
    });
  }
}
