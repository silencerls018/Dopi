import { describe, expect, it } from 'vitest'
import type { CanvasChatReference } from '../../../../electron/shared/canvasChat'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { canvasReferenceAliases, canvasReferenceHref, canvasReferenceRemarkPlugin, collapsedGroupsForReference, createCanvasChatReferenceSelector,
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
