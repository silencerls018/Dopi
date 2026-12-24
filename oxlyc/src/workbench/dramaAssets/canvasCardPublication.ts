import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { activeDramaGenerationAssets, addDramaCandidate, selectDramaImage, type DramaGenerationRecord } from './generation'
import { getLibrarySession, type LibraryDocument } from './librarySession'
import { bindDramaImage, loadDramaLibrary, type DramaImageRef } from './persistence'

export type CanvasCardPublication = {
  projectId: string
  canvasId: string
  nodeId: string
  resultId: string
  imageUrl: string
  cardId: string
  cardName: string
  finalize: boolean
  expectedSelectedKey: string | null
  expectedProvisionalKey?: string | null
  expectedPrompt?: string
  expectedCategory?: string
  expectedBaseUrl?: string
  isCancelled?: () => boolean
}

function checkActive(input: CanvasCardPublication) {
  if (input.isCancelled?.()) throw new Error('已取消，本次未写入全剧资产库。')
}

function sourceImage(input: CanvasCardPublication) {
  checkActive(input)
  const project = useProjectCanvasStore.getState()
  const active = getDesktopActiveProjectId()
  if (!input.projectId || project.projectId !== input.projectId || (active && active !== input.projectId))
    throw new Error('项目已切换，请回到原项目选择图片。')
  const canvas = project.activeCanvasId === input.canvasId ? useGenerationCanvasStore.getState()
    : project.canvases.find(item => item.id === input.canvasId)?.snapshot
  const node = canvas?.nodes.find(item => item.id === input.nodeId)
  const result = node?.result
  if (!input.canvasId || !input.nodeId || !input.resultId || !node || result?.type !== 'image' ||
    result.id !== input.resultId || result.url !== input.imageUrl || result.downloadStatus === 'failed' ||
    parseOxlycLocalAssetUrl(input.imageUrl)?.projectId !== input.projectId)
    throw new Error('无法核实原画布上的这张成图，请重新选择已保存到本项目的图片。')
  if (input.expectedBaseUrl !== undefined && (node.references?.length !== 1 ||
    node.references[0] !== input.expectedBaseUrl || parseOxlycLocalAssetUrl(input.expectedBaseUrl)?.projectId !== input.projectId))
    throw new Error('无法核实生成时选择的底图。')
  return {
    prompt: result.provenance?.prompt ?? node.prompt,
    negativePrompt: result.provenance?.negativePrompt,
    references: [...new Set(node.references ?? [])],
  }
}

function readRecord(doc: LibraryDocument | null, input: CanvasCardPublication): DramaGenerationRecord {
  const cards = doc?.library.assets.filter(card => card.id === input.cardId)
  if (!doc || !input.cardId || !input.cardName || cards?.length !== 1 || cards[0].archived || cards[0].name !== input.cardName ||
    (input.expectedPrompt !== undefined && (cards[0].prompt ?? '') !== input.expectedPrompt) ||
    (input.expectedCategory !== undefined && cards[0].category !== input.expectedCategory))
    throw new Error('原资产卡已变更，请重新选择要保存到的资产卡。')
  const record = doc.generation[input.cardId] ?? { status: 'idle', history: [] }
  if ([record.selected, record.provisional, ...(record.history ?? [])].some(item => item && item.projectId !== input.projectId))
    throw new Error('该卡存在其他项目的图片，请先核对资产库。')
  return record
}

function ensureAvailable(input: CanvasCardPublication, record: DramaGenerationRecord) {
  if (record.status === 'running' || record.status === 'recoverable' || activeDramaGenerationAssets(input.projectId)?.has(input.cardId))
    throw new Error('请先完成或找回该卡正在处理的生成任务。')
}

function hasImage(record: DramaGenerationRecord, key: string) {
  return [record.selected, record.provisional, ...(record.history ?? [])].some(item => item?.mediaKey === key && item.url)
}

async function bindImage(projectId: string, url: string, name: string) {
  const ref = await bindDramaImage(projectId, url, name)
  if (!ref.mediaKey || ref.projectId !== projectId || parseOxlycLocalAssetUrl(ref.url)?.projectId !== projectId)
    throw new Error('无法核实本项目的资产图片。')
  return ref
}

// Preserve project-owned image inputs without fetching remote links embedded in old nodes.
async function bindSources(input: CanvasCardPublication, urls: string[], image: DramaImageRef) {
  const { projectId } = input
  const sources = []
  for (const url of urls) {
    checkActive(input)
    const local = parseOxlycLocalAssetUrl(url)
    if (!local || (url !== input.expectedBaseUrl && !/\.(?:png|jpe?g|webp|gif|avif|bmp)$/iu.test(local.relativePath))) continue
    if (local.projectId !== projectId) throw new Error('参考图属于其他项目，请先核对原图。')
    const ref = await bindImage(projectId, url, local.relativePath.split('/').at(-1)!)
    if (url === input.expectedBaseUrl && ref.mediaKey === image.mediaKey) throw new Error('收到的是同一张底图，未取得新图片。')
    if (ref.mediaKey !== image.mediaKey)
      sources.push({ sourceId: null, sourceName: ref.name, mediaKey: ref.mediaKey, pinned: true as const })
  }
  return sources
}

/** Commit one existing image via the same session used by the inspector and reference watchers.
 * The request identifies a result, never the UI selection at the time an asynchronous save finishes. */
export async function publishCanvasCardImage(input: CanvasCardPublication) {
  const { projectId, cardName, cardId, expectedSelectedKey, finalize } = input
  const source = sourceImage(input)
  const session = getLibrarySession(projectId)
  await session.load('publication')
  checkActive(input)
  if (session.snapshot().error) throw new Error('请重新载入资产库，再保存更改。')
  const before = readRecord(session.snapshot().document, input)
  ensureAvailable(input, before)
  if (input.expectedProvisionalKey !== undefined && (before.provisional?.mediaKey ?? null) !== input.expectedProvisionalKey)
    throw new Error('这张卡的选图已变更，请先核对当前版本。')
  const image = await bindImage(projectId, input.imageUrl, cardName)
  const key = image.mediaKey
  const existing = hasImage(before, key)
  const sources = existing && !input.expectedBaseUrl ? [] : await bindSources(input, source.references, image)
  let changed = false
  checkActive(input)
  await session.update(doc => {
    if (!doc) throw new Error('原资产库已移除，请重新选择资产卡。')
    const current = sourceImage(input)
    if (source.prompt !== current.prompt || source.negativePrompt !== current.negativePrompt ||
      JSON.stringify(source.references) !== JSON.stringify(current.references))
      throw new Error('图片的提示词或参考图已更改，请重新选择成图。')
    const record = readRecord(doc, input)
    ensureAvailable(input, record)
    const known = hasImage(record, key)
    if (known && (!finalize || record.selected?.mediaKey === key && !record.provisional)) return doc
    if ((record.selected?.mediaKey ?? null) !== expectedSelectedKey || (existing && !known) ||
      before.provisional?.mediaKey !== record.provisional?.mediaKey)
      throw new Error('这张卡的选图已变更，请先核对当前版本。')
    const candidate: DramaGenerationRecord = known ? record : {
      ...record,
      status: record.status === 'idle' ? 'review' : record.status,
      history: addDramaCandidate(record.history ?? [], image),
      ...(sources.length && !record.sourcesByImage?.[key] ? {
        sourcesByImage: { ...record.sourcesByImage, [key]: sources },
      } : {}),
      ...(source.prompt?.trim() && !record.writingByImage?.[key] ? {
        writingByImage: { ...record.writingByImage, [key]: {
          prompt: source.prompt, negativePrompt: source.negativePrompt,
          profile: { mode: 'asset', source: '本次生图提示词', fingerprint: '' },
        } },
      } : {}),
    }
    const next = finalize ? selectDramaImage(candidate, image) : candidate
    changed = true
    return { ...doc, generation: { ...doc.generation, [cardId]: next } }
  })

  // The session publishes an optimistic copy of the submitted document. Check the persisted image independently.
  try {
    const saved = readRecord((await loadDramaLibrary<LibraryDocument>(projectId)).document, input)
    const finalized = saved.selected?.mediaKey === key && !!saved.selected.url && !saved.provisional
    const retained = !expectedSelectedKey || !changed || hasImage(saved, expectedSelectedKey)
    if (retained && hasImage(saved, key) && (finalize ? finalized : !changed || (saved.selected?.mediaKey ?? null) === expectedSelectedKey))
      return { cardName, mediaKey: key, finalized, changed }
  } catch {
    // A failed read after a completed write is not evidence that it is safe to repeat the action.
  }
  throw new Error('未能核实「' + cardName + '」保存后的图片版本，请先查看全剧资产库，无需重新生成。')
}
