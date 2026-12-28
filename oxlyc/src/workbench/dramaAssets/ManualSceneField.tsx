import { assetText } from './assetText'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { IconChevronDown, IconList, IconPencil, IconPlus, IconSearch, IconX } from '@tabler/icons-react'
import type { ManualScene } from '../../../electron/shared/drama/manualSceneInput'
import { sceneLabel, type resolveSceneChoice, type SceneChoice } from './manualSceneChoice'
import './manualSceneField.css'

type Props = {
  scenes: readonly ManualScene[]
  episodes: [string, string[]][]
  value: SceneChoice
  selection: ReturnType<typeof resolveSceneChoice>
  onChange: (next: SceneChoice) => void
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/gu, '')

export function ManualSceneField({ scenes, episodes, value, selection, onChange }: Props) {
  const [typing, setTyping] = useState(false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const manual = useRef<HTMLInputElement>(null)
  const id = useId()
  const hand = !scenes.length || typing || !!value.input
  const showing = open && !hand
  const selected = new Set(value.ids)
  const toggle = (ids: string[], remove: boolean) => {
    const next = new Set(selected)
    for (const key of ids) { if (remove) next.delete(key); else next.add(key) }
    onChange({ ...value, ids: [...next], added: value.added.filter(row => next.has(row.id)) })
  }
  const collapse = () => { setOpen(false); setQuery('') }
  const close = () => { collapse(); trigger.current?.focus({ preventScroll: true }) }
  const startTyping = (input = '') => {
    onChange({ ...value, input })
    setTyping(true)
    collapse()
  }
  function addTyped() {
    if (selection.error || !value.input.trim()) return
    onChange({ ids: selection.ids, added: selection.added, input: '' })
    manual.current?.focus()
  }
  useLayoutEffect(() => {
    if (typing) manual.current?.focus()
    if (!showing) return
    const input = search.current!
    input.focus({ preventScroll: true })
    input.closest('.manual-scene-dropdown')?.scrollIntoView({ block: 'nearest' })
    const owner = input.ownerDocument
    const outside = (event: Event) => { if (!event.composedPath().includes(root.current!)) collapse() }
    // Shrinking a centred sheet on pointerdown moves the footer before its click is delivered.
    owner.addEventListener('click', outside, true)
    return () => {
      owner.removeEventListener('click', outside, true)
    }
  }, [showing, typing])
  const term = normalize(query)
  const available = showing ? [...selection.options.values()] : []
  const matches = term ? available.filter(scene => normalize(sceneLabel(scene)).includes(term)) : available
  const label = (key: string) => {
    const scene = selection.options.get(key)
    return scene ? sceneLabel(scene) : key + assetText('（已变更）')
  }
  return <div className="manual-scene-field" ref={root} role="group" aria-label={assetText('所属场次')} onKeyDown={event => {
    if (showing && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }}>
    <div className="manual-scene-label">
      <span>{assetText('所属场次')} <small>{assetText('必填')}</small></span>
      {!!scenes.length && <button type="button" className="manual-scene-mode" onClick={() => {
        if (!hand) startTyping(query)
        else {
          if (selection.error) {
            setQuery(value.input)
            onChange({ ...value, input: '' })
          } else onChange({ ids: selection.ids, added: selection.added, input: '' })
          setTyping(false)
          setOpen(true)
        }
      }}>
        {hand ? <><IconList size={15} />{selection.hint && assetText('加入并')}{assetText('从剧本选择')}</> : <><IconPencil size={15} />{assetText('手动填写')}</>}
      </button>}
    </div>
    {hand ? <>
      <div className="manual-scene-entry">
        <input ref={manual} type="text" data-scene-entry aria-label={assetText('手填场次')} aria-required={!selected.size}
          aria-invalid={!!selection.error} aria-describedby={id + '-hint'} autoComplete="off"
          placeholder={assetText('输入编号或名称，如 2-3 雨夜')} value={value.input}
          onChange={e => onChange({ ...value, input: e.target.value })}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addTyped() }
          }} />
        <button type="button" disabled={!!selection.error || !value.input.trim()} onClick={addTyped}><IconPlus size={15} />{assetText('加入')}</button>
      </div>
      <small id={id + '-hint'} aria-live="polite" data-error={!!selection.error}>
        {selection.error || selection.hint || assetText('填一场可直接保存。需要多场时，逐个点「加入」。')}
      </small>
    </> : <div className="manual-scene-dropdown">
      <button type="button" ref={trigger} data-scene-entry className="manual-scene-trigger" aria-label={assetText('选择所属场次')}
        aria-expanded={showing} aria-controls={showing ? id : undefined} onClick={() => showing ? close() : setOpen(true)}>
        <span>{selected.size ? assetText('已选 ') + selected.size + assetText(' 场') : assetText('选择场次，可多选')}</span>
        <small>{assetText('共')} {selection.options.size} {assetText('场')}</small><IconChevronDown size={16} />
      </button>
      {showing && <div className="manual-scene-menu" id={id}>
        <div className="manual-scene-entry">
          <div className="manual-scene-search"><IconSearch size={15} />
            <input ref={search} type="search" aria-label={assetText('搜索场次')} placeholder={assetText('搜索编号或场名')} value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
                e.preventDefault()
                if (matches.length === 1) toggle([matches[0].id], selected.has(matches[0].id))
              }} />
          </div>
          <button type="button" onClick={close}>{assetText('完成选择')}</button>
        </div>
        {!term && !!episodes.length && <div className="drama-manual-episodes" role="group" aria-label={assetText('按集选择')}>
          <small>{assetText('整集')}</small>
          {episodes.map(([episode, ids]) => {
            const all = ids.every(key => selected.has(key))
            return <button type="button" key={episode} aria-pressed={all || (ids.some(key => selected.has(key)) ? 'mixed' : false)}
              title={assetText(all ? '取消选择第{0}集的全部 {1} 场' : '选择第{0}集的全部 {1} 场', episode, ids.length)}
              onClick={() => toggle(ids, all)}>{assetText('第{0}集', episode)}</button>
          })}
        </div>}
        <div className="manual-scene-list" key={term}>
          {matches.map(scene => <label key={scene.id} className="drama-check" title={sceneLabel(scene)}>
            <input type="checkbox" checked={selected.has(scene.id)} onChange={e => toggle([scene.id], !e.target.checked)} />
            <span>{sceneLabel(scene)}</span>
          </label>)}
          {!matches.length && <button type="button" onClick={() => startTyping(query)}>{assetText('没有匹配场次，转为手动填写')}</button>}
        </div>
      </div>}
    </div>}
    {!hand && selection.error && <small role="alert">{selection.error}</small>}
    {!!selected.size && <div className="manual-scene-chips" aria-label={assetText('已选场次')}>
      {value.ids.slice(0, expanded ? undefined : 3).map(key => <button type="button" key={key}
        aria-label={assetText('移除场次 ') + label(key)} title={label(key)} onClick={() => toggle([key], true)}>
        <span>{label(key)}</span><IconX size={13} />
      </button>)}
      {selected.size > 3 && <button type="button" onClick={() => setExpanded(!expanded)}>
        {expanded ? assetText('收起') : '+' + (selected.size - 3) + assetText(' 场')}
      </button>}
    </div>}
  </div>
}
