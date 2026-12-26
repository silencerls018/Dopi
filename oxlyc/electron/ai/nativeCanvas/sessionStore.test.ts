import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { nativeCanvasSessionStore, readExistingNativeCanvasSession, resolveAcpSessionId } from './sessionStore';
import { NATIVE_CANVAS_AGENTS } from '../../shared/nativeCanvas';
import { miniMaxAssetWriterThread } from '../../shared/dramaSkill';
import { projectHistoryFiles } from '../../projects/projectHistoryFiles';

const directories: string[] = [];
function identity() {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-store-test-')); directories.push(projectRoot);
  return { projectRoot, projectId: 'project', canvasId: 'canvas', threadId: 'thread' };
}
afterEach(() => {
  for (const root of directories.splice(0)) {
    if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('oxlyc-native-store-test-')) fs.rmSync(root, { recursive: true, force: true });
  }
});
describe('native canvas persisted ownership', () => {
  it('permits omitted ACP load echoes, but never a different or malformed ID', () => {
    const store = nativeCanvasSessionStore(identity());
    store.write('existing:chat', 'tools');
    const saved = store.read();
    expect(resolveAcpSessionId(saved, undefined, 'wrong session')).toBe('existing:chat');
    expect(resolveAcpSessionId(saved, 'existing:chat', 'wrong session')).toBe('existing:chat');
    expect(resolveAcpSessionId(null, 'new:chat', 'wrong session')).toBe('new:chat');
    for (const malformed of [null, false, 0, {}, '', 'old/chat', 'x'.repeat(201)]) {
      expect(() => resolveAcpSessionId(saved, malformed, 'wrong session')).toThrow('wrong session');
      expect(() => resolveAcpSessionId(null, malformed, 'wrong session')).toThrow('未返回有效会话标识');
    }
    expect(() => resolveAcpSessionId(saved, 'other:chat', 'wrong session')).toThrow('wrong session');
    expect(() => resolveAcpSessionId(null, undefined, 'wrong session')).toThrow('未返回有效会话标识');
    expect(store.read()).toEqual(saved);
  });
  it('resets and rolls back the project writer mapping without deleting workspace files or older independent chats', async () => {
    const data = { ...identity(), agent: 'minimax' as const, threadId: miniMaxAssetWriterThread };
    const writer = nativeCanvasSessionStore(data);
    writer.write('writer', 'tools');
    const legacy = nativeCanvasSessionStore({ ...data, threadId: 'drama-draft-' + crypto.randomUUID() });
    legacy.write('legacy', 'tools');
    const file = path.join(writer.workspace, 'output.txt');
    fs.writeFileSync(file, 'keep');
    const history = await projectHistoryFiles(data.projectRoot, path.join(data.projectRoot, 'backup'), data.projectId, {});
    await history.apply(() => ({}));
    expect(readExistingNativeCanvasSession({ ...data, canvasId: 'another' })).toBeNull();
    expect(fs.readFileSync(file, 'utf8')).toBe('keep');
    expect(legacy.read()?.nativeThreadId).toBe('legacy');
    await history.rollback();
    expect(readExistingNativeCanvasSession({ ...data, canvasId: 'another' })?.nativeThreadId).toBe('writer');
  });
  it('reads only an existing receipt without creating session or workspace directories', () => {
    const data = { ...identity(), agent: 'doubao' as const };
    expect(readExistingNativeCanvasSession(data)).toBeNull();
    expect(fs.readdirSync(data.projectRoot)).toEqual([]);

    const store = nativeCanvasSessionStore(data);
    store.write(`doubao:${'a'.repeat(64)}:100`, 'tools');
    fs.rmdirSync(store.workspace);
    expect(readExistingNativeCanvasSession(data)).toEqual(store.read());
    expect(fs.existsSync(store.workspace)).toBe(false);
    expect(readExistingNativeCanvasSession({ ...data, canvasId: 'other-canvas' })).toBeNull();
    expect(fs.readdirSync(path.join(data.projectRoot, '.oxlyc', 'native-canvas'))).toHaveLength(1);
  });

  it('keeps every agent in a different native session for the same visible identity and rejects swapped ownership', () => {
    const data = identity()
    const stores = NATIVE_CANVAS_AGENTS.map(agent => nativeCanvasSessionStore({ ...data, agent }))
    expect(new Set(stores.map(store => store.workspace)).size).toBe(NATIVE_CANVAS_AGENTS.length)
    stores.forEach((store, index) => store.write(`native-${NATIVE_CANVAS_AGENTS[index]}`, 'tools'))
    stores.forEach((store, index) => expect(store.read()?.nativeThreadId).toBe(`native-${NATIVE_CANVAS_AGENTS[index]}`))
    const targetFile = path.join(path.dirname(stores[3].workspace), 'session.json')
    fs.writeFileSync(targetFile, JSON.stringify(stores[2].read()))
    expect(() => stores[3].read()).toThrow('归属不一致')
    expect(stores[2].read()?.nativeThreadId).toBe('native-qoder')
  })
  it('keeps old Codex mappings and isolates the same visible identity in Workbuddy', () => {
    const data = identity(), codex = nativeCanvasSessionStore(data)
    codex.write('codex-existing', 'tools')
    expect(nativeCanvasSessionStore({ ...data, agent: 'codex' }).workspace).toBe(codex.workspace)
    const workbuddy = nativeCanvasSessionStore({ ...data, agent: 'workbuddy' })
    expect(workbuddy.read()).toBeNull()
    expect(workbuddy.workspace).not.toBe(codex.workspace)
    workbuddy.write('codebuddy:session-1', 'tools')
    expect(workbuddy.read()).toMatchObject({ agent: 'workbuddy', nativeThreadId: 'codebuddy:session-1' })
    expect(codex.read()?.nativeThreadId).toBe('codex-existing')
  })
  it.each(NATIVE_CANVAS_AGENTS)('isolates chats, canvases and projects for %s even when the other IDs are identical', agent => {
    const data = { ...identity(), agent }, store = nativeCanvasSessionStore(data);
    store.write('native-1', 'tools-hash');
    expect(nativeCanvasSessionStore(data).read()?.nativeThreadId).toBe('native-1');
    for (const change of [{ projectId: 'other' }, { canvasId: '../other' }, { threadId: '../../other' }]) {
      const other = nativeCanvasSessionStore({ ...data, ...change });
      expect(other.read()).toBeNull();
      expect(path.relative(data.projectRoot, other.workspace).startsWith('..')).toBe(false);
      other.write('native-2', 'tools-hash');
      expect(readExistingNativeCanvasSession(data)?.nativeThreadId).toBe('native-1');
    }
  });
  it('rejects modified ownership without replacing the stored file', () => {
    const data = identity(), store = nativeCanvasSessionStore(data); store.write('native-1', 'tools');
    const file = path.join(path.dirname(store.workspace), 'session.json');
    const tampered = { ...store.read(), canvasId: 'foreign' }; fs.writeFileSync(file, JSON.stringify(tampered));
    expect(() => store.read()).toThrow('归属不一致');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).canvasId).toBe('foreign');
  });
  it('refuses directory junctions in the private workspace path', () => {
    const data = identity(), elsewhere = identity();
    fs.symlinkSync(elsewhere.projectRoot, path.join(data.projectRoot, '.oxlyc'), 'junction');
    expect(() => nativeCanvasSessionStore(data)).toThrow('不能包含链接');
    expect(() => readExistingNativeCanvasSession(data)).toThrow('不能包含链接');
    fs.unlinkSync(path.join(data.projectRoot, '.oxlyc'));
  });

  it('refuses the project root itself when it is a directory link in read-only lookup', () => {
    const data = identity(), elsewhere = identity();
    const link = path.join(data.projectRoot, 'linked-project');
    fs.symlinkSync(elsewhere.projectRoot, link, 'junction');
    try { expect(() => readExistingNativeCanvasSession({ ...data, projectRoot: link })).toThrow('不能包含链接'); }
    finally { fs.unlinkSync(link); }
  });
});
