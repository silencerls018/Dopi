import { describe, expect, it } from 'vitest'
import { buildDramaCardReference } from './cardReference'
import { hasBoundVideoAssetMentions, resolveVideoCardSubmission } from './videoCardSubmission'

const marker = (url: string) => '@[asset:' + encodeURIComponent(url) + ']'
const card = (name: string) => buildDramaCardReference('p', name, name)
const root = 'oxlyc-local://asset/p/'
const fixed = root + 'detail.png'
const photo = root + 'updated.png'
const bound = { id: 'node:here:prop', nodeId: 'prop', canvasId: 'here', name: '木匣', tag: '木盒' }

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
