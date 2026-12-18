import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { Notifications } from '@mantine/notifications'
import '../../src/i18n'
import PromptEditor from '../../src/workbench/assets/PromptEditor'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { MagicReferenceButton } from '../../src/workbench/generationCanvas/nodes/MagicReferenceButton'
import { useNodeMentionSource } from '../../src/workbench/generationCanvas/nodes/useNodeMentionSource'
import { createDefaultGenerationCanvasSnapshot } from '../../src/workbench/generationCanvas/store/generationCanvasDefaults'
import { useGenerationCanvasStore as graph } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore as project } from '../../src/workbench/project/projectCanvasStore'
import { buildVideoGenerationRequest } from '../../src/workbench/generationCanvas/runner/videoActions'
import { resolveGenerationReferences } from '../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { buildDramaCardReference } from '../../electron/shared/drama/cardReference'
import { encodeMention } from '../../src/workbench/assets/promptMentions'
import { CanvasProjectAssetsSession } from '../../src/workbench/assets/CanvasProjectAssetsSession'
import { EditableNodeTitle } from '../../src/workbench/generationCanvas/nodes/render/EditableNodeTitle'
import { useCanvasComposerPreference } from '../../src/workbench/generationCanvas/store/canvasComposerPreference'
import { dramaReferenceAssets } from '../../src/workbench/assets/useDramaVideoReferences'
import type { DramaVideoAsset } from '../../electron/shared/drama/videoAssetDirectory'
import { sceneCharacterLooks } from '../../src/workbench/project/videoAssetCatalog'
import type { GenerationCanvasEdge } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'

const params = new URLSearchParams(location.search)
const name = params.get('name') || '参考稿'
const position = { x: 0, y: 0 }
const target: GenerationCanvasNode = {
  id: 'target', kind: 'video', categoryId: 'shots', title: '镜头 01', position,
  prompt: params.has('saved') ? '[素材引用]\n人物：' + encodeMention(location.origin + '/image/actor.png') +
    '\n道具：' + encodeMention(buildDramaCardReference('fixture', 'prop-id', name)) + '\n[正文]\n她拿起' + name + '。' :
    params.has('authored') ? '[素材引用]\n@' + name : '',
  meta: { modelKey: 'sixhome', modelVendor: 'sixhome', vendor: 'sixhome', archetype: { id: 'sixhome-video', modeId: 'reference' } },
}
function asset(id: string, categoryId: string, pending = false): GenerationCanvasNode {
  return {
    id, kind: 'image', categoryId, title: name, position,
    ...(!pending && { result: { id, type: 'image' as const, createdAt: 1, url: location.origin + '/image/' + id + '.png' } }),
  }
}
function canvas(id: string, nodes: GenerationCanvasNode[]) {
  return { id, name: id, createdAt: 0, updatedAt: 0, snapshot: { ...createDefaultGenerationCanvasSnapshot(), nodes } }
}
const local = asset('local-file', params.get('category') || 'prop', params.has('pending'))
const nodes = params.has('missing') ? [target] : [target, local]
const cards: DramaVideoAsset[] = []
const edges: GenerationCanvasEdge[] = []
let onChooseModel: (() => void) | undefined
if (params.has('timedOutProp')) {
  const imageUrl = 'oxlyc-local://asset/fixture/.oxlyc/drama-media/approved.png'
  const prop = { id: 'approved', name, category: 'prop' as const, aliases: [], sceneIds: ['1-1'],
    canvasIds: ['current'], imageUrl, finalImageUrl: imageUrl }
  cards.push(prop)
  local.status = 'recoverable'
  local.meta = { assetId: 'legacy-prop', groupKey: 'script:prop:道具' }
  const existing = { ...asset('existing', 'shots'), title: '站位' }
  nodes.push(existing, { ...asset('approved', 'prop'), meta: { dramaAssetId: prop.id, dramaDisplayName: name },
    result: { id: prop.id, type: 'image', url: imageUrl, createdAt: 1 } })
  edges.push({ id: 'existing-edge', source: existing.id, target: target.id, mode: 'reference', order: 0 })
  const videoAssetBindings = [{ id: local.meta.assetId, name, tag: name, nodeId: local.id, canvasId: 'current' }]
  const multiImage = { ...target.meta, videoAssetBindings }
  target.prompt = '[素材引用]\n@' + name + ' ' + name + '；\n\n[BGM & SOUND]'
  target.meta = { modelVendor: 'doubao-native-video', modelKey: 'doubao-native-video/seedance-2.0-mini',
    archetype: { id: 'doubao-native-video:doubao-native-video/seedance-2.0-mini', modeId: 'image_to_video' },
    nativeMedia: { id: 'seedance-2.0-mini', modes: ['image_to_video'], maxReferences: 1 }, videoAssetBindings }
  if (params.has('oldFrame')) {
    existing.result!.id = 'frame-last-1234'
    const bound = { nodeId: existing.id, canvasId: 'current', name: existing.title }
    target.meta.magicReferenceBindings = [{ ...bound, ordinal: 0, url: existing.result!.url, addedName: true }]
    target.meta.videoAssetBindings = [...videoAssetBindings, { ...bound, tag: existing.title,
      id: 'node:current:' + existing.id, imageUrl: existing.result!.url }]
  }
  onChooseModel = () => graph.getState().updateNode(target.id, { meta: multiImage })
}
if (params.has('managedNames')) {
  const fileName = 'fe1eb5da'.repeat(8) + '.png'
  local.meta = { fileName }
  const imageUrl = location.origin + '/image/' + fileName
  cards.push({ id: 'portrait', name, category: 'character', aliases: [], roleNames: [name],
    sceneIds: ['1-1'], canvasIds: ['current'], imageUrl })
}
if (params.has('approvedRole')) {
  const imageUrl = location.origin + '/image/approved.png'
  cards.push({ id: 'role', name, category: 'character', aliases: [], roleNames: [name], sceneIds: ['1-3'],
    canvasIds: [], imageUrl, finalImageUrl: imageUrl })
  const imported = params.has('imported')
  const url = local.result!.url!
  local.categoryId = imported ? 'shots' : 'cast'
  local.kind = imported ? 'asset' : 'image'
  local.result!.id = 'fixture:.oxlyc/media/file.png'
  local.meta = imported ? { fileName: name + '.png' } : { assetId: 'char-legacy' }
  const bound = { nodeId: local.id, canvasId: 'current', name }
  target.prompt = '[素材引用]\n' + (imported ? encodeMention(url) + ' ' + name : '@' + name) + ' ；'
  target.meta = { ...target.meta, videoAssetBindings: [{ ...bound, tag: name, imageUrl: url,
    id: imported ? 'node:current:' + local.id : 'char-legacy' }] }
  if (imported) {
    edges.push({ id: 'existing-edge', source: local.id, target: target.id, mode: 'reference' })
    target.meta.magicReferenceBindings = [{ ...bound, ordinal: 0, url, addedName: true }]
  }
  nodes.push({ ...asset('approved-role', 'cast'), meta: { dramaAssetId: 'role', dramaDisplayName: name },
    result: { id: 'role', type: 'image', url: imageUrl, createdAt: 2 } })
}
if (params.has('crossSceneFinal')) {
  const imageUrl = location.origin + '/image/approved-portrait.png'
  cards.push({ id: 'character-card', name, category: 'character', aliases: [name + '（酒红塔夫绸礼服）'],
    roleNames: [name], sceneIds: ['1-2'], canvasIds: [], imageUrl, finalImageUrl: imageUrl,
    imageVersionId: 'character-card:image:' + encodeURIComponent(imageUrl) })
}
if (params.has('published')) {
  const published = { ...asset('library-file', 'cast'), kind: 'asset' as const, title: name + '1-1',
    meta: { dramaAssetId: 'character-card', fileName: 'library-file.png', assetKind: 'image' } }
  const url = published.result!.url
  cards.push({ id: published.meta.dramaAssetId, name: published.title, category: 'character', aliases: [name],
    roleNames: [name], sceneIds: ['scene'], canvasIds: ['current'], sceneCanvases: { scene: 'current' }, imageUrl: url })
  Object.assign(local, { title: '上传的图片', kind: 'asset', categoryId: 'shots', meta: { assetKind: 'image', fileName: 'local-file.png' } })
  const savedMention = params.has('bound') && !params.has('retyped') ? encodeMention(url) + ' ' + name : '@' + name
  target.prompt = '[素材引用]\n' + savedMention + '，黑色长裙；\n[正文]\n她回过头。'
  target.meta = { ...target.meta, verifyVideoCardMentions: true,
    videoAssetBindings: [{ id: published.meta.dramaAssetId, name: published.title, tag: published.title },
      ...(params.has('bound') ? [{ id: published.meta.dramaAssetId, name: published.title, tag: name,
        imageUrl: url, nodeId: published.id, canvasId: 'current' }] : [])] }
  if (params.has('bound')) {
    nodes.push(published)
    edges.push({ id: 'existing-edge', source: published.id, target: target.id, mode: 'reference', order: 0 })
    target.meta.magicReferenceBindings = [{ name, url, nodeId: published.id, canvasId: 'current', ordinal: 0, addedName: true }]
  }
}
if (params.has('ambiguous')) nodes.push(asset('second-local-file', 'cast'))
if (params.has('replacement')) {
  nodes.push({ ...asset('replacement', 'prop'), title: '新图' })
  useCanvasComposerPreference.getState().setAutomaticReferences(true)
}
graph.getState().restoreSnapshot({ nodes, edges, groups: [], selectedNodeIds: [] })
const current = canvas('current', nodes)
const other = canvas('other', params.has('noSibling') ? [] : [asset('remote-file', 'shots')])
if (params.has('crossSceneFinal')) {
  current.name = '1-1'
  other.name = '1-2'
}
project.setState({
  projectId: 'fixture', activeCanvasId: 'current',
  canvases: [other, current],
})
Object.assign(window, { submissionFixture: {
  request: () => {
    const state = graph.getState()
    const node = state.nodes.find(item => item.id === target.id)!
    return buildVideoGenerationRequest(node, { videoCards: cards, references: resolveGenerationReferences(node, state) }).request
  },
  sources: () => graph.getState().edges.filter(edge => edge.target === target.id).map(edge => edge.source),
  state: () => ({ nodes: graph.getState().nodes.map(node => node.id), meta: graph.getState().nodes[0].meta }),
  undo: () => graph.getState().undo(),
  finishLocalImage: () => graph.getState().updateNode(local.id, { result: asset(local.id, 'prop').result }),
} })

function Example() {
  const node = graph(state => state.nodes.find(candidate => candidate.id === target.id)!)
  const upload = graph(state => state.nodes.find(candidate => candidate.id === local.id))
  const source = useNodeMentionSource(node, [])
  return <main style={{ margin: 40, maxWidth: 600 }}>
    {params.has('published') && upload && <EditableNodeTitle nodeId={upload.id} value={upload.title} />}
    {params.has('replacement') && <ReplacementControls />}
    <PromptEditor value={node.prompt || ''} onChange={prompt => graph.getState().updateNode(node.id, { prompt })}
      mentionCandidates={source.orderedMentionReferences} mentionSearch={source.mentionSearch} onMentionSelect={source.onMentionSelect} />
    <MagicReferenceButton node={node} assets={dramaReferenceAssets('fixture', cards)} sceneLooks={sceneCharacterLooks(cards, current.id, current.name)}
      onChooseModel={onChooseModel} compact />
    <output data-reference-urls={JSON.stringify(source.orderedMentionReferences.map(ref => ref.url))}>{node.prompt}</output>
  </main>
}

function ReplacementControls() {
  const replacement = graph(state => state.nodes.find(item => item.id === 'replacement')!)
  return <MantineProvider>
    <Notifications />
    <CanvasProjectAssetsSession />
    <EditableNodeTitle nodeId={replacement.id} value={replacement.title} />
    <button onClick={() => graph.getState().deleteNode(local.id)}>删除旧图</button>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<Example />)
