import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconChevronUp, IconSearch, IconX } from '@tabler/icons-react'
import { readScriptFile } from '../../../dramaAssets/readScriptFile'
import { getProjectScriptFile } from '../../components/canvasScriptDrop'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { scriptReaderPages, searchScript } from '../../model/scriptReader'
import { EditableNodeTitle } from './EditableNodeTitle'
import './scriptDocumentReader.css'

type Props = { node: GenerationCanvasNode; readOnly: boolean; onClose: () => void }
const stop = (event: React.SyntheticEvent) => event.stopPropagation()

export default function ScriptDocumentReader({ node, readOnly, onClose }: Props) {
  const { t } = useTranslation()
  const fileName = String(node.meta?.fileName || '')
  const url = String(node.meta?.scriptUrl || '')
  const dialog = React.useRef<HTMLDialogElement>(null)
  const search = React.useRef<HTMLInputElement>(null)
  const body = React.useRef<HTMLDivElement>(null)
  const [attempt, retry] = React.useReducer(count => count + 1, 0)
  const [error, setError] = React.useState('')
  const [text, setText] = React.useState('')
  const [query, setQuery] = React.useState('')
  const [index, setIndex] = React.useState(0)
  const [match, setMatch] = React.useState(-1)
  const [font, setFont] = React.useState(17)
  const pages = React.useMemo(() => scriptReaderPages(text), [text])
  const contents = React.useMemo(() => pages.map((item, i) =>
    <option key={item.start} value={i}>{i + 1} · {item.label || t('generationCommon.scriptDocument.body')}</option>
  ), [pages, t])
  const page = pages[index]
  const found = Boolean(page && match >= page.start && match < page.end)
  const findLabel = t('generationCommon.scriptDocument.find')
  const closeLabel = t('generationCommon.scriptDocument.close')

  React.useLayoutEffect(() => {
    const root = dialog.current!
    root.showModal()
    root.focus()
    return () => root.close()
  }, [])
  React.useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setError('')
    setText('')
    setIndex(0)
    setMatch(-1)
    setQuery('')
    void getProjectScriptFile(url, fileName, signal).then(async file => {
      if (signal.aborted) return
      const content = await readScriptFile(file)
      if (!signal.aborted) setText(content)
    }).catch(reason => {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : String(reason))
    })
    return () => controller.abort()
  }, [url, fileName, attempt])
  React.useLayoutEffect(() => {
    if (!body.current) return
    const mark = body.current.querySelector('mark')
    if (mark) mark.scrollIntoView({ block: 'center' })
    else body.current.scrollTop = 0
  }, [page, match, query])

  function find(value: string, previous = false, initial = false) {
    const offset = initial ? 0 : found ? match + (previous ? -1 : value.length) : previous ? page.end - 1 : page.start
    const hit = searchScript(text, pages, value, offset, previous)
    setQuery(value)
    setMatch(hit?.offset ?? -1)
    if (hit) setIndex(hit.page)
  }
  function keyDown(event: React.KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation()
    if (event.key === 'Escape' && !event.nativeEvent.isComposing && event.target === search.current) {
      event.preventDefault()
      onClose()
      return
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault()
      search.current?.select()
    }
  }

  return createPortal(<dialog ref={dialog} data-script-reader="" className="script-reader" aria-label={node.title}
    data-canvas-keyboard-lock="true" data-canvas-pointer-lock="true" data-canvas-wheel-lock="true"
    onPointerDown={stop} onPointerMove={stop} onPointerUp={stop} onPointerCancel={stop}
    onContextMenu={stop} onDoubleClick={stop} onWheel={stop} onKeyDown={keyDown} onKeyUp={stop}
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { event.stopPropagation(); if (event.target === dialog.current) onClose() }}>
    <div className="script-reader__layout">
      <header>
        <b>{String(node.meta?.scriptFormat || 'TXT')}</b>
        <div className="script-reader__title">
          {readOnly ? <strong>{node.title}</strong> : <EditableNodeTitle value={node.title} nodeId={node.id} className="truncate" />}
          <small title={fileName}>{fileName}</small>
        </div>
        <button type="button" aria-label={closeLabel} title={t('generationCommon.scriptDocument.closeHint')} onClick={onClose}><IconX /></button>
      </header>
      {page ? <>
        <div className="script-reader__tools">
          <div className="script-reader__search">
            <IconSearch />
            <input type="search" ref={search} aria-label={findLabel} placeholder={findLabel} value={query} maxLength={200}
              onChange={event => find(event.target.value, false, true)}
              onKeyDown={event => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                find(query, event.shiftKey)
              }} />
            {query.trim() && match < 0 && <small role="status">{t('generationCommon.scriptDocument.noMatch')}</small>}
            <button type="button" disabled={match < 0} onClick={() => find(query, true)} aria-label={t('generationCommon.scriptDocument.previousMatch')}><IconChevronUp /></button>
            <button type="button" disabled={match < 0} onClick={() => find(query)} aria-label={t('generationCommon.scriptDocument.nextMatch')}><IconChevronDown /></button>
          </div>
          <button type="button" onClick={() => setFont(font - 2)} disabled={font <= 13} aria-label={t('generationCommon.scriptDocument.smaller')}>{t('generationCommon.scriptDocument.smallerLabel')}</button>
          <button type="button" onClick={() => setFont(font + 2)} disabled={font >= 29} aria-label={t('generationCommon.scriptDocument.larger')}>{t('generationCommon.scriptDocument.largerLabel')}</button>
        </div>
        <div className="script-reader__body" ref={body} tabIndex={0}>
          <article style={{ fontSize: font }}>{found ? <>
            {text.slice(page.start, match)}<mark>{text.slice(match, match + query.length)}</mark>{text.slice(match + query.length, page.end)}
          </> : text.slice(page.start, page.end)}</article>
        </div>
        <footer>
          <button type="button" onClick={() => setIndex(index - 1)} disabled={!index} aria-label={t('generationCommon.scriptDocument.previous')}><IconChevronLeft /></button>
          <select value={index} aria-label={t('generationCommon.scriptDocument.contents')} onChange={event => setIndex(Number(event.target.value))}>
            {contents}
          </select>
          <small>{index + 1} / {pages.length}</small>
          <button type="button" onClick={() => setIndex(index + 1)} disabled={index + 1 >= pages.length} aria-label={t('generationCommon.scriptDocument.next')}><IconChevronRight /></button>
        </footer>
      </> : <div className="script-reader__notice" role="status">{error || t('generationCommon.scriptDocument.loading')}
        {error && <button type="button" onClick={retry}>{t('generationCommon.scriptDocument.retry')}</button>}
      </div>}
    </div>
  </dialog>, document.body)
}
