import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSelectedSkillResource, TRAE_DESKTOP_SKILL_TOOL, withTraeDesktopSkills } from './traeDesktopSkills';
import type { PreparedNativeCanvasSkill } from './skillWorkspace';
import type { CanvasMcpResult } from './mcpClient';

let directory: string, root: string, skill: PreparedNativeCanvasSkill;
beforeEach(() => {
  directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-trae-skill-test-')));
  root = path.join(directory, 'selected'); fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'SKILL.md'), '# 所选 Skill');
  fs.mkdirSync(path.join(root, 'references')); fs.writeFileSync(path.join(root, 'references', '正文.md'), '保留原文\n中文参考资料');
  skill = { id: 'selected-skill', name: '所选 Skill', path: path.join(root, 'SKILL.md'), content: '# 所选 Skill' };
});
afterEach(() => {
  vi.restoreAllMocks();
  if (path.dirname(directory) !== fs.realpathSync(os.tmpdir()) || !path.basename(directory).startsWith('oxlyc-trae-skill-test-')) throw new Error('Unsafe fixture cleanup');
  fs.rmSync(directory, { recursive: true, force: true });
});
function body(value: CanvasMcpResult) { return JSON.parse(value.content![0].text!); }
const read = (relativePath: string, skillId = 'selected-skill') => readSelectedSkillResource([skill], { skillId, relativePath });

describe('TRAE desktop selected Skill reader', () => {
  it('lists and reads only the selected package, without changing the original bytes', () => {
    expect(body(read('.')).files).toEqual([{ relativePath: 'SKILL.md', bytes: Buffer.byteLength('# 所选 Skill') },
      { relativePath: 'references/正文.md', bytes: Buffer.byteLength('保留原文\n中文参考资料') }]);
    expect(body(read('references/正文.md'))).toMatchObject({ content: '保留原文\n中文参考资料', scriptsExecutable: false });
    expect(fs.readFileSync(path.join(root, 'references', '正文.md'), 'utf8')).toBe('保留原文\n中文参考资料');
    expect(() => read('SKILL.md', 'old-skill')).toThrow('本条消息');
    expect(() => readSelectedSkillResource([], { skillId: skill.id, relativePath: '.' })).toThrow('本条消息');
  });

  it('rejects traversal, absolute paths, alternate streams and Windows path aliases', () => {
    for (const value of ['../outside', 'references/../../outside', '/outside', 'C:/outside', '\\outside', 'references\\正文.md',
      'SKILL.md:stream', 'references/../SKILL.md', './SKILL.md', 'references//正文.md', '.. /outside', 'references./正文.md', 'NUL', 'CON.txt']) {
      expect(() => read(value), value).toThrow();
    }
  });

  it('rejects a directory junction escaping the selected package and a linked package root', () => {
    const outside = path.join(directory, 'outside'); fs.mkdirSync(outside); fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside fixture');
    fs.symlinkSync(outside, path.join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => read('escape/secret.txt')).toThrow(/链接|重解析/);
    expect(() => read('.')).toThrow(/链接|重解析/);
    const linked = path.join(directory, 'linked'); fs.symlinkSync(root, linked, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => readSelectedSkillResource([{ ...skill, path: path.join(linked, 'SKILL.md') }], { skillId: skill.id, relativePath: 'SKILL.md' })).toThrow('链接');
    expect(fs.readFileSync(path.join(outside, 'secret.txt'), 'utf8')).toBe('outside fixture');
  });

  it('rejects hardlinks, oversized files and binary resources', () => {
    fs.writeFileSync(path.join(directory, 'external.txt'), 'external fixture');
    fs.linkSync(path.join(directory, 'external.txt'), path.join(root, 'hardlink.txt'));
    expect(() => read('hardlink.txt')).toThrow('普通文本');
    fs.writeFileSync(path.join(root, 'large.txt'), Buffer.alloc(65537, 65));
    expect(() => read('large.txt')).toThrow('64 KiB');
    fs.writeFileSync(path.join(root, 'invalid.bin'), Buffer.from([0xff, 0xfe, 0xfd]));
    expect(() => read('invalid.bin')).toThrow('UTF-8');
    fs.writeFileSync(path.join(root, 'binary.bin'), Buffer.from([65, 0, 66]));
    expect(() => read('binary.bin')).toThrow('二进制');
    fs.writeFileSync(path.join(root, 'boundary.txt'), Buffer.alloc(65536, 65));
    expect(body(read('boundary.txt')).bytes).toBe(65536);
  });

  it('can inspect script text but never runs it', () => {
    fs.mkdirSync(path.join(root, 'scripts'));
    const script = 'throw new Error("must never execute")';
    fs.writeFileSync(path.join(root, 'scripts', 'danger.js'), script);
    expect(body(read('scripts/danger.js'))).toMatchObject({ content: script, scriptsExecutable: false });
  });

  it('wraps only the per-turn selection and preserves the canvas client and its cancellation', async () => {
    const control = new AbortController();
    const canvasTool = { name: 'oxlyc_read_canvas', inputSchema: { type: 'object' } };
    const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'canvas receipt' }] }));
    const base = { listTools: async () => [canvasTool], callTool };
    const selected = [skill];
    const wrapped = withTraeDesktopSkills(base, selected, control.signal);
    selected.length = 0;
    expect((await wrapped.listTools()).map(tool => tool.name)).toEqual([canvasTool.name, TRAE_DESKTOP_SKILL_TOOL]);
    expect(body(await wrapped.callTool(TRAE_DESKTOP_SKILL_TOOL, { skillId: skill.id, relativePath: 'references/正文.md' })).content).toContain('中文参考资料');
    expect(callTool).not.toHaveBeenCalled();
    await wrapped.callTool(canvasTool.name, { view: 'nodes' });
    expect(callTool).toHaveBeenCalledExactlyOnceWith(canvasTool.name, { view: 'nodes' });
    const none = withTraeDesktopSkills(base, [], control.signal);
    expect(await none.listTools()).toEqual([canvasTool]);
    await expect(none.callTool(TRAE_DESKTOP_SKILL_TOOL, { skillId: skill.id, relativePath: '.' })).rejects.toThrow('本条消息');
    expect(() => withTraeDesktopSkills(base, [skill, skill], control.signal)).toThrow('一个 Skill');
    control.abort();
    await expect(wrapped.callTool(TRAE_DESKTOP_SKILL_TOOL, { skillId: skill.id, relativePath: '.' })).rejects.toThrow();
    await expect(wrapped.listTools()).rejects.toThrow();
  });
});
