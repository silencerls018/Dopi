import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { getSettingsRoot } from '../runtimePaths'
import { writeJsonFileAtomic } from '../jsonFile'

export type PromptSyncTarget = { remote: string; branch: string }

export function validatePromptSyncRemote(value: string): string {
  const url = new URL(value.trim())
  if (url.protocol !== 'https:' || !url.hostname || url.pathname === '/' || url.username || url.password || url.search || url.hash) {
    throw new Error('请输入不含账号、密码或参数的 HTTPS Git 仓库地址。')
  }
  return url.href
}

export const PROMPT_SYNC_BRANCH = 'prompt-library'
export const DEFAULT_PROMPT_SYNC_REMOTE = 'https://cnb.cool/oclyc/newoxlyc.git'

function resolvePromptSyncRemote(value: string): string {
  const remote = validatePromptSyncRemote(value)
  const url = new URL(remote)
  // Older installs may retain the previous default in either settings file.
  // Only migrate that repository; explicitly configured alternatives stay intact.
  if (url.hostname === 'github.com' && !url.port
    && url.pathname.replace(/\/$/, '').replace(/\.git$/, '').toLowerCase() === '/silencerls018/oxlyc-prompts') {
    return DEFAULT_PROMPT_SYNC_REMOTE
  }
  return remote
}

export function defaultPromptSyncTarget(): PromptSyncTarget {
  const file = path.join(app.getAppPath(), 'resources', 'prompt-library', 'sync-target.json')
  if (!fs.existsSync(file)) return { remote: DEFAULT_PROMPT_SYNC_REMOTE, branch: PROMPT_SYNC_BRANCH }
  const value = JSON.parse(fs.readFileSync(file, 'utf8')) as PromptSyncTarget
  return { remote: resolvePromptSyncRemote(value.remote), branch: PROMPT_SYNC_BRANCH }
}

const SETTINGS_FILE = 'prompt-sync-target.json'

export function currentPromptSyncTarget(): PromptSyncTarget {
  const defaults = defaultPromptSyncTarget()
  const file = path.join(getSettingsRoot(), SETTINGS_FILE)
  if (!fs.existsSync(file)) return defaults
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as { remote?: string }
    return { ...defaults, remote: value.remote ? resolvePromptSyncRemote(value.remote) : defaults.remote }
  } catch { return defaults }
}

export function savePromptSyncRemote(remote: string, expectedRemote?: string): PromptSyncTarget {
  const defaults = defaultPromptSyncTarget()
  const normalized = resolvePromptSyncRemote(remote)
  if (expectedRemote !== undefined) {
    const current = currentPromptSyncTarget()
    if (current.remote === normalized) return current
    if (current.remote !== expectedRemote) throw new Error('同步仓库已更改，请核对地址后重试。')
  }
  const file = path.join(getSettingsRoot(), SETTINGS_FILE)
  writeJsonFileAtomic(file, { remote: normalized })
  return { ...defaults, remote: normalized }
}
