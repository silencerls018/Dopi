import { runStatusProcess } from './statusProcess'
import fs from 'node:fs'
import path from 'node:path'

import { hermesProfileHome } from '../ai/hermes/hermesHome'
import { resolveManagedHermesLaunch } from '../ai/hermes/runtimeManager'

export type A2aActivityEvent = {
  id: string
  taskId: string
  kind: 'a2a-request' | 'a2a-reply'
  peer: string
  sourceSessionId: string
  content: string
  at: number
}

type Runner = (profileHome: string) => Promise<{ code: number; stdout: string; stderr: string }>

const A2A_CREW_PROFILES = ['film-director', 'screenwriter', 'cinematographer', 'gaffer', 'production-designer'] as const
let cachedActivity: { homeDir: string; mtime: number; events: A2aActivityEvent[] } | null = null
let pendingActivity: { homeDir: string; mtime: number; promise: Promise<A2aActivityEvent[]> } | null = null

function runActivityModule(profileHome: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const launch = resolveManagedHermesLaunch()
    if (!launch || launch.args[0] !== '-m') {
      resolve({ code: -1, stdout: '', stderr: 'Managed Hermes Python runtime is unavailable' })
      return
    }
    const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' }
    if (launch.pythonPathEntry) {
      env.PYTHONPATH = [launch.pythonPathEntry, env.PYTHONPATH].filter(Boolean).join(path.delimiter)
    }
    void runStatusProcess(
      launch.command,
      ['-m', 'plugins.platforms.a2a.activity', '--profile-home', profileHome],
      { cwd: launch.cwd, env, timeoutMs: 10_000 },
    ).then(resolve)
  })
}

function safeMtime(file: string): number {
  try { return fs.statSync(file).mtimeMs } catch { return -1 }
}

export function a2aActivityMtimeMs(homeDir?: string): number {
  let latest = -1
  for (const profile of A2A_CREW_PROFILES) {
    const profileHome = hermesProfileHome(profile, homeDir)
    latest = Math.max(latest, safeMtime(path.join(profileHome, 'a2a_audit.jsonl')))
    const conversations = path.join(profileHome, 'a2a_conversations')
    try {
      for (const name of fs.readdirSync(conversations)) {
        if (name.endsWith('.jsonl')) latest = Math.max(latest, safeMtime(path.join(conversations, name)))
      }
    } catch {
      // No A2A activity yet for this role.
    }
  }
  return latest
}

async function loadA2aActivity(options: { homeDir?: string; run?: Runner }): Promise<{ events: A2aActivityEvent[]; complete: boolean }> {
  const runner = options.run ?? runActivityModule
  const homes = A2A_CREW_PROFILES
    .map((profile) => hermesProfileHome(profile, options.homeDir))
    .filter((profileHome) => Boolean(options.run) || fs.existsSync(profileHome))
  const results = await Promise.all(homes.map((profileHome) => runner(profileHome)))
  const events = new Map<string, A2aActivityEvent>()
  for (const result of results) {
    if (result.code !== 0) continue
    try {
      const parsed = JSON.parse(result.stdout)
      if (!Array.isArray(parsed)) continue
      for (const event of parsed) {
        if (!(event && typeof event.id === 'string' && typeof event.taskId === 'string'
          && (event.kind === 'a2a-request' || event.kind === 'a2a-reply')
          && typeof event.peer === 'string' && typeof event.sourceSessionId === 'string'
          && typeof event.content === 'string' && typeof event.at === 'number')) continue
        events.set(event.id, event as A2aActivityEvent)
      }
    } catch {
      // One malformed profile log must not hide valid activity from the others.
    }
  }
  return { events: [...events.values()].sort((a, b) => a.at - b.at), complete: results.every((result) => result.code === 0) }
}

export function readA2aActivity(options: { homeDir?: string; run?: Runner } = {}): Promise<A2aActivityEvent[]> {
  // Injected runners belong to isolated callers/tests and must not share the live cache.
  if (options.run) return loadA2aActivity(options).then((result) => result.events)
  const homeDir = options.homeDir ?? ''
  const mtime = a2aActivityMtimeMs(options.homeDir)
  if (cachedActivity?.homeDir === homeDir && cachedActivity.mtime === mtime) {
    return Promise.resolve(cachedActivity.events)
  }
  if (pendingActivity?.homeDir === homeDir && pendingActivity.mtime === mtime) {
    return pendingActivity.promise
  }
  const promise = loadA2aActivity(options).then(({ events, complete }) => {
    if (complete) cachedActivity = { homeDir, mtime, events }
    return events
  }).finally(() => {
    if (pendingActivity?.promise === promise) pendingActivity = null
  })
  pendingActivity = { homeDir, mtime, promise }
  return promise
}
