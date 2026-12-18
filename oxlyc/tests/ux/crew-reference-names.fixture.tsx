import React from 'react'
import { createRoot } from 'react-dom/client'
import { notificationsStore } from '@mantine/notifications'
import { buildDramaCardReference } from '../../electron/shared/drama/cardReference'
import { buildOxlycLocalAssetUrl } from '../../electron/shared/oxlycLocalAssetUrl'
import '../../src/i18n'
import { MagicReferenceButton } from '../../src/workbench/generationCanvas/nodes/MagicReferenceButton'
import { CanvasProjectAssetsSession } from '../../src/workbench/assets/CanvasProjectAssetsSession'
import '../../src/workbench/generationCanvas/nodes/nodeInlineComposer.css'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { switchProjectCanvas, useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { prepareVideoAssetPrompts } from '../../src/workbench/project/videoAssetPrompts'
import { encodeMention, projectPromptForDisplay } from '../../src/workbench/assets/promptMentions'
import { resolveGenerationReferences } from '../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { buildVideoGenerationRequest } from '../../src/workbench/generationCanvas/runner/videoActions'
import { currentMentionReferences } from '../../src/workbench/generationCanvas/nodes/mentionCandidates'
import { magicBindings } from '../../src/workbench/generationCanvas/model/magicReferenceBindings'
import PromptEditor from '../../src/workbench/assets/PromptEditor'
import type { AssetRef } from '../../src/workbench/assets/assetTypes'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'

const original = '- @城头帅帐 城头帅帐：帐内宽大的帅案。\n- @青龙 青龙：深色衣袍。\n- @青龙偃月刀 青龙偃月刀：长柄月牙刀刃。'
const adrian = 'ADRIAN CROSS'
const foreignAsset: AssetRef = { id: 'foreign-actor', kind: 'image', name: adrian, source: 'project',
  renderUrl: location.origin + '/image/foreign.png', origin: { source: 'project', projectId: 'foreign-project', relativePath: 'actors/foreign.png' } }
let adrianAssets: AssetRef[] = [foreignAsset]
const nodes: GenerationCanvasNode[] = [
  { id: 'video', kind: 'video', title: '对话', position: { x: 600, y: 0 }, categoryId: 'shots', prompt: original,
    meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } },
  ...['青龙', '青龙偃月刀'].map((title, index) => ({
    id: `image-${index}`, kind: 'image' as const, title, position: { x: 0, y: index * 300 }, categoryId: 'cast',
    result: { id: `result-${index}`, type: 'image' as const, url: `${location.origin}/image/${index}.png`, createdAt: 1 },
  })),
]
const first = { nodes, edges: [], groups: [] }
const second = { nodes: [
  { ...nodes[0], prompt: '@青龙。' },
  { ...nodes[1], id: 'other-image', result: { id: 'other-image', type: 'image' as const, url: location.origin + '/image/other.png', createdAt: 1 } },
  { ...nodes[1], id: 'medical-other-scene', title: '场馆医疗区',
    result: { id: 'other-scene-result', type: 'image' as const, url: location.origin + '/image/medical-other-scene.png', createdAt: 1 } },
], edges: [], groups: [] }
useProjectCanvasStore.setState({ projectId: new URLSearchParams(location.search).get('project') || 'reference-fixture', activeCanvasId: 'one', canvases: [
  { id: 'one', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: first },
  { id: 'two', name: '1-2', createdAt: 2, updatedAt: 2, snapshot: second },
] })
useGenerationCanvasStore.getState().restoreSnapshot(first)
Object.assign(window, { referenceAudit: {
  original,
  loadAdrianShot({ staleBinding = false, foreignCard = false, sibling = true, local = false, foreignNode = false, projectFile = false, listedFile = false } = {}) {
    const project = useProjectCanvasStore.getState()
    const cardId = 'drama-character-ADRIAN%20CROSS'
    const promptRef = foreignCard ? encodeMention(buildDramaCardReference('foreign-project', cardId, adrian)) : '@' + adrian
    const relativePath = listedFile ? '素材/未分类/ADRIAN CROSS.png' : '.oxlyc/drama-media/adrian-black-gold.png'
    const siblingUrl = projectFile ? buildOxlycLocalAssetUrl(project.projectId, relativePath)
      : location.origin + '/image/adrian-black-gold.png'
    const localUrl = location.origin + '/image/adrian-local.png'
    adrianAssets = listedFile ? [foreignAsset, { id: 'old-file', kind: 'image', name: adrian, source: 'project',
      renderUrl: siblingUrl, origin: { source: 'project', projectId: project.projectId, relativePath } }] : [foreignAsset]
    const shot: GenerationCanvasNode = { ...nodes[0], title: 'ADRIAN 参考镜头',
      prompt: '[素材引用]\n- ' + promptRef + ' ' + adrian + '；\n[正文]\n队长推开门。',
      meta: { modelKey: 'sixhome', modelVendor: 'sixhome', vendor: 'sixhome',
        archetype: { id: 'sixhome-video', modeId: 'reference', variantId: 'seedance-2.0-standard' },
        ...(staleBinding && { videoAssetBindings: [{ id: 'black-gold-card', name: 'ADRIAN CROSS17', tag: adrian,
          imageUrl: siblingUrl, canvasId: 'one', nodeId: 'deleted-source' }] }) } }
    const actor = (id: string, url: string): GenerationCanvasNode => ({ id, kind: 'image', title: adrian, categoryId: 'cast',
      position: { x: 0, y: 0 }, result: { id: id + '-result', type: 'image', url, createdAt: 1 } })
    const foreignUrl = 'oxlyc-local://asset/foreign-project/actors/adrian.png'
    const here = { nodes: [shot, ...(local ? [actor('local-adrian', localUrl)] : [])], edges: [], groups: [] }
    const blackGold = (id: string) => ({ ...actor(id, siblingUrl), title: staleBinding ? 'ADRIAN CROSS17' : adrian })
    const there = { nodes: [nodes[0], ...(sibling ? [blackGold('sibling-adrian')] : []),
      ...(foreignNode ? [actor('foreign-adrian', foreignUrl)] : [])], edges: [], groups: [] }
    useProjectCanvasStore.setState({ activeCanvasId: 'one', canvases: [
      { id: 'one', name: '1-19', createdAt: 1, updatedAt: 1, snapshot: here },
      { id: 'two', name: '1-17', createdAt: 1, updatedAt: 1, snapshot: there },
      ...(staleBinding ? [
        { id: 'three', name: '1-18', createdAt: 1, updatedAt: 1, snapshot: {
          nodes: [actor('different-costume', location.origin + '/image/adrian-away.png')], edges: [], groups: [] } },
        { id: 'four', name: '1-20', createdAt: 1, updatedAt: 1, snapshot: {
          nodes: [blackGold('same-costume-another-scene')], edges: [], groups: [] } },
      ] : []),
    ] })
    useGenerationCanvasStore.getState().restoreSnapshot(here)
    return { siblingUrl, localUrl }
  },
  async prepareAdrianMarkdown() {
    const project = useProjectCanvasStore.getState()
    const shot = useGenerationCanvasStore.getState().nodes.find(node => node.id === 'video')!
    const [prepared] = await prepareVideoAssetPrompts(project.projectId, project.activeCanvasId,
      [{ prompt: '[素材引用]\n- @ADRIAN CROSS ADRIAN CROSS；\n[正文]\n队长推开门。', bindings: shot.meta?.videoAssetBindings }], 'draft')
    return prepared
  },
  adrianSources() {
    const state = useGenerationCanvasStore.getState()
    return { active: state.nodes.filter(node => node.id !== 'video').map(node => ({ id: node.id, url: node.result?.url })),
      bindings: state.nodes.find(node => node.id === 'video')?.meta?.videoAssetBindings,
      sibling: useProjectCanvasStore.getState().canvases.find(canvas => canvas.id === 'two')?.snapshot.nodes
        .filter(node => node.kind !== 'video').map(node => ({ id: node.id, url: node.result?.url })) }
  },
  loadSavedSceneShot({ twoSceneImages = false, wiredActor = true } = {}) {
    const cardId = 'scene-20-medical', sceneName = '场馆医疗区'
    const sceneUrl = location.origin + '/image/medical-scene.png', actorUrl = location.origin + '/image/actor.png'
    const marker = buildDramaCardReference(useProjectCanvasStore.getState().projectId, cardId, sceneName)
    const shot: GenerationCanvasNode = { ...nodes[0], title: 'N33',
      prompt: '[素材引用]\n人物：' + encodeMention(actorUrl) + '\n场景：' + encodeMention(marker) + '\n[正文]\n队医在冰袋旁。',
      meta: { modelKey: 'sixhome', modelVendor: 'sixhome', vendor: 'sixhome',
        archetype: { id: 'sixhome-video', modeId: 'reference', variantId: 'seedance-2.0-standard' },
        videoAssetBindings: [{ id: cardId, name: sceneName, tag: sceneName }] } }
    const scene: GenerationCanvasNode = { id: 'node-dfc61a4e-3', kind: 'image', title: sceneName, position: { x: 0, y: 0 },
      result: { id: 'generated-medical', type: 'image', url: sceneUrl, createdAt: 1 } }
    const actor: GenerationCanvasNode = { id: 'actor', kind: 'image', title: '队医', position: { x: 0, y: 200 },
      result: { id: 'actor-result', type: 'image', url: actorUrl, createdAt: 1 } }
    const alternateUrl = location.origin + '/image/medical-alternate.png'
    const alternate: GenerationCanvasNode = { ...scene, id: 'medical-alternate',
      result: { id: 'alternate-result', type: 'image', url: alternateUrl, createdAt: 2 } }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shot, scene, actor, ...(twoSceneImages ? [alternate] : [])],
      edges: wiredActor ? [{ id: 'actor-edge', source: actor.id, target: shot.id, mode: 'character_ref' }] : [], groups: [] })
    return { sceneUrl, actorUrl, alternateUrl }
  },
  videoRequest() {
    const state = useGenerationCanvasStore.getState()
    const node = state.nodes.find(node => node.id === 'video')!
    return buildVideoGenerationRequest(node, { references: resolveGenerationReferences(node, state) }).request
  },
  setMissingReferences(mixed: boolean) {
    const prompt = ['球员通道', '播报员音色', '主队更衣室', '采访话筒'].map((name, index) =>
      encodeMention(buildDramaCardReference(useProjectCanvasStore.getState().projectId, 'unpublished-' + index, name)))
    if (mixed) prompt.push('@青龙。')
    useGenerationCanvasStore.getState().updateNode('video', { prompt: prompt.join('\n') })
  },
  errorNoticeCount() {
    const { notifications, queue } = notificationsStore.getState()
    return [...notifications, ...queue].filter(note => note.color === 'var(--oxlyc-danger)').length
  },
  switchScene: switchProjectCanvas,
  deleteNode: (id: string) => useGenerationCanvasStore.getState().deleteNode(id),
  loadRemoteCostumes() {
    const other = second.nodes[1]
    const alternative = { ...other, id: 'other-costume', result: { ...other.result!, url: location.origin + '/image/remote-costume.png' } }
    const project = useProjectCanvasStore.getState()
    useProjectCanvasStore.setState({ canvases: project.canvases.map(canvas => canvas.id === 'two'
      ? { ...canvas, snapshot: { ...second, nodes: [...second.nodes, alternative] } } : canvas) })
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [{ ...nodes[0], prompt: '@青龙。' }], edges: [], groups: [] })
  },
  addLocalCostume() {
    const state = useGenerationCanvasStore.getState()
    const added = state.addNode({ kind: 'image', title: '青龙', categoryId: 'cast', select: false })
    state.updateNode(added.id, { result: { id: 'costume-result', type: 'image', url: location.origin + '/image/costume.png', createdAt: 2 } })
    return added.id
  },
  addVideo: () => useGenerationCanvasStore.getState().addNode({ kind: 'video', prompt: '@青龙。', meta: nodes[0].meta, select: false }).id,
  read: () => {
    const state = useGenerationCanvasStore.getState()
    const target = state.nodes.find(node => node.id === 'video')!
    const referenceImages = currentMentionReferences(target, state.nodes, state.edges).filter(ref => ref.kind === 'image').map(ref => ref.url)
    return { prompt: target.prompt, edges: state.edges, nodeIds: state.nodes.map(node => node.id), referenceImages,
      sources: magicBindings(target).map(({ canvasId, nodeId, url }) => ({ canvasId, nodeId, url })),
      display: projectPromptForDisplay(target.prompt!, referenceImages, true) }
  },
} })
function Fixture() {
  const state = useGenerationCanvasStore()
  const target = state.nodes.find(node => node.id === 'video')!
  const refs = currentMentionReferences(target, state.nodes, state.edges)
  return <main style={{ padding: 40, fontSize: 22, lineHeight: 1.8, minHeight: '100vh', color: '#eee', background: '#20201e' }}>
    <h1>场景与角色设定</h1>
    <CanvasProjectAssetsSession />
    {state.nodes.filter(node => node.kind === 'video').map(node => (
      <span key={node.id} data-video={node.id}><MagicReferenceButton node={node} assets={target.title === 'ADRIAN 参考镜头' ? adrianAssets : []} compact={node.id !== target.id} /></span>
    ))}
    <pre data-testid="prompt" style={{ whiteSpace: 'pre-wrap' }}>{projectPromptForDisplay(target.prompt!, refs, true)}</pre>
    {(target.title === 'N33' || target.title === 'ADRIAN 参考镜头') && <PromptEditor value={target.prompt!}
      mentionCandidates={refs}
      onChange={prompt => state.updateNodePrompt(target.id, prompt)} />}
    <div data-testid="edges">参考连接：{state.edges.length}</div>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
