import { useState } from 'react'
import { IconLink, IconPhoto, IconPlus } from '@tabler/icons-react'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { isBlockingDiagram } from '../../../electron/shared/blockingLineArt'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { MagicReferenceIntent, ProjectReferenceCandidate as Candidate } from '../generationCanvas/nodes/magicReferenceLinks'
import { getLibrarySession, type LibraryDocument } from './librarySession'
import { attachSceneShotVersion } from './sceneProductionAttach'
import { attachSceneFinalReferences } from './sceneProductionFinalAttach'
import { cardForSceneReference, sceneFinalReferenceChoices, sceneShotVersionAlternatives, type makeShotDirectory, type sceneShotReferences } from './sceneProductionShotModel'
import { useSceneImageIdentity } from './useSceneImageIdentity'

type Props = {
  projectId: string; sceneId: string; canvasId: string; doc: LibraryDocument; node: GenerationCanvasNode
  directory: ReturnType<typeof makeShotDirectory>; model: ReturnType<typeof sceneShotReferences>
  onInspect: (id: string) => void; onGenerate: (id: string) => void; onReviewAsset: (id: string) => void
}

function matchingCards(intent: MagicReferenceIntent, cards: DramaVideoAsset[], bindings: unknown, sceneId: string) {
  if (intent.key.startsWith('voice:')) return []
  const pinned = Array.isArray(bindings) ? bindings.filter(b => b && (b.tag === intent.name || b.name === intent.name)) : []
  if (pinned.length) return cards.filter(card => pinned.some(b => b.id === card.id || b.id === card.imageVersionId))
  const matched = cards.filter(card => !card.sourceAssetId && (card.name === intent.name || card.aliases.includes(intent.name)))
  const scoped = matched.filter(card => card.sceneIds.includes(sceneId))
  return scoped.length ? scoped : matched
}

function Preview({ url, label }: { url?: string; label: string }) {
  return url ? <img src={url} alt="" loading="lazy" data-drama-preview-src={url} data-drama-preview-label={label} />
    : <span className="scene-ref-placeholder"><IconPhoto size={18} aria-hidden="true" /></span>
}

function Choices({ rows, attach, disabled }: { rows: Candidate[]; attach: (key: string) => void; disabled: (row: Candidate) => boolean }) {
  return <div className="scene-shot-choice">{rows.map(row => (
    <button type="button" key={row.key} disabled={disabled(row)} onClick={() => attach(row.key)}>
      {row.assetKind === 'image' && <Preview url={row.url} label={row.title} />}
      <span><strong>{row.title}</strong><small>{row.approvedBaseCardId ? '资产库定稿图' : row.canvasName}</small></span>
    </button>
  ))}</div>
}

export function SceneShotReferences({ projectId, sceneId, canvasId, doc, node, directory, model, onInspect, onGenerate, onReviewAsset }: Props) {
  const [feedback, setFeedback] = useState<{ message: string; error?: boolean }>()
  const { cards } = directory
  const missing = model.intents.filter(intent => !intent.url || !model.connected.has(intent.url))
  const local = cards.filter(c => c.sceneIds.includes(sceneId))
  const sameImage = useSceneImageIdentity(projectId, [
    ...model.refs.flatMap(r => r.url || []),
    ...model.competingImages.map(row => row.url),
    ...missing.flatMap(intent => intent.candidates.filter(c => c.assetKind === 'image').map(c => c.url)),
    ...local.flatMap(card => card.finalImageUrl || []),
  ])
  const busy = !!node.locked || ['queued', 'running', 'recoverable'].includes(node.status || '')
  const unsupported = (row: Candidate) => row.assetKind === 'image' && !model.supportsImageReferences && !isBlockingDiagram(row.node.meta)
  const disabled = (row: Candidate) => busy || unsupported(row)
  const needsMode = missing.some(intent => intent.candidates.some(unsupported))
  const finals = sceneFinalReferenceChoices(node, model, cards, sceneId, sameImage)
  const target = { projectId, sceneId, canvasId, nodeId: node.id }
  function apply(action: (doc: LibraryDocument) => string) {
    try {
      const current = getLibrarySession(projectId).snapshot().document
      if (!current) throw new Error('资产库尚未就绪，请稍后重试。')
      setFeedback({ message: action(current) })
    } catch (e) { setFeedback({ message: e instanceof Error ? e.message : String(e), error: true }) }
  }
  const attach = (candidateKey: string, intentKey?: string, replaceUrl?: string) =>
    apply(current => attachSceneShotVersion({ ...target, candidateKey, intentKey, replaceUrl }, current))
  const other: Candidate[] = []
  for (const row of model.candidates) {
    const id = row.node.meta?.dramaAssetId
    if (!id || !local.some(card => card.id === id) ||
      missing.some(intent => intent.candidates.some(option => option.key === row.key ||
        option.assetKind === 'image' && row.assetKind === 'image' && sameImage(option.url, row.url))) ||
      model.refs.some(ref => ref.status === 'resolved' && ref.url && sameImage(ref.url, row.url)) ||
      other.some(item => item.node.meta?.dramaAssetId === id && sameImage(item.url, row.url))) continue
    other.push(row)
  }
  const resolvedCount = model.refs.filter(ref => ref.status === 'resolved').length
  if (!feedback && !model.refs.length && !missing.length && !model.requiredSlots.length && other.every(unsupported)) return null
  return <div className="scene-references">
    <div className="scene-ref-heading">
      <h5>镜头引用 <small>{[resolvedCount && '已接入 ' + resolvedCount, missing.length && '待处理 ' + missing.length].filter(Boolean).join(' · ')}</small></h5>
      {finals.length > 1 && <button type="button" className="scene-ref-batch"
        title={finals.map(choice => missing.find(intent => intent.key === choice.intentKey)?.name).filter(Boolean).join('、')}
        onClick={() => apply(current => attachSceneFinalReferences({ ...target, choices: finals }, current, sameImage))}>
        <IconLink size={15} aria-hidden="true" />接入 {finals.length} 张定稿图
      </button>}
    </div>
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    {needsMode && <p className="scene-ref-warning">当前模式不接收参考图，请点「进入镜头」切换生成方式。</p>}
    {model.requiredSlots.map(slot => <p key={slot.slotKind}>{slot.label}还需 {slot.min - slot.fills.length} 项</p>)}
    {!!missing.length && <ul aria-label="待处理引用">{missing.map(intent => {
      const matches = matchingCards(intent, cards, node.meta?.videoAssetBindings, sceneId)
      const options: Candidate[] = []
      for (const row of intent.candidates) {
        const index = row.assetKind !== 'image' ? -1 : options.findIndex(entry => entry.assetKind === 'image' && sameImage(entry.url, row.url))
        if (index < 0) options.push(row)
        else if (row.approvedBaseCardId && !intent.pinnedFile && !intent.structured) options[index] = row
      }
      const only = options.length === 1 ? options[0] : undefined
      const name = intent.name || '提示词中的引用'
      const final = only?.approvedBaseCardId || only && matches.some(c => c.finalImageUrl && sameImage(c.finalImageUrl, only.url))
      const label = !options.length ? '缺少可用素材' : !only ? '有 ' + options.length + ' 个版本' : final
        ? options.length < intent.candidates.length ? '定稿图 · 与画布图一致' : '资产库定稿图'
        : only.currentCanvas ? (only.title === name ? '当前画布' : '当前画布 · ' + only.title) : only.canvasName
      return <li key={intent.key}>
        <Preview url={only?.assetKind === 'image' ? only.url : undefined} label={name} />
        <div className="scene-ref-name"><strong>{name}</strong><small>{label}</small></div>
        {only && !unsupported(only) && <button type="button" disabled={busy} onClick={() => attach(only.key, intent.key)}>
          {final ? '用定稿图' : '接入'}
        </button>}
        {options.length > 1 && <details><summary>{options.every(unsupported) ? '查看版本' : '选择版本'}</summary>
          <Choices rows={options} disabled={disabled} attach={key => attach(key, intent.key)} /></details>}
        {(!options.length || intent.localCardReplacement) && matches.map(card => {
          const id = card.sourceAssetId || card.id
          const review = doc.generation[id]?.history?.length
          return <button type="button" key={card.id} onClick={() => review ? onReviewAsset(id) : onGenerate(id)}>
            {review ? '选图' : '制作素材'}{matches.length > 1 && ' · ' + card.name}
          </button>
        })}
      </li>
    })}</ul>}
    {!!model.refs.length && <ul aria-label="当前参考">{model.refs.map((ref, i) => {
      const { url, source } = ref
      const matches = url && local.filter(c => !c.sourceAssetId && c.finalImageUrl && sameImage(c.finalImageUrl, url))
      const card = cardForSceneReference(cards, url, source) || (matches && matches.length === 1 ? matches[0] : undefined)
      const label = card?.name || source?.title || '上传的参考文件'
      const image = card || source?.result?.type === 'image' || !source && ref.slot.includes('图')
      const alternatives = url && card ? sceneShotVersionAlternatives(model, cards, url).filter(row => !sameImage(row.url, url)) : []
      const current = url && card?.finalImageUrl && sameImage(url, card.finalImageUrl)
      const state = ref.status === 'edge' ? '仅画布连线，未接入' : ref.status === 'pending-extraction' ? '待提取帧' :
        ref.status !== 'resolved' ? '等待上游出图' : current ? '定稿图' : card?.sourceAssetId ? '历史版本' : source ? '画布引用' : '已接入'
      return <li key={JSON.stringify([ref.slot, url, i])}>
        <Preview url={image && url || undefined} label={label} />
        <div className="scene-ref-name"><strong>{label}</strong><small>{ref.slot} · {state}</small></div>
        {card && <button type="button" onClick={() => onInspect(card.sourceAssetId || card.id)}>查看资产</button>}
        {!!alternatives.length && <details><summary>更换引用版本</summary>
          <Choices rows={alternatives} disabled={disabled} attach={key => attach(key, undefined, url!)} /></details>}
      </li>
    })}</ul>}
    {!!other.length && !other.every(unsupported) && <details className="scene-extra-assets">
      <summary><IconPlus size={15} aria-hidden="true" />添加其他本场素材</summary>
      <Choices rows={other} disabled={disabled} attach={key => attach(key)} />
    </details>}
  </div>
}
