import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { CanvasCategoryReferences } from './CanvasCategoryReferences'
import { categoryNodeName } from './categoryNodeName'

vi.mock('./categoryMoveFeedback', () => ({ focusCategoryNode: vi.fn() }))
vi.mock('../../assets/useDramaVideoReferences', () => ({
  useDramaVideoReferences: () => ({ cards: [
    { id: 'space', name: '远空', category: 'scene', aliases: ['深空'], imageUrl: 'oxlyc-local://asset/proj/sky.png' },
    { id: 'lead', name: '程安', category: 'character', aliases: [], videoProvisional: true, imageVersionId: 'lead:image:temp',
      imageUrl: 'oxlyc-local://asset/proj/temp.png', finalImageUrl: 'oxlyc-local://asset/proj/final.png' },
  ] }),
}))
vi.mock('../../project/projectCanvasStore', () => ({
  useProjectCanvasStore: (selector: (state: unknown) => unknown) => selector({ projectId: 'proj', activeCanvasId: 'here' }),
}))
vi.mock('../../workbenchStore', () => ({
  useWorkbenchStore: (selector: (state: unknown) => unknown) => selector({ categories: [
    { id: 'shots', name: 'Shots', iconName: 'IconLayoutRows' },
    { id: 'cast', name: 'Cast', iconName: 'IconUser' },
    { id: 'scene', name: 'Scene', iconName: 'IconPhoto' },
    { id: 'cat-8', name: 'Favourites', iconName: 'IconTag' },
    { id: 'hidden', name: 'Hidden', isHidden: true },
  ] }),
}))
vi.mock('react-i18next', async original => ({
  ...await original<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string, values: { count?: number; target?: string }) =>
    values?.target ? 'Go to ' + values.target : values?.count ? 'References ' + values.count : key }),
}))

const shot: GenerationCanvasNode = { id: 'shot', title: '03', kind: 'video', position: { x: 500, y: 100 } }
const cast: GenerationCanvasNode = { id: 'robot', categoryId: 'cast', title: '小白', kind: 'image', position: { x: 0, y: 0 },
  result: { id: 'image', type: 'image', url: 'https://example.test/original', thumbnailUrl: 'https://example.test/thumb', createdAt: 0 } }
const edge: GenerationCanvasEdge = { id: 'ref', source: cast.id, target: shot.id }
const saved = { nodeId: cast.id, canvasId: 'here', name: cast.title, tag: cast.title, imageUrl: cast.result!.url }
const chip = encodeMention(saved.imageUrl!)
const draft = { ...shot, prompt: '[素材引用]\n' + chip + ' 小白；', meta: { videoAssetBindings: [saved] } }
function renderDraft(target: GenerationCanvasNode = draft, sources: GenerationCanvasNode[] = [cast], edges: GenerationCanvasEdge[] = []) {
  return render({ targets: [target], allNodes: [target, ...sources], edges })
}
function render(overrides: Partial<React.ComponentProps<typeof CanvasCategoryReferences>> = {}) {
  return renderToStaticMarkup(<CanvasCategoryReferences activeCategoryId="shots" allNodes={[shot, cast]} edges={[edge]}
    targets={[shot]} selectedId={shot.id} zoom={1} offsetX={0} stageWidth={1000} {...overrides} />)
}

describe('cross-category references', () => {
  it('keeps the old final reachable while a video temporary image exists without redirecting a pinned version', () => {
    const linked = (file: string, id = 'lead', imageUrl?: string) => renderDraft({ ...shot,
      prompt: '[素材引用]\n' + encodeMention('oxlyc-local://asset/proj/' + file + '.png') + ' 程安；',
      meta: { videoAssetBindings: [{ id, name: '程安', tag: '程安', imageUrl }] },
    }, [])
    expect(linked('final')).toContain('magicReferenceDramaLibrary · 程安')
    expect(linked('temp')).toContain('magicReferenceDramaLibrary · 程安')
    expect(linked('final', 'lead:image:temp')).toBe('')
    expect(linked('final', 'lead', 'oxlyc-local://asset/proj/temp.png')).toBe('')
    expect(linked('unrelated')).toBe('')
  })
  it('links a saved file directly to its library card without adding a canvas source or using stale names', () => {
    const url = 'oxlyc-local://asset/proj/sky.png'
    const row = { id: 'space', name: '远空', tag: '深空', imageUrl: url, referencePolicy: 'follow' }
    const target = { ...shot, prompt: '[素材引用]\n' + encodeMention(url) + ' 深空；', meta: { videoAssetBindings: [row] } }
    expect(renderDraft(target, [])).toContain('magicReferenceDramaLibrary · 远空')
    const classified = { ...cast, title: '远空', categoryId: 'scene', meta: { dramaAssetId: 'space' }, result: { ...cast.result!, url } }
    expect(renderDraft(target, [classified])).toContain('Scene · 远空')
    expect(renderDraft(target, [{ ...classified, result: cast.result }])).toContain('magicReferenceDramaLibrary · 远空')
    expect(renderDraft({ ...target, prompt: '[素材引用]\n@深空' }, [])).toBe('')
    expect(renderDraft({ ...target, meta: { videoAssetBindings: [{ ...row, id: 'gone' }] } }, [])).toBe('')
    expect(renderDraft({ ...target, meta: { ...target.meta, magicReferencePendingChoices: [{ name: '深空', mediaKind: 'image' }] } }, [])).toBe('')
    const local = { ...cast, result: { ...cast.result!, url } }
    expect(renderDraft(target, [local], [edge])).not.toContain('aria-haspopup')
  })
  it('keeps raw import identifiers in the hover text only, including incomplete UUIDs', () => {
    const title = 'u1234567890_Real_studio_photographs_of_a_breathtakingly_beaut_6ebd3a1b-40e6-460e-adb4-716c'
    const imported = { ...cast, title, meta: { fileName: title + '.jpg' } }
    const html = render({ allNodes: [shot, imported] })
    expect(html).toContain('title="Cast · ' + title + '"')
    expect(html.replace(/title="[^"]*"/g, '')).not.toContain(title)
    expect(categoryNodeName(imported)).toBe('')
    expect(categoryNodeName({ ...imported, meta: { dramaDisplayName: '女主' } })).toBe('女主')
    expect(categoryNodeName({ ...imported, result: { ...imported.result!, assetName: '替身' } })).toBe('替身')
    expect(categoryNodeName({ ...imported, meta: { canvasTitleOverride: true, dramaDisplayName: '女主' } })).toBe(title)
    expect(categoryNodeName({ title: 'a'.repeat(64) + '.webp' })).toBe('')
    expect(categoryNodeName({ title: '6ebd3a1b-40e6-460e-adb4-716cb4529f08' })).toBe('')
    expect(categoryNodeName({ title: '造型.03_雨夜', meta: { dramaDisplayName: '女主' } })).toBe('造型.03_雨夜')
  })

  it('shows one reference on the receiving card only and never fetches remote previews', () => {
    const html = render()
    expect(html).toContain('data-category-reference="shot"')
    expect(html).toContain('Go to Cast · 小白')
    expect(html).not.toContain('example.test')
    expect(html).not.toContain('data-compact')
    expect(render({ activeCategoryId: 'cast', targets: [cast] })).not.toContain('data-category-reference')
  })

  it('tracks movement and renaming with unchanged edges, including custom categories and legacy shots', () => {
    expect(render({ allNodes: [shot, { ...cast, title: 'New', categoryId: 'cat-8' }] })).toContain('Favourites · New')
    expect(render({ allNodes: [shot, { ...cast, categoryId: undefined }] })).toBe('')
    expect(render({ activeCategoryId: 'cast', targets: [cast], selectedId: cast.id, edges: [{ ...edge, source: shot.id, target: cast.id }] }))
      .toContain('Shots · 03')
  })

  it('groups distinct sources in slot order, deduplicating first and last edges by ID only', () => {
    const other = { ...cast, id: 'another', categoryId: 'cat-8' }
    const html = render({ allNodes: [shot, cast, other], edges: [
      { ...edge, mode: 'first_frame', order: 2 },
      { ...edge, id: 'ref-2', mode: 'last_frame', order: 3 },
      { ...edge, id: 'ref-3', source: other.id, order: 1 },
    ] })
    expect(html.match(/data-category-reference=/g)).toHaveLength(1)
    expect(html).toContain('Favourites · 小白')
    expect(html).toContain('References 2')
    expect(html).toContain('aria-haspopup="menu"')
    expect(render({ edges: [edge, { ...edge, id: 'last', mode: 'last_frame' }] })).not.toContain('aria-haspopup')
  })

  it('navigates to the exact saved image when a shot has its reference chip but no wire', () => {
    const renamed = { ...cast, title: '新名称' }
    const html = renderDraft(draft, [renamed])
    expect(html).toContain('Go to Cast · 新名称')
    expect(html).not.toContain('example.test')
    expect(renderDraft({ ...draft, prompt: '【参考图锚定】\n' + chip + ' 小白' })).toContain('Go to Cast · 小白')
    expect(renderDraft(draft, [cast], [edge])).not.toContain('aria-haspopup')
  })

  it('preserves first/last-frame precedence and distinct source nodes even if they share an image', () => {
    const first = { ...cast, id: 'first', title: '首帧', categoryId: 'cat-8' }
    const html = renderDraft(draft, [cast, first], [
      { ...edge, source: first.id, mode: 'first_frame' },
      { ...edge, id: 'last', source: first.id, mode: 'last_frame' },
    ])
    expect(html).toContain('References 2')
    expect(html).toContain('Favourites · 首帧')
  })

  it('skips stale, removed, cross-canvas and unmaterialized sources without guessing by name or filename', () => {
    for (const source of [
      { ...cast, result: undefined },
      { ...cast, result: { ...cast.result!, type: 'audio' as const } },
      { ...cast, result: { ...cast.result!, url: 'https://example.test/new' } },
      { ...cast, id: 'same-file-different-node' },
      { ...cast, categoryId: 'hidden' }, { ...cast, categoryId: 'shots' }, { ...cast, categoryId: 'audio' },
      { ...cast, meta: { projectReferenceProxy: true } },
    ]) expect(renderDraft(draft, [source])).toBe('')
    expect(renderDraft(draft, [])).toBe('')
    for (const row of [{ ...saved, canvasId: 'other' }, { ...saved, nodeId: undefined }, { ...saved, imageUrl: undefined }]) {
      expect(renderDraft({ ...draft, meta: { videoAssetBindings: [row] } })).toBe('')
    }
    for (const prompt of ['[素材引用]\n@小白', chip, '[素材引用]\n@小白\n[剧本原文]\n' + chip]) {
      expect(renderDraft({ ...draft, prompt })).toBe('')
    }
    expect(renderDraft({ ...draft, kind: 'image' })).toBe('')
    for (const imageUrl of ['oxlyc-local://asset/other/p.png', 'oxlyc-card://asset/proj/empty-card']) {
      expect(renderDraft({ ...draft, prompt: '[素材引用]\n' + encodeMention(imageUrl),
        meta: { videoAssetBindings: [{ ...saved, imageUrl }] } }, [{ ...cast, result: { ...cast.result!, url: imageUrl } }])).toBe('')
    }
  })

  it('respects a deleted choice or disconnected wire without hiding an actual edge', () => {
    for (const state of [
      { magicReferencePendingChoices: [{ name: saved.name, mediaKind: 'image' }] },
      { magicReferencePendingChoices: [{ name: saved.name, nodeId: saved.nodeId, url: saved.imageUrl }] },
      { magicReferenceBindings: [{ name: saved.name, nodeId: saved.nodeId, canvasId: 'here', url: saved.imageUrl, ordinal: 0 }] },
    ]) {
      const target = { ...draft, meta: { ...draft.meta, ...state } }
      expect(renderDraft(target)).toBe('')
      expect(renderDraft(target, [cast], [edge])).toContain('Go to Cast · 小白')
    }
  })

  it('skips unavailable, collapsed, off-screen and non-incident targets', () => {
    expect(render({ targets: [] })).toBe('')
    expect(render({ allNodes: [shot, { ...cast, categoryId: 'hidden' }] })).toBe('')
    expect(render({ allNodes: [shot, { ...cast, meta: { projectReferenceProxy: true } }] })).toBe('')
    expect(render({ edges: [{ ...edge, source: 'deleted' }] })).toBe('')
    expect(render({ selectedId: '' })).toBe('')
    expect(render({ zoom: .4 })).toContain('data-compact')
  })

  it('shows only the current target, regardless of how many other nodes use the same source', () => {
    const second = { ...shot, id: 'second', position: { x: 750, y: 500 } }
    const props = { targets: [shot, second], allNodes: [shot, second, cast], edges: [edge, { ...edge, id: 'other', target: second.id }] }
    const html = render({ ...props, selectedId: second.id })
    expect(html).not.toContain('data-category-reference="shot"')
    expect(html).toContain('data-category-reference="second"')
    expect(render({ ...props, selectedId: cast.id })).toBe('')
  })

  it('uses a small badge when there is a neighbouring card on the left', () => {
    const neighbour = { ...shot, id: 'other', position: { x: 0, y: 100 }, size: { width: 360, height: 300 } }
    expect(render({ allNodes: [shot, neighbour, cast], targets: [shot, neighbour] })).toContain('data-compact')
  })

  it('switches sides near the viewport edge so the reference can still be reached', () => {
    expect(render({ offsetX: -460 })).toContain('data-right="true"')
  })
})
