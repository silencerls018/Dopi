import { createHash } from 'node:crypto'
import { isMap, isScalar, isSeq, type Document } from 'yaml'
import { botCanvasToken, CANVAS_BOT_MCP_PATH } from '../capabilityCore/dramaProjectBridge'
import { enableWebappCanvasTools } from '../capabilityCore/hermesMcpRegistration'

/** Rekey clones before Hermes caches its connections by name across profiles. */
export function bindProjectBotCanvas(doc: Document, projectId: string, profile: string, port: number, secret: string): boolean {
  if (doc.errors.length || (doc.contents && !isMap(doc.contents))) throw new Error('项目 BOT 配置无法解析')
  if (doc.get('mcp_servers') == null) doc.set('mcp_servers', doc.createNode({}))
  const servers = doc.get('mcp_servers', true)
  if (!isMap(servers)) throw new Error('项目 BOT 的 MCP 服务配置必须是映射')
  const name = 'oxlyc_' + createHash('sha256').update(JSON.stringify([projectId, profile])).digest('hex').slice(0, 16)
  const previous = servers.items.map(pair => String(isScalar(pair.key) ? pair.key.value : pair.key))
    .filter(key => key !== name && /^oxlyc(?:_[a-f0-9]{16})?$/.test(key)
      && /^http:\/\/127\.0\.0\.1:\d+\/mcp(?:\/project-canvas)?$/.test(String(doc.getIn(['mcp_servers', key, 'url']))))
  const platforms = doc.get('platform_toolsets', true)
  const toolsets = [doc.get('toolsets', true), doc.getIn(['agent', 'disabled_toolsets'], true),
    ...(isMap(platforms) ? platforms.items.map(pair => pair.value) : [])]
  for (const key of previous) {
    if (!servers.has(name)) servers.set(name, servers.get(key, true))
    servers.delete(key)
    for (const list of toolsets) if (isSeq(list)) for (const item of list.items) {
      if (isScalar(item) && item.value === key) item.value = name
      if (isScalar(item) && item.value === 'mcp-' + key) item.value = 'mcp-' + name
    }
  }
  let changed = previous.length > 0
  const fields = [ [['url'], `http://127.0.0.1:${port}${CANVAS_BOT_MCP_PATH}`], [['protocol'], 'legacy'],
    [['headers', 'Authorization'], `Bearer ${botCanvasToken(projectId, secret)}`], [['enabled'], true], [['timeout'], 600] ] as const
  for (const [keys, value] of fields) {
    const target = ['mcp_servers', name, ...keys]
    if (doc.getIn(target) !== value) { doc.setIn(target, value); changed = true }
  }
  return enableWebappCanvasTools(doc, name) || changed
}
