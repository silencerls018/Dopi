import path from 'node:path'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { isMap, parseDocument } from 'yaml'
import { app } from 'electron'
import { portableRuntimeForPython } from './portableRuntimeBinding'
import { execHermesPython } from './portableRuntimeProcess'
import { hasOfficialWebapp } from './webappAssets'
import type { ManagedHermesLaunch } from './runtimeManager'

/** The Webapp is an independent upstream build, alongside the embedded BOT renderer. */
export function officialWebappBundle(launch: ManagedHermesLaunch, env: NodeJS.ProcessEnv, cwd: string): { dist: string; version: string } | undefined {
  const desktop = portableRuntimeForPython(launch.command)?.desktop || env.OXLYC_HERMES_DESKTOP_DIST ||
    (app?.isPackaged ? path.join(process.resourcesPath, 'hermes-desktop') : path.resolve(cwd, '.generated', 'hermes-desktop'))
  const dist = path.join(desktop, 'webapp')
  if (!hasOfficialWebapp(desktop)) return
  try {
    const { version, sha } = JSON.parse(readFileSync(path.join(desktop, 'oxlyc-build.json'), 'utf8'))
    if (!/^[1-9]\d*\.\d+\.\d+$/.test(version) || !/^[a-f0-9]{40}$/.test(sha)) return
    const source = launch.pythonPathEntry && path.join(launch.pythonPathEntry, 'install-stamp.json')
    if (source && existsSync(source)) {
      const stamp = JSON.parse(readFileSync(source, 'utf8'))
      if (stamp.commit !== sha || stamp.baseVersion !== version) return
    }
    return { dist, version }
  } catch { return undefined }
}

/** The upstream Webapp shares the running gateway. Prepare its loopback listener
 * before spawning our host so opening the page won't have to restart active work. */
export function enableDefaultWebapp(root: string, port: number): void {
  const file = path.join(root, 'config.yaml')
  const doc = parseDocument(existsSync(file) ? readFileSync(file, 'utf8') : '')
  if (doc.errors.length || (doc.contents !== null && !isMap(doc.contents)) || doc.has('webapp')) return
  doc.set('webapp', { enabled: true, host: '127.0.0.1', port })
  const tmp = file + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, doc.toString(), { mode: 0o600 })
  renameSync(tmp, file)
}

/** Let upstream open its own single-use sign-in link, including OS-specific private launch handling. */
export async function launchOfficialWebapp(launch: ManagedHermesLaunch, env: NodeJS.ProcessEnv, profile: string): Promise<void> {
  const output = await runWebappCli(launch, env, profile, ['--skip-build'])
  if (!output.includes('Opened the Webapp in your browser.')) throw new Error('Hermes 未能启动默认浏览器，请检查系统的默认浏览器设置。')
}

// Same private, OS-authenticated control client and verbs as `hermes webapp`.
// The listener binds before the gateway admits browser requests. Its runtime identity must be ready
// as well: the upstream launch page performs a single exchange and does not retry a startup HTTP 503.
const PROJECT_TICKET = String.raw`
import json, os, pathlib, sys, time
from hermes_cli.webapp_launcher import _control, GatewayUnreachable
root, profile, version = pathlib.Path(os.environ['HERMES_HOME']), sys.argv[1], sys.argv[2]
deadline = time.monotonic() + float(sys.argv[3]) / 1000
while time.monotonic() < deadline:
    try:
        identity = _control(root, 'identify').get('result', {})
    except GatewayUnreachable:
        time.sleep(.2)
        continue
    if identity.get('state') == 'starting':
        time.sleep(.4)
        continue
    if identity.get('state') != 'ready' or identity.get('code_version') != version or pathlib.Path(identity.get('hermes_home') or '').resolve() != root.resolve():
        sys.exit('gateway-mismatch')
    status = _control(root, 'webapp-status').get('result', {})
    if status.get('state') == 'starting':
        time.sleep(.4)
        continue
    if status.get('state') != 'serving' or status.get('bind_host') not in ('127.0.0.1', 'localhost', '::1'):
        sys.exit('webapp-unavailable')
    link = _control(root, 'webapp-launch', {} if profile == 'default' else {'profile': profile})
    print(json.dumps({'origin': status['url'], 'url': link['result']['url']}))
    break
else:
    sys.exit('webapp-unavailable')
`

// A failed command can include a one-use ticket in its output, message or stack.
// Export only the matching public error, never the original exception or cause.
function webappCommandError(action: 'ticket' | 'launch', error: unknown): Error {
  const info = error as { stdout?: string; stderr?: string } | null
  const stderr = String(info?.stderr || '')
  if (action === 'ticket') {
    return new Error(stderr.includes('gateway-mismatch')
      ? '当前 Hermes 网关与本项目官方 Webapp 版本或目录不匹配。'
      : 'Hermes 未能签发项目登录链接，请检查本项目的 Webapp 是否已启用并监听回环地址。')
  }
  const message = (info?.stdout || '') + stderr
  if (/invalid choice.*webapp|no Webapp renderer|Webapp bundle is missing/i.test(message))
    return new Error('当前 Hermes 运行时缺少官方 Webapp，请在设置中更新 Hermes。')
  if (/port.*in use|address already in use/i.test(message))
    return new Error('Hermes Webapp 的本地端口已被占用，请检查 Hermes 的 webapp.port 设置。')
  return new Error('Hermes 未能打开官方页面，请检查 Hermes 网关状态后重试。')
}

export async function botWebappTicket(launch: ManagedHermesLaunch, env: NodeJS.ProcessEnv, profile: string, version: string, timeoutMs: number, signal: AbortSignal): Promise<URL> {
  let reply: { url: string; origin: string }
  try {
    const { stdout } = await execHermesPython(launch.command, ['-B', '-c', PROJECT_TICKET, profile, version, String(timeoutMs)], {
      cwd: launch.cwd, env, signal, windowsHide: true, timeout: timeoutMs + 8000, maxBuffer: 32 * 1024,
    })
    reply = JSON.parse(stdout)
  } catch (error) {
    signal.throwIfAborted()
    throw webappCommandError('ticket', error)
  }
  return validatedWebappTicket(reply.url, reply.origin, profile)
}

export function validatedWebappTicket(candidate: string, origin: string, profile: string): URL {
  const url = typeof candidate === 'string' && URL.canParse(candidate) ? new URL(candidate) : undefined
  const fragment = new URLSearchParams(url?.hash.slice(1))
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || url?.origin !== origin || url.pathname !== '/webapp/launch' ||
      url.username || url.password || url.search || !/^[\w-]{43}$/.test(fragment.get('ticket') || '') ||
      fragment.getAll('ticket').length !== 1 || (fragment.get('query') || '') !== (profile === 'default' ? '' : '?profile=' + profile))
    throw new Error('Hermes 未返回本项目的本机登录链接，请检查 Webapp 的回环地址及配置。')
  return url
}

async function runWebappCli(launch: ManagedHermesLaunch, env: NodeJS.ProcessEnv, profile: string, flags: string[], signal?: AbortSignal): Promise<string> {
  const prefix = launch.args.slice(0, launch.args.indexOf('--profile'))
  const args = [...prefix, '--profile', profile, 'webapp', ...flags]
  try {
    const result = await execHermesPython(launch.command, args, {
      cwd: launch.cwd, env, signal, windowsHide: true, timeout: 120_000, maxBuffer: 256 * 1024,
    })
    return result.stdout
  } catch (error) {
    throw webappCommandError('launch', error)
  }
}
