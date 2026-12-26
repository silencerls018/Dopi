import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { loadCanvasCreativeSkill } from './canvasCreativeSkills'
import { beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { canvasResourceTools } from './mcpCanvasResources'
import { CANVAS_CREATIVE_SKILLS, canvasCreativeSkillGuidance } from '../shared/canvasCreativeSkills'

const application = vi.hoisted(() => ({ root: '' }))
vi.mock('electron', () => ({ app: { getAppPath: () => application.root } }))
vi.mock('../ai/nativeCanvas/skills', () => ({ resolveNativeCanvasSkills: (ids: string[]) => ids.map(id => ({ id, name: '用户 Skill', path: path.join(application.root, 'user-skill', 'SKILL.md') })) }))

let temporary: string
let release: () => void
let params: Record<string, unknown>

beforeEach(async () => {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-canvas-skill-'))
  application.root = path.join(temporary, 'application')
  for (const skill of CANVAS_CREATIVE_SKILLS) {
    const directory = path.join(application.root, 'resources', 'canvas-creative-skills', skill.name)
    await fs.mkdir(directory, { recursive: true })
    await fs.writeFile(path.join(directory, 'SKILL.md'), `---\nname: ${skill.name}\n---\n# ${skill.title}\n实际测试正文\n`)
  }
  const scope = { projectId: 'skill-project', canvasId: 'canvas' }
  release = beginCanvasAssistantTurn(scope)
  params = scopedCanvasParams(scope, 'canvas.skill', { name: 'scene-reference' })
})

afterEach(async () => {
  release?.()
  vi.restoreAllMocks()
  await fs.rm(temporary, { recursive: true, force: true })
})

it('limits the creative catalog to the four active resources and rejects stale skill names', async () => {
  const names = CANVAS_CREATIVE_SKILLS.map(skill => skill.name)
  expect(names).toEqual(['character-reference', 'scene-reference', 'video-segments', 'storyboard-keyframes'])
  const root = path.resolve('resources/canvas-creative-skills')
  for (const name of ['quick-video-prompts', 'narrative-script']) {
    expect(canvasCreativeSkillGuidance).not.toContain(name)
    await expect(fs.access(path.join(root, name, 'SKILL.md'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(() => canvasResourceTools[0].build({ name })).toThrow('仅接受内置技能名')
    await expect(loadCanvasCreativeSkill({ ...params, name })).rejects.toThrow('未知画布专业技能')
  }
})

it('returns only the named application resource, its title and the exact content hash', async () => {
  for (const skill of CANVAS_CREATIVE_SKILLS) {
    const body = await fs.readFile(path.join(application.root, 'resources', 'canvas-creative-skills', skill.name, 'SKILL.md'))
    expect(await loadCanvasCreativeSkill({ ...params, name: skill.name })).toEqual({
      name: skill.name, title: skill.title, content: body.toString('utf8'), version: crypto.createHash('sha256').update(body).digest('hex'),
    })
  }
})

it('reads only the selected user Skill and its exact package resources during the leased turn', async () => {
  const name = 'user:12345678-1234-1234-1234-123456789abc'
  const directory = path.join(application.root, 'user-skill')
  await fs.mkdir(path.join(directory, 'references'), { recursive: true })
  await fs.writeFile(path.join(directory, 'SKILL.md'), '# 用户 Skill\n读取 references/example.txt')
  await fs.writeFile(path.join(directory, 'references', 'example.txt'), '参考内容')
  await expect(loadCanvasCreativeSkill({ ...params, name })).rejects.toThrow('未被用户选入')
  release()
  const scope = { projectId: 'skill-project', canvasId: 'canvas', skillId: name }
  release = beginCanvasAssistantTurn(scope)
  params = scopedCanvasParams(scope, 'canvas.skill', { name })
  expect(await loadCanvasCreativeSkill(params)).toMatchObject({ name, content: '# 用户 Skill\n读取 references/example.txt', files: expect.arrayContaining(['SKILL.md', 'references/example.txt']) })
  expect(await loadCanvasCreativeSkill({ ...params, resource: 'references/example.txt' })).toMatchObject({ content: '参考内容' })
  await expect(loadCanvasCreativeSkill({ ...params, resource: '../example.txt' })).rejects.toThrow('不存在')
  release()
  release = beginCanvasAssistantTurn({ projectId: scope.projectId, canvasId: scope.canvasId })
  await expect(loadCanvasCreativeSkill(scopedCanvasParams(scope, 'canvas.skill', { name }))).rejects.toThrow('未被用户选入')
})

it('uses the same application-relative path when the application root is an asar path', async () => {
  const packedRoot = path.join(temporary, 'app.asar')
  await fs.rename(application.root, packedRoot)
  application.root = packedRoot
  expect(await loadCanvasCreativeSkill(params)).toMatchObject({ name: 'scene-reference', title: '场景参考' })
})

it('reads a manually selected package entry and its reference through exact Unicode-safe pages', async () => {
  const name = 'user:12345678-1234-1234-1234-123456789abc'
  const scope = { projectId: 'skill-project', canvasId: 'canvas', agent: 'workbuddy', skills: [{ id: name }] }
  const root = path.join(application.root, 'user-skill')
  await fs.mkdir(root)
  release()
  release = beginCanvasAssistantTurn(scope)
  const args = scopedCanvasParams(scope, 'canvas.skill', { name })
  for (const resource of ['SKILL.md', 'notes.txt']) {
    const source = '文'.repeat(15999) + '😀' + resource.repeat(6000)
    await fs.writeFile(path.join(root, resource), source)
    await expect(loadCanvasCreativeSkill({ ...args, resource, offset: 16000 })).rejects.toThrow(/偏移/)
    let text = '', offset: number | undefined = 0
    do {
      const page = await loadCanvasCreativeSkill({ ...args, resource, offset })
      expect(page.content.length).toBeLessThanOrEqual(16000)
      expect(page.complete).toBe(page.nextOffset === undefined)
      if (offset) expect(page.files).toBeUndefined()
      text += page.content
      offset = page.nextOffset
    } while (offset !== undefined)
    expect(text).toBe(source)
    await fs.writeFile(path.join(root, resource), '新' + source)
    await expect(loadCanvasCreativeSkill({ ...args, resource, offset: 15999 })).rejects.toThrow('文件已变化')
    expect((await loadCanvasCreativeSkill({ ...args, resource })).content.startsWith('新')).toBe(true)
  }
})

it('rejects traversal, arbitrary paths and missing leases without reading any skill body', async () => {
  const read = vi.spyOn(fs, 'readFile')
  for (const name of ['../scene-reference', '/etc/passwd', 'C:\\outside\\SKILL.md', 'toString', undefined]) {
    await expect(loadCanvasCreativeSkill({ ...params, name })).rejects.toThrow('未知画布专业技能')
  }
  await expect(loadCanvasCreativeSkill({ ...params, expectedCanvasId: 'other' })).rejects.toThrow('停止或过期')
  release()
  await expect(loadCanvasCreativeSkill(params)).rejects.toThrow('停止或过期')
  expect(read).not.toHaveBeenCalled()
})

it('does not deliver a late body after the turn was cancelled or replaced', async () => {
  const read = fs.readFile.bind(fs)
  vi.spyOn(fs, 'readFile').mockImplementationOnce(async (...args: Parameters<typeof fs.readFile>) => {
    const body = await read(...args)
    release()
    release = beginCanvasAssistantTurn({ projectId: 'skill-project', canvasId: 'canvas' })
    return body
  })
  await expect(loadCanvasCreativeSkill(params)).rejects.toThrow('停止或过期')
})

it('rejects linked skill directories, oversized bodies and missing files', async () => {
  const directory = path.join(application.root, 'resources', 'canvas-creative-skills', 'scene-reference')
  const external = path.join(temporary, 'external')
  await fs.rename(directory, external)
  await fs.symlink(external, directory, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(loadCanvasCreativeSkill(params)).rejects.toThrow('应用内置资源')
  await fs.unlink(directory)
  await fs.rename(external, directory)
  await fs.writeFile(path.join(directory, 'SKILL.md'), 'x'.repeat(64 * 1024 + 1))
  await expect(loadCanvasCreativeSkill(params)).rejects.toThrow('文件无效')
  await fs.unlink(path.join(directory, 'SKILL.md'))
  await expect(loadCanvasCreativeSkill(params)).rejects.toThrow()
})
