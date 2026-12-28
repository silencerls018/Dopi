import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlus, IconSearch } from '@tabler/icons-react'
import { ModelCardPresentation } from './modelCardPresentation'

export type ModelServiceEntry = {
  id: string
  name: string
  glyph: React.ReactNode
  category: 'api' | 'local' | 'extensions'
  configured: boolean
  detail: React.ReactNode
}

export function ModelServiceExplorer({ entries, onAdd }: { entries: ModelServiceEntry[]; onAdd: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const id = React.useId()
  const [query, setQuery] = React.useState('')
  const [selection, setSelection] = React.useState('')
  const [visited, setVisited] = React.useState<string[]>([])
  const selected = entries.find(entry => entry.id === selection) || entries.find(entry => entry.configured) || entries[0]
  const selectedId = selected?.id
  const filtered = entries.filter(entry => entry.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  React.useEffect(() => {
    if (selectedId) setVisited(current => current.includes(selectedId) ? current : [...current, selectedId])
  }, [selectedId])
  return <div className="model-service-explorer">
    <div className="model-service-toolbar">
      <label className="model-service-search"><IconSearch size={16} aria-hidden />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)}
          aria-label={t('settings.connections.search')} placeholder={t('settings.connections.search')} />
      </label>
      <button type="button" onClick={onAdd} className="model-service-add"><IconPlus size={16} aria-hidden />{t('settings.connections.add')}</button>
    </div>
    <div className="model-service-columns">
      <nav className="model-service-list" aria-label={t('settings.connections.providers')}>
        {(['api', 'local', 'extensions'] as const).map(category => {
          const rows = filtered.filter(entry => entry.category === category).sort((a, b) => Number(b.configured) - Number(a.configured))
          if (!rows.length) return null
          return <div className="model-service-group" key={category}>
            <p className="model-service-group-label">{t(`settings.connections.category.${category}`)}<span>{rows.length}</span></p>
            {rows.map(entry => <button type="button" key={entry.id} aria-current={selected?.id === entry.id ? 'true' : undefined}
              aria-controls={`${id}-${entry.id}`} onClick={() => setSelection(entry.id)} className="model-service-option">
              <span className="model-service-glyph" aria-hidden>{entry.glyph}</span>
              <span className="model-service-option-text"><strong>{entry.name}</strong><small>{t(`settings.connections.${entry.configured ? 'configured' : 'notConfigured'}`)}</small></span>
              {entry.configured ? <span className="model-service-dot" aria-hidden /> : null}
            </button>)}
          </div>
        })}
        {!filtered.length ? <p className="model-service-empty" role="status">{t('settings.connections.noMatches')}</p> : null}
      </nav>
      <div className="model-service-content">
        {entries.filter(entry => entry.id === selected?.id || visited.includes(entry.id)).map(entry =>
          <section key={entry.id} id={`${id}-${entry.id}`} hidden={entry.id !== selected?.id} aria-label={entry.name}>
            <ModelCardPresentation.Provider value="detail">{entry.detail}</ModelCardPresentation.Provider>
          </section>)}
        {!selected ? <p className="model-service-empty">{t('settings.connections.empty')}</p> : null}
      </div>
    </div>
  </div>
}
