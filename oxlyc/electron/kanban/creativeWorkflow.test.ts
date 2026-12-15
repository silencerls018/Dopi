import fixture from '../../resources/hermes-plugins/oxlyc-project-board/test_dp_timing_fixture.json';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { briefRecord, normalizeBrief } from './crewContracts';
import { normalizeCrewDelivery } from './crewDeliveryNormalization';
import { validateCrewSubmission } from './crewSubmissionGate';
import { validateCrewWorkflowIntegrity } from './crewWorkflowIntegrity';
import { creativeFinalAssignee, validateCreativePlan, validateCreativeHandoff } from './creativeWorkflow';
import type { CrewContractIssue, CrewKanbanTaskRow } from './crewContractTypes';
function dialogueEvent(cuts: typeof fixture.acting.cuts) {
  const event = cuts.flatMap(cut => cut.events).find(item => 'dialogue' in item && item.dialogue);
  if (!event) throw new Error('Expected dialogue in the acting fixture');
  return event;
}
const hard=(issues:CrewContractIssue[])=>issues.filter(issue=>issue.severity!=='warning');
const marker = '\ncreative_workflow: director-acting-dp/v1\ndelivery_policy: delivery-first/v1\ntask_kind: video_prompt\ntiming_owner: dp-final-timing/v1\nprompt_template_schema: video-prompt-template/v2';
function graph(): CrewKanbanTaskRow[] {
  const root = {id:'t_root',assignee:'film-director',status:'done',parents:[],body:'stage: root_orchestration'+marker,
    result: JSON.stringify({schema:'director-plan/v1',brief:fixture.brief})};
  const actor = {id:'t_actor',assignee:'gaffer',status:'done',parents:['t_root'],body:'stage: department_handoff'+marker,result:JSON.stringify(fixture.acting)};
  const dp = {id:'t_dp',assignee:'cinematographer',status:'done',parents:['t_root','t_actor'],body:'stage: department_handoff'+marker,result:JSON.stringify(fixture.dp)};
  return [root,actor,dp,{id:'t_art',assignee:'production-designer',status:'todo',parents:['t_root'],body:'stage: department_handoff'},
    {id:'t_final',assignee:'oxlyc-program-assembly',status:'todo',parents:['t_actor','t_dp'],body:'stage: final_synthesis\nexecution_mode: program_assembly/v1\nresult_contract: final-video-prompts/v3'+marker}];
}
afterEach(()=>vi.unstubAllEnvs());
describe('director acting DP program workflow',()=>{
  it('routes the current final card to the program lane',()=>{
    const tasks=graph();
    const final=tasks[4];
    expect(creativeFinalAssignee(final.body)).toBe('oxlyc-program-assembly');
    final.body += '\nexecution_mode: program_assembly/v1';
    final.assignee='oxlyc-program-assembly';
    expect(creativeFinalAssignee(final.body)).toBe(final.assignee);
    expect(validateCrewWorkflowIntegrity(tasks[0],tasks)).toEqual([]);
  });
  it('recovers a flat root plan and role aliases from the actual dependency graph without rewriting content',()=>{
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED','1');
    const flat=structuredClone(fixture.brief); flat.schema='director-plan/v1'; Reflect.deleteProperty(flat,'required_departments');
    const checked=validateCrewSubmission({taskId:'t_root',tasks:graph(),result:flat,
      metadata:{department_task_map:{performance:'t_actor',cinematography:'t_dp',production_design:'t_art'}},workerSessionId:'root-worker'});
    expect(checked.ok,JSON.stringify(checked)).toBe(true);
    if(!checked.ok)return;
    const brief=checked.result.brief as Record<string,unknown>;
    expect(brief.schema).toBe('crew-brief/v3');
    expect(brief.prompt_template).toEqual(flat.prompt_template);
    expect(brief.performance_blocks).toEqual(flat.performance_blocks);
    expect(checked.metadata.department_task_map).toEqual({gaffer:'t_actor',cinematographer:'t_dp','production-designer':'t_art'});
    expect(flat).not.toHaveProperty('brief');
  });
  it('reads a completed director plan nested under submission without mixing identities',()=>{
    const root=graph()[0];
    root.result=JSON.stringify({schema:'crew-brief/v3',brief_id:'t_root',brief_hash:'brief-v1:t_root',
      creative_workflow:'director-acting-dp/v1',delivery_policy:'delivery-first/v1',
      submission:{schema:'director-plan/v1',brief:fixture.brief},dispatch:{note:'preserved'}});
    expect(briefRecord(root)?.cut_plan).toEqual(fixture.brief.cut_plan);
    const normalized=normalizeCrewDelivery(JSON.parse(root.result));
    expect(normalized.schema).toBe('director-plan/v1');
    expect(normalized.dispatch).toEqual({note:'preserved'});
    const conflicted=JSON.parse(root.result);
    conflicted.brief_hash='other-version';
    expect(()=>normalizeCrewDelivery(conflicted)).toThrow('身份冲突');
  });
  it('does not replace an explicit conflicting brief or accept aliases pointing to the wrong role',()=>{
    const conflicting={...structuredClone(fixture.brief),schema:'director-plan/v1',brief:{schema:'wrong'}};
    expect(normalizeCrewDelivery(conflicting).brief).toEqual({schema:'wrong'});
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED','1');
    expect(validateCrewSubmission({taskId:'t_root',tasks:graph(),result:{schema:'director-plan/v1',brief:fixture.brief},
      metadata:{department_task_map:{performance:'t_dp',cinematography:'t_actor',production_design:'t_art'}},workerSessionId:'root-worker'}).ok).toBe(false);
  });
  it('normalizes modern plan and supports concurrent events without timing double count',()=>{
    const brief=normalizeBrief(structuredClone(fixture.brief))!;
    const issues:CrewContractIssue[]=[];
    validateCreativePlan(brief,issues,'t_root');
    validateCreativeHandoff(fixture.acting,'gaffer',brief,'t_actor',issues);
    validateCreativeHandoff(fixture.dp,'cinematographer',brief,'t_dp',issues,fixture.acting);
    expect(hard(issues)).toEqual([]);
    expect(brief.creative_workflow).toBe('director-acting-dp/v1');
  });
  it('allows independent art while enforcing acting before camera',()=>{
    const tasks=graph();
    for(const id of ['t_root','t_actor','t_dp'])expect(validateCrewWorkflowIntegrity(tasks.find(t=>t.id===id)!,tasks)).toEqual([]);
    tasks.find(t=>t.id==='t_actor')!.status='todo';
    expect(validateCrewWorkflowIntegrity(tasks.find(t=>t.id==='t_dp')!,tasks)[0].message).toContain('表演');
  });
  it('restores a missing speaker only from exact verified dialogue and authored subject',()=>{
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED','0');
    const tasks=graph();
    const acting=structuredClone(fixture.acting);
    const event=dialogueEvent(acting.cuts);
    Reflect.deleteProperty(event,'speaker');
    const input={taskId:'t_actor',tasks,result:acting,metadata:{},workerSessionId:'worker'};
    const checked=validateCrewSubmission(input);
    expect(checked.ok,JSON.stringify(checked)).toBe(true);
    if(checked.ok)expect(dialogueEvent(checked.result.cuts as typeof acting.cuts)).toHaveProperty('speaker', event.subject);
    expect(event).not.toHaveProperty('speaker');
    event.subject='另一人';
    expect(validateCrewSubmission(input).ok).toBe(false);
    Object.assign(acting.cuts[0], { events: [null] });
    expect(validateCrewSubmission(input).ok).toBe(false);
  });
  it('supports a real two-department production without forcing an art task',()=>{
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED','1');
    const tasks=graph().filter(task=>task.assignee!=='production-designer');
    const brief=structuredClone(fixture.brief);
    brief.required_departments=['gaffer','cinematographer'];
    tasks[0].result=JSON.stringify({schema:'director-plan/v1',brief});
    expect(validateCrewWorkflowIntegrity(tasks[0],tasks)).toEqual([]);
    expect(validateCrewSubmission({taskId:'t_root',tasks,result:{schema:'director-plan/v1',brief},
      metadata:{department_task_map:{gaffer:'t_actor',cinematographer:'t_dp'},final_task_id:'t_final'},workerSessionId:'worker'}).ok).toBe(true);
    tasks[0].body+='\nrequired_departments: gaffer,cinematographer,production-designer';
    expect(validateCrewWorkflowIntegrity(tasks[0],tasks)).toHaveLength(1);
  });
  it('repairs unbound asset fields and registers existing optional art without rewriting the script',()=>{
    const tasks=graph();
    const brief=structuredClone(fixture.brief);
    brief.required_departments=['gaffer','cinematographer'];
    const references: { tag?: string | null }[] = brief.prompt_template.contexts.flatMap(context => context.references);
    delete references[0].tag;
    references[1].tag=null;
    const result={schema:'director-plan/v1',brief};
    const before=structuredClone(result);
    const checked=validateCrewSubmission({taskId:'t_root',tasks,result,metadata:{},workerSessionId:'worker'});
    expect(checked.ok,JSON.stringify(checked)).toBe(true);
    if (!checked.ok) throw new Error('Expected bookkeeping recovery');
    const accepted=checked.result.brief as typeof brief;
    expect(accepted.required_departments).toEqual(['gaffer','cinematographer','production-designer']);
    expect(accepted.prompt_template.contexts.flatMap(context=>context.references).slice(0,2).map(ref=>ref.tag)).toEqual(['','']);
    expect(accepted.cut_plan).toEqual(before.brief.cut_plan);
    expect(accepted.performance_blocks).toEqual(before.brief.performance_blocks);
    expect(result).toEqual(before);
    expect(tasks.find(task=>task.id==='t_art')!.status).toBe('todo');
    expect(tasks.find(task=>task.id==='t_final')!.parents).toEqual(['t_actor','t_dp']);
  });
  it('still reports incompatible asset binding values and missing creative columns',()=>{
    const tasks=graph();
    const result={schema:'director-plan/v1',brief:structuredClone(fixture.brief)};
    Object.assign(result.brief.prompt_template.contexts[0].references[0], { tag: 3 });
    expect(validateCrewSubmission({taskId:'t_root',tasks,result,metadata:{},workerSessionId:'worker'}).ok).toBe(false);
    Reflect.deleteProperty(result.brief.prompt_template.contexts[0], 'environment');
    expect(validateCrewSubmission({taskId:'t_root',tasks,result,metadata:{},workerSessionId:'worker'}).ok).toBe(false);
  });
  it('rejects the old parallel graph and a final with mismatched actor',()=>{
    const tasks=graph();tasks.find(t=>t.id==='t_dp')!.parents=['t_root'];
    expect(validateCrewWorkflowIntegrity(tasks[0],tasks).length).toBeGreaterThan(0);
    expect(validateCrewWorkflowIntegrity(tasks[4],tasks).length).toBeGreaterThan(0);
  });
  it('rejects missing visibility and source identities',()=>{
    const brief=normalizeBrief(structuredClone(fixture.brief))!;
    const dp=structuredClone(fixture.dp);dp.cuts[0].performance_sync[1].coverage_status='partial';
    dp.performance_source_task_id='old';
    const issues:CrewContractIssue[]=[];
    validateCreativeHandoff(dp,'cinematographer',brief,'t_dp',issues,fixture.acting);
    expect(issues.some(i=>i.path.includes('coverage_status'))).toBe(true); expect(issues.some(i=>i.path.includes('performance_source_task_id'))).toBe(true);
  });
  it('explains exact offscreen coverage values without imposing a camera treatment',()=>{
    const brief=normalizeBrief(structuredClone(fixture.brief))!;
    const acting=structuredClone(fixture.acting), dp=structuredClone(fixture.dp);
    const event=acting.cuts[0].events[0]; event.visibility='withhold';
    const sync=dp.cuts[0].performance_sync.find(sync=>sync.event_id===event.event_id)!;
    sync.coverage_status='offscreen_by_design';
    const invalid:CrewContractIssue[]=[];validateCreativeHandoff(dp,'cinematographer',brief,'t_dp',invalid,acting);
    const invalidCoverage=hard(invalid).find(issue=>issue.path.includes('performance_sync[0].coverage_status'))!;
    expect(invalidCoverage.message).toContain('withheld');
    sync.coverage_status='covered';
    const visible:CrewContractIssue[]=[];validateCreativeHandoff(dp,'cinematographer',brief,'t_dp',visible,acting);
    expect(hard(visible)).toEqual([]);
    expect(visible.some(issue=>issue.code==='creative_difference'&&issue.message.includes('withhold'))).toBe(true);
    sync.coverage_status='withheld';
    const correct:CrewContractIssue[]=[];validateCreativeHandoff(dp,'cinematographer',brief,'t_dp',correct,acting);
    expect(hard(correct)).toEqual([]);
  });
  it('keeps revised dialogue and reports a difference with editorial acceptance disabled',()=>{
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED','0');
    const result=structuredClone(fixture.acting);result.cuts[0].events[1].dialogue='被改写';
    const checked=validateCrewSubmission({taskId:'t_actor',tasks:graph(),result,metadata:{},workerSessionId:'worker'});
    expect(checked.ok,JSON.stringify(checked)).toBe(true);
    const issues:CrewContractIssue[]=[];
    validateCreativeHandoff(result,'gaffer',normalizeBrief(fixture.brief)!,'t_actor',issues);
    expect(hard(issues)).toEqual([]);
    expect(issues.some(issue=>issue.code==='creative_difference'&&issue.severity==='warning')).toBe(true);
    expect(result.cuts[0].events[1].dialogue).toBe('被改写');
    expect(validateCrewSubmission({taskId:'t_actor',tasks:graph(),result:fixture.acting,metadata:{},workerSessionId:'worker'}).ok).toBe(true);
  });
  it('warns about redundant director timing and preserves camera duration above 30 seconds',()=>{
    const brief={...structuredClone(fixture.brief), total_duration:31}, issues:CrewContractIssue[]=[];
    validateCreativePlan(brief,issues,'t_root'); expect(hard(issues)).toEqual([]);
    expect(issues.some(issue=>issue.code==='creative_style')).toBe(true);
    const dp=structuredClone(fixture.dp); dp.total_duration=dp.cuts[0].duration=31;
    const other:CrewContractIssue[]=[];
    validateCreativeHandoff(dp,'cinematographer',normalizeBrief(fixture.brief)!,'t_dp',other,fixture.acting);
    expect(hard(other)).toEqual([]);
    expect(other.some(i=>i.code==='creative_difference')).toBe(true);
  });
  it('completes the new root without legacy acting tables or art being done',()=>{
    vi.stubEnv('OXLYC_CREW_ACCEPTANCE_ENABLED','1');
    const tasks=graph();
    const result=JSON.parse(tasks[0].result!);
    result.brief.required_departments=['gaffer','cinematographer','production-designer'];
    const checked=validateCrewSubmission({taskId:'t_root',tasks,result,metadata:{},workerSessionId:'root-worker'});
    expect(checked.ok,JSON.stringify(checked)).toBe(true);
  });
});
