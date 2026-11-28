import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../projects/repository', () => ({ projectDirById: () => null, resolveProjectRelativePath: () => { throw new Error('unavailable'); } }));
import { archiveDirectorInput, readCrewHandoff, saveCrewHandoff } from './crewHandoff';
import { emptyState } from './crewDeliveryStore';
import { upgradeCrewHandoffSection } from '../roles/crewHandoffSectionUpgrade';
let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-handoff-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
it('keeps complete director output in the default photography view and reads frozen source only on demand', () => {
  const original = '第一场\n甲：你……来了？\n乙停住，转头。\n第二场';
  archiveDirectorInput(dir, 's', original); archiveDirectorInput(dir, 's', original);
  const files = fs.readdirSync(path.join(dir, '.oxlyc/crew-inputs'));
  expect(files).toHaveLength(1);
  expect(fs.readFileSync(path.join(dir, '.oxlyc/crew-inputs', files[0]), 'utf8')).toBe(original);
  const source = path.join(dir, 'script.txt'); fs.writeFileSync(source, original);
  const state = emptyState({ projectId: 'a', sceneId: 'scene', runId: 'r' });
  state.sources.director = { role: 'director', revision: 1, payload: { planVersion: 'v1', handoff: { synopsis: '重逢', notes: '完整调度。'.repeat(4000), source: { path: 'script.txt', startLine: 2, endLine: 3 } } } };
  state.sources.acting = { role: 'acting', revision: 1, payload: { events: [{ id: 'E1', parentShotId: 'D1', text: '正式表演：先停顿，再抬眼。' }] } };
  state.sources.art = { role: 'art', revision: 1, payload: { assets: [{ id: 'A1', name: '场景', variant: '', view: '全景', category: 'scene', prompt: '美术设定：窗户在西墙。' }] } };
  const first = saveCrewHandoff(state, dir, () => source); state.handoffId = first;
  let offset = 0, version: string | undefined, content = '';
  for (;;) {
    const page = readCrewHandoff(state, dir, { view: 'handoff', handoffId: first, forRole: 'cinematography', offset, version }) as { content: string; complete: boolean; nextOffset: number; version: string };
    content += page.content; if (page.complete) break; offset = page.nextOffset; version = page.version;
  }
  expect(content).not.toContain('甲：你……来了？');
  expect(content).not.toContain('乙停住，转头。');
  expect(content).toContain('正式表演：先停顿，再抬眼。');
  expect(content).toContain('美术设定：窗户在西墙。');
  expect(content).not.toContain('第二场');
  expect(content.match(/完整调度。/g)).toHaveLength(4000);
  fs.writeFileSync(source, '篡改后的原文');
  expect(readCrewHandoff(state, dir, { handoffId: first, forRole: 'cinematography', view: 'source', startLine: 2, endLine: 2 }))
    .toMatchObject({ content: '乙停住，转头。', startLine: 2, endLine: 2, totalLines: 2, sourceAvailable: true, complete: true });
  expect(readCrewHandoff(state, dir, { handoffId: first, view: 'source' }))
    .toMatchObject({ content: '甲：你……来了？\n乙停住，转头。' });
  expect(() => readCrewHandoff(state, dir, { view: 'source', startLine: 0 })).toThrow('行范围');
  expect(() => readCrewHandoff(state, dir, { view: 'source', endLine: 3 })).toThrow('行范围');
  expect(() => readCrewHandoff(state, dir, { view: 'source', startLine: 2, endLine: 1 })).toThrow('行范围');
  state.sources.acting = { role: 'acting', revision: 1, payload: { events: [] } };
  const second = saveCrewHandoff(state, dir, () => source);
  const stored = JSON.parse(fs.readFileSync(path.join(dir, 'handoffs', `${second}.json`), 'utf8'));
  expect(stored.sceneText).toBe('甲：你……来了？\n乙停住，转头。');
  expect(() => readCrewHandoff(state, dir, { handoffId: first, offset: 1, version: 'wrong' })).toThrow('版本');
  const foreign = { ...state, scope: { ...state.scope, projectId: 'b' } };
  expect(() => readCrewHandoff(foreign, dir, { handoffId: first })).toThrow('身份');
  expect(() => readCrewHandoff(foreign, dir, { handoffId: first, view: 'source' })).toThrow('身份');
});
it('pages selected frozen source without leaking adjacent scenes or changing the source for other roles', () => {
  const state = emptyState({ projectId: 'a', sceneId: 's', runId: 'r' });
  const original = '本场台词。'.repeat(4000);
  const source = path.join(dir, 'script.txt');
  fs.writeFileSync(source, `前场\n${original}\n后场`);
  state.sources.director = { role: 'director', revision: 1, payload: { handoff: { synopsis: '梗概', notes: '导演成果', source: { path: 'script.txt', startLine: 2, endLine: 2 } } } };
  state.handoffId = saveCrewHandoff(state, dir, () => source);
  const first = readCrewHandoff(state, dir, { view: 'source', startLine: 1, endLine: 1 }) as { content: string; version: string; nextOffset: number };
  const second = readCrewHandoff(state, dir, { view: 'source', startLine: 1, endLine: 1, offset: first.nextOffset, version: first.version }) as { content: string; complete: boolean };
  expect(first.content + second.content).toBe(original);
  expect(second.complete).toBe(true);
  expect(() => readCrewHandoff(state, dir, { view: 'source', offset: 1, version: 'wrong' })).toThrow('版本');
  for (const forRole of ['acting', 'director']) expect((readCrewHandoff(state, dir, { forRole }) as { content: string }).content).toContain('本场台词。');
  for (const forRole of ['cinematography', 'art']) expect((readCrewHandoff(state, dir, { forRole }) as { content: string }).content).not.toContain('本场台词。');
});
it('reports missing source honestly and preserves custom creative directions during the policy migration', () => {
  const state = emptyState({ projectId: 'a', sceneId: 's', runId: 'r' });
  state.sources.director = { role: 'director', revision: 1, payload: { handoff: { synopsis: '梗概', notes: '全部成果', source: { path: 'missing.txt' } } } };
  state.handoffId = saveCrewHandoff(state, dir);
  expect(readCrewHandoff(state, dir, { forRole: 'cinematography' })).toMatchObject({ sourceAvailable: false, sourceError: expect.stringContaining('原文未能读取') });
  expect(readCrewHandoff(state, dir, { forRole: 'cinematography', view: 'source' })).toMatchObject({ sourceAvailable: false, content: expect.stringContaining('原文未能读取') });
  expect(upgradeCrewHandoffSection('用户定制：保留长镜头。\n', '## 交接资料与原文读取\n摄影按需核对原文。\n')).toContain('用户定制：保留长镜头。');
});

it('supports legacy non-director submissions and refuses a damaged fixed source without rereading newer text', () => {
  const state = emptyState({ projectId: 'a', sceneId: 's', runId: 'r' });
  state.sources.acting = { role: 'acting', revision: 1, payload: { events: [] } };
  state.handoffId = saveCrewHandoff(state, dir);
  state.sources.art = { role: 'art', revision: 1, payload: { assets: [] } };
  expect(() => saveCrewHandoff(state, dir)).not.toThrow();
  const file = path.join(dir, 'handoffs', `${state.handoffId}.json`);
  const damaged = JSON.parse(fs.readFileSync(file, 'utf8')); damaged.sceneText = '未核实文本';
  fs.writeFileSync(file, JSON.stringify(damaged));
  const read = vi.fn();
  state.handoffId = saveCrewHandoff(state, dir, read);
  expect(read).not.toHaveBeenCalled();
  expect(readCrewHandoff(state, dir, {})).toMatchObject({ sourceAvailable: false, sourceError: expect.stringContaining('无法验证') });
});
