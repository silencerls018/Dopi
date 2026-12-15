import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { stringify } from 'yaml'
import { resizeAttachmentImage } from '../../capabilityCore/canvasAttachmentMedia'
import { readDramaReferenceImage } from '../../dramaAssets/draftReference'
import type { CanvasAssistantAttachment } from '../../shared/canvasAttachments'
import { ensureProfileDirs, hermesProfileHome } from './hermesHome'
import { ensureRoleProfileApiKey, syncApiRuntimeToProfile } from './roleProfileSync'
import { runHermesAgentTurn, type HermesAgentTurnEvent } from './agentRuntime'
import type { HermesClient } from './client'
import { HermesClientError, type HermesUserContent } from './types'
import type { RoleApiRuntime } from '../../roles/roleProfileStore'

const draftInstructions = [
  '按本条请求和所选 Skill 交付。请求列出本段资料目录时，可先单独回复 {"readBreakdownResource":"目录中的路径"} 或路径数组，向宿主取所需资料。这个回复只请求材料，收到后继续当前任务。',
  '资料齐备后，场次拆分交付工作稿 JSON，单场补漏交付 candidates，单项资产写词直接交付该项的成品提示词。应用负责校核与入库。',
].join('\n')

async function readSegmentHistory(client: HermesClient, session: string, signal: AbortSignal) {
  // /v1/runs takes the session ID and the conversation input separately.
  let page
  try {
    page = await client.requestDesktopApi({ path: '/api/sessions/' + encodeURIComponent(session) + '/messages?order=latest&limit=12' }, signal) as
      { data?: Array<{ role?: string; content?: unknown }> }
  } catch (error) {
    if (error instanceof HermesClientError && (error.status === 404 || error.status === 405 ||
      (error.status === 503 && /session database unavailable/i.test(error.message)))) return []
    throw error
  }
  return (page.data ?? []).flatMap(({ role, content }) =>
    (role === 'user' || role === 'assistant') && typeof content === 'string' && content.trim()
      ? [{ role: role as 'user' | 'assistant', content }] : [])
}

export async function runHermesDramaDraft(input: {
  projectId: string; root: string; runtime: RoleApiRuntime; reasoningEffort?: string; threadId: string
  prompt: string; attachments: CanvasAssistantAttachment[]; signal: AbortSignal; hostSkillReader?: boolean
  createClient: (profile: string) => HermesClient | Promise<HermesClient>
  emit: (event: HermesAgentTurnEvent) => void
}) {
  const { signal, projectId, runtime } = input
  const instructions = input.hostSkillReader
    ? draftInstructions + '本次可按消息中的 readSkillFile 约定先向宿主读取写词 Skill 的相对路径资源。需要材料时仅返回读取请求；收到所需材料后再交付工作稿。'
    : draftInstructions
  signal.throwIfAborted()
  const profile = 'drama-' + createHash('sha256').update(projectId).digest('hex').slice(0, 20)
  const home = hermesProfileHome(profile)
  ensureProfileDirs(home)
  const config = path.join(home, 'config.yaml')
  const temporary = config + '.' + randomUUID() + '.tmp'
  fs.writeFileSync(temporary, stringify({ toolsets: [], platform_toolsets: { api_server: [], cli: [] },
    platforms: { api_server: { enabled: false } }, plugins: { enabled: [] }, mcp_servers: {},
    skills: { auto_load: [] }, memory: { memory_enabled: false, user_profile_enabled: false } }), { mode: 0o600 })
  fs.renameSync(temporary, config)
  fs.writeFileSync(path.join(home, 'SOUL.md'), instructions, { mode: 0o600 })
  ensureRoleProfileApiKey(profile)
  syncApiRuntimeToProfile(runtime, home, { honorBotSelection: false })
  const attachmentContent: HermesUserContent[] = []
  let size = 0
  for (const attachment of input.attachments) {
    const bytes = await readDramaReferenceImage(input.root, projectId, attachment, signal)
    const image = await resizeAttachmentImage(bytes)
    const data = image.bytes.toString('base64')
    size += data.length
    if (size > 8_000_000) throw new Error('参考图总量超出 Hermes 限制，请缩小图片后再试。')
    attachmentContent.push({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + data } })
  }
  const client = await input.createClient(profile)
  signal.throwIfAborted()
  const session = profile + ':' + input.threadId
  const conversationHistory = await readSegmentHistory(client, session, signal)
  return runHermesAgentTurn(client, { ...runtime, reasoningEffort: input.reasoningEffort,
    projectId, workingDirectory: home, sessionKey: session, sessionId: session, conversationHistory,
    prompt: input.prompt, instructions, toolMode: 'disabled', attachmentContent },
    { abortSignal: signal, emit: input.emit })
}
