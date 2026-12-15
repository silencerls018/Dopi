import React from 'react'
import { IconPlus, IconTrash, IconChevronRight, IconPalette, IconRotate, IconArrowBackUp } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import {
  createVideoPromptSectionRule, defaultVideoPromptSectionRules, normalizeVideoPromptTitle, readVideoPromptSectionRules,
  setVideoPromptSectionRules, useVideoPromptSectionRules, videoPromptSectionDarkColor, videoPromptSectionSubtreeIds,
  VIDEO_PROMPT_SECTION_COLORS, type PromptSectionFormat, type VideoPromptSectionRule,
} from '../common/videoPromptSectionPreference'
import './videoPromptSectionsSettings.css'

type Snapshot = { rules: VideoPromptSectionRule[]; selected: string | null; collapsed: Set<string> }

function SectionTitle({ rule, onSelect, onRename }: {
  rule: VideoPromptSectionRule; onSelect: () => void; onRename: (title: string) => boolean
}): JSX.Element {
  const { t } = useTranslation()
  const [draft, setDraft] = React.useState(rule.title)
  const cancelled = React.useRef(false)
  React.useEffect(() => setDraft(rule.title), [rule.title])
  return <input className="prompt-sections__title" value={draft} maxLength={200} data-settings-inline-edit
    aria-label={t('settings.promptSections.rename', { title: rule.title })} onFocus={onSelect}
    onChange={event => setDraft(event.currentTarget.value)}
    onBlur={() => {
      if (cancelled.current) { cancelled.current = false; return }
      if (!onRename(draft.trim())) setDraft(rule.title)
    }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Escape') { event.stopPropagation(); cancelled.current = true; setDraft(rule.title); event.currentTarget.blur() }
      if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
    }} />
}

function AddSection({ parent, depth, onAdd, onCancel }: {
  parent?: VideoPromptSectionRule; depth: number; onAdd: (title: string) => boolean; onCancel: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const [title, setTitle] = React.useState('')
  return <form className="prompt-sections__add-form" style={{ '--section-depth': depth } as React.CSSProperties}
    data-settings-inline-edit onSubmit={event => { event.preventDefault(); onAdd(title.trim()) }}
    onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); onCancel() } }}>
    <label>
      <span>{parent ? t('settings.promptSections.addUnder', { title: parent.title }) : t('settings.promptSections.addRoot')}</span>
      <input autoFocus value={title} maxLength={200} placeholder={t('settings.promptSections.placeholder')}
        onChange={event => setTitle(event.currentTarget.value)}
        onKeyDown={event => { if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault() }} />
    </label>
    <div className="prompt-sections__add-actions">
      <button type="submit" className="prompt-sections__button prompt-sections__button--primary">{t('settings.promptSections.confirmAdd')}</button>
      <button type="button" className="prompt-sections__button" onClick={onCancel}>{t('settings.promptSections.cancel')}</button>
    </div>
  </form>
}

export function VideoPromptSectionsSection(): JSX.Element {
  const { t } = useTranslation()
  const [format, setFormat] = React.useState<PromptSectionFormat>('compact')
  return <section className="prompt-sections" aria-label={t('settings.promptSections.title')}>
    <div className="prompt-sections__format-bar">
      <h2 className="prompt-sections__heading">{t('settings.promptSections.title')}</h2>
      <select className="prompt-sections__button" aria-label={t('settings.promptSections.format')} value={format}
        onChange={event => setFormat(event.currentTarget.value as PromptSectionFormat)}>
        <option value="compact">{t('settings.promptSections.compact')}</option>
        <option value="legacy">{t('settings.promptSections.legacy')}</option>
      </select>
    </div>
    <SectionTree key={format} format={format} />
  </section>
}

function SectionTree({ format }: { format: PromptSectionFormat }): JSX.Element {
  const { t } = useTranslation()
  const rules = useVideoPromptSectionRules(format)
  const [selectedId, setSelectedId] = React.useState<string | null>(() => rules.find(rule => rule.tone === 'lens')?.id ?? rules[0]?.id ?? null)
  const [collapsed, setCollapsed] = React.useState(new Set(['prompt-section-0']))
  const [pending, setPending] = React.useState<{ parentId: string | null } | null>(null)
  const [colorOpen, setColorOpen] = React.useState(false)
  const [history, setHistory] = React.useState<Snapshot[]>([])
  const [message, setMessage] = React.useState<{ key: string; title?: string; count?: number; error?: boolean }>({ key: 'saved' })
  const sectionRef = React.useRef<HTMLDivElement>(null)
  const focusAdded = React.useRef<string | null>(null)
  React.useLayoutEffect(() => {
    if (!focusAdded.current) return
    const node = [...(sectionRef.current?.querySelectorAll<HTMLElement>('[data-section-node]') ?? [])]
      .find(element => element.dataset.sectionNode === focusAdded.current)
    node?.querySelector<HTMLInputElement>('.prompt-sections__title')?.focus()
    focusAdded.current = null
  }, [rules])
  const selected = rules.find(rule => rule.id === selectedId)
  const children = React.useMemo(() => {
    const groups = new Map<string | null, VideoPromptSectionRule[]>()
    for (const rule of rules) groups.set(rule.parentId, [...(groups.get(rule.parentId) ?? []), rule])
    return groups
  }, [rules])

  const save = (next: VideoPromptSectionRule[]) => {
    setHistory(previous => [...previous.slice(-29), { rules: readVideoPromptSectionRules(format), selected: selectedId, collapsed: new Set(collapsed) }])
    setVideoPromptSectionRules(next, format)
  }
  const validateTitle = (title: string, parentId: string | null, id?: string): boolean => {
    if (!title) { setMessage({ key: 'titleRequired', error: true }); return false }
    if (readVideoPromptSectionRules(format).some(rule => rule.id !== id && rule.parentId === parentId && normalizeVideoPromptTitle(rule.title) === normalizeVideoPromptTitle(title))) {
      setMessage({ key: 'duplicate', error: true }); return false
    }
    return true
  }
  const beginAdd = (parentId: string | null) => {
    setPending({ parentId }); setColorOpen(false); setMessage({ key: 'saved' })
    if (parentId) { setSelectedId(parentId); setCollapsed(previous => { const next = new Set(previous); next.delete(parentId); return next }) }
  }
  const add = (title: string): boolean => {
    if (!pending || !validateTitle(title, pending.parentId)) return false
    const current = readVideoPromptSectionRules(format)
    if (pending.parentId && !current.some(rule => rule.id === pending.parentId)) { setPending(null); return false }
    const rule = createVideoPromptSectionRule(title, pending.parentId)
    rule.color = VIDEO_PROMPT_SECTION_COLORS[current.length % VIDEO_PROMPT_SECTION_COLORS.length]
    rule.darkColor = videoPromptSectionDarkColor(rule.color)
    focusAdded.current = rule.id
    save([...current, rule]); setSelectedId(rule.id); setPending(null); setMessage({ key: 'added', title }); return true
  }
  const remove = () => {
    if (!selected) return
    const current = readVideoPromptSectionRules(format)
    const removed = videoPromptSectionSubtreeIds(current, selected.id)
    const next = current.filter(rule => !removed.has(rule.id))
    save(next); setSelectedId(selected.parentId ?? next[0]?.id ?? null); setPending(null); setColorOpen(false)
    setMessage({ key: 'removed', title: selected.title, count: removed.size - 1 })
  }
  const setColor = (color: string) => {
    if (!selected || color === selected.color) return
    save(readVideoPromptSectionRules(format).map(rule => rule.id === selected.id ? { ...rule, color, darkColor: videoPromptSectionDarkColor(color) } : rule))
    setMessage({ key: 'colorChanged', title: selected.title })
  }
  const renderNode = (rule: VideoPromptSectionRule, depth: number): JSX.Element => <div key={rule.id} className="prompt-sections__node" data-section-node={rule.id}>
    <div className="prompt-sections__row" data-selected={selected?.id === rule.id} data-root={depth === 0}
      style={{ '--section-depth': depth, '--section-color-light': rule.color, '--section-color-dark': rule.darkColor } as React.CSSProperties}>
      <button type="button" className="prompt-sections__icon prompt-sections__fold" aria-expanded={!collapsed.has(rule.id)}
        aria-label={t(`settings.promptSections.${collapsed.has(rule.id) ? 'expand' : 'collapse'}`, { title: rule.title })}
        onClick={() => {
          const next = new Set(collapsed)
          if (next.has(rule.id)) next.delete(rule.id)
          else {
            next.add(rule.id)
            const subtree = videoPromptSectionSubtreeIds(rules, rule.id)
            if (selectedId && subtree.has(selectedId)) setSelectedId(rule.id)
            if (pending?.parentId && subtree.has(pending.parentId)) setPending(null)
          }
          setCollapsed(next); setColorOpen(false)
        }}><IconChevronRight size={16} aria-hidden="true" /></button>
      <SectionTitle rule={rule} onSelect={() => { setSelectedId(rule.id); setColorOpen(false) }} onRename={title => {
        if (title === rule.title) return true
        if (!validateTitle(title, rule.parentId, rule.id)) return false
        save(readVideoPromptSectionRules(format).map(item => item.id === rule.id ? { ...item, title } : item))
        setMessage({ key: 'renamed', title }); return true
      }} />
      <button type="button" role="switch" className="prompt-sections__default" aria-checked={!rule.defaultCollapsed}
        aria-label={t('settings.promptSections.defaultExpandedFor', { title: rule.title })}
        title={t(`settings.promptSections.${rule.defaultCollapsed ? 'setDefaultExpanded' : 'setDefaultCollapsed'}`)}
        onClick={() => {
          save(readVideoPromptSectionRules(format).map(item => item.id === rule.id ? { ...item, defaultCollapsed: !item.defaultCollapsed } : item))
          setSelectedId(rule.id); setColorOpen(false); setMessage({ key: rule.defaultCollapsed ? 'nowDefaultExpanded' : 'nowDefaultCollapsed', title: rule.title })
        }}>
        <span className="prompt-sections__default-track" aria-hidden="true" />
        {t(`settings.promptSections.${rule.defaultCollapsed ? 'defaultCollapsed' : 'defaultExpanded'}`)}
      </button>
      <button type="button" className="prompt-sections__icon" aria-label={t('settings.promptSections.addChild', { title: rule.title })}
        onClick={() => beginAdd(rule.id)}><IconPlus size={16} aria-hidden="true" /></button>
    </div>
    {!collapsed.has(rule.id) ? <div className="prompt-sections__children">
      {children.get(rule.id)?.map(child => renderNode(child, depth + 1))}
      {pending?.parentId === rule.id ? <AddSection key={`add-${rule.id}`} parent={rule} depth={depth + 1} onAdd={add} onCancel={() => setPending(null)} /> : null}
    </div> : null}
  </div>

  return <div ref={sectionRef}>
    <div className="prompt-sections__toolbar">
      <button type="button" className="prompt-sections__button prompt-sections__button--primary" onClick={() => beginAdd(null)}><IconPlus size={14} aria-hidden="true" />{t('settings.promptSections.add')}</button>
      <button type="button" className="prompt-sections__button" disabled={!selected} onClick={remove}><IconTrash size={14} aria-hidden="true" />{t('settings.promptSections.remove')}</button>
      <button type="button" className="prompt-sections__button" disabled={!selected} aria-expanded={colorOpen} onClick={() => { setColorOpen(!colorOpen); setPending(null) }}><IconPalette size={14} aria-hidden="true" />{t('settings.promptSections.color')}</button>
      <span className="prompt-sections__spacer" />
      <button type="button" className="prompt-sections__button" onClick={() => {
        save(defaultVideoPromptSectionRules(format)); setSelectedId(format === 'legacy' ? 'prompt-section-8' : 'prompt-section-shots'); setCollapsed(new Set(['prompt-section-0'])); setPending(null); setColorOpen(false); setMessage({ key: 'restored' })
      }}><IconRotate size={14} aria-hidden="true" />{t('settings.promptSections.restore')}</button>
      <button type="button" className="prompt-sections__button" disabled={!history.length} onClick={() => {
        const last = history[history.length - 1]
        if (!last) return
        setVideoPromptSectionRules(last.rules, format); setSelectedId(last.selected); setCollapsed(last.collapsed); setHistory(history.slice(0, -1))
        setPending(null); setColorOpen(false); setMessage({ key: 'undone' })
      }}><IconArrowBackUp size={14} aria-hidden="true" />{t('settings.promptSections.undo')}</button>
    </div>
    {colorOpen && selected ? <div className="prompt-sections__colors" data-settings-inline-edit
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setColorOpen(false) } }}>
      {VIDEO_PROMPT_SECTION_COLORS.map(color => <button key={color} type="button" className="prompt-sections__swatch" aria-label={t('settings.promptSections.colorValue', { color })}
        aria-pressed={selected.color.toLowerCase() === color} style={{ backgroundColor: `light-dark(${color}, ${videoPromptSectionDarkColor(color)})` }} onClick={() => setColor(color)} />)}
      <label className="prompt-sections__custom-color">{t('settings.promptSections.customColor')}
        <input type="color" value={selected.color} onChange={event => setColor(event.currentTarget.value)} />
      </label>
    </div> : null}
    <div className="prompt-sections__tree" aria-label={t('settings.promptSections.list')}>
      {children.get(null)?.map(rule => renderNode(rule, 0))}
      {pending?.parentId === null ? <AddSection key="add-root" depth={0} onAdd={add} onCancel={() => setPending(null)} /> : null}
      {!rules.length && !pending ? <p className="prompt-sections__empty">{t('settings.promptSections.empty')}</p> : null}
    </div>
    <footer className="prompt-sections__footer">
      <span>{selected ? t('settings.promptSections.selected', { title: selected.title }) : t('settings.promptSections.unselected')}</span>
      <span role={message.error ? 'alert' : 'status'}>{t(`settings.promptSections.${message.key}`, { title: message.title, count: message.count })}</span>
    </footer>
  </div>
}
