import { assetText } from './assetText'
import { useState } from 'react'
import { canReviewDramaImages } from './generation'
import { candidateImage, clearProvisionalChoice, commitCandidateChoices, removeDramaCandidate, setCandidateChoice, unavailableCandidate } from './candidateReviewDraft'
import { getDesktopBridge } from '../../desktop/bridge'
import { dramaReservedAssetNames, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { categoryNames, useActiveDramaGenerationAssets, type LibraryDocument, type LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import { DramaImageChoice, type DramaImageCanvasTarget } from './DramaImageChoice'
import './candidateReview.css'

export function CandidateReview({
  doc,
  session,
  canvasTarget,
  assets,
  scoped,
  selectionOnly,
  initialAssetId,
  close,
  next,
}: {
  doc: LibraryDocument
  session: LibrarySession
  canvasTarget?: DramaImageCanvasTarget
  assets: DramaAsset[]
  scoped: boolean
  selectionOnly?: boolean
  initialAssetId?: string
  close: () => void
  next: () => void
}) {
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [activeId, setActiveId] = useState(initialAssetId ?? '')
  const generating = useActiveDramaGenerationAssets(session.projectId)
  const waiting = assets.filter(a => canReviewDramaImages(doc.generation[a.id]))
  const active = waiting.find(asset => asset.id === activeId) ?? waiting[0]
  const scope = new Set(assets.map(a => a.id))
  const drafts = Object.entries(doc.candidateReviewChoices ?? {}).filter(([id]) => !scoped || scope.has(id))
  const choices = Object.fromEntries(drafts.filter(([id, choice]) => candidateImage(doc, session.projectId, id, choice)))
  const stale = drafts.filter(([id]) => !choices[id])
  const changed = Object.keys(choices).length
  const reservedNames = dramaReservedAssetNames(doc.library.assets)
  const update = async (apply: (current: LibraryDocument) => LibraryDocument, checkPicks = false) => {
    setPending(true)
    setError('')
    try {
      if (checkPicks) {
        const missing = await unavailableCandidate(doc, session.projectId, choices, getDesktopBridge()?.previewCache)
        if (missing) {
          setActiveId(missing)
          throw new Error(assetText('这张暂存选图的原图不可用，请找回原图或重新选择。'))
        }
      }
      await session.update((current) => {
        if (!current) throw new Error(assetText('资产库已关闭'))
        return apply(current)
      })
      return true
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      if (session.snapshot().error) await session.load()
      return false
    } finally {
      setPending(false)
    }
  }
  const save = async (continueBatch: boolean) => {
    if (await update(current => commitCandidateChoices(current, session.projectId, choices), true)) {
      if (continueBatch) next()
      else close()
    }
  }
  return (
    <section className="drama-sheet drama-candidate-review" aria-label={assetText('集中挑选定稿图')}>
      <header>
        <h2>{assetText('集中挑选定稿图')}</h2>
        <button onClick={close} disabled={pending}>
          {assetText('关闭')}
        </button>
      </header>
      <div className="drama-review-body" data-multiple={waiting.length > 1}>
        {waiting.length > 1 && <>
          <nav className="drama-review-queue" aria-label={assetText('待挑选资产')}>
            <h3>{assetText('待挑选资产')} <small>{waiting.length}</small></h3>
            {waiting.map(asset => <button key={asset.id} type="button" aria-pressed={asset.id === active.id}
              onClick={() => setActiveId(asset.id)}>
              <strong>{asset.name}</strong><small>{assetText(categoryNames[asset.category])}{choices[asset.id] && assetText(' · 已选待保存')}</small>
            </button>)}
          </nav>
          <label className="drama-review-switch">{assetText('切换资产')}
            <select value={active.id} onChange={e => setActiveId(e.target.value)}>
              {waiting.map(asset => <option key={asset.id} value={asset.id}>
                {asset.name}{choices[asset.id] && assetText(' · 已选待保存')}
              </option>)}
            </select>
          </label>
        </>}
        {active ? <section className="drama-review-gallery" key={active.id} aria-label={active.name + assetText('的候选图')}>
          <header><h3>{active.name}</h3><small>{assetText(categoryNames[active.category])}</small></header>
          <div className="drama-candidates">
            {namedDramaImages(active.name, doc.generation[active.id], reservedNames).map(choice => {
              const picked = choices[active.id]?.key === choice.image.mediaKey
              return <DramaImageChoice key={choice.image.mediaKey} choice={choice}
                asset={active} session={session} record={doc.generation[active.id]} canvasTarget={canvasTarget}
                pressed={picked || (!choices[active.id] && choice.role === 'selected')} disabled={pending || !!generating?.has(active.id)}
                pendingPick={!!picked} action={choice.role === 'selected' ? assetText('当前定稿') : assetText('选为定稿')}
                choose={() => void update(current => setCandidateChoice(current, session.projectId, active.id,
                  doc.candidateReviewChoices?.[active.id], choice.role === 'selected' || picked ? undefined :
                    { key: choice.image.mediaKey, previous: doc.generation[active.id]?.selected?.mediaKey }))}
                onClearProvisional={image => update(current => clearProvisionalChoice(current, session.projectId, active.id, image))}
                onRemove={image => update(current => removeDramaCandidate(current, session.projectId, active.id, image))} />
            })}
          </div>
        </section> : <p className="drama-review-empty">{assetText('当前范围没有待挑选的候选图。')}</p>}
      </div>
      {stale.length > 0 && <div className="drama-review-error" role="status">
        <span>{stale.map(([id]) => doc.library.assets.find(a => a.id === id)?.name ?? id).join(assetText('、'))} {assetText('的暂存选图已不可用。')}</span>{' '}
        <button disabled={pending} onClick={() => void update(current => stale.reduce(
          (result, [id, choice]) => setCandidateChoice(result, session.projectId, id, choice), current))}>{assetText('清除失效选图')}</button>
      </div>}
      {error && <p className="drama-review-error" role="alert">{error}</p>}
      <footer>
        <span role="status">{changed ? assetText(changed === 1 ? '已暂存 1 项，待保存定稿' : '已暂存 {0} 项，待保存定稿', changed)
          : waiting.length + assetText(' 项可挑选')}</span>
        <button className="primary" disabled={!changed || pending} onClick={() => void save(false)}>
          {assetText('保存选图')}
        </button>
        <button disabled={!changed || pending} onClick={() => void save(true)}>
          {assetText(selectionOnly ? '保存并预览已选资产缺图批次' : scoped ? '保存并预览本场缺图批次' : '保存并预览全剧缺图批次')}
        </button>
      </footer>
    </section>
  )
}
