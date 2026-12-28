import { useTranslation } from 'react-i18next'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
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
  const { t } = useTranslation()
  return <div className="scene-shot-choice">{rows.map(row => (
    <button type="button" key={row.key} disabled={disabled(row)} onClick={() => attach(row.key)}>
      {row.assetKind === 'image' && <Preview url={row.url} label={row.title} />}
      <span><strong>{row.title}</strong><small>{row.approvedBaseCardId ? t('runtime.sceneProduction.libraryFinal') : row.canvasName}</small></span>
    </button>
  ))}</div>
}

export function SceneShotReferences({ projectId, sceneId, canvasId, doc, node, directory, model, onInspect, onGenerate, onReviewAsset }: Props) {
  const { t } = useTranslation()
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
      if (!current) throw new Error(t('runtime.sceneProduction.libraryLoading'))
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
      <h5>{t('runtime.sceneProduction.references')} <small>{[resolvedCount && t('runtime.sceneProduction.connected') + ' ' + resolvedCount, missing.length && t('runtime.sceneProduction.pending') + ' ' + missing.length].filter(Boolean).join(' · ')}</small></h5>
      {finals.length > 1 && <button type="button" className="scene-ref-batch"
        title={finals.map(choice => missing.find(intent => intent.key === choice.intentKey)?.name).filter(Boolean).join(t('runtime.sceneProduction.nameSeparator'))}
        onClick={() => apply(current => attachSceneFinalReferences({ ...target, choices: finals }, current, sameImage))}>
        <IconLink size={15} aria-hidden="true" />{t('runtime.sceneProduction.connectImages', { count: finals.length })}
      </button>}
    </div>
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
    {needsMode && <p className="scene-ref-warning">{t('runtime.sceneProduction.unsupportedMode')}</p>}
    {model.requiredSlots.map(slot => <p key={slot.slotKind}>{t('runtime.sceneProduction.slotMissing', { label: translateModelDisplayText(slot.label), count: slot.min - slot.fills.length })}</p>)}
    {!!missing.length && <ul aria-label={t('runtime.sceneProduction.unresolved')}>{missing.map(intent => {
      const matches = matchingCards(intent, cards, node.meta?.videoAssetBindings, sceneId)
      const options: Candidate[] = []
      for (const row of intent.candidates) {
        const index = row.assetKind !== 'image' ? -1 : options.findIndex(entry => entry.assetKind === 'image' && sameImage(entry.url, row.url))
        if (index < 0) options.push(row)
        else if (row.approvedBaseCardId && !intent.pinnedFile && !intent.structured) options[index] = row
      }
      const only = options.length === 1 ? options[0] : undefined
      const name = intent.name || t('runtime.sceneProduction.promptReference')
      const final = only?.approvedBaseCardId || only && matches.some(c => c.finalImageUrl && sameImage(c.finalImageUrl, only.url))
      const label = !options.length ? t('runtime.sceneProduction.missingMedia') : !only ? t('runtime.sceneProduction.versionCount', { count: options.length }) : final
        ? options.length < intent.candidates.length ? t('runtime.sceneProduction.finalSame') : t('runtime.sceneProduction.libraryFinal')
        : only.currentCanvas ? (only.title === name ? t('runtime.sceneProduction.currentCanvas') : t('runtime.sceneProduction.currentCanvasName') + ' ' + only.title) : only.canvasName
      return <li key={intent.key}>
        <Preview url={only?.assetKind === 'image' ? only.url : undefined} label={name} />
        <div className="scene-ref-name"><strong>{name}</strong><small>{label}</small></div>
        {only && !unsupported(only) && <button type="button" disabled={busy} onClick={() => attach(only.key, intent.key)}>
          {final ? t('runtime.sceneProduction.useFinal') : t('runtime.sceneProduction.connect')}
        </button>}
        {options.length > 1 && <details><summary>{options.every(unsupported) ? t('runtime.sceneProduction.viewVersions') : t('runtime.sceneProduction.chooseVersion')}</summary>
          <Choices rows={options} disabled={disabled} attach={key => attach(key, intent.key)} /></details>}
        {(!options.length || intent.localCardReplacement) && matches.map(card => {
          const id = card.sourceAssetId || card.id
          const review = doc.generation[id]?.history?.length
          return <button type="button" key={card.id} onClick={() => review ? onReviewAsset(id) : onGenerate(id)}>
            {review ? t('runtime.sceneProduction.pick') : t('runtime.sceneProduction.createAsset')}{matches.length > 1 && ' · ' + card.name}
          </button>
        })}
      </li>
    })}</ul>}
    {!!model.refs.length && <ul aria-label={t('runtime.sceneProduction.currentReferences')}>{model.refs.map((ref, i) => {
      const { url, source } = ref
      const matches = url && local.filter(c => !c.sourceAssetId && c.finalImageUrl && sameImage(c.finalImageUrl, url))
      const card = cardForSceneReference(cards, url, source) || (matches && matches.length === 1 ? matches[0] : undefined)
      const label = card?.name || source?.title || t('runtime.sceneProduction.uploadedFile')
      const image = card || source?.result?.type === 'image' || !source && /图|image/i.test(ref.slot)
      const alternatives = url && card ? sceneShotVersionAlternatives(model, cards, url).filter(row => !sameImage(row.url, url)) : []
      const current = url && card?.finalImageUrl && sameImage(url, card.finalImageUrl)
      const state = ref.status === 'edge' ? t('runtime.sceneProduction.edgeOnly') : ref.status === 'pending-extraction' ? t('runtime.sceneProduction.extractPending') :
        ref.status !== 'resolved' ? t('runtime.sceneProduction.upstream') : current ? t('runtime.sceneProduction.finalImage') : card?.sourceAssetId ? t('runtime.sceneProduction.history') : source ? t('runtime.sceneProduction.canvasReference') : t('runtime.sceneProduction.connected')
      return <li key={JSON.stringify([ref.slot, url, i])}>
        <Preview url={image && url || undefined} label={label} />
        <div className="scene-ref-name"><strong>{label}</strong><small>{translateModelDisplayText(ref.slot)} · {state}</small></div>
        {card && <button type="button" onClick={() => onInspect(card.sourceAssetId || card.id)}>{t('runtime.sceneProduction.viewAsset')}</button>}
        {!!alternatives.length && <details><summary>{t('runtime.sceneProduction.changeVersion')}</summary>
          <Choices rows={alternatives} disabled={disabled} attach={key => attach(key, undefined, url!)} /></details>}
      </li>
    })}</ul>}
    {!!other.length && !other.every(unsupported) && <details className="scene-extra-assets">
      <summary><IconPlus size={15} aria-hidden="true" />{t('runtime.sceneProduction.addOther')}</summary>
      <Choices rows={other} disabled={disabled} attach={key => attach(key)} />
    </details>}
  </div>
}
