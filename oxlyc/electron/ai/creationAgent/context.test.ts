import { expect, it } from 'vitest'
import { parseRequest, requestedScene, requestsCanvas } from './context'

const input = {
  projectId: 'p', canvasId: 'c', vendorKey: 'direct', modelKey: 'text', message: '你好', requestId: 'q',
}

it.each([
  ['给我写 1-1 的提示词', '1-1'],
  ['读一下第二集的第一场', '2-1'],
  ['聊聊这场戏的潜台词', '本场'],
  ['为本场写一组镜头提示词', '本场'],
  ['润色当前场次', '本场'],
  ['Talk through the subtext of this scene', '本场'],
  ['Write shot prompts for this scene', '本场'],
])('permits only the scene named in %s', (message, expected) => {
  expect(requestedScene({ ...input, message })).toBe(expected)
})

it.each([
  '你好', '1-1 等于多少？', '分析本场比赛', '给我写 1-1 和 1-2 的提示词',
  '不要读 1-1 的提示词', '比如我说，给我写 1-1 的提示词', '不要润色本场',
  '“润色这场戏”', 'Talk about this scene and scene 2', 'Do not read this scene',
  '以下是正文\n请帮我读一下第一场', '请读本场，再总结 1-2 的剧情',
])('blocks implicit or ambiguous scene lookups for %s', message => {
  expect(requestedScene({ ...input, message, history: [{ role: 'user', content: '给我写 1-1 的提示词' }] })).toBeUndefined()
})

it('retains only bounded chat roles and no hidden context', () => {
  const history = Array.from({ length: 50 }, (_, i) => ({
    role: i % 2 ? 'assistant' as const : 'user' as const, content: 'x'.repeat(2000), reference: 'old draft',
  }))
  const parsed = parseRequest({ ...input, history })
  expect(parsed.history).toHaveLength(16)
  expect(parsed.history[0]).not.toHaveProperty('reference')
  expect(parseRequest({ ...input, history: history.map(turn => ({ ...turn, content: 'ok' })) }).history).toHaveLength(24)
})

it('limits canvas access to contextual commands', () => {
  const history = [{ role: 'user' as const, content: '看一下画布' }]
  expect(requestsCanvas({ ...input, history })).toBe(false)
  expect(requestsCanvas({ ...input, history, message: '改成蓝色' })).toBe(true)
  expect(requestsCanvas({ ...input, history, message: '别读画布' })).toBe(false)
  expect(requestsCanvas({ ...input, canvasId: '', message: '看一下画布' })).toBe(false)
})

it.each([
  ['把剧本 1-1 做成画布上的图片节点', '1-1'],
  ['给 1-1 写提示词，放到画布上', '1-1'],
  ['把这场戏放到画布上', '本场'],
  ['请将创作区里的剧本第2集第3场做成视频节点。', '2-3'],
  ['把本场内容放进当前画布', '本场'],
])('opens scene and canvas tools together for %s', (message, code) => {
  expect(requestedScene({ ...input, message })).toBe(code)
  expect(requestsCanvas({ ...input, message })).toBe(true)
})

it.each([
  '给画布上的节点 1-1 写提示词', '把画布节点 1-1 做成图片节点', '把 1-1 图片节点放到画布上',
  '给 1-1 节点写提示词，放到画布上', '把画布上 1-1 的内容重新放到画布上',
  '把 1-1 做成图片节点', '把剧本 1-1 和 1-2 都做成画布上的图片节点',
])('keeps canvas access separate from ambiguous or existing nodes in %s', message => {
  expect(requestedScene({ ...input, message })).toBeUndefined()
  expect(requestsCanvas({ ...input, message })).toBe(true)
})

it.each([
  '不要把剧本 1-1 做成画布上的图片节点', '别把这场戏放到画布上', '给 1-1 写提示词，不要放到画布上',
  '比如我说，给 1-1 写提示词，放到画布上', '用户说把剧本 1-1 做成画布上的图片节点',
  '请转述“把这场戏放到画布上”', '“把这场戏放到画布上”是什么意思？',
])('opens neither tool on negated or reported instructions in %s', message => {
  expect(requestedScene({ ...input, message })).toBeUndefined()
  expect(requestsCanvas({ ...input, message })).toBe(false)
})
