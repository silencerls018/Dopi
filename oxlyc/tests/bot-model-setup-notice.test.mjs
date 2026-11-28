import { describe, expect, it, vi } from 'vitest'
import { BOT_MODEL_SETUP_MESSAGE, botModelSetupNotice, botRpcError } from '../hermes-embed/embed/bot-model-setup-notice.ts'

const missingModel = { message: 'invalid_params', code: 4001, data: {
  reason: 'invalid_params', field: 'model', detail: 'the profile names no model and the saved session has none',
} }

describe('BOT missing-model notice', () => {
  it('shows setup guidance through the official registry error wrapper and opens existing settings', () => {
    const error = botRpcError(missingModel)
    expect(error.message).toBe(BOT_MODEL_SETUP_MESSAGE)
    expect(error.code).toBe(4001)
    expect(error.data).toBe(missingModel.data)
    const openSettings = vi.fn(), openGateway = vi.fn()
    const notice = botModelSetupNotice({ kind: 'error', title: '无法打开聊天', message: '请重试。',
      detail: `Could not check bot's Bot Chat registry (${error.message}) — not starting a new chat`,
      action: { label: '打开网关', onClick: openGateway },
    }, openSettings)
    expect(notice.message).toBe(BOT_MODEL_SETUP_MESSAGE)
    expect(notice.detail).toContain('登录已有账号或配置 API')
    notice.action.onClick()
    expect(openSettings).toHaveBeenCalledOnce()
    expect(openGateway).not.toHaveBeenCalled()
  })

  it.each([
    { message: 'invalid_params', code: 4001, data: { reason: 'invalid_params', field: 'model', detail: 'unsupported model' } },
    { message: 'invalid_params', code: 4001, data: { reason: 'invalid_params', fields: ['limit'] } },
    { message: 'Session not found', code: 4007 },
    { message: 'permission_denied', code: 4001, data: { reason: 'permission_denied' } },
  ])('preserves unrelated native refusals: $message / $data', failure => {
    const error = botRpcError(failure)
    expect(error.message).toBe(failure.message)
    expect(error.code).toBe(failure.code)
    expect(error.data).toBe(failure.data)
    const input = { message: '请重试。', detail: error.message }
    expect(botModelSetupNotice(input, vi.fn())).toBe(input)
  })
})
