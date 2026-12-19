import { normalizeCrewSeconds } from './crewValueNormalization';

type ObjectValue = Record<string, unknown>;
const object = (v: unknown): v is ObjectValue => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Strict JSON only. Recovery of wrapped or malformed input belongs to the caller. */
export function parseBareJsonObject(value: unknown): ObjectValue | null {
  if (typeof value !== 'string') return null;
  const source = value.trim();
  if (!source.startsWith('{') || !source.endsWith('}')) return null;
  try {
    const parsed: unknown = JSON.parse(source);
    return object(parsed) ? normalizeCrewDelivery(parsed) : null;
  } catch {
    return null;
  }
}

/** Mechanical conversion only: preserve creative prose byte for byte. */
export function normalizeCrewDelivery(value: ObjectValue): ObjectValue {
  let result = structuredClone(value);
  // Some director completions put a complete plan under submission while
  // leaving the outer object stamped as a brief. Keep authored side data and
  // promote only an unambiguous plan whose identity agrees with the outer row.
  if (result.schema === 'crew-brief/v3' && !('cut_plan' in result)
    && object(result.submission) && result.submission.schema === 'director-plan/v1'
    && object(result.submission.brief) && result.submission.brief.schema === 'crew-brief/v3'
    && Array.isArray(result.submission.brief.cut_plan) && (object(result.submission.brief.prompt_plan) || result.submission.brief.timing_owner === 'dp-final-timing/v1')) {
    for (const key of ['brief_id', 'brief_hash', 'creative_workflow', 'delivery_policy']) {
      if (key in result && key in result.submission.brief && result[key] !== result.submission.brief[key]) {
        throw new Error(`导演提交外层与内层身份冲突：${key}`);
      }
    }
    result = { ...result, ...result.submission };
  }
  // The root slot is uniquely typed. Recover an omitted wrapper, preserving all
  // authored fields; an explicit brief (including an invalid one) is never replaced.
  if (result.schema === 'director-plan/v1' && !('brief' in result)
    && result.creative_workflow === 'director-acting-dp/v1'
    && Array.isArray(result.cut_plan) && (object(result.prompt_plan) || result.timing_owner === 'dp-final-timing/v1')) {
    result = { schema: 'director-plan/v1', brief: { ...result, schema: 'crew-brief/v3' } };
  }
  const brief = result.schema === 'crew-brief/v3' ? result
    : result.schema === 'director-plan/v1' && object(result.brief) ? result.brief : null;
  // An absent asset binding means a text reference. Restore that bookkeeping
  // value without inventing an asset name or changing the authored description.
  if (brief && object(brief.prompt_template) && brief.prompt_template.schema === 'video-prompt-template/v2'
    && Array.isArray(brief.prompt_template.contexts)) {
    for (const context of brief.prompt_template.contexts) {
      if (!object(context) || !Array.isArray(context.references)) continue;
      for (const reference of context.references) {
        if (object(reference) && reference.tag == null) reference.tag = '';
      }
    }
  }
  // A uniquely typed slot: restore only an omitted discriminator, never a
  // supplied incompatible version or any creative position/action.
  if (brief && object(brief.blocking_plan) && brief.blocking_plan.schema === undefined
    && Array.isArray(brief.blocking_plan.scenes) && Array.isArray(brief.blocking_plan.changes)) {
    brief.blocking_plan.schema = 'actor-blocking/v1';
  }
  // A known producer sometimes nests the exact timeline under acting_direction.
  // Copy it only when absent at the contract location; never replace an explicit
  // timeline or invent beats. The normal submission/export validation still runs.
  if (brief?.schema === 'crew-brief/v3' && !('performance_blocks' in brief)
    && object(brief.acting_direction) && brief.acting_direction.schema === 'acting-direction-handoff/v2'
    && Array.isArray(brief.acting_direction.performance_blocks)) {
    brief.performance_blocks = structuredClone(brief.acting_direction.performance_blocks);
  }
  // Segment ordinals are bookkeeping within each director shot, never the
  // total CUT count of the film. Recompute only when timing proves a complete,
  // unambiguous partition; keep malformed timing for the normal contract error.
  if (result.schema === 'director-plan/v1' && object(result.brief)) {
    const brief = result.brief;
    if (Array.isArray(brief.cut_plan) && Array.isArray(brief.director_shot_plan)) {
      const groups = new Map<string, ObjectValue[]>();
      let cursor = 0, valid = true;
      for (const cut of brief.cut_plan) {
        if (!object(cut)) { valid = false; break; }
        const shot = brief.director_shot_plan.filter(s => object(s) && s.shot_id === cut.director_shot_id);
        const duration = normalizeCrewSeconds(cut.duration);
        if (shot.length !== 1 || typeof duration !== 'number' || duration <= 0
          || typeof shot[0].start_seconds !== 'number' || typeof shot[0].end_seconds !== 'number'
          || cursor < shot[0].start_seconds || cursor + duration > shot[0].end_seconds) { valid = false; break; }
        const key = String(cut.director_shot_id), parts = groups.get(key) || [];
        parts.push(cut); groups.set(key, parts); cursor += duration;
      }
      if (valid && brief.director_shot_plan.every(s => object(s) && groups.has(String(s.shot_id))
        && groups.get(String(s.shot_id))!.reduce((sum, cut) => sum + Number(normalizeCrewSeconds(cut.duration)), 0) === Number(s.end_seconds) - Number(s.start_seconds))) {
        for (const parts of groups.values()) parts.forEach((cut, index) => { cut.segment_index = index + 1; cut.segment_count = parts.length; });
      }
    }
  }
  if (/^(cinematography|lighting|performance)-handoff\/v2$/.test(String(result.schema))) {
    const listLock = (item: ObjectValue) => {
      if (typeof item.continuity_locks === 'string' && item.continuity_locks.trim()) {
        item.continuity_locks = [item.continuity_locks];
      }
    };
    listLock(result);
    if ('total_duration' in result) result.total_duration = normalizeCrewSeconds(result.total_duration);
    if (Array.isArray(result.cuts)) for (const cut of result.cuts) {
      if (object(cut)) {
        listLock(cut);
        if ('duration' in cut) cut.duration = normalizeCrewSeconds(cut.duration);
      }
    }
  }
  return result;
}
