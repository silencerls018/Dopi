import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { CREATIVE_ONLY_WORKFLOW_MARKER, migrateCreativeOnlyWorkflowDefaults } from './creativeOnlyWorkflowMigration';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });
const digest = (value: string) => createHash('sha256').update(value.replace(/\r\n/g, '\n')).digest('hex');
function fixture(before: string, accepted: string = before) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-creative-only-')); roots.push(root);
  const source = path.join(root, 'bundle', 'profiles'), home = path.join(root, 'home');
  const relative = 'skills/film-directing/SKILL.md';
  const target = path.join(home, relative), bundled = path.join(source, 'film-director', relative);
  const after = '# 导演\n保留节奏。\n\n## 原生协作与程序交付\n新程序交付。\n\n## 交接资料与原文读取\n完整创作交接。\n';
  fs.mkdirSync(path.dirname(target), { recursive: true }); fs.mkdirSync(path.dirname(bundled), { recursive: true });
  fs.writeFileSync(target, before); fs.writeFileSync(bundled, after);
  fs.writeFileSync(path.join(source, '..', 'creative-only-workflow-migration.json'), JSON.stringify([
    { profile: 'film-director', path: relative, previousSha256: [digest(accepted)] },
  ]));
  return { root, source, home, target, relative, after };
}

describe('creative-only workflow migration', () => {
  it('updates an audited baseline once and backs up its exact bytes', () => {
    const before = '# 导演\r\n旧交付。\r\n'; const f = fixture(before);
    migrateCreativeOnlyWorkflowDefaults(f.source, 'film-director', f.home);
    expect(fs.readFileSync(f.target, 'utf8')).toBe(f.after);
    const marker = JSON.parse(fs.readFileSync(path.join(f.home, CREATIVE_ONLY_WORKFLOW_MARKER), 'utf8'));
    expect(fs.readFileSync(path.join(marker.backup, f.relative), 'utf8')).toBe(before);
    fs.appendFileSync(f.target, '\n新用户偏好');
    migrateCreativeOnlyWorkflowDefaults(f.source, 'film-director', f.home);
    expect(fs.readFileSync(f.target, 'utf8')).toBe(f.after + '\n新用户偏好');
  });
  it('replaces only app transport sections in a custom skill and leaves custom references alone', () => {
    const before = '# 定制\n保留长镜头与自然光。\n\n## 原生协作与程序交付\n旧协议。\n\n## 用户审美\n倾向克制表演。\n\n## 交接资料与原文读取\n旧读法。\n';
    const f = fixture(before, 'known baseline');
    const ref = 'skills/film-directing/references/camera-style.md';
    fs.mkdirSync(path.dirname(path.join(f.home, ref)), { recursive: true });
    fs.mkdirSync(path.dirname(path.join(f.source, 'film-director', ref)), { recursive: true });
    fs.writeFileSync(path.join(f.home, ref), '用户自己的镜头审美');
    fs.writeFileSync(path.join(f.source, 'film-director', ref), '默认参考');
    const manifest = path.join(f.source, '..', 'creative-only-workflow-migration.json');
    const rows = JSON.parse(fs.readFileSync(manifest, 'utf8'));
    rows.push({ profile: 'film-director', path: ref, previousSha256: [digest('old reference')] });
    fs.writeFileSync(manifest, JSON.stringify(rows));
    migrateCreativeOnlyWorkflowDefaults(f.source, 'film-director', f.home);
    const actual = fs.readFileSync(f.target, 'utf8');
    expect(actual).toContain('保留长镜头与自然光。'); expect(actual).toContain('## 用户审美\n倾向克制表演。');
    expect(actual).toContain('新程序交付。'); expect(actual).toContain('完整创作交接。');
    expect(actual).not.toContain('旧协议。'); expect(actual).not.toContain('旧读法。');
    expect(fs.readFileSync(path.join(f.home, ref), 'utf8')).toBe('用户自己的镜头审美');
    const marker = JSON.parse(fs.readFileSync(path.join(f.home, CREATIVE_ONLY_WORKFLOW_MARKER), 'utf8'));
    expect(marker.partial).toEqual([f.relative]); expect(marker.preserved).toEqual([ref]);
  });
  it('preserves a wholly custom skill with no managed sections', () => {
    const before = '# 我的导演\n自己的工作方式'; const f = fixture(before, 'different');
    migrateCreativeOnlyWorkflowDefaults(f.source, 'film-director', f.home);
    expect(fs.readFileSync(f.target, 'utf8')).toBe(before);
  });
  it('rejects traversal before changing files', () => {
    const f = fixture('original');
    fs.writeFileSync(path.join(f.source, '..', 'creative-only-workflow-migration.json'), JSON.stringify([
      { profile: 'film-director', path: '../outside.md', previousSha256: [] },
    ]));
    expect(() => migrateCreativeOnlyWorkflowDefaults(f.source, 'film-director', f.home)).toThrow('Invalid creative-only');
    expect(fs.readFileSync(f.target, 'utf8')).toBe('original');
    expect(fs.existsSync(path.join(f.home, CREATIVE_ONLY_WORKFLOW_MARKER))).toBe(false);
  });
  it('does not follow a linked skill directory', () => {
    const f = fixture('original');
    const linked = path.join(f.root, 'linked-home'); fs.mkdirSync(linked);
    fs.symlinkSync(path.join(f.home, 'skills'), path.join(linked, 'skills'), process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => migrateCreativeOnlyWorkflowDefaults(f.source, 'film-director', linked)).toThrow('symbolic links');
    expect(fs.readFileSync(f.target, 'utf8')).toBe('original');
  });
});
