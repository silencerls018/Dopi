import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { x as extractTar } from 'tar'
import { unzipSync } from 'fflate'
import { hardenedFetch } from '../hardenedFetch'
import { writeJsonFileAtomic } from '../jsonFile'
import { MEDIA_CLI_VERSIONS, mediaCliEnv, mediaCliRoot, runMediaProcess } from './mediaCliProcess'
import type { MediaCliProvider } from './mediaCliContract'

const pending = new Map<MediaCliProvider, Promise<void>>()
export function installMediaCli(provider: MediaCliProvider): Promise<void> {
  if (!pending.has(provider)) pending.set(provider, install(provider).finally(() => { pending.delete(provider) }))
  return pending.get(provider)!
}
async function packageArchive(name: string, version: string, directory: string) {
  const metadata = await hardenedFetch(`https://registry.npmjs.org/${name}/${version}`, { maxBytes: 1024 * 1024 })
  const meta = JSON.parse(metadata.bytes.toString('utf8'))
  const url = new URL(meta.dist?.tarball)
  if (meta.name !== name || meta.version !== version || url.origin !== 'https://registry.npmjs.org' || !/^sha512-/.test(meta.dist?.integrity || '')) throw new Error('官方组件发布信息无效。')
  const archive = await hardenedFetch(url.href, { timeoutMs: 120_000, maxBytes: 60 * 1024 * 1024 })
  const hash = `sha512-${createHash('sha512').update(archive.bytes).digest('base64')}`
  if (hash !== meta.dist.integrity) throw new Error('官方组件完整性校验失败。')
  const file = `${directory}.tgz`; fs.writeFileSync(file, archive.bytes); fs.mkdirSync(directory, { recursive: true })
  await extractTar({ file, cwd: directory, strip: 1, strict: true, filter: (name, entry) => !path.isAbsolute(name) && !name.split(/[\\/]/).includes('..') && 'type' in entry && ['File', 'Directory'].includes(entry.type) })
}
async function install(p: MediaCliProvider) {
  if (!['x64', 'arm64'].includes(process.arch) || !['win32', 'darwin', 'linux'].includes(process.platform) || process.platform === 'win32' && process.arch !== 'x64') throw new Error('此平台尚无已验证的官方 CLI 安装包。')
  const root = mediaCliRoot(p); fs.mkdirSync(root, { recursive: true })
  const candidate = fs.mkdtempSync(path.join(root, 'runtime-')), version = MEDIA_CLI_VERSIONS[p]
  let binary: string, entry: string | undefined
  if (p === 'nadou') {
    const dir = path.join(candidate, 'native')
    await packageArchive(`@iqiyinadoupro/nadou-cli-${process.platform}-${process.arch}`, version, dir)
    binary = path.join(dir, 'bin', process.platform === 'win32' ? 'nadou.exe' : 'nadou')
  } else {
    const dir = path.join(candidate, 'package')
    await packageArchive('@pippit-dev/cli', version, dir)
    const platform = process.platform === 'win32' ? 'windows' : process.platform, arch = process.arch === 'x64' ? 'amd64' : 'arm64'
    const filename = `pippit-tool-cli-${version}-${platform}-${arch}.${process.platform === 'win32' ? 'zip' : 'tar.gz'}`
    const checksums = fs.readFileSync(path.join(dir, 'checksums.txt'), 'utf8').split(/\r?\n/)
    const expected = checksums.find(line => line.endsWith(`  ${filename}`))?.split(/\s+/)[0]
    if (!expected || !/^[a-f\d]{64}$/.test(expected)) throw new Error('小云雀安装包缺少官方校验值。')
    const data = await hardenedFetch(`https://github.com/Pippit-dev/cli/releases/download/v${version}/${filename}`, { timeoutMs: 180_000, maxBytes: 60 * 1024 * 1024 })
    if (createHash('sha256').update(data.bytes).digest('hex') !== expected) throw new Error('小云雀 CLI 校验失败。')
    const binDir = path.join(dir, 'bin'); fs.mkdirSync(binDir)
    binary = path.join(binDir, process.platform === 'win32' ? 'pippit-tool-cli.exe' : 'pippit-tool-cli')
    if (process.platform === 'win32') {
      const archive = unzipSync(data.bytes), bytes = archive['pippit-tool-cli.exe']
      if (!bytes) throw new Error('小云雀官方安装包缺少可执行文件。')
      fs.writeFileSync(binary, bytes)
    } else {
      const file = path.join(candidate, filename); fs.writeFileSync(file, data.bytes)
      await extractTar({ file, cwd: binDir, filter: (name, item) => name === 'pippit-tool-cli' && 'type' in item && item.type === 'File' })
    }
    entry = path.join(dir, 'scripts', 'run.js')
  }
  fs.chmodSync(binary, 0o755)
  const env = mediaCliEnv(p)
  const checked = await runMediaProcess(binary, p === 'nadou' ? ['version', '--json'] : ['--version'], { cwd: candidate, env, timeoutMs: 15_000 })
  if (checked.code !== 0 || !checked.stdout.includes(version)) throw new Error('官方组件版本验证失败。')
  if (p === 'nadou') {
    const get = await runMediaProcess(binary, ['config', 'get', '--profile', 'oxlyc', '--json'], { cwd: candidate, env })
    const existing = JSON.parse(get.stdout)
    if (!existing.ok) {
      if (!['CONFIG_NOT_FOUND', 'PROFILE_NOT_FOUND', 'CONFIG_PROFILE_NOT_FOUND', 'NOT_FOUND'].includes(existing.error?.code)) throw new Error('无法读取纳逗 Pro 专用配置。')
      const set = await runMediaProcess(binary, ['config', 'set', '--name', 'oxlyc', '--environment', 'prod', '--json'], { cwd: candidate, env })
      if (set.code !== 0 || JSON.parse(set.stdout).ok !== true) throw new Error('无法建立纳逗 Pro 专用配置。')
    }
  }
  // Commit only a verified runtime; failed downloads do not replace the last working one.
  writeJsonFileAtomic(path.join(root, 'installation.json'), { version, binary, ...(entry ? { entry } : {}) })
}
