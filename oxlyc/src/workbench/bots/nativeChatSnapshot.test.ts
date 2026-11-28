import { describe, expect, it } from 'vitest'
import { reconcileChatSnapshot } from '../../../hermes-embed/embed/chat-snapshot'

describe('native BOT resume transcript', () => {
  it('keeps the latest turn at the end when a warm resume appends the old interrupted turn', () => {
    const old = [
      { role: 'user', row_id: 82, text: 'Test the choice buttons' },
      { role: 'assistant', row_id: 83, text: 'Testing' },
      { role: 'tool', tool_call_id: 'old-clarify', name: 'clarify', result: 'Answered' },
      { role: 'assistant', row_id: 87, text: 'Operation interrupted' },
    ]
    const latest = [
      { role: 'user', row_id: 88, text: 'Create a fight scene' },
      { role: 'assistant', row_id: 114, text: 'Building the camera rig' },
      { role: 'tool', tool_call_id: 'new-clarify', name: 'clarify' },
    ]
    const canonical = [...old, ...latest]
    const snapshot = [...canonical, ...old]
    expect(reconcileChatSnapshot(snapshot)).toEqual(canonical)
    expect(snapshot).toHaveLength(11)
    expect(reconcileChatSnapshot(snapshot).at(-1)?.tool_call_id).toBe('new-clarify')
  })
  it('preserves completed tool results while accepting missing live metadata', () => {
    const result = reconcileChatSnapshot([
      { role: 'tool', tool_call_id: 'call-1', name: 'terminal', args: { command: 'native command' }, result: 'Completed', labels: ['Canonical'] },
      { role: 'tool', tool_call_id: 'call-1', name: 'terminal', context: 'Live context', labels: ['Older'] },
    ])
    expect(result).toEqual([{ role: 'tool', tool_call_id: 'call-1', name: 'terminal', args: { command: 'native command' }, result: 'Completed', context: 'Live context', labels: ['Canonical'] }])
    expect(reconcileChatSnapshot([{ role: 'tool', tool_call_id: 'call-2' }, { role: 'tool', tool_call_id: 'call-2', result: 'Newly completed' }])[0].result).toBe('Newly completed')
  })
  it('keeps identical questions from distinct calls and messages without durable identities', () => {
    const messages = [
      { role: 'assistant', row_id: 83, text: 'Testing' },
      { role: 'assistant', row_id: 118, text: 'Testing' },
      { role: 'tool', tool_call_id: 'first', name: 'clarify' },
      { role: 'tool', tool_call_id: 'second', name: 'clarify' },
      { role: 'assistant', text: 'Live text' },
      { role: 'assistant', text: 'Live text' },
    ]
    expect(reconcileChatSnapshot(messages)).toBe(messages)
  })
  it('accepts a longer live assistant suffix without regressing to an older answer', () => {
    const messages = [
      { role: 'assistant', row_id: 5, text: 'Working' },
      { role: 'assistant', row_id: 5, text: 'Working on the camera' },
      { role: 'assistant', row_id: 5, text: 'Work' },
    ]
    expect(reconcileChatSnapshot(messages)).toEqual([{ role: 'assistant', row_id: 5, text: 'Working on the camera' }])
    expect(messages[0].text).toBe('Working')
  })
})
