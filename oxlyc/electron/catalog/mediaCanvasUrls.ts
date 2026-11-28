import { cliRecord as rec } from './mediaCliContract'

/** Verified in the official web app's canvas View action (2026-10-29), not the nadou:// object reference. */
export function nadouCanvasWebUrl(id: string, raw: unknown = {}) {
  if (!/^[A-Za-z0-9._~-]+$/.test(id) || ['.', '..'].includes(id)) throw new Error('纳逗画布标识无效。')
  const row = rec(raw), supplied = row.canvasEntryUrl || row.url || row.web_url
  const url = new URL(typeof supplied === 'string' ? supplied : `https://nadoupro.iqiyi.com/canvaspro/edit/${encodeURIComponent(id)}`)
  if (url.origin !== 'https://nadoupro.iqiyi.com' || url.username || url.password || url.pathname !== `/canvaspro/edit/${encodeURIComponent(id)}`) throw new Error('纳逗返回的画布网页地址与所选画布不一致。')
  return url.href
}
export function xiaoyunqueCanvasWebUrl(raw: string, projectId?: string) {
  const url = new URL(raw)
  if (url.origin !== 'https://xyq.jianying.com' || url.username || url.password || url.pathname !== '/novel/detail/canvas' || !url.searchParams.get('projectId') || projectId && url.searchParams.get('projectId') !== projectId) throw new Error('小云雀画布网页地址无效。')
  return url.href
}
export function flovaProjectWebUrl(id: string, raw?: string) {
  const url = new URL(raw || `https://www.flova.ai/project/?id=${encodeURIComponent(id)}`)
  if (url.protocol !== 'https:' || url.username || url.password || !['flova.tv', 'www.flova.tv', 'flova.ai', 'www.flova.ai', 'app.flova.ai'].includes(url.hostname) || url.searchParams.has('id') && url.searchParams.get('id') !== id) throw new Error('Flova 项目网页地址无效。')
  return url.href
}
