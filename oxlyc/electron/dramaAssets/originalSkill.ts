import { app } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, promises as fs, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { unzipSync } from 'fflate'
import { renameSyncWithRetry } from '../jsonFile'
import { withLocationHeadings } from '../shared/drama/originalBreakdownUnits'
import { getSelectedPortableRuntime, mapPythonInvocation, portableRuntimeRequired, waitForPortableRuntimeReady } from '../ai/hermes/portableRuntimeBinding'
import { readSkillDirectory } from '../ai/nativeCanvas/skillPackage'

const name = 'drama-master-table'
// Data format and existing project IDs stay at 1.7.1. The archive hash pins the Dopi writing revision.
const sha256 = '35a54b77b3b042e24e808ba854b706efc23380092ca087e22a80525e11d74a1a'
const previousSchemaSha = 'c79cf27639fe423e36ac281b6ed85cf68d0cb97d587f851fb6119b7227b79293'
const schemaPath = 'references/02-data-schema.md'
export const originalExamplePath = 'assets/example/末班车.json'
const referenceFiles = ['references/01-workflow.md', schemaPath, 'references/03-prompt-rules.md', 'references/04-editing-rules.md']
const renderFiles = [
  'scripts/render_master_table.py', 'scripts/project_model.py', 'scripts/source_check.py',
  'scripts/build_episode_index.py', 'scripts/review_html.py', 'assets/reader.css', 'assets/reader.js',
]
const exec = promisify(execFile)
const mib = 1024 * 1024

function appRoot() { return app.getAppPath() || process.cwd() }

function originalArchive() {
  // Electron's fs reads this exact zip inside app.asar in a packaged installation.
  const archive = readFileSync(path.join(appRoot(), 'resources', name, name + '.zip'))
  if (createHash('sha256').update(archive).digest('hex') !== sha256) throw new Error('原版剧本技能包校验失败，请检查应用资源。')
  return archive
}

/** Give existing native/Hermes selected-skill readers a real, complete package directory. */
export function bundledOriginalSkillPath(): string {
  const entries = unzipSync(originalArchive())
  const parent = path.join(app.getPath('userData') || tmpdir(), 'dopi-bundled-skills')
  const directory = path.join(parent, `${name}-${sha256}`)
  const entry = path.join(directory, 'SKILL.md')
  const files = Object.keys(entries).filter(file => !file.endsWith('/'))
  const verify = () => {
    const installed = readSkillDirectory(directory)
    if (installed.length !== files.length || installed.some(file => {
      const bytes = entries[`${name}/${file.relativePath}`]
      return !bytes || !Buffer.from(bytes).equals(file.bytes)
    })) throw new Error('内置技能工作副本已更改，请恢复该副本后重试。')
  }
  if (!existsSync(directory)) {
    mkdirSync(parent, { recursive: true })
    const stage = mkdtempSync(path.join(parent, '.stage-'))
    try {
      for (const [relative, bytes] of Object.entries(entries)) {
        // The hard-coded archive digest covers the complete set of relative paths.
        const target = path.join(stage, relative.slice(name.length + 1))
        if (relative.endsWith('/')) mkdirSync(target, { recursive: true })
        else {
          mkdirSync(path.dirname(target), { recursive: true })
          writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 })
        }
      }
      try { renameSyncWithRetry(stage, directory) } catch (error) { if (!existsSync(directory)) throw error }
    } finally { rmSync(stage, { recursive: true, force: true }) }
  }
  verify()
  return entry
}

function originalEntries(files: string[]) {
  const paths = new Set(files.map(file => `${name}/${file}`))
  const entries = unzipSync(originalArchive(), { filter: entry => paths.has(entry.name) })
  return files.map(file => {
    const bytes = entries[`${name}/${file}`]
    if (!bytes) throw new Error(`原版技能缺少文件 ${file}`)
    return { path: file, bytes: Buffer.from(bytes) }
  })
}

type Material = { path: string; text: string }
let originalExample: { schema: string; text: string } | undefined

/** Older task snapshots retained the schema but omitted its linked working example.
 * Only supplement snapshots whose bound contract matches the verified archive. */
export function withOriginalExampleMaterials(materials: Material[], skillVersion: string): Material[] {
  if (skillVersion !== '1.7.1' || materials.some(item => item.path === originalExamplePath)) return materials
  const schema = materials.find(item => item.path === schemaPath)
  if (!schema) return materials
  if (!originalExample) {
    const [contract, example] = originalEntries([schemaPath, originalExamplePath])
    originalExample = { schema: contract.bytes.toString('utf8'), text: example.bytes.toString('utf8') }
  }
  // The preceding revision referenced the same byte-identical sample.
  if (schema.text !== originalExample.schema && createHash('sha256').update(schema.text).digest('hex') !== previousSchemaSha) return materials
  return [...materials, { path: originalExamplePath, text: originalExample.text }]
}

export async function getOriginalSkillInfo() {
  const [skill, ...refs] = await originalEntries(['SKILL.md', ...referenceFiles])
  const instructions = skill.bytes.toString('utf8')
  const version = instructions.match(/^\s*version:\s*"([\d.]+)"\s*$/m)?.[1]
  if (version !== '1.7.1') throw new Error('剧本技能版本与内置版本不一致。')
  return { name, version, sha256, instructions,
    references: refs.map(({ path, bytes }) => ({ path, text: bytes.toString('utf8') })),
    // The pinned upstream archive has an empty prompt-skill/ directory.
    promptSource: '原包 prompt-skill/ 为空，本次未指定写词材料时，采用 references/03-prompt-rules.md。' }
}

type Python = { command: string; prefix: string[] }

async function findPython(): Promise<Python> {
  if (portableRuntimeRequired()) await waitForPortableRuntimeReady()
  const portable = getSelectedPortableRuntime()
  if (portable) return { command: portable.python, prefix: [] }

  const windows = process.platform === 'win32'
  const candidates = [process.env.OXLYC_HERMES_PYTHON, process.env.OXLYC_PYTHON]
  if (!app.isPackaged) {
    // Development launchers use the workspace's version-pinned Hermes environment.
    const pin = await fs.readFile(path.join(appRoot(), 'hermes-runtime.json'), 'utf8')
    const venv = JSON.parse(pin).venvDirectory
    if (typeof venv === 'string' && /^hermes-venv-[a-z0-9-]+$/.test(venv)) {
      candidates.push(path.resolve(appRoot(), '../.runtime', venv, windows ? 'Scripts/python.exe' : 'bin/python'))
    }
  }
  const names = windows ? ['py.exe', 'python.exe', 'python3.exe'] : ['python3', 'python']
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    if (path.isAbsolute(directory) && !/[/\\]Microsoft[/\\]WindowsApps[/\\]?$/i.test(directory)) {
      candidates.push(...names.map(file => path.join(directory, file)))
    }
  }
  for (const command of new Set(candidates)) {
    if (!command || !path.isAbsolute(command) || !existsSync(command)) continue
    const prefix = windows && path.basename(command).toLowerCase() === 'py.exe' ? ['-3'] : []
    try {
      await exec(command, [...prefix, '-I', '-B', '-c', 'import sys; sys.exit(sys.version_info < (3, 9))'],
        { timeout: 4000, windowsHide: true, maxBuffer: 4096 })
      return { command, prefix }
    } catch { /* Try the next locally installed interpreter. */ }
  }
  throw new Error('无法运行原版校验器。请在应用设置中准备本机运行时，或安装 Python 3.9 及以上版本。')
}

export async function renderOriginalMasterTable(raw: unknown, script?: string): Promise<{ html: string; sourceChecked: boolean }> {
  const { html, sourceChecked } = await renderVerifiedMasterTable(raw, script)
  return { html, sourceChecked }
}

export async function renderVerifiedMasterTable(raw: unknown, script?: string) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('原版技能需要 project_data.json 工作稿对象。')
  if (script !== undefined && typeof script !== 'string') throw new Error('剧本原文必须是文本。')
  let data = JSON.stringify(raw)
  if (Buffer.byteLength(data) > 8 * mib || (script && Buffer.byteLength(script) > 8 * mib)) throw new Error('工作稿与原文每项最多 8 MB。')
  const sourceChecked = Boolean(script?.trim())
  const project = raw as Record<string, unknown>
  const bound = script && sourceChecked ? withLocationHeadings(project, script) : project
  if (bound !== project) data = JSON.stringify(bound)
  const [entries, python] = await Promise.all([originalEntries(renderFiles), findPython()])
  const directory = await fs.mkdtemp(path.join(tmpdir(), 'dopi-drama-table-'))
  try {
    for (const item of entries) {
      const target = path.join(directory, item.path)
      await fs.mkdir(path.dirname(target), { recursive: true })
      await fs.writeFile(target, item.bytes)
    }
    await fs.writeFile(path.join(directory, 'project_data.json'), data, 'utf8')
    if (sourceChecked) await fs.writeFile(path.join(directory, 'source.txt'), script!, 'utf8')

    // Isolated Python omits the script directory from sys.path. Add only our verified modules.
    const launch = 'import os,runpy,sys; sys.argv=sys.argv[1:]; sys.path.insert(0,os.path.dirname(sys.argv[0])); runpy.run_path(sys.argv[0],run_name="__main__")'
    const args = [...python.prefix, '-I', '-B', '-X', 'utf8', '-c', launch,
      path.join(directory, 'scripts/render_master_table.py'), 'project_data.json', '--strict', '--no-xlsx', '--out', '.', '--stem', 'report']
    if (sourceChecked) args.push('--script', 'source.txt')
    const invocation = mapPythonInvocation(python.command, args)
    try {
      await exec(invocation.command, invocation.args, { cwd: directory, env: invocation.env, windowsHide: true,
        encoding: 'utf8', timeout: 60_000, maxBuffer: mib, killSignal: 'SIGKILL' })
    } catch (error) {
      const failure = error as { stderr?: string; stdout?: string; killed?: boolean; message?: string }
      if (failure.killed) throw new Error('原版总表校验超时，请分集处理后重试。', { cause: error })
      const detail = (failure.stderr || failure.stdout || failure.message || '').trim().replaceAll(directory, '工作目录')
      throw new Error('原版总表校验失败。' + detail.slice(0, 2400), { cause: error })
    }
    const report = path.join(directory, 'report.html')
    if ((await fs.stat(report)).size > 24 * mib) throw new Error('原版总表网页超过 24 MB，请分集处理。')
    return { raw: bound, html: await fs.readFile(report, 'utf8'), sourceChecked }
  } finally {
    await fs.rm(directory, { force: true, recursive: true, maxRetries: 3 })
  }
}
