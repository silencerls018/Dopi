import { parseVendorErrorFromMessage, stripVendorErrorMarker } from '../generationCanvas/runner/vendorErrorIpc'

// describeTaskFailure appends this to the provider's text. It is diagnostic
// metadata, not an HTTP status, even when the ID contains 401, 402 or 429.
export const TASK_DIAGNOSTIC_SUFFIX = /\s+\((?:taskId=([^,\s()]+)(?:, kind=\w+)?|kind=\w+)\)$/u

export type CreditRefundNotice = { hours: number; taskId?: string; imageServiceError: boolean }

/** A provider's refund estimate is not a balance error or proof of a credit. */
export function creditRefundNotice(message?: string, originalTaskId?: string): CreditRefundNotice | undefined {
  if (!message) return
  const raw = stripVendorErrorMarker(message).split('\n→')[0].trim()
  const suffix = TASK_DIAGNOSTIC_SUFFIX.exec(raw)
  const reason = parseVendorErrorFromMessage(message)?.upstreamMsg || raw.slice(0, suffix?.index)
  const plain = String(reason).replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '').trim()
  const match = /^(?:生图服务异常|图片生成失败|视频生成失败|生成失败)[，,。]\s*积分将(?:会)?在\s*([1-9]\d?)\s*小时内(?:返还|退还)(?:[，,。]\s*请稍后(?:重新生成|重试))?[。.]?$/u.exec(plain)
  if (!match) return
  // A local canvas receipt, node key or the old "libtv" placeholder isn't a provider task ID.
  const id = suffix?.[1] || originalTaskId
  const taskId = id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && id !== 'libtv' ? id : undefined
  return { hours: Number(match[1]), taskId, imageServiceError: plain.startsWith('生图服务异常') }
}
