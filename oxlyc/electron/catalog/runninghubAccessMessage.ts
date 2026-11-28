export const RUNNINGHUB_ACCESS_MESSAGE = 'RunningHub 标准模型 API 仅限企业级-共享 API Key 调用。当前 Key 已被拒绝，这些模型已从画布可选列表隐藏。请在模型接入更换 Key。'

/** Match the explicit upstream entitlement rejection, never an arbitrary 403. */
export function isRunningHubStandardAccessDenied(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error || '')
  return /Standard Model API is restricted to Enterprise[\s-]*Shared API Keys only|标准模型\s*API\s*仅限企业级[\s-]*共享\s*API\s*Key\s*调用/i.test(message)
}
