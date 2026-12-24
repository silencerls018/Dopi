import { describe, expect, it } from 'vitest'
import { resolveVideoAssetPrompt } from './videoAssetPrompts'
import { mergeVideoAssetCatalog, sceneCharacterLooks, type VideoCatalogAsset } from './videoAssetCatalog'
import { buildDramaCardReference } from '../../../electron/shared/drama/cardReference'
import { encodeMention, parsePromptSegments, projectPromptForSend } from '../assets/promptMentions'
import { upsertPromptAssetReference } from '../../shared/assetReferenceName'
import { buildCatalogTaskRequest } from '../generationCanvas/runner/catalogTaskActions'
import { useCanvasComposerPreference } from '../generationCanvas/store/canvasComposerPreference'
import { buildProjectReferenceCandidates } from '../generationCanvas/nodes/magicReferenceLinks'
import { manualReferenceIntents } from '../generationCanvas/nodes/manualMagicReferences'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'

const asset = (id: string, name: string, category: VideoCatalogAsset['category'], aliases: string[], scene: string): VideoCatalogAsset =>
  ({ id, name, aliases, category, sceneIds: [scene], canvasIds: [] })
const assets = [
  asset('civil', '林岚（便装）', 'character', ['林岚'], '1-2'),
  asset('uniform', '林岚1-3', 'character', ['林岚', '林警官'], '1-3'),
  asset('voice', '林岚对白干声', 'audio', ['林岚音色'], '1-3'),
  asset('key', '旧铜钥匙', 'prop', ['钥匙'], '1-3'),
]
const template = '[素材引用]\r\n@林岚 林岚参考音@林岚音色；\r\n@钥匙 钥匙；\r\n@分镜 作为林岚的分镜参考图；\r\n@站位 作为林岚的站位参考图。\r\n\r\n[剧本原文]\r\n林岚说：「保留 @钥匙 和 @林岚！」\r\n'
const resolve = (prompt: string, directory = assets, bindings?: unknown) =>
  resolveVideoAssetPrompt({ prompt, scene: 'SCENE 03', bindings }, directory, '1-2', 'canvas2')

describe('按场次写入视频草稿', () => {
  const role = '克莱尔'
  const prompt = '[素材引用]\n@克莱尔 克莱尔；\n[剧本原文]\n克莱尔按响门铃。'
  const makeLook = (id: string, variant: string, scene: string): DramaVideoAsset => {
    const file = 'oxlyc-local://asset/p/' + id + '.png'
    return { id, name: role + '（' + variant + '）', category: 'character', roleNames: [role], aliases: [role],
      sceneIds: [scene], canvasIds: [], imageUrl: file, finalImageUrl: file }
  }
  const gown = makeLook('gown', '晚礼服', '1-1')
  const shirt = makeLook('shirt', '男士工装衬衫', '2-1')
  const dress = makeLook('dress', '外出服', '2-1')
  const old: GenerationCanvasNode = { id: 'old', title: role, kind: 'image', position: { x: 0, y: 0 },
    result: { id: gown.id, type: 'image', url: gown.imageUrl!, createdAt: 1 }, meta: { dramaAssetId: gown.id } }
  const name = '2-1 · 女主回到修理厂'
  const rows = (cards: DramaVideoAsset[]) => mergeVideoAssetCatalog(cards, [{ id: 'here', name, nodes: [old] }], 'p')
  it.each(['strict', 'draft'] as const)('不把同名旧图或镜头编号当作本场造型，待定稿时保留角色原名 (%s)', mode => {
    const read = (cards: DramaVideoAsset[]) => resolveVideoAssetPrompt({ projectId: 'p', scene: '1-1', prompt }, rows(cards), name, 'here', mode)
    const result = read([gown, shirt])
    expect(result.prompt).toBe(prompt.replace('@克莱尔 克莱尔', encodeMention(shirt.imageUrl!) + ' ' + shirt.name))
    expect(result.meta.videoAssetBindings).toMatchObject([{ id: shirt.id, tag: role, imageUrl: shirt.imageUrl, referencePolicy: 'follow' }])
    expect(resolveVideoAssetPrompt({ projectId: 'p', prompt: result.prompt, bindings: result.meta.videoAssetBindings },
      rows([gown, shirt]), name, 'here', mode)).toEqual(result)
    for (const extra of [[], [shirt, dress], [{ ...shirt, imageUrl: undefined, finalImageUrl: undefined }],
      [{ ...shirt, finalImageUrl: undefined, candidateOnly: true }], [{ ...shirt, finalImageUrl: undefined, videoProvisional: true }]]) {
      expect(read([gown, ...extra])).toEqual({ prompt, meta: { videoAssetBindings: [] } })
    }
  })
  it('保持手动断线、同名配音和未设场次的通用角色独立', () => {
    const saved = { projectId: 'p', prompt, pendingChoices: [{ name: role, mediaKind: 'image' }] }
    expect(resolveVideoAssetPrompt(saved, rows([gown, shirt]), name, 'here')).toEqual({ prompt, meta: { videoAssetBindings: [] } })
    const catalog = [...rows([gown, shirt]), { ...asset('voice', role, 'audio', [], '2-1'), nodeId: 'voice-node', canvasIds: ['here'] }]
    const mixed = '[素材引用]\n@克莱尔 克莱尔参考音@克莱尔；'
    expect(resolveVideoAssetPrompt({ prompt: mixed }, catalog, name, 'here').meta.videoAssetBindings?.map(b => b.id)).toEqual(['shirt', 'voice'])
    const generic = mergeVideoAssetCatalog([{ ...shirt, sceneIds: [] }], [])
    expect(resolveVideoAssetPrompt({ prompt }, generic, name, 'here').meta.videoAssetBindings?.[0].id).toBe(shirt.id)
  })
  it('已按本场定稿写入的视频仍可单击智能连线改选其他场次定稿', () => {
    const cards = [gown, shirt]
    const draft = resolveVideoAssetPrompt({ projectId: 'p', prompt }, rows(cards), name, 'here')
    const shot: GenerationCanvasNode = { ...draft, id: 'shot', kind: 'video', title: '镜头 1', position: { x: 0, y: 0 } }
    const candidates = buildProjectReferenceCandidates({ projectId: 'p', activeCanvasId: 'here', targetNodeId: shot.id,
      currentNodes: [shot, old], canvases: [], purpose: 'manualLink',
      projectAssets: cards.map(card => ({ id: card.id, name: card.name, kind: 'image', url: card.imageUrl!, dramaAsset: card })) })
    const [intent] = manualReferenceIntents(shot, [shot, old], [], candidates, sceneCharacterLooks(cards, 'here', name), 'p')
    expect(intent.candidates.map(item => item.url)).toEqual([shirt.imageUrl, gown.imageUrl])
  })
  it('自动连线接管未绑定的角色名，保留手选版本与断线意图', () => {
    const preference = useCanvasComposerPreference.getState()
    useCanvasComposerPreference.setState({ automaticReferences: true })
    try {
      const cards = rows([gown, shirt])
      const input = { projectId: 'p', prompt }
      const plain = resolveVideoAssetPrompt(input, cards, name, 'here')
      expect(plain).toEqual({ prompt, meta: { videoAssetBindings: [] } })
      const multi = resolveVideoAssetPrompt({ ...input, scene: '2-1' }, cards, '剧本总览', 'main', 'draft')
      expect(multi.meta.videoAssetBindings).toMatchObject([{ id: shirt.id }])
      const pinned = { id: gown.id, tag: role, name: gown.name, imageUrl: gown.imageUrl, nodeId: old.id, canvasId: 'here', referencePolicy: 'pinned' }
      const existing = resolveVideoAssetPrompt({ ...input, bindings: [pinned] }, cards, name, 'here')
      expect(existing.prompt).toContain(encodeMention(gown.imageUrl!))
      expect(existing.meta.videoAssetBindings).toMatchObject([{ id: gown.id, referencePolicy: 'pinned' }])
      const explicit = resolveVideoAssetPrompt({ ...input, prompt: '[素材引用]\n@' + gown.name }, cards, name, 'here')
      expect(explicit.meta.videoAssetBindings).toMatchObject([{ id: gown.id }])
      expect(resolveVideoAssetPrompt({ ...input, pendingChoices: [{ name: role, mediaKind: 'image' }] }, cards, name, 'here')).toEqual(plain)
    } finally {
      useCanvasComposerPreference.setState({ automaticReferences: preference.automaticReferences })
    }
  })
})

describe('拆资产与视频模板 v3 共用项目中的实际名称', () => {
  it('submits both approved scenes in order alongside the previously selected prop and preserves each caption', () => {
    const root = 'oxlyc-local://asset/p/.oxlyc/drama-media/'
    const cards = ['宇宙深处（星舰残骸）', '崩裂的卫星'].map((name, index): DramaVideoAsset => ({
      id: 'scene-' + index, name, category: 'scene', aliases: index ? [] : ['宇宙深处'], sceneIds: ['01'], canvasIds: ['a'],
      imageUrl: root + index + '.png', finalImageUrl: root + index + '.png',
    }))
    const templates = cards.map(({ name, id }, index): GenerationCanvasNode => ({
      id: 'n' + index, kind: 'image', title: name, position: { x: 0, y: 0 }, categoryId: 'scene',
      meta: { assetId: index ? id : 'imported', groupKey: 'design:01:scene:' + name },
    }))
    const rows = mergeVideoAssetCatalog(cards, [{ id: 'a', name: '01', nodes: templates }], 'p')
    const prop = root + 'mech.png'
    const prompt = '[素材引用]\n@宇宙深处 宇宙深处（星舰残骸），战舰坠落；\n@崩裂的卫星 崩裂的卫星，裂缝扩张；\n' + encodeMention(prop) + ' 巨型机甲；'
    const legacy = { id: 'imported', name: cards[0].name, tag: '宇宙深处', canvasId: 'a', nodeId: 'n0' }
    const output = resolveVideoAssetPrompt({ projectId: 'p', prompt, bindings: [legacy] }, rows, '01', 'a')
    expect(output.meta.videoAssetBindings).toEqual(cards.map(({ id, name }, index) => ({ id, name, tag: index ? name : legacy.tag })))
    expect(resolveVideoAssetPrompt({ projectId: 'p', prompt: output.prompt, bindings: output.meta.videoAssetBindings }, rows, '01', 'a')).toEqual(output)
    const node: GenerationCanvasNode = { id: 'shot', kind: 'video', title: '', position: { x: 0, y: 0 }, prompt: output.prompt,
      meta: { modelKey: 'sixhome', modelVendor: 'sixhome', vendor: 'sixhome', ...output.meta,
        archetype: { id: 'sixhome-video', modeId: 'reference', variantId: 'seedance-2.0-standard' } } }
    const { request } = buildCatalogTaskRequest(node, { origin: { projectId: 'p', sceneName: '01', nodeTitle: '', canvasId: 'a' }, videoCards: cards })
    expect(request.extras?.referenceImages).toEqual([cards[0].imageUrl, cards[1].imageUrl, prop])
    expect(request.prompt).toBe(prompt.replace('@宇宙深处', '@图1').replace('@崩裂的卫星', '@图2').replace(encodeMention(prop), '@图3'))
  })
  it('助手写的资产说明从文字草稿到编辑器回读和提交均保留可见尖括号', () => {
    const file = 'oxlyc-local://asset/p/room.png'
    const room = { ...asset('node:here:room', '听证室', 'scene', [], '01B'), nodeId: 'room', canvasIds: ['here'], imageUrl: file }
    const prompt = upsertPromptAssetReference('固定机位。', room.name, '冷白光会议室')
    expect(parsePromptSegments(prompt, true)).toEqual([{ type: 'text', value: prompt }])
    const saved = resolveVideoAssetPrompt({ prompt, projectId: 'p' }, [room], '01B', 'here')
    expect(saved.meta.videoAssetBindings).toMatchObject([{ nodeId: 'room', name: '听证室', imageUrl: file }])
    expect(parsePromptSegments(saved.prompt, true)).toEqual([
      { type: 'text', value: '固定机位。\n\n【素材引用】\n' },
      { type: 'mention', url: file }, { type: 'text', value: ' <冷白光会议室>' },
    ])
    expect(projectPromptForSend(saved.prompt, [file])).toContain('@image1 <冷白光会议室>')
    expect(upsertPromptAssetReference(saved.prompt, room.name, '冷白光会议室', [file])).toBe(saved.prompt)
  })
  it('有独立说明的多词资产未到位时不绑定较短名称，说明内的 @ 按原文保留', () => {
    const prompt = upsertPromptAssetReference('固定机位。', 'Alex Finch', '衣领上绣 @Alex')
    const short = asset('short', 'Alex', 'character', [], '1-3')
    const full = asset('full', 'Alex Finch', 'character', [], '1-3')
    expect(resolveVideoAssetPrompt({ prompt }, [short], '1-3', 'here', 'draft')).toEqual({ prompt, meta: { videoAssetBindings: [] } })
    expect(resolveVideoAssetPrompt({ prompt }, [short, full], '1-3', 'here').meta.videoAssetBindings).toMatchObject([{ id: 'full' }])
  })
  it('recovers the exact project file of a removed owner for plain names, saved chips and logical card replacements', () => {
    const tag = 'Alex Finch', name = 'Alex Finch17', file = 'oxlyc-local://asset/p/assets/kit.png'
    const prompt = '[素材引用]\n@' + tag + ' ' + tag + '；'
    const binding = { id: 'match-kit', tag, name, nodeId: 'removed', canvasId: 'here', imageUrl: file }
    const ready = { ...asset(binding.id, name, 'character', [tag], '1-17'), libraryCard: true as const, imageUrl: file }
    const sibling = { ...ready, nodeId: 'actual', canvasIds: ['sibling'] }
    const other = { ...sibling, id: 'flashback', name: tag, nodeId: 'current', canvasIds: ['here'], imageUrl: 'oxlyc-local://asset/p/assets/old.png' }
    const refresh = (assets: VideoCatalogAsset[], text = prompt, bindings: unknown = [binding]) =>
      resolveVideoAssetPrompt({ prompt: text, bindings, projectId: 'p' }, assets, '1-19', 'here')
    for (const surviving of [sibling, ready]) {
      const result = refresh([other, surviving])
      expect(result.prompt).toBe('[素材引用]\n' + encodeMention(file) + ' ' + name + '；')
      expect(result.meta.videoAssetBindings).toEqual([{ id: binding.id, name, tag, imageUrl: file,
        ...('nodeId' in surviving ? { nodeId: sibling.nodeId, canvasId: sibling.canvasIds[0] } : {}) }])
      expect(refresh([other, surviving], result.prompt, result.meta.videoAssetBindings)).toEqual(result)
    }
    const moved = { ...sibling, id: 'node:sibling:actual', libraryCard: undefined }
    const logical = encodeMention(buildDramaCardReference('p', 'logical-card', tag))
    const previous = { ...binding, id: 'node:here:removed', replacesCardId: 'logical-card' }
    for (const token of [logical, encodeMention(file)]) {
      const result = refresh([other, moved], '[素材引用]\n' + token, [previous])
      expect(result.prompt).toBe('[素材引用]\n' + encodeMention(file))
      expect(result.meta.videoAssetBindings).toEqual([{ id: moved.id, tag, name, nodeId: moved.nodeId,
        canvasId: 'sibling', imageUrl: file, replacesCardId: 'logical-card' }])
    }
    expect(() => refresh([other])).toThrow('已变更')
    expect(() => refresh([sibling], prompt, [{ ...binding, imageUrl: file.replace('/p/', '/other/') }])).toThrow('不属于当前项目')
    expect(() => refresh([other, moved], prompt, [{ ...binding, id: 'match-kit:image:retired' }])).toThrow('已变更')
  })
  it('pins the current canvas location file and never implicitly selects an empty card from a different scene', () => {
    const name = '场馆医疗区', scene = '12A 康复中心的下午'
    const night = { ...asset('night', name, 'scene', [], '场次20'), libraryCard: true as const }
    const url = 'oxlyc-local://asset/p/12A/images/day.png'
    const day = { ...asset('node:here:day', name, 'scene', [], scene), canvasIds: ['here'], nodeId: 'day', imageUrl: url }
    const input = { projectId: 'p', prompt: '[素材引用]\n@场馆医疗区 场馆医疗区 白天的走廊；' }
    const saved = resolveVideoAssetPrompt(input, [night, day], scene, 'here')
    expect(saved.prompt).toBe(input.prompt.replace('@' + name, encodeMention(url)))
    expect(saved.meta.videoAssetBindings).toMatchObject([{ id: day.id, nodeId: 'day', imageUrl: url }])
    expect(resolveVideoAssetPrompt({ ...input, prompt: saved.prompt, bindings: saved.meta.videoAssetBindings }, [night, day], scene, 'here')).toEqual(saved)
    expect(resolveVideoAssetPrompt(input, [night], scene, 'here', 'draft')).toMatchObject({ prompt: input.prompt, meta: { videoAssetBindings: [] } })
    expect(() => resolveVideoAssetPrompt(input, [night], scene, 'here')).toThrow('其他场次')
    const pinned = encodeMention(buildDramaCardReference('p', night.id, name))
    const fromCard = { ...input, prompt: '[素材引用]\n' + pinned }
    const resolvedCard = resolveVideoAssetPrompt(fromCard, [night, day], scene, 'here')
    expect(resolvedCard.prompt).toContain(encodeMention(url))
    expect(resolvedCard.meta.videoAssetBindings).toMatchObject([{ id: day.id, replacesCardId: night.id }])
    const other = { ...day, id: 'other', nodeId: 'other', imageUrl: 'oxlyc-local://asset/p/other.png' }
    expect(resolveVideoAssetPrompt({ ...fromCard, bindings: resolvedCard.meta.videoAssetBindings }, [other, night, day], scene, 'here')).toEqual(resolvedCard)
    expect(resolveVideoAssetPrompt(input, [night, day, other], scene, 'here', 'draft').prompt).toBe(input.prompt)
    const version = 'night:image:specific'
    const fixed = encodeMention(buildDramaCardReference('p', version, name))
    const originalUrl = 'oxlyc-local://asset/p/night.png'
    expect(resolveVideoAssetPrompt({ ...input, prompt: '[素材引用]\n' + fixed },
      [{ ...night, imageUrl: originalUrl, imageVersionId: version }, day], scene, 'here').prompt).toContain(encodeMention(originalUrl))
  })
  it('binds single-name references from the quick-video template including the character voice', () => {
    const prompt = '素材引用：\n@林岚 参考音@林岚音色，\n@钥匙。'
    const result = resolve(prompt)
    expect(result.prompt).toBe('素材引用：\n@林岚1-3 参考音@林岚对白干声，\n@旧铜钥匙。')
    expect(result.meta.videoAssetBindings?.map(binding => binding.id)).toEqual(['uniform', 'voice', 'key'])
  })
  it('by scene and category, rewrites only exact tags and their repeated display name', () => {
    const result = resolve(template)
    expect(result.prompt).toBe(template.replace('@林岚 林岚参考音@林岚音色；', '@林岚1-3 林岚1-3参考音@林岚对白干声；').replace('@钥匙 钥匙；', '@旧铜钥匙 旧铜钥匙；'))
    expect(result.meta.videoAssetBindings?.map(b => b.id)).toEqual(['uniform', 'voice', 'key'])
    expect(resolve(result.prompt, assets, result.meta.videoAssetBindings)).toEqual(result)
  })
  it('uses the prior ID after a user rename, even when another asset now has the old name', () => {
    const first = resolve(template)
    const renamed = [...assets.map(a => a.id === 'uniform' ? { ...a, name: '林岚·巡警' } : a),
      asset('other','林岚1-3','character',[],'1-3')]
    expect(resolve(first.prompt, renamed, first.meta.videoAssetBindings).prompt).toContain('@林岚·巡警 林岚·巡警参考音')
  })
  it('omits the optional voice clause only when the project has no matching audio', () => {
    const result = resolve(template, assets.filter(a => a.category !== 'audio'))
    expect(result.prompt).toContain('@林岚1-3 林岚1-3；')
    expect(result.meta.videoAssetBindings?.map(b => b.id)).toEqual(['uniform', 'key'])
  })
  it('supports the quick-video heading and leaves references in directions and dialogue untouched', () => {
    const prompt = '素材引用：\n@钥匙 钥匙，\n\n固定文字：\n特写 @钥匙。\n剧本原文：\n「把 @钥匙 给我。」'
    expect(resolve(prompt).prompt).toBe(prompt.replace('@钥匙 钥匙，', '@旧铜钥匙 旧铜钥匙，'))
  })
  it('reports ambiguous names and unknown whole names before committing a draft', () => {
    const both = [...assets, asset('other', '林岚（夜戏）', 'character', ['林岚'], '1-3')]
    expect(() => resolve(template, both)).toThrow('对应多个资产')
    expect(() => resolve(template.replace('@钥匙 钥匙', '@钥匙扣 钥匙扣'))).toThrow('钥匙扣')
  })
  it('preserves preexisting media chips and handles projects without an asset directory', () => {
    const prompt = template.replace('@钥匙 钥匙', '@[asset:local%2Fkey] 旧铜钥匙')
    expect(resolve(prompt).prompt).toContain('@[asset:local%2Fkey] 旧铜钥匙')
    expect(resolve(template, []).prompt).toBe(template)
  })
  it('converts card-file placeholders in a new draft to exact project bindings while keeping a real pinned PNG and dialogue', () => {
    const name = 'ADRIAN CROSS（五年前·球队比赛服造型）'
    const id = 'drama-character-' + encodeURIComponent(name)
    const file = 'oxlyc-local://asset/p/.oxlyc/drama-media/real.png'
    const placeholder = 'oxlyc-local://asset/p/' + id
    const entry = { ...asset(id, 'ADRIAN CROSS01', 'character', [name], '01A'), libraryCard: true as const }
    const waiting = encodeMention(buildDramaCardReference('p', id, entry.name))
    for (const chip of [placeholder, encodeURIComponent(placeholder)]) {
      const raw = '[素材引用]\n@[asset:' + chip + '] ADRIAN CROSS01\n@[asset:' + file + ']\n[剧本原文]\n旧稿上写着 @[asset:' + chip + ']。'
      const output = resolveVideoAssetPrompt({ prompt: raw, projectId: 'p' }, [entry], '01A', 'canvas')
      expect(output.prompt).toBe(raw.replace('@[asset:' + chip + ']', waiting))
      expect(output.meta.verifyVideoCardMentions).toBe(true)
      expect(output.meta.videoAssetBindings).toEqual([{ id, name: entry.name, tag: entry.name }])
      expect(resolveVideoAssetPrompt({ prompt: output.prompt, projectId: 'p', bindings: output.meta.videoAssetBindings }, [entry], '01A', 'canvas')).toEqual(output)
    }
    const free = '镜头给 @[asset:' + placeholder + ']，墙上有 @文字标语'
    expect(resolveVideoAssetPrompt({ prompt: free, projectId: 'p' }, [entry], '01A', 'canvas').prompt).toBe('镜头给 ' + waiting + '，墙上有 @文字标语')
    expect(() => resolveVideoAssetPrompt({ prompt: free, projectId: 'q' }, [entry], '01A', 'canvas')).toThrow('项目归属')
    const missing = encodeMention(buildDramaCardReference('p', id, name))
    for (const mode of ['strict', 'draft'] as const) {
      expect(resolveVideoAssetPrompt({ prompt: free, projectId: 'p' }, [], '01A', 'canvas', mode).prompt)
        .toBe('镜头给 ' + missing + '，墙上有 @文字标语')
    }
  })
  it('sends an unillustrated card by name and numbers its image on the next submission after it is available', () => {
    const root = 'oxlyc-local://asset/p/.oxlyc/drama-media/'
    const backdrop = { ...asset('manual-split/雪', '场景（雪）', 'scene', [], '01'), category: 'scene' as const, libraryCard: true as const }
    const actor = { ...asset('look', '球员', 'character', [], '01'), category: 'character' as const, libraryCard: true as const, imageUrl: root + 'actor.png' }
    const prompt = '[素材引用]\n@场景（雪）；\n' + encodeMention(root + 'detail.png') + '；\n@球员。'
    const save = (directory: VideoCatalogAsset[]) => resolveVideoAssetPrompt({ projectId: 'p', prompt }, directory, '01', 'canvas')
    const working = { ...backdrop, imageUrl: root + 'snow.png' }
    function build(saved: ReturnType<typeof save>, directory: DramaVideoAsset[]) {
      const node: GenerationCanvasNode = { id: 'shot', kind: 'video', title: '', position: { x: 0, y: 0 }, prompt: saved.prompt,
        meta: { modelKey: 'sixhome', modelVendor: 'sixhome', vendor: 'sixhome', ...saved.meta,
          archetype: { id: 'sixhome-video', modeId: 'reference', variantId: 'seedance-2.0-standard' } } }
      return buildCatalogTaskRequest(node, { origin: { projectId: 'p', sceneName: '01', nodeTitle: '', canvasId: 'canvas' },
        videoCards: directory }).request
    }
    const pending = save([backdrop, actor])
    expect(pending.prompt).toContain(encodeMention(buildDramaCardReference('p', backdrop.id, backdrop.name)))
    const textOnly = build(pending, [backdrop, actor])
    expect(textOnly.prompt).toBe('[素材引用]\n场景（雪）；\n@图1；\n@图2。')
    expect(textOnly.extras?.referenceImages).toEqual([root + 'detail.png', actor.imageUrl])
    const ready = save([working, actor])
    expect(ready.meta.verifyVideoCardMentions).toBe(true)
    expect(ready.prompt).toContain(encodeMention(working.imageUrl))
    for (const saved of [pending, ready]) {
      const result = build(saved, [working, actor])
      expect(result.prompt).toBe('[素材引用]\n@图1；\n@图2；\n@图3。')
      expect(result.extras?.referenceImages).toEqual([working.imageUrl, root + 'detail.png', actor.imageUrl])
    }
    for (const imageUrl of [root + 'opaque.bin', 'https://example.org/media/154']) {
      const opaque = { ...working, imageUrl, imageVersionId: 'version:雪/2' }
      const picked = save([opaque, actor])
      expect(picked.prompt).toContain(encodeMention(buildDramaCardReference('p', opaque.imageVersionId, backdrop.name)))
      expect(build(picked, [opaque, actor]).extras?.referenceImages).toEqual([imageUrl, root + 'detail.png', actor.imageUrl])
    }
  })
  it('keeps the stable ID and updates the display name after magic linking turns a tag into a saved chip', () => {
    const first = resolve('[素材引用]\n@钥匙 钥匙；')
    const renamed = assets.map(a => a.id === 'key' ? { ...a, name: '仓库钥匙', imageUrl: 'project://key' } : a)
    const result = resolve('[素材引用]\n@[asset:project%3A%2F%2Fkey] 旧铜钥匙；', renamed, first.meta.videoAssetBindings)
    expect(result.prompt).toBe('[素材引用]\n@[asset:project%3A%2F%2Fkey] 仓库钥匙；')
    expect(result.meta.videoAssetBindings).toEqual([{ id: 'key', name: '仓库钥匙', tag: '钥匙' }])
  })
})
