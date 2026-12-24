import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parse, stringify } from 'yaml'
import { readMcpPort } from '../../capabilityCore/lockfile'
import { canvasScopeToken, CANVAS_ASSISTANT_MCP_PATH, type CanvasAssistantScope } from '../../capabilityCore/canvasAssistantScope'
import type { RoleApiRuntime } from '../../roles/roleProfileStore'
import { hermesProfileHome, ensureProfileDirs } from './hermesHome'
import { ensureRoleProfileApiKey, syncApiRuntimeToProfile } from './roleProfileSync'
import { canvasAssistantConfig, canvasProfileName, canvasToolsEnabled, type HermesCanvasTools } from './canvasAssistantConfig'
import { installCanvasToolProtocol } from './roleWikiPlugin'
import { canvasSubprojectScope } from '../../shared/canvasOperatingGuidance'

const plainChatSoul = '# Hermes\n\n根据用户的文字直接回答或交付稿件。本对话仅支持文字回复，不输出工具调用。\n'
const legacyCanvasSoul = '# 画布助手\n\n你是独立的 Hermes 画布助手，只操作绑定的项目画布。根据用户明确的要求编辑，先读取再修改，修改后核对结果。普通讨论不需要修改画布。不要处理剧组任务或访问其他项目。\n'
const canvasSoul = `# 画布助手\n\n你是独立的 Hermes 画布助手。${canvasSubprojectScope} 根据用户明确的要求编辑，先读取再修改，修改后核对结果。普通提问直接回答。\n`

function atomicWrite(file: string, text: string): void {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`
  fs.writeFileSync(temporary, text, { mode: 0o600 })
  fs.renameSync(temporary, file)
}

export function canvasMcpServerName(profile: string, mode: HermesCanvasTools = 'directory'): string {
  const version = { directory: 11, writingSkill: 12, preview: 13, attachments: 14, plainChat: 13 }[mode]
  return `canvas_${profile.slice(7)}_v${version}`
}

/** A separate native Hermes profile; never provision or rewrite a crew role. */
export function ensureCanvasAssistantProfile(
  scope: Pick<CanvasAssistantScope, 'projectId' | 'canvasId'> & { threadId: string },
  runtime: RoleApiRuntime,
  mode: HermesCanvasTools = 'directory',
): string {
  if (!scope.threadId?.trim()) throw new Error('无法绑定画布助手对话，请重新打开当前对话。')
  const profile = canvasProfileName(scope, mode)
  const home = hermesProfileHome(profile)
  const useTools = canvasToolsEnabled(mode)
  const port = useTools ? readMcpPort() : undefined
  if (useTools && !port) throw new Error('画布工具服务尚未启动')
  ensureProfileDirs(home)
  const configPath = path.join(home, 'config.yaml')
  const config = fs.existsSync(configPath) ? parse(fs.readFileSync(configPath, 'utf8')) || {} : {}
  // Hermes caches tool schemas by server name. Refresh the connection while retaining the chat profile.
  const server = canvasMcpServerName(profile, mode)
  // This app-owned profile has no shell, file, crew, memory, skill or other MCP tools.
  const protocolInstalled = !!port && installCanvasToolProtocol(home)
  const token = port ? canvasScopeToken({ ...scope, attachmentReader: 'hermes', ...(mode === 'directory' && { toolDirectory: true }) }) : ''
  const url = port ? `http://127.0.0.1:${port}${CANVAS_ASSISTANT_MCP_PATH}` : ''
  const next = stringify(canvasAssistantConfig(config, server, url, token, protocolInstalled, mode))
  if (!fs.existsSync(configPath) || fs.readFileSync(configPath, 'utf8') !== next) atomicWrite(configPath, next)
  const soulPath = path.join(home, 'SOUL.md')
  const existingSoul = fs.existsSync(soulPath) ? fs.readFileSync(soulPath, 'utf8') : undefined
  if (mode === 'plainChat') {
    if (existingSoul === undefined) atomicWrite(soulPath, plainChatSoul)
  } else if (existingSoul === undefined) {
    const previousSoul = path.join(hermesProfileHome(canvasProfileName({ projectId: scope.projectId, canvasId: scope.canvasId })), 'SOUL.md')
    const inherited = fs.existsSync(previousSoul) ? fs.readFileSync(previousSoul, 'utf8') : undefined
    atomicWrite(soulPath, inherited !== undefined && inherited.replace(/\r\n/g, '\n') !== legacyCanvasSoul ? inherited : canvasSoul)
  } else if (existingSoul.replace(/\r\n/g, '\n') === legacyCanvasSoul) atomicWrite(soulPath, canvasSoul)
  ensureRoleProfileApiKey(profile)
  // Canvas turns explicitly select the API runtime. A global/saved BOT choice
  // must not short-circuit its credential sync (nor create a BOT selection here).
  syncApiRuntimeToProfile(runtime, home, { honorBotSelection: false })
  return profile
}
