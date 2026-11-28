import { afterEach, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { existingHermesGateway } from './existingGateway'
const roots: string[] = []
afterEach(() => roots.splice(0).forEach(root => fs.rmSync(root, { recursive: true, force: true })))
function fixture() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-attach-')); roots.push(home)
  const root = path.join(home, 'hermes'), dir = path.join(home, '.local/state/hermes/gateway-locks')
  fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(dir, { recursive: true })
  const state = { pid: process.pid, start_time: 123, hermes_home: root, gateway_state: 'running', served_profiles: ['oxlyc'], updated_at: new Date().toISOString() }
  const host = { role: 'gateway', pid: process.pid, startTime: 123, home: root, port: 8642, profiles: ['oxlyc'] }
  const write = () => { fs.writeFileSync(path.join(root, 'gateway_state.json'), JSON.stringify(state)); fs.writeFileSync(path.join(root, 'gateway.lock'), JSON.stringify(state)); fs.writeFileSync(path.join(dir, 'host-gateway.json'), JSON.stringify(host)) }
  write(); return { home, root, state, host, write, find: () => existingHermesGateway(root, 'oxlyc', home, {}) }
}
it('finds the same official home in its original namespace without changing or stopping it', () => {
  const f = fixture(); expect(f.find()).toEqual({ pid: process.pid, baseUrl: 'http://127.0.0.1:8642/p/oxlyc' })
  expect(fs.existsSync(path.join(f.home, '.local/state/hermes/gateway-locks/host-gateway.json'))).toBe(true)
})
it('rejects a different home, profile, process generation, invalid port or stale state', () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { f.host.home = f.home },
    (f: ReturnType<typeof fixture>) => { f.host.profiles = ['default'] },
    (f: ReturnType<typeof fixture>) => { f.host.startTime++ },
    (f: ReturnType<typeof fixture>) => { f.host.port = 0 },
    (f: ReturnType<typeof fixture>) => { f.state.updated_at = new Date(0).toISOString() },
    (f: ReturnType<typeof fixture>) => { f.state.gateway_state = 'stopped' },
  ]) { const f = fixture(); mutate(f); f.write(); expect(f.find()).toBeUndefined() }
})
it('uses only the same live process API advertisement when the host has no HTTP port', () => {
  const f = fixture()
  Object.assign(f.host, { port: null })
  const api = { state: 'connected', writer_pid: process.pid, writer_start_time: 123, listener_base: 'http://127.0.0.1:8642' }
  Object.assign(f.state, { platforms: { api_server: api } }); f.write()
  expect(f.find()?.baseUrl).toBe('http://127.0.0.1:8642/p/oxlyc')
  api.listener_base = 'https://example.com:8642'; f.write(); expect(f.find()).toBeUndefined()
  api.listener_base = 'http://127.0.0.1:8642'; api.writer_start_time++; f.write(); expect(f.find()).toBeUndefined()
})
