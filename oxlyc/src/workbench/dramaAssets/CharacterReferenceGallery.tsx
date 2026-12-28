import { assetText } from './assetText'
import { useState, type ReactNode } from 'react'
import { IconAlertCircle, IconArrowsDiagonal, IconPhoto, IconPhotoPlus } from '@tabler/icons-react'
import { ImagePreviewDialog } from '../../media/ImagePreviewDialog'
import type { DramaAsset } from './model'
import type { DramaImageRef } from './persistence'
import './characterReferenceGallery.css'

type Candidate = { other: DramaAsset; image: DramaImageRef }
type Reference = { sourceId?: string | null; sourceName: string; url?: string; state: string }
type Props = {
  asset: DramaAsset
  inputs: Reference[]
  candidates: Candidate[]
  currentCandidate?: string
  linkedCount: number
  pinned: boolean
  locked: boolean
  readOnly: boolean
  review: boolean
  importing: boolean
  picker?: ReactNode
  onApply: (item: Candidate) => void
  onReset: () => void
  onUpload: () => void
}

function ReferencePicture({ reference, alt, select, locked }: {
  reference: Reference; alt: string; select?: () => void; locked: boolean
}) {
  const [viewer, setViewer] = useState<HTMLElement | null>(null)
  const [failed, setFailed] = useState(false)
  const zoom = (button: HTMLElement) => setViewer(button.closest('dialog') ?? button)
  if (failed) return <div className="portrait-empty" role="status">
    <IconAlertCircle size={30} stroke={1.4} aria-hidden="true" />{assetText('参考图暂时无法显示')}
  </div>
  return <>
    <button type="button" className="portrait-picture" aria-label={select ? assetText('用作原型 · ') + reference.sourceName : assetText('放大查看参考图')}
      disabled={!!select && locked} data-selectable={select ? true : undefined} title={select ? assetText('点击图片设为本次底图') : assetText('放大查看参考图')}
      data-drama-preview-src={reference.url} data-drama-preview-label={reference.sourceName}
      data-drama-preview-asset={reference.sourceId ?? undefined} data-drama-preview-name={reference.sourceName}
      onClick={event => select ? select() : zoom(event.currentTarget)}>
      <img className="portrait-tone" src={reference.url} alt="" aria-hidden="true" />
      <img src={reference.url} alt={alt + ' · ' + reference.sourceName} onError={() => setFailed(true)} />
      {!select && <span><IconArrowsDiagonal size={17} stroke={1.7} aria-hidden="true" /></span>}
    </button>
    {select && <button type="button" className="portrait-zoom" aria-label={assetText('放大查看参考图')}
      onClick={event => zoom(event.currentTarget)}>
      <IconArrowsDiagonal size={17} stroke={1.7} aria-hidden="true" />
    </button>}
    {viewer && reference.url && <ImagePreviewDialog nativeModal url={reference.url} title={reference.sourceName}
      ariaLabel={assetText('查看大图 · ') + reference.sourceName} onOpenStateElement={viewer} onClose={() => setViewer(null)} />}
  </>
}

export function CharacterReferenceGallery({ asset, inputs, candidates, currentCandidate, linkedCount, pinned, readOnly, review, locked,
  importing, picker, onApply, onReset, onUpload }: Props) {
  // The submitted override owns the selection. Local browsing is only for multi-image inputs.
  const [viewed, setViewed] = useState('')
  const selecting = candidates.length > 0
  const pictures = selecting ? candidates.map(({ other, image }) => (
    pinned && inputs[0]?.url === image.url ? inputs[0] :
      { sourceId: other.id, sourceName: other.name, url: image.url, state: image.mediaKey === currentCandidate ? assetText('当前候选图') : assetText('同角色定稿') }
  )) : inputs
  const index = Math.max(0, selecting ? pictures.findIndex(item => item.url === inputs[0]?.url)
    : pictures.findIndex(item => (item.sourceId ?? item.sourceName) === viewed))
  const picture = pictures[index]
  const suggestion = !pinned && candidates[index]
  const multipleLinks = asset.dependencies.length > 1
  const caption = suggestion && !inputs.length ? assetText('当前按文字生图，点击图片可用它改图或换装')
    : suggestion ? assetText('点击图片设为本次底图') + (linkedCount > 0 && !multipleLinks ? assetText('，可跳过 ') + linkedCount + assetText(' 项关联造型') : '')
    : multipleLinks && !readOnly ? assetText('本次底图将与关联参考图一起使用')
    : pinned && !readOnly ? assetText('底图仅本次使用')
    : undefined
  if (picker) return <div className="portrait-project">{picker}</div>
  return <div className="portrait-gallery" role={selecting ? 'group' : undefined} aria-label={selecting ? assetText('同角色定稿') : undefined}>
    <div className="portrait-frame">
      {picture?.url ? <ReferencePicture key={picture.url} reference={picture}
        locked={locked} select={suggestion ? () => onApply(suggestion) : undefined}
        alt={suggestion ? picture.state : review ? assetText('参考预览') : !selecting && index ? assetText('关联参考图') : assetText('当前原型图')} />
        : readOnly ? <div className="portrait-empty"><IconPhoto size={32} stroke={1.4} aria-hidden="true" />
          {picture?.state || (review ? assetText('本次未使用底图') : assetText('原任务未使用底图'))}</div>
        : <button className="portrait-empty" type="button" aria-label={assetText('选择本地原型图 · ') + asset.name}
          disabled={locked} onClick={onUpload}>
          <IconPhotoPlus size={34} stroke={1.3} aria-hidden="true" />
          <strong>{importing ? assetText('导入中…') : assetText('上传或拖入底图')}</strong>
          <small>{linkedCount > 0 && !multipleLinks ? assetText('也可按顺序生成关联造型') : assetText('保留角色长相与形象特征')}</small>
        </button>}
    </div>
    {pictures.length > 1 && <div className="portrait-thumbnails" role="group" aria-label={selecting ? assetText('选择本次底图') : assetText('切换参考图预览')}>
      {pictures.map((item, i) => <button type="button" aria-pressed={!suggestion && index === i} key={i} title={item.sourceName}
        data-drama-preview-src={item.url} data-drama-preview-label={item.sourceName} data-drama-preview-asset={item.sourceId ?? undefined}
        disabled={selecting && locked} aria-label={(selecting ? assetText('选择底图 · ') : assetText('查看参考图 · ')) + item.sourceName}
        onClick={() => selecting ? onApply(candidates[i]) : setViewed(item.sourceId ?? item.sourceName)}>
        {item.url ? <img src={item.url} alt="" loading="lazy" /> : <IconPhoto size={16} aria-hidden="true" />}
      </button>)}
    </div>}
    {picture && <div className="portrait-caption">
      <div aria-live="polite">
        <div><strong title={picture.sourceName}>{picture.sourceName}</strong><small>{picture.state}</small></div>
        {caption && <span>{caption}</span>}
      </div>
      {pinned && !readOnly && <button type="button" className="batch-reference-reset" disabled={locked}
        onClick={onReset}>{asset.dependencies.length ? assetText('恢复关联底图') : assetText('移除底图')}</button>}
    </div>}
  </div>
}
