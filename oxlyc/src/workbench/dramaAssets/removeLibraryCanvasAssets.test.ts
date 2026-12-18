import { afterEach, expect, it, vi } from 'vitest'
import { buildDramaCardReference } from '../../../electron/shared/drama/cardReference'
import { encodeMention } from '../assets/promptMentions'
import { registerLinkedAssetRemoval } from '../generationCanvas/events/linkedAssetRemoval'
import type { GenerationCanvasNode as Node } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { releaseProjectCanvases, useProjectCanvasStore } from '../project/projectCanvasStore'
import type { ProjectGenerationCanvasEntry as Entry } from '../project/projectRecordSchema'
import { countLibraryCanvasImpact, removeLibraryCanvasAssets } from './removeLibraryCanvasAssets'

const graph = useGenerationCanvasStore.getState
const project = useProjectCanvasStore.getState
const url = 'oxlyc-local://asset/p/shared.png'
const old = 'oxlyc-local://asset/p/older.png'
const chip = encodeMention(url)
const home = { nodeId: 'origin', assetId: 'hero' }
const position = { x: 0, y: 0 }
const image = (id: string, assetId?: string): Node => ({ id, title: '演员', kind: 'image', categoryId: 'cast',
  position, result: { type: 'image', url, id: 'img', createdAt: 1 }, ...(assetId && { meta: { dramaAssetId: assetId } }) })
const shot = (id: string, patch?: Partial<Node>): Node => ({ id, title: '原镜头', position, kind: 'video', categoryId: 'shots', ...patch })
const scene = (id: string, nodes: Node[], links?: Entry['dramaCategoryLinks']): Entry => ({
  id, name: id, createdAt: 1, updatedAt: 1, snapshot: { nodes, edges: [], groups: [] }, dramaCategoryLinks: links,
})
function open(...canvases: Entry[]) {
  useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: canvases[0].id, canvases })
  graph().restoreSnapshot(canvases[0].snapshot)
}
afterEach(() => { releaseProjectCanvases(); graph().restoreSnapshot({ nodes: [], edges: [], groups: [] }) })

it('detaches the current display name of an imported node whose old tag used the canonical name', () => {
  const origin = { ...image('origin', 'hero'), title: '远空（残骸）', meta: { dramaAssetId: 'hero', dramaDisplayName: '远空' } }
  const legacy = shot('imported', { prompt: '[素材引用]\n@远空 远空（残骸），星云；',
    meta: { videoAssetBindings: [{ id: 'old', nodeId: 'origin', canvasId: 'a', tag: origin.title, name: origin.title }] } })
  open(scene('a', [origin, legacy], [home]))
  removeLibraryCanvasAssets('p', ['hero'])
  expect(graph().nodes.find(node => node.id === 'imported')?.prompt).toBe('[素材引用]\n远空 远空（残骸），星云；')
})

it('counts and removes exactly one original and its references across scenes, including explicitly pinned versions', () => {
  const shared = { nodeId: 'shared', assetId: 'hero2' }
  const first = { name: '演员', url, canvasId: 'a', nodeId: 'origin', ordinal: 0 }
  const second = { ...first, nodeId: 'shared', ordinal: 1 }
  const a = scene('a', [image('origin'), image('shared', 'hero2'), shot('video', {
    prompt: chip + ' 演员上场 ' + chip + ' 演员离场', references: ['origin', 'shared', url],
    meta: { magicReferenceBindings: [first, second], referenceImages: [url] },
  })], [home, shared])
  a.snapshot.edges = ['origin', 'shared'].map(source => ({ id: source + '-wire', source, target: 'video' }))
  a.snapshot.groups.push({ id: 'g', categoryId: 'cast', name: 'g', createdAt: 1, updatedAt: 1, nodeIds: ['origin', 'shared'],
    inputLinks: [{ sourceNodeId: 'origin' }], outputLinks: [{ targetNodeId: 'origin' }] })
  const remote = shot('remote', { prompt: chip + ' 演员，远景', references: [url],
    meta: { videoAssetBindings: [{ id: 'node:a:origin', canvasId: 'a', nodeId: 'origin' }] } })
  const pinned = shot('fixed', { prompt: encodeMention(old) + ' 旧造型',
    meta: { videoAssetBindings: [{ id: 'hero:image:v1', referencePolicy: 'pinned', imageUrl: old }], referenceImages: [old, url] } })
  const independent = shot('independent', { prompt: chip, references: [url], meta: { referenceImages: [url] } })
  const b = scene('b', [image('origin', 'hero2'), remote, pinned, independent])
  b.snapshot.edges.push({ id: 'wire', source: 'origin', target: 'independent' })
  const c = scene('c', [independent])
  open(a, b, c)
  graph().selectNodes(['origin', 'shared'])
  useGenerationCanvasStore.setState({ pendingConnectionSourceId: 'origin', pendingConnectionSourceSide: 'left' })
  graph().updateNode('video', { title: '未保存的新镜头名' })
  const saved = structuredClone([a, b, c])
  const revision = graph().persistRevision
  const spy = vi.fn()
  const stop = registerLinkedAssetRemoval(spy)
  try {
    expect(countLibraryCanvasImpact('p', ['hero', 'hero'])).toEqual({ nodes: 1, shots: 3 })
    expect(graph().persistRevision).toBe(revision)
    expect(project().canvases).toEqual(saved)
    removeLibraryCanvasAssets('p', ['hero'])
    expect(spy).not.toHaveBeenCalled()
  } finally { stop() }
  expect([a, b, c]).toEqual(saved)
  expect(graph().selectedNodeIds).toEqual(['shared'])
  expect(graph().pendingConnectionSourceId).toBe('')
  expect(graph().nodes.map(node => node.id)).toEqual(['shared', 'video'])
  expect(graph().nodes[1]).toMatchObject({ title: '未保存的新镜头名', references: ['shared', url],
    meta: { magicReferenceBindings: [{ ...second, ordinal: 0 }], referenceImages: [url] } })
  expect(graph().nodes[1].prompt?.split(chip)).toHaveLength(2)
  expect(graph().edges.map(edge => edge.source)).toEqual(['shared'])
  expect(graph().groups[0]).toMatchObject({ nodeIds: ['shared'], inputLinks: [], outputLinks: [] })
  const [live, sibling, untouched] = project().canvases
  expect(live.dramaCategoryLinks).toEqual([shared])
  expect(live.snapshot).toEqual(graph().readDocumentSnapshot())
  expect(sibling.snapshot.nodes[1]).toMatchObject({ references: [], meta: { videoAssetBindings: [] } })
  expect(sibling.snapshot.nodes[1].prompt).not.toContain(chip)
  expect(sibling.snapshot.nodes[2]).toMatchObject({ meta: { videoAssetBindings: [], referenceImages: [url] } })
  expect(sibling.snapshot.nodes[2].prompt).not.toContain(encodeMention(old))
  expect(sibling.snapshot.nodes[3]).toBe(independent)
  expect(sibling.snapshot.edges).toBe(b.snapshot.edges)
  expect(untouched).toBe(c)
  expect(graph().persistRevision).toBe(revision + 1)
  removeLibraryCanvasAssets('p', ['hero'])
  expect(graph().persistRevision).toBe(revision + 1)
  graph().undo()
  expect(graph().nodes.map(node => node.id)).toEqual(['shared', 'video'])
  expect(graph().nodes[1].title).toBe('原镜头')
  expect(graph().edges.map(edge => edge.source)).toEqual(['shared'])
  graph().redo()
  expect(graph().nodes.map(node => node.id)).toEqual(['shared', 'video'])
  expect(graph().nodes[1].title).toBe('未保存的新镜头名')
})

it('clears a sole template, stale links and a whole family of looks in unopened scenes without touching another editor', () => {
  const template = { ...image('template', 'winter'), result: undefined, meta: { dramaAssetId: 'winter', groupKey: 'drama:character:library' } }
  const a = scene('a', [image('origin')], [home, { assetId: 'summer', nodeId: 'gone', awaitingFinal: true }])
  const b = scene('b', [template, shot('video', {
    prompt: encodeMention(buildDramaCardReference('p', 'summer', '夏装')) + ' ' + encodeMention(buildDramaCardReference('q', 'winter', '冬装')),
  })])
  open(a, b)
  useGenerationCanvasStore.setState({ isReady: false, nodes: [shot('unrelated')] })
  const saved = project()
  removeLibraryCanvasAssets('q', ['hero'])
  removeLibraryCanvasAssets('p', [])
  expect(project()).toBe(saved)
  expect(countLibraryCanvasImpact('p', ['hero', 'summer', 'winter'])).toEqual({ nodes: 2, shots: 1 })
  removeLibraryCanvasAssets('p', ['hero', 'summer', 'winter'])
  expect(project().canvases[0].snapshot.nodes).toEqual([])
  expect(project().canvases[0].dramaCategoryLinks).toEqual([])
  const remaining = project().canvases[1].snapshot.nodes
  expect(remaining).toHaveLength(1)
  expect(remaining[0].prompt).toBe('夏装 ' + encodeMention(buildDramaCardReference('q', 'winter', '冬装')))
  expect(graph().nodes.map(node => node.id)).toEqual(['unrelated'])
})

it('retains independent copies, replacement uploads, shared originals and running jobs', () => {
  const detached = { ...image('duplicate', 'hero'), derivedFrom: 'origin' }
  const job = { ...image('job', 'busy'), status: 'running' as const }
  const moved = { ...image('moved', 'moved'), categoryId: 'shots' as const }
  const replacement = image('new', 'replaced')
  const other = image('other', 'separate')
  const links = [home, { nodeId: 'origin', assetId: 'separate' }, { nodeId: 'other', assetId: 'stale' },
    { nodeId: 'job', assetId: 'busy' }, { nodeId: 'moved', assetId: 'moved' },
    { nodeId: 'new', assetId: 'replaced', verifiedCopy: { nodeUrl: old, finalUrl: old } }]
  const a = scene('a', [detached, job, moved, replacement, other, image('origin'), shot('video')], links)
  a.snapshot.edges = ['duplicate', 'other', 'origin', 'moved', 'new'].map(source => ({ id: source + '-wire', source, target: 'video' }))
  open(a)
  graph().updateNode('job', { status: 'running' })
  const ids = ['hero', 'busy', 'moved', 'replaced', 'stale']
  expect(countLibraryCanvasImpact('p', ids)).toEqual({ nodes: 0, shots: 0 })
  removeLibraryCanvasAssets('p', ids)
  expect(project().canvases[0].dramaCategoryLinks).toEqual([links[1]])
  expect(graph().nodes.map(node => node.id)).toEqual(a.snapshot.nodes.map(node => node.id))
  expect(graph().edges).toEqual(a.snapshot.edges)
  expect(graph().nodes.slice(0, 4).every(node => node.result?.url === url && !node.meta?.dramaAssetId)).toBe(true)
  expect(graph().nodes[1].status).toBe('running')
  expect(graph().nodes[4].meta?.dramaAssetId).toBe('separate')
})

it('scrubs an earlier undo even if the original and its reference are already absent from the live canvas', () => {
  open(scene('a', [image('origin'), shot('video')], [home]))
  graph().deleteNode('origin')
  expect(graph().canUndo).toBe(true)
  removeLibraryCanvasAssets('p', ['hero'])
  graph().undo()
  expect(graph().nodes.map(node => node.id)).toEqual(['video'])
  expect(project().canvases[0].dramaCategoryLinks).toEqual([])
})

it('preserves a superseded managed upload and cleans old director/crew bindings before reopening the scene', () => {
  const previous = { ...image('prior', 'hero'), meta: { dramaAssetId: 'hero', dramaCategoryImage: url } }
  const original = { ...image('origin', 'hero'), meta: { dramaAssetId: 'hero', assetId: 'old-role' } }
  const a = scene('a', [previous, original], [home])
  const b = scene('b', [
    shot('director', { prompt: chip + ' 演员入场', meta: { directorReferenceTags: ['@演员'],
      directorReferenceBindings: [{ assetId: 'hero', tag: '@演员', url }] } }),
    shot('crew', { prompt: '@演员 入场', meta: { crewReferenceRequests: [{ name: '演员', assetId: 'hero' }] } }),
    shot('old', { prompt: chip + ' 演员转身', meta: { videoAssetBindings: [{ id: 'hero' }] } }),
  ])
  open(a, b)
  expect(countLibraryCanvasImpact('p', ['hero'])).toEqual({ nodes: 1, shots: 3 })
  removeLibraryCanvasAssets('p', ['hero'])
  expect(graph().nodes.map(node => node.id)).toEqual(['prior'])
  expect(graph().nodes[0].result?.url).toEqual(url)
  graph().restoreSnapshot(project().canvases[1].snapshot)
  expect(graph().nodes[0].meta).toMatchObject({ directorReferenceBindings: [], directorReferenceTags: [] })
  expect(graph().nodes[1].meta).toMatchObject({ crewReferenceRequests: [] })
  expect(graph().nodes[2].meta).toMatchObject({ videoAssetBindings: [] })
  expect(graph().nodes.every(node => !node.prompt?.includes('@') && node.prompt?.includes('演员'))).toBe(true)
})

it('removes only linked originals on a malformed legacy scene without changing an untouched sibling', () => {
  const legacy = scene('b', [image('origin'), shot('old')], [home])
  legacy.snapshot.nodes.unshift(null as unknown as Node)
  const untouched = scene('c', [null as unknown as Node, image('unrelated')])
  open(scene('a'), legacy, untouched)
  expect(countLibraryCanvasImpact('p', ['hero'])).toEqual({ nodes: 1, shots: 0 })
  removeLibraryCanvasAssets('p', ['hero'])
  expect(project().canvases[1].snapshot.nodes.map(node => node.id)).toEqual(['old'])
  expect(project().canvases[2]).toBe(untouched)
})
