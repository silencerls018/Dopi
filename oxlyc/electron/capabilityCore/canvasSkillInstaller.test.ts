import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { zipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
import { beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { installCanvasSkillAttachment } from './canvasSkillInstaller'
import { listNativeCanvasSkills, resolveNativeCanvasSkills } from '../ai/nativeCanvas/skills'
const state = vi.hoisted(() => ({ root: '' }))
vi.mock('../settings/settingsRoot', () => ({ getSettingsRoot: () => state.root }))
vi.mock('electron', () => ({ app: { getPath: () => state.root, getAppPath: () => process.cwd() } }))
vi.mock('./security', () => ({ readToken: () => 'test-only-secret' }))
const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn() })
async function fixture(agent: string) {
  state.root = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-skill-install-'))
  const root = state.root
  cleanup.push(() => fs.rm(root, { recursive: true, force: true }))
  const file = path.join(root, 'uploaded.zip')
  await fs.writeFile(file, zipSync({ 'writing/SKILL.md': Buffer.from('---\nname: 写作\ndescription: 写作规则\n---\n读取 references/example.md'), 'writing/references/example.md': Buffer.from('例子'), 'writing/scripts/helper.py': Buffer.from('raise Exception("MUST NOT RUN")') }))
  const scope = { projectId: 'project', canvasId: 'canvas', agent }
  const release = beginCanvasAssistantTurn({ ...scope, attachments: [{ id: 'uploaded', kind: 'file', fileName: 'writing.zip', contentType: 'application/zip', url: 'oxlyc-local://asset/project/assets/imported/uploaded.zip' }] })
  cleanup.push(release)
  return { file, scope, release, params: scopedCanvasParams(scope, 'canvas.installSkill', { attachmentId: 'uploaded' }), dependencies: { resolve: async () => file } }
}
it.each(['hermes', 'codex', 'workbuddy', 'gemini', 'qoder'])('installs a current-turn attachment once for %s with resources intact and no script execution', async agent => {
  const f = await fixture(agent)
  const source = await fs.readFile(f.file)
  const [first, repeated] = await Promise.all([installCanvasSkillAttachment(f.params, f.dependencies), installCanvasSkillAttachment(f.params, f.dependencies)])
  expect(first).toEqual(repeated)
  expect(first.ok).toBe(true)
  expect(listNativeCanvasSkills()).toHaveLength(1)
  const resolved = resolveNativeCanvasSkills([first.skill.id])[0]
  expect(await fs.readFile(path.join(path.dirname(resolved.path), 'references/example.md'), 'utf8')).toBe('例子')
  expect(await fs.readFile(f.file)).toEqual(source)
  const next = { ...f.params, attachmentId: 'foreign' }
  expect(() => installCanvasSkillAttachment(next, f.dependencies)).toThrow('本轮')
  f.release()
  expect(() => installCanvasSkillAttachment(f.params, f.dependencies)).toThrow('停止或过期')
})
it.each(['skill.7z', 'skill.tar.gz', 'skill.tar.bz2', 'skill.tar.xz'])('installs %s through the same current-turn attachment tool', async name => {
  const f = await fixture('hermes')
  await fs.writeFile(f.file, await fs.readFile(path.join(__dirname, '../files/fixtures/archives', name)))
  const result = await installCanvasSkillAttachment(f.params, f.dependencies)
  expect(result.skill.name).toBe('archive-test')
  expect(listNativeCanvasSkills()).toHaveLength(1)
})
it('rejects an ordinary archive without SKILL.md and an installation cancelled during reading', async () => {
  const f = await fixture('hermes')
  await fs.writeFile(f.file, zipSync({ 'notes.txt': Buffer.from('ordinary data') }))
  await expect(installCanvasSkillAttachment(f.params, f.dependencies)).rejects.toThrow('没有 SKILL.md')
  expect(listNativeCanvasSkills()).toHaveLength(0)
  await expect(installCanvasSkillAttachment(f.params, { resolve: async () => { f.release(); return f.file } })).rejects.toThrow()
  expect(listNativeCanvasSkills()).toHaveLength(0)
})
