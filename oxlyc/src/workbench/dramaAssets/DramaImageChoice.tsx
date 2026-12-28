import { assetText } from './assetText'
import { useEffect, useId, useState } from 'react'
import { IconColumns3, IconPhotoPlus, IconSearch, IconTrash } from '@tabler/icons-react'
import { canRecoverOriginal, recoverOriginal, subscribeOriginalRecovery } from '../../media/recoverOriginal'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import type { DramaImageRef } from './persistence'
import type { VersionPrompt } from './generationWriting'
import type { LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import { ImageVersionPrompt } from './ImageVersionPrompt'
import { DramaPreviewImage } from './DramaPreviewImage'
import type { DramaGenerationRecord } from './generation'
import { dramaTurnaroundBase, isFinalDramaTurnaround } from '../../../electron/shared/drama/imageVersions'
import { dramaCandidateRemovalIssue } from './candidateReviewDraft'
import { addDramaImageToCurrentCanvas, comparePlacedImages } from './dramaImageCanvas'

type Choice = { image: DramaImageRef; name: string; role: 'candidate' | 'provisional' | 'selected'; current: boolean }
export type DramaImageCanvasTarget = { id: string; name: string; reveal: (nodeId: string, canvasId?: string) => void }

type Props = {
  choice: Choice
  pressed: boolean
  disabled: boolean
  choose: () => void
  onClearProvisional: (image: DramaImageRef) => void
  onRemove: (image: DramaImageRef) => Promise<void | boolean>
  action: string
  managementOnly?: boolean
  pendingPick?: boolean
  asset: DramaAsset
  session: LibrarySession
  canvasTarget?: DramaImageCanvasTarget
  record?: DramaGenerationRecord
  onUse?: (text: VersionPrompt) => void
  turnaround?: { open: (source: DramaImageRef) => void; blockedReason?: string }
}

export function DramaImageChoice(props: Props) {
  // The same content key may occur in different projects. Never let an old
  // image's load error or in-flight recovery replace the new card's state.
  return <ImageChoice key={JSON.stringify([props.session.projectId, props.choice.image.url])} {...props} />
}

function ImageChoice({ managementOnly, choice, pressed, disabled, choose, onClearProvisional, onRemove, action, pendingPick, asset, session, record, onUse, turnaround, canvasTarget }: Props) {
  const { image, name, role, current } = choice
  const [picture, setPicture] = useState<'loading' | 'ready' | 'missing' | 'searching' | 'not-found' | 'failed'>('loading')
  const file = parseOxlycLocalAssetUrl(image.url)
  const sameProject = image.projectId === session.projectId && (!file || file.projectId === session.projectId)
  const ready = sameProject && picture === 'ready'
  const failed = picture !== 'loading' && picture !== 'ready'
  const canSearch = failed && sameProject && file?.relativePath === image.mediaKey && canRecoverOriginal(image.url)
  const searching = picture === 'searching'
  useEffect(() => {
    if (canSearch) return subscribeOriginalRecovery(image.url, () => setPicture('loading'))
  }, [canSearch, image.url])

  const recover = async () => {
    if (!canSearch || searching) return
    setPicture('searching')
    try {
      const result = await recoverOriginal(image.url)
      setPicture(state => state !== 'searching' ? state : result === 'not-found' ? 'not-found' : 'loading')
    } catch {
      setPicture(state => state === 'searching' ? 'failed' : state)
    }
  }
  const [removing, setRemoving] = useState(false)
  const [placement, setPlacement] = useState<{ canvasId: string; message: string; nodeId?: string } | null>(null)
  const receipt = placement?.canvasId === canvasTarget?.id ? placement : null
  const placedNodeId = receipt?.nodeId
  const placementIssue = !canvasTarget ? assetText('请先打开当前项目的画布')
    : asset.archived ? assetText('该资产已归档') : image.projectId !== session.projectId || !image.url ? assetText('图片在当前项目中不可用') : undefined
  const [placing, setPlacing] = useState(false)
  const placeImage = async () => {
    if (!canvasTarget || placing) return
    setPlacing(true)
    try {
      const request = { projectId: session.projectId, canvasId: canvasTarget.id, assetId: asset.id, image }
      const copies = await comparePlacedImages(request, session.snapshot().document)
      const result = addDramaImageToCurrentCanvas(request, session.snapshot().document, copies)
      setPlacement({ canvasId: canvasTarget.id, nodeId: result.nodeId, message: result.status === 'added'
        ? assetText('已添加到「{0}」。', result.canvasName) : assetText('已定位「{0}」中的已有节点。', result.canvasName) })
    } catch (error) {
      setPlacement({ canvasId: canvasTarget.id, message: error instanceof Error ? error.message : String(error) })
    } finally {
      setPlacing(false)
    }
  }
  const removalNoteId = useId()
  const removalIssue = role !== 'selected' ? dramaCandidateRemovalIssue(record, image) : undefined
  const removalNote = removalIssue || (role === 'provisional'
    ? record?.selected ? assetText('移除暂用图后，视频将恢复使用定稿图。') : assetText('移除这张图也会取消暂用。') : undefined)
  const characterRecord = asset.category === 'character' ? record : undefined
  const sources = characterRecord?.turnaroundSources
  const isTurnaround = Boolean(sources?.[image.mediaKey])
  const formal = isFinalDramaTurnaround(characterRecord)
  const base = dramaTurnaroundBase(characterRecord)
  const isBase = !!base && base.mediaKey === image.mediaKey && base.projectId === image.projectId
  const canShowTurnaround = isBase && !!base.url && !!turnaround
  const badge = isTurnaround ? role === 'selected' ? assetText('正式三视图') : assetText('候选三视图')
    : isBase ? assetText('定稿底图') : current ? (role === 'provisional' ? assetText('视频暂用图') : assetText('定稿图')) : undefined
  const choiceAction = pendingPick ? assetText('已选待保存') : isTurnaround
    ? (role === 'selected' ? assetText('当前正式资产') : assetText('用作正式资产'))
    : formal ? assetText('改选为定稿底图') : action
  return <div className="drama-preview-tile drama-image-choice" data-image-role={role} data-current={current || undefined}>
    {failed ? <div className="drama-choice-missing">
      <span role="status">{picture === 'not-found' ? assetText('本项目中没有找到完全相同的原图，请重新选图。')
        : picture === 'failed' ? assetText('暂时无法找回，请检查项目文件夹后重试。')
        : searching ? assetText('正在本项目中查找相同图片…') : assetText('原图暂不可用')}</span>
      {canSearch && <button type="button" disabled={searching || removing || disabled} aria-busy={searching}
        title={assetText('仅在当前项目中查找内容完全一致的原图，不改变选图。')} onClick={recover}>
        <IconSearch size={15} aria-hidden="true" />{searching ? assetText('正在查找…') : assetText('找回原图')}
      </button>}
    </div> : <DramaPreviewImage src={image.url} label={name} assetId={asset.id}>
      <img className={role === 'selected' ? 'inspector-selected' : role === 'provisional' ? 'inspector-provisional' : undefined}
        src={image.url} alt={name} loading="lazy" onLoad={() => setPicture('ready')} onError={() => setPicture('missing')} />
    </DramaPreviewImage>}
    <div className="drama-choice-caption"><strong>{name}</strong>
      {badge && <small className="drama-choice-badge">{badge}</small>}
      {role === 'provisional' && <button type="button" className="drama-choice-restore" disabled={disabled}
        onClick={() => onClearProvisional(image)} title={assetText('取消视频暂用，保留这张候选图')}>
        {record?.selected ? assetText('恢复用定稿') : assetText('取消暂用')}
      </button>}
    </div>
    <div className="drama-choice-actions">
      {!managementOnly && <button type="button" className="drama-choice-select" disabled={disabled || (!ready && !pendingPick)} onClick={choose}
        data-drama-preview-src={failed ? undefined : image.url} data-drama-preview-label={name} data-drama-preview-asset={asset.id}
        title={role === 'selected' ? assetText('另选定稿后，可将这张图作为候选移除。') : undefined}
        aria-pressed={pressed} aria-label={name + ' · ' + choiceAction}>{choiceAction}</button>}
      {canShowTurnaround && <button type="button" className="primary drama-choice-turnaround"
        disabled={disabled || !ready || !!turnaround.blockedReason} title={turnaround.blockedReason ?? assetText('用这张定稿底图生成角色的正面、侧面和背面')}
        onClick={() => turnaround.open(base)}><IconColumns3 size={15} aria-hidden="true" />{assetText('生成三视图')}</button>}
      <button type="button" className="drama-choice-canvas" disabled={placing || removing || !ready || !!placementIssue}
        aria-label={name + assetText(' · 添加到当前画布')} title={placementIssue ?? (assetText('目标画布：') + canvasTarget?.name)}
        onClick={placeImage}><IconPhotoPlus size={15} aria-hidden="true" />{assetText('添加到当前画布')}</button>
      {role !== 'selected' && <button type="button" className="drama-choice-remove" disabled={disabled || removing || searching || !!removalIssue}
        aria-label={name + assetText(' · 移除候选图')} aria-describedby={removalNote ? removalNoteId : undefined}
        title={removalNote} aria-busy={removing || undefined} onClick={() => {
          setRemoving(true)
          void onRemove(image).finally(() => setRemoving(false))
        }}>
        <IconTrash size={14} aria-hidden="true" />{removing ? assetText('正在移除…') : assetText('移除候选图')}
      </button>}
    </div>
    {receipt && <div className="drama-choice-placement" role={receipt.nodeId ? 'status' : 'alert'}>
      <span>{receipt.message}</span>
      {placedNodeId && canvasTarget && <button type="button" onClick={() => canvasTarget.reveal(placedNodeId)}>{assetText('查看画布')}</button>}
    </div>}
    {removalNote && <small id={removalNoteId} className="drama-choice-removal-note">{removalNote}</small>}
    <ImageVersionPrompt asset={asset} session={session} record={record} mediaKey={image.mediaKey} name={name} disabled={disabled} onUse={onUse} />
  </div>
}
