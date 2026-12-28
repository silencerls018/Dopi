import { assetText } from './assetText'
import { useLayoutEffect, useRef, useState } from 'react'
import { IconTrash } from '@tabler/icons-react'
import type { DramaAsset } from './model'
import type { LibraryDocument, LibrarySession } from './librarySession'
import { activeDramaGenerationAssets } from './generation'
import { getDramaGenerationPreviews } from './generationPreviewSession'
import { pendingImageWritings } from './generationPreviewStore'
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

const kinds = { get character() { return assetText('角色') }, get scene() { return assetText('场景') }, get prop() { return assetText('道具') } }

type TaskImpact = { delta: number; checkpoint: boolean; error?: string }

function taskImpact(doc: LibraryDocument, ids: string[]): TaskImpact | undefined {
  if (!pendingImageWritings(doc).length && !doc.generationBatches) return
  try {
    const next = removeLibraryAssets(doc, ids)
    const count = (data: LibraryDocument) => Object.values(data.generationBatches ?? {}).reduce((n, batch) => n + batch.remaining.length, 0)
    const delta = count(doc) - count(next)
    const checkpoint = pendingImageWritings(doc).length > pendingImageWritings(next).length
    return { delta, checkpoint }
  } catch (e) {
    return { delta: 0, checkpoint: false, error: e instanceof Error ? e.message : String(e) }
  }
}

function taskNotice(impact?: TaskImpact) {
  if (!impact) return ''
  if (impact.error) return impact.error
  return (impact.delta ? assetText('将移出 {0} 项待执行的生图任务。', impact.delta) : '')
    + (impact.checkpoint ? assetText('关联的写词预览将清除。') : '')
}

export function LibraryAssetDelete(props: Props) {
  const [open, setOpen] = useState(false)
  const kind = kinds[props.asset.category]
  const label = props.members.length === 1 ? assetText('删除') + kind :
    props.asset.category === 'character' ? assetText('删除造型或角色') : assetText('删除状态或') + kind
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
  const state = asset.category === 'character' ? assetText('造型或状态') : assetText('状态')
  const impact = countLibraryCanvasImpact(projectId, ids)
  const tasks = taskImpact(doc, ids)
  const notice = taskNotice(tasks)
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
      const previews = getDramaGenerationPreviews(projectId)
      let clearRemoved: (() => void) | undefined
      await session.update(current => {
        if (!current || current.library !== original.library) throw Error(assetText('资产库已更新，请重新确认删除范围。'))
        const currentImpact = countLibraryCanvasImpact(projectId, ids)
        const currentTasks = taskImpact(current, ids)
        if (currentImpact.nodes !== impact.nodes || currentImpact.shots !== impact.shots ||
          currentTasks?.delta !== tasks?.delta || currentTasks?.checkpoint !== tasks?.checkpoint || currentTasks?.error !== tasks?.error)
          throw Error(assetText('关联内容已更新，请核对后再确认删除。'))
        const active = activeDramaGenerationAssets(projectId)
        const next = removeLibraryAssets(current, ids, active)
        clearRemoved = previews.prepareRemoval(current, next, ids)
        return next
      })
      clearRemoved?.()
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
    <h3 id="variant-confirm-title">{multiple ? assetText('选择删除范围') : assetText('删除{0}「{1}」？', kind, asset.name)}</h3>
    {multiple && <fieldset disabled={busy || stale}>
      <label><input type="radio" name="removeScope" checked={!whole} onChange={() => setWhole(false)} />
        {assetText('只删除当前{0}「{1}」', state, asset.name)}</label>
      <label><input type="radio" name="removeScope" checked={whole} onChange={() => setWhole(true)} />
        {assetText('删除整个{0}「{1}」及全部 {2} 个{3}', kind, groupName, members.length, state)}</label>
    </fieldset>}
    <p>{assetText('将移除分类中的 {0} 个原节点，并清除 {1} 个分镜中的相关引用。剧本和素材库里的原图会保留。', impact.nodes, impact.shots)}</p>
    {usedAsSource && <p>{assetText('其他状态仍会保留，使用这张图作参考的状态可能需要重新选择参考图。')}</p>}
    {notice && !error && <p>{notice}</p>}
    {edited && <p>{assetText('这些资产上未保存的编辑也会丢失。')}</p>}
    {(error || stale) && <p role="alert">{error || assetText('资产库已更新，请重新确认删除范围。')}</p>}
    <footer>
      <button type="button" disabled={busy} onClick={close}>{assetText('取消')}</button>
      <button type="button" className="variant-confirm-delete" disabled={busy || stale} onClick={() => void confirm()}>{busy ? assetText('正在删除…') : assetText('确认删除')}</button>
    </footer>
  </dialog>
}
