import { useEffect, useMemo, useRef, useState } from 'react'
import { IconBox, IconBuildingSkyscraper, IconPhotoPlus, IconUser, IconX } from '@tabler/icons-react'
import { addManualAsset, manualAssetConflict } from '../../../electron/shared/drama/sceneSupplements'
import { DramaAssetGallery } from './DramaAssetGallery'
import { selectDramaImage } from './generation'
import { categoryNames, type LibraryDocument, type LibrarySession } from './librarySession'
import type { DramaAssetCategory, DramaLibrary } from './model'
import { bindDramaImage, importDramaImage } from './persistence'
import './manualAssetPanel.css'

const types = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
const examples = { character: '如 林岚', scene: '如 老车站', prop: '如 黄铜钥匙' }
const emptyLibrary: DramaLibrary = { version: 1, title: '全剧资产', assets: [], scenes: [] }
type Picture = File | { name: string; url: string }
type Props = {
  session: LibrarySession
  doc: LibraryDocument | null
  loadError: string
  initialScene: string
  initialCategory: DramaAssetCategory
  added: (id: string, category: DramaAssetCategory, scenes: string[]) => void
  close: () => void
}

function PicturePreview({ picture, name }: { picture: Picture; name: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    if ('url' in picture) { setUrl(picture.url); return }
    const local = URL.createObjectURL(picture)
    setUrl(local)
    return () => URL.revokeObjectURL(local)
  }, [picture])
  return url && <img src={url} alt="" data-drama-preview-src={url} data-drama-preview-label={name || '资产图片'} />
}

export function ManualAssetPanel({ session, doc, loadError, initialScene, initialCategory, added, close }: Props) {
  const library = doc?.library ?? emptyLibrary
  const [category, setCategory] = useState(initialCategory)
  const [input, setInput] = useState('')
  const [variant, setVariant] = useState('')
  const [prompt, setPrompt] = useState('')
  const [sceneIds, setSceneIds] = useState<string[]>(initialScene ? [initialScene] : [])
  const [query, setQuery] = useState('')
  const [picture, setPicture] = useState<Picture>()
  const [final, setFinal] = useState(true)
  const [picker, setPicker] = useState<HTMLButtonElement>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const subject = input.trim().replace(/^[@＠]\s*/u, '').replace(/\s+/gu, ' ')
  const version = variant.trim()
  const name = version ? subject + '（' + version + '）' : subject
  const conflict = useMemo(() => subject && manualAssetConflict(library, { category, name }), [library, category, name, subject])
  const filter = query.trim().toLowerCase()
  const scenes = filter ? library.scenes.filter(s => (s.id + ' ' + s.name).toLowerCase().includes(filter)) : library.scenes

  function choose(value: Picture) {
    if (!('url' in value) && (value.size > 64 * 1024 * 1024 || !value.size || value.type && !value.type.startsWith('image/'))) {
      setError('请选择不超过 64 MB 的有效图片。')
      return
    }
    setError('')
    setPicture(value)
    setPicker(undefined)
  }

  async function save() {
    if (!subject || conflict || saving.current || loadError || picker) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      const next = addManualAsset(library, { name, category }, sceneIds, prompt)
      const id = next.assetId
      // Keep the file local to the form until confirmation. Publish card and image in one revision.
      const image = picture && ('url' in picture
        ? await bindDramaImage(session.projectId, picture.url, picture.name)
        : await importDramaImage(session.projectId, picture))
      if (image && image.projectId !== session.projectId) throw new Error('图片不属于当前项目，请重新选择。')
      await session.update(current => {
        if (current?.library !== doc?.library) throw new Error('资产库已更新，请核对后重新添加。')
        const generation = { ...current?.generation }
        if (generation[id]) throw new Error('此资产仍有历史图片，请使用其他名称。')
        if (image) generation[id] = final ? selectDramaImage(undefined, image) : { status: 'review', history: [image] }
        return { ...current, version: 1, library: next.library, layout: current?.layout ?? {}, generation }
      })
      added(id, category, sceneIds)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return <section className="drama-manual drama-sheet" aria-label="手动添加资产"
    onKeyDown={event => { if (busy && event.key === 'Escape') event.preventDefault() }}>
    <form className="drama-manual-form" onSubmit={event => { event.preventDefault(); void save() }}
      onChange={() => setError('')}>
      <header>
        <h2>手动添加资产</h2>
        <button type="button" aria-label="关闭添加资产" disabled={busy} onClick={close}><IconX size={17} /></button>
      </header>
      <div className="drama-manual-scroll"><fieldset disabled={busy} className="drama-manual-fields">
        <div className="drama-segments" role="group" aria-label="资产类型">
          {(Object.keys(types) as DramaAssetCategory[]).map(key => {
            const Icon = types[key]
            return <button key={key} type="button" aria-pressed={key === category} onClick={() => {
              if (key !== category) { setCategory(key); setVariant(''); setError('') }
            }}><Icon size={17} aria-hidden="true" />{categoryNames[key]}</button>
          })}
        </div>
        <div className="drama-manual-main">
          <div className="drama-manual-art">
            <button type="button" aria-label={picture ? '更换图片' : '选择图片'} onClick={e => { setError(''); setPicker(e.currentTarget) }}
              onDragOver={e => { e.preventDefault(); e.stopPropagation() }}
              onDrop={e => {
                e.preventDefault(); e.stopPropagation()
                if (e.dataTransfer.files.length === 1 && !busy) choose(e.dataTransfer.files[0])
                else setError('请一次拖入一张图片。')
              }}>
              {picture ? <><PicturePreview picture={picture} name={name} /><span>更换图片</span></>
                : <><IconPhotoPlus size={26} stroke={1.5} aria-hidden="true" />选择图片<small>或拖入本地图片</small></>}
            </button>
            {picture && <button type="button" aria-label="移除图片" title="移除图片" onClick={() => { setPicture(undefined); setError('') }}><IconX size={14} /></button>}
          </div>
          <div className="drama-manual-name">
            <label>资产名称
              <input name="assetName" aria-label="资产名称" value={input} placeholder={examples[category]}
                onChange={e => setInput(e.target.value)} required />
            </label>
            {category !== 'prop' && <label>{category === 'character' ? '造型' : '版本'}
              <input aria-label={category === 'character' ? '造型' : '版本'} value={variant} onChange={e => setVariant(e.target.value)}
                placeholder={category === 'character' ? '选填，如 白色礼服' : '选填，如 雨夜'} />
            </label>}
            {picture ? <label className="drama-check"><input type="checkbox" checked={final} onChange={e => setFinal(e.target.checked)} />设为定稿</label>
              : <small>图片选填，也可以添加后再生成。</small>}
          </div>
        </div>
        <label>生成提示词
          <textarea aria-label="生成提示词" rows={3} value={prompt} onChange={e => setPrompt(e.target.value)}
            placeholder="选填，描述希望画面呈现的细节" />
        </label>
        {!!library.scenes.length && <div className="drama-manual-scenes" role="group" aria-label="出现场次">
          <div>出现场次 <small>{sceneIds.length ? '已选 ' + sceneIds.length + ' 场' : '可多选，留空仅加入全剧资产库'}</small></div>
          {library.scenes.length > 8 && <input type="search" aria-label="搜索出现场次" placeholder="搜索场次编号或名称"
            value={query} onChange={e => setQuery(e.target.value)} />}
          <div className="drama-manual-choices">
            {scenes.map(s => <label className="drama-check" key={s.id} title={s.id + ' · ' + s.name}>
              <input type="checkbox" checked={sceneIds.includes(s.id)} onChange={e => setSceneIds(
                e.target.checked ? [...sceneIds, s.id] : sceneIds.filter(id => id !== s.id))} />
              <span>{s.id} · {s.name}</span>
            </label>)}
            {!scenes.length && <small>没有匹配的场次</small>}
          </div>
        </div>}
      </fieldset></div>
      {(loadError || conflict || error) && <p role="alert">{loadError || conflict || error}
        {loadError && <button type="button" onClick={() => void session.load()}>重新载入</button>}
      </p>}
      <footer>
        <small>{subject && !conflict ? '画布引用　@' + name : ''}</small>
        <button type="button" disabled={busy} onClick={close}>取消</button>
        <button type="submit" className="primary" disabled={busy || !subject || !!conflict || !!loadError}>{busy ? '添加中…' : '确认添加'}</button>
      </footer>
    </form>
    {picker && <DramaAssetGallery projectId={session.projectId} assetName={name || categoryNames[category]} trigger={picker}
      used={new Set()} busy={busy} error={error} onClose={() => { setPicker(undefined); setError('') }}
      onPick={asset => choose({ url: asset.renderUrl, name: asset.name })} onUpload={choose} />}
  </section>
}
