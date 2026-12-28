import { useTranslation } from 'react-i18next'
import { blockingIssue } from './blockingIssue'
import { useEffect, useState } from 'react'
import { describeFrame, type BlockingShotUsage } from '../../../electron/shared/blockingShot'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { getDesktopBridge } from '../../desktop/bridge'
import { blockingLineArtPrompt } from '../../../electron/shared/blockingLineArt'
import { blockingGenerationNodeId, missingBlockingScript, type BlockingGenerationJob, type BlockingGenerationSlot as Slot, type BlockingGenerationRequest } from '../../../electron/shared/blockingGeneration'
import { isFirstBlockingDescription, type SceneBlockingRecord, type SceneBlockingSnapshot } from '../../../electron/shared/sceneBlocking'
import { mintSpendGrant } from '../api/taskApi'
import { useBlockingImageModel } from './BlockingImageModelPicker'

type Draft = Pick<SceneBlockingRecord, 'movement' | 'A' | 'B'>
type Props = {
  projectId: string; sceneId: string; draft: Draft; snapshot: SceneBlockingSnapshot; dirty: boolean
  preparing: boolean; prepareError: string; act(work: () => Promise<unknown>): Promise<void>
  save(): Promise<SceneBlockingSnapshot>; onDrawing(running: boolean): void; reload(): void
  onPrompt(slot: Slot, text: string): void
  onDescription(slot: Slot, text: string): void
  onAssignFrame(slot: Slot): void
  shots: GenerationCanvasNode[]; usageByShot: ReadonlyMap<string, BlockingShotUsage>
}

export function SceneBlockingGeneration({ projectId, sceneId, draft, snapshot, dirty, preparing, prepareError, act, save, onDrawing, reload, onPrompt, onDescription, onAssignFrame, shots, usageByShot }: Props) {
  const { t } = useTranslation()
  const partNames = { A: t('runtime.sceneBlocking.openingPositions'), B: t('runtime.sceneBlocking.afterMove') }
  const imageNames = { A: t('runtime.sceneBlocking.openingImage'), B: t('runtime.sceneBlocking.afterMoveImage') }
  const alt = { A: t('runtime.sceneBlocking.savedA'), B: t('runtime.sceneBlocking.savedB') }
  const api = getDesktopBridge()?.blockingGeneration
  const [job, setJob] = useState<BlockingGenerationJob>()
  const [jobError, setJobError] = useState('')
  const [listVersion, setListVersion] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [replace, setReplace] = useState<BlockingGenerationRequest['replace']>()
  const [useNewPrompt, setUseNewPrompt] = useState(true)
  const [previewIssue, setPreviewIssue] = useState('')
  useEffect(() => {
    if (!api) return
    let mounted = true, received = false
    const unsubscribe = api.onChanged(value => {
      if (value.projectId !== projectId || value.sceneId !== sceneId) return
      received = true; setJob(value); setLoaded(true); setJobError('')
    })
    void api.list({ projectId }).then(list => {
      if (mounted && !received) { setJob(list.find(value => value.sceneId === sceneId)); setLoaded(true); setJobError('') }
    }).catch(error => { if (mounted && !received) setJobError(error instanceof Error ? error.message : String(error)) })
    return () => { mounted = false; unsubscribe() }
  }, [api, projectId, sceneId, listVersion])
  const running = !!job && ['queued', 'preparing', 'running'].includes(job.status)
  useEffect(() => { onDrawing(running) }, [running, onDrawing])

  const slots: Slot[] = draft.movement.trim() ? ['A', 'B'] : ['A']
  const changedFrame = (part: Slot) => {
    const previous = snapshot.record?.[part]
    if (!dirty || previous && isFirstBlockingDescription(previous, draft[part])) return false
    return JSON.stringify(draft[part]) !== JSON.stringify(previous)
  }
  const aChanged = changedFrame('A')
  const dependsOnA = !!snapshot.record?.B.image?.referenceImageKey
  const ready = { A: snapshot.readyA && !aChanged, B: snapshot.readyB && !(dependsOnA && aChanged) && !changedFrame('B') && draft.movement === snapshot.record?.movement }
  const missing = slots.filter(part => !ready[part])
  const replacement = replace && !dirty && ready[replace.slot] && snapshot.record?.[replace.slot].image?.mediaKey === replace.mediaKey ? replace : undefined
  const { model, modelInputs, picker } = useBlockingImageModel(replacement ? [replacement.slot] : missing)
  const hasPrompts = missing.every(part => draft[part].prompt.trim())
  const recoverable = job?.status === 'recoverable'
  const missingScript = prepareError === missingBlockingScript
  const issue = jobError || (!missingScript && prepareError) || ((!running && job?.error) || '')
  const status = preparing || job?.status === 'preparing' ? t('runtime.sceneBlocking.preparingDrawing')
    : running ? (job?.slot ? t('runtime.sceneBlocking.drawingPart', { part: partNames[job.slot] }) : t('runtime.sceneBlocking.diagramQueued'))
    : recoverable ? t('runtime.sceneBlocking.previousReady') : !missing.length ? t('runtime.sceneBlocking.diagramsSaved')
    : !api ? t('runtime.sceneBlocking.offline') : ''
  async function previewReplacement(slot: Slot, mediaKey: string) {
    const target: NonNullable<BlockingGenerationRequest['replace']> = { slot, mediaKey }
    setPreviewIssue(''); setUseNewPrompt(true)
    if (api?.previewLocalDraft && draft[slot].promptOrigin === 'local') {
      try {
        const preview = await api.previewLocalDraft({ projectId, sceneId })
        if (preview.revision !== snapshot.record?.revision) throw new Error(t('runtime.sceneBlocking.reopen'))
        const frame = preview[slot]
        if (frame && (frame.prompt !== draft[slot].prompt || frame.description !== draft[slot].description)) {
          const colors = Object.fromEntries((preview.roleIds || []).flatMap(id => preview.colors?.[id] ? [[id, preview.colors[id]]] : []))
          target.draft = { ...frame, revision: preview.revision, colors }
        }
      } catch (error) {
        const detail = blockingIssue(error instanceof Error ? error.message : String(error))
        setPreviewIssue(t('runtime.sceneBlocking.promptUpdateFailed') + ' ' + detail)
      }
    }
    setReplace(target)
  }
  async function submit() {
    if (!api || running) return
    if (recoverable) { setJob(await api.recover({ projectId, sceneId })); return }
    if (!model?.vendor || !modelInputs) return
    const current = dirty ? await save() : snapshot
    if (current.sourceIssue) throw new Error(current.sourceIssue)
    const targets = replacement ? [replacement.slot] : missing.filter(part => part === 'A' ? !current.readyA : current.record?.movement && !current.readyB)
    if (!targets.length) return
    const grantId = await mintSpendGrant(targets.map(part => blockingGenerationNodeId(sceneId, part)), 1)
    const selection = replacement && (useNewPrompt ? replacement : { slot: replacement.slot, mediaKey: replacement.mediaKey })
    setJob(await api.start({ projectId, sceneId, vendor: model.vendor, modelKey: model.value, modelInputs, slots: targets, grantId, ...(selection && { replace: selection }) }))
    setReplace(undefined)
  }
  return <section className="blocking-generation" aria-label={t('runtime.sceneBlocking.generateDiagrams')}>
    {missingScript ? <p role="status">{t('runtime.sceneBlocking.missingScript')}</p> :
      !preparing && <p>{t('runtime.sceneBlocking.sharePositions')}{slots.length === 2 ? t('runtime.sceneBlocking.generatePair') : t('runtime.sceneBlocking.addMovementHelp')}</p>}
    <div className="blocking-frame-list">
      {slots.map(part => {
        const frame = draft[part]
        const image = snapshot.record?.[part].image
        const description = describeFrame(frame)
        const prior = snapshot.record?.[part]
        const needsDescription = !prior || !describeFrame(prior)
        const inProgress = running && job?.slot === part
        const assigned = shots.flatMap(shot => {
          const points = usageByShot.get(shot.id)?.endpoints
          if (!points) return []
          const sides = (['start', 'end'] as const).filter(side => !points[side].unavailable && points[side].slot === part)
          return sides.length ? [{ id: shot.id, name: (shot.title || shot.id) + ' · ' + sides.map(side => side === 'start' ? t('runtime.sceneBlocking.opening') : t('runtime.sceneBlocking.ending')).join(t('runtime.sceneBlocking.join')) }] : []
        })
        return <section key={part} className="blocking-frame" aria-label={partNames[part]}>
          <div className="blocking-frame-heading"><h3>{partNames[part]}</h3><small>{inProgress ? t('runtime.sceneBlocking.running') : ready[part] ? t('runtime.sceneBlocking.saved') : frame.prompt.trim() ? t('runtime.sceneBlocking.pending') : ''}</small></div>
          {image && (ready[part] || dirty || snapshot.sourceIssue) && <img alt={alt[part]} src={image.url} />}
          {description && !dirty && !snapshot.sourceIssue && <button type="button" className="blocking-use-frame"
            disabled={running || preparing} onClick={() => onAssignFrame(part)}>{t('runtime.sceneBlocking.applyToShots')}</button>}
          {!!assigned.length && <details className="blocking-frame-usage">
            <summary>{t('runtime.sceneBlocking.usedBy', { count: assigned.length })}</summary>
            <ul>{assigned.map(({ id, name }) => <li key={id}>{name}</li>)}</ul>
          </details>}
          {!needsDescription && description && (description.length <= 110 ? <p className="blocking-frame-description">{description}</p> :
            <details className="blocking-description"><summary>{description.slice(0, 86)}…</summary><p>{description}</p></details>)}
          <details className="blocking-prompt" open={!preparing && !ready[part] && !prior?.prompt.trim()}>
            <summary>{t('runtime.sceneBlocking.imagePromptTitle', { part: partNames[part] })}</summary>
            {frame.promptOrigin === 'local' && frame.prompt === snapshot.record?.[part].prompt && <small>{t('runtime.sceneBlocking.promptSource')}</small>}
            <textarea aria-label={t('runtime.sceneBlocking.imagePrompt', { part: partNames[part] })} rows={5} maxLength={100000} value={frame.prompt}
              disabled={preparing || running || recoverable}
              placeholder={preparing ? t('runtime.sceneBlocking.preparingPrompt') : t('runtime.sceneBlocking.drawingExample')}
              onChange={e => onPrompt(part, e.target.value)} />
            {frame.prompt.trim() && blockingLineArtPrompt(frame.prompt) !== frame.prompt && <details className="blocking-request-preview">
              <summary>{t('runtime.sceneBlocking.actualPrompt')}</summary>
              <p>{blockingLineArtPrompt(frame.prompt)}</p>
            </details>}
          </details>
          {needsDescription && !preparing && <label>{t('runtime.sceneBlocking.videoNotes')}{!ready[part] && t('runtime.sceneBlocking.optional')}
            <textarea rows={2} aria-label={t('runtime.sceneBlocking.blockingNotes', { part: partNames[part] })} maxLength={16000} value={frame.description}
              disabled={running || recoverable} placeholder={t('runtime.sceneBlocking.directions')}
              onChange={e => onDescription(part, e.target.value)} />
          </label>}
          {ready[part] && image && !!frame.prompt.trim() && api && !dirty && !running && !recoverable && !replacement &&
            <button type="button" className="blocking-replace" onClick={() => void act(() => previewReplacement(part, image.mediaKey))}>{t('runtime.sceneBlocking.regenerate', { image: imageNames[part] })}</button>}
        </section>
      })}
    </div>
    {issue && <div className="blocking-generation-issue"><p role="alert">{blockingIssue(issue)}</p>
      {jobError && <button type="button" onClick={() => setListVersion(value => value + 1)}>{t('runtime.sceneBlocking.checkAgain')}</button>}
      {prepareError && !hasPrompts && <button type="button" onClick={reload}>{t('runtime.sceneBlocking.prepareAgain')}</button>}
    </div>}
    {status && <p role="status">{status}{running && ' ' + t('runtime.sceneBlocking.returnLater')}</p>}
    {missingScript && !hasPrompts && <button type="button" className="blocking-retry" onClick={reload}>{t('runtime.sceneBlocking.reloadScript')}</button>}
    {replacement && !running && !recoverable && <>
      {previewIssue && <p role="status">{previewIssue}</p>}
      {replacement.draft && <div className="blocking-replace-prompt">
        <label><input type="checkbox" checked={useNewPrompt} onChange={event => setUseNewPrompt(event.target.checked)} />{t('runtime.sceneBlocking.useUpdatedPrompt')}</label>
        <details><summary>{t('runtime.sceneBlocking.viewUpdatedPrompt')}</summary><p>{blockingLineArtPrompt(replacement.draft.prompt)}</p></details>
      </div>}
      <small>{replacement.slot === 'A' && dependsOnA ? t('runtime.sceneBlocking.refreshBoth') : t('runtime.sceneBlocking.replaceOnSuccess')}</small>
    </>}
    {(missing.length > 0 || recoverable || running || replacement) && <div className="blocking-draw-controls">
      {!recoverable && !running && api && picker}
      <div className="blocking-draw-actions">
      {replacement && !running && !recoverable && <button type="button" onClick={() => setReplace(undefined)}>{t('runtime.sceneBlocking.cancelRedraw')}</button>}
      <button type="button" className="blocking-draw" onClick={() => void act(submit)}
        disabled={!api || !loaded || running || preparing || !!snapshot.sourceIssue || (!recoverable && (!model || !replacement && (!hasPrompts || !!prepareError && !dirty)))}>
        {recoverable ? t('runtime.sceneBlocking.retrievePrevious') : running ? t('runtime.sceneBlocking.runningEllipsis') : preparing ? t('runtime.sceneBlocking.preparingEllipsis')
          : replacement ? t('runtime.sceneBlocking.confirmRegenerate', { image: imageNames[replacement.slot] })
          : missing.length < slots.length ? t('runtime.sceneBlocking.generateMissing', { part: partNames[missing[0]] })
          : t('runtime.sceneBlocking.generateCount', { count: missing.length })}
      </button>
      </div>
    </div>}
  </section>
}
