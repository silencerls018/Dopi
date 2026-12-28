import { assetText } from './assetText'
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { promptChangeForCard } from '../../../electron/shared/drama/assetPromptReview'
import { PendingWritingContext } from './usePendingWriting'
import { assetPromptSources } from './assetPromptSources'
import { savedDramaSkillPrompt } from './generationWriting'
import { PromptText } from './DramaWritingPreview'
import { imagePromptBody } from './imagePromptBody'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import { studioRecipe } from './studio/recipe'

/** A read-only view. Looking at an unpublished alternative must never change the generation source. */
export function AssetPromptReader({ doc, asset, close }: { doc: LibraryDocument; asset: DramaAsset; close: () => void }) {
  const { review } = useContext(PendingWritingContext)
  const candidate = review?.changed.find(item => item.asset.id === asset.id)
  const { sources, template, cardId, preferred } = assetPromptSources(doc, asset)
  const modal = useRef<HTMLDialogElement>(null)
  const [selected, setSelected] = useState<string>()
  useLayoutEffect(() => {
    const dialog = modal.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  const options = new Map<string, { label: string; body: string }>()
  const add = (key: string, label: string, body?: string) => {
    if (body?.trim()) options.set(key, { label, body })
  }
  if (candidate) {
    const source = review?.writing?.profile
    add('pending', assetText('待审核 · ') + (source?.mode === 'builtin' ? assetText('总表内置规范') : source?.source || assetText('候选原文')), promptChangeForCard(candidate))
    if (candidate.editPrompt !== candidate.prompt) add('pending-edit', assetText('待审核 · 参考图编辑词'), candidate.editPrompt)
  }
  const origin = template ?? (cardId === undefined ? undefined : sources.get(cardId))
  if (asset.studio || asset.visualProfile || doc.library.visualProfile) {
    const { item, full } = studioRecipe(doc, asset)
    add('dossier', assetText('资产档案 · ') + item.label, full)
  }
  const edited = asset.prompt !== asset.sourcePrompt
  add('current', [assetText('资产卡'), edited ? assetText('已手动编辑') : origin].filter(Boolean).join(' · '), asset.prompt)
  if (edited) add('original', [assetText('原稿'), origin].filter(Boolean).join(' · '), asset.sourcePrompt)
  for (const [index, link] of asset.dependencies.entries()) {
    if (link.editPrompt !== asset.prompt) add('link-' + index, assetText('参考图编辑词 · ') + link.sourceName, link.editPrompt)
  }
  for (const [id, name] of sources) {
    const saved = savedDramaSkillPrompt(doc, asset.id, id)
    if (!saved) continue
    const body = imagePromptBody(saved)
    if (body !== asset.sourcePrompt || cardId !== id) add('saved-' + id, assetText('生图用词 · ') + name, body)
  }
  const first = candidate ? 'pending' : options.has('dossier') ? 'dossier' : preferred !== undefined && sources.has(preferred) &&
    (!asset.writingProfile || doc.preparedImageWriting?.[asset.id]?.promptSkillId === preferred ||
      doc.preparedImageWritingBySkill?.[asset.id]?.[preferred]) ? 'saved-' + preferred : 'current'
  const key = selected && options.has(selected) ? selected : options.has(first) ? first : options.keys().next().value
  const item = key && options.get(key)
  return <dialog ref={modal} className="drama-version-editor drama-card-prompt" aria-label={asset.name + assetText(' · 资产提示词')}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}>
    <header><div><h2 title={asset.name}>{asset.name}</h2>{item && <span title={item.label}>{item.label}</span>}</div></header>
    <div className="drama-version-fields">
      {options.size > 1 && <select aria-label={assetText('查看提示词来源')} value={key} onChange={e => setSelected(e.target.value)}>
        {Array.from(options, ([id, option]) => <option key={id} value={id}>{option.label}</option>)}
      </select>}
      {key?.startsWith('pending') && <small>{assetText('尚未替换资产卡。可在资产库顶部点「查看候选提示词」对比并采纳。')}</small>}
      {item ? <PromptText key={key} label={assetText('提示词')} text={item.body} /> : <p role="status">{assetText('当前没有保存的提示词。')}</p>}
    </div>
    <footer><button type="button" onClick={close}>{assetText('关闭')}</button></footer>
  </dialog>
}
