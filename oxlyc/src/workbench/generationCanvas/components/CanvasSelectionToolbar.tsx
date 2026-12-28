import { IconFolderMinus, IconFolderPlus, IconLayoutGrid, IconPlayerPlay, IconX } from '@tabler/icons-react'
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelOption } from '../../../config/models'
import { OxlycSelect, WorkbenchButton, WorkbenchIconButton } from '../../../design'
import { useDedupedModelSelect } from '../../common/useDedupedModelSelect'
import { useGenerationModelOptionsState } from '../adapters/modelOptionsAdapter'
import type { CanvasGenerationExecutionGroup } from './canvasProductionScope'
import { SelectionTidyMenuButton } from './SelectionTidyMenu'
import type { CanvasViewportSource } from './canvasViewportCommitter'
import { selectionToolbarPosition, type SelectionToolbarAnchor } from './selectionToolbarPosition'

function modelGroupLabel(executionKind: string, count: number, t: ReturnType<typeof useTranslation>['t']): string {
  return t(`generationCommon.production.modelGroup.${executionKind}` as 'generationCommon.production.modelGroup.image', { count })
}

function BulkModelSelect({
  group,
  onApplyModel,
}: {
  group: CanvasGenerationExecutionGroup
  onApplyModel: (input: {
    executionKind: string
    value: string
    vendor?: string
    modelOptions: readonly ModelOption[]
  }) => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const state = useGenerationModelOptionsState(group.representativeKind)
  const handleChange = React.useCallback((value: string, vendor?: string) => {
    onApplyModel({ executionKind: group.executionKind, value, vendor, modelOptions: state.options })
  }, [group.executionKind, onApplyModel, state.options])
  const modelSelect = useDedupedModelSelect(state.options, '', handleChange)
  if (modelSelect.modelOptions.length === 0) return null
  const label = modelGroupLabel(group.executionKind, group.nodeIds.length, t)
  return (
    <OxlycSelect
      ariaLabel={label}
      leadingLabel={label}
      placeholder={t('generationCommon.production.unifyModel')}
      value=""
      options={modelSelect.modelOptions}
      onChange={modelSelect.onModelPick}
      onFavoriteToggle={modelSelect.onModelFavoriteToggle}
      favoriteActionLabel={option => t(`generationCommon.parameters.${option.favorite ? 'unfavoriteModel' : 'favoriteModel'}`, { model: option.label })}
      size="xs"
      triggerMaxWidth={140}
    />
  )
}

type CanvasSelectionToolbarProps = {
  selectedCount: number
  selectedGroupCount: number
  anchor: SelectionToolbarAnchor
  viewport: CanvasViewportSource
  stageSize: { width: number; height: number }
  eligibleCount: number
  executionGroups: CanvasGenerationExecutionGroup[]
  /** 选中的节点里已经出图的张数——不足 2 张就没有联系表可拼，钮直接不出现（不给点了才说不行）。 */
  contactSheetCount: number
  onGenerate: () => void
  onApplyModel: (input: {
    executionKind: string
    value: string
    vendor?: string
    modelOptions: readonly ModelOption[]
  }) => void
  onGroupSelectedNodes: () => void
  onUngroupSelectedNodes: () => void
  onBuildContactSheet: () => void
  onClearSelection: () => void
}

export function CanvasSelectionToolbar({
  selectedCount,
  selectedGroupCount,
  anchor,
  viewport,
  stageSize,
  eligibleCount,
  executionGroups,
  contactSheetCount,
  onGenerate,
  onApplyModel,
  onGroupSelectedNodes,
  onUngroupSelectedNodes,
  onBuildContactSheet,
  onClearSelection,
}: CanvasSelectionToolbarProps): React.JSX.Element {
  const { t } = useTranslation()
  const element = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const el = element.current
    if (!el) return
    const navigation = el.closest('.generation-canvas-v2__main')?.querySelector<HTMLElement>('.canvas-category-navigation')
    const measure = () => ({
      width: el.offsetWidth, height: el.offsetHeight,
      navigationBottom: navigation ? navigation.offsetTop + navigation.offsetHeight - (el.parentElement?.offsetTop ?? 0) : 0,
    })
    let size = measure()
    const place = () => {
      const position = selectionToolbarPosition(anchor, viewport.read(), stageSize, size, size.navigationBottom)
      el.style.transform = `translate(${position.x}px, ${position.y}px)`
    }
    // Read layout only on resize, never in the camera's per-frame subscription.
    const observer = new ResizeObserver(() => {
      size = measure()
      place()
    })
    observer.observe(el)
    if (navigation) observer.observe(navigation)
    const unsubscribe = viewport.subscribe(place)
    place()
    return () => { observer.disconnect(); unsubscribe() }
  }, [anchor, viewport, stageSize])
  const generateLabel = t('generationCommon.production.generateSelected', { count: eligibleCount })
  return (
    <div
      ref={element}
      className="generation-canvas-v2__selection-toolbar"
      role="toolbar"
      data-canvas-pointer-lock="true"
      aria-label={t('generationCommon.selection.aria')}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <span className="generation-canvas-v2__selection-count">
        {t('generationCommon.selection.count', { count: selectedCount })}
      </span>
      {executionGroups.map((group) => (
        <BulkModelSelect key={group.executionKind} group={group} onApplyModel={onApplyModel} />
      ))}
      <WorkbenchButton
        type="button"
        data-storyboard-run-all="true"
        data-batch-scope="selection"
        variant="primary"
        size="sm"
        className="shrink-0"
        disabled={eligibleCount === 0}
        title={eligibleCount === 0 ? t('generationCommon.production.noPending') : t('generationCommon.selection.generateHint')}
        onClick={onGenerate}
      >
        <IconPlayerPlay size={16} stroke={1.6} aria-hidden />
        {generateLabel}
      </WorkbenchButton>
      <span className="generation-canvas-v2__selection-divider" aria-hidden="true" />
      {selectedCount >= 2 ? <SelectionTidyMenuButton /> : null}
      {contactSheetCount >= 2 ? (
        <WorkbenchIconButton
          data-contact-sheet="true"
          label={t('generationCommon.contactSheet.action', { count: contactSheetCount })}
          icon={<IconLayoutGrid size={16} />}
          onClick={onBuildContactSheet}
        />
      ) : null}
      {selectedGroupCount > 0 ? (
        <WorkbenchIconButton
          label={t('generationCommon.selection.ungroup')}
          icon={<IconFolderMinus size={16} />}
          onClick={onUngroupSelectedNodes}
        />
      ) : (
        <WorkbenchIconButton
          label={t('generationCommon.selection.group')}
          icon={<IconFolderPlus size={16} />}
          onClick={onGroupSelectedNodes}
        />
      )}
      <WorkbenchIconButton
        label={t('generationCommon.selection.clear')}
        icon={<IconX size={16} />}
        onClick={onClearSelection}
      />
    </div>
  )
}
