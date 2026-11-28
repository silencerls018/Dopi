import { describe, expect, it } from 'vitest';
import { finalReworkImpact } from './crewReworkImpact';
import { repairManifest } from './crewRepairPatch';
import { supersededCrewTaskIds } from './crewTaskSupersession';
import { plannedVideoFixture } from './videoUnitPlanningFixtures';

describe('rework impact and lineage', () => {
  const final = { id: 'final', result: JSON.stringify({ schema: 'final-video-prompts/v2', variants: {
    '15s': [{ unit_id: 'a', shot_ids: ['CUT01'], prompt: '第一段' }, { unit_id: 'b', shot_ids: ['CUT02'], prompt: '第二段' }],
    '30s': [{ unit_id: 'c', shot_ids: ['CUT01', 'CUT02'], prompt: '合并段' }],
  } }) };
  const parents = new Map([['camera', { id: 'camera', result: '{"cuts":[{"cut_id":"CUT01"},{"cut_id":"CUT02"}]}' }]]);
  it('reviews only affected units in both versions and produces valid exact pointers', () => {
    const issues = finalReworkImpact(final, parents, [{code:'handoff_camera',path:'parent.result.cuts[1].camera.movement',taskId:'camera',message:''}]);
    expect(issues.map(issue => issue.path)).toEqual(['finalTask.result.variants.15s[1].prompt','finalTask.result.variants.30s[0].prompt']);
    expect(repairManifest(final, issues).paths).toEqual(['/result/variants/15s/1/prompt','/result/variants/30s/0/prompt']);
  });
  it('reviews all units for a global lighting or continuity change', () => {
    expect(finalReworkImpact(final, parents, [{code:'handoff',path:'parent.result.exposure',taskId:'camera',message:''}])).toHaveLength(3);
  });
  it('refuses an unknown impact before any worker is dispatched', () => {
    expect(() => finalReworkImpact(final, parents, [{code:'handoff',path:'parent.result.cuts[9].duration',taskId:'camera',message:''}])).toThrow('CUT id');
  });
  it('includes the adjacent unit sharing a changed end frame while locking its timeline', () => {
    const planned = { id: 'final', result: JSON.stringify(plannedVideoFixture()) };
    const source = new Map([['camera', {id:'camera',result:'{"cuts":[{"cut_id":"CUT-2"}]}'}]]);
    const impact = finalReworkImpact(planned, source, [{code:'handoff_camera',path:'parent.result.cuts[0].camera.movement',taskId:'camera',message:''}]);
    const paths = repairManifest(planned, impact).paths;
    expect(paths).toContain('/result/variants/15s/0/end_frame/state');
    expect(paths).toContain('/result/variants/15s/1/start_frame/state');
    expect(paths).toContain('/result/variants/15s/1/prompt');
    expect(paths).toContain('/result/variants/30s/0/prompt');
    expect(paths.some(path => /shot_id|duration|generation_plan/.test(path))).toBe(false);
    expect(paths).not.toContain('/result/variants/15s/1/end_frame/state');
  });
  it('retires an explicitly superseded failure without hiding unrelated or cross-project work', () => {
    const source = {id:'t_old',assignee:'film-director',project_id:'p1',status:'blocked'};
    const replacement = {id:'t_new',assignee:'film-director',project_id:'p1',status:'running',body:'source_final_task_id: t_old'};
    expect([...supersededCrewTaskIds([source,replacement,{...source,id:'t_other'}])]).toEqual(['t_old']);
    expect([...supersededCrewTaskIds([source,{...replacement,project_id:'p2'}])]).toEqual([]);
  });
  it('shows a shared conflict on the revision director without repeating obsolete department failures', () => {
    const tasks = [
      {id:'root', assignee:'film-director',project_id:'p1',status:'done'},
      {id:'camera',assignee:'cinematographer',project_id:'p1',status:'blocked',body:'root_task_id: root'},
      {id:'light',assignee:'gaffer',project_id:'p1',status:'blocked',body:'root_task_id: root'},
      {id:'unrelated',assignee:'gaffer',project_id:'p1',status:'blocked',body:'root_task_id: other'},
      {id:'revision',assignee:'film-director',project_id:'p1',status:'blocked',body:'stage: director_revision\nsource_root_task_id: root'},
    ];
    expect([...supersededCrewTaskIds(tasks)]).toEqual(['camera','light']);
    expect([...supersededCrewTaskIds(tasks.map(task => task.id === 'revision' ? {...task,project_id:'p2'} : task))]).toEqual([]);
  });
});
