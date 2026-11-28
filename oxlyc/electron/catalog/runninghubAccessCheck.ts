import { hardenedFetch } from '../hardenedFetch'
import { isRunningHubStandardAccessDenied } from './runninghubAccessMessage'

export const RUNNINGHUB_ACCOUNT_STATUS_URL = 'https://www.runninghub.cn/uc/openapi/accountStatus'
export type RunningHubAccessCheck = { status: 'allowed' | 'denied'; apiType?: string; checkedAt: string }

/** Read-only account lookup. Never submit a task or infer permission from the public catalog. */
export async function checkRunningHubStandardAccess(apiKey: string): Promise<RunningHubAccessCheck> {
  if (!apiKey) throw new Error('无法读取 RunningHub API Key，请重新保存。')
  let response
  try {
    response = await hardenedFetch(RUNNINGHUB_ACCOUNT_STATUS_URL, {
      method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: { apikey: apiKey }, timeoutMs: 15000, maxBytes: 64 * 1024,
      allowRedirect: false, throwOnNon2xx: false, allowContentTypes: ['application/json'],
    })
  } catch {
    // Do not expose a request/response that could contain the credential.
    throw new Error('暂时无法查询 RunningHub Key 权限，请稍后刷新；本次未新增模型。')
  }
  let result: { code?: unknown; msg?: unknown; errorCode?: unknown; errorMessage?: unknown; data?: { apiType?: unknown } }
  try { result = JSON.parse(response.bytes.toString('utf8')) } catch {
    throw new Error('RunningHub 权限接口返回异常，本次未新增模型。')
  }
  if (!result || typeof result !== 'object') throw new Error('RunningHub 权限接口返回异常，本次未新增模型。')
  const checkedAt = new Date().toISOString()
  if (isRunningHubStandardAccessDenied(String(result.errorMessage || result.msg || ''))) return { status: 'denied', checkedAt }
  if (response.status < 200 || response.status >= 300 || String(result.code) !== '0') {
    throw new Error('RunningHub 未通过 Key 验证，请检查 Key 是否有效；本次未新增模型。')
  }
  // Official accountStatus docs expose apiType; the official key selector maps
  // SHARED -> EnterpriseShared, NORMAL -> ConsumerMember, EXCLUSIVE -> EnterpriseDedicated.
  // Sources: /runninghub-api-doc-cn/api-425748943 and /call-api/bill-task (2026-10-24).
  // The API guide allows Standard Model API only for Enterprise-Shared keys.
  const apiType = typeof result.data?.apiType === 'string' ? result.data.apiType.trim().toUpperCase() : ''
  if (apiType === 'SHARED') return { status: 'allowed', apiType, checkedAt }
  if (apiType === 'NORMAL' || apiType === 'EXCLUSIVE') return { status: 'denied', apiType, checkedAt }
  // New/undocumented types cannot be declared usable or categorically denied.
  throw new Error('RunningHub 未返回可确认的标准模型权限，本次未新增模型。请在官网确认 Key 类型后重新刷新。')
}
