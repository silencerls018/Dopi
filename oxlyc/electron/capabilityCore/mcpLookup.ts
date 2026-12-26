import { createHash } from 'node:crypto'
import { isRecord } from './mcpVersions'
import type { McpTransport } from './mcpProtocol'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'

import { lookupFields } from '../shared/mcpToolSchema'

/** Only a public read may infer a project. Never route a write by a display
 * name, a partial match or a mutable "last project" pointer. */
export async function resolveReadProject(args: Record<string, unknown>, transport: McpTransport) {
  if (args.projectId !== undefined) {
    if (args.projectName !== undefined) throw new Error('projectId 和 projectName 只能填写一个。')
    return args
  }
  if (args.projectName !== undefined &&
    (typeof args.projectName !== 'string' || !args.projectName.trim() || args.projectName.length > 200))
    throw new Error('请提供有效的 projectName。')
  const result = await transport.invoke('project.list', {})
  if (!isRecord(result) || !Array.isArray(result.projects)) throw new Error('请先用 oxlyc_list_projects 核对项目。')
  const name = typeof args.projectName === 'string' ? args.projectName.trim().toLowerCase() : undefined
  const matching = result.projects.filter(row => isRecord(row) && typeof row.id === 'string' &&
    (name ? typeof row.name === 'string' && row.name.trim().toLowerCase() === name : row.id === result.activeProjectId))
  if (matching.length !== 1 || matching[0].unavailable) {
    const reason = matching.length > 1 ? 'ambiguous_target' : 'not_found'
    throw new CanvasOperationRejected((matching.length > 1 ? '项目同名，未自动选择。' :
      name ? '找不到可用的同名项目。' : '没有可用的前台项目。') +
      '请用 oxlyc_list_projects 查询并传 projectId。' +
      matching.slice(0, 5).map(item => String(item.id).slice(0, 150)).join('、'), reason)
  }
  return { ...args, projectId: matching[0].id }
}

/** Keep the legacy unfiltered response. Project filtering occurs after the
 * trusted transport has narrowed results to the authenticated project. */
export function filterLookup(name: string, args: Record<string, unknown>, value: unknown) {
  if (!Object.hasOwn(lookupFields, name) || !Object.keys(lookupFields[name]).some(k => args[k] !== undefined))
    return value
  const projects = name === 'oxlyc_list_projects'
  const key = projects ? 'projects' : 'models'
  const items = isRecord(value) && value[key]
  if (!isRecord(value) || !Array.isArray(items)) throw new Error('未收到有效列表，请重新连接 Dopi。')
  const query = String(args.query ?? '').trim().toLowerCase()
  if (args.query !== undefined && !query) throw new Error('query 不能为空白。')
  const exact = [], partial = []
  for (const row of items) {
    if (!isRecord(row) || (!projects && ((args.kind && row.kind !== args.kind) || (args.vendor && row.vendor !== args.vendor)))) continue
    const names = (projects ? [row.id, row.name] : [row.modelKey, row.label, row.vendorName, row.vendor])
      .filter((v): v is string => typeof v === 'string').map(v => v.toLowerCase())
    if (!query || names.includes(query)) exact.push(row)
    else if (names.some(v => v.includes(query))) partial.push(row)
  }
  const matches = exact.concat(partial)
  const limit = Number(args.limit ?? 20)
  const hash = createHash('sha256').update(JSON.stringify([name, query, args.kind, args.vendor, limit, matches])).digest('hex')
  const cursor = args.cursor === undefined ? undefined : String(args.cursor)
  const offset = cursor === undefined ? 0 : Number(cursor.slice(65))
  if (cursor !== undefined && (!Number.isSafeInteger(offset) || offset < 1 || offset >= matches.length || cursor !== hash + '.' + offset))
    throw new Error('列表或查询条件已变化，请去掉 cursor 重新查询。')
  const end = offset + limit
  return { ...value, [key]: matches.slice(offset, end), total: matches.length,
    ...(query && { exactMatches: exact.length }), nextCursor: end < matches.length ? hash + '.' + end : null }
}
