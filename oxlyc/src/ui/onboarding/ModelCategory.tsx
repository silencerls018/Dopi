import React from 'react'
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react'

/** Categories start compact; callers can reveal search matches on mount. */
export function ModelCategory({ label, children, actions, defaultExpanded = false }: {
  label: React.ReactNode
  children: React.ReactNode | (() => React.ReactNode)
  actions?: React.ReactNode
  defaultExpanded?: boolean
}): React.JSX.Element {
  const [expanded, setExpanded] = React.useState(defaultExpanded)
  const panelId = React.useId()
  const open = expanded
  const Chevron = open ? IconChevronDown : IconChevronRight
  return <div className="flex flex-col gap-2">
    <div className="flex items-center justify-between gap-2">
      <button type="button" aria-expanded={open} aria-controls={panelId}
        onClick={() => setExpanded(value => !value)}
        className="flex flex-1 items-center gap-1.5 py-1 text-left text-micro font-semibold text-oxlyc-ink-60 hover:text-oxlyc-ink">
        <Chevron size={14} aria-hidden="true" />
        {label}
      </button>
      {actions}
    </div>
    <div id={panelId} hidden={!open}>{open ? (typeof children === 'function' ? children() : children) : null}</div>
  </div>
}
