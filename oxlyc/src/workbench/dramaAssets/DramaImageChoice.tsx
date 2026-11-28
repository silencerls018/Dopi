import { IconColumns3 } from '@tabler/icons-react'
import type { DramaImageRef } from './persistence'
import type { VersionPrompt } from './generationWriting'
import type { LibrarySession } from './librarySession'
import type { DramaAsset } from './model'
import { ImageVersionPrompt } from './ImageVersionPrompt'
import { DramaPreviewImage } from './DramaPreviewImage'
import type { DramaGenerationRecord } from './generation'
import { dramaTurnaroundBase, isFinalDramaTurnaround } from '../../../electron/shared/drama/imageVersions'

type Choice = { image: DramaImageRef; name: string; role: 'candidate' | 'provisional' | 'selected'; current: boolean }

export function DramaImageChoice({ choice, pressed, disabled, choose, onProvisional, action, asset, session, record, onUse, turnaround }: {
  choice: Choice
  pressed: boolean
  disabled: boolean
  choose: () => void
  onProvisional: (image?: DramaImageRef) => void
  action: string
  asset: DramaAsset
  session: LibrarySession
  record?: DramaGenerationRecord
  onUse?: (text: VersionPrompt) => void
  turnaround?: { open: (source: DramaImageRef) => void; blockedReason?: string }
}) {
  const { image, name, role, current } = choice
  const characterRecord = asset.category === 'character' ? record : undefined
  const sources = characterRecord?.turnaroundSources
  const isTurnaround = Boolean(sources?.[image.mediaKey])
  const formal = isFinalDramaTurnaround(characterRecord)
  const base = dramaTurnaroundBase(characterRecord)
  const isBase = !!base && base.mediaKey === image.mediaKey && base.projectId === image.projectId
  const canShowTurnaround = isBase && !!base.url && !!turnaround
  const badge = isTurnaround ? role === 'selected' ? '正式三视图' : '候选三视图'
    : isBase ? '定稿底图' : current ? (role === 'provisional' ? '视频暂用图' : '定稿图') : undefined
  const choiceAction = action === '已选待保存' ? action : isTurnaround
    ? (role === 'selected' ? '当前正式资产' : '用作正式资产')
    : formal ? '改选为定稿底图' : action
  return <div className="drama-preview-tile drama-image-choice" data-image-role={role} data-current={current || undefined}>
    <DramaPreviewImage src={image.url} label={name}>
      <img className={role === 'selected' ? 'inspector-selected' : role === 'provisional' ? 'inspector-provisional' : undefined} src={image.url} alt={name} loading="lazy" />
    </DramaPreviewImage>
    <div className="drama-choice-caption"><strong>{name}</strong>
      {badge && <small className="drama-choice-badge">{badge}</small>}
    </div>
    <div className="drama-choice-actions">
      <button type="button" className="drama-choice-select" disabled={disabled} onClick={choose}
        data-drama-preview-src={image.url} data-drama-preview-label={name}
        aria-pressed={pressed} aria-label={name + ' · ' + choiceAction}>{choiceAction}</button>
      {canShowTurnaround && <button type="button" className="primary drama-choice-turnaround"
        disabled={disabled || !!turnaround.blockedReason} title={turnaround.blockedReason ?? '用这张定稿底图生成角色的正面、侧面和背面'}
        onClick={() => turnaround.open(base)}><IconColumns3 size={15} aria-hidden="true" />生成三视图</button>}
      {!isTurnaround && !formal && !(canShowTurnaround && current && role === 'selected') && <button type="button" className="drama-choice-temporary"
        disabled={disabled || (current && role === 'selected')}
        onClick={() => onProvisional(role === 'provisional' ? undefined : image)}
        title="暂用图以资产正式名称供给视频节点">
        {role === 'provisional' ? '取消暂用' : role === 'selected' ? (current ? '使用定稿中' : '恢复用定稿') : '暂用此图'}
      </button>}
    </div>
    <ImageVersionPrompt asset={asset} session={session} record={record} mediaKey={image.mediaKey} name={name} disabled={disabled} onUse={onUse} />
  </div>
}
