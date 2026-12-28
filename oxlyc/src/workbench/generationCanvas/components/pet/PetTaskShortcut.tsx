import React from 'react'
import { IconArrowUpRight } from '@tabler/icons-react'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { useCanvasOpeningStore } from '../../loading/canvasOpeningStore'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { focusPetNode } from './petLocate'
import { petTaskShortcut, stillOnTask } from './petTaskTarget'
import './petTaskShortcut.css'

const labels = {
  running: ['生成中', 'Running'], queued: ['排队中', 'Queued'], success: ['已生成', 'Ready'],
  error: ['生成失败', 'Failed'], recoverable: ['待找回', 'Recoverable'], download: ['下载失败', 'Download failed'],
}

// Mounted only while the context menu is open. No extra canvas watcher
// or persistent task history for a shortcut that normally stays hidden.
export function PetTaskShortcut({ en, close }: { en: boolean; close: () => void }) {
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const reading = useCanvasOpeningStore(state => state.reading)
  const nodes = useGenerationCanvasStore(state => state.isReady ? state.nodes : undefined)
  const task = React.useMemo(() => nodes && petTaskShortcut(nodes), [nodes])
  if (reading || !task || !projectId || !canvasId) return null
  const title = task.title.trim() || (en ? 'Untitled' : '未命名节点')
  const state = labels[task.state][en ? 1 : 0]
  const action = en ? 'Show me' : '带我去看'
  return <button type="button" className="pet-task-shortcut" title={[action, title, state].join(' · ')}
    key={JSON.stringify([projectId, canvasId, task.nodeId, task.runId])} data-pet-task={task.state}
    onClick={() => {
      if (stillOnTask(useGenerationCanvasStore.getState().nodes, task) &&
          focusPetNode({ projectId, canvasId, nodeId: task.nodeId })) close()
    }}>
    <strong>{action}</strong>
    <span>{title}</span>
    <small>{state}</small>
    <IconArrowUpRight size={15} aria-hidden="true" />
  </button>
}
