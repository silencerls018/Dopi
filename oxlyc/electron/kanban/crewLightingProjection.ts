import type { CrewBriefContract } from './crewContractTypes';

/** The same department projection governs dispatch, submission and export. */
export function lightingRequirementIds(brief: CrewBriefContract, body?: string | null): string[] {
  const all = brief.director_shot_plan.flatMap(shot => shot.must_see_requirements.map(r => r.requirement_id));
  const explicit = body?.match(/^lighting_requirement_ids:\s*(\[[^\n]*\])\s*$/m);
  if (explicit) {
    let ids: unknown;
    try {
      ids = JSON.parse(explicit[1]);
    } catch {
      // The human-readable task body also permits YAML-style [R1, R2]. Only
      // already-known literal IDs are accepted; never evaluate expressions.
      ids = explicit[1].slice(1, -1).split(',').map(id => id.trim());
    }
    if (Array.isArray(ids) && ids.every(id => typeof id === 'string') && new Set(ids).size === ids.length
      && ids.every(id => all.includes(id))) return ids;
    return ['__invalid_lighting_projection__'];
  }
  if (!body?.includes('department_projection: gaffer/v1')) return all;
  // Legacy human-readable department cards already select a subset. Respect it.
  return all.filter(id => new RegExp(`(?<![\\w-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'u').test(body));
}
