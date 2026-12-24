import React from 'react'
import { createInstance } from 'i18next'
import { I18nextProvider } from 'react-i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { showInfoToast } from '../../../utils/showInfoToast'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { promoteNodeResult } from '../model/nodeResultLifecycle'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeMentionSource } from './useNodeMentionSource'

vi.mock('../../../utils/showInfoToast', () => ({ showInfoToast: vi.fn() }))
const i18n = createInstance()
const graph = useGenerationCanvasStore.getState
const result = (id: string, createdAt: number): GenerationNodeResult =>
  ({ id, type: 'image', url: 'https://example.test/' + id + '.png', createdAt })
const main = result('main', 200)
const old = result('old', 100)
const source: GenerationCanvasNode = { id: 'source', title: '机甲', kind: 'image', position: { x: 0, y: 0 },
  result: main, history: [main, old] }
const target: GenerationCanvasNode = { id: 'target', title: '镜头', kind: 'image', position: { x: 320, y: 0 },
  meta: { archetype: { id: 'gpt-image-2', modeId: 'i2i' } } }

function openPicker() {
  let picker!: ReturnType<typeof useNodeMentionSource>
  function Composer() {
    picker = useNodeMentionSource(target, [])
    return null
  }
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><Composer /></I18nextProvider>)
  return picker
}

beforeEach(async () => {
  if (!i18n.isInitialized) await i18n.init({ lng: 'zh', resources: {} })
  vi.clearAllMocks()
  graph().restoreSnapshot({ nodes: [source, target], edges: [] })
})

it('connects the live result, pins the exact old file and reuses its real reference number', () => {
  const picker = openPicker()
  const [live, previous] = picker.mentionSearch('')
  expect(picker.onMentionSelect(live)).toEqual({ kind: 'image', url: main.url, index: 1 })
  expect(picker.onMentionSelect(previous)).toEqual({ kind: 'image', url: old.url, index: 2 })
  const choices = picker.mentionSearch('')
  expect(choices.map(row => [row.group, row.index, row.ownerResultId])).toEqual([
    ['current', 0, main.id], ['current', 1, old.id],
  ])
  expect(picker.onMentionSelect(choices[1])).toEqual({ kind: 'image', url: old.url, index: 2 })
  expect(graph().edges).toHaveLength(1)
  expect(graph().nodes.find(n => n.id === target.id)?.meta?.referenceImageUrls).toEqual([old.url])
})

it('does not link the new result when a version was promoted during selection', () => {
  const picker = openPicker()
  const [live] = picker.mentionSearch('')
  graph().updateNode(source.id, promoteNodeResult(source, old.id)!)
  expect(picker.onMentionSelect(live)).toEqual({ kind: 'image', url: main.url, index: 1 })
  expect(graph().edges).toEqual([])
})

it('rejects a deleted result and a reference that was removed while the picker was open', () => {
  const picker = openPicker()
  const [, previous] = picker.mentionSearch('')
  graph().updateNode(source.id, { history: [] })
  expect(picker.onMentionSelect(previous)).toBeNull()
  expect(graph().edges).toEqual([])
  graph().connectNodes(source.id, target.id)
  const [attached] = picker.mentionSearch('')
  expect(attached.group).toBe('current')
  graph().disconnectEdge(graph().edges[0].id)
  expect(picker.onMentionSelect(attached)).toBeNull()
  expect(showInfoToast).toHaveBeenCalledTimes(2)
  expect(graph().edges).toEqual([])
})

it('merges workspace files into the same sorted, file-deduplicated catalog', () => {
  const picker = openPicker()
  const extra = { id: 'file', name: '机甲.png', kind: 'image' as const, url: 'https://example.test/extra.png', timestamp: 150 }
  const choices = picker.mentionSearch('', false, [extra, { ...extra, id: 'dup', url: main.url }])
  expect(choices.map(row => row.url)).toEqual([main.url, extra.url, old.url])
  expect(picker.onMentionSelect(choices[1])).toEqual({ kind: 'image', url: extra.url, index: 1 })
  expect(graph().edges).toEqual([])
})
