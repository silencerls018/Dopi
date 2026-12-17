import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowRight, IconBooks, IconCheck, IconFeather, IconFolder, IconListDetails, IconSearch, IconTable, IconX } from '@tabler/icons-react'
import { analysisOnlyOption, type CanvasChatQuestion } from '../../../../electron/shared/canvasChat'
import '../styles/canvasWritingChoice.css'

type Option = CanvasChatQuestion['options'][number]

function groupRules(rules: Option[], query: string) {
  const groups = new Map<string, Option[]>()
  for (const option of rules) {
    const source = option.source || ''
    if (query && ![option.label, option.description, option.fileName, source].some(field => field?.toLowerCase().includes(query))) continue
    const entries = groups.get(source)
    if (entries) entries.push(option)
    else groups.set(source, [option])
  }
  return Array.from(groups)
}

export function CanvasWritingChoice({ question, disabled, choose }: {
  question: CanvasChatQuestion
  disabled: boolean
  choose: (optionId: string) => void
}) {
  const en = useTranslation().i18n.language?.startsWith('en')
  const [search, setSearch] = React.useState('')
  const searchBox = React.useRef<HTMLInputElement>(null)
  const selected = question.options.find(o => o.id === question.answer)
  const analysis = question.options.find(o => o.id === analysisOnlyOption.id)
  const table = question.options.find(o => o.source === '总表')
  const rules = question.options.filter(o => o !== analysis && o !== table)
  const query = search.trim().toLowerCase()
  const searchLabel = en ? 'Search writing rules' : '搜索写词规则'
  const caption = analysis ? (en ? 'Script breakdown' : '全剧资产拆解') : (en ? 'Rewrite prompts' : '改写资产提示词')
  const defaultMark = <span className="writing-choice__default">{en ? 'Project default' : '项目默认'}</span>
  const name = (o: Option) => en && o === analysis ? 'List only' : en && o === table ? 'Use master table' : o.label
  const title = (o: Option) => [name(o), o.fileName, o.description].filter(Boolean).join('\n')
  if (selected) return <section className="writing-choice__answer" aria-label={question.prompt} title={title(selected)}>
    <IconCheck size={15} aria-hidden="true" />
    <span>{en ? 'Selected ' : '已选择：'}{name(selected)}</span>
  </section>

  const groups = groupRules(rules, query)
  const card = <section className="writing-choice" aria-label={question.prompt}>
    <div className="writing-choice__heading">
      <span className="writing-choice__icon"><IconFeather size={20} stroke={1.7} aria-hidden="true" /></span>
      <div>
        <strong>{en ? 'Choose a writing rule' : '选择写词规则'}</strong>
        <span title={question.sourceTitle}>{caption}{question.sourceTitle && ' · ' + question.sourceTitle}</span>
      </div>
    </div>
    {question.prompt.includes('已不可用') && <p className="writing-choice__warning">{en ? 'The previous rule is unavailable.' : '原写词规则已不可用，请重新选择。'}</p>}
    {rules.length > 5 && <div className="writing-choice__filter">
      <IconSearch size={15} aria-hidden="true" />
      <input ref={searchBox} type="search" aria-label={searchLabel} placeholder={en ? 'Search name or description' : '搜索规则名称或说明'}
        value={search} onChange={event => setSearch(event.target.value)} />
      {search && <button type="button" aria-label={en ? 'Clear search' : '清空搜索'} onClick={() => {
        setSearch('')
        searchBox.current?.focus()
      }}><IconX size={14} aria-hidden="true" /></button>}
    </div>}
    {!!rules.length && <div className="writing-choice__catalog" key={query}>
      {groups.map(([source, options]) => {
        const directory = source === '写词目录'
        const GroupIcon = directory ? IconFolder : IconBooks
        const label = en ? (directory ? 'Writing directory' : 'Canvas skills') : source || '写词规则'
        return <div className="writing-choice__group" key={source} role="group" aria-label={label}>
          <div className="writing-choice__source">
            <GroupIcon size={14} aria-hidden="true" />{label}<span>{options.length}</span>
          </div>
          {options.map(option => {
            // Reserve space for the disambiguator even if a long title needs to wrap.
            const numbered = /^(.+)( · \d+)$/u.exec(option.label)
            const detail = (numbered && option.fileName) || option.description || option.fileName
            return <button className="writing-choice__rule" type="button" key={option.id} disabled={disabled}
              title={title(option)} aria-label={option.label} aria-description={detail} onClick={() => choose(option.id)}>
              <span className="writing-choice__copy">
                <span className="writing-choice__name">
                  <b><span>{numbered?.[1] ?? option.label}</span>{numbered && <span className="writing-choice__number">{numbered[2]}</span>}</b>
                  {option.projectDefault && defaultMark}
                </span>
                {detail && <small>{detail}</small>}
              </span>
              <IconArrowRight size={15} className="writing-choice__arrow" aria-hidden="true" />
            </button>
          })}
        </div>
      })}
      {!groups.length && <p role="status">{en ? 'No matching writing rules' : '没有匹配的写词规则'}</p>}
    </div>}
    {(table || analysis) && <div className="writing-choice__actions">
      {table && <button type="button" disabled={disabled} aria-label={name(table)} onClick={() => choose(table.id)}>
        <IconTable size={15} aria-hidden="true" />{name(table)}{table.projectDefault && defaultMark}
      </button>}
      {analysis && <button type="button" disabled={disabled} onClick={() => choose(analysis.id)}>
        <IconListDetails size={15} aria-hidden="true" />{name(analysis)}
      </button>}
    </div>}
  </section>
  return disabled ? <details className="writing-choice__history">
    <summary>{en ? 'View writing rules for this turn' : '查看当时的写词选项'}</summary>
    {card}
  </details> : card
}
