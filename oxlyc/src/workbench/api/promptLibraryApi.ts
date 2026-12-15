// 渲染层访问「我的提示词库」的唯一入口。
import { getDesktopBridge, type DesktopBridge } from '../../desktop/bridge'
import i18n from '../../i18n'
import type { PromptSyncSetupAction } from '../../../electron/shared/promptSyncSetup'

export type PromptMediaType = 'image' | 'video'

export type PromptOrigin = 'user'

export type PromptReferenceImage = { url: string; title?: string; sourceUrl?: string }

export type LibraryPrompt = {
  id: string
  title: string
  prompt: string
  mediaUrl: string
  mediaType: PromptMediaType
  promptType: PromptMediaType
  tags: string[]
  source: string
  sourceId: string
  sourceUrl: string
  /** 我的库条目（可改可删，用户级跨项目）。 */
  origin: PromptOrigin
  /** 我的库条目的更新时间（ISO）。 */
  updatedAt?: string
  /** 参考图(网页提取的截图/原图;素材面收敛 2026-07-22 随迁字段,封面 mediaUrl=首图)。 */
  referenceImages?: PromptReferenceImage[]
}

function requireDesktopRuntime(feature: string): DesktopBridge {
  const desktop = getDesktopBridge()
  if (!desktop?.promptLibrary) throw new Error(`${feature} requires the Electron desktop runtime`)
  return desktop
}

function toPrompt(raw: unknown): LibraryPrompt | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const id = String(r.id ?? '')
  const prompt = String(r.prompt ?? '')
  if (!id || !prompt) return null
  const mediaType: PromptMediaType = r.mediaType === 'video' ? 'video' : 'image'
  const promptType: PromptMediaType = r.promptType === 'video' ? 'video' : 'image'
  return {
    id,
    title: String(r.title ?? i18n.t('runtime.promptLibrary.untitled')),
    prompt,
    mediaUrl: String(r.mediaUrl ?? ''),
    mediaType,
    promptType,
    tags: Array.isArray(r.tags) ? r.tags.map((t) => String(t)) : [],
    source: String(r.source ?? ''),
    sourceId: String(r.sourceId ?? ''),
    sourceUrl: String(r.sourceUrl ?? ''),
    origin: 'user',
    updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : undefined,
    referenceImages: Array.isArray(r.referenceImages)
      ? (r.referenceImages as unknown[])
          .filter((img): img is PromptReferenceImage =>
            Boolean(img) && typeof img === 'object' && typeof (img as PromptReferenceImage).url === 'string' && (img as PromptReferenceImage).url.length > 0)
      : undefined,
  }
}

// —— 我的库(用户级·跨项目):手写攒的提示词 CRUD,均返回全量(渲染层本地过滤)。 ——

function mapUserPrompts(res: { ok?: boolean; prompts?: unknown[] } | undefined): LibraryPrompt[] {
  if (!res?.ok || !Array.isArray(res.prompts)) return []
  return res.prompts.map(toPrompt).filter((p): p is LibraryPrompt => p !== null)
}

export async function fetchUserPrompts(): Promise<LibraryPrompt[]> {
  const desktop = requireDesktopRuntime('my prompt library')
  return mapUserPrompts(await desktop.promptLibrary!.userList())
}

export async function getPromptSyncTarget(): Promise<{ remote: string; branch: string }> {
  const result = await requireDesktopRuntime('prompt sync target').promptLibrary?.syncTarget?.()
  if (!result?.ok || !result.target) throw new Error(result?.error || i18n.t('libraries.prompt.sync.unavailable'))
  return result.target
}

export async function updatePromptSyncSetup(action: PromptSyncSetupAction) {
  const result = await requireDesktopRuntime('prompt sync setup').promptLibrary?.syncSetup?.(action)
  if (!result?.ok) throw new Error(result?.error || i18n.t('libraries.prompt.sync.unavailable'))
  return result.status
}

export async function promptSyncQr(action: import('../../../electron/shared/promptSyncSetup').PromptQrAction) {
  const result = await requireDesktopRuntime('prompt QR login').promptLibrary?.syncQr?.(action)
  if (!result?.ok) throw new Error(result?.error || i18n.t('libraries.prompt.sync.unavailable'))
  return result
}

export async function savePromptSyncTarget(remote: string, expectedRemote: string): Promise<{ remote: string; branch: string }> {
  const result = await requireDesktopRuntime('prompt sync target').promptLibrary?.setSyncTarget?.(remote, expectedRemote)
  if (!result?.ok || !result.target) throw new Error(result?.error || i18n.t('libraries.prompt.sync.unavailable'))
  return result.target
}

export function onPromptSyncProgress(listener: (progress: import('../../../electron/shared/promptSyncProgress').PromptSyncProgress) => void): () => void {
  return getDesktopBridge()?.promptLibrary?.onSyncProgress?.(listener) ?? (() => {})
}

export async function syncSharedPrompts(remote: string): Promise<{ prompts: LibraryPrompt[]; added: number; updated: number; preserved: number; pushed: number; conflicts: number; branch: string }> {
  const sync = requireDesktopRuntime('sync prompt library').promptLibrary?.sync
  if (!sync) throw new Error(i18n.t('libraries.prompt.sync.unavailable'))
  const result = await sync(remote)
  if (!result?.ok) throw new Error(result?.error || i18n.t('libraries.prompt.sync.failed'))
  return { prompts: mapUserPrompts(result), added: result.added ?? 0, updated: result.updated ?? 0, preserved: result.preserved ?? 0,
    pushed: result.pushed ?? 0, conflicts: result.conflicts ?? 0, branch: result.branch ?? '' }
}

export async function addUserPrompt(input: {
  title?: string
  prompt: string
  promptType: PromptMediaType
  tags?: string[]
  cover?: { url: string; type: 'image' | 'video' } | null
  referenceImages?: PromptReferenceImage[]
}): Promise<LibraryPrompt[]> {
  const desktop = requireDesktopRuntime('add prompt')
  const res = await desktop.promptLibrary!.userAdd(input)
  if (!res?.ok) throw new Error(res?.error || i18n.t('runtime.promptLibrary.saveFailed'))
  return mapUserPrompts(res)
}

export async function updateUserPrompt(id: string, patch: { cover?: { url: string; type: 'image' | 'video' } | null; title?: string; prompt?: string; promptType?: PromptMediaType; referenceImages?: PromptReferenceImage[] }): Promise<LibraryPrompt[]> {
  const desktop = requireDesktopRuntime('edit prompt')
  const res = await desktop.promptLibrary!.userUpdate(id, patch)
  if (!res?.ok) throw new Error(res?.error || i18n.t('runtime.promptLibrary.updateFailed'))
  return mapUserPrompts(res)
}

export async function deleteUserPrompt(id: string): Promise<LibraryPrompt[]> {
  const desktop = requireDesktopRuntime('delete prompt')
  return mapUserPrompts(await desktop.promptLibrary!.userDelete(id))
}

/** 节点提示词优化用的文本大脑键(与创作助手同脑);未配文本模型返回 null。 */
export async function getTextBrain(): Promise<{ vendor: string; modelKey: string } | null> {
  const desktop = requireDesktopRuntime('prompt optimize')
  const res = await desktop.promptLibrary!.textBrain()
  return res?.ok && res.brain ? res.brain : null
}

export type PromptCategory = 'all' | 'image' | 'video'

/** 平凡过滤:分类(全部/图片/视频)+ 关键词(标题/正文/来源)。 */
export function filterPrompts(items: LibraryPrompt[], category: PromptCategory, keyword: string): LibraryPrompt[] {
  const kw = keyword.trim().toLowerCase()
  return items.filter((item) => {
    if (category !== 'all' && item.promptType !== category) return false
    if (!kw) return true
    return `${item.title} ${item.prompt} ${item.source}`.toLowerCase().includes(kw)
  })
}
