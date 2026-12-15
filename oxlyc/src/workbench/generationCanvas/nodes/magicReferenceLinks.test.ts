import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildProjectReferenceCandidates, findMagicReferenceIntents, hasMagicReferenceSyntax, magicReferenceReplacement, replaceMagicReferenceOccurrences } from './magicReferenceLinks'

const node = (id: string, title: string, url: string, type: 'image' | 'video' | 'audio' = 'image') => ({
  id,
  kind: type === 'audio' ? 'audio' : type === 'video' ? 'video' : 'asset',
  title,
  position: { x: 0, y: 0 },
  result: { id: `${id}-result`, type, url, createdAt: 1 },
}) as GenerationCanvasNode

describe('magicReferenceLinks', () => {
  it.each(['[剧本原文]', '固定文字：保持台词'])('只升级素材栏里的普通名称，保留 %s 里的台词和显式引用', next => {
    const candidates = buildProjectReferenceCandidates({
      activeCanvasId: '1-1', canvases: [], targetNodeId: 'shot',
      currentNodes: [node('hero', '小林', 'local://hero'), node('extra', '路人', 'local://extra')],
    })
    const chip = '@[asset:local%3A%2F%2Fhero]'
    const intro = '开场：@小林 和 @路人\r\n【素材引用】\r\n'
    const outro = `\r\n${next}\r\n@小林 对 @路人 说话，镜头里已有 ${chip}`
    const prompt = intro + '- @小林：定妆' + outro
    expect(hasMagicReferenceSyntax(intro + outro.replace(chip, ''))).toBe(false)
    expect(hasMagicReferenceSyntax(intro + outro)).toBe(true)
    expect(hasMagicReferenceSyntax('@路人 走过')).toBe(true)
    const intents = findMagicReferenceIntents(prompt, candidates)
    expect(intents.map(i => [i.name, i.structured, i.occurrences.length])).toEqual([
      ['小林', false, 1], ['小林', true, 1],
    ])
    const rewritten = replaceMagicReferenceOccurrences(prompt, intents.flatMap(intent => intent.occurrences.map(occurrence => ({
      occurrence, marker: magicReferenceReplacement(intent, intent.candidates[0]),
    }))))
    expect(rewritten).toBe(intro + `- ${chip} 小林：定妆` + outro)
  })

  it('uses the shot binding to distinguish same-name costumes and waits for that exact one to be rendered', () => {
    const first = { ...node('one', '林岚', 'local://one'), meta: { dramaAssetId: 'raincoat' } }
    const second = { ...node('two', '林岚', 'local://two'), meta: { assetId: 'uniform' } }
    const rows = buildProjectReferenceCandidates({ activeCanvasId: '1-3', currentNodes: [first, second], canvases: [], targetNodeId: 'shot' })
    const binding = [{ id: 'raincoat', name: '林岚', tag: '林岚（雨衣）', nodeId: 'one', canvasId: '1-3' }]
    const prompt = '@林岚 推门'
    expect(findMagicReferenceIntents(prompt, rows, [], binding)[0].candidates.map(c => c.nodeId)).toEqual(['one'])
    expect(findMagicReferenceIntents(prompt, rows.slice(1), [], binding)[0].candidates).toEqual([])
    const logical = [{ id: 'raincoat', name: '林岚', tag: '林岚（雨衣）' }]
    expect(findMagicReferenceIntents(prompt, rows, [], logical)[0].candidates.map(c => c.nodeId)).toEqual(['one', 'two'])
    expect(findMagicReferenceIntents(prompt, rows.slice(1), [], logical)[0].candidates.map(c => c.nodeId)).toEqual(['two'])
    const plain = buildProjectReferenceCandidates({ activeCanvasId: 'scene-a', currentNodes: [node('n', '小黄', 'local://a')], canvases: [], targetNodeId: 'shot' })
    expect(findMagicReferenceIntents('@旧名字 进门', plain, [], [{ id: 'node:scene-a:n', name: '旧名字' }])[0].candidates.map(c => c.nodeId)).toEqual(['n'])
  })
  it('keeps exactly one written name for new crew lines and old lines, including prefix-sharing names', () => {
    const candidates = buildProjectReferenceCandidates({
      activeCanvasId: 'one', canvases: [], targetNodeId: 'video',
      currentNodes: [node('hero', '青龙', 'local://hero.png'), node('sword', '青龙偃月刀', 'local://sword.png')],
    })
    const prompt = '- @青龙 青龙：深色衣袍。\n- @青龙：旧格式。\n- @青龙偃月刀 青龙偃月刀：长柄。'
    const intents = findMagicReferenceIntents(prompt, candidates)
    const rewrite = replaceMagicReferenceOccurrences(prompt, intents.flatMap(intent => intent.occurrences.map(occurrence => ({
      occurrence, marker: magicReferenceReplacement(intent, intent.candidates[0]),
    }))))
    expect(rewrite).toBe('- @[asset:local%3A%2F%2Fhero.png] 青龙：深色衣袍。\n- @[asset:local%3A%2F%2Fhero.png] 青龙：旧格式。\n- @[asset:local%3A%2F%2Fsword.png] 青龙偃月刀：长柄。')
    const repeated = findMagicReferenceIntents(rewrite, candidates)
    expect(repeated.every(intent => intent.structured)).toBe(true)
    expect(replaceMagicReferenceOccurrences(rewrite, repeated.flatMap(intent => intent.occurrences.map(occurrence => ({
      occurrence, marker: magicReferenceReplacement(intent, intent.candidates[0]),
    }))))).toBe(rewrite)
  })
  it('does not invent an image match when only a differently named art asset exists', () => {
    const candidates = buildProjectReferenceCandidates({
      activeCanvasId: 'one', canvases: [], targetNodeId: 'video',
      currentNodes: [node('hero', '青龙人物图', 'local://hero.png')],
    })
    expect(findMagicReferenceIntents('@青龙 青龙：深色衣袍。', candidates)).toEqual([])
  })
  it.each(['：Dark coat.', '；', ', ', '\n', ''])('matches a full spaced name followed by %j without binding its shorter prefix', ending => {
    const candidates = buildProjectReferenceCandidates({
      activeCanvasId: 'one', canvases: [], targetNodeId: 'video',
      currentNodes: [node('short', 'John', 'local://john.png'), node('full', 'John Smith', 'local://smith.png')],
    })
    const prompt = '@John Smith John Smith' + ending
    expect(findMagicReferenceIntents(prompt, candidates).map(intent => intent.name)).toEqual(['John Smith'])
    expect(findMagicReferenceIntents(prompt, candidates.slice(0, 1))).toEqual([])
  })

  it('keeps only one asset name and preserves the literal description when a generated reference becomes a file', () => {
    const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'one', canvases: [], targetNodeId: 'shot',
      currentNodes: [node('first', 'Alex', 'alex.png'), node('full', 'Alex Finch', 'finch.png')] })
    const prompt = '【素材引用】\n@Alex Finch <外套上绣着 @Alex>；'
    const [intent] = findMagicReferenceIntents(prompt, candidates)
    expect(intent.name).toBe('Alex Finch')
    expect(replaceMagicReferenceOccurrences(prompt, [{ occurrence: intent.occurrences[0], marker: magicReferenceReplacement(intent, intent.candidates[0]) }]))
      .toBe('【素材引用】\n@[asset:finch.png] <外套上绣着 @Alex>；')
    expect(findMagicReferenceIntents(prompt, candidates.filter(candidate => candidate.title === 'Alex'))).toEqual([])
  })

  it('reuses existing captions for props, sets and cast while preserving ordinary prose', () => {
    const rows = buildProjectReferenceCandidates({
      activeCanvasId: 'one', canvases: [], targetNodeId: 'shot',
      currentNodes: [node('prop', '信封', 'prop.png'), node('set', '站台（雨）', 'set.png'), node('cast', '林岚', 'cast.png'),
        node('voice', '林岚音色', 'voice.mp3', 'audio')],
    })
    const prompt = '[素材引用]\n@信封 信封；@站台（雨） 站台（雨），\n@林岚 林岚参考音@林岚音色。\n@信封 信封上有邮戳'
    const intents = findMagicReferenceIntents(prompt, rows)
    const rewritten = replaceMagicReferenceOccurrences(prompt, intents.flatMap(intent => intent.occurrences.map(occurrence => ({
      occurrence, marker: magicReferenceReplacement(intent, intent.candidates[0]),
    }))))
    expect(rewritten).toBe('[素材引用]\n@[asset:prop.png] 信封；@[asset:set.png] 站台（雨），\n@[asset:cast.png] 林岚参考音@[asset:voice.mp3]。\n@[asset:prop.png] 信封 信封上有邮戳')
  })

  it('retains the spelling of a repeated cast caption when a scene look is matched case-insensitively', () => {
    const rows = buildProjectReferenceCandidates({
      activeCanvasId: 'one', canvases: [], targetNodeId: 'shot',
      currentNodes: [{ ...node('cast', 'Avery Kim', 'look.png'), meta: { dramaAssetId: 'costume' } }],
    })
    const prompt = '[素材引用]\n@avery kim avery kim；'
    const [intent] = findMagicReferenceIntents(prompt, rows, [], [], new Map([['Avery Kim', new Set(['costume'])]]))
    expect(replaceMagicReferenceOccurrences(prompt, [{ occurrence: intent.occurrences[0], marker: magicReferenceReplacement(intent, intent.candidates[0]) }]))
      .toBe('[素材引用]\n@[asset:look.png] avery kim；')
  })
  it('indexes live current-canvas nodes and nodes from every other project canvas', () => {
    const target = node('target', '视频', 'local://out.mp4', 'video')
    const current = node('current', '当前人物', 'local://current.png')
    const remote = node('remote', '其他场景', 'local://remote.png')
    const got = buildProjectReferenceCandidates({
      activeCanvasId: '1-1',
      targetNodeId: target.id,
      currentNodes: [target, current],
      canvases: [
        { id: '1-1', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: { nodes: [], edges: [], groups: [] } },
        { id: '1-2', name: '1-2', createdAt: 1, updatedAt: 1, snapshot: { nodes: [remote], edges: [], groups: [] } },
      ],
    })
    expect(got.map((item) => [item.title, item.currentCanvas, item.canvasName])).toEqual([
      ['当前人物', true, '1-1'],
      ['其他场景', false, '1-2'],
    ])
  })

  it('lists the current canvas first and keeps the sibling location selectable for the same file', () => {
    const current = node('current', '女主', 'local://hero.png')
    const mirror = node('mirror', '女主', 'local://hero.png')
    const got = buildProjectReferenceCandidates({
      activeCanvasId: '1-1', targetNodeId: 'target', currentNodes: [current],
      canvases: [
        { id: '1-1', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: { nodes: [], edges: [], groups: [] } },
        { id: '1-2', name: '1-2', createdAt: 1, updatedAt: 1, snapshot: { nodes: [mirror], edges: [], groups: [] } },
      ],
    })
    expect(got.map(row => row.nodeId)).toEqual(['current', 'mirror'])
  })

  it('matches the longest exact node name and preserves duplicate-name choices', () => {
    const candidates = [
      node('short', '女主', 'local://short.png'),
      node('long-a', '女主定妆', 'local://long-a.png'),
      node('long-b', '女主定妆', 'local://long-b.png'),
    ].map((source) => ({
      key: source.id, canvasId: '1-1', canvasName: '1-1', nodeId: source.id, title: source.title,
      url: source.result!.url!, assetKind: 'image' as const, currentCanvas: true, node: source,
    }))
    const got = findMagicReferenceIntents('参考@女主定妆，然后看@女主。', candidates)
    expect(got.map((item) => [item.name, item.candidates.length])).toEqual([['女主定妆', 2], ['女主', 1]])
  })

  it('does not match a shorter node name inside a longer @ name', () => {
    const source = node('short', '小林', 'url://xiaolin')
    const candidates = [{
      key: source.id, canvasId: '1-1', canvasName: '1-1', nodeId: source.id, title: source.title,
      url: source.result!.url!, assetKind: 'image' as const, currentCanvas: true, node: source,
    }]
    expect(findMagicReferenceIntents('让 @小林角色 缓慢转身', candidates)).toEqual([])
    expect(findMagicReferenceIntents('@小林-战甲 小林-战甲：黑色甲胄。', candidates)).toEqual([])
    expect(findMagicReferenceIntents('@小林/侧面 小林/侧面：黑色甲胄。', candidates)).toEqual([])
    expect(findMagicReferenceIntents('让 @小林，缓慢转身', candidates)).toHaveLength(1)
  })

  it('recognizes persisted exact mentions by URL without treating their contents as plain text', () => {
    const source = node('hero', '女主', 'local://hero 1.png')
    const candidate = {
      key: source.id, canvasId: '1-1', canvasName: '1-1', nodeId: source.id, title: source.title,
      url: source.result!.url!, assetKind: 'image' as const, currentCanvas: true, node: source,
    }
    const got = findMagicReferenceIntents(`保持一致 @[asset:${encodeURIComponent(candidate.url)}]`, [candidate])
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ url: candidate.url, structured: true })
  })

  it('reopens every same-name file after one duplicate name has already been selected', () => {
    const selected = node('selected', '高岩', 'local://gaoyan-a.png')
    const other = node('other', '高岩', 'local://gaoyan-b.png')
    const hashAlias = node('hash', '891211277_6a02dbb', 'local://gaoyan-a.png')
    const projectAlias = node('asset', 'edit-gen-v2-asset', 'local://gaoyan-a.png')
    const rows = [selected, other, hashAlias, projectAlias].map((source) => ({
      key: source.id, canvasId: '1-1', canvasName: '1-1', nodeId: source.id, title: source.title,
      url: source.result!.url!, assetKind: 'image' as const, currentCanvas: true, node: source,
    }))

    const got = findMagicReferenceIntents(`再次选择 @[asset:${encodeURIComponent(selected.result!.url!)}]`, rows)
    expect(got).toHaveLength(1)
    expect(got[0].name).toBe('高岩')
    expect(got[0].candidates.map((item) => [item.title, item.url])).toEqual([
      ['高岩', 'local://gaoyan-a.png'],
      ['高岩', 'local://gaoyan-b.png'],
    ])
  })

  it('rewrites only successful occurrences without shifting later positions', () => {
    const prompt = '@甲 看向 @乙'
    const intents = findMagicReferenceIntents(prompt, [
      { key: 'a', canvasId: '1', canvasName: '1', nodeId: 'a', title: '甲', url: 'a.png', assetKind: 'image', currentCanvas: true, node: node('a', '甲', 'a.png') },
      { key: 'b', canvasId: '1', canvasName: '1', nodeId: 'b', title: '乙', url: 'b.png', assetKind: 'image', currentCanvas: true, node: node('b', '乙', 'b.png') },
    ])
    expect(replaceMagicReferenceOccurrences(prompt, [
      { occurrence: intents[0].occurrences[0], marker: 'A-LONG-MARKER' },
      { occurrence: intents[1].occurrences[0], marker: 'B' },
    ])).toBe('A-LONG-MARKER 看向 B')
  })

  it('建立引用 Chip 时保留原素材名正文，只去掉触发符 @', () => {
    const source = node('hero', '高岩', 'local://gaoyan.png')
    const candidate = {
      key: source.id, canvasId: '1-1', canvasName: '1-1', nodeId: source.id, title: source.title,
      url: source.result!.url!, assetKind: 'image' as const, currentCanvas: true, node: source,
    }
    const prompt = '@高岩：满脸血迹、破损防寒服'
    const intent = findMagicReferenceIntents(prompt, [candidate])[0]
    const rewritten = replaceMagicReferenceOccurrences(prompt, [
      { occurrence: intent.occurrences[0], marker: magicReferenceReplacement(intent, candidate) },
    ])
    expect(rewritten).toBe(`@[asset:${encodeURIComponent(candidate.url)}] 高岩：满脸血迹、破损防寒服`)
  })

  it('音色参考行只匹配同名音频，并把 @名称原位替换为音频 Chip', () => {
    const portrait = node('portrait', '高岩', 'local://gaoyan.png', 'image')
    const voice = node('voice', '高岩', 'local://gaoyan.wav', 'audio')
    const candidates = [portrait, voice].map((source) => ({
      key: source.id, canvasId: '1-1', canvasName: '1-1', nodeId: source.id, title: source.title,
      url: source.result!.url!, assetKind: source.result!.type as 'image' | 'audio', currentCanvas: true, node: source,
    }))
    const prompt = '声音 / AUDIO\n高岩音色参考：@高岩'
    const intent = findMagicReferenceIntents(prompt, candidates)[0]
    expect(intent.key).toBe('voice:高岩')
    expect(intent.candidates.map((candidate) => candidate.assetKind)).toEqual(['audio'])
    const rewritten = replaceMagicReferenceOccurrences(prompt, [
      { occurrence: intent.occurrences[0], marker: magicReferenceReplacement(intent, intent.candidates[0]) },
    ])
    expect(rewritten).toBe(`声音 / AUDIO\n高岩音色参考：@[asset:${encodeURIComponent(voice.result!.url!)}]`)
    expect(findMagicReferenceIntents(rewritten, candidates)[0].candidates.map(row => row.nodeId)).toEqual(['voice'])
  })

  it('音色标签保留待补，只在对应音频出现后提供连接', () => {
    const rows = buildProjectReferenceCandidates({
      activeCanvasId: 'one', canvases: [], targetNodeId: 'shot',
      currentNodes: [
        node('portrait', '诗扬', 'local://hero.png'),
        node('system-image', '系统音色', 'local://system.png'),
        node('sample', '诗扬', 'local://voice.wav', 'audio'),
        node('system-voice', '系统音色', 'local://system.wav', 'audio'),
      ],
    })
    const prompt = '[素材引用]\n@诗扬 诗扬参考音@诗扬；\n诗扬音色参考：@诗扬；\n@系统音色 系统音色。'
    const voices = (candidates: typeof rows) => findMagicReferenceIntents(prompt, candidates).filter(intent => intent.key.startsWith('voice:'))
    expect(voices(rows.filter(row => row.assetKind === 'image')).map(intent => intent.candidates)).toEqual([[], []])
    expect(voices(rows).map(intent => [intent.occurrences.length, intent.candidates.map(row => row.nodeId)])).toEqual([
      [2, ['sample']], [1, ['system-voice']],
    ])
    expect(findMagicReferenceIntents('请参考 @系统音色 海报', rows)[0].candidates.map(row => row.nodeId))
      .toEqual(['system-image', 'system-voice'])
  })
})
