import type { CrewBriefContract, CrewKanbanTaskLink, CrewKanbanTaskRow } from './crewContractTypes';
import type { VideoPromptReferenceAsset } from './videoPromptPackage';
import { isAssetReferenceTag } from '../shared/assetReferenceName';

type RecordValue = Record<string, unknown>;
type SourceField = 'source_context_ids' | 'source_cut_ids';
const record = (value: unknown): RecordValue | null => value && typeof value === 'object' && !Array.isArray(value)
  ? value as RecordValue : null;
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const owns = (value: RecordValue, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

function stringIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.length || value.some(id => typeof id !== 'string' || !id.trim())) return null;
  const ids = value.map(id => id.trim());
  return new Set(ids).size === ids.length ? ids : null;
}

function parsedResult(task: CrewKanbanTaskRow): RecordValue | null {
  try { return record(JSON.parse(task.result ?? '')); } catch { return null; }
}

function projectId(task: CrewKanbanTaskRow): string {
  return text(task.project_id) || text(task.session_id).match(/^oxlyc:role:(.+?):[^:]+:(?:creation|generation):/)?.[1] || '';
}

function hasSameRoot(task: CrewKanbanTaskRow, rootId: string, links: readonly CrewKanbanTaskLink[]): boolean {
  const declared = task.parents ?? task.parent_ids;
  const linked = links.filter(link => (link.child_id ?? link.childId) === task.id)
    .map(link => link.parent_id ?? link.parentId).filter((id): id is string => !!id);
  const parents = [...new Set([...(declared ?? []), ...linked])];
  return parents.length === 1 && parents[0] === rootId;
}

function contextMapping(brief: CrewBriefContract, cuts: Set<string>): Map<string, string[]> {
  const contexts = new Map<string, string[]>();
  const ambiguous = new Set<string>();
  const template = record(brief.prompt_template);
  for (const value of Array.isArray(template?.contexts) ? template.contexts : []) {
    const context = record(value);
    const id = text(context?.context_id);
    const ids = stringIds(context?.cut_ids);
    if (!id || !ids || ids.some(cut => !cuts.has(cut))) continue;
    if (contexts.has(id)) ambiguous.add(id);
    contexts.set(id, ids);
  }
  for (const id of ambiguous) contexts.delete(id);
  return contexts;
}

function sourceCuts(node: RecordValue, group: RecordValue, cuts: Set<string>, contexts: Map<string, string[]>): string[] | null {
  const source = (key: SourceField): { present: boolean; ids: string[] | null } => {
    const owner = owns(node, key) ? node : group;
    return { present: owns(owner, key), ids: stringIds(owner[key]) };
  };
  const contextSource = source('source_context_ids');
  const cutSource = source('source_cut_ids');
  if (!contextSource.present && !cutSource.present) return null;
  if ((contextSource.present && !contextSource.ids) || (cutSource.present && !cutSource.ids)) return null;
  if (contextSource.ids?.some(id => !contexts.has(id)) || cutSource.ids?.some(id => !cuts.has(id))) return null;
  const contextCuts = contextSource.ids?.flatMap(id => contexts.get(id) ?? []);
  if (contextCuts && cutSource.ids?.some(id => !contextCuts.includes(id))) return null;
  const result = [...new Set(cutSource.ids ?? contextCuts ?? [])];
  return result.length ? result : null;
}

function sameIdentity(left: VideoPromptReferenceAsset, right: VideoPromptReferenceAsset): boolean {
  return left.asset_id === right.asset_id && left.reference_tag === right.reference_tag
    && left.name === right.name && left.asset_type === right.asset_type;
}

/** Extend an existing allowlist only from explicit, same-root production-design sources. */
export function extendCrewArtReferenceManifest(
  original: VideoPromptReferenceAsset[] | null | undefined,
  input: { rootTask: CrewKanbanTaskRow; brief: CrewBriefContract; tasks: readonly CrewKanbanTaskRow[]; links?: readonly CrewKanbanTaskLink[] },
): VideoPromptReferenceAsset[] | null | undefined {
  // An absent/empty root list means the existing parser has no required asset set.
  if (!original?.length) return original;
  const cuts = new Set(input.brief.cut_plan.map(cut => cut.cut_id));
  const contexts = contextMapping(input.brief, cuts);
  const rootProject = projectId(input.rootTask) || text((input.brief as unknown as RecordValue).project_id);
  const candidates: VideoPromptReferenceAsset[] = [];
  for (const task of input.tasks) {
    if (task.assignee !== 'production-designer' || task.status !== 'done'
      || !hasSameRoot(task, input.rootTask.id, input.links ?? [])) continue;
    const result = parsedResult(task);
    if (result?.schema !== 'production-design-canvas/v1') continue;
    const declaredProjects = [projectId(task), text(result.project_id)].filter(Boolean);
    if (new Set(declaredProjects).size > 1 || (rootProject && declaredProjects.some(id => id !== rootProject))) continue;
    if ((owns(result, 'root_task_id') && text(result.root_task_id) !== input.rootTask.id)
      || (owns(result, 'brief_id') && text(result.brief_id) !== input.brief.brief_id)) continue;
    for (const value of Array.isArray(result.asset_groups) ? result.asset_groups : []) {
      const group = record(value);
      if (!group || !['character', 'scene', 'prop'].includes(text(group.assetType))) continue;
      for (const raw of Array.isArray(group.nodes) ? group.nodes : []) {
        const node = record(raw);
        if (!node) continue;
        const id = text(node.assetId), name = text(node.title), tag = text(node.referenceTag);
        const type = text(group.assetType) as VideoPromptReferenceAsset['asset_type'];
        if (!id || !name || !isAssetReferenceTag(tag) || tag !== `@${name}`
          || (owns(node, 'assetType') && text(node.assetType) !== type)) continue;
        const shotIds = sourceCuts(node, group, cuts, contexts);
        if (!shotIds) continue;
        candidates.push({ asset_id: id, name, reference_tag: tag, asset_type: type, shot_ids: shotIds });
      }
    }
  }
  const byId = new Map<string, VideoPromptReferenceAsset[]>(), byTag = new Map<string, VideoPromptReferenceAsset[]>();
  for (const asset of [...original, ...candidates]) {
    byId.set(asset.asset_id, [...(byId.get(asset.asset_id) ?? []), asset]);
    byTag.set(asset.reference_tag, [...(byTag.get(asset.reference_tag) ?? []), asset]);
  }
  const accepted = candidates.filter(asset => [...(byId.get(asset.asset_id) ?? []), ...(byTag.get(asset.reference_tag) ?? [])]
    .every(other => sameIdentity(asset, other)));
  if (!accepted.length) return original;
  const merged = original.map(asset => ({ ...asset, shot_ids: [...asset.shot_ids] }));
  for (const asset of accepted) {
    const existing = merged.find(value => value.asset_id === asset.asset_id);
    if (existing) existing.shot_ids = [...new Set([...existing.shot_ids, ...asset.shot_ids])];
    else merged.push({ ...asset, shot_ids: [...asset.shot_ids] });
  }
  return merged;
}
