import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { parse } from 'yaml'
import { botWebappTicket, enableDefaultWebapp, launchOfficialWebapp, officialWebappBundle, validatedWebappTicket } from './officialWebapp'
import { execHermesPython } from './portableRuntimeProcess'
import { app } from 'electron'
import { portableRuntimeForPython, type PortableRuntimeContext } from './portableRuntimeBinding'

vi.mock('./portableRuntimeProcess', () => ({ execHermesPython: vi.fn() }))
vi.mock('electron', () => ({ app: { isPackaged: false } }))
vi.mock('./portableRuntimeBinding', () => ({ portableRuntimeForPython: vi.fn() }))

it('keeps the BOT login private and requires the selected local server and profile', async () => {
  const ticket = 't'.repeat(43), host = 'http://127.0.0.1:55332'
  const link = host + '/webapp/launch#ticket=' + ticket + '&query=%3Fprofile%3Doxlyc'
  const exec = vi.mocked(execHermesPython)
  exec.mockResolvedValueOnce({ stdout: JSON.stringify({ url: link, origin: host }), stderr: '' })
  const launch = { command: 'python', args: ['-m', 'hermes_cli.main', '--profile', 'default'] }
  expect((await botWebappTicket(launch, {}, 'oxlyc', '1.0.0', 120000, new AbortController().signal)).href).toBe(link)
  expect(exec.mock.calls.at(-1)?.[1]).toContainEqual(expect.stringContaining("_control(root, 'webapp-launch'"))
  for (const wrong of [link.replace('55332', '55333'), link.replace('127.0.0.1', 'example.org'), link.replace('oxlyc', 'other'),
    link.replace(ticket, 'invalid'), link.replace('/webapp/launch', '/api/other')]) {
    expect(() => validatedWebappTicket(wrong, host, 'oxlyc')).toThrow('本机登录链接')
  }
})

it('discards a late response after leaving a project and never exposes the failed command', async () => {
  const launch = { command: 'python', args: [] }
  const controller = new AbortController()
  const exec = vi.mocked(execHermesPython)
  const origin = 'http://127.0.0.1:55332'
  const url = origin + '/webapp/launch#ticket=' + 't'.repeat(43)
  exec.mockResolvedValueOnce({ stdout: JSON.stringify({ url, origin }), stderr: '' })
  const pending = botWebappTicket(launch, {}, 'default', '1.0.6', 195_000, controller.signal, 375_000)
  controller.abort()
  await expect(pending).rejects.toBe(controller.signal.reason)
  expect(exec.mock.calls.at(-1)?.[2]).toMatchObject({ timeout: 383_000, signal: controller.signal })

  exec.mockRejectedValueOnce(Object.assign(new Error(url), { stdout: url, stderr: 'private ' + url, killed: true }))
  const failed = botWebappTicket(launch, {}, 'default', '1.0.6', 195_000, new AbortController().signal)
  await expect(failed).rejects.toThrow(/^等待 Hermes 登录服务响应超时，请稍后重试。$/)
  await expect(failed).rejects.not.toHaveProperty('cause')
})

it('requires an official Webapp from the selected Hermes revision', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'dopi-webapp-build-'))
  const desktop = path.join(root, '.generated', 'hermes-desktop')
  const dist = path.join(desktop, 'webapp')
  const launch = { command: 'python', args: [], pythonPathEntry: root }
  try {
    mkdirSync(path.join(dist, 'assets'), { recursive: true })
    writeFileSync(path.join(dist, 'index.html'), '<script type="module" src="./assets/main.js"></script>')
    writeFileSync(path.join(dist, 'hermes-build.json'), JSON.stringify({ schema: 1, product: 'webapp', outputHash: 'a'.repeat(64) }))
    writeFileSync(path.join(dist, 'assets', 'main.js'), 'export {}')
    const sha = 'a'.repeat(40)
    writeFileSync(path.join(desktop, 'oxlyc-build.json'), JSON.stringify({ version: '1.0.0', sha }))
    writeFileSync(path.join(root, 'install-stamp.json'), JSON.stringify({ baseVersion: '1.0.0', commit: sha }))
    const receipt = path.join(dist, 'hermes-build.json'), receiptBytes = readFileSync(receipt)
    rmSync(receipt)
    expect(officialWebappBundle(launch, {}, root)).toBeUndefined()
    writeFileSync(receipt, receiptBytes)
    expect(officialWebappBundle(launch, {}, root)).toEqual({ dist, version: '1.0.0' })
    const resources = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    try {
      Object.defineProperty(process, 'resourcesPath', { configurable: true, value: path.dirname(desktop) })
      vi.spyOn(app, 'isPackaged', 'get').mockReturnValue(true)
      expect(officialWebappBundle(launch, {}, path.join(root, 'elsewhere'))).toEqual({ dist, version: '1.0.0' })
      vi.mocked(portableRuntimeForPython).mockReturnValue({ desktop: path.join(root, 'missing-selected-webapp') } as PortableRuntimeContext)
      expect(officialWebappBundle(launch, {}, root)).toBeUndefined()
      vi.mocked(portableRuntimeForPython).mockReturnValue({ desktop } as PortableRuntimeContext)
      expect(officialWebappBundle(launch, { OXLYC_HERMES_DESKTOP_DIST: path.join(root, 'wrong') }, root)).toEqual({ dist, version: '1.0.0' })
    } finally {
      vi.mocked(portableRuntimeForPython).mockReset()
      vi.restoreAllMocks()
      if (resources) Object.defineProperty(process, 'resourcesPath', resources)
      else Reflect.deleteProperty(process, 'resourcesPath')
    }
    writeFileSync(path.join(root, 'install-stamp.json'), JSON.stringify({ baseVersion: '1.0.0', commit: 'b'.repeat(40) }))
    expect(officialWebappBundle(launch, {}, root)).toBeUndefined()
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('persists a single local Webapp listener and preserves the user’s gateway settings', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'dopi-webapp-'))
  const file = path.join(root, 'config.yaml')
  try {
    writeFileSync(file, 'model: {default: custom}\n')
    enableDefaultWebapp(root, 43123)
    const first = readFileSync(file, 'utf8')
    expect(parse(first)).toEqual({ model: { default: 'custom' }, webapp: { enabled: true, host: '127.0.0.1', port: 43123 } })
    enableDefaultWebapp(root, 44001)
    expect(readFileSync(file, 'utf8')).toBe(first)
    writeFileSync(file, 'webapp: {enabled: false}\n')
    enableDefaultWebapp(root, 44001)
    expect(readFileSync(file, 'utf8')).toBe('webapp: {enabled: false}\n')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

it('opens the official page on the registered named profile and keeps sign-in tickets out of errors', async () => {
  const exec = vi.mocked(execHermesPython)
  const launch = { command: 'python', args: ['-m', 'hermes_cli.main', '--profile', 'default', 'gateway', 'run'] }
  exec.mockResolvedValueOnce({ stdout: 'Opened the Webapp in your browser.\n', stderr: '' })
  await launchOfficialWebapp(launch, {}, 'studio')
  expect(exec).toHaveBeenCalledWith('python', ['-m', 'hermes_cli.main', '--profile', 'studio', 'webapp', '--skip-build'],
    expect.objectContaining({ windowsHide: true }))
  const url = 'http://127.0.0.1:3333/webapp/launch#ticket=private-ticket'
  exec.mockResolvedValueOnce({ stdout: url, stderr: '' })
  await expect(launchOfficialWebapp(launch, {}, 'studio')).rejects.toThrow('默认浏览器')
  exec.mockRejectedValueOnce(Object.assign(new Error(url), { stdout: url }))
  const failure = launchOfficialWebapp(launch, {}, 'studio')
  await expect(failure).rejects.toThrow(/^Hermes 未能打开官方页面/)
  await expect(failure).rejects.not.toHaveProperty('cause')
  exec.mockRejectedValueOnce(Object.assign(new Error(url), { stderr: 'gateway-mismatch ' + url }))
  const ticket = botWebappTicket(launch, {}, 'studio', '1.0.0', 120000, new AbortController().signal)
  await expect(ticket).rejects.toThrow(/^当前 Hermes 网关与本项目官方 Webapp 版本或目录不匹配。$/)
  await expect(ticket).rejects.not.toHaveProperty('cause')
})
