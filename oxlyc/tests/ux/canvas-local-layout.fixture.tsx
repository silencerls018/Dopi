import './canvas-native-assistant.fixture'
import { useGenerationCanvasStore as store } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useGenerationQueueStore as queue } from '../../src/workbench/generationCanvas/runner/generationQueueStore'
import { setActiveWorkbenchProjectSaveTarget } from '../../src/workbench/project/workbenchProjectSession'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'

const projectId = 'native-fixture'
setActiveWorkbenchProjectSaveTarget({ projectId, projectName: '离线测试', canPersist: () => true,
  saveProject: async () => { throw new Error('This fixture must never write a project') }, onSaved: () => {} })

Object.assign(window, { localLayout: {
  seed() {
    const nodes = Array.from({ length: 266 }, (_, i): GenerationCanvasNode => ({
      id: 'node-' + i, title: '镜头 ' + i, kind: i % 2 ? 'image' : 'video',
      categoryId: i === 265 ? 'cast' : 'shots', position: { x: 0, y: 0 },
      ...(i === 0 && { locked: true }), ...(i === 1 || i === 2 ? { groupId: 'g' } : {}),
    }))
    store.getState().restoreSnapshot({ nodes, edges: [{ id: 'edge', source: 'node-3', target: 'node-4' }],
      groups: [{ id: 'g', categoryId: 'shots', name: '生成队列', nodeIds: ['node-1', 'node-2'], createdAt: 1, updatedAt: 1 }] })
    store.getState().selectNode('node-0')
    queue.getState().enqueueBatch([['node-1']], { projectId, canvasId: 'canvas-one' })
  },
  read() {
    const state = store.getState()
    return { positions: state.nodes.map(n => n.position), revision: state.persistRevision, canUndo: state.canUndo,
      selected: state.selectedNodeIds, message: state.generationAiMessages.at(-1) }
  },
  undo: () => store.getState().undo(),
} })
