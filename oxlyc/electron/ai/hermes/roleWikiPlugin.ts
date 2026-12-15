import { getSelectedPortableRuntime, mapPythonInvocation, portableRuntimeRequired } from './portableRuntimeBinding';
import { app } from 'electron'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { CANVAS_TOOL_PROTOCOL_PLUGIN } from './canvasAssistantConfig'

export const ROLE_WIKI_PLUGIN_ID = 'oxlyc-role-wiki'

function atomicWrite(target: string, content: Buffer): void {
  if (fs.existsSync(target) && fs.readFileSync(target).equals(content)) return
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const temporary = `${target}.tmp-${process.pid}-${Date.now()}`
  try {
    fs.writeFileSync(temporary, content)
    fs.renameSync(temporary, target)
  } finally {
    if (fs.existsSync(temporary)) fs.rmSync(temporary)
  }
}

/** Bundled source survives both dev and packaged layouts through resources/**. */
export function roleWikiPluginSourceDir(appPath = app.getAppPath() || process.cwd()): string {
  return path.join(appPath, 'resources', 'hermes-plugins', ROLE_WIKI_PLUGIN_ID)
}

/**
 * Install the oxlyc-owned Wiki plugin into one Hermes profile.
 *
 * The target lives under the profile, never inside Hermes' replaceable source
 * tree. Re-running is idempotent and refreshes only files owned by oxlyc.
 */
export function ensureRoleWikiPlugin(profileHome: string, sourceDir = roleWikiPluginSourceDir(), pluginId = ROLE_WIKI_PLUGIN_ID): boolean {
  const manifest = path.join(sourceDir, 'plugin.yaml')
  const module = path.join(sourceDir, '__init__.py')
  if (!fs.existsSync(manifest) || !fs.existsSync(module)) return false

  const target = path.join(profileHome, 'plugins', pluginId)
  atomicWrite(path.join(target, 'plugin.yaml'), fs.readFileSync(manifest))
  atomicWrite(path.join(target, '__init__.py'), fs.readFileSync(module))
  return true
}

export function installCanvasToolProtocol(profileHome: string): boolean {
  const source = path.join(path.dirname(roleWikiPluginSourceDir()), CANVAS_TOOL_PROTOCOL_PLUGIN)
  return ensureRoleWikiPlugin(profileHome, source, CANVAS_TOOL_PROTOCOL_PLUGIN)
}

/** Fail loudly before mirroring broken plugin Python into Hermes profiles. */
const pluginCompileCache = new Map<string, string>()

function pluginSourcesFingerprint(sourceDir: string, files: string[]): string {
  return files.map((name) => {
    const file = path.join(sourceDir, name)
    try {
      const stat = fs.statSync(file)
      return `${name}:${stat.size}:${stat.mtimeMs}`
    } catch {
      return `${name}:missing`
    }
  }).join('|')
}

export function assertPluginPythonSourcesCompile(sourceDir: string): void {
  if (!fs.existsSync(sourceDir)) {
    throw new Error(`剧组插件源目录不存在：${sourceDir}`)
  }
  const files = fs.readdirSync(sourceDir).filter((name) => name.endsWith('.py')).sort()
  if (files.length === 0) return
  const fingerprint = pluginSourcesFingerprint(sourceDir, files)
  const cacheKey = path.resolve(sourceDir)
  if (pluginCompileCache.get(cacheKey) === fingerprint) return

  const portable = getSelectedPortableRuntime();
  if (portableRuntimeRequired() && !portable) throw new Error('Hermes 正在准备，请完成后重试。');
  const pythonCandidates = portable ? [portable.python] : [
    process.env.OXLYC_PYTHON,
    process.env.OXLYC_HERMES_PYTHON,
    process.env.HERMES_PYTHON,
    process.platform === 'win32' ? 'py' : '',
    'python3',
    'python',
  ].filter((value): value is string => Boolean(value && value.trim()))
  let lastError = ''
  for (const python of pythonCandidates) {
    // Windows Store stub (WindowsApps\python*.exe) returns 9009 and must not abort the candidate list.
    if (/\\WindowsApps\\python/i.test(python)) continue
    const script = "import base64,json,sys; [compile(base64.b64decode(item['source'], validate=True), item['name'], 'exec') for item in json.load(sys.stdin)]";
    const args = [...(python === 'py' ? ['-3'] : []), '-X', 'utf8', '-c', script];
    const invocation = mapPythonInvocation(python, args, process.env);
    const result = spawnSync(invocation.command, invocation.args, { encoding: 'utf8', windowsHide: true,
      env: invocation.env, input: JSON.stringify(files.map(name => ({ name, source: fs.readFileSync(path.join(sourceDir, name)).toString('base64') }))) });
    const interpreterMissing = Boolean(result.error && /ENOENT/i.test(result.error.message)) || result.status === 9009;
    if (result.error) {
      lastError = `${python}: ${result.error.message}`;
      if (!interpreterMissing) throw new Error(`剧组插件 Python 语法预检失败：${lastError}`);
    }
    else if (result.status === 9009) lastError = `${python}: exit 9009 (Windows Store stub)`;
    else if (result.status !== 0) {
      const detail = (result.stderr || result.stdout || '').trim() || `exit ${result.status}`;
      throw new Error(`剧组插件 Python 语法预检失败，拒绝同步到 Hermes profile：${detail}`);
    }
    if (interpreterMissing) continue
    pluginCompileCache.set(cacheKey, fingerprint)
    return
  }
  throw new Error(`剧组插件 Python 语法预检无法找到可用解释器（已尝试：${pythonCandidates.join(', ')}）。${lastError}`)
}

export const PROJECT_BOARD_PLUGIN_ID = 'oxlyc-project-board'
/** Retire installed app-owned workflow hooks without deleting stored artifacts. */
export function ensureProjectBoardPlugin(profileHome: string, source = path.join(path.dirname(roleWikiPluginSourceDir()), PROJECT_BOARD_PLUGIN_ID)): void {
  const target = path.join(profileHome, 'plugins', PROJECT_BOARD_PLUGIN_ID)
  if (!fs.existsSync(target)) return
  atomicWrite(path.join(target, '__init__.py'), fs.readFileSync(path.join(source, '__init__.py')))
}
