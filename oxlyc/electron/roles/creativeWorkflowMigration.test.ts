import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CREATIVE_WORKFLOW_MARKERS, migrateCreativeWorkflowDefaults } from './creativeWorkflowMigration';

describe('creative default upgrade ownership', () => {
  it('applies the existing gaffer dialogue migration once while preserving surrounding customization', () => {
    const profile = 'gaffer', skill = 'acting-direction';
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-dialogue-pause-upgrade-'));
    try {
      const source = path.resolve('resources/film-crew-profiles-v2/profiles');
      const relative = `skills/${skill}/SKILL.md`, target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const custom = '# 用户定制\n保留人物表达习惯。\n\n## 台词前后的停顿与切点参考\n旧停顿说明。\n\n## 其他创作偏好\n保留原有节奏。\n';
      fs.writeFileSync(target, custom);
      for (const marker of CREATIVE_WORKFLOW_MARKERS.filter(name => name !== '.oxlyc-dialogue-pause-v1')) fs.writeFileSync(path.join(root, marker), '{}');
      migrateCreativeWorkflowDefaults(source, profile, root);
      const updated = fs.readFileSync(target, 'utf8');
      expect(updated).toContain('保留人物表达习惯。');
      expect(updated).toContain('## 其他创作偏好\n保留原有节奏。');
      expect(updated).not.toContain('旧停顿说明。');
      expect(updated.split('## 台词前后的停顿与切点参考')).toHaveLength(2);
      const marker = JSON.parse(fs.readFileSync(path.join(root, '.oxlyc-dialogue-pause-v1'), 'utf8'));
      expect(marker.updated).toEqual([relative]);
      expect(fs.readFileSync(path.join(marker.backup, relative), 'utf8')).toBe(custom);
      fs.writeFileSync(target, updated + '\n用户随后修订。');
      migrateCreativeWorkflowDefaults(source, profile, root);
      expect(fs.readFileSync(target, 'utf8')).toBe(updated + '\n用户随后修订。');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it.each(['台词前后的停顿与切点参考', '最终时长与声音'])('preserves customized photography %s when the legacy source section is no longer present', (heading) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-photography-timing-preserve-'));
    try {
      const source = path.resolve('resources/film-crew-profiles-v2/profiles');
      const relative = 'skills/cinematography/SKILL.md', target = path.join(root, relative);
      const custom = `# 用户摄影规则\n\n## ${heading}\n按用户确定的节奏与声画方案处理。\n`;
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, custom);
      for (const marker of CREATIVE_WORKFLOW_MARKERS.filter(name => name !== '.oxlyc-dialogue-pause-v1')) fs.writeFileSync(path.join(root, marker), '{}');
      migrateCreativeWorkflowDefaults(source, 'cinematographer', root);
      expect(fs.readFileSync(target, 'utf8')).toBe(custom);
      const marker = JSON.parse(fs.readFileSync(path.join(root, '.oxlyc-dialogue-pause-v1'), 'utf8'));
      expect(marker).toMatchObject({ updated: [], preserved: [relative], backup: null });
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it.each([false, true])('upgrades an already-migrated photographer while preserving custom lighting reference=%s', (customReference) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-photography-upgrade-'));
    try {
      const source = path.resolve('resources/film-crew-profiles-v2/profiles');
      const relative = 'skills/cinematography/SKILL.md';
      const lightRelative = 'skills/cinematography/references/lighting-design.md';
      const target = path.join(root, relative), lightTarget = path.join(root, lightRelative);
      fs.mkdirSync(path.dirname(lightTarget), { recursive: true });
      const custom = '# 摄影\n用户定制：保留长镜头。\n\n## 交接资料与原文读取\n摄影必须读完整原文。\n\n## 用户补充\n保留自然色彩。\n';
      fs.writeFileSync(target, custom);
      if (customReference) fs.writeFileSync(lightTarget, '用户自己的灯光参考');
      for (const marker of ['.oxlyc-creative-collaboration-v1', '.oxlyc-native-bot-workflow-v2', '.oxlyc-native-bot-reply-v3', '.oxlyc-program-delivery-v1', '.oxlyc-program-delivery-30s-v1', '.oxlyc-crew-handoff-v1']) fs.writeFileSync(path.join(root, marker), '{}');
      migrateCreativeWorkflowDefaults(source, 'cinematographer', root);
      const updated = fs.readFileSync(target, 'utf8');
      expect(updated).toContain('用户定制：保留长镜头。');
      expect(updated).toContain('## 用户补充\n保留自然色彩。');
      expect(updated).not.toContain('摄影必须读完整原文。');
      expect(updated).toContain('取得完整导演成果、正式表演与相关美术成果');
      expect(updated).toContain('摄影不在开工时默认重读原剧本');
      // The current skill links lighting from its reading list. The legacy
      // migration must not invent a replacement section from that list.
      expect(updated).not.toContain('## 布光参考（按需）');
      const marker = JSON.parse(fs.readFileSync(path.join(root, '.oxlyc-photography-on-demand-v1'), 'utf8'));
      expect(fs.readFileSync(path.join(marker.backup, relative), 'utf8')).toBe(custom);
      expect(fs.readFileSync(lightTarget, 'utf8')).toBe(customReference ? '用户自己的灯光参考' : fs.readFileSync(path.join(source, 'cinematographer', lightRelative), 'utf8'));
      if (customReference) expect(marker.preserved).toContain(lightRelative);
      fs.writeFileSync(target, updated + '\n后续用户修订');
      migrateCreativeWorkflowDefaults(source, 'cinematographer', root);
      expect(fs.readFileSync(target, 'utf8')).toBe(updated + '\n后续用户修订');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('does not rerun completed v1 migrations or overwrite customized photography sections', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-sections-v2-'));
    try {
      const source = path.resolve('resources/film-crew-profiles-v2/profiles');
      const relative = 'skills/cinematography/SKILL.md', target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const before = '# 用户偏好\n保留自然光。\n\n## 最终时长与声音\n保留用户确定的节奏。\n\n## 交接资料与原文读取\n保留用户确定的资料读取顺序。\n\n## 布光参考（按需）\n保留用户布光方案。\n';
      fs.writeFileSync(target, before);
      for (const marker of ['.oxlyc-creative-collaboration-v1', '.oxlyc-native-bot-workflow-v2', '.oxlyc-native-bot-reply-v3', '.oxlyc-program-delivery-v1', '.oxlyc-program-delivery-30s-v1', '.oxlyc-crew-handoff-v1', '.oxlyc-photography-on-demand-v1', '.oxlyc-dialogue-pause-v1']) fs.writeFileSync(path.join(root, marker), '{}');
      migrateCreativeWorkflowDefaults(source, 'cinematographer', root);
      expect(fs.readFileSync(target, 'utf8')).toBe(before);
      expect(fs.existsSync(path.join(root, 'backups'))).toBe(false);
      fs.writeFileSync(target, before + '\n后续用户修订');
      migrateCreativeWorkflowDefaults(source, 'cinematographer', root);
      expect(fs.readFileSync(target, 'utf8')).toBe(before + '\n后续用户修订');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('adds current handoff policy to customized roles once, with an exact backup', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-handoff-upgrade-'));
    try {
      const source = path.resolve('resources/film-crew-profiles-v2/profiles');
      const relative = 'skills/film-directing/references/workflow-bot.md';
      const target = path.join(root, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const custom = '# 用户定制\n保留原剧情拆分口和长镜头审美。\n原文逐字存为 `script/scene-NN-场名.md`；导演理解与调度存为 `deliveries/scene-NN-导演理解与调度.md`；各岗成果按 `deliveries/scene-NN-岗位名.md` 交付。\n';
      fs.writeFileSync(target, custom);
      for (const marker of ['.oxlyc-creative-collaboration-v1', '.oxlyc-native-bot-workflow-v2', '.oxlyc-native-bot-reply-v3', '.oxlyc-program-delivery-v1', '.oxlyc-program-delivery-30s-v1']) fs.writeFileSync(path.join(root, marker), '{}');
      migrateCreativeWorkflowDefaults(source, 'film-director', root);
      const updated = fs.readFileSync(target, 'utf8');
      expect(updated).toContain('保留原剧情拆分口和长镜头审美。');
      expect(updated).not.toContain('原文逐字存为');
      expect(updated).toContain('摄影默认读取完整导演成果');
      const marker = JSON.parse(fs.readFileSync(path.join(root, '.oxlyc-crew-handoff-v1'), 'utf8'));
      expect(fs.readFileSync(path.join(marker.backup, relative), 'utf8')).toBe(custom);
      migrateCreativeWorkflowDefaults(source, 'film-director', root);
      expect(fs.readFileSync(target, 'utf8')).toBe(updated);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('upgrades already-migrated program roles to 30-second delivery without overwriting custom roles', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-30s-upgrade-'));
    try {
      const source = path.join(root, 'resources', 'profiles');
      const home = path.join(root, 'home');
      const relative = 'skills/cinematography/SKILL.md';
      fs.mkdirSync(path.dirname(path.join(source, 'cinematographer', relative)), { recursive: true });
      fs.mkdirSync(path.dirname(path.join(home, relative)), { recursive: true });
      fs.writeFileSync(path.join(source, 'cinematographer', relative), '30-second direct delivery');
      fs.writeFileSync(path.join(home, relative), 'program v1');
      fs.writeFileSync(path.join(home, '.oxlyc-program-delivery-v1'), '{}');
      fs.writeFileSync(path.join(source, '..', 'program-delivery-30s-migration.json'), JSON.stringify([{
        profile: 'cinematographer', path: relative, previousSha256: createHash('sha256').update('program v1').digest('hex'),
      }]));
      migrateCreativeWorkflowDefaults(source, 'cinematographer', home);
      expect(fs.readFileSync(path.join(home, relative), 'utf8')).toBe('30-second direct delivery');
      const marker = JSON.parse(fs.readFileSync(path.join(home, '.oxlyc-program-delivery-30s-v1'), 'utf8'));
      expect(fs.readFileSync(path.join(marker.backup, relative), 'utf8')).toBe('program v1');
      fs.writeFileSync(path.join(home, relative), 'user customization');
      migrateCreativeWorkflowDefaults(source, 'cinematographer', home);
      expect(fs.readFileSync(path.join(home, relative), 'utf8')).toBe('user customization');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('upgrades program delivery defaults and references while preserving edited reference files', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-program-upgrade-'));
    try {
      const source = path.join(root, 'resources', 'profiles');
      const home = path.join(root, 'home');
      const files = ['skills/cinematography/SKILL.md', 'skills/cinematography/references/prompt-template-responsibilities.md'];
      for (const relative of files) {
        fs.mkdirSync(path.dirname(path.join(source, 'cinematographer', relative)), { recursive: true });
        fs.mkdirSync(path.dirname(path.join(home, relative)), { recursive: true });
        fs.writeFileSync(path.join(source, 'cinematographer', relative), 'program delivery instructions');
        fs.writeFileSync(path.join(home, relative), relative.endsWith('SKILL.md') ? 'old default' : 'user customization');
      }
      fs.writeFileSync(path.join(source, '..', 'program-delivery-migration.json'), JSON.stringify(files.map(relative => ({
        profile: 'cinematographer', path: relative, previousSha256: createHash('sha256').update('old default').digest('hex'),
      }))));
      migrateCreativeWorkflowDefaults(source, 'cinematographer', home);
      expect(fs.readFileSync(path.join(home, files[0]), 'utf8')).toBe('program delivery instructions');
      expect(fs.readFileSync(path.join(home, files[1]), 'utf8')).toBe('user customization');
      const marker = JSON.parse(fs.readFileSync(path.join(home, '.oxlyc-program-delivery-v1'), 'utf8'));
      expect(marker.preserved).toEqual([files[1]]);
      expect(fs.readFileSync(path.join(marker.backup, files[0]), 'utf8')).toBe('old default');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
  it('backs up old defaults, preserves edited and native skills, and never resets later edits', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-creative-upgrade-'));
    try {
      const source = path.join(root, 'resources', 'profiles');
      const relative = 'skills/film-directing/SKILL.md';
      const target = path.join(root, 'home', relative);
      const native = path.join(root, 'home', 'skills', 'native-example', 'SKILL.md');
      const old = '# old app skill\n';
      fs.mkdirSync(path.dirname(path.join(source, 'film-director', relative)), { recursive: true });
      fs.writeFileSync(path.join(source, 'film-director', relative), '# updated creative skill\n');
      fs.writeFileSync(path.join(source, '..', 'creative-workflow-migration.json'), JSON.stringify([
        { profile: 'film-director', path: relative, previousSha256: createHash('sha256').update(old).digest('hex') },
      ]));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.mkdirSync(path.dirname(native), { recursive: true });
      fs.writeFileSync(native, '# native untouched\n');
      fs.writeFileSync(target, old);
      const home = path.join(root, 'home').replace(/\\/g, '/');
      migrateCreativeWorkflowDefaults(source, 'film-director', home);
      expect(fs.readFileSync(target, 'utf8')).toBe('# updated creative skill\n');
      const marker = JSON.parse(fs.readFileSync(path.join(home, '.oxlyc-creative-collaboration-v1'), 'utf8'));
      expect(fs.readFileSync(path.join(marker.backup, relative), 'utf8')).toBe(old);
      fs.writeFileSync(target, '# user edit after upgrade\n');
      migrateCreativeWorkflowDefaults(source, 'film-director', home);
      expect(fs.readFileSync(target, 'utf8')).toBe('# user edit after upgrade\n');
      fs.rmSync(path.join(home, '.oxlyc-creative-collaboration-v1'));
      migrateCreativeWorkflowDefaults(source, 'film-director', home);
      expect(fs.readFileSync(target, 'utf8')).toBe('# user edit after upgrade\n');
      expect(fs.readFileSync(native, 'utf8')).toBe('# native untouched\n');
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
