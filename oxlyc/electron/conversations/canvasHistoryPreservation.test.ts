import { expect, it } from 'vitest'
import { normalizeToV3, preserveLegacyCanvasChats } from './conversationsStore'

it('preserves legacy canvas histories including unknown roles, attachments and extra metadata exactly', () => {
  const generation = { activeId: 'old', threads: Array.from({ length: 34 }, (_, i) => ({ id: `old-${i}`, messages: [{ id: 'm', role: 'user', content: '原文\n保持标点。', attachments: [{ url: 'local://image' }], usage: { tokens: 3 } }] })) }
  const previous = { v: 3, roles: { director: { creation: { threads: [] }, generation }, custom: { creation: { threads: [] }, generation } } }
  const before = structuredClone(previous)
  const next = normalizeToV3({ v: 3, roles: { director: { creation: { threads: [] }, generation: {} }, 'canvas-assistant': { generation: { activeId: 'new', threads: [{ id: 'new', messages: [{ id: 'new-message', role: 'user', content: '新助手' }] }] } } } }, 1)
  const merged = preserveLegacyCanvasChats(previous, next)
  expect(merged.roles.director.generation).toEqual(generation)
  expect(merged.roles.custom).toEqual(previous.roles.custom)
  expect(merged.roles['canvas-assistant'].generation.threads[0].messages[0].content).toBe('新助手')
  expect(previous).toEqual(before)
})
