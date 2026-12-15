import { expect, it } from 'vitest'
import { parseDocument } from 'yaml'
import { bindProjectBotCanvas } from './projectBotCanvas'
import { verifyBotCanvasToken } from '../capabilityCore/dramaProjectBridge'

it('rebinds a cloned MCP server and its toolsets before each project profile is discovered', () => {
  const doc = parseDocument('{"mcp_servers":{"oxlyc":{"url":"http://127.0.0.1:1234/mcp","headers":{"Authorization":"Bearer global"}},"user":{"command":"user-tool"}},"platform_toolsets":{"cli":["mcp-oxlyc","user"]}}')
  expect(bindProjectBotCanvas(doc, 'first', 'gaffer', 4321, 'secret')).toBe(true)
  const first = Object.keys(doc.toJS().mcp_servers).find(name => name.startsWith('oxlyc_'))!
  expect(doc.toJS().platform_toolsets.cli).toEqual(['mcp-' + first, 'user'])
  expect(bindProjectBotCanvas(doc, 'first', 'gaffer', 4321, 'secret')).toBe(false)
  expect(bindProjectBotCanvas(doc, 'second', 'director', 4322, 'secret')).toBe(true)
  const { mcp_servers: servers, platform_toolsets: platforms } = doc.toJS()
  const second = Object.keys(servers).find(name => name.startsWith('oxlyc_'))!
  expect(servers[first]).toBeUndefined()
  expect(servers[second].protocol).toBe('legacy')
  expect(servers.user).toEqual({ command: 'user-tool' })
  expect(servers[second].url).toBe('http://127.0.0.1:4322/mcp/project-canvas')
  expect(verifyBotCanvasToken(servers[second].headers.Authorization.slice(7), 'secret')).toBe('second')
  expect(platforms.cli).toEqual(['mcp-' + second, 'user'])
})
