import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { hermesTestRuntime } from '../../../tests/helpers/hermesRuntime.mjs'
import { botWebappTicket } from './officialWebapp'

vi.mock('electron', () => ({ app: { isPackaged: false } }))
const { python } = hermesTestRuntime()
let home: string
const trace = () => readFileSync(path.join(home, 'calls'), 'utf8').trim().split('\n')

// Exercise the shipped Python control loop with a virtual clock. No real project,
// private control pipe, browser or sign-in credential is involved.
beforeAll(() => {
  home = mkdtempSync(path.join(tmpdir(), 'dopi-webapp-startup-'))
  mkdirSync(path.join(home, 'hermes_cli'))
  writeFileSync(path.join(home, 'hermes_cli', '__init__.py'), '')
  writeFileSync(path.join(home, 'hermes_cli', 'webapp_launcher.py'), String.raw`
import os, time
case = os.environ['TEST_CASE']
now = 0
calls = []
origin = 'http://127.0.0.1:55332'
class GatewayUnreachable(Exception): pass
def sleep(seconds):
    global now
    now += seconds
time.sleep = sleep
time.monotonic = lambda: now

def _control(root, verb, params=None):
    calls.append(verb)
    with (root / 'calls').open('a', newline='') as f: f.write(verb + '\n')
    if case == 'offline' or (case == verb and calls.count(verb) == 1):
        raise GatewayUnreachable('private')
    if verb == 'identify':
        if case == 'invalid': return {'ok': False, 'error': 'private'}
        other = case == 'changed' and len(calls) > 1
        state = 'starting' if case == 'slow' and now < 256 or case == 'stuck' else 'ready'
        return {'ok': True, 'result': dict(hermes_home=str(root.parent if other else root),
            code_version='old' if case == 'mismatch' else '1.0.6', state=state)}
    if verb == 'webapp-status':
        if case == 'changed': raise GatewayUnreachable()
        if case == 'unavailable': return {'ok': False, 'error': 'private'}
        if case == 'off': return {'ok': True, 'result': {'state': 'off'}}
        if case in ('could not listen on', 'The Webapp is not built', 'could not use'):
            return {'ok': True, 'result': dict(state='unavailable', reason=case+' private')}
        if case == 'listener' and now < 2: return {'ok': True, 'result': {'state': 'starting'}}
        return {'ok': True, 'result': dict(state='serving', url=origin,
            bind_host='0.0.0.0' if case == 'public' else '127.0.0.1')}
    assert verb == 'webapp-launch' and params == {'profile': 'oxlyc'}
    if case == 'lost': raise GatewayUnreachable()
    if case == 'refused': return {'ok': False, 'error': 'private'}
    if case == 'late' and now < 1: return {'ok': False, 'error': 'The Webapp is still starting; try again in a moment.'}
    return {'ok': True, 'result': {'url': origin+'/webapp/launch#ticket='+'t'*43+'&query=%3Fprofile%3Doxlyc'}}
`)
})
beforeEach(() => { writeFileSync(path.join(home, 'calls'), '') })
afterAll(() => rmSync(home, { recursive: true, force: true }))

const ticket = (scenario: string, timeout = 195_000, ready = 375_000) =>
  botWebappTicket({ command: python, args: [], cwd: home },
    { ...process.env, HERMES_HOME: home, PYTHONPATH: home, PYTHONUTF8: '1', TEST_CASE: scenario },
    'oxlyc', '1.0.6', timeout, new AbortController().signal, ready)

it('waits beyond REST startup for the matching project and issues a single link', async () => {
  expect((await ticket('slow')).pathname).toBe('/webapp/launch')
  expect(trace().filter(command => command !== 'identify')).toEqual(['webapp-status', 'webapp-launch'])
})

it.each(['identify', 'webapp-status', 'webapp-launch', 'late', 'listener'])('revalidates the identity after %s is interrupted or not ready', async scenario => {
  expect((await ticket(scenario)).hostname).toBe('127.0.0.1')
  expect(trace().filter(verb => verb === 'identify').length).toBeGreaterThan(1)
})

it.each([
  ['stuck', '初始化'], ['offline', '未能连接'], ['changed', '不匹配'], ['mismatch', '不匹配'],
  ['invalid', '有效状态'], ['unavailable', '不可用'], ['off', '已关闭'], ['public', '回环地址'], ['could not listen on', '端口'],
  ['The Webapp is not built', '页面文件'], ['could not use', '读写权限'],
])('fails closed with a specific public reason for %s', async (scenario, reason) => {
  await expect(ticket(scenario, 1_000, 5_000)).rejects.toThrow(reason)
  expect(trace()).not.toContain('webapp-launch')
  if (scenario === 'offline') expect(trace().length).toBeLessThanOrEqual(6)
  if (scenario === 'stuck') expect(trace().length).toBeLessThan(14)
})

it('limits a lost launch reply to one retry, and never retries an explicit denial', async () => {
  await expect(ticket('lost')).rejects.toThrow('连接中断')
  expect(trace().filter(verb => verb === 'webapp-launch')).toHaveLength(2)
  const refused = ticket('refused')
  await expect(refused).rejects.toThrow('未批准')
  await expect(refused).rejects.not.toThrow('private')
  expect(trace().filter(verb => verb === 'webapp-launch')).toHaveLength(3)
})
