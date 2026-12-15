import path from 'node:path'
import { sanitizePromptPathSegment } from '../kanban/promptMarkdown'

export function dramaImageFileStem(displayName: string) {
  // Leave room for a collision suffix on filesystems limiting a component to 255 UTF-8 bytes.
  return sanitizePromptPathSegment(displayName.trim().replace(/\.(?:png|jpe?g|webp|gif|avif|bmp)$/i, ''), '资产图', 54)
}

export function dramaImageFilename(key: string, stem: string, index: number) {
  const fingerprint = path.basename(key).slice(0, 8)
  const suffix = index === 0 ? '' : index === 1 ? ' - ' + fingerprint : ' - ' + fingerprint + ' (' + index + ')'
  return stem + suffix + path.extname(key)
}

export function isBackupImageFilename(name: string) {
  const ext = path.extname(name)
  const stem = name.slice(0, -ext.length)
  return /^\.(png|jpg|gif|webp|avif|bmp)$/.test(ext) && Buffer.byteLength(name) <= 255 &&
    !!stem && sanitizePromptPathSegment(stem, '', 255) === stem
}
