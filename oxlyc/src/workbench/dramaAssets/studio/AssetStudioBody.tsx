import { assetIssue, assetText } from '../assetText'
import { useCallback, useContext, useLayoutEffect, useRef, useState } from 'react'
import { IconCopy, IconEdit, IconSparkles, IconRefresh } from '@tabler/icons-react'
import { readBackdrop, setBackdrop, studioSubject, type StudioText } from '../../../../electron/shared/drama/studioPrompt'
import { copyTextToClipboard } from '../../../utils/copyTextToClipboard'
import { comfyWorkflowTakesPrompt } from '../../generationCanvas/runner/promptRequirement'
import { existing } from '../assetPromptSources'
import { PromptSkillPicker } from '../PromptSkillPicker'
import { GenerationImageSettings } from '../GenerationImageSettings'
import { useDramaImageParameters } from '../useDramaImageParameters'
import { withFilmAspect } from '../../../../electron/shared/drama/filmTemplate'
import { imagePromptBody } from '../imagePromptBody'
import { cleanDramaErrorText, dramaReferenceCount, dramaReferenceInputs } from '../generation'
import { useActiveDramaGenerationAssets, type LibraryDocument, type LibrarySession } from '../librarySession'
import type { DramaAsset } from '../model'
import type { DramaImageRef } from '../persistence'
import { PalettePicker } from '../palette/PalettePicker'
import { StudioGallery } from './StudioGallery'
import { StudioEditor } from './StudioEditor'
import { saveStudioText, studioRecipe, updateStudioAsset, type StudioGenerationSeed } from './recipe'
import { studioPlan, submitStudio } from './submitStudio'
import { StudioDraftContext, studioReferenceValid, studioSlot, type StudioSelection } from './studioDraft'
import './assetStudio.css'

type Props = {
  asset: DramaAsset; session: LibrarySession; doc: LibraryDocument; stateIndex?: number
  onVisual: () => void; onTurnaround: (id: string, source: DramaImageRef) => void; onAdvanced: (seed: StudioGenerationSeed) => void
}
function Copy({ text, label }: { text: string; label: string }) {
  const [message, setMessage] = useState('')
  return <button type="button" disabled={!text.trim()} aria-label={label} onClick={async event => {
    const ok = await copyTextToClipboard(text, event.currentTarget.ownerDocument).catch(() => false)
    setMessage(ok ? assetText('已复制') : assetText('复制失败'))
    setTimeout(() => setMessage(''), 1800)
  }}>{label === assetText('复制完整提示词') && <IconCopy size={14} aria-hidden />}
    <span className="drama-copy-label" aria-live="polite">
      <span aria-hidden style={{ visibility: message ? 'hidden' : 'visible' }}>{label}</span>
      <span>{message}</span>
    </span>
  </button>
}

export function AssetStudioBody({ asset, session, doc, stateIndex, onVisual, onTurnaround, onAdvanced }: Props) {
  const [projectDefault, setProjectDefault] = useState('')
  const [missing, setMissing] = useState(false)
  const [name, setName] = useState('')
  const drafts = useContext(StudioDraftContext)
  const slot = studioSlot(asset, stateIndex)
  const [restored] = useState(() => drafts?.read(session.projectId, slot))
  const [selection, setSelection] = useState<StudioSelection>(restored?.selection ?? {})
  const { reference } = selection
  const referenceIssue = reference && !studioReferenceValid(session.projectId, asset, doc, reference)
    ? reference.ownVersion ? assetText('原图已变化或不可用，请重新选择') : assetText('本次选择的角色原型图已变化或不可用，请重新选择') : ''
  const [modal, setModal] = useState<{ item: StudioText; ai: boolean }>()
  const [pending, setPending] = useState(false)
  const [message, notify] = useState('')
  const active = useActiveDramaGenerationAssets(session.projectId)
  const sending = useRef(false)
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null)
  const attach = useCallback((node: HTMLElement | null) => setDialog(node?.closest('dialog') ?? null), [])
  const record = doc.generation[asset.id]
  const busy = pending || !!active?.has(asset.id)
  const { item, saved, skill, originalKind, writing: original, profile } = studioRecipe(doc, asset, stateIndex, projectDefault)
  const origin = originalKind === 'manual' ? assetText('手动编辑的提示词') : originalKind === 'imported' ? assetText('导入原文')
    : originalKind === 'derived' ? assetText('造型或状态提示词') : assetText('未记录来源')
  const label = skill === existing.value ? origin : name || item.label
  const local = asset.visualProfile
  const references = reference && !referenceIssue ? { [asset.id]: reference } : undefined
  const base = dramaReferenceInputs(asset, doc.generation, references)[0]?.image
  const count = dramaReferenceCount(asset, doc.generation, references)
  const parameters = useDramaImageParameters([count], false, restored?.parameters.edited, base?.url, [asset],
    restored?.parameters.manual ?? false)
  const { edited, manual } = parameters.draft
  useLayoutEffect(() => {
    drafts?.remember(slot, { projectId: session.projectId, selection, parameters: { edited, manual } })
  }, [drafts, slot, session.projectId, selection, edited, manual])
  const ratio = parameters.frames.overrides.get(asset.id)
  const writing = item.structured && skill === '' && ratio
    ? { ...original, prompt: withFilmAspect(original.prompt, ratio) } : original
  const full = imagePromptBody(writing)
  const { model, imageSettings, aspectPending } = parameters
  const target = model ? { modelKey: model.modelKey || model.value, vendor: model.vendor, label: model.label, parameters: imageSettings } : undefined
  const issue = referenceIssue || assetIssue(studioPlan(session.projectId, doc, asset, writing, references).reason) ||
    (comfyWorkflowTakesPrompt(model?.meta) === false ? assetText('当前工作流不接收提示词，请更换图片模型。')
      : parameters.unsupportedReferences ? assetText('所选模型与当前底图数量不匹配。')
      : !target ? assetText('请选择可用的图片模型。') : aspectPending ? assetText('正在读取底图比例…') : '')
  // A message from the previous attempt must never hide what blocks the current model.
  const status = busy || referenceIssue ? message : issue || message
  async function run(task: () => Promise<void | string>, status = '') {
    if (sending.current) return
    sending.current = true
    setPending(true)
    notify(status)
    try { notify(await task() || '') }
    catch (error) { notify(assetIssue(cleanDramaErrorText(error instanceof Error ? error.message : String(error)))) }
    finally { setPending(false); sending.current = false }
  }
  const edit = (ai: boolean, start: StudioText = { ...item, label }) => setModal({ item: start, ai })
  const selectSkill = (id: string) => void run(() => saveStudioText(session, asset, item.state, id))
  const scenes = new Set(asset.usages.map(u => u.sceneId)).size
  const hasImage = record?.selected || record?.history?.length
  const action = asset.dependencies.some(link => link.editKind === 'wardrobe') ? assetText('生成换装图') : hasImage ? assetText('重新生成') : assetText('生成图片')
  return <div className="drama-studio-grid" ref={attach}>
    <StudioGallery asset={asset} session={session} doc={doc} busy={busy} selection={selection} referenceIssue={referenceIssue}
      onSelection={patch => setSelection(current => ({ ...current, ...patch }))}
      onAdvanced={() => onAdvanced({ id: asset.id, prompt: full, references, imageMeta: parameters.barProps.meta, filmTemplate: item.structured && skill === '' })}
      onTurnaround={onTurnaround} onUsePrompt={text => edit(false, { ...item, label, text, negative: undefined, structured: false })} />
    <div className="drama-studio-right">
      <div className="drama-studio-line">
        <h3>{item.state || asset.variant || asset.name}</h3>
        <button onClick={onVisual}>{local?.palette || local?.noPalette || Object.keys(local?.fields ?? {}).length ? assetText('本项设定') : assetText('跟随全剧')} ›</button>
        <small>{scenes ? assetText('出场 ') + scenes + assetText(' 场') : assetText('未绑定场次')}</small>
      </div>
      <PromptSkillPicker studio dossier projectId={session.projectId} value={skill} existingPromptOption={existing} savedSources={saved}
        projectDefault={projectDefault} onInventoryDefault={setProjectDefault} onSkillName={setName} disabled={busy}
        onSelectionUnavailable={setMissing} onChange={selectSkill} />
      <section className="drama-studio-settings" aria-label={assetText('提示词设置')}>
        <div className="drama-studio-line">
          {asset.category === 'character' && item.structured && !!item.text && <div className="drama-studio-background">{assetText('背景')}
            {(['gray', 'white', 'black'] as const).map((key, i) => <button key={key} disabled={busy} aria-pressed={readBackdrop(item.text) === key}
              onClick={() => void run(() => saveStudioText(session, asset, item.state, skill, { ...item, label, text: setBackdrop(item.text, key) }))}>
              <i style={{ background: key }} />{[assetText('灰'), assetText('白'), assetText('黑')][i]}</button>)}</div>}
          <span className="drama-studio-spacer" />
          <button disabled={busy} onClick={() => edit(false)}><IconEdit size={16} />{assetText('手动编辑')}</button>
          <button disabled={busy || !!referenceIssue} title={referenceIssue || undefined} onClick={() => edit(true)}><IconSparkles size={16} />{full ? assetText('智能体重写') : assetText('智能体写词')}</button>
        </div>
        {item.structured && !!asset.dependencies.length && !local?.palette && <small>{assetText('默认沿用底图配色。选择新配色只影响当前版本。')}</small>}
        {item.structured && <PalettePicker value={asset.dependencies.length ? local?.palette : profile.palette}
          profile={asset.dependencies.length ? local : profile} asset={asset} disabled={busy}
          resetLabel={asset.dependencies.length ? assetText('沿用底图') : local?.palette || local?.noPalette ? assetText('跟随全剧') : assetText('本项不用配色')}
          onChange={palette => void run(() => updateStudioAsset(session, asset, live => ({ ...live,
            visualProfile: { ...live.visualProfile, palette, noPalette: !palette && !live.visualProfile?.palette && !live.visualProfile?.noPalette || undefined },
          })))} />}
      </section>
      <div className="drama-studio-output">
        <GenerationImageSettings parameters={parameters} studio disabled={busy} workspaceDialog={dialog}
          hasReferences={count > 0} hasOutfitImage={false} turnaround={false} />
        <button type="button" className="primary" disabled={busy || !!issue}
          title={issue || assetText('使用当前完整提示词和指定底图生成')}
          onClick={() => target && void run(() => submitStudio(session, doc, asset, writing, target, references), assetText('正在提交图片任务…'))}>
          <IconRefresh size={16} />{active?.has(asset.id) ? assetText('生成中…') : action}
        </button>
      </div>
      {status && <small role="status">{status}</small>}
      <section className="drama-studio-prompt">
        <div className="drama-studio-line">
          <strong>{assetText('提示词')}</strong>
          {skill === existing.value && originalKind ? <small>{origin}</small> : !item.structured && <small>{assetText('纯文本')}</small>}
          {originalKind && skill !== existing.value && <button className="drama-original-prompt" type="button" disabled={busy}
            title={origin} onClick={() => selectSkill(existing.value)}>{assetText('查看原提示词')}</button>}
          <span className="drama-studio-spacer" />
          {item.structured && <Copy label={assetText('仅复制主体')} text={studioSubject(item.text)} />}
          <Copy label={item.structured ? assetText('复制完整提示词') : assetText('复制提示词')} text={full} />
        </div>
        <div className="drama-studio-text" tabIndex={0}>
          {full || <small>{assetText('当前 Skill 暂无提示词。可手动编辑，或让智能体根据剧本写词。')}</small>}
        </div>
      </section>
    </div>
    {modal && <StudioEditor session={session} asset={asset} doc={doc} initial={modal.item} ai={modal.ai} missing={missing} aspectOverride={ratio}
      defaultSkill={projectDefault} target={target} referenceOverrides={references} referenceIssue={referenceIssue} close={() => setModal(undefined)} />}
  </div>
}
