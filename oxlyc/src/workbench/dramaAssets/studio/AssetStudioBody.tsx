import { useCallback, useRef, useState } from 'react'
import { IconCopy, IconEdit, IconMaximize, IconSparkles, IconRefresh } from '@tabler/icons-react'
import { readBackdrop, setBackdrop, studioSubject, type StudioText } from '../../../../electron/shared/drama/studioPrompt'
import { copyTextToClipboard } from '../../../utils/copyTextToClipboard'
import { comfyWorkflowTakesPrompt } from '../../generationCanvas/runner/promptRequirement'
import { existing } from '../assetPromptSources'
import { followProject, PromptSkillPicker } from '../PromptSkillPicker'
import { GenerationImageSettings } from '../GenerationImageSettings'
import { useDramaImageParameters } from '../useDramaImageParameters'
import { cleanDramaErrorText, dramaReferenceCount, dramaReferenceInputs, type DramaReferenceOverride } from '../generation'
import { useActiveDramaGenerationAssets, type LibraryDocument, type LibrarySession } from '../librarySession'
import type { DramaAsset } from '../model'
import type { DramaImageRef } from '../persistence'
import { PalettePicker } from '../palette/PalettePicker'
import { StudioGallery } from './StudioGallery'
import { StudioEditor } from './StudioEditor'
import { saveStudioText, studioRecipe, updateStudioAsset, type StudioGenerationSeed } from './recipe'
import { studioPlan, submitStudio } from './submitStudio'
import './assetStudio.css'

type Props = {
  asset: DramaAsset; session: LibrarySession; doc: LibraryDocument; stateIndex?: number
  onVisual: () => void; onTurnaround: (id: string, source: DramaImageRef) => void; onAdvanced: (seed: StudioGenerationSeed) => void
}
function Copy({ text, label }: { text: string; label: string }) {
  const [message, setMessage] = useState('')
  return <button type="button" disabled={!text.trim()} onClick={async event => {
    const ok = await copyTextToClipboard(text, event.currentTarget.ownerDocument).catch(() => false)
    setMessage(ok ? '已复制' : '复制失败')
    setTimeout(() => setMessage(''), 1800)
  }}>{label.includes('完整') && <IconCopy size={14} />}{message || label}</button>
}

export function AssetStudioBody({ asset, session, doc, stateIndex, onVisual, onTurnaround, onAdvanced }: Props) {
  const [projectDefault, setProjectDefault] = useState('')
  const [missing, setMissing] = useState(false)
  const [name, setName] = useState('')
  const [reference, setReference] = useState<DramaReferenceOverride>()
  const [modal, setModal] = useState<{ item: StudioText; ai: boolean }>()
  const [expanded, setExpanded] = useState(false)
  const [pending, setPending] = useState(false)
  const [message, notify] = useState('')
  const active = useActiveDramaGenerationAssets(session.projectId)
  const sending = useRef(false)
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  const attach = useCallback((node: HTMLElement | null) => setDialog(node?.closest('dialog') ?? null), [])
  const record = doc.generation[asset.id]
  const busy = pending || !!active?.has(asset.id)
  const { item, saved, skill, writing, profile, full } = studioRecipe(doc, asset, stateIndex, projectDefault)
  const label = name || item.label
  const local = asset.visualProfile
  const references = reference && { [asset.id]: reference }
  const base = dramaReferenceInputs(asset, doc.generation, references)[0]?.image
  const count = dramaReferenceCount(asset, doc.generation, references)
  const parameters = useDramaImageParameters([count], false, undefined, base?.url)
  const { model, imageSettings, aspectPending } = parameters
  const target = model ? { modelKey: model.modelKey || model.value, vendor: model.vendor, label: model.label, parameters: imageSettings } : undefined
  const issue = studioPlan(session.projectId, doc, asset, writing, references).reason ||
    (comfyWorkflowTakesPrompt(model?.meta) === false ? '当前工作流不接收提示词，请更换图片模型。' : '')
  async function run(task: () => Promise<void | string>, status = '') {
    if (sending.current) return
    sending.current = true
    setPending(true)
    notify(status)
    try { notify(await task() || '') }
    catch (error) { notify(cleanDramaErrorText(error instanceof Error ? error.message : String(error))) }
    finally { setPending(false); sending.current = false }
  }
  const edit = (ai: boolean, start: StudioText = { ...item, label }) => setModal({ item: start, ai })
  const scenes = new Set(asset.usages.map(u => u.sceneId)).size
  const hasImage = record?.selected || record?.history?.length
  const action = asset.dependencies.some(link => link.editKind === 'wardrobe') ? '生成换装图' : hasImage ? '重新生成' : '生成图片'
  return <div className="drama-studio-grid" ref={attach}>
    <StudioGallery asset={asset} session={session} doc={doc} busy={busy} reference={reference} setReference={setReference}
      onAdvanced={() => onAdvanced({ id: asset.id, prompt: full, references, imageMeta: parameters.barProps.meta })}
      onTurnaround={onTurnaround} onUsePrompt={text => edit(false, { ...item, label, text, negative: undefined, structured: false })} />
    <div className="drama-studio-right">
      <div className="drama-studio-line">
        <h3>{item.state || asset.variant || asset.name}</h3>
        <button onClick={onVisual}>{local?.palette || local?.noPalette || Object.keys(local?.fields ?? {}).length ? '本项设定' : '跟随全剧'} ›</button>
        <small>{scenes ? '出场 ' + scenes + ' 场' : '未绑定场次'}</small>
      </div>
      <PromptSkillPicker studio dossier projectId={session.projectId} value={skill} existingPromptOption={existing} savedSources={saved}
        projectDefault={projectDefault} onInventoryDefault={setProjectDefault} onSkillName={setName} disabled={busy}
        onSelectionUnavailable={setMissing} onChange={id => void run(() => saveStudioText(session, asset, item.state, id === followProject ? projectDefault : id))} />
      <section className="drama-studio-prompt">
        <div className="drama-studio-line">
          <strong>提示词</strong>
          {!item.structured && <small>纯文本</small>}
          {asset.category === 'character' && item.structured && !!item.text && <div className="drama-studio-background">背景
            {(['gray', 'white', 'black'] as const).map((key, i) => <button key={key} disabled={busy} aria-pressed={readBackdrop(item.text) === key}
              onClick={() => void run(() => saveStudioText(session, asset, item.state, skill, { ...item, label, text: setBackdrop(item.text, key) }))}>
              <i style={{ background: key }} />{['灰', '白', '黑'][i]}</button>)}</div>}
          <span className="drama-studio-spacer" />
          {item.structured && <Copy label="仅复制主体" text={studioSubject(item.text)} />}
          <Copy label={item.structured ? '复制完整提示词' : '复制提示词'} text={full} />
        </div>
        <div className="drama-studio-text" key={JSON.stringify([skill, full])} data-expanded={expanded} tabIndex={0}>
          {full || <small>当前 Skill 暂无提示词。可手动编辑，或让智能体根据剧本写词。</small>}
        </div>
        {item.structured && <PalettePicker value={profile.palette} profile={profile} asset={asset} disabled={busy}
          resetLabel={local?.palette || local?.noPalette ? '跟随全剧' : '本项不用配色'}
          onChange={palette => void run(() => updateStudioAsset(session, asset, live => ({ ...live,
            visualProfile: { ...live.visualProfile, palette, noPalette: !palette && !live.visualProfile?.palette && !live.visualProfile?.noPalette || undefined },
          })))} />}
        <div className="drama-studio-line">
          {full && <button onClick={() => setExpanded(!expanded)}><IconMaximize size={15} />{expanded ? '收起全文' : '展开全文'}</button>}
          <span className="drama-studio-spacer" />
          <button disabled={busy} onClick={() => edit(false)}><IconEdit size={16} />手动编辑</button>
          <button disabled={busy} onClick={() => edit(true)}><IconSparkles size={16} />{full ? '智能体重写' : '智能体写词'}</button>
        </div>
      </section>
      <div className="drama-studio-output">
        <GenerationImageSettings parameters={parameters} studio disabled={busy} workspaceDialog={dialog}
          hasReferences={count > 0} hasOutfitImage={false} turnaround={false} />
        <button type="button" className="primary" disabled={busy || !!issue || !target || aspectPending}
          title={issue || '使用当前完整提示词和指定底图生成'}
          onClick={() => target && void run(() => submitStudio(session, doc, asset, writing, target, references), '正在提交图片任务…')}>
          <IconRefresh size={16} />{active?.has(asset.id) ? '生成中…' : action}
        </button>
      </div>
      {(message || !!issue && !busy) && <small role="status">{message || issue}</small>}
    </div>
    {modal && <StudioEditor session={session} asset={asset} doc={doc} initial={modal.item} ai={modal.ai} missing={missing}
      defaultSkill={projectDefault} target={target} referenceOverrides={references} close={() => setModal(undefined)} />}
  </div>
}
