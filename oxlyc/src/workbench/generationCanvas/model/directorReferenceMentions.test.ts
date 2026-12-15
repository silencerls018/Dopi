import { describe, expect, it } from 'vitest'
import { materializeDirectorReferenceMentions } from './directorReferenceMentions'
import type { GenerationCanvasNode } from './generationCanvasTypes'

describe('program crew references arriving after node creation', () => {
  const text = '当前有效参考素材 / ACTIVE REFERENCES\n\n- 人物（文字设定）：朱雀听话后的反应\n\n环境氛围与空间层次 / Atmosphere & Spatial Layers'
  const target = () => ({ id: 'video', kind: 'video', prompt: text, meta: { crewReferenceRequests: [{ assetId: 'stable-id', category: 'character', description: '朱雀听话后的反应', referenceIndex: 0 }] } } as unknown as GenerationCanvasNode)
  const source = () => ({ id: 'image', kind: 'image', title: '已改名', meta: { assetId: 'stable-id' }, result: { type: 'image', url: 'oxlyc-local://real.png' } } as unknown as GenerationCanvasNode)
  const edges = [{ id: 'edge', source: 'image', target: 'video', mode: 'reference' as const }]
  it('binds by stable asset ID once the connected image exists, regardless of title', () => {
    expect(materializeDirectorReferenceMentions(target(), [source()], edges).prompt).toContain('@[asset:oxlyc-local%3A%2F%2Freal.png]')
  })
  it('keeps text settings for missing results, missing edges, or ambiguous identity', () => {
    const noResult = source(); delete noResult.result
    expect(materializeDirectorReferenceMentions(target(), [noResult], edges).prompt).toBe(text)
    expect(materializeDirectorReferenceMentions(target(), [source()], []).prompt).toBe(text)
    expect(materializeDirectorReferenceMentions(target(), [source(), source()], edges).prompt).toBe(text)
  })
  it('preserves edited references and does not silently switch already-bound image versions', () => {
    const edited = target(); edited.prompt = text.replace('朱雀听话后的反应', '用户修改的反应')
    expect(materializeDirectorReferenceMentions(edited, [source()], edges).prompt).toBe(edited.prompt)
    const bound = target(); bound.prompt = text.replace('人物（文字设定）', '@[asset:original]')
    expect(materializeDirectorReferenceMentions(bound, [source()], edges).prompt).toBe(bound.prompt)
  })
  it('binds a compact entry once without duplicating its name or changing state and other references', () => {
    const unresolvedLine = '- @朱雀：深红衣袍；\n  袖口是白色。'
    const summary = '开场接戏\n- 场景：门边。\n素材与声音规则\n\n- @院子：门边。\n' + unresolvedLine
    const tail = '\n\n- 声音规则：保持。\n逐镜拍摄\n镜头01｜0–2秒\n' + unresolvedLine
    const named = target()
    named.prompt = summary + tail
    named.meta = { crewReferenceRequests: [{ assetId: 'stable-id', name: '朱雀', description: '外观', unresolvedLine, referenceIndex: 1 }] }
    const bound = materializeDirectorReferenceMentions(named, [source()], edges)
    expect(bound.prompt).toBe(summary.replace('- @朱雀：', '- @[asset:oxlyc-local%3A%2F%2Freal.png] 朱雀：') + tail)
    expect(materializeDirectorReferenceMentions({ ...named, prompt: bound.prompt }, [source()], edges).prompt).toBe(bound.prompt)
    const edited = { ...named, prompt: named.prompt.replace('深红', '亮红') }
    expect(materializeDirectorReferenceMentions(edited, [source()], edges).prompt).toBe(edited.prompt)
  })
  it.each(['3. 现场气氛与环境活动', '3. 本段起始状态 / Initial World State'])('binds late art within the references before %s, preserving exact design and world state', (nextHeading) => {
    const unresolvedLine = '- @朱雀 朱雀：深红衣袍；\n朱雀听话后的反应'
    const remaining = nextHeading + '\n\n- 人物站位与状态：朱雀站在帅案西侧。\n' + unresolvedLine
    const named = target()
    named.prompt = `2. 场景与角色设定 / Set & Character Setup (Active References)\n\n- @帅帐 帅帐：宽大帅案。\n空置的案面。\n${unresolvedLine}\n\n${remaining}`
    named.meta = { ...named.meta, crewReferenceRequests: [{ assetId: 'stable-id', name: '朱雀', unresolvedLine, category: 'character', description: '朱雀听话后的反应', referenceIndex: 1 }] }
    const result = materializeDirectorReferenceMentions(named, [source()], edges)
    expect(result.prompt).toContain('- @[asset:oxlyc-local%3A%2F%2Freal.png] 朱雀：深红衣袍；\n朱雀听话后的反应')
    expect(result.prompt.endsWith(remaining)).toBe(true)
    const archived = { ...named, meta: { ...named.meta, crewSuperseded: true } }
    expect(materializeDirectorReferenceMentions(archived, [source()], edges).prompt).toBe(named.prompt)
    expect(materializeDirectorReferenceMentions(named, [source()], []).prompt).toBe(named.prompt)
    const edited = { ...named, prompt: named.prompt.replace('深红衣袍', '用户改成蓝衣') }
    expect(materializeDirectorReferenceMentions(edited, [source()], edges).prompt).toBe(edited.prompt)
  })
})

describe('director asset tags shared with another canvas tool', () => {
  const image = (id: string, title: string, assetId = id) => ({
    id, kind: 'image' as const, title, position: { x: 0, y: 0 }, meta: { assetId },
    result: { id: id + '-result', url: 'https://example.test/' + id, type: 'image' as const, createdAt: 1 },
  })
  const target: GenerationCanvasNode = { id: 'video', kind: 'video', title: '视频', position: { x: 0, y: 0 },
    prompt: '@林 / @林青 / @林青家', meta: { directorReferenceTags: ['@林', '@林青', '@林青家'] } }
  const edge = (source: string) => ({ id: source, source, target: target.id })
  it('resolves exact asset node names and leaves a longer unresolved tag intact', () => {
    const result = materializeDirectorReferenceMentions(target, [image('a', '林'), image('b', '林青')], [edge('a'), edge('b')])
    expect(result.prompt).toBe('@[asset:https%3A%2F%2Fexample.test%2Fa] / @[asset:https%3A%2F%2Fexample.test%2Fb] / @林青家')
  })
  it('keeps an established identity through rename, missing source, and a new asset taking the previous name', () => {
    const pinned = { ...target, meta: { ...target.meta, directorReferenceBindings: [{ tag: '@林', assetId: 'original' }] } }
    const renamed = image('a', '林（新名）', 'original'), other = image('b', '林')
    const missing = materializeDirectorReferenceMentions(pinned, [other], [edge('b')])
    expect(missing).toEqual({ prompt: pinned.prompt, bindings: pinned.meta.directorReferenceBindings })
    const present = materializeDirectorReferenceMentions(pinned, [other, renamed], [edge('a'), edge('b')])
    expect(present.prompt).toContain('@[asset:https%3A%2F%2Fexample.test%2Fa] / @林青 / @林青家')
  })
})
