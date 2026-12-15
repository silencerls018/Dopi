import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { hermesTestRuntime } from '../../../tests/helpers/hermesRuntime.mjs'
import { pauseOwnedHermesForUpdate } from './runtimeUpdatePause'

const { python } = hermesTestRuntime()
let directory: string

beforeAll(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'hermes-pause-test-'))
  mkdirSync(path.join(directory, 'gateway'))
  writeFileSync(path.join(directory, 'gateway', '__init__.py'), '')
  writeFileSync(path.join(directory, 'gateway', 'control_socket.py'), `
import os
states = iter(os.environ.get('STATES', 'ready').split(','))
def identify_gateway(home, timeout):
    state = next(states, 'starting')
    if state == 'legacy': return {'pid': 123}
    if state == 'missing': return {'pid': 123, 'runtime_protocol': 1}
    return {'pid': 456 if state == 'replaced' else 123, 'runtime_protocol': 1, 'state': state}
def pause_gateway_for_update(home, timeout):
    (home / 'paused.txt').write_text('paused')
    return {'pid': int(os.environ['ACK_PID']), 'pausing': True, 'drain_timeout': 0}
`)
  writeFileSync(path.join(directory, 'psutil.py'), `
import os, pathlib
class TimeoutExpired(Exception): pass
class Process:
    def __init__(self, pid): self.pid = pid
    def parents(self): return []
    def is_running(self): return True
    def wait(self, timeout):
        if timeout < 82 or os.environ.get('STILL_RUNNING'):
            raise TimeoutExpired()
        pathlib.Path(__file__).with_name('waited.txt').write_text(str(self.pid))
`)
})
afterAll(() => rmSync(directory, { recursive: true, force: true }))
beforeEach(() => rmSync(path.join(directory, 'paused.txt'), { force: true }))

function pause(overrides: NodeJS.ProcessEnv = {}, startupTimeoutMs = 2000) {
  return pauseOwnedHermesForUpdate(python, directory, 123, { ...process.env, PYTHONPATH: directory, ACK_PID: '123', ...overrides }, startupTimeoutMs)
}

it('waits for the acknowledged gateway to exit even when its turn drain took zero seconds', async () => {
  await pause()
  expect(readFileSync(path.join(directory, 'waited.txt'), 'utf8')).toBe('123')
})

it('defers the update when the gateway remains alive or another process answers', async () => {
  await expect(pause({ STILL_RUNNING: '1' })).rejects.toMatchObject({ stderr: expect.stringContaining('gateway has not exited') })
  await expect(pause({ ACK_PID: '456' })).rejects.toMatchObject({ stderr: expect.stringContaining('not acknowledged') })
})

it.each(['starting,ready', 'legacy'])('pauses a ready owner or an older control-only owner (%s)', async states => {
  await pause({ STATES: states })
  expect(existsSync(path.join(directory, 'paused.txt'))).toBe(true)
})

it.each([
  ['starting,replaced', 'owner changed'], ['starting', 'still starting'],
  ['draining', 'not ready'], ['missing', 'not ready'],
])('leaves the gateway untouched on %s', async (states, message) => {
  await expect(pause({ STATES: states }, 100)).rejects.toMatchObject({ stderr: expect.stringContaining(message) })
  expect(existsSync(path.join(directory, 'paused.txt'))).toBe(false)
})
