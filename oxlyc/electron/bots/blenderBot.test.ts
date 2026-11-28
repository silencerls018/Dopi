import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { BLENDER_BOT_PROFILE, BLENDER_BOT_SKILLS, provisionBlenderBot } from './blenderBot';
import { ensureBuiltinBotProfiles } from './botProfileStore';
import { verifiedBundledSkillData } from './bundledSkillIntegrity';

describe('bundled native Blender bot', () => {
  let root: string;
  let previous: string | undefined;
  const source = path.resolve('resources/blender-bot');
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-blender-bundle-'));
    previous = process.env.HERMES_HOME;
    process.env.HERMES_HOME = path.join(root, '另一台电脑 空格', 'hermes');
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = previous;
    fs.rmSync(root, { recursive: true, force: true });
  });
  const home = () => path.join(process.env.HERMES_HOME!, 'profiles', BLENDER_BOT_PROFILE);

  it('installs all seven skills and dependencies on a new computer without exporting runtime state', () => {
    const installed = provisionBlenderBot({ initialRuntime: null });
    expect(installed.home).toBe(home());
    expect(installed.written).toBe(52);
    const manifest = JSON.parse(fs.readFileSync(path.join(source, 'SOURCE.json'), 'utf8'));
    for (const file of manifest.files) {
      expect(fs.readFileSync(path.join(home(), file.path)).equals(verifiedBundledSkillData(fs.readFileSync(path.join(source, file.path)), file.sha256)!)).toBe(true);
    }
    expect(manifest.skills).toEqual(BLENDER_BOT_SKILLS);
    expect(fs.existsSync(path.join(home(), 'skills/blender-core/scripts/blender_recipe.py'))).toBe(true);
    expect(fs.existsSync(path.join(home(), 'skills/deepwhite-blender-previs/references/previs-reference-video-prompts.md'))).toBe(true);
    for (const file of ['auth.json', 'state.db', 'projects.db', '.skills_prompt_snapshot.json']) {
      expect(fs.existsSync(path.join(home(), file))).toBe(false);
      expect(fs.existsSync(path.join(source, file))).toBe(false);
    }
    expect(fs.existsSync(path.join(source, '.env'))).toBe(false);
    expect(parse(fs.readFileSync(path.join(home(), 'profile.yaml'), 'utf8')).ui_meta['hermes-bots'].title).toBe('blender大师');
    expect(fs.readFileSync(path.join(home(), 'SOUL.md'), 'utf8')).not.toContain('C:\\AI\\skill');
    expect(parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8')).skills.auto_load).toEqual(['blender-core']);
    expect(provisionBlenderBot({ initialRuntime: null }).written).toBe(0);
  });

  it('preserves an existing persona, model, approval settings, avatar, edited skill and history while repairing a missing dependency', () => {
    provisionBlenderBot({ initialRuntime: null });
    const keep = {
      'SOUL.md': '# 我的 Blender 大师\n',
      'config.yaml': 'model:\n  default: my-model\napproval:\n  mode: my-policy\n',
      'profile.yaml': 'display_name: 我的名字\n',
      'skills/blender-core/SKILL.md': 'my edited skill',
      'state.db': 'existing conversation bytes',
      '.env': 'API_SERVER_KEY=existing-local-auth\n',
      'assets/avatar.png': 'existing avatar bytes',
    };
    for (const [file, value] of Object.entries(keep)) fs.writeFileSync(path.join(home(), file), value);
    const missing = 'skills/blender-core/scripts/blender_recipe.py';
    fs.unlinkSync(path.join(home(), missing));
    expect(provisionBlenderBot({ initialRuntime: null }).written).toBe(1);
    const manifest = JSON.parse(fs.readFileSync(path.join(source, 'SOURCE.json'), 'utf8'));
    const dependency = manifest.files.find((file: { path: string }) => file.path === missing);
    expect(verifiedBundledSkillData(fs.readFileSync(path.join(home(), missing)), dependency.sha256)).not.toBeNull();
    for (const [file, value] of Object.entries(keep)) expect(fs.readFileSync(path.join(home(), file), 'utf8')).toBe(value);
  });

  it('accepts a Windows Git checkout while preserving manifest integrity', () => {
    const checkout = path.join(root, 'windows-checkout');
    fs.cpSync(source, checkout, { recursive: true });
    const manifest = JSON.parse(fs.readFileSync(path.join(checkout, 'SOURCE.json'), 'utf8'));
    for (const file of manifest.files) {
      if (!/\.(md|yaml|py|mjs)$/.test(file.path)) continue;
      const target = path.join(checkout, file.path);
      fs.writeFileSync(target, fs.readFileSync(target, 'utf8').replace(/\r?\n/g, '\r\n'));
    }
    provisionBlenderBot({ sourceDir: checkout, initialRuntime: null });
    for (const file of manifest.files) {
      expect(verifiedBundledSkillData(fs.readFileSync(path.join(home(), file.path)), file.sha256)).not.toBeNull();
    }
  });

  it('inherits only a target-machine initial runtime and keeps a later explicit selection', () => {
    const runtime = { provider: 'custom' as const, baseUrl: 'http://127.0.0.1:9021/v1', model: 'target-machine-model', apiKey: 'target-machine-test-auth' };
    provisionBlenderBot({ initialRuntime: runtime });
    expect(parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8')).model.default).toBe(runtime.model);
    expect(fs.readFileSync(path.join(home(), '.env'), 'utf8')).toContain(runtime.apiKey);
    const config = fs.readFileSync(path.join(home(), 'config.yaml'));
    provisionBlenderBot({ initialRuntime: { ...runtime, model: 'other-default' } });
    expect(fs.readFileSync(path.join(home(), 'config.yaml')).equals(config)).toBe(true);
    expect(fs.readFileSync(path.join(source, 'config.yaml'), 'utf8')).not.toContain(runtime.apiKey);
  });

  it('validates the complete payload before writing any profile file', () => {
    const corrupt = path.join(root, 'corrupt-bundle');
    fs.cpSync(source, corrupt, { recursive: true });
    const manifestFile = path.join(corrupt, 'SOURCE.json');
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    manifest.files.at(-1).sha256 = '0'.repeat(64);
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    expect(() => provisionBlenderBot({ sourceDir: corrupt, initialRuntime: null })).toThrow('校验失败');
    expect(fs.existsSync(home())).toBe(false);
    manifest.files.at(-1).path = 'skills/blender-core/../../auth.json';
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
    expect(() => provisionBlenderBot({ sourceDir: corrupt, initialRuntime: null })).toThrow('路径无效');
    expect(fs.existsSync(home())).toBe(false);
  });

  it('does not resurrect a native profile deleted by the user', () => {
    provisionBlenderBot({ initialRuntime: null });
    fs.renameSync(home(), path.join(root, 'user-deleted-profile'));
    expect(provisionBlenderBot({ initialRuntime: null }).skipped).toBe(true);
    expect(fs.existsSync(home())).toBe(false);
  });

  it('runs in the normal application BOT bootstrap and keeps the original profile id', () => {
    ensureBuiltinBotProfiles();
    expect(fs.existsSync(path.join(home(), 'SOUL.md'))).toBe(true);
    expect(fs.existsSync(path.join(home(), 'skills/interior-modeling-render/SKILL.md'))).toBe(true);
    const names = fs.readdirSync(path.join(process.env.HERMES_HOME!, 'profiles')).filter(name => name.includes('blender'));
    expect(names).toEqual([BLENDER_BOT_PROFILE]);
  });
});
