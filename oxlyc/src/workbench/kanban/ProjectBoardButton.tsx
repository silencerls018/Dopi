import React from 'react'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'
import { HermesBoardDialog } from './HermesBoardDialog'

export function ProjectBoardButton({ projectId }: { projectId: string }): JSX.Element {
  const [open, setOpen] = React.useState(false)
  return <>
    <button type="button" className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-workbench-border bg-workbench-surface px-2 py-1 text-caption text-workbench-text hover:bg-workbench-hover"
      aria-label="打开项目看板" onClick={() => setOpen(true)}><DotMatrixIcon name="tasks" size={14} />看板</button>
    {open ? <HermesBoardDialog key={projectId} projectId={projectId} onClose={() => setOpen(false)} /> : null}
  </>
}
