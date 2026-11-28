import { spawn } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { stopOwnedHermesProcess } from './runtimeProcess'
import { reloadProcessIds } from './hermesProcessTree'

describe('Hermes Windows process lifecycle', () => {
  it('excludes entire leased worker subtrees from runtime reload', () => {
    expect(reloadProcessIds(1,[{pid:1,ppid:0,worker:false},{pid:2,ppid:1,worker:false},
      {pid:3,ppid:2,worker:true},{pid:4,ppid:3,worker:false},{pid:5,ppid:2,worker:false}])).toEqual([1,2,5])
  })
  const python = process.env.OXLYC_HERMES_PYTHON || path.resolve('..','.runtime','hermes-venv','Scripts','python.exe')
  it.skipIf(process.platform !== 'win32' || !existsSync(python))('keeps a live Kanban worker when the gateway launcher reloads', async () => {
    const child = spawn(python,['-c', 'import subprocess,sys,time; p=subprocess.Popen([sys.executable,"-c","import time; time.sleep(60)","-q","work kanban task t_preserve"]); print(p.pid,flush=True); time.sleep(60)'],{windowsHide:true,stdio:['ignore','pipe','pipe']})
    const [data] = await once(child.stdout!,'data')
    const pid = Number(String(data).trim())
    try {
      await stopOwnedHermesProcess(child,{preserveKanbanWorkers:true})
      expect(() => process.kill(pid,0)).not.toThrow()
    } finally {
      await stopOwnedHermesProcess(child)
      try { process.kill(pid,'SIGTERM') } catch { /* already gone */ }
    }
  })
  it.skipIf(process.platform !== 'win32')('stops the launcher AND its live interpreter descendant', async () => {
    const child = spawn(process.execPath, ['-e', `
      const {spawn} = require('node:child_process');
      const worker = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {windowsHide:true, stdio:'ignore'});
      console.log(worker.pid);
      setInterval(() => {}, 1000);
    `], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const [data] = await once(child.stdout!, 'data')
    const workerPid = Number(String(data).trim())
    try {
      expect(workerPid).toBeGreaterThan(0)
      await stopOwnedHermesProcess(child)
      await expect.poll(() => {
        try { process.kill(workerPid, 0); return true } catch { return false }
      }).toBe(false)
    } finally {
      await stopOwnedHermesProcess(child)
    }
  })
})
