import { useDramaDocument } from './dramaPopup'
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconBooks, IconFileText, IconFolder, IconLink, IconPackage, IconPencil, IconRefresh } from '@tabler/icons-react'
import type { NativeCanvasSkill } from '../../../electron/shared/nativeCanvas'
import type { DramaWritingSkillInventory } from '../../../electron/shared/dramaSkill'
import { getDesktopBridge } from '../../desktop/bridge'
import { importNativeCanvasSkill, listNativeCanvasSkills } from '../generationCanvas/agent/nativeCanvasClient'
import { StudioPickerRow } from './StudioPickerRow'
import { WritingSkillCards, type WritingSkillCard } from './WritingSkillCards'
import { WritingSkillList, type WritingSkillChoice } from './WritingSkillList'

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
  onSelectionUnavailable?: (missing: boolean) => void
  projectDefault?: string
  draftRuleName?: string
  existingPromptOption?: { value: string; label: string }
  imagePromptOption?: { value: string; label: string }
  onInventoryDefault?: (id: string) => void
  onImportingChange?: (pending: boolean) => void
}
const isWritingOption = (skill: NativeCanvasSkill) => skill.source === 'user' && skill.name !== 'drama-master-table'
const sourceNames = { folder: '文件夹', zip: 'ZIP', skill: '.skill', markdown: 'Markdown', json: 'JSON' }
const failure = (e: unknown) => e instanceof Error ? e.message : String(e)
const changedEvent = 'oxlyc-drama-writing-skills-changed'

export function PromptSkillPicker({ projectId, value, onChange, disabled, projectDefault, draftRuleName,
  label = '提示词 Skill', compact, inlineCards, studio, existingPromptOption, imagePromptOption, onInventoryDefault, onImportingChange, onSelectionUnavailable }: Props) {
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
        if (!api?.listWritingSkills) throw new Error('桌面端写词目录不可用')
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
    setError([directory, skills].flatMap(item => item.status === 'rejected' ? [failure(item.reason)] : []).join('；'))
    setLoaded(true)
  }, [projectId])

  useEffect(() => {
    // Invalidate every outstanding request, including later focus refreshes.
    const invalidate = () => { sequence.current += 1 }
    const host = doc.defaultView
    const unsubscribe = getDesktopBridge()?.dramaAssets?.onWritingSkillsChanged?.(reload)
    void reload()
    host?.addEventListener('focus', reload)
    window.addEventListener(changedEvent, reload)
    return () => {
      invalidate()
      unsubscribe?.()
      host?.removeEventListener('focus', reload)
      window.removeEventListener(changedEvent, reload)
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
        if (!api) throw new Error('桌面端写词目录不可用')
        const directory = await api.chooseWritingDirectory(projectId)
        if (!directory) return
        setCatalog(directory)
        defaultUpdated.current?.(directory.projectDefault || '')
      } else if (inlineCards || studio) {
        const api = getDesktopBridge()?.dramaAssets
        if (!api) throw new Error('桌面端写词目录不可用')
        const result = await api.importWritingSkill(projectId, action)
        if (!result) return
        setCatalog(result.inventory)
        defaultUpdated.current?.(result.inventory.projectDefault || '')
        onChange(result.id)
      } else {
        const item = await importNativeCanvasSkill(action)
        if (!item) return
        if (!isWritingOption(item)) throw new Error('这个文件是全场次总表。请选择编写资产提示词的 Skill。')
        setInstalled(items => [...items.filter(old => old.id !== item.id), item])
        onChange(item.id)
      }
      window.dispatchEvent(new Event(changedEvent))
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
      if (!api) throw new Error('桌面端写词目录不可用')
      const directory = await api.deleteWritingSkill(projectId, id)
      setCatalog(directory)
      defaultUpdated.current?.(directory.projectDefault || '')
      if (value === id) onChange(projectDefault === undefined ? '' : followProject)
      window.dispatchEvent(new Event(changedEvent))
      return true
    } catch (e) { setError(failure(e)); return false }
    finally { managing.current = false; setImporting(false); onImportingChange?.(false) }
  }

  const local = catalog?.entries || []
  const visibleInstalled = installed.filter(skill => !catalog?.hiddenInstalledIds?.includes(skill.id))
  const resolved = value === followProject ? projectDefault : value
  const chosenLocal = local.find(row => row.id === resolved)
  const chosenInstalled = visibleInstalled.find(row => row.id === resolved)
  const inheritedLocal = local.find(row => row.id === projectDefault)
  const inheritedName = !projectDefault ? '总表规则' : inheritedLocal ? inheritedLocal.name +
    (inheritedLocal.fileName === inheritedLocal.name ? '' : ' · ' + inheritedLocal.fileName)
    : visibleInstalled.find(s => s.id === projectDefault)?.name || '先前选择的 Skill 不可用'
  const missing = value && value !== followProject && value !== followAnalysis && value !== existingPromptOption?.value &&
    value !== imagePromptOption?.value && !chosenLocal && !chosenInstalled
  const unavailable = loaded && (!!missing || (value === followProject && !!projectDefault && !chosenLocal && !chosenInstalled))
  useEffect(() => { onSelectionUnavailable?.(unavailable) }, [onSelectionUnavailable, unavailable])
  const directoryControls = <>
    <div className="drama-prompt-directory">
      {catalog && <small title={catalog.directory}><span className="sr-only">写词目录 </span>{catalog.directory}</small>}
      <button type="button" disabled={!catalog || disabled || importing} onClick={async () => {
        try {
          setError('')
          const api = getDesktopBridge()?.dramaAssets
          if (!api) throw new Error('桌面端写词目录不可用')
          await api.openWritingDirectory(projectId)
        } catch (e) { setError(failure(e)) }
      }}><IconFolder size={14} />打开目录</button>
      <button type="button" disabled={disabled || importing} onClick={() => void manage('choose-directory')}>更换目录</button>
      <button type="button" aria-label="刷新写词 Skill" title="刷新写词 Skill" disabled={disabled || importing} onClick={() => void reload()}><IconRefresh size={15} /></button>
    </div>
    {!compact && (chosenLocal?.description || chosenInstalled?.description) && <small>{chosenLocal?.description || chosenInstalled?.description}</small>}
  </>
  const directorySkills = local.map(row => ({
    ...row,
    detail: row.fileName !== row.name ? row.fileName : undefined,
    source: sourceNames[row.sourceType] + (row.fileName !== row.name ? ' · ' + row.fileName : ''),
    icon: row.sourceType === 'folder' ? IconFolder : ['zip','skill'].includes(row.sourceType) ? IconPackage : IconFileText,
  }))
  const librarySkills = visibleInstalled.map(skill => ({ ...skill, source: '画布技能库', icon: IconBooks, shared: true,
    detail: /视频(?:节点|镜头|分镜)/u.test(skill.name) ? '视频镜头' : undefined }))
  if (inlineCards || studio) {
    const cards: WritingSkillCard[] = []
    if (imagePromptOption) cards.push({ id: imagePromptOption.value, name: imagePromptOption.label,
      source: '直接编辑或再次生成', description: '使用当前图片保存的提示词', icon: IconFileText, builtIn: true })
    if (existingPromptOption) cards.push({ id: existingPromptOption.value, name: '直接用资产词', ariaLabel: existingPromptOption.label,
      source: '跳过写词模型', description: '使用资产提示词，可为本次生图修改原文', icon: IconPencil, builtIn: true })
    cards.push({ id: '', name: '按总表规则写词', ariaLabel: '使用总表默认规则',
      source: '模型按总表规范写词', description: '使用全场次总表自带的写词规范', icon: IconBooks, builtIn: true })
    if (draftRuleName) cards.push({ id: followAnalysis, name: '沿用分析规则', source: draftRuleName,
      description: draftRuleName, icon: IconLink, builtIn: true })
    cards.push(...directorySkills, ...librarySkills)
    const choices = (onCommit?: () => void) => <WritingSkillCards label={label} value={value} cards={cards} onCommit={onCommit}
      onSelect={onChange} onAdd={kind => void manage(kind)} onRemove={remove}
      projectDefault={projectDefault}
      onFollowProject={projectDefault === undefined ? undefined : () => onChange(followProject)}
      followingProject={value === followProject} loaded={loaded} disabled={disabled} busy={importing} missing={unavailable} error={error}
      directory={<details className="drama-batch-directory"><summary>Skill 说明与目录</summary>{directoryControls}</details>} />
    if (!studio) return choices()
    const name = cards.find(card => card.id === resolved)?.name
    const warning = unavailable ? '所选写词 Skill 已不可用，请重新选择。' : error
    const badge = importing ? '处理中' : unavailable ? '不可用' : error ? '查看错误' : value === followProject ? '项目默认' : undefined
    return <StudioPickerRow label="写词方式" value={name || (loaded ? '选择写词方式' : '正在读取…')}
      badge={badge} warning={warning} disabled={disabled}>{choices}</StudioPickerRow>
  }
  const rules: WritingSkillChoice[] = []
  if (projectDefault !== undefined) rules.push({ id: followProject, name: '跟随项目', detail: inheritedName, icon: IconLink })
  if (draftRuleName) rules.push({ id: followAnalysis, name: '沿用分析规则', detail: draftRuleName, icon: IconLink })
  if (existingPromptOption) rules.push({ id: existingPromptOption.value, name: existingPromptOption.label, icon: IconPencil })
  rules.push({ id: '', name: '总表默认规则', icon: IconBooks })
  if (missing) rules.push({ id: value, name: loaded ? '先前选择的 Skill 在本机不可用' : '正在读取已选 Skill…', icon: IconFileText, disabled: true })
  return <div className="drama-prompt-picker">
    <WritingSkillList label={label} value={value} groups={[{ choices: rules }, { name: '写词目录', choices: directorySkills },
      { name: '已导入', choices: librarySkills }]} disabled={!!disabled || importing || !loaded} onChange={onChange} onImport={manage} />
    <details className="drama-batch-directory"><summary>Skill 说明与目录</summary>{directoryControls}</details>
    {error && <small role="alert">{error}</small>}
  </div>
}

export function ProjectPromptSkillPicker({ projectId }: { projectId: string }) {
  const [id, setId] = useState('')
  const saving = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const save = async (next: string) => {
    const api = getDesktopBridge()?.dramaAssets
    if (!api || saving.current) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      await api.setWritingDefault(projectId, next)
      setId(next)
      window.dispatchEvent(new Event(changedEvent))
    } catch (e) { setError(failure(e)) }
    finally { saving.current = false; setBusy(false) }
  }
  return <section className="drama-project-skill" aria-label="生图写词设置">
    <PromptSkillPicker projectId={projectId} value={id} label="项目生图写词 Skill" compact disabled={busy}
      onInventoryDefault={next => { if (!saving.current) setId(next) }} onChange={next => void save(next)} />
    {error && <small role="alert">{error}</small>}
  </section>
}
