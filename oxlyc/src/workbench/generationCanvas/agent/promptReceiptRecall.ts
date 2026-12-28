import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { ASSET_PROMPT_REWRITE_TOOL } from '../../../../electron/shared/assetPromptRewriteTool'
import { dramaLibraryLink, dramaPromptPreviewLink } from '../../../../electron/shared/dramaAnalysisTool'
import { promptReceiptInput } from '../../../../electron/shared/drama/promptReceipt'
import { promptChangeForCard, promptReviewBasis, restorePromptReview } from '../../../../electron/shared/drama/assetPromptReview'
import { ensureCharacterBases } from '../../../../electron/shared/drama/characterBases'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import { loadDramaLibrary } from '../../dramaAssets/persistence'
import type { LocalTask } from './canvasLibraryTask'
import type { TaskInput } from './canvasTaskHistory'

const lookupTool = 'canvas.promptReadback'
type Lookup = { text: string; history: readonly WorkbenchAiMessage[]; canvasId: string }

/** A free-text follow-up to a real save is a request to retrieve, not to author a new version. */
export function previousPromptSave({ text, history, canvasId }: Lookup) {
  const request = text.trim().normalize('NFKC')
  if (!request || request.length > 280 || /[\r\n]|聊天记录|原话|节点|分镜|视频|上一张画布|另一个|独立任务|不要读|不用查/u.test(request)) return
  if (!/(?:提示词|原词|候选词|原文|你(?:刚才|刚刚)?(?:给我|帮我)?写的|prompt)/iu.test(request) ||
      !/(?:发(?:给)?我|贴(?:出来|给我)|给我看|看看|看一下|查看|读一下|写的(?:什么|啥)|怎么写的|咋写的|什么样|是什么|是啥|原样|复制|展示|show|quote)/iu.test(request)) return
  if (/(?:改写|重写|修改|优化|润色|再写|写一|换成|翻译|保存到|写回|删除|出图|生图|生成|帮我写|帮我改|不要发|别发|对比|为什么|分析)/u.test(request)) return
  for (let i = history.length - 1; i > 0 && i >= history.length - 8; i -= 2) {
    const user = history[i - 1], reply = history[i]
    if (user.role !== 'user' || user.canvasRequest?.canvasId !== canvasId || user.canvasRequest.independent ||
        user.canvasRequest.operationCanvasId || reply.role !== 'assistant' || reply.status !== 'done' || reply.truncated) return
    const saves = reply.canvasActivity?.filter(a => a.toolName === ASSET_PROMPT_REWRITE_TOOL &&
      a.status === 'done' && (a.promptPreview || a.cardPromptSaved))
    if (saves?.length) return saves
    if (!reply.canvasActivity?.some(a => a.toolName === lookupTool && a.status === 'done')) return
  }
}

async function fingerprint(input: string[]) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(input)))
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
}

function code(text: string) {
  const width = (text.match(/`+/g) || []).reduce((max, token) => Math.max(max, token.length + 1), 3)
  const delimiter = '`'.repeat(width)
  return delimiter + 'text\n' + text + '\n' + delimiter
}

const label = (value: string) => value.replace(/[\r\n`]/gu, ' ').slice(0, 140)

export function promptReceiptRecall(input: TaskInput): LocalTask | undefined {
  if (input.fresh || input.choice || input.attachedId || input.attachments?.length) return
  const saves = previousPromptSave(input)
  if (!saves) return
  const { projectId, text } = input
  const preview = saves.some(a => a.promptPreview)
  const libraryLink = chatText('[打开全剧资产库](', '[Open project asset library](') + dramaLibraryLink(projectId) + ')'
  const link = preview ? chatText('[查看待审核候选](', '[Review candidates](') + dramaPromptPreviewLink(projectId) + ')' : libraryLink
  return async ({ cancelled, report }) => {
    const api = getDesktopBridge()?.dramaAssets
    if (!api || preview && !api.readWritingPreview) return chatText('当前无法核对资产库原文。', 'Can’t verify the original library content.') + link
    const [{ document }, snapshot] = await Promise.all([loadDramaLibrary<LibraryDocument>(projectId),
      preview ? api.readWritingPreview(projectId, 'library') : undefined])
    if (!document || cancelled()) return chatText('当前无法核对这批提示词。', 'Can’t verify these prompts.') + link
    const library = ensureCharacterBases(document.library)
    const basis = await promptReviewBasis(library.title, document.skillSource?.script || document.importedScript || '')
    const { review } = restorePromptReview(snapshot?.value ?? null, {
      basis, category: 'all', scene: '', selection: '', wanted: [], accepted: [], changed: [],
    }, library)
    const candidates = new Map(review.changed.map(change => [change.asset.id, change]))
    const receipts = new Map(saves.flatMap(save => (save.promptReceipts ?? []).map(item =>
      [item.assetId, { ...item, preview: save.promptPreview }] as const)))
    const cards = library.assets.filter(a => !a.archived && (receipts.size ? receipts.has(a.id) : candidates.has(a.id)))
    const ages = [...new Set(text.normalize('NFKC').match(/\d+\s*岁/gu)?.map(age => age.replace(/\s/g, '')))]
    const normalize = (value: string) => value.normalize('NFKC').replace(/\s/gu, '').toLowerCase()
    const inScope = cards.filter(a => {
      const names = [a.name, a.canonicalName, a.variant].filter(Boolean).map(normalize)
      return ages.length ? names.some(name => name.match(/\d+岁/gu)?.some(age => ages.includes(age)))
        : names.some(name => name.length >= 2 && normalize(text).includes(name))
    })
    const selected = inScope.length || ages.length ? inScope : cards
    const heading = receipts.size ? chatText('已按上次保存记录核对原文。', 'Original text verified against the last save.') : chatText('旧对话没有版本记录，以下仅为当前待审核候选。', 'No version record for this chat. Showing current candidates only.')
    const complete = () => report({ id: crypto.randomUUID(), toolName: lookupTool, label: chatText('核对资产库提示词原文', 'Check the original asset prompts'), status: 'done' })
    if (selected.length > 6) {
      complete()
      return chatText('这批有 ', 'This batch contains ') + selected.length + chatText(' 张卡，请指定卡名或造型，例如「查看某角色的提示词」。', ' cards. Specify a card or look by name.') + link
    }
    const blocks: string[] = []
    let hasPending = false
    for (const asset of selected) {
      const change = candidates.get(asset.id)
      const saved = receipts.get(asset.id)
      const matches = async (prompt: string, edit?: string) =>
        saved?.fingerprint === await fingerprint(promptReceiptInput(projectId, asset.id, prompt, edit))
      const pending = change && (!saved || saved.preview && await matches(promptChangeForCard(change), change.editPrompt))
      const prompt = pending ? promptChangeForCard(change) : asset.prompt
      const edit = pending ? change.editPrompt : saved?.preview ? asset.dependencies[0]?.editPrompt : undefined
      if (!pending && (!saved || !await matches(prompt, edit))) continue
      if (pending) hasPending = true
      const writer = pending ? review.writing?.profile : saved?.preview ? asset.writingProfile : undefined
      const source = writer?.mode === 'builtin' ? chatText('总表规则', 'Master sheet rules') : writer?.source
      const title = [asset.name, asset.variant && !asset.name.includes(asset.variant) && asset.variant,
        pending ? chatText('候选 · 待审核', 'Candidate · Pending review') : chatText('资产卡 · 已保存', 'Asset card · Saved'), source].filter(Boolean).join(' · ')
      blocks.push('`' + label(title) + '`\n\n' + code(prompt) +
        (edit && edit !== prompt ? chatText('\n\n垫图编辑指令\n\n', '\n\nReference image editing instructions\n\n') + code(edit) : ''))
    }
    if (cancelled()) return ''
    complete()
    if (!blocks.length) return chatText('没有找到能与上次保存记录对应的原文，可能已修改或移除。', 'No original text matches the last save. It may have changed or been removed.') + link
    const destination = hasPending ? link : libraryLink
    if (blocks.join('').length > 64_000) return chatText('已找到对应版本，原文较长，请在资产库查看完整内容。', 'Matching version found. Open the library to read the full text.') + destination
    const missing = blocks.length !== selected.length || ages.length > selected.length
    return [heading, ...blocks, missing && chatText('另有版本无法核实，仅列出已核对的原文。', 'Some versions could not be verified. Only verified originals are shown.'), destination].filter(Boolean).join('\n\n')
  }
}
