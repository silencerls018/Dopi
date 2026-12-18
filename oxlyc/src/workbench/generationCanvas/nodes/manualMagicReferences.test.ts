import { describe, expect, it } from 'vitest'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildProjectReferenceCandidates } from './magicReferenceLinks'
import { manualReferenceIntents } from './manualMagicReferences'
import { buildDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { manualLinkCandidate, missingReferenceIssue, offersReferenceChoice, unusedBlockingFrame } from './manualReferenceReport'

const url = (path: string) => 'oxlyc-local://asset/project/' + path
const image = (id: string, title: string, file: string): GenerationCanvasNode => ({
  id, title, kind: 'asset', position: { x: 0, y: 0 },
  result: { id, type: 'image', url: file, createdAt: 0 },
})
const canvas = (id: string, name: string, nodes: GenerationCanvasNode[]) => ({
  id, name, createdAt: 0, updatedAt: 0, snapshot: { nodes, edges: [], groups: [] },
})
const shot = (prompt: string): GenerationCanvasNode => ({ id: 'shot', kind: 'video', title: '镜头', position: { x: 0, y: 0 },
  prompt, meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } })

describe('smart-link picker', () => {
  it('offers to replace only a leftover last-frame link, never a pinned file, hand-drawn line or group', () => {
    const file = url('tail.png')
    const frame = { ...image('old', '站位', file), kind: 'image' as const,
      result: { id: 'frame-last-123', type: 'image' as const, url: file, createdAt: 1 } }
    const binding = { canvasId: 'here', nodeId: frame.id, name: frame.title, url: file, addedName: true, ordinal: 0 }
    const target = { ...shot('[素材引用]\n@道具'), meta: { modelVendor: 'doubao-native-video',
      modelKey: 'doubao-native-video/seedance-2.0-mini', nativeMedia: { id: 'seedance-2.0-mini', modes: ['image_to_video'], maxReferences: 1 },
      magicReferenceBindings: [binding] } }
    const edge = { id: 'input', source: frame.id, target: target.id, mode: 'reference' as const }
    const find = (node: GenerationCanvasNode, options = {}) => unusedBlockingFrame(node, [node, frame], [{ ...edge, ...options }], 'here')
    expect(find(target)).toBe(file)
    expect(find(target, { viaGroupId: 'group' })).toBeUndefined()
    expect(find(target, { viaPromptReference: true })).toBeUndefined()
    expect(find({ ...target, prompt: '@站位' })).toBeUndefined()
    expect(find({ ...target, prompt: encodeMention(file) })).toBeUndefined()
    expect(find({ ...target, meta: { ...target.meta, magicReferenceBindings: [] } })).toBeUndefined()
    expect(find({ ...target, meta: { ...target.meta, videoAssetBindings: [{ imageUrl: file, referencePolicy: 'pinned' }] } })).toBeUndefined()
    expect(find({ ...target, status: 'running' })).toBeUndefined()
    expect(find({ ...target, meta: { ...target.meta, nativeMedia: { ...target.meta.nativeMedia, maxReferences: 2 } } })).toBeUndefined()
  })

  it('offers the uploaded portrait and the scene’s published role alias before and after either is linked', () => {
    const role = '恩芭'
    const upload = image('upload', role, url('upload.png'))
    const library = (id: string, title: string) => ({
      id, name: title, url: url(id + '.png'), kind: 'image' as const,
      dramaAsset: { id, name: title, aliases: [role], category: 'character' as const, imageVersionId: id + ':image:v1' },
    })
    const here = library('costume', '恩芭1-1'), away = library('other', '恩芭2-1')
    const scope = new Map([[role, new Set([here.id])]])
    const staged = { ...image('placed', here.name, here.url), categoryId: 'cast', meta: { dramaAssetId: here.id } }
    const plain = '@' + role + '，黑色长裙。'
    const card = buildDramaCardReference('project', here.id, role)
    function read(mention: string, selected?: typeof upload, explicitId?: string, wired = true) {
      const target = shot('[素材引用]\n' + mention)
      const local = selected === upload
      target.meta = { ...target.meta, videoAssetBindings: selected ? [{ id: explicitId ?? (local ? 'node:here:upload' : here.id),
        tag: role, name: selected.title, canvasId: 'here', nodeId: selected.id, imageUrl: selected.result!.url! }] : [] }
      const nodes = [target, upload, staged]
      const candidates = buildProjectReferenceCandidates({ projectId: 'project', activeCanvasId: 'here', currentNodes: nodes, canvases: [],
        targetNodeId: target.id, projectAssets: [here, away] })
      return manualReferenceIntents(target, nodes, selected && wired ? [{ id: 'wire', source: selected.id, target: target.id, mode: 'reference' }] : [],
        candidates, scope, 'project')[0]
    }
    expect(read(plain, staged, undefined, false).url).toBe(here.url)
    expect(read(plain + '\n' + encodeMention(here.url), staged, undefined, false).url).toBeUndefined()
    for (const intent of [read(plain), read(plain, staged), read(encodeMention(card)),
      read(encodeMention(here.url), staged), read(encodeMention(upload.result!.url!), upload)]) {
      expect(intent.candidates.map(row => row.nodeId).sort()).toEqual(['placed', 'upload'])
      expect(offersReferenceChoice(intent)).toBe(true)
    }
    const version = buildDramaCardReference('project', here.dramaAsset.imageVersionId, role)
    expect(read(encodeMention(version)).candidates.map(row => row.url)).toEqual([here.url])
    expect(read(plain, staged, here.dramaAsset.imageVersionId).candidates.map(row => row.url)).toEqual([here.url])
    expect(read(encodeMention(here.url), staged, here.dramaAsset.imageVersionId).candidates.map(row => row.url)).toEqual([here.url])
  })
  it('retains the current file after a rename and includes a library image explicitly renamed on this canvas', () => {
    const role = '恩芭'
    const active = image('active', '旧稿', url('current.png'))
    const edited = { ...image('edited', role, url('earlier.png')), meta: { dramaAssetId: 'earlier', canvasTitleOverride: true } }
    const files = [edited, image('scene-look', '恩芭1-1', url('published.png'))].map((node, i) => ({
      id: node.id, kind: 'image' as const, name: i ? '恩芭1-1' : '旧造型', url: node.result!.url!,
      dramaAsset: { id: i ? 'scene-look' : 'earlier', category: 'character' as const, name: i ? '恩芭1-1' : '旧造型', aliases: [role] },
    }))
    for (const mention of ['@' + role, encodeMention(active.result!.url!)]) {
      const target = shot('[素材引用]\n' + mention + '，黑色长裙。')
      target.meta = { ...target.meta, videoAssetBindings: [{ id: 'node:here:active', name: role, tag: role,
        canvasId: 'here', nodeId: active.id, imageUrl: active.result!.url }] }
      const nodes = [target, active, edited]
      const candidates = buildProjectReferenceCandidates({ projectId: 'project', activeCanvasId: 'here', currentNodes: nodes,
        targetNodeId: target.id, canvases: [], projectAssets: files })
      const [intent] = manualReferenceIntents(target, nodes, [], candidates, new Map([[role, new Set(['scene-look'])]]), 'project')
      expect(intent.candidates.map(row => row.url).sort()).toEqual([active.result!.url, edited.result!.url, files[1].url].sort())
    }
  })
  it.each(['name', 'card'])('recovers a pinned %s from the same physical file after its owner disappears', form => {
    const name = 'ADRIAN CROSS'
    const binding = { id: 'black-kit', tag: name, name: name + '17', canvasId: 'here', nodeId: 'deleted', imageUrl: url('black-kit.png') }
    const mention = form === 'name' ? '@' + name : encodeMention(buildDramaCardReference('project', binding.id, name))
    const target = { ...shot('[素材引用]\n' + mention + ' ' + name + '；'), meta: { videoAssetBindings: [binding] } }
    const localAlternate = image('other-kit', name, url('other-kit.png'))
    const here = [target, localAlternate]
    const copies = [
      canvas('17', '1-17', [image('copy-17', binding.name, binding.imageUrl)]),
      canvas('20', '1-20', [image('copy-20', binding.name, binding.imageUrl)]),
    ]
    const read = (canvases: typeof copies) => {
      const candidates = buildProjectReferenceCandidates({ projectId: 'project', activeCanvasId: 'here', currentNodes: here, canvases, targetNodeId: target.id })
      return manualReferenceIntents(target, here, [], candidates, undefined, 'project')[0]
    }
    const recovered = read(copies)
    expect(recovered.pinnedFile).toBe(true)
    expect(recovered.candidates).toHaveLength(1)
    expect(manualLinkCandidate(recovered)?.url).toBe(binding.imageUrl)
    const unavailable = read([])
    expect(unavailable.candidates).toHaveLength(0)
    expect(missingReferenceIssue(unavailable, 'project').reason).toBe('missingFile')
  })
  it('reports explicit missing storyboard and blocking references only inside a video asset list', () => {
    const prompt = [
      '@分镜图 仅供说明',
      '[素材引用]',
      '@分镜 作为分镜参考图；',
      '@站位 作为站位参考图。再次引用 @分镜。',
      '@青龙 青龙：披着旧战甲。',
      '@John Smith John Smith: carrying the torch.',
      '- @城头帅帐 城头帅帐：沿墙搭建。',
      '提到 @路人，但没有此素材的声明。',
      '@分镜-二号 与 @站位图层 是其他素材。',
      '[剧本原文]',
      '@站位图 仅供说明',
      '@白虎 白虎：在山间。',
    ].join('\n')
    const target = shot(prompt)
    const intents = manualReferenceIntents(target, [target], [], [])
    expect(intents.map(({ name, candidates, occurrences }) => [name, candidates.length, occurrences.length]))
      .toEqual([['分镜', 0, 2], ['站位', 0, 1], ['青龙', 0, 1], ['John Smith', 0, 1], ['城头帅帐', 0, 1]])
    expect(manualReferenceIntents({ ...target, kind: 'image' }, [], [], [])).toEqual([])
    expect(manualReferenceIntents(shot('@站位图 供说明'), [], [], [])).toEqual([])
  })

  it('links a pinned file or a single published card image, and keeps different files as explicit choices', () => {
    const name = 'Northstar 更衣室'
    const day = image('day', name, url('day.png'))
    const night = image('night', name, url('night.png'))
    const away = canvas('away', '1-15', [day, night])
    const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'here', targetNodeId: 'shot', currentNodes: [], canvases: [away] })
      .map(row => ({ ...row, publishedCardId: row.nodeId }))
    const intentFor = (value: string, rows = candidates) => manualReferenceIntents(shot(encodeMention(value)), [], [], rows, undefined, 'project')[0]
    expect(manualLinkCandidate(intentFor(night.result!.url!))?.nodeId).toBe('night')
    const card = buildDramaCardReference('project', 'night', name)
    expect(manualLinkCandidate(intentFor(card))?.url).toBe(night.result!.url)
    const twoImages = intentFor(card, candidates.map(row => ({ ...row, publishedCardId: 'night' })))
    expect(manualLinkCandidate(twoImages)).toBeUndefined()
    expect(offersReferenceChoice(twoImages)).toBe(true)
    for (const [value, reason] of [[buildDramaCardReference('project', 'unpublished', name), 'card'],
      [buildDramaCardReference('other', 'night', name), 'foreignCard']]) {
      const missing = intentFor(value)
      expect(manualLinkCandidate(missing)).toBeUndefined()
      expect(missingReferenceIssue(missing, 'project').reason).toBe(reason)
    }
  })

  it.each(['站位', 'Blocking'])('limits %s to this scene, including scene files without a node', name => {
    const here = image('here', name, url('1-14/images/here.png'))
    const away = image('away', name, url('1-2/images/away.png'))
    const file = url('1-14/images/stand.png')
    const target = shot('@' + name + '。')
    const nodes = [target, here, { ...away, id: 'copied' }]
    const input = { activeCanvasId: 'a', targetNodeId: target.id, currentNodes: nodes,
      canvases: [canvas('a', '1-14', nodes), canvas('b', '1-2', [away, image('copy-of-file', name, file)])],
      projectAssets: [{ id: 'file', name, relativePath: '1-14/images/stand.png', kind: 'image' as const, url: file },
        { id: 'shared', name, relativePath: 'assets/stand.png', kind: 'image' as const, url: url('assets/stand.png') }] }
    const choices = (source: typeof input) => manualReferenceIntents(target, source.currentNodes, [], buildProjectReferenceCandidates(source))[0].candidates
    expect(choices(input).map(item => item.url)).toEqual([here.result!.url, file])
    expect(choices({ ...input, currentNodes: [target], projectAssets: [] })).toEqual([])
  })

  it('shows one choice per file on plain, pinned and edge-only references, preferring the connected node', () => {
    const rink = '滨河展馆西厅'
    const file = url('.oxlyc/drama-media/ice.png')
    const first = image('first', rink, file)
    const connected = image('connected', rink, file)
    const other = image('other-file', rink, url('1-16/images/ice.png'))
    const choicesFor = (prompt: string) => {
      const target = shot(prompt)
      const nodes = [target, first, connected]
      const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'a', targetNodeId: target.id, currentNodes: nodes,
        canvases: [canvas('a', '1-14', nodes), canvas('b', '1-16', [image('duplicate', rink, file), other]),
          canvas('c', '1-17', [image('encoded-copy', rink, url('.oxlyc/drama-media/%69ce.png'))])] })
      return manualReferenceIntents(target, nodes, [{ id: 'wire', source: connected.id, target: target.id, mode: 'reference' }], candidates)[0]
    }
    for (const prompt of ['@' + rink, encodeMention(file), '冰场全景']) {
      const intent = choicesFor(prompt)
      expect(intent.candidates.map(row => row.nodeId)).toEqual(['connected'])
      expect(intent.connectedKey).toBe(intent.candidates[0].key)
    }
  })

  it('keeps a logical card pending while its visible canvas image has no output', () => {
    const name = '场馆医疗区'
    const pending: GenerationCanvasNode = { id: 'local', kind: 'image', title: name, position: { x: 0, y: 0 } }
    const card = buildDramaCardReference('project', 'day', name)
    const target = shot(encodeMention(card))
    const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'here', targetNodeId: target.id, currentNodes: [target, pending],
      canvases: [canvas('away', 'elsewhere', [image('published', name, url('published.png'))])] })
      .map(row => ({ ...row, publishedCardId: 'day' }))
    const [intent] = manualReferenceIntents(target, [target, pending], [], candidates, undefined, 'project')
    expect(intent.candidates).toEqual([])
    expect(missingReferenceIssue(intent, 'project').reason).toBe('localMediaPending')
  })
})
