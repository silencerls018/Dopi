import { useEffect, useRef, useState } from 'react'
import { wardrobeEditPrompt } from '../../../electron/shared/drama/wardrobeEdit'
import { getDesktopBridge } from '../../desktop/bridge'
import { useCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { categoryNames, type LibraryDocument, type LibrarySession } from './librarySession'
import { assetNeedsWriting, type DramaAssetCategory, type DramaLibrary } from './model'
import type { PromptProfile, RawProject } from './originalBreakdownMerge'
import { followAnalysis, followProject, PromptSkillPicker } from './PromptSkillPicker'
import { ImagePromptLanguageField } from './ImagePromptLanguageField'
import { applyPromptChangesToLibrary, applyPromptChangesToRaw, generateAssetPromptChanges, promptChangeForCard, type PromptChange, type WritingRules } from './promptRewrite'

export type WritingDraft = {
  raw: RawProject; library: DramaLibrary; skillId?: string; promptSkillId?: string; writing?: WritingRules
  apply: (raw: RawProject) => Promise<void>
}
type Props = {
  session: LibrarySession; doc: LibraryDocument | null; draft?: WritingDraft; onClose: () => void
  settingsOnly?: boolean; initialScene?: string; initialCategory?: DramaAssetCategory | 'all'
}

export function PromptRewritePanel({ session, doc, draft, onClose, settingsOnly, initialScene, initialCategory }: Props) {
  const api = getDesktopBridge()?.dramaAssets
  const projectId = session.projectId
  const canvasId = useProjectCanvasStore(s => s.activeCanvasId)
  const { preferences } = useCanvasAssistantPreferences(projectId, canvasId)
  const [projectDefault, setProjectDefault] = useState('')
  const [language, setLanguage] = useState<LibraryDocument['imagePromptLanguage']>()
  const draftSkill = draft?.writing ? followAnalysis : draft?.promptSkillId
  const [selection, setSelection] = useState(settingsOnly ? '' : draftSkill ?? followProject)
  const [ready, setReady] = useState(false)
  const selectedByUser = useRef(false)
  const [importing, setImporting] = useState(false)
  const [category, setCategory] = useState<DramaAssetCategory | 'all'>(initialCategory || 'all')
  const [scene, setScene] = useState(initialScene || '')
  const library = draft?.library || doc?.library
  const [wanted, setWanted] = useState<Set<string>>(() => new Set(draft?.library.assets.filter(a => !a.archived && assetNeedsWriting(a)).map(a => a.id)))
  const [changed, setChanged] = useState<PromptChange[]>([])
  const [accepted, setAccepted] = useState<Set<string>>(new Set())
  const profile = useRef<PromptProfile | null>(null)
  const ruleSnapshot = useRef<WritingRules | undefined>(undefined)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      if (!api) throw new Error('桌面端写词服务不可用')
      const id = await api.getWritingDefault(projectId) || ''
      if (live) { setProjectDefault(id); setSelection(settingsOnly ? id : draftSkill ?? followProject); setReady(true) }
    })().catch(e => { if (live) setError(String(e)) })
    return () => { live = false; controller.current?.abort() }
  }, [api, projectId, settingsOnly, draftSkill])
  const all = library?.assets.filter(a => !a.archived) || []
  const visible = all.filter(a => (category === 'all' || a.category === category) && (!scene || a.usages.some(u => u.sceneId === scene)))
  const withChanges = new Set(changed.map(c => c.asset.id))
  const remaining = all.filter(a => wanted.has(a.id) && !withChanges.has(a.id))
  const locked = busy || !!changed.length
  const choose = (items: string[], include: boolean) => setWanted(prev => {
    const next = new Set(prev)
    for (const id of items) { if (include) next.add(id); else next.delete(id) }
    return next
  })
  const reset = () => { setChanged([]); setAccepted(new Set()); setError(''); setStatus(''); profile.current = null; ruleSnapshot.current = undefined }
  const write = async () => {
    if (!api || !library || !remaining.length || controller.current) return
    const run = new AbortController()
    controller.current = run
    setBusy(true); setError(''); setStatus('正在读取写词规则…')
    try {
      const promptSkillId = selection === followProject ? await api.getWritingDefault(projectId) || '' : selection
      await generateAssetPromptChanges({ projectId, canvasId, preferences, libraryAssets: library?.assets, skillId: draft?.skillId || doc?.skillSource?.skillId, promptSkillId,
        title: library.title, assets: remaining, signal: run.signal, onStatus: setStatus,
        writing: changed.length ? ruleSnapshot.current : selection === followAnalysis ? draft?.writing : undefined,
        onRules: writing => { ruleSnapshot.current = writing },
        onBatch: (batch, nextProfile) => {
          if (profile.current && JSON.stringify(profile.current) !== JSON.stringify(nextProfile)) {
            throw new Error('项目写词规则已变更。请先采纳已有预览，或放弃预览后按新规则改写。')
          }
          profile.current = nextProfile
          setChanged(prev => [...prev, ...batch])
          setAccepted(prev => new Set([...prev, ...batch.filter(c => c.asset.prompt === c.asset.sourcePrompt).map(c => c.asset.id)]))
        } })
      setStatus('写词完成，请逐项核对。')
    } catch (e) { setError(run.signal.aborted ? '已停止，已完成的改写可继续预览。' : e instanceof Error ? e.message : String(e)); setStatus('') }
    finally { controller.current = null; setBusy(false) }
  }
  const apply = async () => {
    const picked = changed.filter(c => accepted.has(c.asset.id))
    const using = profile.current
    if (!picked.length || !using || !api || busy) return
    setBusy(true); setError('')
    try {
      if (draft) {
        applyPromptChangesToLibrary(draft.library, picked, using)
        await draft.apply(applyPromptChangesToRaw(draft.raw, picked, using))
      } else {
        const current = session.snapshot().document
        if (!current) throw new Error('资产库已关闭')
        applyPromptChangesToLibrary(current.library, picked, using)
        let source = current.skillSource
        if (source) {
          const raw = applyPromptChangesToRaw(source.raw, picked, using)
          const report = await api.renderSkill(projectId, raw, source.script || undefined)
          source = { ...source, raw, ...report }
        }
        await session.update(latest => {
          if (!latest || latest.skillSource !== current.skillSource) throw new Error('校核期间总表已更新，请重新预览。')
          return { ...latest, skillSource: source, library: applyPromptChangesToLibrary(latest.library, picked, using) }
        })
      }
      onClose()
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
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
  const validateDraft = async () => {
    if (!draft || busy) return
    setBusy(true); setError('')
    try { await draft.apply(draft.raw); onClose() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return <section className="drama-sheet" aria-label={settingsOnly ? '项目写词设置' : '批量写提示词'}>
    <header><h2>{settingsOnly ? '项目写词设置' : '批量写提示词'}</h2>
      <button onClick={onClose} disabled={busy && !controller.current}>关闭</button></header>
    <PromptSkillPicker projectId={projectId} value={selection}
      onChange={id => { selectedByUser.current = true; setSelection(id) }} projectDefault={settingsOnly ? undefined : projectDefault}
      label={settingsOnly ? '项目生图写词 Skill' : undefined} onInventoryDefault={id => {
        setProjectDefault(id)
        if (settingsOnly && !selectedByUser.current) setSelection(id)
      }}
      draftRuleName={draft?.writing?.profile.mode === 'builtin' ? '总表内置规范' : draft?.writing?.profile.source}
      disabled={!ready || locked} onImportingChange={setImporting} />
    {settingsOnly ? <>
      {doc && <ImagePromptLanguageField value={language ?? doc.imagePromptLanguage} onChange={setLanguage} disabled={busy} />}
      <p>生图、画布助手和项目 BOT 写新词时会跟随所选 Skill。把带有 SKILL.md 的文件夹、ZIP 或 .skill 文件放进写词目录，列表会自动更新。</p>
      <button className="primary" onClick={() => void saveDefault()} disabled={!ready || importing || busy}>保存项目默认</button>
    </> : <>
      {!changed.length && <><div className="drama-segments">
        <label>资产类别<select value={category} disabled={locked} onChange={e => setCategory(e.target.value as typeof category)}>
          <option value="all">全部类别</option>{Object.entries(categoryNames).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>场次<select disabled={locked} value={scene} onChange={e => setScene(e.target.value)}>
          <option value="">全部场次</option>{library?.scenes.map(s => <option key={s.id} value={s.id}>{s.id} · {s.name}</option>)}
        </select></label></div>
        <div className="drama-segments">
          <button disabled={locked} onClick={() => choose(visible.map(a => a.id), true)}>全选筛选结果</button>
          <button disabled={locked} onClick={() => setWanted(new Set(visible.filter(assetNeedsWriting).map(a => a.id)))}>只选缺词资产</button>
          <button disabled={locked} onClick={() => setWanted(new Set())}>清空选择</button>
        </div>
        <div className="drama-writing-list">{visible.map(a => <label key={a.id} className="drama-check">
          <input type="checkbox" checked={wanted.has(a.id)} disabled={locked} onChange={e => choose([a.id], e.target.checked)} />
          {a.name}{a.prompt !== a.sourcePrompt && ' · 已编辑'}{assetNeedsWriting(a) && ' · 缺词'}
        </label>)}</div></>}
      {!!changed.length && <div className="drama-writing-list">{changed.map(change => <div key={change.asset.id}>
        <label className="drama-check"><input type="checkbox" checked={accepted.has(change.asset.id)} disabled={busy}
          onChange={e => { const ids = new Set(accepted); if (e.target.checked) ids.add(change.asset.id); else ids.delete(change.asset.id); setAccepted(ids) }} />
          采纳 {change.asset.name}{change.asset.prompt !== change.asset.sourcePrompt && ' · 曾编辑'}</label>
        <details open={changed.length === 1}><summary>对比新旧提示词</summary>
          <strong>当前</strong><p>{(wardrobeEditPrompt(change.asset) ?? change.asset.prompt) || '待补写'}</p><strong>候选</strong><p>{promptChangeForCard(change)}</p>
          {change.editPrompt && change.editPrompt !== change.prompt && <><strong>当前参考图编辑词</strong><p>{change.asset.dependencies[0]?.editPrompt}</p>
            <strong>候选参考图编辑词</strong><p>{change.editPrompt}</p></>}
        </details></div>)}</div>}
      {!!remaining.length && <button className="primary" disabled={busy || importing || !ready} onClick={() => void write()}>
        {changed.length ? '继续写剩余' : '为所选资产写词'}（{remaining.length}）</button>}
      {draft && !changed.length && !all.some(assetNeedsWriting) && <button disabled={busy}
        onClick={() => void validateDraft()}>沿用现有提示词并校核</button>}
      {busy && controller.current && <button onClick={() => controller.current?.abort()}>停止写词</button>}
      {!!changed.length && <><button className="primary" disabled={busy || !accepted.size} onClick={() => void apply()}>采纳选中项（{accepted.size}）</button>
        <button disabled={busy} onClick={reset}>放弃预览并重新选择</button></>}
    </>}
    {status && <small role="status">{status}</small>}{error && <p role="alert">{error}</p>}
  </section>
}
