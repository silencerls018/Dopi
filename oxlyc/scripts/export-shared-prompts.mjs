import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const EXTENSIONS = new Map(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'mp4', 'webm', 'mov', 'm4v']
  .map(ext => [ext, ['mp4', 'webm', 'mov', 'm4v'].includes(ext) ? 'video' : 'image']))

function inside(root, relative) {
  const file = path.resolve(root, relative)
  const relation = path.relative(path.resolve(root), file)
  if (!relation || relation.startsWith('..') || path.isAbsolute(relation)) throw new Error('Media path escapes its storage directory')
  const actual = fs.realpathSync(file)
  const realRelation = path.relative(fs.realpathSync(root), actual)
  if (realRelation.startsWith('..') || path.isAbsolute(realRelation)) throw new Error('Media symlink escapes its storage directory')
  return actual
}

export function resolvePromptMediaUrl(raw, settingsRoot, mediaMap = {}) {
  if (Object.hasOwn(mediaMap, raw)) {
    if (typeof mediaMap[raw] !== 'string' || !path.isAbsolute(mediaMap[raw])) throw new Error('Media overrides must be absolute local files')
    return mediaMap[raw]
  }
  const url = new URL(raw)
  if (url.protocol !== 'oxlyc-local:' || url.search || url.hash) throw new Error('Media must be local; provide an explicit --media-map for other sources')
  if (url.hostname === 'prompt-cover') return inside(path.join(settingsRoot, 'prompt-library-covers'), decodeURIComponent(url.pathname.slice(1)))
  if (url.hostname === 'asset') {
    const [id, ...parts] = url.pathname.slice(1).split('/').map(decodeURIComponent)
    if (parts.some(part => !part || part === '..' || /[\\/]/.test(part))) throw new Error('Invalid project media path')
    const registry = JSON.parse(fs.readFileSync(path.join(settingsRoot, 'recent-workspaces.json'), 'utf8'))
    const project = registry.find(item => item.id === id)
    if (!project?.rootPath) throw new Error('The media project is unavailable; use --media-map after locating the original file')
    return inside(project.rootPath, parts.join(path.sep))
  }
  throw new Error('Unsupported local media URL')
}

// Explicit maintainer export. Never invoked by startup, build or sync.
// Published records contain media hashes and relative paths, never local paths.
export function exportSharedPrompts({ input, output, mediaMap = {} }) {
  const rows = JSON.parse(fs.readFileSync(input, 'utf8'))
  if (!Array.isArray(rows)) throw new Error('Expected a prompt array')
  const settingsRoot = path.dirname(path.resolve(input))
  const ids = new Set()
  const assets = new Map()
  const exportMedia = (url, expectedType) => {
    const file = resolvePromptMediaUrl(url, settingsRoot, mediaMap)
    const extension = path.extname(file).slice(1).toLowerCase()
    const type = EXTENSIONS.get(extension)
    if (!type || (expectedType && type !== expectedType)) throw new Error('Unsupported prompt media type')
    const stat = fs.statSync(file)
    if (!stat.isFile() || !stat.size || stat.size > 512 * 1024 * 1024) throw new Error('Media file is empty or larger than 512 MiB')
    const sha256 = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
    const relative = 'media/' + sha256 + '.' + extension
    assets.set(relative, { file, sha256, bytes: stat.size })
    return { file: relative, sha256, bytes: stat.size, type }
  }
  const prompts = rows.map(row => {
    if (!row || typeof row.id !== 'string' || typeof row.prompt !== 'string' || !row.prompt.trim()
      || !['image', 'video'].includes(row.promptType)) throw new Error('Invalid prompt row')
    const id = row.sharedPrompt?.id ?? 'shared-' + crypto.createHash('sha256').update(row.id).digest('hex').slice(0, 24)
    if (!/^shared-[a-f0-9]{24}$/.test(id) || ids.has(id)) throw new Error('Invalid or duplicate shared prompt id')
    ids.add(id)
    try {
      return {
        id, title: String(row.title || '未命名提示词'), prompt: row.prompt, promptType: row.promptType,
        tags: Array.isArray(row.tags) ? row.tags.filter(tag => typeof tag === 'string').slice(0, 8) : [],
        cover: row.mediaUrl ? exportMedia(row.mediaUrl, row.promptType === 'image' ? 'image' : row.mediaType) : null,
        referenceImages: (row.referenceImages ?? []).map(ref => ({
          media: exportMedia(ref.url, 'image'), ...(typeof ref.title === 'string' && ref.title ? { title: ref.title } : {}),
        })),
      }
    } catch (error) { throw new Error('Cannot export media for prompt ' + id + ': ' + error.message) }
  }).sort((a, b) => a.id.localeCompare(b.id))
  const bundle = { schema: 'oxlyc-prompt-bundle/v2', prompts }
  // All sources must exist and validate before modifying the published package.
  fs.mkdirSync(path.join(path.dirname(output), 'media'), { recursive: true })
  for (const [relative, asset] of assets) {
    const target = path.join(path.dirname(output), relative)
    if (!fs.existsSync(target)) fs.copyFileSync(asset.file, target, fs.constants.COPYFILE_EXCL)
    if (fs.statSync(target).size !== asset.bytes || crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex') !== asset.sha256) {
      throw new Error('Exported prompt media failed its checksum')
    }
  }
  const temporary = output + '.' + crypto.randomUUID() + '.tmp'
  try {
    fs.writeFileSync(temporary, JSON.stringify(bundle, null, 2) + '\n')
    fs.renameSync(temporary, output)
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary) }
  return { prompts: prompts.length, media: assets.size, bytes: [...assets.values()].reduce((sum, item) => sum + item.bytes, 0) }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const option = (name) => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
  const input = option('--from')
  if (!input) throw new Error('Usage: node scripts/export-shared-prompts.mjs --from <prompt-library-user.json> [--media-map <local-map.json>]')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const output = path.join(root, 'resources/prompt-library/prompts.json')
  const mapping = option('--media-map')
  const stats = exportSharedPrompts({ input, output, mediaMap: mapping ? JSON.parse(fs.readFileSync(mapping, 'utf8')) : {} })
  console.log(JSON.stringify(stats))
}
