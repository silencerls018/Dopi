import React from 'react'
import { ProductionStatusPanel } from './ProductionStatusPanel'
import { isActiveProductionRun } from './productionRunStore'
import { useProductionStatus } from './useProductionStatus'

/** Keep project-run polling isolated from streamed chat text and provider selection. */
export const CanvasAssistantProductionStatus = React.memo(function CanvasAssistantProductionStatus({ projectId }: { projectId: string }): React.JSX.Element | null {
  const { production, view, onPrimaryAction } = useProductionStatus(projectId)
  if (!projectId || production.projectId !== projectId || production.run?.projectId !== projectId
    || !isActiveProductionRun(production.run) || !view) return null
  return <ProductionStatusPanel projectId={projectId} view={view} onPrimaryAction={onPrimaryAction} />
})
