import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { orderBlockingChanges, parseActorBlocking } from './actorBlocking';
import type { CrewContractIssue } from './crewContractTypes';

describe('director skill matches the delivery contract', () => {
  it('documents contextual creative submission while leaving transport metadata to the program', () => {
    const text = fs.readFileSync(path.resolve(
      'resources/film-crew-profiles-v2/profiles/film-director/skills/film-directing/SKILL.md'), 'utf8');
    for (const token of ['Hermes 原生', 'oxlyc_crew_work', 'action=start', 'action=read', 'action=submit', 'payloadPath', 'workRef', 'parentShotIds', 'shotBriefs']) {
      expect(text).toContain(token);
    }
    for (const token of ['oxlyc_submit_crew', 'oxlyc_crew_status', 'planVersion', 'actingRevision', 'handoffId', 'projectId', 'sceneId', 'runId', 'revision']) {
      expect(text).not.toContain(token);
    }
    expect(text).toContain('不自动取最近一场');
    expect(text).toContain('条目的 id 可省略，由程序编号');
    expect(text).toContain('用户手改、锁定及已执行成果由程序保护');
    expect(text).toContain('正常流程不加导演回收、表演复审或逐岗原样重交回合');
  });
  it('connects evidence-based interpretation to existing parent shots without requiring a new analysis identifier or review stage', () => {
    const root = path.resolve('resources/film-crew-profiles-v2/profiles/film-director/skills/film-directing');
    const skill = fs.readFileSync(path.join(root, 'SKILL.md'), 'utf8');
    const analysis = fs.readFileSync(path.join(root, 'references/dramatic-analysis.md'), 'utf8');
    expect(skill).toContain('references/dramatic-analysis.md');
    expect(skill).toContain('handoff.analysis');
    for (const field of ['source={startLine,endLine,quote?}', 'interpretation', 'intent', 'parentShotIds']) expect(analysis).toContain(field);
    expect(analysis).toContain('原文件中从1起计的绝对行号');
    expect(analysis).toContain('证据不足时保留不确定性');
    expect(analysis).toContain('只对影响表达的重要点');
    expect(analysis).toContain('events.text');
    expect(analysis).toContain('parentShotId 和 eventIds');
    expect(analysis).toContain('parentShotIndexes=[从1起的顺序位置]');
    expect(analysis).toContain('无须逐条回签或额外分析编号');
    expect(analysis).toContain('程序不评价潜台词的艺术正确性');
  });
  it.each([
    ['gaffer', 'acting-direction', 'payload={events}', ['parentShotId', 'continuityGroup', '台词逐字保留']],
    ['cinematographer', 'cinematography', 'payload={shots,groups}', ['parentShotId', 'eventIds', '最终整数秒']],
    ['production-designer', 'production-design', 'payload={assets}', ['scene/character/prop', 'prompt', '已有资产优先复用']],
  ])('keeps %s creative responsibilities and references without a manual delivery protocol', (profile, skill, payload, creativeFields) => {
    const text = fs.readFileSync(path.resolve(`resources/film-crew-profiles-v2/profiles/${profile}/skills/${skill}/SKILL.md`), 'utf8');
    expect(text).toContain(payload);
    for (const field of creativeFields) expect(text).toContain(field);
    expect(text).toContain('oxlyc_crew_work');
    expect(text).toContain('条目的 id 可省略，由程序编号');
    if (profile === 'cinematographer') {
      expect(text).toContain('shotIndexes');
      expect(text).toContain('references/camera-style.md');
      const cameraStyle = fs.readFileSync(path.resolve(`resources/film-crew-profiles-v2/profiles/${profile}/skills/${skill}/references/camera-style.md`), 'utf8');
      expect(cameraStyle).toContain('3～4秒是本项目常规视觉镜头的默认偏好');
      expect(cameraStyle).toContain('表演完整性与可读性优先');
      expect(cameraStyle).toContain('不因达到4秒截断表演');
    }
    expect(text).toContain('正常流程不加导演回收、表演复审或逐岗原样重交回合');
    expect(text).not.toMatch(/\b(?:projectId|sceneId|runId|revision|planVersion|actingRevision|handoffId)\b/);
    expect(text).not.toMatch(/scripts\/|oxlyc_submit_crew|oxlyc_crew_status|oxlyc_retry_crew_delivery/);
  });
  it('names a stale CUT reference in the blocking plan', () => {
    const issues: CrewContractIssue[] = [];
    const plan = { schema: 'actor-blocking/v1', scenes: [{ scene_id: '城头', geography: '城门上方', actors: [] }],
      changes: [{ cut_id: 'CUT-39', scene_id: '城头' }] };
    expect(parseActorBlocking(plan, [{ cut_id: 'CUT-34', duration: 4 }], issues, 't_root')).toBeNull();
    expect(issues).toContainEqual(expect.objectContaining({ code: 'actor_blocking',
      path: 'brief.blocking_plan.changes[0].cut_id', message: expect.stringContaining('CUT-39') }));
  });
  it('orders valid stand changes by CUT without changing their content', () => {
    const plan = { schema: 'actor-blocking/v1', scenes: [{ scene_id: '城头', geography: '城门上方', actors: [] }],
      changes: [{ cut_id: 'CUT-02', scene_id: '城头' }, { cut_id: 'CUT-01', scene_id: '城头' }] };
    const cuts = [{ cut_id: 'CUT-01', duration: 4 }, { cut_id: 'CUT-02', duration: 4 }];
    const ordered = orderBlockingChanges(plan, cuts) as typeof plan;
    expect(ordered.changes.map(change => change.cut_id)).toEqual(['CUT-01', 'CUT-02']);
    expect(plan.changes.map(change => change.cut_id)).toEqual(['CUT-02', 'CUT-01']);
    expect(parseActorBlocking(ordered, cuts, [], 't_root')).not.toBeNull();
    expect(orderBlockingChanges({ ...plan, changes: [{ cut_id: 'CUT-39' }] }, cuts)).toMatchObject({ changes: [{ cut_id: 'CUT-39' }] });
  });
  it('pinpoints a movement whose actor is absent from the current scene', () => {
    const issues: CrewContractIssue[] = [];
    const plan = { schema: 'actor-blocking/v1', scenes: [{ scene_id: '城头', geography: '城门上方', actors: [] }],
      changes: [{ cut_id: 'CUT-01', scene_id: '城头', moves: [{ actor: '玄武', action: '举盾', facing: '关外' }] }] };
    expect(parseActorBlocking(plan, [{ cut_id: 'CUT-01', duration: 4 }], issues, 't_root')).toBeNull();
    expect(issues).toContainEqual(expect.objectContaining({ code: 'actor_blocking',
      path: 'brief.blocking_plan.changes[0].moves[0].actor', message: expect.stringContaining('玄武') }));
  });
  it('names a duplicate group in one scene', () => {
    const issues: CrewContractIssue[] = [];
    const actor = { actor: '守城士卒', position: '垛口后', facing: '关外', gaze: '城下' };
    const plan = { schema: 'actor-blocking/v1', scenes: [{ scene_id: '城头', geography: '城门上方', actors: [actor, { ...actor }] }], changes: [] };
    expect(parseActorBlocking(plan, [], issues, 't_root')).toBeNull();
    expect(issues).toContainEqual(expect.objectContaining({ code: 'actor_blocking',
      path: 'brief.blocking_plan.scenes[0].actors[1].actor', message: expect.stringContaining('守城士卒 重复') }));
  });
});
