import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { elevenLabsArchetype, type ElevenModel } from '../../../electron/catalog/elevenLabsSchema'
import { toCatalogModelOptions } from '../../config/modelOptionMappers'
import { setDesktopActiveProjectId } from '../../desktop/activeProject'
import { beginCreationProjectSwitch } from '../creation/creationBackgroundTurn'
import { requestCanvasChatFocusAfterSwitch } from '../generationCanvas/components/useCanvasChatFocus'
import { needsElevenLabsClone } from '../generationCanvas/model/elevenLabsVoiceSamples'
import { buildCatalogTaskRequest } from '../generationCanvas/runner/catalogTaskActions'
import { useGenerationCanvasStore as graph } from '../generationCanvas/store/generationCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../project/projectRecordSchema'
import { createProjectCanvas, releaseProjectCanvases, useProjectCanvasStore } from '../project/projectCanvasStore'
import { beginProjectTaskReset, finishProjectTaskReset } from '../project/projectTaskHistoryState'
import {
  readCurrentWorkbenchProjectPayload, restoreWorkbenchProjectPayload, setActiveWorkbenchProjectSaveTarget,
} from '../project/workbenchProjectSession'
import { useWorkbenchStore as studio } from '../workbenchStore'
import { captureVoiceTarget, deliverVoiceDraft } from './voiceDraftDelivery'

vi.mock('../generationCanvas/components/useCanvasChatFocus', () => ({ requestCanvasChatFocusAfterSwitch: vi.fn() }))

const projectId = 'voice-test'
const voice = { id: 'new-voice', name: '测试旁白' }
function model(overrides: Partial<ElevenModel> = {}) {
  const spec: ElevenModel = {
    id: 'eleven_v4', name: 'Eleven v4', capability: 'speech', canConvert: true,
    voices: [{ id: 'stock', name: 'Default', category: 'premade' }], ...overrides,
  }
  return toCatalogModelOptions([{ modelKey: spec.id, vendorKey: 'elevenlabs', kind: 'audio', enabled: true,
    labelZh: spec.name, meta: { elevenLabs: spec } }])[0]
}

describe('creating an ElevenLabs speech draft from a voice', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setDesktopActiveProjectId(projectId)
    restoreWorkbenchProjectPayload(createDefaultWorkbenchProjectPayload(), projectId)
    studio.setState({ activeCategoryId: 'shots', workspaceMode: 'creation' })
    setActiveWorkbenchProjectSaveTarget({
      projectId, projectName: 'Test', canPersist: () => true, onSaved: vi.fn(), saveProject: vi.fn(),
    })
  })
  afterEach(() => {
    setActiveWorkbenchProjectSaveTarget(null)
    setDesktopActiveProjectId(null)
    releaseProjectCanvases()
  })

  it('preselects the new voice even before the list refreshes, including after restoring the project', () => {
    const target = captureVoiceTarget(projectId)!
    const before = graph.getState().persistRevision
    const workbench = studio.getState()
    workbench.setCategories(workbench.categories.map(row => row.id === 'audio' ? { ...row, isHidden: true } : row))
    const id = deliverVoiceDraft(target, model(), voice)
    expect(graph.getState().selectedNodeIds).toEqual([id])
    expect(graph.getState().persistRevision).toBeGreaterThan(before)
    expect(studio.getState()).toMatchObject({ activeCategoryId: 'audio', workspaceMode: 'generation' })
    expect(studio.getState().categories.find(row => row.id === 'audio')?.isHidden).toBe(false)
    expect(requestCanvasChatFocusAfterSwitch).toHaveBeenCalledWith({ ...target, id, kind: 'node', openAudioCreation: true })
    const saved = JSON.parse(JSON.stringify(readCurrentWorkbenchProjectPayload()))
    restoreWorkbenchProjectPayload(saved, projectId)
    const { nodes, edges } = graph.getState()
    expect(nodes).toHaveLength(1)
    expect(edges).toEqual([])
    const node = nodes[0]
    expect(node).toMatchObject({ id, status: 'idle', kind: 'audio', categoryId: 'audio', prompt: '', meta: {
      voice_id: voice.id, elevenLabsVoiceMode: 'existing', modelVendor: 'elevenlabs', modelKey: 'eleven_v4',
      archetype: { modeId: 'speech' }, audioTag: 'voice',
    } })
    expect(node.meta).not.toHaveProperty('referenceAudioUrls')
    expect(needsElevenLabsClone(node, nodes, edges)).toBe(false)
    const params = elevenLabsArchetype('eleven_v4', node.meta)?.modes[0].params
    expect(params?.find(row => row.key === 'voice_id')?.options).toContainEqual({ value: voice.id, label: voice.name + ' · 克隆' })
    const { request } = buildCatalogTaskRequest({ ...node, prompt: '朗读测试' })
    expect(request.extras?.voice_id).toBe(voice.id)
    expect(request.extras).not.toHaveProperty('elevenLabsClone')
  })

  it('keeps the original and removes just the new draft in one undo', () => {
    const existing = graph.getState().addNode({ kind: 'audio', title: '原曲', prompt: '原内容' })
    const id = deliverVoiceDraft(captureVoiceTarget(projectId)!, model(), voice)
    expect(id).not.toBe(existing.id)
    expect(graph.getState().nodes).toHaveLength(2)
    expect(graph.getState().edges).toHaveLength(0)
    graph.getState().undo()
    expect(graph.getState().nodes).toEqual([existing])
  })

  it('rejects a canvas switch while the speech model was enabling', () => {
    const target = captureVoiceTarget(projectId)!
    const active = createProjectCanvas('other')
    expect(() => deliverVoiceDraft(target, model(), voice)).toThrow()
    expect(useProjectCanvasStore.getState().activeCanvasId).toBe(active.id)
    expect(graph.getState().nodes).toHaveLength(0)
    expect(requestCanvasChatFocusAfterSwitch).not.toHaveBeenCalled()
  })

  it('rejects a foreign project, missing save binding, reset, switch or unloaded canvas', () => {
    const target = captureVoiceTarget(projectId)!
    expect(captureVoiceTarget('other')).toBeNull()
    const end = beginCreationProjectSwitch()
    try { expect(captureVoiceTarget(projectId)).toBeNull() } finally { end() }
    beginProjectTaskReset(projectId)
    try { expect(captureVoiceTarget(projectId)).toBeNull() } finally { finishProjectTaskReset(projectId) }
    graph.setState({ isReady: false })
    expect(captureVoiceTarget(projectId)).toBeNull()
    graph.getState().markReady()
    setDesktopActiveProjectId('other')
    expect(() => deliverVoiceDraft(target, model(), voice)).toThrow()
    setDesktopActiveProjectId(projectId)
    setActiveWorkbenchProjectSaveTarget(null)
    expect(() => deliverVoiceDraft(target, model(), voice)).toThrow()
    expect(graph.getState().nodes).toHaveLength(0)
  })

  it('refuses deleted voices, missing IDs, unverified voices and models that cannot perform speech', () => {
    const target = captureVoiceTarget(projectId)!
    expect(() => deliverVoiceDraft(target, model({ deletedVoiceIds: [voice.id] }), voice)).toThrow()
    expect(() => deliverVoiceDraft(target, model(), { ...voice, id: '' })).toThrow()
    const unverified = { ...voice, requiresVerification: true }
    expect(() => deliverVoiceDraft(target, model(), unverified)).toThrow()
    for (const capability of ['stems', 'music', 'conversion'] as const) {
      expect(() => deliverVoiceDraft(target, model({ capability }), voice)).toThrow()
    }
    expect(() => deliverVoiceDraft(target, { ...model(), vendor: 'other' }, voice)).toThrow()
    expect(studio.getState()).toMatchObject({ activeCategoryId: 'shots', workspaceMode: 'creation' })
    expect(graph.getState().nodes).toHaveLength(0)
    expect(requestCanvasChatFocusAfterSwitch).not.toHaveBeenCalled()
  })
})
