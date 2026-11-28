import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { writeMcpPort, readMcpPort } from './lockfile'

// MCP 固定端口持久化：写/读 mcp-port 文件（独立于活实例广告，app 关着也能读到）。
describe('capabilityCore/lockfile mcp-port', () => {
  let tmp: string
  let oldEnv: string | undefined

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-lockfile-'))
    oldEnv = process.env.OXLYC_CAPABILITY_DIR
    process.env.OXLYC_CAPABILITY_DIR = tmp
  })

  afterEach(() => {
    if (oldEnv === undefined) delete process.env.OXLYC_CAPABILITY_DIR
    else process.env.OXLYC_CAPABILITY_DIR = oldEnv
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it('writeMcpPort then readMcpPort round-trips the port', () => {
    expect(readMcpPort()).toBeNull() // 尚未写入
    writeMcpPort(49153)
    expect(readMcpPort()).toBe(49153)
    // 端口文件落在 capabilityCoreDir 下
    expect(fs.existsSync(path.join(tmp, 'mcp-port'))).toBe(true)
    expect(fs.readFileSync(path.join(tmp, 'mcp-port'), 'utf8')).toBe('49153')
  })

  it('readMcpPort ignores invalid/absent files', () => {
    writeMcpPort(0)
    expect(readMcpPort()).toBeNull()
    writeMcpPort(70000)
    expect(readMcpPort()).toBeNull()
    writeMcpPort(-5)
    expect(readMcpPort()).toBeNull()
    writeMcpPort(65535)
    expect(readMcpPort()).toBe(65535)
    writeMcpPort(1)
    expect(readMcpPort()).toBe(1)
  })
})
