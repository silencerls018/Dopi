import fs from 'node:fs'
import path from 'node:path'
import { zipSync, type Zippable } from 'fflate'
import { CANVAS_ATTACHMENT_FILE_MAX_BYTES } from '../../shared/canvasAttachments'
import { readSkillDirectory, skillPackageFromFiles } from './skillPackage'

// Called in a worker. Do not walk an ordinary folder looking for a Skill:
// a course bundle can contain unrelated documents alongside the actual Skill.
export function packSkillFolder(directory: string) {
  if (!path.isAbsolute(directory) || !fs.lstatSync(directory).isDirectory()) throw new Error('请拖入原始 Skill 文件夹，不能使用链接。')
  const entry = fs.lstatSync(path.join(directory, 'SKILL.md'), { throwIfNoEntry: false })
  if (!entry?.isFile()) throw new Error('请拖入直接包含 SKILL.md 的文件夹。普通文件夹请先压缩为 ZIP。')
  const files = readSkillDirectory(directory, { forAttachment: true })
  // Use the same manifest, name, encoding and single-root rules as chat installation.
  skillPackageFromFiles(files, path.basename(directory))
  const contents: Zippable = Object.create(null)
  for (const file of files) {
    if (file.relativePath === '__proto__') throw new Error('Skill 包含不受支持的文件名。')
    contents[file.relativePath] = file.executable
      ? [file.bytes, { os: 3, attrs: 0o100755 << 16 }]
      : file.bytes
  }
  const bytes = zipSync(contents, { level: 6 })
  if (bytes.byteLength > CANVAS_ATTACHMENT_FILE_MAX_BYTES) throw new Error('打包后超过 30 MB，请精简 Skill 文件夹后再试。')
  return { bytes, count: files.length }
}
