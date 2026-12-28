import { useTranslation } from 'react-i18next'
import { flowLabel, flowSource } from './assetFlowLabels'
import { useDramaDocument } from './dramaPopup'
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconBooks, IconFileText, IconFolder, IconLink, IconPackage, IconPencil, IconRefresh } from '@tabler/icons-react'
import type { NativeCanvasSkill } from '../../../electron/shared/nativeCanvas'
import type { DramaWritingSkillInventory } from '../../../electron/shared/dramaSkill'
import { getDesktopBridge } from '../../desktop/bridge'
import { importNativeCanvasSkill, listNativeCanvasSkills } from '../generationCanvas/agent/nativeCanvasClient'
import { StudioPickerRow } from './StudioPickerRow'
import { PromptReadiness, WritingSkillCards, type WritingSkillCard } from './WritingSkillCards'
import { WritingSkillList, type WritingSkillChoice } from './WritingSkillList'
import { templateSource } from './assetPromptSources'

export const followProject = 'project:default'
export const followAnalysis = 'analysis:rules'
type Props = {
  projectId: string
  value: string
  onChange: (id: string) => void
  disabled?: boolean
  label?: string
  compact?: boolean
  inlineCards?: boolean
  studio?: boolean
  dossier?: boolean
  onSkillName?: (name: string) => void
  onSelectionUnavailable?: (missing: boolean) => void
  projectDefault?: string
  draftRuleName?: string
  existingPromptOption?: { value: string; label: string }
  imagePromptOption?: { value: string; label: string }
  savedSources?: ReturnType<typeof import('./assetPromptSources').assetPromptSources>
  onInventoryDefault?: (id: string) => void
  onImportingChange?: (pending: boolean) => void
}
const isWritingOption = (skill: NativeCanvasSkill) => skill.source === 'user' && skill.name !== 'drama-master-table'
const sourceNames = { zip: 'ZIP', skill: '.skill', markdown: 'Markdown', json: 'JSON' }
const failure = (e: unknown) => e instanceof Error ? e.message : String(e)
export const writingSkillsChanged = 'oxlyc-drama-writing-skills-changed'

export function PromptSkillPicker({ projectId, value, onChange, disabled, projectDefault, draftRuleName, savedSources, dossier, onSkillName,
  label = flowLabel('提示词 Skill'), compact, inlineCards, studio, existingPromptOption, imagePromptOption, onInventoryDefault, onImportingChange, onSelectionUnavailable }: Props) {
  useTranslation()
  const doc = useDramaDocument()
  const [installed, setInstalled] = useState<NativeCanvasSkill[]>([])
  const [catalog, setCatalog] = useState<DramaWritingSkillInventory>()
  const [error, setError] = useState('')
  const [importing, setImporting] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const sequence = useRef(0)
  const managing = useRef(false)
  const defaultUpdated = useRef(onInventoryDefault)
  defaultUpdated.current = onInventoryDefault

  const reload = useCallback(async () => {
    const request = ++sequence.current
    const api = getDesktopBridge()?.dramaAssets
    const [directory, skills] = await Promise.allSettled([
      Promise.resolve().then(() => {
        if (!api?.listWritingSkills) throw new Error(flowLabel('桌面端写词目录不可用'))
        return api.listWritingSkills(projectId)
      }),
      Promise.resolve().then(listNativeCanvasSkills),
    ])
    if (request !== sequence.current) return
    if (directory.status === 'fulfilled') {
      setCatalog(directory.value)
      defaultUpdated.current?.(directory.value.projectDefault || '')
    }
    if (skills.status === 'fulfilled') setInstalled(skills.value.filter(isWritingOption))
    setError([directory, skills].flatMap(item => item.status === 'rejected' ? [failure(item.reason)] : []).join(flowLabel('；')))
    setLoaded(true)
  }, [projectId])

  useEffect(() => {
    // Invalidate every outstanding request, including later focus refreshes.
    const invalidate = () => { sequence.current += 1 }
    const host = doc.defaultView
    const unsubscribe = getDesktopBridge()?.dramaAssets?.onWritingSkillsChanged?.(reload)
    void reload()
    host?.addEventListener('focus', reload)
    window.addEventListener(writingSkillsChanged, reload)
    return () => {
      invalidate()
      unsubscribe?.()
      host?.removeEventListener('focus', reload)
      window.removeEventListener(writingSkillsChanged, reload)
    }
  }, [reload, doc])

  async function manage(action: 'file' | 'directory' | 'choose-directory') {
    if (managing.current || disabled) return
    managing.current = true
    setImporting(true)
    onImportingChange?.(true)
    setError('')
    try {
      if (action === 'choose-directory') {
        const api = getDesktopBridge()?.dramaAssets
        if (!api) throw new Error(flowLabel('桌面端写词目录不可用'))
        const directory = await api.chooseWritingDirectory(projectId)
        if (!directory) return
        setCatalog(directory)
        defaultUpdated.current?.(directory.projectDefault || '')
      } else if (inlineCards || studio) {
        const api = getDesktopBridge()?.dramaAssets
        if (!api) throw new Error(flowLabel('桌面端写词目录不可用'))
        const result = await api.importWritingSkill(projectId, action)
        if (!result) return
        setCatalog(result.inventory)
        defaultUpdated.current?.(result.inventory.projectDefault || '')
        onChange(result.id)
      } else {
        const item = await importNativeCanvasSkill(action)
        if (!item) return
        if (!isWritingOption(item)) throw new Error(flowLabel('这个文件是全场次总表。请选择编写资产提示词的 Skill。'))
        setInstalled(items => [...items.filter(old => old.id !== item.id), item])
        onChange(item.id)
      }
      window.dispatchEvent(new Event(writingSkillsChanged))
    } catch (e) { setError(failure(e)) }
    finally { managing.current = false; setImporting(false); onImportingChange?.(false) }
  }

  async function remove(id: string) {
    if (managing.current || disabled) return false
    managing.current = true
    setImporting(true)
    onImportingChange?.(true)
    setError('')
    try {
      const api = getDesktopBridge()?.dramaAssets
      if (!api) throw new Error(flowLabel('桌面端写词目录不可用'))
      const directory = await api.deleteWritingSkill(projectId, id)
      setCatalog(directory)
      defaultUpdated.current?.(directory.projectDefault || '')
      if (value === id) {
        const fallback = projectDefault === undefined ? '' : followProject
        onChange(dossier ? directory.projectDefault || '' : fallback)
      }
      window.dispatchEvent(new Event(writingSkillsChanged))
      return true
    } catch (e) { setError(failure(e)); return false }
    finally { managing.current = false; setImporting(false); onImportingChange?.(false) }
  }

  const local = catalog?.entries || []
  const visibleInstalled = installed.filter(skill => !catalog?.hiddenInstalledIds?.includes(skill.id))
  const resolved = value === followProject ? projectDefault : value
  const chosenLocal = local.find(row => row.id === resolved)
  const chosenInstalled = visibleInstalled.find(row => row.id === resolved)
  const currentName = chosenLocal?.name || chosenInstalled?.name || savedSources?.sources.get(resolved ?? '') || ''
  useEffect(() => { onSkillName?.(currentName) }, [currentName, onSkillName])
  const inheritedLocal = local.find(row => row.id === projectDefault)
  const inheritedName = !projectDefault ? flowLabel('总表规则') : inheritedLocal ? inheritedLocal.name +
    (inheritedLocal.fileName === inheritedLocal.name ? '' : ' · ' + inheritedLocal.fileName)
    : visibleInstalled.find(s => s.id === projectDefault)?.name || flowLabel('先前选择的 Skill 不可用')
  const missing = value && value !== followProject && value !== followAnalysis && !(value === templateSource && savedSources?.template) && value !== existingPromptOption?.value &&
    value !== imagePromptOption?.value && !chosenLocal && !chosenInstalled
  const unavailable = loaded && (!!missing || (value === followProject && !!projectDefault && !chosenLocal && !chosenInstalled))
  useEffect(() => { onSelectionUnavailable?.(unavailable) }, [onSelectionUnavailable, unavailable])
  const directoryControls = <>
    <div className="drama-prompt-directory">
      {catalog && <small title={catalog.directory}><span className="sr-only">{flowLabel('写词目录 ')}</span>{catalog.directory}</small>}
      <button type="button" disabled={!catalog || disabled || importing} onClick={async () => {
        try {
          setError('')
          const api = getDesktopBridge()?.dramaAssets
          if (!api) throw new Error(flowLabel('桌面端写词目录不可用'))
          await api.openWritingDirectory(projectId)
        } catch (e) { setError(failure(e)) }
      }}><IconFolder size={14} />{flowLabel('打开目录')}</button>
      <button type="button" disabled={disabled || importing} onClick={() => void manage('choose-directory')}>{flowLabel('更换目录')}</button>
      <button type="button" aria-label={flowLabel('刷新写词 Skill')} title={flowLabel('刷新写词 Skill')} disabled={disabled || importing} onClick={() => void reload()}><IconRefresh size={15} /></button>
    </div>
    {!compact && (chosenLocal?.description || chosenInstalled?.description) && <small>{chosenLocal?.description || chosenInstalled?.description}</small>}
  </>
  const directorySkills = local.map(row => ({
    ...row,
    detail: row.fileName !== row.name ? row.fileName : undefined,
    source: (row.sourceType === 'folder' ? flowLabel('文件夹') : sourceNames[row.sourceType]) + (row.fileName !== row.name ? ' · ' + row.fileName : ''),
    icon: row.sourceType === 'folder' ? IconFolder : ['zip','skill'].includes(row.sourceType) ? IconPackage : IconFileText,
  }))
  const librarySkills = visibleInstalled.map(skill => ({ ...skill, source: flowLabel('画布技能库'), icon: IconBooks, shared: true,
    detail: /视频(?:节点|镜头|分镜)/u.test(skill.name) ? flowLabel('视频镜头') : undefined }))
  if (inlineCards || studio) {
    const cards: WritingSkillCard[] = []
    if (imagePromptOption) cards.push({ id: imagePromptOption.value, name: imagePromptOption.label,
      source: flowLabel('直接编辑或再次生成'), description: flowLabel('使用当前图片保存的提示词'), icon: IconFileText, builtIn: true })
    if (savedSources?.template) cards.push({ id: templateSource, name: savedSources.template,
      source: flowLabel('已保存 · 使用模板原文'), description: flowLabel('直接使用资产卡上的模板正文'), icon: IconFileText, builtIn: true })
    if (existingPromptOption && !dossier) cards.push({ id: existingPromptOption.value, name: flowLabel('沿用当前提示词'), ariaLabel: existingPromptOption.label,
      source: flowLabel('跳过写词模型'), description: flowLabel('使用资产提示词，可为本次生图修改原文'), icon: IconPencil, builtIn: true })
    cards.push({ id: '', name: flowLabel('按总表规则写词'), ariaLabel: flowLabel('使用总表默认规则'),
      source: flowLabel('模型按总表规范写词'), description: flowLabel('使用全场次总表自带的写词规范'), icon: IconBooks, builtIn: true })
    if (draftRuleName) cards.push({ id: followAnalysis, name: flowLabel('沿用分析规则'), source: flowSource(draftRuleName),
      description: draftRuleName, icon: IconLink, builtIn: true })
    cards.push(...directorySkills, ...librarySkills)
    for (const [id, name] of savedSources?.sources ?? []) {
      const card = cards.find(item => item.id === id)
      if (card) card.hasPrompt = true
      else if (loaded) cards.push({ id, name, hasPrompt: true, source: flowLabel('本机未安装'), description: flowLabel('可查看并使用已保存的正文'),
        icon: IconFileText, builtIn: true })
    }
    const saved = resolved !== undefined && (savedSources?.sources.has(resolved) || resolved === templateSource)
    const choices = (onCommit?: () => void) => <WritingSkillCards label={label} value={value} cards={cards} onCommit={onCommit}
      onSelect={onChange} onAdd={kind => void manage(kind)} onRemove={remove}
      projectDefault={projectDefault}
      onFollowProject={projectDefault === undefined ? undefined : () => onChange(dossier ? projectDefault : followProject)}
      resetToDefault={dossier}
      followingProject={value === followProject} loaded={loaded} disabled={disabled} busy={importing} missing={unavailable && !saved} error={error}
      directory={<details className="drama-batch-directory"><summary>{flowLabel('Skill 说明与目录')}</summary>{directoryControls}</details>} />
    if (!studio) return choices()
    if (dossier) {
      const available = savedSources?.sources
      const priority = (id: string) => available?.has(id) ? 0 : id === projectDefault ? 1 : 2
      // Rank the full inventory once. Selection alone must not move a row during keyboard navigation.
      cards.sort((a, b) => priority(a.id) - priority(b.id))
      const quick = cards.slice(0, 3)
      const chosen = cards.find(card => card.id === resolved)
      if (chosen && !quick.includes(chosen)) quick.splice(2, 1, chosen)
      for (const card of cards) card.hasPrompt = available?.has(card.id) ?? false
      return <div className="drama-studio-skills">
        <div className="drama-studio-line"><strong>{flowLabel('写词 Skill')}</strong>
          {!!available?.size && <small>{available.size === 1 ? flowLabel('1 个已有提示词') : flowLabel('{0} 个已有提示词', available.size)}</small>}
          <StudioPickerRow label={flowLabel('全部 Skill')} value={flowLabel('选择或导入')} disabled={disabled || importing}>{choices}</StudioPickerRow>
        </div>
        <div className="drama-studio-choices">{quick.map(card => <button type="button" key={card.id}
          aria-pressed={resolved === card.id} disabled={disabled || importing} onClick={() => onChange(card.id)}>
          <strong title={card.name}>{card.name}</strong>{projectDefault === card.id && <small>{flowLabel('默认')}</small>}
          <PromptReadiness saved={!!card.hasPrompt} />
        </button>)}</div>
        {unavailable && <small>{saved ? flowLabel('本机未安装此 Skill，可继续使用已保存的提示词。') : flowLabel('当前 Skill 不可用，请重新选择。')}</small>}
        {error && <small role="alert">{error}</small>}
      </div>
    }
    const name = cards.find(card => card.id === resolved)?.name
    const warning = unavailable ? saved ? flowLabel('本机未安装此 Skill，仍可使用保存的提示词。') : flowLabel('所选写词 Skill 已不可用，请重新选择。') : error
    const badge = importing ? flowLabel('处理中') : unavailable ? saved ? flowLabel('仅原文') : flowLabel('不可用') : error ? flowLabel('查看错误') : saved ? flowLabel('已有提示词') : value === followProject ? flowLabel('项目默认') : undefined
    return <StudioPickerRow label={flowLabel('写词方式')} value={name || (loaded ? flowLabel('选择写词方式') : flowLabel('正在读取…'))}
      badge={badge} warning={warning} disabled={disabled}>{choices}</StudioPickerRow>
  }
  const rules: WritingSkillChoice[] = []
  if (projectDefault !== undefined) rules.push({ id: followProject, name: flowLabel('跟随项目'), detail: inheritedName, icon: IconLink })
  if (draftRuleName) rules.push({ id: followAnalysis, name: flowLabel('沿用分析规则'), detail: flowSource(draftRuleName), icon: IconLink })
  if (existingPromptOption) rules.push({ id: existingPromptOption.value, name: existingPromptOption.label, icon: IconPencil })
  rules.push({ id: '', name: flowLabel('总表默认规则'), icon: IconBooks })
  if (missing) rules.push({ id: value, name: loaded ? flowLabel('先前选择的 Skill 在本机不可用') : flowLabel('正在读取已选 Skill…'), icon: IconFileText, disabled: true })
  return <div className="drama-prompt-picker">
    <WritingSkillList label={label} value={value} groups={[{ choices: rules }, { name: flowLabel('写词目录'), choices: directorySkills },
      { name: flowLabel('已导入'), choices: librarySkills }]} disabled={!!disabled || importing || !loaded} onChange={onChange} onImport={manage} />
    <details className="drama-batch-directory"><summary>{flowLabel('Skill 说明与目录')}</summary>{directoryControls}</details>
    {error && <small role="alert">{error}</small>}
  </div>
}
