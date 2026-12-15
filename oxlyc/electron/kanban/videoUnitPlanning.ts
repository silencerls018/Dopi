import { sourceText } from '../i18n/uiText'
import { VIDEO_PROMPT_SECTION_HEADINGS } from './videoPromptHeadings';

export type UnitFrame = { shot_id: string; state: string };
export type GenerationPlan = {
  schema: 'performance-unit-plan/v1';
  variants: Record<'15s' | '30s', { selection_reason: string; extra_unit_reason?: string }>;
};
type Shot = { shot_id: string; duration_seconds: number; audible_speaker: string };
type Unit = { duration_seconds: number; prompt: string };
type Issue = { code: string; path: string; message: string; taskId?: string };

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
