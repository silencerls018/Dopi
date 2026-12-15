import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { hasOfficialWebapp } from './webappAssets'

export type HermesRelease = { version: string; sha: string }
export const hermesAppRoot = path.resolve(__dirname, '../../..')

async function readOptional(file: string): Promise<Buffer | null> {
  try { return await fs.readFile(file) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}
async function readJson(file: string): Promise<Record<string, unknown> | null> {
  const value = await readOptional(file)
  try { return value ? JSON.parse(value.toString('utf8')) : null } catch { return null }
}
function outputDirectory(appRoot: string): string { return path.join(appRoot, '.generated/hermes-desktop') }
function deploymentFile(appRoot: string): string { return path.resolve(appRoot, '../.runtime/hermes-deployment.json') }

export async function validateHermesDesktop(root: string, release: HermesRelease): Promise<void> {
  const stamp = await readJson(path.join(root, 'oxlyc-build.json'))
  const html = (await readOptional(path.join(root, 'index.html')))?.toString('utf8') || ''
  const entry = html.match(/src="\.\/(assets\/[^"']+\.js)"/)?.[1]
  if (stamp?.sha !== release.sha || stamp.version !== release.version || !entry || entry.includes('..')
    || !await fs.stat(path.join(root, entry)).then(value => value.isFile(), () => false)) {
    throw new Error('Hermes 嵌入界面缺失、构建不完整或版本不匹配，旧界面保持不变。')
  }
  if (Number(release.version.split('.')[0]) >= 1 && !hasOfficialWebapp(root)) throw new Error('该 Hermes 版本缺少完整的官方 Webapp。')
}

export async function hermesDesktopUpdateState(release: HermesRelease, appRoot = hermesAppRoot): Promise<{ version?: string; required: boolean }> {
  const root = outputDirectory(appRoot)
  const stamp = await readJson(path.join(root, 'oxlyc-build.json'))
  const deployment = await readJson(deploymentFile(appRoot))
  const valid = await validateHermesDesktop(root, release).then(() => true, () => false)
  return { version: typeof stamp?.version === 'string' ? stamp.version : undefined,
    required: !valid || deployment?.sha !== release.sha || deployment.version !== release.version }
}

async function replace(file: string, contents: Buffer | string | null): Promise<void> {
  if (contents === null) { await fs.rm(file, { force: true }); return }
  await fs.mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.${randomUUID()}.tmp`
  try { await fs.writeFile(temp, contents); await fs.rename(temp, file) }
  finally { await fs.rm(temp, { force: true }) }
}

// Merge assets so an already-open BOT page can still load its original lazy chunks.
async function copyAssets(source: string, output: string): Promise<void> {
  await fs.mkdir(output, { recursive: true })
  for (const name of await fs.readdir(source)) {
    if (name === 'index.html' || name === 'oxlyc-build.json' || name === 'webapp') continue
    await fs.cp(path.join(source, name), path.join(output, name), { recursive: true })
  }
}

// Upstream's build receipt covers the whole browser bundle, including its asset names.
// Replace the directory as a unit so an update or rollback never merges two builds.
async function replaceWebapp(source: string, output: string, transaction: string) {
  const bundle = path.join(source, 'webapp')
  const next = path.join(transaction, randomUUID()), previous = path.join(transaction, randomUUID())
  const dest = path.join(output, 'webapp')
  const staged = await fs.stat(bundle).then(value => value.isDirectory(), error => {
    if (error.code !== 'ENOENT') throw error
    return false
  })
  if (staged) await fs.cp(bundle, next, { recursive: true })
  await fs.rename(dest, previous).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (staged) await fs.rename(next, dest)
}

/** Snapshot only generated UI and the release selection, never project or Hermes home data. */
export async function prepareHermesDesktopPublication(candidate: string, release: HermesRelease, python: string, appRoot = hermesAppRoot) {
  const generated = path.join(appRoot, '.generated')
  const transaction = path.dirname(candidate)
  if (path.dirname(transaction) !== generated || !path.basename(transaction).startsWith('.hermes-update-')
    || path.basename(candidate) !== 'hermes-desktop') throw new Error('Invalid Hermes desktop candidate path')
  await validateHermesDesktop(candidate, release)
  const output = outputDirectory(appRoot), deployment = deploymentFile(appRoot)
  const backup = path.join(transaction, 'previous')
  const previousDeployment = await readOptional(deployment)
  const previousIndex = await readOptional(path.join(output, 'index.html'))
  const previousStamp = await readOptional(path.join(output, 'oxlyc-build.json'))
  if (await fs.stat(output).then(value => value.isDirectory(), () => false)) await fs.cp(output, backup, { recursive: true })
  let touched = false
  let preserveBackup = false
  const rollback = async () => {
    if (!touched) return
    try {
      if (await fs.stat(backup).then(value => value.isDirectory(), () => false)) await copyAssets(backup, output)
      await replaceWebapp(backup, output, transaction)
      await replace(path.join(output, 'index.html'), previousIndex)
      await replace(path.join(output, 'oxlyc-build.json'), previousStamp)
      await replace(deployment, previousDeployment)
      touched = false
    } catch (error) { preserveBackup = true; throw error }
  }
  return {
    directory: candidate,
    commit: async () => {
      await validateHermesDesktop(candidate, release)
      touched = true
      await copyAssets(candidate, output)
      await replaceWebapp(candidate, output, transaction)
      await replace(path.join(output, 'index.html'), await fs.readFile(path.join(candidate, 'index.html')))
      await replace(path.join(output, 'oxlyc-build.json'), await fs.readFile(path.join(candidate, 'oxlyc-build.json')))
      const venvRoot = path.dirname(path.dirname(python)), venvDirectory = path.basename(venvRoot)
      const managedVenv = path.dirname(venvRoot) === path.dirname(deployment) && /^hermes-venv-[a-z0-9-]+$/.test(venvDirectory)
      await replace(deployment, JSON.stringify({ schema: 1, source: 'verified-in-app-update', ...release,
        ...(managedVenv ? { venvDirectory } : {}), resolvedAt: new Date().toISOString() }, null, 2) + '\n')
    },
    rollback,
    dispose: async () => { if (!preserveBackup) await fs.rm(transaction, { recursive: true, force: true }) },
  }
}
