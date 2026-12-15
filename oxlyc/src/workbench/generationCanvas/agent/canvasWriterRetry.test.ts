import { expect, it } from 'vitest'
import { latestCanvasWriterFailure } from './canvasWriterRetry'

it('only reuses the latest pre-turn failed reply belonging to the requested user message', () => {
  const user = { id: 'u', role: 'user' as const, content: '继续' }
  const failure = { id: 'a', role: 'assistant' as const, status: 'error' as const,
    content: 'Codex：无法恢复原生会话，原记录已保留；请重试或新建对话。Codex：thread 00000000-0000-0000-0000-000000000000 already has an active writer' }
  expect(latestCanvasWriterFailure([user, failure], user.id)).toBe(failure)
  expect(latestCanvasWriterFailure([user, failure, { ...user, id: 'later' }], user.id)).toBeUndefined()
  expect(latestCanvasWriterFailure([user, failure], 'wrong')).toBeUndefined()
  for (const reply of [{ ...failure, content: '网络连接失败' }, { ...failure, status: 'done' as const },
    { ...failure, canvasActivity: [{ id: 'r', toolName: 'oxlyc_generate', label: '生成', status: 'done' as const }] }]) {
    expect(latestCanvasWriterFailure([user, reply], user.id)).toBeUndefined()
  }
})
