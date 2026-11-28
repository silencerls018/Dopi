import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ensureRoleWikiPlugin, roleWikiPluginSourceDir } from './roleWikiPlugin';
import { ensureProfilePluginEnabled } from './roleProfileConfig';

export const PROJECT_SCOPE_PLUGIN = 'oxlyc-project-scope';

/** Call only for a profile owned by Oxlyc. This installs routing, never role content. */
export function ensureProjectScopePlugin(home: string): void {
  const configPath = path.join(home, 'config.yaml');
  if (!fs.existsSync(configPath)) throw new Error('剧组角色配置不存在，未启动会话');
  const source = path.join(path.dirname(roleWikiPluginSourceDir()), PROJECT_SCOPE_PLUGIN);
  if (!ensureRoleWikiPlugin(home, source, PROJECT_SCOPE_PLUGIN)) throw new Error('项目隔离插件缺失，未启动会话');
  const existing = fs.readFileSync(configPath, 'utf8');
  const updated = ensureProfilePluginEnabled(existing, PROJECT_SCOPE_PLUGIN);
  if (existing !== updated) {
    const backup = path.join(home, 'backups/project-scope', crypto.randomUUID());
    fs.mkdirSync(backup, { recursive: true });
    fs.writeFileSync(path.join(backup, 'config.yaml'), existing);
    const temporary = `${configPath}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(temporary, updated);
    fs.renameSync(temporary, configPath);
  }
}
