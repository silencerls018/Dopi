import { describe, expect, it } from 'vitest'
import { buildDramaCardReference } from './cardReference'
import { hasBoundVideoAssetMentions, resolveVideoCardSubmission } from './videoCardSubmission'

const marker = (url: string) => '@[asset:' + encodeURIComponent(url) + ']'
const card = (name: string) => buildDramaCardReference('p', name, name)
const root = 'oxlyc-local://asset/p/'
const fixed = root + 'detail.png'
const photo = root + 'updated.png'
const bound = { id: 'node:here:prop', nodeId: 'prop', canvasId: 'here', name: '木匣', tag: '木盒' }

describe('plain character references in imported shots', () => {
  const name = '伊森·科尔'
  const prompt = '[素材引用]\n@' + name + '；\n[正文]\n@' + name
  const role = { id: 'role', category: 'character' as const, name, imageUrl: photo, finalImageUrl: photo, canvasIds: [] as string[] }
  const old = { id: 'char-ethan', name, tag: name, canvasId: 'here', nodeId: 'draft', imageUrl: fixed }
  const source = { id: 'draft', kind: 'image', title: name, meta: { assetId: old.id }, result: { type: 'image', url: fixed } }
  const scope = { nodes: [source], targetId: 'shot', canvasId: 'here', edges: [], videoAssetBindings: [old] }
  const link = { source: source.id, target: scope.targetId }

  it.each(['char-ethan', 'node:here:draft'])('drops a deleted local source cached as %s when there is no matching library card', id => {
    const missing = { ...scope, nodes: [], videoAssetBindings: [{ ...old, id }] }
    const result = resolveVideoCardSubmission('p', prompt, [], true, missing)
    expect(result.media).toEqual([])
    expect(result.images.size).toBe(0)
    expect(result.prompt).toBe('[素材引用]\n' + name + '；\n[正文]\n@' + name)
    expect(missing.videoAssetBindings[0].imageUrl).toBe(fixed)
    const replacement = { ...source, id: 'new', result: { type: 'image', url: photo } }
    const current = { ...missing, nodes: [replacement] }
    expect(resolveVideoCardSubmission('p', prompt, [], true, current).media).toEqual([])
    expect(resolveVideoCardSubmission('p', prompt, [], true, { ...current, edges: [{ source: 'new', target: scope.targetId }] }).media)
      .toEqual([{ kind: 'image', url: photo }])
  })

  it('keeps explicit files, chips, versions, intact sources and valid sibling references without a matching library card', () => {
    const file = { kind: 'image', url: fixed }
    const missing = { ...scope, nodes: [] }
    for (const binding of [{ ...old, referencePolicy: 'pinned' }, { ...old, imageVersionId: 'version' },
      { ...old, id: 'role:image:v1' }, { ...old, replacesCardId: 'choice' }, { ...old, name: name + '17' },
      { ...old, canvasId: undefined, nodeId: undefined }]) {
      expect(resolveVideoCardSubmission('p', prompt, [], true, { ...missing, videoAssetBindings: [binding] }).media).toEqual([file])
    }
    expect(resolveVideoCardSubmission('p', prompt, [], true, scope).media).toEqual([file])
    expect(resolveVideoCardSubmission('p', prompt.replace('@' + name, marker(fixed)), [], true, missing).media).toEqual([file])
    const sibling = { ...missing, otherCanvases: [{ id: 'there', nodes: [source] }], videoAssetBindings: [{ ...old, canvasId: 'there' }] }
    expect(resolveVideoCardSubmission('p', prompt, [], true, sibling).media).toEqual([file])
    for (const otherCanvases of [[], [{ id: 'there', nodes: [] }]]) {
      const removed = { ...sibling, otherCanvases }
      expect(resolveVideoCardSubmission('p', prompt, [], true, removed).media).toEqual([])
      expect(resolveVideoCardSubmission('p', prompt, [role], true, removed).media).toEqual([{ kind: 'image', url: photo }])
    }
    expect(() => resolveVideoCardSubmission('p', prompt, [], true, { ...missing,
      videoAssetBindings: [{ ...old, imageUrl: 'oxlyc-local://asset/other/file.png' }] })).toThrow('选定的文件不可用')
  })

  it.each([true, false])('uses the unique approved look instead of the cached unlinked template (source present: %s)', present => {
    const result = resolveVideoCardSubmission('p', prompt, [role, { ...role, id: 'role:image:old', sourceAssetId: role.id,
      imageUrl: fixed, finalImageUrl: undefined }], true, { ...scope, nodes: present ? [source] : [] })
    expect(result.media).toEqual([{ kind: 'image', url: photo }])
    expect(result.prompt).toBe('[素材引用]\n' + marker(photo) + '；\n[正文]\n@' + name)
    expect(scope.videoAssetBindings[0].imageUrl).toBe(fixed)
  })

  it('leaves a draft as text even with a same-name node or retained file, and respects an explicit temporary image', () => {
    const working = { ...role, finalImageUrl: undefined }
    for (const card of [{ ...working, candidateOnly: true as const }, { ...working, imageUrl: undefined },
      { ...working, finalDemoted: true as const, imageUrl: undefined }]) {
      for (const binding of [old, { ...old, id: 'node:here:draft' }, { id: role.id, tag: name, name }]) {
        const result = resolveVideoCardSubmission('p', prompt, [card], true, { ...scope, videoAssetBindings: [binding] })
        expect(result.media).toEqual([])
        expect(result.prompt).toBe('[素材引用]\n' + name + '；\n[正文]\n@' + name)
      }
    }
    for (const choice of [working, { ...working, finalDemoted: true as const }])
      expect(resolveVideoCardSubmission('p', prompt, [choice], true, scope).media).toEqual([{ kind: 'image', url: photo }])
  })

  it('keeps a bare role alias text-only while allowing a numbered candidate and the actor’s voice', () => {
    const alias = '伊森'
    const draft = { ...role, aliases: [alias, name + '-1'], candidateOnly: true as const, finalImageUrl: undefined }
    const voice = { id: 'voice', kind: 'audio', title: alias, result: { type: 'audio', url: root + 'voice.mp3' } }
    const binding = { id: role.id, tag: alias, name }
    const audio = { id: 'node:here:voice', name: alias, tag: alias, nodeId: voice.id, canvasId: 'here' }
    const combined = resolveVideoCardSubmission('p', '[素材引用]\n@伊森；参考音：@伊森。', [draft], true,
      { ...scope, nodes: [source, voice], videoAssetBindings: [binding, audio] })
    expect(combined.prompt).toBe('[素材引用]\n伊森；参考音：' + marker(voice.result.url) + '。')
    expect(combined.media).toEqual([{ kind: 'audio', url: voice.result.url }])
    const explicit = resolveVideoCardSubmission('p', '[素材引用]\n@' + name + '-1；', [draft], true,
      { ...scope, nodes: [], videoAssetBindings: [{ ...binding, tag: name + '-1' }] })
    expect(explicit.media).toEqual([{ kind: 'image', url: photo }])
  })

  it('preserves direct files, explicit versions, chips and actual wires, even alongside a stale template', () => {
    const file = { kind: 'image', url: fixed }
    for (const binding of [{ ...old, referencePolicy: 'pinned' }, { ...old, id: 'role:image:v1' },
      { ...old, imageVersionId: 'v1' }, { ...old, nodeId: undefined, canvasId: undefined }]) {
      expect(resolveVideoCardSubmission('p', prompt, [role], true, { ...scope, videoAssetBindings: [binding] }).media).toEqual([file])
    }
    expect(resolveVideoCardSubmission('p', prompt.replace('@' + name, marker(fixed)), [role], true, scope).media).toEqual([file])
    expect(resolveVideoCardSubmission('p', prompt, [role], true, { ...scope, edges: [link] }).media).toEqual([file])
    const chosen = { ...source, id: 'chosen', result: { type: 'image', url: root + 'manual.png' } }
    const wired = { ...scope, nodes: [chosen, source], edges: [{ ...link, source: chosen.id }] }
    expect(resolveVideoCardSubmission('p', prompt, [role], true, wired).media).toEqual([{ kind: 'image', url: chosen.result.url }])
  })

  it('never chooses another scene or project, or guesses between looks', () => {
    const elsewhere = { ...role, id: 'other', canvasIds: ['other'], imageUrl: fixed, finalImageUrl: fixed }
    const here = { ...role, canvasIds: ['here'] }
    const submit = (cards: (typeof role)[]) => resolveVideoCardSubmission('p', prompt, cards, true, scope)
    expect(submit([here, elsewhere]).media).toEqual([{ kind: 'image', url: photo }])
    expect(() => submit([elsewhere])).toThrow('重新选择')
    expect(() => submit([here, { ...elsewhere, canvasIds: ['here'] }])).toThrow('重新选择')
    const foreign = 'oxlyc-local://asset/other/role.png'
    expect(() => submit([{ ...role, imageUrl: foreign, finalImageUrl: foreign }])).toThrow('本项目')
    expect(() => resolveVideoCardSubmission('p', prompt, [role], true, { ...scope,
      videoAssetBindings: [{ ...old, imageUrl: foreign }] })).toThrow('选定的文件不可用')
  })
})

describe('video submission with optional asset illustrations', () => {
  it('uses the approved card for a logical mention while respecting a manually connected or saved image', () => {
    const name = '礼服', id = 'look'
    const prompt = '[素材引用]\n' + marker(buildDramaCardReference('p', id, name))
    const cards = [{ id, name, imageUrl: photo, finalImageUrl: photo }]
    const node = { id: 'old', kind: 'image', title: name, result: { type: 'image', url: fixed } }
    const scope = { nodes: [node], targetId: 'shot' }
    expect(resolveVideoCardSubmission('p', prompt, cards, false, scope).prompt).toContain(marker(photo))
    expect(resolveVideoCardSubmission('p', prompt, cards, false, { ...scope, edges: [{ source: node.id, target: 'shot' }] }).prompt)
      .toContain(marker(fixed))
    expect(resolveVideoCardSubmission('p', prompt, cards, false, { ...scope,
      videoAssetBindings: [{ id: 'node:here:old', replacesCardId: id, name, tag: name, imageUrl: fixed }],
    }).prompt).toContain(marker(fixed))
  })
  it('keeps an explicitly chosen frame file when that same file also used to illustrate a following card', () => {
    const old = 'oxlyc-local://asset/p/.oxlyc/drama-media/old.png'
    const final = 'oxlyc-local://asset/p/.oxlyc/drama-media/new.png'
    const binding = { id: 'look', name: '礼服', tag: '礼服' }
    const result = resolveVideoCardSubmission('p', '[素材引用]\n' + marker(old) + ' 礼服；',
      [{ id: binding.id, name: binding.name, imageUrl: final, finalImageUrl: final }], false,
      { nodes: [], targetId: 'shot', videoAssetBindings: [binding] })
    expect(result.prompt).toContain(marker(final))
    expect(result.imageUrl(old)).toBe(final)
    expect(result.fixedImageUrl(old)).toBe(old)
  })
  it('retains the file chosen for a single occurrence of a repeatedly mentioned logical card', () => {
    const name = '礼服', url = buildDramaCardReference('p', 'look', name)
    const prompt = '[素材引用]\n' + marker(url) + '\n' + marker(url)
    const scope = { canvasId: 'here', targetId: 'shot',
      nodes: [{ id: 'chosen', title: '我选的版本', kind: 'image', result: { type: 'image', url: fixed } }],
      targetMeta: { magicReferenceBindings: [{ url, ordinal: 1, referencePolicy: 'pinned', nodeId: 'chosen', canvasId: 'here' }] },
    }
    const result = resolveVideoCardSubmission('p', prompt, [{ id: 'look', name, imageUrl: photo, finalImageUrl: photo }], false, scope)
    expect(result.prompt).toBe('[素材引用]\n' + marker(photo) + '\n' + marker(fixed))
    expect([...result.images.keys()]).toEqual([photo, fixed])
    expect(() => result.imageUrl(url)).toThrow('不同版本')
  })
  it('keeps the selected physical file after its old canvas node disappears, ahead of a different same-name image', () => {
    const name = 'Alex Finch17', tag = 'Alex Finch'
    const binding = { id: 'kit', nodeId: 'removed', canvasId: 'here', name, tag, imageUrl: fixed }
    const other = { id: 'another', kind: 'image', title: tag, result: { type: 'image', url: photo } }
    const scope = { canvasId: 'here', targetId: 'shot', nodes: [other], videoAssetBindings: [binding] }
    const result = resolveVideoCardSubmission('p', '[素材引用]\n@' + tag + ' ' + tag + '；', [{ id: 'kit', name, imageUrl: photo }], false, scope)
    expect(result.media).toEqual([{ kind: 'image', url: fixed }])
    expect([...result.images.keys()]).toEqual([fixed])
    expect(() => resolveVideoCardSubmission('p', '[素材引用]\n@' + tag, [], false, { ...scope, videoAssetBindings: [{
      ...binding, imageUrl: 'oxlyc-local://asset/other/detail.png',
    }] })).toThrow('选定的文件不可用')
  })
  it('sends each unillustrated card as a name and numbers only real files, including in legacy reference lists', () => {
    const prompt = '[素材引用]\n' + marker(card('木匣')) + ' 木匣 木匣；' + marker(fixed) + '；' +
      marker(card('旧路牌')) + '；' + marker(card('蓝灯')) + '\n固定文字：\n手握' + marker(card('木匣')) + ' 木匣上的花纹清晰。'
    const result = resolveVideoCardSubmission('p', prompt, [{ id: '旧路牌', name: '路牌', imageUrl: photo }])
    expect(result.prompt).toBe('[素材引用]\n木匣；' + marker(fixed) + '；' + marker(photo) + '；蓝灯\n固定文字：\n手握木匣 木匣上的花纹清晰。')
    expect([...result.images.keys()]).toEqual([fixed, photo])
    expect([...result.mentions]).toEqual([fixed, photo])
    expect(result.imageUrl(card('木匣'))).toBeUndefined()
    expect(result.imageUrl(card('旧路牌'))).toBe(photo)
    expect(result.imageUrl(fixed)).toBe(fixed)
  })

  it('keeps explicit image version and project identity errors', () => {
    expect(() => resolveVideoCardSubmission('p', marker(buildDramaCardReference('other', 'id', '木匣')), []))
      .toThrow('不属于当前项目')
    const version = buildDramaCardReference('p', 'id:image:old', '旧图')
    expect(() => resolveVideoCardSubmission('p', marker(version), [])).toThrow(/旧图.*版本已不可用/)
    expect(resolveVideoCardSubmission('p', marker(version), [{ id: 'id', imageVersionId: 'id:image:old', name: '木匣', imageUrl: photo }]).prompt)
      .toBe(marker(photo))
  })

  it('uses a renamed card’s current local name and keeps unfinished local assets ahead of published images', () => {
    const saved = marker(buildDramaCardReference('p', 'prop-card', '旧名字'))
    const cards = [{ id: 'prop-card', name: '木匣', imageUrl: fixed }]
    const node = { id: 'new', title: '木匣', kind: 'image' }
    const sibling = { id: 'other', nodes: [{ ...node, title: '旧名字', result: { type: 'image', url: fixed } }] }
    const scope = { canvasId: 'here', nodes: [node], otherCanvases: [sibling], targetId: 'shot' }
    const text = resolveVideoCardSubmission('p', '[素材引用]\n' + saved + ' 旧名字；', cards, false, scope)
    expect(text.prompt).toBe('[素材引用]\n木匣；')
    expect(text.images.size).toBe(0)
    expect(text.imageUrl(buildDramaCardReference('p', 'prop-card', '旧名字'))).toBeUndefined()
    const ready = resolveVideoCardSubmission('p', saved, cards, false, { ...scope, nodes: [{ ...node, result: { type: 'image', url: photo } }] })
    expect(ready.prompt).toBe(marker(photo))
  })

  it('retains a saved physical binding through renames and later image generation', () => {
    const caption = '[素材引用]\n@木匣 大号 <落款为 @木匣 >'
    expect(hasBoundVideoAssetMentions(caption, [bound])).toBe(false)
    const described = '[素材引用]\n@木匣 <落款为 @木匣 >'
    const ready = { id: 'prop', title: '木匣', kind: 'image', result: { type: 'image', url: photo } }
    expect(resolveVideoCardSubmission('p', described, [], false, { nodes: [ready], targetId: 'shot', canvasId: 'here', videoAssetBindings: [bound] }).prompt)
      .toBe('[素材引用]\n' + marker(photo) + ' <落款为 @木匣 >')
    const prompt = '[素材引用]\n' + marker(fixed) + '；@木匣 木匣；\n固定文字：\n@木匣'
    const node = { id: 'prop', title: '漆盒', kind: 'image' }
    const scope = { nodes: [node], targetId: 'shot', canvasId: 'here', videoAssetBindings: [bound] }
    const pending = resolveVideoCardSubmission('p', prompt, [], false, scope)
    expect(pending.prompt).toBe('[素材引用]\n' + marker(fixed) + '；漆盒；\n固定文字：\n@木匣')
    expect([...pending.images.keys()]).toEqual([fixed])
    const rendered = resolveVideoCardSubmission('p', prompt, [], false, { ...scope, nodes: [{ ...node, result: { type: 'image', url: photo } }] })
    expect(rendered.prompt).toBe('[素材引用]\n' + marker(fixed) + '；' + marker(photo) + ' 木匣；\n固定文字：\n@木匣')
    expect([...rendered.images.keys()]).toEqual([fixed, photo])
    expect(hasBoundVideoAssetMentions(prompt, [bound])).toBe(true)
    expect(hasBoundVideoAssetMentions('[素材引用]\n@木匣子；\n固定文字：\n@木匣', [bound])).toBe(false)
  })

  it('recovers a renamed materialized card by its confirmed node identity after checking the local title', () => {
    const prompt = '[素材引用]\n@木匣；'
    const saved = { ...bound, id: 'card-1' }
    const node = { id: bound.nodeId, kind: 'image', title: '漆面木匣', meta: { dramaAssetId: saved.id }, result: { type: 'image', url: photo } }
    const library = [{ id: saved.id, name: '木匣', imageUrl: fixed }]
    const scope = { canvasId: 'here', targetId: 'shot', nodes: [node], videoAssetBindings: [saved] }
    expect(resolveVideoCardSubmission('p', prompt, library, false, scope).prompt).toContain(marker(photo))
    expect(resolveVideoCardSubmission('p', prompt, library, false, { ...scope, nodes: [{ ...node, meta: { dramaAssetId: 'unrelated' } }] }).prompt).toContain(marker(fixed))
    const pending = { id: 'new-node', kind: 'image', title: '木匣' }
    const sibling = { ...scope, nodes: [pending], videoAssetBindings: [{ ...saved, canvasId: 'other' }], otherCanvases: [{ id: 'other', nodes: [node] }] }
    expect(resolveVideoCardSubmission('p', prompt, library, false, sibling).prompt).toBe('[素材引用]\n木匣；')
  })

  it('routes bound audio with an opaque URL through its audio slot', () => {
    const url = root + 'media/13'
    const node = { id: 'voice', title: '念白', kind: 'audio', result: { type: 'audio', url } }
    const binding = { id: 'node:other:voice', canvasId: 'other', nodeId: 'voice', name: '念白', tag: '念白' }
    const result = resolveVideoCardSubmission('p', '[素材引用]\n参考音：@念白。', [], false,
      { canvasId: 'here', nodes: [], targetId: 'shot', otherCanvases: [{ id: 'other', nodes: [node] }], videoAssetBindings: [binding] })
    expect(result.prompt).toBe('[素材引用]\n参考音：' + marker(url) + '。')
    expect(result.media).toEqual([{ kind: 'audio', url }])
    expect([...result.images.keys()]).toEqual([])
  })

  it('distinguishes picture and voice bindings with the same display name and logical ID', () => {
    const voiceUrl = root + 'voice.wav'
    const bindings = ['voice', 'look'].map(nodeId => ({ id: 'hero', name: '小林', tag: '小林', canvasId: 'here', nodeId }))
    const nodes = [{ id: 'look', title: '小林', kind: 'image', result: { type: 'image', url: photo } },
      { id: 'voice', title: '小林', kind: 'audio', result: { type: 'audio', url: voiceUrl } }]
    const result = resolveVideoCardSubmission('p', '[素材引用]\n@小林；参考音：@小林。', [], false,
      { canvasId: 'here', targetId: 'shot', nodes, videoAssetBindings: bindings })
    expect(result.prompt).toBe('[素材引用]\n' + marker(photo) + '；参考音：' + marker(voiceUrl) + '。')
    expect(result.media).toEqual([{ kind: 'image', url: photo }, { kind: 'audio', url: voiceUrl }])
    expect([...result.images.keys()]).toEqual([photo])
  })
})
