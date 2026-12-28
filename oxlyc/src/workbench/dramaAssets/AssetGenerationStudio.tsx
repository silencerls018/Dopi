import { assetText } from './assetText'
import { useRef, useState, type ReactNode } from 'react'
import { IconBox, IconBuildingSkyscraper, IconChevronUp, IconStack2, IconUser, IconX } from '@tabler/icons-react'
import { CharacterReferenceStage, type BatchReferenceProps } from './BatchAssetReferences'
import { DramaPreviewImage } from './DramaPreviewImage'
import { PendingCardPrompt } from './PendingWritingNotice'
import { AssetPromptReader } from './AssetPromptReader'
import { regenerationImage } from './imageRegeneration'
import type { DramaGenerationPlan } from './generation'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import './assetGenerationStudio.css'

const categories = {
  character: { Icon: IconUser, get label() { return assetText('角色造型') } },
  scene: { Icon: IconBuildingSkyscraper, get label() { return assetText('场景') } },
  prop: { Icon: IconBox, get label() { return assetText('道具') } },
}

export function StudioHeader({ asset, close }: { asset: DramaAsset; close: () => void }) {
  const { Icon, label } = categories[asset.category]
  return <header>
    <h2 aria-label={asset.name}><Icon size={24} aria-hidden /><span>{asset.name}</span><small>{label}</small></h2>
    <button type="button" aria-label={assetText('关闭')} className="studio-close" onClick={close}><IconX size={20} /></button>
  </header>
}

function AssetContext({ asset, doc, mediaKey, editing }: { asset: DramaAsset; doc: LibraryDocument; mediaKey?: string; editing?: boolean }) {
  const record = doc.generation[asset.id]
  const image = regenerationImage(record, mediaKey)
  const { Icon, label } = categories[asset.category]
  const scenes = [...new Set(asset.usages.map(item => item.sceneName).filter(Boolean))]
  const quote = asset.usages.find(item => item.quote?.trim())?.quote
  return <div className="studio-context">
    <h3>{editing ? assetText('本次底图') : label + (image ? record?.selected?.mediaKey === image.mediaKey ? assetText('定稿') : assetText('候选图') : assetText('资料'))}</h3>
    {image ? <DramaPreviewImage src={image.url} label={asset.name} assetId={asset.id} sourceName={asset.name}>
      <img src={image.url} alt={asset.name} />
    </DramaPreviewImage> : <div className="studio-context-copy">
      <Icon size={32} stroke={1.4} aria-hidden />
      <strong>{asset.name}</strong>
      {quote && <blockquote>{quote}</blockquote>}
    </div>}
    {asset.productionNote && <p>{asset.productionNote}</p>}
    {scenes.length > 0 && <small>{assetText('出现场次 ·')} {scenes.join('、')}</small>}
  </div>
}

function OutfitWriting({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <details className="studio-outfit-writing" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{assetText('提示词')}</summary>
    {open && <div className="studio-writing">{children}</div>}
  </details>
}

export function StudioBody({ asset, references, linkedCount, reviewModel, imageEditor, writing, settings, prompts, warnings, outfitPreview }: {
  asset: DramaAsset
  references: BatchReferenceProps
  linkedCount: number
  reviewModel?: string
  imageEditor?: ReactNode
  writing: ReactNode
  settings: ReactNode
  prompts: ReactNode
  warnings: ReactNode
  outfitPreview?: ReactNode
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const [reading, setReading] = useState(false)
  const character = asset.category === 'character'
  const review = reviewModel !== undefined
  return <div className="drama-batch-body studio-body" role={character ? 'group' : undefined}
    aria-label={character ? assetText('角色原型 · ') + asset.name : undefined}>
    <div className="studio-reference">
      {character ? <CharacterReferenceStage key={asset.id} {...references} asset={asset} linkedCount={linkedCount}
        review={review} outfitHost={review ? null : host} /> : <AssetContext asset={asset} doc={references.doc}
          mediaKey={references.currentVersion} editing={!!references.overrides[asset.id]?.ownVersion} />}
    </div>
    <div className="studio-controls" key={review ? 'review' : 'setup'}>
      {!review && <PendingCardPrompt assetId={asset.id} />}
      {imageEditor}
      {character && !review && <div className="studio-outfit" ref={setHost} />}
      {!character && !review && references.directionHint && <div className="studio-outfit studio-description">
        <h3>{assetText('画面要求')} <small>{references.directionHint}</small></h3>
        <textarea aria-label={assetText('画面要求 · ') + asset.name} disabled={references.disabled}
          placeholder={asset.category === 'scene' ? assetText('用一句话描述场景，例如“落日下的山间庭院”') : assetText('用一句话描述道具，例如“磨损的棕色皮箱”')}
          value={references.outfitNotes[asset.id] ?? ''} onChange={event => references.onOutfitNoteChange(asset.id, event.target.value)} />
      </div>}
      {review ? <>
        <div className="studio-preview">{prompts}</div>
        <details className="studio-review-settings">
          <summary>{assetText('本次设置 ·')} {reviewModel}</summary>
          <div className="studio-writing">{writing}</div>
          {settings}
        </details>
      </> : outfitPreview ? <>
        <OutfitWriting>{writing}{outfitPreview}</OutfitWriting>
        {settings}
      </> : <>
        <div className="studio-writing">{!imageEditor && <h3>{assetText('提示词')}
          {(asset.prompt.trim() || asset.sourcePrompt.trim() || references.doc.preparedImageWritingBySkill?.[asset.id]) &&
            <button className="studio-prompt-sources" type="button" aria-haspopup="dialog" onClick={() => setReading(true)}>{assetText('查看提示词来源')}</button>}
        </h3>}{writing}{prompts}</div>
        {reading && <AssetPromptReader asset={asset} doc={references.doc} close={() => setReading(false)} />}
        {settings}
      </>}
      {warnings}
    </div>
  </div>
}

export function StudioOrder({ asset, byId, plan, imagesPerAsset, mixedModes }: {
  asset: DramaAsset
  byId: ReadonlyMap<string, DramaAsset>
  plan: DramaGenerationPlan
  imagesPerAsset?: number
  mixedModes: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const ids = plan.waves.flat()
  const hasTarget = ids.includes(asset.id)
  const extra = ids.length - Number(hasTarget)
  const kind = asset.category === 'character' ? assetText('造型') : assetText('素材')
  const summary = plan.pausedIds.length ? plan.pausedIds.length + assetText(' 项待选定底图后制作')
    : !hasTarget ? assetText('目标暂不能生成') : extra ? assetText('目标 1 项，需先制作 ') + extra + assetText(' 项关联') + kind
      : imagesPerAsset ? assetText('预计生成 ') + imagesPerAsset + assetText(' 张') : ''
  return <div className="studio-order">
    <span className="studio-stack"><IconStack2 size={20} aria-hidden /></span>
    <div>
      <strong className="studio-count" aria-live="polite">{assetText('本次')} {ids.length} {assetText('项')}</strong>
      {(extra > 0 || plan.pausedIds.length > 0) && <button type="button" aria-haspopup="dialog"
        onClick={event => {
          const panel = dialog.current
          if (!panel) return
          const view = panel.ownerDocument.defaultView ?? window
          const anchor = event.currentTarget.getBoundingClientRect()
          panel.style.setProperty('--order-left', anchor.left - 48 + 'px')
          panel.style.setProperty('--order-bottom', view.innerHeight - anchor.top + 16 + 'px')
          panel.showModal()
        }}>{assetText('查看顺序')}<IconChevronUp size={14} aria-hidden /></button>}
      {summary && <small className="studio-summary">{summary}</small>}
    </div>
    <dialog ref={dialog} className="studio-order-dialog" aria-label={assetText('制作顺序')}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const box = event.currentTarget.getBoundingClientRect()
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) event.currentTarget.close()
      }}>
      <header><h3>{assetText('制作顺序')}</h3>
        <button type="button" className="studio-close" aria-label={assetText('关闭制作顺序')} onClick={() => dialog.current?.close()}><IconX size={17} /></button>
      </header>
      <ol>{plan.waves.map((wave, i) => <li key={i}>
        <span>{i + 1}</span><div>{wave.map(id => <div key={id}>
          {byId.get(id)?.name ?? id}{id === asset.id && <small>{assetText('目标')}</small>}
        </div>)}</div>
      </li>)}</ol>
      {plan.pausedIds.map(id => <p key={id}>{byId.get(id)?.name ?? id} {assetText('· 待选定底图')}</p>)}
      {mixedModes && <p>{assetText('每项按各自的参考图匹配出图模式。')}</p>}
      {imagesPerAsset && <p>{assetText('每项')} {imagesPerAsset} {assetText('张，预计生成')} {ids.length * imagesPerAsset} {assetText('张')}</p>}
    </dialog>
  </div>
}
