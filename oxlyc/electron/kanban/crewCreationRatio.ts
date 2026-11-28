/** Creation vs idle tool counts from worker model-progress (diagnostics only). */

export type CrewToolRatio = {
  creation_tools: number;
  idle_tools: number;
  last_tool?: string;
  ratio?: number | null;
};

export type ModelProgressLike = {
  tool_ratio?: Partial<CrewToolRatio> | null;
  idle_requests?: number;
  content_versions?: unknown[];
  length_failures?: number;
};

/** Pure reader: never throws; missing/invalid progress → null. */
export function readCrewCreationRatio(progress: ModelProgressLike | null | undefined): CrewToolRatio | null {
  if (!progress || typeof progress !== 'object') return null;
  const raw = progress.tool_ratio;
  if (!raw || typeof raw !== 'object') return null;
  const creation = Number(raw.creation_tools);
  const idle = Number(raw.idle_tools);
  if (!Number.isFinite(creation) || !Number.isFinite(idle) || creation < 0 || idle < 0) return null;
  const total = creation + idle;
  return {
    creation_tools: creation,
    idle_tools: idle,
    ...(typeof raw.last_tool === 'string' && raw.last_tool ? { last_tool: raw.last_tool } : {}),
    ratio: total > 0 ? creation / total : null,
  };
}

/** Summarize for diagnostics panels; write failures elsewhere must not block tasks. */
export function formatCrewCreationRatio(ratio: CrewToolRatio | null): string {
  if (!ratio) return '';
  const pct = ratio.ratio == null ? '—' : `${Math.round(ratio.ratio * 100)}%`;
  return `creation ${ratio.creation_tools} / idle ${ratio.idle_tools} (${pct})`;
}
