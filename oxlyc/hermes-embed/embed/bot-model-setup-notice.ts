export const BOT_MODEL_SETUP_MESSAGE = '请先接入模型服务，并选择默认使用的模型。'

type RpcFailure = { message: string; code: number; data?: unknown }
type Notice = { message: string; detail?: string; action?: { label: string; onClick: () => void } }

/** Translate only the native missing-model refusal, preserving the RPC identity. */
export function botRpcError(failure: RpcFailure): Error {
  const data = failure.data as { reason?: unknown; field?: unknown; detail?: unknown } | undefined
  const missingModel = failure.code === 4001 && failure.message === 'invalid_params'
    && data?.reason === 'invalid_params' && data.field === 'model'
    && data.detail === 'the profile names no model and the saved session has none'
  return Object.assign(new Error(missingModel ? BOT_MODEL_SETUP_MESSAGE : failure.message), {
    code: failure.code, data: failure.data,
  })
}

/** The official Bot Chat wrapper keeps the RPC message in its detail string. */
export function botModelSetupNotice<T extends Notice>(input: T, openSettings: () => void): T {
  if (!input.message.includes(BOT_MODEL_SETUP_MESSAGE) && !input.detail?.includes(BOT_MODEL_SETUP_MESSAGE)) return input
  return { ...input, message: BOT_MODEL_SETUP_MESSAGE,
    detail: '可登录已有账号或配置 API，在“模型与服务”中选择默认文本模型。',
    action: { label: '设置模型与服务', onClick: openSettings },
  }
}
