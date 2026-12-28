import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFreshBundledSkills, provisionBundledSkills } from './bundledSkillProvision';

const hash = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');

describe('bundled skill provisioning', () => {
  let temporaryRoot: string;
  let source: string;
  let home: string;
  let files: { path: string; sha256: string }[];

  function addFile(relative: string, data: string | Buffer) {
    const target = path.join(source, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data);
    files.push({ path: relative, sha256: hash(data) });
  }
  function writeManifest() {
    fs.writeFileSync(path.join(source, 'SOURCE.json'), JSON.stringify({ files }));
  }
  const provision = () => provisionBundledSkills(source, home, 'test-skills', '测试');

  beforeEach(() => {
    temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-skill-cache-'));
    source = path.join(temporaryRoot, 'source');
    home = path.join(temporaryRoot, 'profile');
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, 'LICENSE'), 'license');
    files = [];
    addFile('skills/example/SKILL.md', '# Skill\n');
    addFile('skills/example/state/confirmed.md', 'initial');
    addFile('skills/example/examples/image.png', Buffer.alloc(1024 * 1024, 7));
    writeManifest();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
  });

  const install = (signal = new AbortController().signal) =>
    installFreshBundledSkills(source, home, 'test-skills', '测试', signal);

  it('publishes only a complete profile, limits concurrent writes and retains synchronous repair', async () => {
    for (let i = 0; i < 20; i++) addFile(`skills/example/data/${i}.txt`, String(i));
    writeManifest();
    const write = fs.promises.writeFile;
    let active = 0;
    let peak = 0;
    vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (...args) => {
      peak = Math.max(peak, ++active);
      try {
        expect(fs.existsSync(home)).toBe(false);
        await write(...args);
      } finally { active--; }
    });
    await install();
    expect(peak).toBe(4);
    expect(active).toBe(0);
    expect(fs.readFileSync(path.join(home, 'test-skills-LICENSE'), 'utf8')).toBe('license');
    expect(JSON.parse(fs.readFileSync(path.join(home, 'test-skills-source.json'), 'utf8')).files).toEqual(files);
    for (const file of files) expect(hash(fs.readFileSync(path.join(home, file.path)))).toBe(file.sha256);
    const skill = path.join(home, files[0].path);
    const missing = path.join(home, files[1].path);
    fs.writeFileSync(skill, 'my workflow');
    fs.unlinkSync(missing);
    await install();
    expect(fs.existsSync(missing)).toBe(false);
    provision();
    expect(fs.readFileSync(skill, 'utf8')).toBe('my workflow');
    expect(fs.readFileSync(missing, 'utf8')).toBe('initial');
  });

  it('verifies the entire source before writing a new profile', async () => {
    fs.writeFileSync(path.join(source, files[1].path), 'bad data');
    const write = vi.spyOn(fs.promises, 'writeFile');
    await expect(install()).rejects.toThrow('校验失败');
    expect(write).not.toHaveBeenCalled();
    expect(fs.readdirSync(temporaryRoot)).toEqual(['source']);
  });

  it('does not replace a user profile created while writes are pending', async () => {
    const write = fs.promises.writeFile;
    vi.spyOn(fs.promises, 'writeFile').mockImplementationOnce(async (...args) => {
      fs.mkdirSync(home);
      fs.writeFileSync(path.join(home, 'SOUL.md'), 'local identity');
      await write(...args);
    });
    await install();
    expect(fs.readdirSync(home)).toEqual(['SOUL.md']);
    expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toBe('local identity');
    expect(fs.readdirSync(temporaryRoot).sort()).toEqual(['profile', 'source']);
  });

  it('warms only a verified manifest for an existing profile and leaves repairs to normal provisioning', async () => {
    fs.cpSync(path.join(source, 'skills'), path.join(home, 'skills'), { recursive: true });
    fs.copyFileSync(path.join(source, 'SOURCE.json'), path.join(home, 'test-skills-source.json'));
    fs.copyFileSync(path.join(source, 'LICENSE'), path.join(home, 'test-skills-LICENSE'));
    const skill = path.join(home, files[0].path);
    const missing = path.join(home, files[1].path);
    fs.writeFileSync(skill, 'my workflow');
    fs.unlinkSync(missing);
    const read = vi.spyOn(fs, 'readFileSync');
    const readAsync = vi.spyOn(fs.promises, 'readFile');
    const write = vi.spyOn(fs.promises, 'writeFile');
    await install();
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(readAsync.mock.calls.map(call => String(call[0]))).toContain(path.join(source, files[2].path));
    expect(fs.existsSync(missing)).toBe(false);
    readAsync.mockClear();
    await install();
    expect(readAsync.mock.calls.map(call => String(call[0]))).toEqual([path.join(source, 'SOURCE.json')]);
    provision();
    expect(read.mock.calls.map(call => String(call[0]))).toEqual([
      path.join(source, 'SOURCE.json'), path.join(source, files[1].path),
    ]);
    read.mockRestore();
    expect(fs.readFileSync(skill, 'utf8')).toBe('my workflow');
    expect(fs.readFileSync(missing, 'utf8')).toBe('initial');
  });

  it('yields to IPC and cancellation even when every archived read resolves immediately', async () => {
    const controller = new AbortController();
    for (let i = 0; i < 20; i++) addFile(`skills/example/items/${i}.txt`, String(i));
    writeManifest();
    const read = vi.spyOn(fs.promises, 'readFile').mockImplementation(async file => {
      if (file === path.join(source, files[0].path)) setImmediate(() => controller.abort());
      return fs.readFileSync(String(file));
    });
    await expect(install(controller.signal)).rejects.toThrow(/abort/i);
    expect(read.mock.calls).toHaveLength(5); // one manifest, one group of four
    expect(fs.readdirSync(temporaryRoot)).toEqual(['source']);
  });

  it.each(['abort', 'read error'])('bounds and drains reads on %s without caching a partial verification', async mode => {
    fs.mkdirSync(home);
    for (let i = 0; i < 15; i++) addFile(`skills/example/items/${i}.txt`, String(i));
    writeManifest();
    const controller = new AbortController();
    const read = fs.promises.readFile;
    let active = 0;
    let calls = 0;
    const reader = vi.spyOn(fs.promises, 'readFile').mockImplementation(async (file, options) => {
      if (file === path.join(source, 'SOURCE.json')) return read(file, options);
      const call = ++calls;
      active++;
      try {
        await new Promise<void>(resolve => setImmediate(resolve));
        if (call === 1) {
          if (mode === 'abort') controller.abort();
          else throw new Error('read failure');
        }
        return await read(file, options);
      } finally { active--; }
    });
    await expect(install(controller.signal)).rejects.toThrow(mode === 'abort' ? /abort/i : 'read failure');
    expect(calls).toBe(4);
    expect(active).toBe(0);
    expect(fs.readdirSync(home)).toEqual([]);
    reader.mockRestore();
    const guide = path.join(source, files[0].path);
    fs.writeFileSync(guide, 'damaged');
    await expect(install()).rejects.toThrow('校验失败');
    fs.writeFileSync(guide, '# Skill\r\n');
    await install();
    expect(fs.readdirSync(home)).toEqual([]);
    provision();
    expect(fs.readFileSync(path.join(home, files[0].path), 'utf8')).toBe('# Skill\n');
  });

  it.each(['abort', 'write error'])('drains writes, discards only staging and allows retry after %s', async (mode) => {
    const controller = new AbortController();
    const write = fs.promises.writeFile;
    let active = 0;
    let calls = 0;
    const writer = vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (...args) => {
      const call = ++calls;
      active++;
      try {
        await new Promise<void>(resolve => setImmediate(resolve));
        if (call === 1) {
          if (mode === 'abort') controller.abort();
          else throw new Error('disk full');
        }
        await write(...args);
      } finally { active--; }
    });
    await expect(install(controller.signal)).rejects.toThrow(mode === 'abort' ? /abort/i : 'disk full');
    expect(active).toBe(0);
    expect(calls).toBe(4);
    expect(fs.readdirSync(temporaryRoot)).toEqual(['source']);
    writer.mockRestore();
    await install();
    expect(fs.readFileSync(path.join(home, files[0].path), 'utf8')).toBe('# Skill\n');
  });

  it('does not create a staging directory when shutdown has started', async () => {
    await expect(install(AbortSignal.abort())).rejects.toThrow(/abort/i);
    expect(fs.readdirSync(temporaryRoot)).toEqual(['source']);
  });

  it('reads only the manifest on repeated listing, preserving edits and all user data', () => {
    provision();
    const skill = path.join(home, 'skills/example/SKILL.md');
    const state = path.join(home, 'skills/example/state/confirmed.md');
    fs.writeFileSync(skill, 'my workflow');
    fs.writeFileSync(state, 'confirmed by user');
    const credentials = path.join(home, '.env');
    const chat = path.join(home, 'chat.json');
    fs.writeFileSync(credentials, 'private placeholder');
    fs.writeFileSync(chat, 'saved conversation');
    const read = vi.spyOn(fs, 'readFileSync');
    const write = vi.spyOn(fs, 'writeFileSync');
    provision();
    expect(read.mock.calls.map(call => String(call[0]))).toEqual([path.join(source, 'SOURCE.json')]);
    expect(write).not.toHaveBeenCalled();
    read.mockRestore();
    expect(fs.readFileSync(skill, 'utf8')).toBe('my workflow');
    expect(fs.readFileSync(state, 'utf8')).toBe('confirmed by user');
    expect(fs.readFileSync(credentials, 'utf8')).toBe('private placeholder');
    expect(fs.readFileSync(chat, 'utf8')).toBe('saved conversation');
  });

  it('repairs missing files with verified bytes while retaining neighboring user edits', () => {
    provision();
    const skill = path.join(home, 'skills/example/SKILL.md');
    fs.unlinkSync(skill);
    const state = path.join(home, 'skills/example/state/confirmed.md');
    fs.writeFileSync(state, 'user state');
    const read = vi.spyOn(fs, 'readFileSync');
    provision();
    expect(read.mock.calls.map(call => String(call[0]))).toEqual([
      path.join(source, 'SOURCE.json'), path.join(source, 'skills/example/SKILL.md'),
    ]);
    read.mockRestore();
    expect(fs.readFileSync(skill, 'utf8')).toBe('# Skill\n');
    expect(fs.readFileSync(state, 'utf8')).toBe('user state');
  });

  it('revalidates a changed bundle and installs new files without replacing existing ones', () => {
    provision();
    const skill = path.join(home, 'skills/example/SKILL.md');
    fs.writeFileSync(skill, 'edited');
    addFile('skills/example/new.md', 'new version');
    writeManifest();
    const read = vi.spyOn(fs, 'readFileSync');
    provision();
    expect(read.mock.calls.map(call => String(call[0]))).toContain(path.join(source, 'skills/example/examples/image.png'));
    expect(fs.readFileSync(path.join(home, 'skills/example/new.md'), 'utf8')).toBe('new version');
    expect(fs.readFileSync(skill, 'utf8')).toBe('edited');
  });

  it('rejects damaged updates before installing anything and does not cache failed verification', () => {
    provision();
    addFile('skills/example/new.md', 'new version');
    writeManifest();
    const image = path.join(source, 'skills/example/examples/image.png');
    fs.writeFileSync(image, 'damaged');
    expect(provision).toThrow('校验失败');
    expect(fs.existsSync(path.join(home, 'skills/example/new.md'))).toBe(false);
    fs.writeFileSync(image, Buffer.alloc(1024 * 1024, 7));
    provision();
    expect(fs.readFileSync(path.join(home, 'skills/example/new.md'), 'utf8')).toBe('new version');
  });

  it('does not trust damaged source bytes when repairing a missing file from a cached version', () => {
    provision();
    const relative = 'skills/example/SKILL.md';
    fs.unlinkSync(path.join(home, relative));
    fs.writeFileSync(path.join(source, relative), 'damaged');
    expect(provision).toThrow('校验失败');
    expect(fs.existsSync(path.join(home, relative))).toBe(false);
  });

  it('installs independently into another profile after the bundle has been verified', () => {
    provision();
    home = path.join(temporaryRoot, 'second-profile');
    provision();
    expect(fs.readFileSync(path.join(home, 'skills/example/SKILL.md'), 'utf8')).toBe('# Skill\n');
    expect(fs.statSync(path.join(home, 'skills/example/examples/image.png')).size).toBe(1024 * 1024);
  });

  it('verifies the real drama bundle, upgrades its untouched legacy video guide and preserves local edits', () => {
    const drama = path.resolve('resources/drama-bot');
    const guide = 'skills/short-drama-video-prompts/SKILL.md';
    const install = () => provisionBundledSkills(drama, home, 'drama-skills', '剧宝');
    install();
    const target = path.join(home, guide);
    const bundled = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
    expect(bundled).toContain('第三种位置可直接用本镜的首尾文字');
    expect(bundled).toContain('站位图是可选参考');
    expect(bundled).toContain('普通 `@` 图片参考标明起始站位图和结束站位图');
    expect(bundled).toContain('用户明确要求设计整场站位且尚无视频节点时');
    expect(bundled).toContain('把人物相对地标的位置和朝向并入「空间与朝向」，把走位后的落点并入「结束状态」');
    expect(bundled).toContain('没有连续性段时，在站位说明中写出人物相对地标的位置与朝向');
    expect(bundled).toContain('「资产引用」「素材引用」或「图片参考」');
    expect(bundled).toContain('在该栏末尾空一行，独占一行写 `【人物站位参考图｜严禁入镜】`');
    expect(bundled).toContain('无法确定图片引用栏时，在整篇提示词末尾空一行，放入整个小节');
    expect(bundled).toContain('标题下换行，每张图单独一行，先放实际的 `@` 图片引用，空一格写');
    const beforeSection = bundled.replace(/\r\n/g, '\n')
      .replace(/\n\n只有本镜实际引用站位图时，[^\n]*?空一格写/u, '引用站位图时，在「素材引用」里每张图单独一行，先放实际的 `@` 图片引用，紧接着写')
      .replace('没有连续性段时，在站位说明中', '没有连续性段时，在此节点的「素材引用」段末')
      .replace('在站位图小节分别用普通', '在「素材引用」段分别用普通');
    const beforeContinuity = beforeSection.replace(/^已有 `\[场景与动作连续性\]` 时，[^\n]*\n\n/mu, '')
      .replace('没有连续性段时，在此节点', '在此节点');
    const previous = beforeContinuity.replace('用户明确要求设计整场站位且尚无视频节点时', '需要推定站位但尚无视频节点时')
      .replace('用户要求设计本镜站位或已选用站位参考时，按场次与真实镜头节点 ID 核对该镜的首尾站位。', '按场次与真实镜头节点 ID 核对本镜的首帧、尾帧站位。');
    const textOnly = previous.replace(/本镜启用站位图引用且已交付图片时[^\n]*$/mu,
      '`@图N` 只指向本次提交的定妆、场景等实际画面。');
    const last = previous.replace(/需要推定站位但尚无视频节点时[^\n]*\n\n/u, '').replace(/按场次与真实镜头节点 ID 核对[^\n]*/u,
      '把本镜采用的站位阶段写成人物相对地标的空间描述。模型提示词中的 `@图N` 只指向随该次请求实际发送的定妆、场景等图像素材。');
    const prior = last.replace(/站位图是可选参考。[^\n]*\n\n/u, '');
    const old = prior.replace(/写每条视频词前对照本段原文[^\n]*\n\n把本镜采用的站位阶段[^\n]*\n\n/u, '');
    expect(bundled).toContain('严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。');
    const beforeBan = beforeSection.replace(/引用站位图时，在「素材引用」里每张图单独一行，[^\n]*?保留线色与姓名的对照。/u,
      '引用站位图时，在「素材引用」保留 `@` 图片、线色与姓名的对照和一句说明。');
    for (const version of [old, prior, last, textOnly, previous, beforeContinuity, beforeBan, beforeSection]) {
      fs.writeFileSync(target, version.replace(/\n/g,'\r\n'));
      install();
      expect(fs.readFileSync(target, 'utf8').replace(/\r\n/g,'\n')).toBe(bundled);
    }
    fs.writeFileSync(target, prior + '\n我在本镜采用自己的写词方法。\n');
    install();
    expect(fs.readFileSync(target, 'utf8')).toContain('我在本镜采用自己的写词方法。');
  });
});
