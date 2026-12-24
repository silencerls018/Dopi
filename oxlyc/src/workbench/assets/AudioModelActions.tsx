import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconAdjustmentsHorizontal, IconChevronDown, IconChevronUp } from '@tabler/icons-react'
import { translateModelDisplayText } from '../../i18n/modelDisplayText'
import { useGenerationModelOptionsState } from '../generationCanvas/adapters/modelOptionsAdapter'
import { getChannelMappingSnapshot, subscribeChannelMappings } from '../generationCanvas/nodes/controls/channelMappingCache'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { AssetRef } from './assetTypes'
import { audioModelActions, audioModelDraft, type AudioModelAction } from './audioModelDraft'

export function AudioModelActions({ asset, onCreated }: { asset: AssetRef; onCreated: (nodeId: string) => void }) {
  const { t } = useTranslation()
  const { options } = useGenerationModelOptionsState('audio')
  const mappings = React.useSyncExternalStore(subscribeChannelMappings, getChannelMappingSnapshot, () => null)
  const actions = React.useMemo(() => mappings ? audioModelActions(options, mappings) : [], [options, mappings])
  const [expanded, setExpanded] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const list = React.useRef<HTMLDivElement>(null)
  const listId = React.useId()
  const projectId = useProjectCanvasStore(state => state.projectId)
  if (!projectId || asset.kind !== 'audio' || !asset.renderUrl.trim() || !actions.length) return null
  if (asset.origin.source === 'project' && asset.origin.projectId !== projectId) return null

  const create = (action: AudioModelAction) => {
    if (useProjectCanvasStore.getState().projectId !== projectId) return
    const node = useGenerationCanvasStore.getState().addNode(audioModelDraft(asset, action))
    onCreated(node.id)
  }
  const label = t('assetLibrary.audioModelActions')
  return <>
    <button type="button" role="menuitem" ref={trigger} aria-expanded={expanded} aria-controls={expanded ? listId : undefined}
      onClick={() => setExpanded(!expanded)}
      onKeyDown={event => {
        if (event.key !== 'ArrowRight') return
        event.preventDefault()
        setExpanded(true)
        requestAnimationFrame(() => list.current?.querySelector('button')?.focus())
      }}>
      <IconAdjustmentsHorizontal size={16} aria-hidden />{label}
      {expanded ? <IconChevronUp className="ml-auto" size={14} /> : <IconChevronDown className="ml-auto" size={14} />}
    </button>
    {expanded && <div ref={list} id={listId} role="group" aria-label={label} className="ml-3 max-h-48 overflow-y-auto overscroll-contain border-l border-oxlyc-line pl-1"
      onKeyDown={event => {
        if (event.key !== 'ArrowLeft' && event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        setExpanded(false)
        trigger.current?.focus()
      }}>
      {actions.map(action => {
        const { option, mode } = action
        const provider = option.vendorName || option.vendor || ''
        const model = option.label.startsWith(provider) ? option.label : `${provider} · ${option.label}`
        return <button key={JSON.stringify([option.vendor, option.value, mode.id])} type="button" role="menuitem"
          onClick={() => create(action)}>
          <span className="min-w-0">
            <span className="block truncate">{translateModelDisplayText(mode.vendorTerm)}</span>
            <span className="block truncate text-caption text-oxlyc-ink-60" title={model}>{model}</span>
          </span>
        </button>
      })}
    </div>}
  </>
}
