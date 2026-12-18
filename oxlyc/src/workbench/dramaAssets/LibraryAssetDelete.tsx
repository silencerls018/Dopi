import { useLayoutEffect, useRef, useState } from 'react'
import { IconTrash } from '@tabler/icons-react'
import type { DramaAsset } from './model'
import type { LibraryDocument, LibrarySession } from './librarySession'
import { activeDramaGenerationAssets } from './generation'
import { getDramaGenerationPreview } from './generationPreviewSession'
import { removeLibraryAssets } from './removeLibraryAssets'
import { countLibraryCanvasImpact, removeLibraryCanvasAssets } from './removeLibraryCanvasAssets'

type Props = {
  session: LibrarySession
  doc: LibraryDocument
  asset: DramaAsset
  groupName: string
  members: DramaAsset[]
  hasDraft: (id: string) => boolean
  removed: (remaining?: string) => void
}

const kinds = { character: '角色', scene: '场景', prop: '道具' }

function taskImpact(doc: LibraryDocument, ids: string[]) {
  if (!doc.pendingImageWriting && !doc.generationBatches) return
  try {
    const next = removeLibraryAssets(doc, ids)
    const count = (data: LibraryDocument) => Object.values(data.generationBatches ?? {}).reduce((n, batch) => n + batch.remaining.length, 0)
    const delta = count(doc) - count(next)
    const checkpoint = doc.pendingImageWriting && !next.pendingImageWriting
    return (delta ? '将移出 ' + delta + ' 项待执行的生图任务。' : '') + (checkpoint ? '关联的写词预览将清除。' : '')
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

export function LibraryAssetDelete(props: Props) {
  const [open, setOpen] = useState(false)
  const kind = kinds[props.asset.category]
  const label = props.members.length === 1 ? '删除' + kind :
    props.asset.category === 'character' ? '删除造型或角色' : '删除状态或' + kind
  return <>
    <button className="variant-remove" type="button" onClick={() => setOpen(true)}>
      <IconTrash size={16} aria-hidden="true" />{label}
    </button>
    {open && <ConfirmDelete {...props} close={() => setOpen(false)} />}
  </>
}

function ConfirmDelete({ session, doc, asset, groupName, members, hasDraft, removed, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [original] = useState(doc)
  const [whole, setWhole] = useState(false)
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const [error, setError] = useState('')
  const projectId = session.projectId
  const multiple = members.length > 1
  const ids = (whole ? members : [asset]).map(item => item.id)
  const kind = kinds[asset.category]
  const state = asset.category === 'character' ? '造型或状态' : '状态'
  const impact = countLibraryCanvasImpact(projectId, ids)
  const tasks = taskImpact(doc, ids)
  const edited = ids.some(hasDraft)
  const stale = doc.library !== original.library
  const usedAsSource = doc.library.assets.some(item => !item.archived && !ids.includes(item.id) &&
    item.dependencies.some(dep => !!dep.sourceId && ids.includes(dep.sourceId)))
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    el.querySelector<HTMLButtonElement>('footer button')?.focus()
    return () => el.close()
  }, [])
  async function confirm() {
    if (saving.current || stale) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const preview = getDramaGenerationPreview(projectId)
      let writing = preview.snapshot()
      let invalidatePreview = false
      await session.update(current => {
        if (!current || current.library !== original.library) throw Error('资产库已更新，请重新确认删除范围。')
        writing = preview.snapshot()
        const currentImpact = countLibraryCanvasImpact(projectId, ids)
        if (currentImpact.nodes !== impact.nodes || currentImpact.shots !== impact.shots || taskImpact(current, ids) !== tasks)
          throw Error('关联内容已更新，请核对后再确认删除。')
        const active = activeDramaGenerationAssets(projectId)
        const next = removeLibraryAssets(current, ids, active)
        const context = writing.context
        invalidatePreview = !!current.pendingImageWriting && !next.pendingImageWriting ||
          !!context && ids.some(id => context.ids.includes(id) || context.initialIds.includes(id))
        if (invalidatePreview && writing.status === 'running') throw Error('请等待关联资产写词完成后再删除。')
        return next
      })
      if (invalidatePreview && preview.snapshot().context === writing.context) preview.clear()
      removeLibraryCanvasAssets(projectId, ids)
      removed(members.find(item => !ids.includes(item.id))?.id)
    } catch (cause) {
      saving.current = false
      setBusy(false)
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return <dialog className="variant-confirm" ref={dialog} aria-labelledby="variant-confirm-title"
    onCancel={event => { event.preventDefault(); if (!saving.current) close() }}>
    <h3 id="variant-confirm-title">{multiple ? '选择删除范围' : '删除' + kind + '「' + asset.name + '」？'}</h3>
    {multiple && <fieldset disabled={busy || stale}>
      <label><input type="radio" name="removeScope" checked={!whole} onChange={() => setWhole(false)} />
        只删除当前{state}「{asset.name}」</label>
      <label><input type="radio" name="removeScope" checked={whole} onChange={() => setWhole(true)} />
        删除整个{kind}「{groupName}」及全部 {members.length} 个{state}</label>
    </fieldset>}
    <p>将移除分类中的 {impact.nodes} 个原节点，并清除 {impact.shots} 个分镜中的相关引用。剧本和素材库里的原图会保留。</p>
    {usedAsSource && <p>其他状态仍会保留，使用这张图作参考的状态可能需要重新选择参考图。</p>}
    {tasks && !error && <p>{tasks}</p>}
    {edited && <p>这些资产上未保存的编辑也会丢失。</p>}
    {(error || stale) && <p role="alert">{error || '资产库已更新，请重新确认删除范围。'}</p>}
    <footer>
      <button type="button" disabled={busy} onClick={close}>取消</button>
      <button type="button" className="variant-confirm-delete" disabled={busy || stale} onClick={() => void confirm()}>{busy ? '正在删除…' : '确认删除'}</button>
    </footer>
  </dialog>
}
