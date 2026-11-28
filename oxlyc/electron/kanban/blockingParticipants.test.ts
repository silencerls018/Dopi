import { describe, expect, it } from 'vitest';
import { blockingParticipants } from './blockingParticipants';
import { graph, videoBrief } from './crewContractTestFixtures';
import { validateCrewSubmission } from './crewSubmissionGate';
import type { CrewContractIssue } from './crewContractTypes';

describe('physical actors versus voice sources', () => {
  function voiced(name: string) {
    const brief = videoBrief();
    brief.acting_direction = undefined;
    brief.performance_blocks = [{ block_id: 'voice', kind: 'dialogue', participants: [name], audible_speaker: name,
      start_seconds: 0, end_seconds: 4, text: '夜色降临。' }];
    brief.cut_plan[0].audible_speaker = name;
    return brief;
  }
  it.each(['旁白', '旁白（OV）', '画外音', 'Narrator (V.O.)', 'Narrator', 'V.O.'])('does not invent blocking for %s', name => {
    expect(blockingParticipants(voiced(name), [], 'root')).toEqual([]);
  });
  it('requires blocking for named off-camera actors unless explicitly voice-only', () => {
    const brief = voiced('陈老师');
    expect(blockingParticipants(brief, [], 'root')).toEqual(['陈老师']);
    brief.audio_only_speakers = ['陈老师'];
    expect(blockingParticipants(brief, [], 'root')).toEqual([]);
  });
  it('does not use substring matches or exempt a physically acting narrator', () => {
    expect(blockingParticipants(voiced('旁白先生'), [], 'root')).toEqual(['旁白先生']);
    const brief = voiced('旁白');
    brief.performance_blocks.push({ ...brief.performance_blocks[0], block_id: 'move', kind: 'movement', text: '走到门边。' });
    brief.audio_only_speakers = ['旁白'];
    const issues: CrewContractIssue[] = [];
    expect(blockingParticipants(brief, issues, 'root')).toEqual(['旁白']);
    expect(issues[0].message).toContain('同时被声明');
  });
  it('requires an explicitly visible narrator to have a physical position', () => {
    const brief = voiced('旁白');
    brief.coverage_plan[0].visual_subjects = ['旁白'];
    expect(blockingParticipants(brief, [], 'root')).toEqual(['旁白']);
  });
  it('accepts a real root submission with narration and a missing discriminator without modifying its prose', () => {
    const brief = voiced('旁白');
    const input = graph(brief);
    for (const task of input.tasks) task.parents = input.links.filter(link => link.child_id === task.id).map(link => link.parent_id!);
    const root = input.tasks.find(task => task.id === 't_root')!;
    root.body = 'stage: root_orchestration\nplan_gate: director-plan/v1\ntask_kind: video_prompt\ndelivery_policy: delivery-first/v1';
    const result = JSON.parse(root.result!);
    result.brief.blocking_plan = { scenes: [{ scene_id: '月台', geography: '南门与北墙时钟', actors: [] }], changes: [] };
    const before = JSON.stringify(result);
    const checked = validateCrewSubmission({ taskId: root.id, tasks: input.tasks, result,
      metadata: structuredClone(root.runs![0].metadata) as Record<string, unknown>, workerSessionId: 'native-test' });
    expect(checked.ok, JSON.stringify(checked)).toBe(true);
    expect(JSON.stringify(result)).toBe(before);
    if (!checked.ok) throw new Error('Expected acceptance');
    expect((checked.result.brief as typeof result.brief).blocking_plan.schema).toBe('actor-blocking/v1');
    expect((checked.result.brief as typeof result.brief).performance_blocks[0].text).toBe('夜色降临。');
    result.brief.performance_blocks[0].participants.push('林夏');
    const missing = validateCrewSubmission({ taskId: root.id, tasks: input.tasks, result,
      metadata: checked.metadata, workerSessionId: 'native-test' });
    expect(missing).toMatchObject({ ok: false, issues: expect.arrayContaining([
      expect.objectContaining({ code: 'actor_blocking', message: expect.stringContaining('林夏') }),
    ]) });
  });
});
