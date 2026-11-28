import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parse, stringify } from 'yaml'
import { readMcpPort } from '../../capabilityCore/lockfile'
import { canvasScopeToken, CANVAS_ASSISTANT_MCP_PATH, type CanvasAssistantScope } from '../../capabilityCore/canvasAssistantScope'
import type { RoleApiRuntime } from '../../roles/roleProfileStore'
import { hermesProfileHome, ensureProfileDirs } from './hermesHome'
import { ensureRoleProfileApiKey, syncApiRuntimeToProfile } from './roleProfileSync'
import { canvasAssistantConfig } from './canvasAssistantConfig'

function atomicWrite(file: string, text: string): void {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`
  fs.writeFileSync(temporary, text, { mode: 0o600 })
  fs.renameSync(temporary, file)
}

/** A separate native Hermes profile; never provision or rewrite a crew role. */
export function ensureCanvasAssistantProfile(scope: CanvasAssistantScope, runtime: RoleApiRuntime): string {
  const profile = `canvas-${crypto.createHash('sha256').update(JSON.stringify(scope)).digest('hex').slice(0, 20)}`
  const home = hermesProfileHome(profile)
  const port = readMcpPort()
  if (!port) throw new Error('画布工具服务尚未启动')
  ensureProfileDirs(home)
  const configPath = path.join(home, 'config.yaml')
  const config = fs.existsSync(configPath) ? parse(fs.readFileSync(configPath, 'utf8')) || {} : {}
  // Hermes caches connected MCP servers by name. Upgrade the capability without
  // reusing a pre-attachment connection, changing the profile, or losing chats.
  const server = `canvas_${profile.slice(7)}_v5`
  // This app-owned profile has no shell, file, crew, memory, skill or other MCP tools.
  const next = stringify(canvasAssistantConfig(config, server, `http://127.0.0.1:${port}${CANVAS_ASSISTANT_MCP_PATH}`, canvasScopeToken({ ...scope, attachmentReader: 'hermes' })))
  if (!fs.existsSync(configPath) || fs.readFileSync(configPath, 'utf8') !== next) atomicWrite(configPath, next)
  const soul = '# 画布助手\n\n你是独立的 Hermes 画布助手，只操作绑定的项目画布。根据用户明确的要求编辑，先读取再修改，修改后核对结果。普通讨论不需要修改画布。不要处理剧组任务或访问其他项目。\n'
  if (!fs.existsSync(path.join(home, 'SOUL.md'))) atomicWrite(path.join(home, 'SOUL.md'), soul)
  ensureRoleProfileApiKey(profile)
  // Canvas turns explicitly select the API runtime. A global/saved BOT choice
  // must not short-circuit its credential sync (nor create a BOT selection here).
  syncApiRuntimeToProfile(runtime, home, { honorBotSelection: false })
  return profile
}
