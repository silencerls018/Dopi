import { useEffect, useRef, useState } from 'react'
import { IconAlertCircle, IconCheck, IconTrash, IconWriting, IconX } from '@tabler/icons-react'
import { writingPreviewCards } from '../../../electron/shared/writingPreviewDelivery'
import { getDesktopBridge } from '../../desktop/bridge'
import { categoryNames } from './librarySession'
import { assetNeedsWriting, type DramaAsset } from './model'
import { PromptSkillPicker } from './PromptSkillPicker'
import { ImagePromptLanguageField } from './ImagePromptLanguageField'
import { sceneLabel } from './manualSceneChoice'
import { PromptReviewList } from './PromptReviewList'
import { usePromptRewrite, type PromptRewriteState, type RewriteProps } from './usePromptRewrite'
import './promptRewritePanel.css'

export function BatchWritingEntry({ projectId, disabled, open }: { projectId: string; disabled: boolean; open: () => void }) {
  const [count, setCount] = useState(0)
  useEffect(() => {
    const api = getDesktopBridge()?.dramaAssets
    if (!api?.readWritingPreview) return
    let live = true, revision = -1
    const off = api.onWritingPreviewSaved?.(projectId, event => {
      if (event.scope === 'library' && event.revision >= revision) {
        revision = event.revision
        setCount(event.cards.length)
      }
    })
    // Opening the review rechecks each candidate against the live asset before adoption.
    void api.readWritingPreview(projectId, 'library').then(snapshot => {
      if (live && snapshot.revision >= revision) {
        revision = snapshot.revision
        setCount(writingPreviewCards(snapshot.value).cards.length)
      }
    }).catch(() => { /* The review itself reports storage errors and offers recovery. */ })
    return () => { live = false; off?.() }
  }, [projectId])
  return <button disabled={disabled && !count} onClick={open} aria-label="批量写提示词"
    aria-description={count ? `${count} 项待审核` : undefined} title={count ? '继续审核已写好的提示词' : '批量写提示词'}>
    <IconWriting size={16} aria-hidden="true" /><span>{count ? '提示词' : '批量写提示词'}</span>
    {!!count && <span className="rewrite-pending">{count} 项待审核</span>}
  </button>
}

export function ProjectWritingSettings({ session, doc, onClose }: RewriteProps) {
  const api = getDesktopBridge()?.dramaAssets
  const projectId = session.projectId
  const [projectDefault, setProjectDefault] = useState('')
  const [selection, setSetting] = useState('')
  const [language, setLanguage] = useState<NonNullable<typeof doc>['imagePromptLanguage']>()
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const selectedByUser = useRef(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    if (!api) { setError('桌面端写词服务不可用'); return }
    void api.getWritingDefault(projectId).then(id => {
      if (!live) return
      setProjectDefault(id || '')
      setSetting(id || '')
      setReady(true)
    }).catch(e => { if (live) setError(String(e)) })
    return () => { live = false }
  }, [api, projectId])
  const saveDefault = async () => {
    if (!api || busy) return
    setBusy(true); setError('')
    try {
      if (!language || selectedByUser.current || selection !== projectDefault) await api.setWritingDefault(projectId, selection)
      if (language && language !== (doc?.imagePromptLanguage ?? 'en')) {
        await session.update(current => {
          if (!current) throw new Error('资产库已关闭，请重新打开项目写词设置。')
          return { ...current, imagePromptLanguage: language }
        })
      }
      onClose()
    }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return <section className="drama-sheet drama-writing-sheet" aria-label="项目写词设置">
    <header><h2>项目写词设置</h2><button onClick={onClose} disabled={busy}>关闭</button></header>
    <PromptSkillPicker projectId={projectId} value={selection} label="项目生图写词 Skill"
      onChange={id => { selectedByUser.current = true; setSetting(id) }}
      onInventoryDefault={id => { setProjectDefault(id); if (!selectedByUser.current) setSetting(id) }}
      disabled={!ready || busy} onImportingChange={setImporting} />
    {doc && <ImagePromptLanguageField value={language ?? doc.imagePromptLanguage} onChange={setLanguage} disabled={busy} />}
    <p>生图、画布助手和项目 BOT 写新词时会跟随所选 Skill。把带有 SKILL.md 的文件夹、ZIP 或 .skill 文件放进写词目录，列表会自动更新。</p>
    <button className="primary" onClick={() => void saveDefault()} disabled={!ready || importing || busy}>保存项目默认</button>
    {error && <p role="alert">{error}</p>}
  </section>
}

function WritingError({ state }: { state: PromptRewriteState }) {
  return state.error && <div className="rewrite-error" role="alert">
    <IconAlertCircle size={16} aria-hidden="true" /><span>{state.error}</span>
    {state.closeIssue && <button disabled={state.busy} onClick={state.discardUnsaved}>关闭并放弃未保存的更改</button>}
  </div>
}

function SelectionTools({ state, visible }: { state: PromptRewriteState; visible: DramaAsset[] }) {
  const { wanted, locked } = state
  const inView = visible.filter(asset => wanted.has(asset.id)).length
  const selectedAll = !!visible.length && inView === visible.length
  const hidden = wanted.size - inView
  return <div className="rewrite-selection-tools">
    <button disabled={locked || !visible.length} onClick={() => state.choose(visible.map(asset => asset.id), !selectedAll)}>
      {selectedAll ? '取消当前全选' : '全选筛选结果'}
    </button>
    <button disabled={locked || !visible.some(assetNeedsWriting)} onClick={() => state.chooseMissing(visible)}
      title="仅选中当前筛选结果里缺少提示词的资产">只选缺词资产</button>
    {wanted.size > 0 && <button disabled={locked} onClick={() => state.choose([...wanted], false)}>清空</button>}
    {hidden > 0 && <span className="rewrite-hidden-count">另有 {hidden} 项不在当前列表</span>}
  </div>
}

function WriteButton({ state }: { state: PromptRewriteState }) {
  return <button type="button" className="primary rewrite-start" disabled={!state.canWrite} onClick={() => void state.write()}>
    <IconWriting size={16} aria-hidden="true" />
    {state.review.started ? '继续写剩余' : '开始写词'}（{state.remaining.length}）
  </button>
}

/** Board mode uses the library's existing cards, search, categories and scene filters. */
export function BatchWritingBar({ state, visible }: { state: PromptRewriteState; visible: DramaAsset[] }) {
  return <section className="rewrite-bar" aria-label="批量写提示词">
    <div className="rewrite-bar-controls">
      <div className="rewrite-bar-left">
        <strong>批量写词</strong>
        <SelectionTools state={state} visible={visible} />
      </div>
      <div className="rewrite-bar-actions">
        {state.ready && <PromptSkillPicker studio {...state.pickerProps} />}
        <button type="button" className="rewrite-exit" onClick={() => void state.closePanel()}>
          {state.closeIssue ? '重试保存并关闭' : '退出'}
        </button>
        <WriteButton state={state} />
      </div>
    </div>
    <WritingError state={state} />
  </section>
}

export function PromptReviewSheet({ state }: { state: PromptRewriteState }) {
  const { review, accepted, busy, ready, writing, remaining, closePanel, status } = state
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const count = review.changed.length
  const source = review.writing?.profile
  const skill = source?.mode === 'builtin' ? '总表默认规则' : source?.source
  const closeLabel = state.closeIssue ? '重试保存并关闭' : writing ? '停止并稍后处理' : '稍后处理'
  return <section className="drama-sheet rewrite-sheet" aria-label="提示词审核" data-empty={!count || undefined}>
    <header>
      <span className="rewrite-emblem" aria-hidden="true"><IconWriting size={21} stroke={1.65} /></span>
      <div className="rewrite-heading">
        <h2>{writing ? '正在写提示词' : '提示词审核'}</h2>
        <div className="rewrite-meta">
          <span>{writing ? `已完成 ${count} / ${count + remaining.length} 项` : `${count} 项待审核`}</span>
          {skill && <span title={skill}>{skill}</span>}
        </div>
      </div>
      <button type="button" aria-label="关闭" className="rewrite-close" disabled={busy && !writing}
        onClick={() => void closePanel()} title={closeLabel}><IconX size={19} /></button>
    </header>
    {busy && <div className="rewrite-progress" role="status" title={status}>
      {writing && <progress value={count} max={count + remaining.length} aria-label="写词进度" />}
      <span>{status}</span>
    </div>}
    {count > 0 && <PromptReviewList changes={review.changed} accepted={accepted} disabled={busy || !ready}
      onChange={accepted => state.edit({ accepted })} />}
    <WritingError state={state} />
    <footer className="rewrite-footer">
      {confirmDiscard ? <>
        <span>放弃这 {count} 项新词？原词将保留。</span>
        <button onClick={() => setConfirmDiscard(false)}>取消</button>
        <button className="rewrite-discard-confirm" disabled={busy || !ready} onClick={state.reset}>放弃并重选</button>
      </> : <>
        {!!count && !busy && <button type="button" className="rewrite-discard" disabled={!ready}
          onClick={() => setConfirmDiscard(true)} title="放弃本批新词并重新选择资产"><IconTrash size={15} />放弃本批</button>}
        <div className="rewrite-footer-actions">
          {writing ? <>
            <span className="rewrite-saving">已完成的提示词会保留</span>
            <button onClick={state.stop}>停止写词</button>
          </> : <>
            <button disabled={busy} onClick={() => void closePanel()}>{closeLabel}</button>
            {!!remaining.length && <WriteButton state={state} />}
            <button className="primary" disabled={busy || !ready || !accepted.size} onClick={() => void state.apply()}>
              <IconCheck size={16} />应用选中项（{accepted.size}）
            </button>
          </>}
        </div>
      </>}
    </footer>
  </section>
}

/** Script analysis has no asset board until the user confirms import. */
export function PromptRewritePanel(props: RewriteProps) {
  const state = usePromptRewrite(props)
  if (state.reviewing) return <PromptReviewSheet state={state} />
  const { scene, category } = state.review
  const visible = state.all.filter(a => (category === 'all' || a.category === category) && (!scene || a.usages.some(u => u.sceneId === scene)))
  return <section className="drama-sheet rewrite-sheet rewrite-draft" aria-label="批量写提示词">
    <header><h2>入库前写词</h2><button onClick={() => void state.closePanel()}>{state.closeIssue ? '重试保存并关闭' : '关闭'}</button></header>
    <PromptSkillPicker studio {...state.pickerProps} />
    <div className="drama-segments">
      <label>资产类别<select value={category} disabled={state.locked} onChange={e => state.edit({ category: e.target.value as typeof category })}>
        <option value="all">全部类别</option>{Object.entries(categoryNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>场次<select disabled={state.locked} value={scene} onChange={e => state.edit({ scene: e.target.value })}>
        <option value="">全部场次</option>{props.draft?.library.scenes.map(s => <option key={s.id} value={s.id}>{sceneLabel(s)}</option>)}
      </select></label>
    </div>
    <SelectionTools state={state} visible={visible} />
    <div className="drama-writing-list">{visible.map(a => <label key={a.id} className="drama-check">
      <input type="checkbox" checked={state.wanted.has(a.id)} disabled={state.locked} onChange={e => state.choose([a.id], e.target.checked)} />
      {a.name}{a.prompt !== a.sourcePrompt && ' · 已编辑'}{assetNeedsWriting(a) && ' · 缺词'}
    </label>)}</div>
    <WritingError state={state} />
    <footer className="rewrite-footer">
      {!state.all.some(assetNeedsWriting) && <button disabled={state.locked} onClick={() => void state.validateDraft()}>沿用现有提示词并校核</button>}
      <WriteButton state={state} />
    </footer>
  </section>
}
