import { describe, expect, it } from 'vitest';
import { extendCrewArtReferenceManifest } from './crewArtReferenceManifest';
import { deliveryIssues } from './crewDeliveryPolicy';
import { validateCrewFinalTask } from './crewContracts';
import { graph, videoBrief } from './crewContractTestFixtures';
import { validateVideoPromptUnit } from './videoPromptPackage';
import { videoTemplateAssets, videoTemplatePackage, videoTemplatePrompt } from './videoPromptTemplateFixtures';
import type { CrewContractIssue, CrewKanbanTaskRow } from './crewContractTypes';

function fixture() {
  const brief = videoBrief();
  brief.cut_plan = brief.cut_plan.map((cut, index) => ({ ...cut, cut_id: `CUT-0${index + 1}` }));
  brief.prompt_template = { contexts: [
    { context_id: 'ctx_room', cut_ids: ['CUT-01', 'CUT-02'] },
    { context_id: 'ctx_close', cut_ids: ['CUT-02'] },
  ] };
  const rootTask: CrewKanbanTaskRow = { id: brief.brief_id, project_id: 'p1' };
  const node = { assetId: 'scene', referenceTag: '@雨夜街道', title: '雨夜街道', prompt: '街道场景' };
  const group = { assetType: 'scene', source_context_ids: ['ctx_room'], nodes: [node] };
  const payload = { schema: 'production-design-canvas/v1', brief_id: brief.brief_id, project_id: 'p1', asset_groups: [group] };
  const task: CrewKanbanTaskRow = { id: 'art', assignee: 'production-designer', status: 'done', parents: [rootTask.id], result: JSON.stringify(payload) };
  const original = [structuredClone(videoTemplateAssets[1])];
  const extend = () => {
    task.result = JSON.stringify(payload);
    return extendCrewArtReferenceManifest(original, { rootTask, brief, tasks: [task] })!;
  };
  return { brief, rootTask, node, group, payload, task, original, extend };
}

describe('same-root explicit production-design allowlist', () => {
  it('recognizes a new scene beside the old root character manifest without unknown/scene-missing diagnostics', () => {
    const f = fixture();
    const before = validateVideoPromptUnit({ prompt: videoTemplatePrompt(), durationSeconds: 10,
      shotIds: ['CUT-01', 'CUT-02'], referenceAssets: f.original });
    expect(before.map(issue => issue.code)).toContain('video_unit_reference_unknown');
    expect(before.map(issue => issue.code)).toContain('video_unit_scene_reference_missing');
    const extended = f.extend();
    expect(extended).toEqual([videoTemplateAssets[1], videoTemplateAssets[0]]);
    expect(validateVideoPromptUnit({ prompt: videoTemplatePrompt(), durationSeconds: 10,
      shotIds: ['CUT-01', 'CUT-02'], referenceAssets: extended })).toEqual([]);
    expect(f.original).toEqual([videoTemplateAssets[1]]);
  });

  it('uses the expanded root manifest in final-task validation', () => {
    const brief = videoBrief();
    brief.timing_owner = 'dp-final-timing/v1';
    brief.cut_plan = brief.cut_plan.map((cut, index) => ({ ...cut, cut_id: `CUT-0${index + 1}` }));
    const input = graph(brief);
    const camera = input.tasks.find(task => task.assignee === 'cinematographer')!;
    const cameraResult = JSON.parse(camera.result!);
    cameraResult.total_duration = 10;
    cameraResult.prompt_plan = { units: [{ shot_ids: ['CUT-01', 'CUT-02'] }] };
    camera.result = JSON.stringify(cameraResult);
    const root = input.tasks.find(task => task.id === brief.brief_id)!;
    root.project_id = 'project-test';
    root.metadata = { asset_reference_manifest: { schema: 'asset-reference-manifest/v1', assets: [videoTemplateAssets[1]] } };
    const art = input.tasks.find(task => task.assignee === 'production-designer')!;
    art.result = JSON.stringify({ schema: 'production-design-canvas/v1', project_id: 'project-test', brief_id: brief.brief_id,
      asset_groups: [{ assetType: 'scene', source_cut_ids: ['CUT-01', 'CUT-02'], nodes: [
        { assetId: 'scene', referenceTag: '@雨夜街道', title: '雨夜街道', prompt: '街道场景' },
      ] }] });
    input.tasks.find(task => task.id === input.finalTaskId)!.result = JSON.stringify(videoTemplatePackage());
    const result = validateCrewFinalTask(input);
    expect(result.issues.filter(issue => ['video_unit_reference_unknown', 'video_unit_scene_reference_missing'].includes(issue.code))).toEqual([]);
    expect(result.ok, JSON.stringify(result.issues)).toBe(true);
  });

  it.each([undefined, null, []])('preserves an absent or empty original manifest (%s)', original => {
    const f = fixture();
    expect(extendCrewArtReferenceManifest(original, { rootTask: f.rootTask, brief: f.brief, tasks: [f.task] })).toBe(original);
  });

  it.each([
    ['wrong root', (f: ReturnType<typeof fixture>) => { f.task.parents = ['other']; }],
    ['unfinished card', (f: ReturnType<typeof fixture>) => { f.task.status = 'running'; }],
    ['wrong role', (f: ReturnType<typeof fixture>) => { f.task.assignee = 'gaffer'; }],
    ['wrong schema', (f: ReturnType<typeof fixture>) => { f.payload.schema = 'production-design-handoff/v2'; }],
    ['wrong project', (f: ReturnType<typeof fixture>) => { f.payload.project_id = 'p2'; }],
    ['conflicting task project', (f: ReturnType<typeof fixture>) => { f.task.project_id = 'p2'; }],
    ['wrong brief', (f: ReturnType<typeof fixture>) => { f.payload.brief_id = 'other'; }],
    ['missing source', (f: ReturnType<typeof fixture>) => { delete (f.group as Partial<typeof f.group>).source_context_ids; }],
    ['unknown context', (f: ReturnType<typeof fixture>) => { f.group.source_context_ids = ['ctx_other']; }],
    ['unknown cut', (f: ReturnType<typeof fixture>) => { Object.assign(f.node, { source_cut_ids: ['CUT-03'] }); }],
    ['cut outside context', (f: ReturnType<typeof fixture>) => { f.group.source_context_ids = ['ctx_close']; Object.assign(f.node, { source_cut_ids: ['CUT-01'] }); }],
    ['malformed node source', (f: ReturnType<typeof fixture>) => { Object.assign(f.node, { source_context_ids: [] }); }],
    ['asset id collision', (f: ReturnType<typeof fixture>) => { f.node.assetId = 'actor'; }],
    ['reference tag collision', (f: ReturnType<typeof fixture>) => { f.node.referenceTag = '@林夏'; f.node.title = '林夏'; }],
    ['type collision', (f: ReturnType<typeof fixture>) => { f.original.push(structuredClone(videoTemplateAssets[0])); f.original[1].asset_type = 'prop'; }],
  ])('ignores %s instead of guessing an asset binding', (_, mutate) => {
    const f = fixture();
    mutate(f);
    expect(f.extend()).toBe(f.original);
  });

  it('accepts explicit cuts without a context and supports link-only root evidence', () => {
    const f = fixture();
    delete (f.group as Partial<typeof f.group>).source_context_ids;
    Object.assign(f.group, { source_cut_ids: ['CUT-02'] });
    f.task.parents = undefined;
    f.task.result = JSON.stringify(f.payload);
    const result = extendCrewArtReferenceManifest(f.original, { rootTask: f.rootTask, brief: f.brief, tasks: [f.task],
      links: [{ parentId: f.rootTask.id, childId: f.task.id }] })!;
    expect(result[1].shot_ids).toEqual(['CUT-02']);
  });

  it('applies node source overrides separately for context and cut fields', () => {
    const f = fixture();
    Object.assign(f.group, { source_cut_ids: ['CUT-01'] });
    Object.assign(f.node, { source_context_ids: ['ctx_close'], source_cut_ids: ['CUT-02'] });
    expect(f.extend()[1].shot_ids).toEqual(['CUT-02']);
    delete (f.node as typeof f.node & { source_context_ids?: string[] }).source_context_ids;
    expect(f.extend()[1].shot_ids).toEqual(['CUT-02']);
  });

  it('rejects both conflicting new candidates while preserving the old list', () => {
    const f = fixture();
    f.group.nodes.push({ ...f.node, referenceTag: '@另一街道', title: '另一街道' });
    expect(f.extend()).toBe(f.original);
  });

  it('merges additional cut coverage only for the same asset identity', () => {
    const f = fixture();
    f.original.push({ ...videoTemplateAssets[0], shot_ids: ['CUT-01'] });
    const result = f.extend();
    expect(result).toHaveLength(2);
    expect(result[1].shot_ids).toEqual(['CUT-01', 'CUT-02']);
    expect(f.original[1].shot_ids).toEqual(['CUT-01']);
  });

  it('makes missing scene content advisory while keeping identity and actual timing hard', () => {
    const issues: CrewContractIssue[] = ['video_unit_scene_reference_missing', 'metadata_root_task_id', 'video_unit_timing_mismatch']
      .map(code => ({ code, path: 'test', message: 'test' }));
    expect(deliveryIssues(issues, true).map(issue => issue.code)).toEqual(['metadata_root_task_id', 'video_unit_timing_mismatch']);
    expect(issues[0]).toMatchObject({ severity: 'warning', autoRework: false });
  });
});
