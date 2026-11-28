import { beforeEach, describe, expect, it } from 'vitest'
import {
  __resetConversationThreadsForTests,
  getActiveThreadId,
  serializeArea,
  syncActiveMessages,
} from './conversationThreads'

describe('assistant role conversation isolation', () => {
  beforeEach(() => __resetConversationThreadsForTests())

  it('keeps role threads independent in the same project and area', () => {
    syncActiveMessages('project', 'creation', [{ id: 'd1', role: 'user', content: 'Direct this scene' }], 100, 'director')
    syncActiveMessages('project', 'creation', [{ id: 'c1', role: 'user', content: 'Choose a lens' }], 110, 'cinematographer')

    expect(serializeArea('project', 'creation', 120, 'director').threads[0].messages[0].content).toBe('Direct this scene')
    expect(serializeArea('project', 'creation', 120, 'cinematographer').threads[0].messages[0].content).toBe('Choose a lens')
    expect(getActiveThreadId('project', 'creation', 120, 'director')).not.toBe(
      getActiveThreadId('project', 'creation', 120, 'cinematographer'),
    )
  })
})
