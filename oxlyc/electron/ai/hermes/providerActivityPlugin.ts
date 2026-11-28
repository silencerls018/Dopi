import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ensureRoleWikiPlugin, roleWikiPluginSourceDir } from './roleWikiPlugin'
import { ensureProfilePluginEnabled } from './roleProfileConfig'

export const PROVIDER_ACTIVITY_PLUGIN = 'oxlyc-provider-activity'

/** Only for an existing project-owned BOT profile, including user-created BOTs.
 * Never creates a deleted profile or changes its persona/model/tool policy. */
export function ensureProviderActivityPlugin(home: string): void {
  const configPath = path.join(home, 'config.yaml')
  if (!fs.existsSync(configPath)) return
  const source = path.join(path.dirname(roleWikiPluginSourceDir()), PROVIDER_ACTIVITY_PLUGIN)
  if (!ensureRoleWikiPlugin(home, source, PROVIDER_ACTIVITY_PLUGIN)) throw new Error('BOT 状态插件缺失，请修复应用安装')
  const existing = fs.readFileSync(configPath, 'utf8')
  const updated = ensureProfilePluginEnabled(existing, PROVIDER_ACTIVITY_PLUGIN)
  if (existing === updated) return
  const backup = path.join(home, 'backups/provider-activity', crypto.randomUUID())
  fs.mkdirSync(backup, { recursive: true })
  fs.writeFileSync(path.join(backup, 'config.yaml'), existing)
  const temporary = `${configPath}.${crypto.randomUUID()}.tmp`
  try { fs.writeFileSync(temporary, updated); fs.renameSync(temporary, configPath) }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
}
