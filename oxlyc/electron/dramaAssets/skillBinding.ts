import { createHash } from 'node:crypto'
import path from 'node:path'
import { readInstalledNativeSkillPackage, resolveNativeCanvasSkills } from '../ai/nativeCanvas/skills'
import { readSkillDirectory, type NativeSkillFile } from '../ai/nativeCanvas/skillPackage'
import { CANVAS_ATTACHMENT_LIMIT, type CanvasAssistantAttachment } from '../shared/canvasAttachments'
import { bundledDramaSkillId, type DramaPromptSkill, type DramaSkillInfo } from '../shared/dramaSkill'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { saveDramaImage } from './libraryStore'
import { bundledOriginalSkillPath, getOriginalSkillInfo } from './originalSkill'
import { isDirectoryWritingSkill, readDirectoryWritingSkill } from './writingDirectory'
import { readBoundWritingSkillPackage } from '../ai/nativeCanvas/boundWritingSkills'
import { validateSkillRelativePath } from '../ai/nativeCanvas/skillFiles'
import type { WritingSkillResource } from '../shared/dramaSkill'

type Project = { root: string; projectId: string }

// Projects can keep their imported 1.7.1 package and its custom writing materials after a bundled update.
const previousCoreFingerprints = new Set([
  'ab1d4a97c9eda422616fc9250e4b51f6d546385cf0f0b05c6a03513e658b19eb',
  'c1f0be627d9619e77cfbc6a96ec47d894e6e124a4c63541c32d4c86bf5daa4e0',
  'f6640da648071af1c076dea9bd027c9641e092f44adcf92128bf7c6d14447a6d',
])

function ordered(files: NativeSkillFile[]) {
  return files.sort((a, b) => Buffer.from(a.relativePath).compare(Buffer.from(b.relativePath)))
}

function fingerprint(files: NativeSkillFile[]) {
  const hash = createHash('sha256')
  for (const file of files) {
    hash.update(file.relativePath).update('\0').update(createHash('sha256').update(file.bytes).digest('hex')).update('\0')
  }
  return hash.digest('hex')
}

function readWritingMaterials(files: NativeSkillFile[], project?: Project) {
  const attachments: CanvasAssistantAttachment[] = []
  const sections: string[] = []
  for (const { relativePath, bytes } of files) {
    const mime = sniffMediaContentType(bytes.subarray(0, 1024))
    if (mime?.startsWith('image/')) {
      if (!project) throw new Error('读取提示词参考图需要先打开项目：' + relativePath)
      if (attachments.length >= CANVAS_ATTACHMENT_LIMIT) throw new Error('该 Skill 的参考图超过单次附件上限：' + CANVAS_ATTACHMENT_LIMIT)
      try {
        const image = saveDramaImage(project.root, project.projectId, relativePath, Buffer.from(bytes))
        attachments.push({ id: 'drama-reference-' + (attachments.length + 1), kind: 'image', url: image.url,
          fileName: relativePath, contentType: mime, sizeBytes: bytes.byteLength })
      } catch (error) { throw new Error(relativePath + '：' + (error instanceof Error ? error.message : String(error)), { cause: error }) }
      sections.push(relativePath + '（随本次写词提供的参考图 ' + attachments.length + '）')
    } else {
      try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        if (text.includes('\0') || mime === 'application/pdf') throw new Error()
        sections.push(relativePath + '\n' + text)
      } catch { throw new Error('无法读取写词材料，请将这个文件转为 UTF-8 文本或支持的参考图：' + relativePath) }
    }
  }
  return { rules: sections.join('\n\n'), ...(attachments.length ? { attachments } : {}) }
}

export function readWritingSkillPackage(id: string) {
  const pkg = isDirectoryWritingSkill(id) ? readDirectoryWritingSkill(id) : readInstalledNativeSkillPackage(id).pkg
  if (pkg.name === 'drama-master-table') throw new Error('请选择用于编写资产提示词的 Skill')
  return pkg
}

export function readWritingSkillResource(id: string, requested: string, project: Project): WritingSkillResource {
  if (typeof requested !== 'string' || !requested || requested.length > 240 || /[\\:]/.test(requested) || requested.includes('\0') || path.posix.isAbsolute(requested)) {
    throw new Error('请使用相对于 Skill 根目录的文件路径。')
  }
  const normalized = path.posix.normalize(requested).replace(/\/$/, '')
  const key = normalized === '.' ? '' : validateSkillRelativePath(normalized)
  const { files } = readBoundWritingSkillPackage(id)
  const file = files.find(item => item.relativePath === key)
  if (!file) {
    const prefix = key ? key + '/' : ''
    const entries = files.filter(item => item.relativePath.startsWith(prefix)).map(item => {
      const [, name] = /^([^/]+\/?)/.exec(item.relativePath.slice(prefix.length))!
      return name
    })
    if (!entries.length) throw new Error('Skill 中没有这个资源：' + requested)
    return { path: key || '.', entries: [...new Set(entries)].sort() }
  }
  if (sniffMediaContentType(file.bytes.subarray(0, 1024))?.startsWith('image/')) {
    return { path: key, attachment: readWritingMaterials([file], project).attachments![0] }
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(file.bytes)
    if (text.includes('\0') || sniffMediaContentType(file.bytes.subarray(0, 1024)) === 'application/pdf') throw new Error()
    return { path: key, text }
  } catch { throw new Error('当前文本连接无法读取此资源类型，请换用支持该文件的智能体：' + key) }
}

function legacyWritingFiles(files: NativeSkillFile[]) {
  return ordered(files.filter(file =>
    !/^(?:agents|scripts|\.git)\//i.test(file.relativePath) &&
    !/^(?:license|licence|changelog)(?:\.[^/]*)?$/i.test(file.relativePath)))
}

export function legacyWritingFingerprint(files: NativeSkillFile[]) {
  return fingerprint(legacyWritingFiles(files))
}

export function resolveDramaPromptSkill(id: string, project?: Project): DramaPromptSkill {
  const pkg = readWritingSkillPackage(id)
  const files = legacyWritingFiles(pkg.files)
  return { name: pkg.name, fingerprint: fingerprint(files), ...readWritingMaterials(files, project) }
}

export async function resolveDramaSkill(id: string, readPromptMaterials = true, project?: Project): Promise<DramaSkillInfo> {
  const original = await getOriginalSkillInfo()
  if (id === bundledDramaSkillId) return original
  if (typeof id !== 'string' || !id.startsWith('user:')) throw new Error('请选择全场次总表 Skill')
  const [entry] = resolveNativeCanvasSkills([id])
  if (entry.name !== 'drama-master-table') throw new Error('这个 Skill 无法生成全场次总表工作稿')
  const files = readSkillDirectory(path.dirname(entry.path))
  const expected = readSkillDirectory(path.dirname(bundledOriginalSkillPath()))
  const installed = new Map(files.map(file => [file.relativePath, file.bytes]))
  const core = (name: string) => name === 'SKILL.md' || /^(references|scripts)\//.test(name) || /^assets\/reader\./.test(name)
  const mismatch = expected.filter(f => core(f.relativePath)).find(file => {
    const bytes = installed.get(file.relativePath)
    return !bytes || !Buffer.from(bytes).equals(file.bytes)
  })
  if (mismatch && !previousCoreFingerprints.has(fingerprint(ordered(files.filter(f => core(f.relativePath))))))
    throw new Error('所选包与支持的原版 ' + original.version + ' 不匹配：' + mismatch.relativePath)
  const rules = ordered(files.filter(f => f.relativePath.startsWith('prompt-skill/')).map(file =>
    ({ ...file, relativePath: file.relativePath.slice('prompt-skill/'.length) })))
  if (!rules.length) return original
  const packageFingerprint = fingerprint(rules)
  const named = rules.map(file => ({ ...file, relativePath: 'prompt-skill/' + file.relativePath }))
  const { rules: packagePrompt, attachments } = readWritingMaterials(readPromptMaterials ? named : [], project)
  return { ...original, sha256: createHash('sha256').update(original.sha256).update(packageFingerprint).digest('hex'),
    packageFingerprint, packagePrompt, ...(attachments && { promptAttachments: attachments }), promptSource: named.map(f => f.relativePath).join('、') }
}
