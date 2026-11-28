import React from 'react'
import { IconBrain, IconChevronDown, IconPin, IconPinFilled, IconX } from '@tabler/icons-react'
import { cn } from '../../../utils/cn'
import { useTranslation } from 'react-i18next'
import {
  fetchProjectMemoryFacts,
  removeProjectMemoryFact,
  updateProjectMemoryFact,
  type MemoryFactView,
} from '../agent/projectMemoryClient'

/**
 * 记忆卡折叠条(harness S9):默认一行「AI 记得 N 条 ⌄」(N=0 整条不渲染,M1)。
 * 点开列出事实:pin(注入优先)/双击改文本(纠正→origin:user,自动提炼永不覆盖)/删(留墓碑)。
 * 极简折叠条形态;refreshKey 由面板在每轮对话后递增触发重取。
 */
export function MemoryFold({ refreshKey }: { refreshKey: number }): JSX.Element | null {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const [facts, setFacts] = React.useState<MemoryFactView[]>([])
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [draft, setDraft] = React.useState('')

  // 重取时机:挂载+每轮对话后(refreshKey)+每次展开(锁/解锁等画布动作不经对话,展开时要新鲜)。
  React.useEffect(() => {
    let alive = true
    void fetchProjectMemoryFacts().then((next) => {
      if (alive) setFacts(next)
    })
    return () => {
      alive = false
    }
  }, [refreshKey, open])

  if (facts.length === 0) return null

  const commitEdit = async (fact: MemoryFactView) => {
    setEditingId(null)
    const text = draft.trim()
    if (!text || text === fact.text) return
    setFacts(await updateProjectMemoryFact(fact.id, { text }))
  }

  return (
    <div className={cn('border-b border-oxlyc-line-soft bg-oxlyc-paper')} data-memory-fold="true">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          'flex w-full items-center gap-1 px-3 py-1',
          'text-micro text-oxlyc-ink-40 hover:text-oxlyc-ink-60 cursor-pointer',
        )}
        aria-expanded={open}
        aria-label={t('generationCommon.memory.aria')}
      >
        <IconBrain size={13} stroke={1.8} />
        {t('generationCommon.memory.count', { count: facts.length })}
        <IconChevronDown size={11} className={cn('ml-0.5 transition-transform', open && 'rotate-180')} />
      </button>
      {open ? (
        <ul className={cn('flex flex-col gap-1 px-3 pb-2 list-none p-0 m-0')}>
          {facts.map((fact) => (
            <li key={fact.id} className={cn('flex items-start gap-1 group')}>
              <span className={cn('shrink-0 mt-px text-micro text-oxlyc-ink-40')}>
                {t(`generationCommon.memory.kinds.${fact.kind}`, { defaultValue: fact.kind })}
              </span>
              {editingId === fact.id ? (
                <input
                  className={cn(
                    'flex-1 min-w-0 h-6 px-1 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper',
                    'text-micro text-oxlyc-ink outline-none focus:border-oxlyc-accent',
                  )}
                  value={draft}
                  autoFocus
                  onChange={(event) => setDraft(event.target.value)}
                  onBlur={() => void commitEdit(fact)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void commitEdit(fact)
                    if (event.key === 'Escape') setEditingId(null)
                  }}
                />
              ) : (
                <span
                  className={cn(
                    'flex-1 min-w-0 text-micro text-oxlyc-ink-80 cursor-text',
                    fact.origin === 'user' && 'text-oxlyc-ink',
                  )}
                  title={t('generationCommon.memory.editHint')}
                  onDoubleClick={() => {
                    setEditingId(fact.id)
                    setDraft(fact.text)
                  }}
                >
                  {fact.text}
                </span>
              )}
              <button
                type="button"
                className={cn(
                  'shrink-0 inline-grid place-items-center w-5 h-5 border-0 bg-transparent p-0 cursor-pointer',
                  fact.pinned
                    ? 'text-oxlyc-accent'
                    : 'text-oxlyc-ink-30 opacity-0 group-hover:opacity-100 hover:text-oxlyc-ink-60',
                )}
                aria-label={fact.pinned ? t('generationCommon.memory.unpin') : t('generationCommon.memory.pin')}
                onClick={async () => setFacts(await updateProjectMemoryFact(fact.id, { pinned: !fact.pinned }))}
              >
                {fact.pinned ? <IconPinFilled size={12} /> : <IconPin size={12} stroke={1.8} />}
              </button>
              <button
                type="button"
                className={cn(
                  'shrink-0 inline-grid place-items-center w-5 h-5 border-0 bg-transparent p-0 cursor-pointer',
                  'text-oxlyc-ink-30 opacity-0 group-hover:opacity-100 hover:text-oxlyc-ink-60',
                )}
                aria-label={t('generationCommon.memory.delete')}
                onClick={async () => setFacts(await removeProjectMemoryFact(fact.id))}
              >
                <IconX size={12} stroke={1.8} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
