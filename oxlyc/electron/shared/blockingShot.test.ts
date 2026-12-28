import { expect, it } from 'vitest'
import { applyBlockingReference, blockingShotKeys, blockingShotNumberKey, describeFrame, resolveBlockingShot, resolveBlockingShotUsage, sceneBlockingCueKey } from './blockingShot'
import { emptyBlockingFrame, type SceneBlockingSnapshot } from './sceneBlocking'

function scene(): SceneBlockingSnapshot {
  return { sceneId: '17', readyA: false, readyB: false, record: { sceneId: '17', revision: 1,
    movement: '队长滑向中圈', bindings: {}, A: { ...emptyBlockingFrame(), description: '队长在替补席前' },
    B: { ...emptyBlockingFrame(), description: '队长抵达中圈' } } }
}

it('shares separate sides of consecutive cuts and follows changes to their actual source', () => {
  const state = scene()
  const shots = [1, 2, 3, 4].map(n => ({ id: 'n' + n, kind: 'video', title: 'SCENE 17 · 节点 ' + n, prompt: '' }))
  state.record!.shotEndpoints = {
    n1: { end: 'A' },
    n2: { start: { fromShotId: 'n1' }, end: 'B' },
    n3: { start: { fromShotId: 'n2' }, end: 'start' },
    n4: { start: { fromShotId: 'n3' } },
  }
  const usage = (n: number) => resolveBlockingShotUsage(state, [shots[n].id], shots[n], shots)
  expect(usage(0).cue).toContain('结束站位：队长在替补席前')
  expect(usage(0).start).toBeUndefined()
  expect(usage(1).endpoints).toMatchObject({ start: { slot: 'A', source: 'previous', fromShotId: 'n1' }, end: { slot: 'B', source: 'board' } })
  expect(usage(1).cue).not.toContain(state.record!.movement)
  expect(usage(2).cue).toContain('起止站位相同：队长抵达中圈')
  expect(usage(3).endpoints.start).toMatchObject({ slot: 'B', source: 'previous', fromShotId: 'n3' })
  state.record!.shotEndpoints.n2.end = 'script'
  shots[1].prompt = '[剧本原文]\n队长站在门口。队长走到窗边。'
  expect(usage(3).endpoints.start).toMatchObject({ text: expect.stringContaining('窗边'), source: 'previous' })
  expect(usage(3).endpoints.start.slot).toBeUndefined()
  shots[1].title = 'SCENE 17 · 节点 8'
  expect(usage(2).endpoints.start).toMatchObject({ unavailable: true, reason: 'not-adjacent' })
  expect(usage(3).cue).toBe('')
  shots[1].title = 'SCENE 7 · 节点 2'
  expect(usage(2).cue).toBe('')
})

it('resolves future-number endpoint reservations while preserving independent old bindings and rejecting missing or cyclic links', () => {
  const state = scene()
  state.record!.bindings = { 'scene-default': 'A' }
  const shot = { id: 'two', title: '节点 02', kind: 'video' }
  const other = { id: 'one', title: '节点 01', kind: 'video' }
  const peers = [shot, other]
  const keys = blockingShotKeys(shot, peers, '17')
  state.record!.shotEndpoints = { 'shot-number:2': { end: 'B' } }
  const usage = () => resolveBlockingShotUsage(state, keys, shot, peers)
  expect(usage().endpoints).toMatchObject({ start: { slot: 'A' }, end: { slot: 'B' } })
  state.record!.bindings.two = 'A'
  expect(usage().endpoints.end.slot).toBe('A')
  delete state.record!.bindings.two
  state.record!.shotEndpoints.two = { start: { fromShotId: 'one' } }
  state.record!.shotEndpoints.one = { start: { fromShotId: 'two' }, end: 'start' }
  expect(usage().endpoints.start).toMatchObject({ unavailable: true, reason: 'not-adjacent' })
  expect(usage().cue).toContain('结束站位：队长抵达中圈')
  state.record!.shotEndpoints.one = { end: 'script' }
  expect(usage().endpoints.start).toMatchObject({ unavailable: true, reason: 'no-position' })
  state.sourceIssue = '剧本已修改'
  expect(usage().cue).toBe('')
})

it('marks a retired post-movement plan as unavailable and retains the usable opposite endpoint', () => {
  const state = scene()
  state.record!.shotEndpoints = { close: { start: 'A', end: 'B' } }
  state.record!.movement = ''
  const shot = resolveBlockingShotUsage(state, ['close'])
  expect(shot.endpoints.end).toMatchObject({ slot: 'B', text: '', unavailable: true, reason: 'no-position' })
  expect(shot.cue).toContain('开始站位：队长在替补席前')
  expect(shot.cue).not.toContain('队长抵达中圈')
})

it('keeps an empty cutaway empty even with scene defaults, and resumes positioning only on the selected side', () => {
  const state = scene()
  state.record!.bindings = { 'scene-default': 'A' }
  const shots = [1, 2, 3].map(n => ({ id: 'n' + n, title: '镜头 ' + n, kind: 'video' }))
  state.record!.shotEndpoints = { n1: { start: 'A', end: 'none' }, n2: { start: { fromShotId: 'n1' }, end: 'start' },
    n3: { start: { fromShotId: 'n2' }, end: 'B' } }
  const get = (i: number) => resolveBlockingShotUsage(state, [shots[i].id], shots[i], shots)
  expect(get(0)).toMatchObject({ endPending: false, endpoints: { end: { source: 'omitted', omitted: true } } })
  expect(get(0).cue).toContain('开始站位：')
  expect(get(0).cue).not.toMatch(/起止站位相同|结束站位/u)
  expect(get(1)).toMatchObject({ cue: '', endPending: false, endpoints: { start: { source: 'previous', omitted: true },
    end: { source: 'start', omitted: true } } })
  expect(get(1).endpoints.end.unavailable).toBeUndefined()
  expect(get(2).endpoints.start).toMatchObject({ source: 'previous', omitted: true, fromShotId: 'n2' })
  expect(get(2).cue).toContain('结束站位：队长抵达中圈')
  expect(get(2).cue).not.toContain('开始站位')
})

it('holds a shared cut through a long sequence without flattening or recursion', () => {
  const state = scene()
  const shots = Array.from({ length: 500 }, (_, index) => ({ id: 'n' + index, title: '节点 ' + (index + 1), kind: 'video' }))
  state.record!.shotEndpoints = Object.fromEntries(shots.map((shot, i) => [shot.id, i === 0 ? { end: 'A' } :
    { start: { fromShotId: shots[i - 1].id }, end: 'start' }]))
  const last = shots[shots.length - 1]
  expect(resolveBlockingShotUsage(state, [last.id], last, shots).endpoints.end)
    .toMatchObject({ source: 'start', slot: 'A', text: state.record!.A.description })
  state.record!.shotEndpoints[shots[230].id].end = 'B'
  expect(resolveBlockingShotUsage(state, [last.id], last, shots).endpoints.end.slot).toBe('B')
})

it('uses start and end text even before images exist, retaining independent movements for multiple shots', () => {
  const state = scene()
  const cue = (key: string) => resolveBlockingShot(state, [key])
  expect(cue('unknown')).toBe('')
  expect(cue(sceneBlockingCueKey)).toContain('开始站位：队长在替补席前；走位：队长滑向中圈；结束站位：队长抵达中圈')
  state.record!.bindings = { one: 'A', two: 'transition', three: 'B', four: 'reverse' }
  expect(cue('one')).toContain('起止站位相同：队长在替补席前')
  expect(cue('two')).toContain('开始站位：队长在替补席前；走位：队长滑向中圈；结束站位：队长抵达中圈')
  expect(cue('three')).toContain('起止站位相同：队长抵达中圈')
  expect(cue('four')).toContain('开始站位：队长抵达中圈；结束站位：队长在替补席前')
  expect(cue('four')).not.toContain('滑向中圈')
  state.record!.shotPositions = { five: { start: '裁判在球门外', end: '裁判进到球门内' }, [sceneBlockingCueKey]: { start: '替补席在远端' } }
  expect(cue('five')).toContain('开始站位：裁判在球门外；结束站位：裁判进到球门内')
  expect(cue('new shot')).toContain('起止站位相同：替补席在远端')
  expect(resolveBlockingShot(state, [])).toBe('')
  state.record!.B.description = ''
  expect(cue('two')).toBe('')
  state.sourceIssue = '剧本已换版'
  expect(cue('one')).toBe('')
})

it('only assigns a previously reserved number within the correct scene and when that number is unique', () => {
  const state = scene()
  state.record!.shotPositions = { [blockingShotNumberKey(2)]: { start: '丹尼尔在门口' } }
  const node = { id: 'new', kind: 'video', title: 'SCENE 17 · 节点 02 · 24 秒', shotIndex: 10 }
  const others = [node, { id: 'board', kind: 'image', title: '镜头 02' }]
  const keys = blockingShotKeys(node, others, '1-17')
  expect(keys).toContain('shot-number:2')
  expect(resolveBlockingShot(state, keys)).toContain('丹尼尔在门口')
  expect(blockingShotKeys(node, others, '1-07')).toEqual([])
  expect(blockingShotKeys(node, [...others, { ...node, id: 'another' }], '17')).toEqual(['new'])
  expect(blockingShotKeys({ ...node, title: '镜头 2–4' }, [], '17')).not.toContain('shot-number:2')
  expect(blockingShotKeys({ ...node, title: '单人近景' }, [], '17')).toContain('shot-number:10')
  const parent = { ...node, meta: { sceneDraftKey: 'first-draft' } }
  const retry = { ...node, id: 'retry', regeneratedFrom: parent.id }
  expect(blockingShotKeys(retry, [retry, parent], '17').slice(0, 2)).toEqual(['retry', 'new'])
  expect(blockingShotKeys(retry, [retry, parent], '17')).toContain('first-draft')
  expect(blockingShotKeys(parent, [retry, parent], '17')).toContain('shot-number:2')
  expect(blockingShotKeys(retry, [retry, { ...parent, title: 'SCENE 07 · 节点 02' }], '17')).not.toContain('new')
})

it('reads the current shot script before a scene default and ignores its old generated line', () => {
  const state = scene()
  const keys = ['new-shot']
  const cue = (prompt: string) => resolveBlockingShot(state, keys, { prompt })
  expect(cue('低机位。队长在替补席前。')).toContain('起止站位相同：队长在替补席前')
  expect(cue('跟随：队长滑向中圈。')).toContain('结束站位')
  expect(cue('站位 B→A')).toMatch(/开始站位：队长抵达中圈；结束站位：队长在替补席前/u)
  const script = '低机位。\n[剧本原文]\n队长站在门口。队长走到长椅旁停下。'
  state.record!.bindings[sceneBlockingCueKey] = 'B'
  expect(cue(script)).toMatch(/开始站位：.*门口.*结束站位：.*长椅旁/u)
  expect(cue(script)).not.toContain('中圈')
  state.record!.bindings['new-shot'] = 'B'
  expect(cue(script)).toContain('起止站位相同：队长抵达中圈')
  state.record!.bindings = {}
  expect(cue(applyBlockingReference('球门特写', '开场站位：队长在替补席前'))).toBe('')
})

it('can use a node-local excerpt before any board exists, and never infers separate endings from shared scene background alone', () => {
  const snapshot = { ...scene(), record: null }
  const first = { id: 'first', kind: 'video', prompt: '[剧本原文]\n林岚站在门口。林岚走到窗边。' }
  const second = { id: 'second', kind: 'video', prompt: '[剧本原文]\n林岚站在窗边。林岚走到长椅旁。' }
  expect(resolveBlockingShot(snapshot, [first.id], first, [first, second])).toMatch(/结束站位：.*窗边/u)
  expect(resolveBlockingShot(snapshot, [second.id], second, [first, second])).toMatch(/结束站位：.*长椅旁/u)
  expect(resolveBlockingShot(snapshot, [second.id], second, [second, { ...first, prompt: second.prompt }])).toBe('')
  expect(resolveBlockingShot(snapshot, [first.id], { ...first, title: 'SCENE 07 · 门口' })).toBe('')
  const wrongScript = { ...first, title: 'SCENE 17 · 节点 01', prompt: '[剧本原文]\n## **SCENE 07 — 门口**\n队长在替补席前。队长滑向中圈。' }
  expect(resolveBlockingShot(scene(), [first.id], wrongScript)).toBe('')
})

it('borrows the adopted picture for a single opening and takes each ending from its own timed beat', () => {
  const snapshot = scene()
  snapshot.record!.B.description = '丹尼尔接近对手'
  snapshot.record!.bindings = { two: 'B-script' }
  const node = (id: string, text: string) => ({ id, title: '节点 · 20 秒', kind: 'video', prompt:
    '[剧本原文]\n丹尼尔推了对方一把。裁判将两人分开。\n本组镜头（节点内秒数）：\n0–19 秒｜双方退开。\n19–20 秒｜' + text })
  const two = node('two', '俯拍小全景，丹尼尔坐在受罚席。')
  const three = node('three', '三人站在冰面中央。')
  const usage = (n: typeof two) => resolveBlockingShotUsage(snapshot, [n.id], n, [two,three])
  expect(usage(two)).toMatchObject({ source: 'shot', phase: 'B-script', start: '丹尼尔接近对手', endSource: 'timing', end: expect.stringContaining('受罚席') })
  expect(usage(two).cue).toMatch(/开始站位：丹尼尔接近对手；结束站位：.*受罚席/u)
  expect(usage(three)).toMatchObject({ source: 'timing', end: '三人站在冰面中央' })
  expect(usage(three).cue).not.toContain('受罚席')
  snapshot.record!.bindings.two = 'B'
  expect(usage(two).cue).toContain('起止站位相同：丹尼尔接近对手')
})

it('keeps an opening only for a reserved shot without asserting the future ending is identical', () => {
  const snapshot = scene()
  snapshot.record!.bindings['shot-number:2'] = 'A-script'
  const pending = resolveBlockingShotUsage(snapshot, ['shot-number:2'])
  expect(pending).toMatchObject({ source: 'shot', phase: 'A-script', endPending: true })
  expect(pending.cue).toContain('开始站位：队长在替补席前')
  expect(pending.cue).not.toMatch(/起止站位相同|结束站位/u)
  const linked = resolveBlockingShotUsage(snapshot, ['future-node','shot-number:2'], { prompt: '剧本原文：林岚走到窗边。' })
  expect(linked).toMatchObject({ phase: 'A-script', endPending: false, endSource: 'script' })
  expect(linked.cue).toMatch(/开始站位：队长在替补席前；结束站位：.*窗边/u)
})

it('fills positions missing from the description without replacing its actor or landmark placements', () => {
  const description = '窗户位于左墙。Ann sits by the desk across from Anna, facing the desk，林岚在看门口。'
  expect(describeFrame({ ...emptyBlockingFrame(), description,
    anchors: [{ label: '窗户', x: 85, y: 15 }, { label: '门口', x: 80, y: 80 }],
    actors: [{ id: 'ann', name: 'Ann', x: 10, y: 10, facing: 90 },
      { id: 'anna', name: 'Anna', x: 50, y: 50, facing: 180 }, { id: 'lin', name: '林岚', x: 10, y: 50, facing: 90 }],
  })).toBe('窗户位于左墙。Ann sits by the desk across from Anna, facing the desk，林岚在看门口；门口位于右侧近区；Anna位于中部中区，面向前方；林岚位于左侧中区，面向右方')
})

it.each(['\n', '\r\n'])('edits only its own line at the end of the correct asset section, including round trips', eol => {
  const prompt = ['【影片风格】', '写实', '【素材引用】', '@林岚 饰演队长；', '', '[剧本原文]', '她说：“本镜站位（自动同步）：保留我的台词”。', ''].join(eol)
  const added = applyBlockingReference(prompt, '开始站位：门口；结束站位：桌边')
  const note = '如引用站位图，仅参考人物的相对位置、朝向和走位。严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。图中的人物线色、姓名、手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。'
  expect(added).toContain('@林岚 饰演队长；' + eol + '本镜站位（自动同步）：开始站位：门口；结束站位：桌边。' + note + eol + eol + '[剧本原文]')
  expect(applyBlockingReference(added, '开始站位：门口；结束站位：桌边')).toBe(added)
  const pasted = prompt.replace('饰演队长；', '饰演队长；' + eol + '开始站位：门口；结束站位：桌边。' + note)
  expect(applyBlockingReference(pasted, '开始站位：门口；结束站位：桌边')).toBe(added)
  expect(applyBlockingReference(pasted.replace(note,'如引用站位图，该图只用于说明人物站位。图中的人物线色、姓名、手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。'), '开始站位：门口；结束站位：桌边')).toBe(added)
  expect(applyBlockingReference(applyBlockingReference(added, '更新后'), '')).toBe(prompt)
  const bare = ['正文', '下一句', ''].join(eol)
  expect(applyBlockingReference(applyBlockingReference(bare, '站位甲'), '')).toBe(bare)
  expect(applyBlockingReference('', '站位甲')).toBe('')
  expect(applyBlockingReference('[素材引用]', '站位甲')).toBe('[素材引用]')
  const authored = '人物特写' + eol + eol + '[素材引用]'
  expect(applyBlockingReference(applyBlockingReference(authored, '站位甲'), '')).toBe(authored)
})
