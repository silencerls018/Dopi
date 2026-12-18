import { describe, expect, it, vi } from 'vitest'
import type { CanvasChatReference } from '../../../../electron/shared/canvasChat'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { activateCanvasChatReference, canvasReferenceAliases, canvasReferenceHref, canvasReferenceRemarkPlugin, collapsedGroupsForReference, createCanvasChatReferenceSelector,
  resolveCanvasChatReference, splitCanvasReferenceText, uniqueCanvasReferences } from './canvasChatReferences'

const scope = { projectId: 'p', canvasId: 'c' }
const ref = (id: string, label = '角色卡.png'): CanvasChatReference => ({ kind: 'node', id, label, ...scope })
const node = (id: string, title = '角色卡.png', categoryId = 'cast'): GenerationCanvasNode => ({ id, title, categoryId, kind: 'image', position: { x: 0, y: 0 } })
const group = (id: string, nodeIds: string[], parentGroupId?: string): NodeGroup => ({ id, name: id, nodeIds, categoryId: 'cast', collapsed: true, parentGroupId, createdAt: 1, updatedAt: 1 })

describe('canvas chat resource identities', () => {
  it('never resolves a same ID from another canvas or project', () => {
    const nodes = [node('n')]
    expect(resolveCanvasChatReference(ref('n'), { ...scope, canvasId: 'other' }, nodes, []).unavailable).toBe('其他画布')
    expect(resolveCanvasChatReference(ref('n'), { ...scope, projectId: 'other' }, nodes, []).unavailable).toBe('其他项目')
    expect(resolveCanvasChatReference(ref('removed'), scope, nodes, []).unavailable).toBe('素材已移除')
  })
  it('reads an edited target from the recorded canvas and switches only when that exact node is activated', () => {
    const target = { ...ref('shared'), canvasId: 'b' }
    const missingReference = { ...ref('only-in-current'), canvasId: 'b' }
    const otherProject = { ...target, projectId: 'another-project' }
    const canvases = [
      { id: 'b', name: '01B', snapshot: { nodes: [node('shared', '改名后的镜头')] } },
      { id: 'c', name: '01C', snapshot: { nodes: [node('shared'), node('only-in-current')] } },
    ]
    const select = createCanvasChatReferenceSelector([target, missingReference, otherProject], scope, canvases)
    const [edited, missing, foreign] = select({ nodes: canvases[1].snapshot.nodes, groups: [] })
    expect(edited).toMatchObject({ label: '改名后的镜头', destinationCanvasName: '01B', nodeIds: ['shared'] })
    expect(missing.unavailable).toBe('素材已移除')
    expect(foreign.unavailable).toBe('其他项目')
    const project = { projectId: 'p', activeCanvasId: 'c', canvases }
    const switchCanvas = vi.fn((id: string) => { project.activeCanvasId = id; return true })
    const focus = vi.fn(() => { expect(project.activeCanvasId).toBe('b') })
    for (const rejected of [missing, foreign]) activateCanvasChatReference(rejected, project, switchCanvas, focus)
    // The node or the project may have changed between rendering the receipt and clicking it.
    activateCanvasChatReference(edited, { ...project, projectId: 'another-project' }, switchCanvas, focus)
    activateCanvasChatReference(edited, { ...project, canvases: [canvases[1]] }, switchCanvas, focus)
    activateCanvasChatReference(edited, { ...project, canvases: [{ ...canvases[0], snapshot: { nodes: [node('new-id', edited.label)] } }] }, switchCanvas, focus)
    expect(switchCanvas).not.toHaveBeenCalled()
    expect(focus).not.toHaveBeenCalled()
    activateCanvasChatReference(edited, project, () => false, focus)
    expect(focus).not.toHaveBeenCalled()
    activateCanvasChatReference(edited, project, switchCanvas, focus)
    expect(switchCanvas).toHaveBeenCalledExactlyOnceWith('b')
    expect(focus).toHaveBeenCalledWith(target, true)
    activateCanvasChatReference(edited, project, switchCanvas, focus)
    expect(switchCanvas).toHaveBeenCalledTimes(1)
    expect(focus).toHaveBeenLastCalledWith(target, false)
  })
  it('previews the image in a saved receipt even when another canvas has the same node ID and title', () => {
    const receipt = { ...ref('shared', '听证室场景图'), canvasId: '01B' }
    const generated = { ...node('shared', receipt.label), result: { type: 'image' as const, id: 'r', url: '01b.png', createdAt: 1 } }
    const current = { nodes: [{ ...generated, result: { ...generated.result, url: '02.png' } }], groups: [] }
    const origin = { id: '01B', name: '01B 听证室里的半句话', snapshot: { nodes: [generated] } }
    const [target] = createCanvasChatReferenceSelector([receipt], scope, [origin])(current)
    expect(target.destinationCanvasName).toBe(origin.name)
    expect(target.node?.result?.url).toBe('01b.png')
    const [removed] = createCanvasChatReferenceSelector([receipt], scope, [])(current)
    expect(removed.unavailable).toBe('原画布已移除')
    expect(removed.node).toBeUndefined()
  })
  it('navigates a saved group receipt to its own canvas members after rechecking them', () => {
    const receipt = { ...ref('assets'), canvasId: '01B', kind: 'group' as const }
    const canvas = { id: '01B', name: '01B', snapshot: { nodes: [node('original')], groups: [group('assets', ['original'])] } }
    const current = { nodes: [node('other')], groups: [group('assets', ['other'])] }
    const [target] = createCanvasChatReferenceSelector([receipt], scope, [canvas])(current)
    expect(target.nodeIds).toEqual(['original'])
    const project = { projectId: scope.projectId, activeCanvasId: scope.canvasId, canvases: [canvas] }
    const switchCanvas = vi.fn(() => true), focus = vi.fn()
    activateCanvasChatReference(target, { ...project, canvases: [{ ...canvas, snapshot: { nodes: [], groups: canvas.snapshot.groups } }] }, switchCanvas, focus)
    expect(switchCanvas).not.toHaveBeenCalled()
    activateCanvasChatReference(target, project, switchCanvas, focus)
    expect(switchCanvas).toHaveBeenCalledExactlyOnceWith('01B')
    expect(focus).toHaveBeenCalledWith(receipt, true)
  })
  it('resolves by ID after rename and keeps a historical alias without stripping extensions', () => {
    const resolved = resolveCanvasChatReference(ref('n', '角色.v2.png'), scope, [node('n', '主角.v3.png')], [])
    expect(resolved.label).toBe('主角.v3.png')
    const aliases = canvasReferenceAliases([resolved])
    expect(aliases.get('角色.v2.png')?.id).toBe('n')
    expect(aliases.get('主角.v3.png')?.id).toBe('n')
  })
  it('does not guess an inline reference for ambiguous duplicate filenames', () => {
    const references = [ref('a'), ref('b')].map(reference => resolveCanvasChatReference(reference, scope, [node('a'), node('b')], []))
    expect(canvasReferenceAliases(references).has('角色卡.png')).toBe(false)
    expect(uniqueCanvasReferences([ref('a'), ref('a'), { ...ref('a'), kind: 'group' }])).toHaveLength(2)
  })
  it('collects nested group members, excludes another category and expands every collapsed ancestor', () => {
    const groups = [group('parent', []), group('child', ['a', 'b', 'x'], 'parent')]
    const nodes = [node('a'), node('b'), node('x', 'Other', 'shots')]
    const target = resolveCanvasChatReference({ ...ref('parent'), kind: 'group' }, scope, nodes, groups)
    expect(target.nodeIds).toEqual(['a', 'b'])
    expect(collapsedGroupsForReference(target, groups)).toEqual(['parent', 'child'])
    const single = resolveCanvasChatReference(ref('a'), scope, nodes, groups)
    expect(collapsedGroupsForReference(single, groups)).toEqual(['parent', 'child'])
    expect(resolveCanvasChatReference({ ...ref('empty'), kind: 'group' }, scope, nodes, [group('empty', [])]).unavailable).toBe('分组为空')
  })
  it('skips graph lookups for chat updates, but recomputes when either nodes or groups change', () => {
    const nodes = [node('a'), node('b')]
    const groups = [group('pair', ['a'])]
    const external = [node('a', '另一场次')]
    const select = createCanvasChatReferenceSelector([
      ref('a'), { ...ref('pair'), kind: 'group' }, { ...ref('a'), canvasId: 'other' },
    ], scope, [{ id: 'other', name: 'B', snapshot: { nodes: external } }])
    const lookups = [vi.spyOn(nodes, 'find'), vi.spyOn(groups, 'find'), vi.spyOn(external, 'find')]
    const first = select({ nodes, groups })
    expect(first[1].nodeIds).toEqual(['a'])
    expect(first[2].label).toBe('另一场次')
    for (const lookup of lookups) {
      expect(lookup).toHaveBeenCalled()
      lookup.mockClear()
    }
    for (let i = 0; i < 50; i++) {
      const state = { nodes, groups, generationAiDraft: String(i) }
      expect(select(state)).toBe(first)
    }
    for (const lookup of lookups) expect(lookup).not.toHaveBeenCalled()
    const edited = [group('pair', ['b'])]
    expect(select({ nodes, groups: edited })[1].nodeIds).toEqual(['b'])
    expect(select({ nodes: [nodes[0]], groups: edited })[1].unavailable).toBe('分组为空')
  })
  it('refreshes a text preview after editing only the document', () => {
    const select = createCanvasChatReferenceSelector([ref('n')], scope)
    const text = { ...node('n'), kind: 'text' as const, prompt: '续写' }
    const initial = select({ nodes: [text], groups: [] })
    const contentJson = { type: 'doc' as const, content: [{ type: 'paragraph', content: [{ type: 'text', text: '已修改' }] }] }
    const edited = select({ nodes: [{ ...text, contentJson }], groups: [] })
    expect(edited).not.toBe(initial)
    expect(edited[0].node?.contentJson).toBe(contentJson)
  })

  it('keeps render identity through drags but refreshes rename, deletion and actual media changes', () => {
    const select = createCanvasChatReferenceSelector([ref('n')], scope)
    const original = node('n')
    const first = select({ nodes: [original], groups: [] })
    expect(select({ nodes: [{ ...original, position: { x: 300, y: 50 } }, node('unrelated')], groups: [] })).toBe(first)
    const renamed = select({ nodes: [{ ...original, title: '新名字' }], groups: [] })
    expect(renamed).not.toBe(first)
    const result = { id: 'r', type: 'image' as const, url: 'oxlyc-local://asset/p/new.png', createdAt: 1 }
    const generated = select({ nodes: [{ ...original, title: '新名字', result }], groups: [] })
    expect(generated).not.toBe(renamed)
    expect(generated[0].node?.result).toBe(result)
    expect(select({ nodes: [], groups: [] })[0].unavailable).toBe('素材已移除')
  })
})

describe('receipt-backed Markdown references', () => {
  const reference = ref('n', 'report.md')
  const aliases = new Map([['report.md', reference]])
  it('replaces complete known labels but not substrings in filenames or external paths', () => {
    const parts = splitCanvasReferenceText('Created report.md; old-report.md /other/report.md report.md.backup', aliases)
    expect(parts.filter(part => part.reference).map(part => part.text)).toEqual(['report.md'])
  })
  it('keeps code blocks and existing external links intact while linking plain text and inline code', () => {
    const tree = { type: 'root', children: [
      { type: 'paragraph', children: [{ type: 'text', value: 'See report.md' }, { type: 'inlineCode', value: 'report.md' }] },
      { type: 'code', value: 'report.md' },
      { type: 'link', url: 'https://example.com', children: [{ type: 'text', value: 'report.md' }] },
    ] }
    canvasReferenceRemarkPlugin(aliases)()(tree)
    expect(tree.children[0].children?.filter(child => child.type === 'link')).toHaveLength(2)
    expect(tree.children[1]).toEqual({ type: 'code', value: 'report.md' })
    expect(tree.children[2].url).toBe('https://example.com')
    expect(tree.children[2].children?.[0].type).toBe('text')
    expect(JSON.stringify(tree)).toContain(canvasReferenceHref(reference))
  })
})
