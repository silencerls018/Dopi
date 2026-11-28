import { describe, expect, it } from 'vitest';
import { graph, videoBrief, validVideoPrompt } from './crewContractTestFixtures';
import { validateCrewSubmission } from './crewSubmissionGate';
import { validateBrief, validateCrewFinalTask } from './crewContracts';
import { parseFinalPromptResult } from './promptExport';
import { normalizeCrewDelivery } from './crewDeliveryNormalization';
import { normalizeCrewSeconds, crewDurationSeconds } from './crewValueNormalization';

describe('complete virtual crew submission chain', () => {
  function submission(id: string, input = graph()) {
    for (const item of input.tasks) item.parents = input.links.filter(link => link.child_id === item.id).map(link => link.parent_id!);
    const task = input.tasks.find(task => task.id === id)!;
    return { taskId: id, tasks: input.tasks, result: JSON.parse(task.result!),
      metadata: structuredClone(task.runs!.at(-1)!.metadata) as Record<string, unknown>, workerSessionId: 'actual-worker' };
  }
  it('enforces integer seconds on the marked root and its department deliveries', () => {
    for (const id of ['t_root', 't_parent_1', 't_parent_2', 't_final']) {
      const input = graph();
      input.tasks.find(task => task.id === 't_root')!.body = 'stage: root_orchestration\ndelivery_policy: delivery-first/v1\ntiming_policy: integer-seconds/v1';
      const proposal = submission(id, input);
      expect(validateCrewSubmission(proposal), id).toMatchObject({ ok: true });
      proposal.result.duration_seconds = 2.5;
      expect(validateCrewSubmission(proposal), id).toMatchObject({ ok: false, issues: expect.arrayContaining([
        expect.objectContaining({ code: 'integer_timing', taskId: id, path: 'result.duration_seconds' }),
      ]) });
      expect(proposal.result.duration_seconds).toBe(2.5);
    }
  });
  it('rejects an old two-variant result for a final card pinned to SWS 08 v3', () => {
    const input = graph();
    input.tasks.find(task => task.id === 't_final')!.body += '\nexpected_schema: final-video-prompts/v3';
    const task = input.tasks.find(task => task.id === 't_final')!;
    const old = JSON.parse(task.result!); old.schema = 'final-video-prompts/v2';
    old.variants['15s'] = structuredClone(old.variants['30s']); task.result = JSON.stringify(old);
    const checked = validateCrewSubmission(submission('t_final', input));
    expect(checked).toMatchObject({ ok: false, issues: [{ code: 'video_result_schema' }] });
    expect(parseFinalPromptResult(task.result)).not.toBeNull();
  });
  it('accepts a current template result for a v3 final card', () => {
    const input = graph();
    const final = input.tasks.find(task => task.id === 't_final')!;
    final.body += '\nexpected_schema: final-video-prompts/v3';
    const old = JSON.parse(final.result!);
    const prompt = validVideoPrompt;
    final.result = JSON.stringify({ schema: 'final-video-prompts/v3', script_title: old.script_title,
      first_actor: old.first_actor, shots: old.shots, variants: { '30s': [{
        unit_id: '30s-001', shot_ids: ['CUT_1', 'CUT_2'], duration_seconds: 10, audible_speaker: '', prompt,
      }] } });
    expect(validateCrewSubmission(submission('t_final', input))).toMatchObject({ ok: true });
  });
  it('accepts the same root, department and final contracts that export accepts', () => {
    const input = graph();
    input.tasks.find(task => task.id === 't_root')!.body = 'stage: root_orchestration\nplan_gate: director-plan/v1';
    for (const id of ['t_root', 't_parent_1', 't_parent_2', 't_final']) {
      const checked = validateCrewSubmission(submission(id, input));
      expect(checked, JSON.stringify(checked)).toMatchObject({ ok: true });
    }
    expect(validateCrewFinalTask(input).ok).toBe(true);
  });
  it('keeps performance identity and protected 30-second boundaries hard under delivery-first', () => {
    const value = videoBrief();
    value.delivery_policy = 'delivery-first/v1';
    value.performance_required = true;
    value.performance_blocks = [{ block_id: 'B', kind: 'action' as typeof value.performance_blocks[number]['kind'],
      start_seconds: 0, end_seconds: 10, participants: ['林夏'], audible_speaker: '',
      text: '林夏看着车票，缓慢握紧手指，呼吸逐渐变浅。' }];
    const invalidKind = [];
    validateBrief(value, invalidKind, 't_root');
    expect(invalidKind.find(issue => issue.code === 'performance_kind')?.severity).toBeUndefined();

    value.total_duration = 36;
    value.performance_blocks = [
      { block_id: 'B1', kind: 'acting', start_seconds: 14, end_seconds: 20,
        participants: ['林夏'], audible_speaker: '', text: '笑声被截住，嘴角停住，呼吸短暂失败。', cut_forbidden: true },
      { block_id: 'B2', kind: 'acting', start_seconds: 20, end_seconds: 30,
        participants: ['林夏'], audible_speaker: '', text: '残笑未退，泪光涌起并沿脸颊落下。', cut_forbidden: true },
    ];
    value.cut_plan = [
      { cut_id: 'CUT_1', duration: 20, audible_speaker: '', director_shot_id: 'SHOT_1', segment_index: 1, segment_count: 2 },
      { cut_id: 'CUT_2', duration: 16, audible_speaker: '', director_shot_id: 'SHOT_1', segment_index: 2, segment_count: 2 },
    ];
    const invalidBoundary = [];
    validateBrief(value, invalidBoundary, 't_root');
    expect(invalidBoundary.find(issue => issue.code === 'generation_partition_unavailable')?.severity).toBeUndefined();
  });
  it('does not reinstate retired dual-version planning for current final submissions', () => {
    const input = graph();
    input.tasks.find(task => task.id === 't_final')!.body += '\ngeneration_policy: performance-first/v1';
    for (const result of [validateCrewSubmission(submission('t_final', input)), validateCrewFinalTask(input)]) {
      expect(result.ok, JSON.stringify(result)).toBe(true);
    }
  });
  it('rejects a broken plan before children are released and attributes the failure to the root', () => {
    const input = graph();
    const root = input.tasks.find(task => task.id === 't_root')!;
    root.body = 'stage: director_revision\nplan_gate: director-plan/v1';
    const proposal = submission('t_root', input);
    const before = JSON.stringify(input);
    proposal.result.brief.coverage_plan[0].start_seconds = 3;
    const checked = validateCrewSubmission(proposal);
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error('Expected rejection');
    expect(checked.issues.every(issue => issue.taskId === 't_root')).toBe(true);
    expect(JSON.stringify(input)).toBe(before);
  });
  it('recovers an exact nested performance timeline without changing prose or bypassing the gate', () => {
    const proposal = submission('t_root');
    proposal.tasks.find(task => task.id === 't_root')!.body = 'stage: root_orchestration';
    const brief = proposal.result.brief;
    brief.performance_blocks = [{ block_id: 'B1', kind: 'hold', start_seconds: 0, end_seconds: 10,
      participants: ['林夏'], audible_speaker: '', text: '林夏站在原处，目光从轨道移向月台钟。' }];
    brief.coverage_plan[0].must_see = ['B1'];
    const originalBlocks = structuredClone(brief.performance_blocks);
    brief.acting_direction = { schema: 'acting-direction-handoff/v2', status: 'not_applicable',
      not_applicable_reason: '该夹具仅检查时间表恢复', performance_blocks: originalBlocks };
    delete brief.performance_blocks;
    const before = structuredClone(proposal.result);
    const checked = validateCrewSubmission(proposal);
    expect(checked, JSON.stringify(checked)).toMatchObject({ ok: true });
    if (!checked.ok) throw new Error('Expected mechanical recovery');
    expect((checked.result.brief as typeof brief).performance_blocks).toEqual(originalBlocks);
    expect(proposal.result).toEqual(before);
    brief.performance_blocks = [{ ...originalBlocks[0], end_seconds: -1 }];
    expect(validateCrewSubmission(proposal).ok).toBe(false);
    delete brief.performance_blocks;
    brief.acting_direction.performance_blocks[0].end_seconds = -1;
    expect(validateCrewSubmission(proposal).ok).toBe(false);
  });
  it('identifies missing top-level tables instead of asking for a complete rewrite', () => {
    const proposal = submission('t_root');
    proposal.tasks.find(task => task.id === 't_root')!.body = 'stage: root_orchestration';
    delete proposal.result.brief.performance_blocks;
    delete proposal.result.brief.coverage_plan;
    const checked = validateCrewSubmission(proposal);
    expect(checked).toMatchObject({ ok: false, issues: [
      { code: 'brief_contract', path: 'rootTask.result.brief.performance_blocks' },
      { code: 'brief_contract', path: 'rootTask.result.brief.coverage_plan' },
    ] });
  });
  it('restores the department list only from verified existing child cards', () => {
    const proposal = submission('t_root');
    proposal.tasks.find(task => task.id === 't_root')!.body += '\ndelivery_policy: delivery-first/v1';
    const expected = [...proposal.result.brief.required_departments];
    delete proposal.result.brief.required_departments;
    const checked = validateCrewSubmission(proposal);
    expect(checked, JSON.stringify(checked)).toMatchObject({ ok: true });
    if (!checked.ok) throw new Error('Expected verified department recovery');
    expect((checked.result.brief as typeof proposal.result.brief).required_departments).toEqual(expected);
    expect(proposal.result.brief.required_departments).toBeUndefined();
  });
  it('shows actual total when CUT durations differ from the scene duration', () => {
    const value = videoBrief();
    value.cut_plan[0].duration += 7;
    const issues = [];
    validateBrief(value, issues, 't_root');
    expect(issues.find(issue => issue.code === 'brief_duration_sum')?.message).toMatch(/合计 17 秒.*10 秒.*相差 7 秒/u);
  });
  it('rejects a root dispatch map containing the final task as a department', () => {
    const proposal = submission('t_root');
    proposal.tasks.find(task => task.id === 't_root')!.body = 'stage: root_orchestration';
    (proposal.metadata.department_task_map as Record<string, unknown>).final_synthesis = 't_final';
    expect(validateCrewSubmission(proposal)).toMatchObject({ ok: false, issues: [{ code: 'root_department_task_map' }] });
  });
  it('stops release when comments changed the plan but the department body still has the old duration', () => {
    const proposal = submission('t_root');
    proposal.tasks.find(task => task.id === 't_root')!.body = 'stage: root_orchestration';
    const child = proposal.tasks.find(task => task.assignee === 'gaffer')!;
    child.body += '\ntotal_duration: 22（原时长）';
    expect(validateCrewSubmission(proposal)).toMatchObject({ ok: false, issues: expect.arrayContaining([
      expect.objectContaining({ code: 'dispatch_projection_stale' }),
    ]) });
    child.body = child.body.replace('total_duration: 22', `total_duration: ${proposal.result.brief.total_duration}`);
    expect(validateCrewSubmission(proposal)).toMatchObject({ ok: true });
  });
  it('does not release departments when the root forgot to create the final successor', () => {
    const proposal = submission('t_root');
    proposal.tasks.find(task => task.id === 't_root')!.body = 'stage: root_orchestration';
    proposal.tasks = proposal.tasks.filter(task => task.id !== 't_final');
    expect(validateCrewSubmission(proposal)).toMatchObject({ok:false,issues:[{code:'root_final_task'}]});
  });
  it('normalizes interval notation without a model rewrite and rejects contradictory annotations', () => {
    const proposal = submission('t_parent_2');
    proposal.result.cuts[0].duration = '0–4 秒（4 秒）';
    const checked = validateCrewSubmission(proposal);
    expect(checked, JSON.stringify(checked)).toMatchObject({ ok: true });
    if (checked.ok) expect((checked.result.cuts as {duration:number}[])[0].duration).toBe(4);
    expect(crewDurationSeconds('0–8 秒（7 秒）')).toBeNull();
    expect(normalizeCrewSeconds('8–15 秒（7 秒）')).toBe(7);
  });
  it('derives segment ordinals from proven shot partitions at both submission and export', () => {
    const input = graph();
    const root = input.tasks.find(task => task.id === 't_root')!;
    root.body = 'stage: director_revision';
    const payload = JSON.parse(root.result!);
    payload.brief.cut_plan[0].segment_index = 5;
    payload.brief.cut_plan[1].segment_count = 7;
    root.result = JSON.stringify(payload);
    const checked = validateCrewSubmission(submission('t_root', input));
    expect(checked.ok, JSON.stringify(checked)).toBe(true);
    expect(validateCrewFinalTask(input).ok).toBe(true);
    expect(JSON.parse(root.result).brief.cut_plan[0].segment_index).toBe(5); // Historical input is immutable.
    payload.brief.cut_plan[1].duration = 7; // Ambiguous/overflowing timing must never be repaired by numbering.
    root.result = JSON.stringify(payload);
    expect(validateCrewSubmission(submission('t_root', input)).ok).toBe(false);
  });
  it('preserves authored current prose identically at completion and export and rejects unresolved aliases', () => {
    const proposal = submission('t_final');
    const before = proposal.result.variants['30s'][0].prompt;
    const checked = validateCrewSubmission(proposal);
    expect(checked.ok, JSON.stringify(checked)).toBe(true);
    const exported = parseFinalPromptResult(JSON.stringify(proposal.result));
    expect(exported?.schema).toBe('final-video-prompts/v3');
    if (exported?.schema === 'final-video-prompts/v3') expect(exported.variants['30s'][0].prompt).toBe(before);
    delete proposal.result.variants['30s'][0].prompt;
    proposal.result.variants['30s'][0].reuse_prompt_from = 'missing-unit';
    expect(validateCrewSubmission(proposal)).toMatchObject({ ok: false, issues: expect.arrayContaining([expect.objectContaining({ code: 'video_unit_keys' })]) });
  });
  it('rejects circular aliases and duplicate identities at validation without rewriting the original', () => {
    const proposal = submission('t_final');
    const a = proposal.result.variants['30s'][0];
    const b = structuredClone(a); b.unit_id = '30s-002';
    proposal.result.variants['30s'].push(b);
    delete a.prompt; delete b.prompt;
    a.reuse_prompt_from = b.unit_id; b.reuse_prompt_from = a.unit_id;
    const before = structuredClone(proposal.result);
    expect(normalizeCrewDelivery(proposal.result)).toEqual(before);
    expect(validateCrewSubmission(proposal).ok).toBe(false);
    a.prompt = validVideoPrompt; b.prompt = validVideoPrompt;
    delete a.reuse_prompt_from; delete b.reuse_prompt_from; b.unit_id = a.unit_id;
    expect(validateCrewSubmission(proposal)).toMatchObject({ ok: false, issues: expect.arrayContaining([expect.objectContaining({ code: 'video_unit_identity' })]) });
  });
  it('uses the dispatched lighting subset instead of demanding every camera requirement', () => {
    const brief = videoBrief();
    brief.director_shot_plan[0].must_see_requirements.push({ ...brief.director_shot_plan[0].must_see_requirements[0], requirement_id: 'VIS-02' });
    const proposal = submission('t_parent_2', graph(brief));
    proposal.tasks.find(task => task.id === proposal.taskId)!.body = 'department_projection: gaffer/v1\nlighting_requirement_ids: ["VIS-01"]';
    proposal.result.critical_visibility_assessments = proposal.result.critical_visibility_assessments.filter((item: {requirement_id:string}) => item.requirement_id === 'VIS-01');
    expect(validateCrewSubmission(proposal).ok).toBe(true);
    proposal.tasks.find(task => task.id === proposal.taskId)!.body = 'department_projection: gaffer/v1\nlighting_requirement_ids: [VIS-01]';
    expect(validateCrewSubmission(proposal).ok).toBe(true);
    proposal.tasks.find(task => task.id === proposal.taskId)!.body += '\n';
    proposal.result.critical_visibility_assessments[0].requirement_id = 'VIS-99';
    expect(validateCrewSubmission(proposal).ok).toBe(false);
  });
  it('never accepts an unresolved departmental decision as completed professional work', () => {
    const proposal = submission('t_parent_1');
    proposal.result.status = 'needs_director_decision';
    expect(validateCrewSubmission(proposal)).toMatchObject({ ok: false });
  });

  it('wraps a prose continuity lock without rewriting it or accepting malformed locks', () => {
    for (const id of ['t_parent_1', 't_parent_2']) {
      const proposal = submission(id);
      const prose = ' 固定机位/locked-off；双手完成交接。\n保持原位。 ';
      proposal.result.continuity_locks = prose;
      proposal.result.cuts[0].continuity_locks = prose;
      expect(validateCrewSubmission(proposal).ok).toBe(true);
      const normalized = normalizeCrewDelivery(proposal.result);
      expect(normalized.continuity_locks).toEqual([prose]);
      expect(proposal.result.continuity_locks).toBe(prose);
      for (const invalid of ['', null, 42, { text: prose }]) {
        proposal.result.cuts[0].continuity_locks = invalid;
        expect(validateCrewSubmission(proposal).ok).toBe(false);
      }
    }
  });
});
