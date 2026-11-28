import { beforeEach, describe, expect, it, vi } from 'vitest'

const stream = vi.fn()

vi.mock('../../api/desktopClient', () => ({
  workbenchAgentsChatStream: (...args: unknown[]) => stream(...args),
}))

import { sendWorkbenchAiMessage } from './workbenchAiClient'

describe('sendWorkbenchAiMessage', () => {
  beforeEach(() => {
    stream.mockReset()
    stream.mockImplementation(async (_payload, handlers) => {
      handlers.onEvent({ event: 'result', data: { response: { text: 'ok' } } })
      handlers.onEvent({ event: 'done', data: { reason: 'finished' } })
      return () => undefined
    })
  })

  it('preserves role identity and project scope through the renderer IPC payload', async () => {
    await sendWorkbenchAiMessage(
      {
        prompt: '分析场景',
        displayPrompt: '分析场景',
        sessionKey: 'oxlyc:workbench:p1:creation:director:active',
        projectId: 'p1',
        crewInput: { label: '1-2', text: '她停下，说：“别走。”', scope: 'page' },
        roleId: 'director',
        systemPrompt: '你是导演',
        skillKey: 'workbench.creation.general',
        skillName: '问答',
      },
      {},
    )

    expect(stream).toHaveBeenCalledWith(
      expect.objectContaining({
        canvasProjectId: 'p1',
        crewInput: { label: '1-2', text: '她停下，说：“别走。”', scope: 'page' },
        projectId: 'p1',
        roleId: 'director',
        systemPrompt: '你是导演',
      }),
      expect.any(Object),
    )
  })
})
