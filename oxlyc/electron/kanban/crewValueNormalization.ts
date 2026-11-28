/** Deterministic unit conversion only. Never infer missing values or discard prose. */
export function crewDurationSeconds(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== 'string') return null;
  const source = value.normalize('NFKC').trim().toLowerCase();
  // Accept a time interval only when its optional stated duration agrees.
  // Never discard a contradictory annotation such as 0–8 秒（7 秒）.
  const interval = /^(\d+(?:\.\d+)?)\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*(?:秒|s|seconds?)(?:\s*\((\d+(?:\.\d+)?)\s*(?:秒|s|seconds?)\))?$/.exec(source);
  if (interval) {
    const seconds = Number(interval[2]) - Number(interval[1]);
    return seconds >= 0 && (!interval[3] || Math.abs(Number(interval[3]) - seconds) < 0.000001) ? seconds : null;
  }
  // Existing handoffs may spell out the CUT sum. Check the sum, never blindly
  // strip parentheses (which could conceal a contradictory duration).
  const annotated = /^([^()]+)\(([^()]+)\)$/.exec(source);
  if (annotated) {
    const total = crewDurationSeconds(annotated[1]);
    const terms = annotated[2].split('+');
    const values = terms.map(term => {
      const match = /^\s*cut[_-][\w-]+\s+(\d+(?:\.\d+)?\s*(?:秒|s|seconds?))\s*$/.exec(term);
      return match ? crewDurationSeconds(match[1]) : null;
    });
    return total !== null && terms.length > 1 && values.every(n => n !== null)
      && Math.abs(values.reduce<number>((sum, n) => sum + (n ?? 0), 0) - total) < 0.000001 ? total : null;
  }
  const scalar = /^(\d+(?:\.\d+)?)\s*(?:s|sec|secs|second|seconds|秒|秒钟)?$/.exec(source);
  if (scalar) {
    const seconds = Number(scalar[1]);
    return Number.isFinite(seconds) ? seconds : null;
  }
  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(source);
  if (!clock || Number(clock[2]) >= 60 || Number(clock[3]) >= 60) return null;
  const seconds = Number(clock[1] || 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]);
  return Number.isFinite(seconds) ? seconds : null;
}

/** Preserve invalid input for the validator to report; do not replace it with zero. */
export function normalizeCrewSeconds(value: unknown): unknown {
  return crewDurationSeconds(value) ?? value;
}
