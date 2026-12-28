import { assetText } from './assetText'
import React from 'react'
import { IconArrowUp, IconBox, IconBuildingSkyscraper, IconPhoto, IconPhotoPlus, IconPlus, IconUser } from '@tabler/icons-react'
import { ManualAssetPanel } from './ManualAssetPanel'
import { LibraryAssetDelete } from './LibraryAssetDelete'
import { DramaAssetGallery } from './DramaAssetGallery'
import { cleanDramaErrorText, dramaGenerationErrorText, recoverDramaGeneration, selectDramaImage, type DramaGenerationRecord } from './generation'
import { dramaCardImage, dramaReservedAssetNames, dramaTurnaroundBase, galleryImageOrder, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { categoryNames, useActiveDramaGenerationAssets, type LibraryDocument, type LibrarySession } from './librarySession'
import { dramaAssetPromptVersions, type DramaAsset } from './model'
import { dramaPromptReadingVersions, inspectDramaPromptText } from '../../../electron/shared/drama/promptLanguage'
import { getDramaStatePromptText } from '../../../electron/shared/drama/statePromptText'
import { imagePromptBody } from './imagePromptBody'
import { AssetPromptLanguages } from './AssetPromptLanguages'
import type { SceneVariantGroup } from './sceneVariants'
import { assetCardPrompt, wardrobeCardInstruction } from '../../../electron/shared/drama/wardrobeEdit'
import { bindDramaImage, type DramaImageRef } from './persistence'
import { appendCandidates, importPictures, type Picture } from './candidateUploads'
import { characterContinuity } from './characterContinuity'
import { DramaPreviewImage } from './DramaPreviewImage'
import { DramaImageChoice, type DramaImageCanvasTarget } from './DramaImageChoice'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { categoryForAsset } from '../assets/categorySource'
import { clearProvisionalChoice, removeDramaCandidate } from './candidateReviewDraft'
import { DramaWritingPreview } from './DramaWritingPreview'
import { CharacterLookbook } from './CharacterLookbook'
import type { CharacterGroup } from './characterLooks'
import { dramaWritingSource, stateGenerationPrompt, type StoredImagePrompt, type VersionPrompt } from './generationWriting'
import { currentImagePrompt } from './imageRegeneration'
import { cardWritingProfile } from './savedGenerationPromptDraft'
import { PendingCardPrompt } from './PendingWritingNotice'
import { AssetPromptReader } from './AssetPromptReader'
import { PromptTextActions } from './PromptTextActions'
import './AssetInspector.css'
import './assetVariantActions.css'
import { studioKey } from '../../../electron/shared/drama/studioPrompt'
import { existing } from './assetPromptSources'

type Props = { managementOnly?: boolean; session: LibrarySession; doc: LibraryDocument; asset: DramaAsset; canvasTarget?: DramaImageCanvasTarget; onLook: (id: string) => void; onScene: (id: string) => void; onGenerate: (id: string, text?: StoredImagePrompt) => void; onTurnaround: (id: string, source: DramaImageRef, text?: VersionPrompt) => void; close: () => void }
const kinds = { get character() { return assetText('人物') }, get scene() { return assetText('场景') }, get prop() { return assetText('道具') } }
const kindIcons = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
const states = { get idle() { return assetText('待制作') }, get running() { return assetText('生成中') }, get ready() { return assetText('已定稿') }, get failed() { return assetText('生成失败') }, get recoverable() { return assetText('待找回') }, get review() { return assetText('待选图') } }
type Editable = 'name' | 'prompt' | 'productionNote'
type Draft = Partial<Record<Editable, { base: string; value: string }>>

function requireLiveAsset(doc: LibraryDocument | null, id: string) {
  const live = doc?.library.assets.find(a => a.id === id && !a.archived)
  if (!doc || !live) throw new Error(assetText('该资产已归档或移除，请重新打开。'))
  return { doc, live }
}

export function AssetInspector(props: Props & { initialScene: string; characterGroup?: CharacterGroup; sceneGroup?: SceneVariantGroup; onRemoved: (remaining?: string) => void }) {
  const [drafts, setDrafts] = React.useState<Record<string, Draft>>({})
  const [adding, setAdding] = React.useState(false)
  const addPanel = React.useRef<HTMLDivElement>(null)
  const returning = React.useRef(false)
  const key = props.session.projectId + '/' + props.asset.id
  const setDraft = (change: React.SetStateAction<Draft>) => setDrafts(all => {
    const next = { ...all }
    const draft = typeof change === 'function' ? change(all[key] ?? {}) : change
    if (Object.keys(draft).length) next[key] = draft
    else delete next[key]
    return next
  })
  const { asset, characterGroup, sceneGroup, doc, onLook, onScene, close, managementOnly } = props
  const KindIcon = kindIcons[asset.category]
  const character = asset.category === 'character'
  const layout = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    if (adding) addPanel.current?.querySelector<HTMLButtonElement>('[data-upload-image]')?.focus()
    else if (returning.current) layout.current?.querySelector<HTMLButtonElement>('.variant-add')?.focus()
    returning.current = adding
  }, [adding])
  const showDetail = (id: string) => {
    onLook(id)
    if (layout.current && layout.current.clientWidth <= 760) requestAnimationFrame(() => {
      const container = layout.current
      const detail = container?.querySelector<HTMLElement>('.inspector-detail')
      if (container && detail) {
        container.scrollTop += detail.getBoundingClientRect().top - container.getBoundingClientRect().top
        detail.querySelector<HTMLElement>('.inspector-back-to-looks')?.focus({ preventScroll: true })
      }
    })
  }
  const sceneIds = [...new Set(asset.usages.map(usage => usage.sceneId))]
  const currentVersion = sceneGroup?.versions.find(version => version.asset.id === asset.id)
  const variantLabel = currentVersion?.label || asset.variant
  const groupName = characterGroup?.name || sceneGroup?.name || asset.subject || asset.name
  const heading = character ? groupName : sceneGroup?.name || asset.name
  const members = characterGroup?.looks.map(row => row.asset) ?? sceneGroup?.versions.map(row => row.asset) ?? [asset]
  const statesTitle = asset.category === 'prop' ? assetText('道具状态') : assetText('场景状态')
  const comparison = sceneGroup && asset.category === 'scene' ? assetText('同地点版本对照') : statesTitle
  if (adding) return <div style={{ display: 'contents' }} ref={addPanel} onKeyDown={event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
      event.preventDefault()
      setAdding(false)
    }
  }}>
    <ManualAssetPanel session={props.session} doc={doc} loadError={props.session.snapshot().error} initialScene={props.initialScene}
      lookOf={asset} lookGroupName={groupName} initialCategory={asset.category}
      close={() => setAdding(false)} added={id => { setAdding(false); showDetail(id) }} />
  </div>
  return <aside className={'drama-inspector drama-sheet' + (character && !managementOnly ? ' has-lookbook' : '')} aria-label={assetText('资产详情')}>
    <header className="inspector-top"><div>
      <span className="inspector-kind"><KindIcon size={15} aria-hidden="true" />{kinds[asset.category]}
        {!character && variantLabel && <span title={variantLabel}>· {variantLabel}</span>}
      </span>
      <h2 title={heading}>{heading}</h2>
      {!character && sceneIds.length > 0 && <div className="inspector-scene-links" aria-label={assetText('出现场次')}>
        <small>{assetText('场次')}</small>{sceneIds.slice(0, 4).map(id =>
          <button key={id} type="button" title={assetText('查看场次 ') + id} onClick={() => onScene(id)}>{id}</button>)}
        {sceneIds.length > 4 && <small>{assetText('共')} {sceneIds.length} {assetText('场')}</small>}
      </div>}
    </div><span className="inspector-manage">
      <LibraryAssetDelete key={key} session={props.session} doc={doc} asset={asset} groupName={groupName} members={members}
        hasDraft={id => !!drafts[props.session.projectId + '/' + id]} removed={props.onRemoved} />
      <button type="button" aria-label={assetText('关闭资产详情')} onClick={close}>{assetText('关闭')}</button>
    </span></header>
    <div className="inspector-layout" ref={layout}>
      {!managementOnly && character && <div className="inspector-lookbook"><CharacterLookbook group={characterGroup} doc={doc} asset={asset} onLook={showDetail} onScene={onScene} onAdd={() => setAdding(true)} /></div>}
      {!managementOnly && !character && <section className="inspector-scene-versions" aria-label={comparison}>
        <div className="variant-heading"><h3>{comparison} <small>{members.length} {assetText('版')}</small></h3>
          <button className="variant-add" type="button" onClick={() => setAdding(true)}><IconPlus size={16} aria-hidden="true" />{assetText('添加')}{statesTitle}</button>
        </div>
        {sceneGroup && <ul>{sceneGroup.versions.map(({ asset: version, label, sceneIds: uses, evidence }) => {
          const { image, label: status } = dramaCardImage(doc.generation[version.id])
          return <li key={version.id} data-current={version.id === asset.id || undefined}>
            <button type="button" aria-pressed={version.id === asset.id} onClick={() => onLook(version.id)}
              data-drama-preview-src={image?.url} data-drama-preview-label={image && version.name + ' · ' + status} data-drama-preview-asset={version.id}>
              {image && <img src={image.url} alt="" loading="lazy" draggable={false} />}
              <strong>{label}</strong>
              <span>{uses.length ? assetText('场次 ') + uses.join('、') : assetText('仅作参考')}</span>
            </button>
            {evidence.map(({ kind, text }) => <p key={text}><small>{kind}</small><span>{text}</span></p>)}
          </li>
        })}</ul>}
      </section>}
      <Inspector key={key} {...props} draft={drafts[key] ?? {}} setDraft={setDraft} />
    </div>
  </aside>
}

function Inspector({ managementOnly, session, doc, asset, canvasTarget, onScene, onGenerate, onTurnaround, draft, setDraft }: Props & {
  draft: Draft; setDraft: React.Dispatch<React.SetStateAction<Draft>>
}) {
  const [picker, setPicker] = React.useState<{ trigger: HTMLButtonElement; reference?: string } | null>(null)
  const [error, setError] = React.useState('')
  const [progress, setProgress] = React.useState('')
  const [uploadNotice, setUploadNotice] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [editingPrompt, setEditingPrompt] = React.useState(Boolean(draft.prompt))
  const [reading, setReading] = React.useState(false)
  const locked = React.useRef(false)
  const run = async (action: () => Promise<void>) => {
    if (locked.current) return
    locked.current = true
    setBusy(true); setError(''); setUploadNotice('')
    try { await action() } catch (ex) { setError(cleanDramaErrorText(ex instanceof Error ? ex.message : String(ex))) }
    finally { locked.current = false; setBusy(false); setProgress('') }
  }
  const record = doc.generation[asset.id]
  const selected = record?.selected
  const home = useProjectCanvasStore(state => state.projectId === session.projectId ?
    state.canvases.find(entry => entry.dramaCategoryLinks?.some(link => link.assetId === asset.id)) : undefined)
  const nodeId = home?.dramaCategoryLinks?.find(link => link.assetId === asset.id)?.nodeId
  const inCategory = (node: { id: string; categoryId?: string }) =>
    node?.id === nodeId && node?.categoryId === categoryForAsset[asset.category]
  const onCurrent = home?.id === canvasTarget?.id
  const onCanvas = useGenerationCanvasStore(state => !!nodeId && onCurrent && state.nodes.some(inCategory))
  const location = home && nodeId && (onCurrent ? onCanvas : home.snapshot.nodes.some(inCategory))
  function locate() {
    if (!location || !home || !nodeId || !canvasTarget) return
    const canvasId = home.id
    const project = useProjectCanvasStore.getState()
    const nodes = canvasId === project.activeCanvasId ? useGenerationCanvasStore.getState().nodes :
      project.canvases.find(entry => entry.id === canvasId)?.snapshot.nodes
    if (project.projectId !== session.projectId || !nodes?.some(inCategory)) {
      setError(assetText('该分类中的节点已移除或移动，请重新选择素材。'))
      return
    }
    canvasTarget.reveal(nodeId, canvasId)
  }
  const wardrobe = wardrobeCardInstruction(asset)
  const dirty = Object.keys(draft).length > 0
  const setField = (field: Editable, value: string) => setDraft(previous => {
    const next = { ...previous }
    const displayed = field === 'prompt' ? wardrobe ?? asset.prompt : asset[field] ?? ''
    if (value === displayed) delete next[field]
    else next[field] = { base: previous[field]?.base ?? displayed, value }
    return next
  })
  const save = () => run(async () => {
    await session.update(latest => {
      const { doc: current, live } = requireLiveAsset(latest, asset.id)
      const patch: Partial<Pick<DramaAsset, Editable>> = {}
      for (const field of ['name', 'prompt', 'productionNote'] as const) {
        const change = draft[field]
        if (!change) continue
        const value = change.value.trim()
        if (!value && field !== 'productionNote') throw new Error(field === 'name' ? assetText('请填写资产名称') : assetText('请填写生成提示词'))
        const currentValue = field === 'prompt' ? assetCardPrompt(live) : live[field] ?? ''
        if (change.base !== currentValue && currentValue !== value) throw new Error(assetText('此字段已有新版本。放弃当前草稿可载入已保存的版本。'))
        patch[field] = value
      }
      const renamed = patch.name && patch.name !== live.name
        ? { referenceAliases: [...new Set([...(live.referenceAliases || []), live.name])].filter(n => n !== patch.name) } : {}
      const updated = { ...live, ...patch, ...renamed }
      if (patch.prompt && live.studio) {
        const state = live.statePrompts?.[0]?.label ?? ''
        const texts = { ...live.studio.texts }
        delete texts[studioKey(state, existing.value)]
        updated.studio = { texts, choices: { ...live.studio.choices, [JSON.stringify(state)]: existing.value } }
      }
      if (patch.prompt && live.dependencies.length === 1 && (live.prompt === live.dependencies[0].editPrompt ||
        !live.dependencies[0].editPrompt || wardrobeCardInstruction(live) !== undefined) &&
        (live.category === 'character' || current.library.supplements?.some(row => row.assetId === live.id && row.lookOfId))) {
        updated.dependencies = live.dependencies.map(dep => ({ ...dep, editPrompt: patch.prompt! }))
      }
      return { ...current, library: { ...current.library, assets: current.library.assets.map(a => a.id === live.id ? updated : a) } }
    })
    setDraft({})
    setEditingPrompt(false)
  })
  const updateRecord = (change: (current: DramaGenerationRecord, live: DramaAsset) => DramaGenerationRecord) =>
    session.update(latest => {
      const { doc: current, live } = requireLiveAsset(latest, asset.id)
      const old = current.generation[asset.id] ?? { status: 'idle', history: [] }
      const next = change(old, live)
      return next === old ? current : { ...current, generation: { ...current.generation, [asset.id]: next } }
    })
  const addImages = (pictures: Picture[]) => run(async () => {
    const external = picker?.reference
    if (external !== undefined && pictures.length !== 1) throw new Error(assetText('此处只能绑定一张参考图，请重新选择。'))
    const { images, error: failed } = await importPictures(session.projectId, pictures, setProgress)
    if (!images.length) throw new Error(failed)
    let added = 0
    await updateRecord((old, live) => {
      if (old.status === 'running' || old.status === 'recoverable') throw new Error(assetText('请先完成或找回当前生成任务'))
      if (external !== undefined) {
        if (!live.dependencies.some(dep => !dep.sourceId && dep.sourceName === external)) throw new Error(assetText('资产参考要求已变更，请重选。'))
        return { ...old, externalReferences: { ...old.externalReferences, [external]: images[0] } }
      }
      const next = appendCandidates(old, images)
      added = next.history.length - (old.history?.length ?? 0)
      return next
    })
    const duplicates = images.length - added
    const notice = assetText('已添加 ') + added + assetText(' 张候选图') + (duplicates ? assetText('，跳过 ') + duplicates + assetText(' 张重复图片') : '')
    if (failed) {
      setError(cleanDramaErrorText(notice + '。' + failed))
      return
    }
    if (external === undefined && (pictures.length > 1 || duplicates)) setUploadNotice(notice)
    setPicker(null)
  })
  const select = (image: DramaImageRef) => run(async () => {
    await updateRecord(old => {
      if (![old.selected, old.provisional, ...(old.history ?? [])].some(candidate =>
        candidate?.projectId === session.projectId && candidate.mediaKey === image.mediaKey)) throw new Error(assetText('该候选图已变更'))
      if (old.status === 'running' || old.status === 'recoverable') throw new Error(assetText('请先完成或找回当前生成任务'))
      return selectDramaImage(old, image)
    })
  })
  const recover = () => run(async () => {
    const before = session.records()[asset.id]
    try {
      await recoverDramaGeneration({ projectId: session.projectId, assets: doc.library.assets, assetId: asset.id,
        readRecords: session.records, onUpdate: session.record, bindImage: bindDramaImage })
    } catch (cause) {
      // A saved recovery error is already displayed beside the recovery button.
      const after = session.records()[asset.id]
      if (after === before || !after?.error) throw cause
    }
  })
  const processing = useActiveDramaGenerationAssets(session.projectId)?.has(asset.id)
  const activeTask = processing || record?.status === 'running' || record?.status === 'recoverable'
  const canRecover = !processing && (record?.status === 'running' || record?.status === 'recoverable') && !!(record.query || record.pendingUrl)
  const picked = dramaCardImage(record).image?.url
  const writing = cardWritingProfile(doc, asset)
  const versions = namedDramaImages(asset.name, record, dramaReservedAssetNames(doc.library.assets))
  const galleryVersions = galleryImageOrder(versions)
  const character = asset.category === 'character'
  const continuity = React.useMemo(() => character ? characterContinuity(asset, doc.library.assets) : [], [asset, character, doc.library.assets])
  const base = character ? dramaTurnaroundBase(record) : undefined
  const selectedEdit = selected && record?.editedPrompts?.[selected.mediaKey]
  const selectedPrompt = selectedEdit && selected ? { assetId: asset.id, mediaKey: selected.mediaKey, ...selectedEdit } : undefined
  const selectedSheet = selected && record?.turnaroundSources?.[selected.mediaKey]
  const generationState = canRecover ? record?.pendingUrl ? assetText('本次待保存') : assetText('本次待查询')
    : record?.runTurnaroundSource && record.status === 'running' ? assetText('正在生成三视图')
    : processing ? assetText('处理中') : record?.provisional && !activeTask && record.status !== 'failed' ? assetText('已暂用') : states[record?.status ?? 'idle']
  const fallbackPrompt = wardrobe ?? asset.prompt
  const promptVersions = draft.prompt ? inspectDramaPromptText(draft.prompt.value) : dramaAssetPromptVersions(asset)
  const promptText = draft.prompt?.value ?? fallbackPrompt
  const title = wardrobe !== undefined ? assetText('换装指令') : character && asset.dependencies.length &&
    asset.prompt === asset.dependencies[0].editPrompt ? assetText('造型变化指令') : assetText('生成提示词')
  return <div className="inspector-detail">
    {!managementOnly && character && <button type="button" className="inspector-back-to-looks" onClick={event => {
      const layout = event.currentTarget.closest<HTMLElement>('.inspector-layout')
      const active = layout?.querySelector<HTMLElement>('.drama-look-select[aria-pressed="true"]')
      active?.focus({ preventScroll: true })
      if (layout && active) layout.scrollTop += active.getBoundingClientRect().top - layout.getBoundingClientRect().top - layout.clientHeight / 3
      else layout?.scrollTo({ top: 0 })
    }}><IconArrowUp size={14} aria-hidden />{assetText('定位当前造型')}</button>}
    {!managementOnly && <PendingCardPrompt assetId={asset.id} />}
    {reading && <AssetPromptReader doc={doc} asset={asset} close={() => setReading(false)} />}
    <section className="inspector-gallery" aria-label={assetText('图片与候选')}>
      <div className="inspector-gallery-bar">
        <div className="inspector-gallery-title">
          <h3>{character ? asset.variant || assetText('当前造型') : assetText('资产图片')}</h3>
          <small className="inspector-image-status" data-status={record?.status ?? 'idle'}>{versions.length ? assetText('已存 {0} 张 · ', versions.length) : ''}{generationState}</small>
        </div>
        <div className="inspector-actions">
          {!managementOnly && (asset.prompt.trim() || doc.preparedImageWriting?.[asset.id] || Object.keys(doc.preparedImageWritingBySkill?.[asset.id] ?? {}).length > 0) &&
            <button type="button" disabled={busy} onClick={() => setReading(true)}>{assetText('查看提示词')}</button>}
          {location && canvasTarget && !asset.archived && <button type="button" data-locate-drama-asset={asset.id}
            disabled={busy || dirty} onClick={locate}>{assetText('定位到')}{assetText(categoryNames[asset.category])}</button>}
          {!managementOnly && <button disabled={busy || activeTask || asset.archived} onClick={event => { setError(''); setPicker({ trigger: event.currentTarget }) }}>
            <IconPhotoPlus size={16} aria-hidden="true" />{assetText('添加候选图')}
          </button>}
          {(!managementOnly || record?.status === 'running') && <button className={!base && !canRecover ? 'primary' : undefined}
            title={dirty ? assetText('请先保存或放弃当前修改') : undefined}
            disabled={busy || dirty || asset.archived || processing || canRecover} onClick={() => {
              const current = currentImagePrompt(asset.id, record)
              onGenerate(asset.id, current && { ...current, fromAssetCard: true })
            }}>
            {processing ? assetText('正在处理') : picked ? assetText('再生成候选图') : record?.status === 'running' ? assetText('继续原任务') : assetText('生成图片')}
          </button>}
          {canRecover && <button className="primary" disabled={busy} onClick={recover}>{assetText('找回任务结果')}</button>}
        </div>
      </div>
      {!managementOnly && !versions.length && !activeTask && !asset.archived && !record?.error && <div className="inspector-gallery-empty">
        <IconPhoto size={26} stroke={1.5} aria-hidden="true" />
        <div><strong>{assetText('暂无候选图')}</strong><p>{assetText('可从当前画布或项目素材中选择图片，也可一次上传多张本地图片。')}</p></div>
      </div>}
      {uploadNotice && <small role="status">{uploadNotice}</small>}
      {!processing && (record?.error || canRecover) && <p className="inspector-task-error" data-recoverable={canRecover} role="status">{dramaGenerationErrorText(record)}</p>}
      {versions.length > 0 && <div className="inspector-history" role="region" aria-label={assetText('图片版本')} tabIndex={-1}>
        {galleryVersions.map(choice => <DramaImageChoice key={choice.image.mediaKey}
          asset={asset} session={session} record={record} canvasTarget={canvasTarget}
          choice={choice} pressed={choice.role === 'selected'} disabled={busy || !!activeTask || asset.archived}
          choose={() => { if (choice.role !== 'selected') void select(choice.image) }}
          onClearProvisional={image => run(() => session.update(latest => clearProvisionalChoice(latest, session.projectId, asset.id, image)))}
          onRemove={image => run(() => session.update(latest => removeDramaCandidate(latest, session.projectId, asset.id, image)))}
          action={choice.role === 'selected' ? assetText('当前定稿') : assetText('选为定稿')}
          managementOnly={managementOnly}
          turnaround={managementOnly ? undefined : { open: source => onTurnaround(asset.id, source, selectedSheet ? selectedPrompt : undefined),
            blockedReason: dirty ? assetText('请先保存或放弃当前修改') : undefined }}
          onUse={text => {
            if (dirty) { setError(assetText('请先保存或放弃资产修改，再开始生成。')); return }
            if (record?.turnaroundSources?.[choice.image.mediaKey]) {
              if (base) onTurnaround(asset.id, base, text)
              else setError(assetText('请先选定角色底图，再生成三视图。'))
            } else onGenerate(asset.id, text)
          }} />)}
      </div>}
      {(activeTask || record?.status === 'failed') && record?.runWriting?.prompt && (
        <DramaWritingPreview title={assetText('本次任务提示词')} items={[{ id: asset.id, name: asset.name,
          prompt: record.runWriting.prompt, negativePrompt: record.runWriting.negativePrompt,
          source: record.runWriting.profile ? dramaWritingSource(record.runWriting) : '' }]} />
      )}
      {picker && <DramaAssetGallery projectId={session.projectId} assetName={asset.name} reference={picker.reference} trigger={picker.trigger}
        used={new Set(picker.reference === undefined ? versions.map(choice => choice.image.url)
          : [record?.externalReferences?.[picker.reference]?.url].filter((url): url is string => !!url))}
        busy={busy} error={error} progress={progress} onClose={() => { setPicker(null); setError('') }}
        onChoose={addImages} />}
    </section>
    {character && <section className="inspector-continuity" aria-label={assetText('角色状态')}>
      <h3>{assetText('状态')}</h3>
      {continuity.length === 0 ? <span>{assetText('无变化')}</span> : <ul>
        {continuity.map(({ label, locations }) => <li key={label}>
          {locations.length > 0 && <div className="inspector-continuity-scenes">
            {locations.map(({ sceneId, fragment }) => <button type="button" key={JSON.stringify([sceneId, fragment])} onClick={() => onScene(sceneId)}>
              <b>{sceneId}</b>{fragment && ' · ' + fragment}
            </button>)}
          </div>}
          <span className="inspector-continuity-description">{label}</span>
        </li>)}
      </ul>}
    </section>}
    <section className="inspector-settings">
      <div className="inspector-edit-row">
        <label className="inspector-name-field">{assetText('资产名称')}<input disabled={busy || asset.archived} value={draft.name?.value ?? asset.name} onChange={e => setField('name', e.target.value)} /></label>
        {!managementOnly && <button type="button" aria-expanded={editingPrompt} onClick={() => setEditingPrompt(value => !value)}>{editingPrompt ? assetText('收起用词') : assetText('编辑用词')}</button>}
      </div>
      {!managementOnly && <AssetPromptLanguages versions={promptVersions} editing={editingPrompt} edit={() => setEditingPrompt(true)} />}
      {!managementOnly && !editingPrompt && promptText && dramaPromptReadingVersions(promptVersions).kind === 'single' &&
        <div className="inspector-prompt-preview">
          <div className="drama-writing-field-heading"><h3>{title}</h3>
            {writing && <small>{writing.mode === 'builtin' ? assetText('总表内置规范') : writing.source}{asset.prompt !== asset.sourcePrompt && assetText(' · 已手动编辑')}</small>}
            <PromptTextActions label={title} text={promptText} />
          </div><p>{promptText}</p>
        </div>}
      {editingPrompt && <div className="inspector-prompt-editor">
        <textarea aria-label={title} disabled={busy || asset.archived} rows={5} value={promptText} onChange={e => setField('prompt', e.target.value)} />
        {writing && <small title={writing.fingerprint}>
          {assetText('写词来源 ·')} {writing.mode === 'builtin' ? assetText('总表内置规范') : writing.source}{asset.prompt !== asset.sourcePrompt && assetText(' · 已手动编辑')}
        </small>}
      </div>}
      <details className="inspector-production-note" open={draft.productionNote ? true : undefined}>
        <summary>{assetText('创作备注')}{asset.productionNote && assetText(' · 已填写')}</summary>
        <textarea aria-label={assetText('创作备注')} disabled={busy || asset.archived} rows={2} placeholder={assetText('仅供记录，不用于生成图片')}
          value={draft.productionNote?.value ?? asset.productionNote ?? ''} onChange={event => setField('productionNote', event.target.value)} />
      </details>
      {dirty && <div className="inspector-actions"><button className="primary" disabled={busy} onClick={save}>{assetText('保存修改')}</button><button disabled={busy} onClick={() => { setDraft({}); setError('') }}>{assetText('放弃草稿')}</button></div>}
    </section>
    {!managementOnly && !!asset.statePrompts?.length && <section className="inspector-state-prompts" aria-label={assetText('分状态成品提示词')}>
      <h3>{assetText('分状态成品提示词')}</h3>
      {asset.statePrompts.map((state, index) => {
        const current = stateGenerationPrompt(asset, state, index === 0)
        const edited = index === 0 && asset.prompt !== asset.sourcePrompt
        const text = getDramaStatePromptText(asset, state, index === 0)
        return <details key={state.label}>
          <summary>{state.label}{edited && assetText(' · 已手动编辑')}</summary>
          <strong>{assetText('提示词')}</strong><p>{imagePromptBody(text)}</p>
          {text.editPrompt && text.editPrompt !== text.prompt && <><strong>{assetText('参考图编辑词')}</strong><p>{text.editPrompt}</p></>}
          <button type="button" disabled={busy || dirty || !!activeTask || asset.archived || !current.prompt.trim()}
            onClick={() => onGenerate(asset.id, current)}>{assetText('用此状态生成')}</button>
        </details>
      })}
    </section>}
    {!!asset.dependencies.length && <details className="inspector-dependencies"><summary>{assetText('制作参考 ·')} {asset.dependencies.length}</summary>
      {asset.dependencies.map(dep => {
        const origin = dep.sourceId ? doc.library.assets.find(a => a.id === dep.sourceId) : undefined
        const ref = dep.sourceId ? doc.generation[dep.sourceId]?.selected : record?.externalReferences?.[dep.sourceName]
        return <div className="inspector-dependency" key={dep.sourceName}>
          {ref && <DramaPreviewImage src={ref.url} label={(origin?.name || dep.sourceName) + assetText(' · 参考图')} assetId={origin?.id} sourceName={origin?.name || dep.sourceName}>
            <img src={ref.url} alt={ref.name} loading="lazy" />
          </DramaPreviewImage>}
          <div><strong>{origin?.name || dep.sourceName}</strong><small>{ref ? assetText('参考图已就绪') : assetText('等待参考图')}</small>
            {!dep.sourceId && <button disabled={busy || activeTask || asset.archived} onClick={event => {
              setError('')
              setPicker({ trigger: event.currentTarget, reference: dep.sourceName })
            }}>{ref ? assetText('更换参考图') : assetText('绑定参考图')}</button>}</div>
          {wardrobe === undefined && dep.editPrompt && dep.editPrompt !== fallbackPrompt && <p>{assetText('参考图编辑词 ·')} {dep.editPrompt}</p>}
        </div>
      })}
    </details>}
    {!character && <details className="inspector-usages"><summary>{assetText('出场与状态')}</summary>
      {asset.usages.length === 0 && <p>{asset.scope || assetText('仅作参考')}</p>}
      {asset.usages.map((u, i) => <div className="inspector-usage" key={u.sceneId + '-' + i}>
        <button onClick={() => onScene(u.sceneId)}>{u.sceneName && u.sceneName !== u.sceneId ? u.sceneId + ' · ' + u.sceneName : u.sceneId}</button>
        <p>{[u.fragment, u.roleName, u.fit, u.state].filter(Boolean).join(' · ')}</p>
      </div>)}
      {asset.states.map((state, i) => <p key={i}>{state.label} · {state.scenes.join('、')}</p>)}
    </details>}
    {!picker && error && <p className="inspector-error" role="alert">{error}</p>}
  </div>
}
