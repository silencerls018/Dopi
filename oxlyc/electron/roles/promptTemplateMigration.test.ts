import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateCreativeOnlyWorkflowDefaults, migrateShotContinuityDefaults } from './creativeOnlyWorkflowMigration'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })
const hash = (body: string) => createHash('sha256').update(body.replace(/\r\n/g, '\n')).digest('hex')
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-template-migration-')); roots.push(root)
  const source = path.join(root, 'bundle/profiles'), home = path.join(root, 'profile')
  const relative = 'skills/cinematography/SKILL.md', before = '# 摄影\r\n旧模板。\r\n', after = '# 摄影\n独立起幅；台词只在表演。\n'
  for (const file of [path.join(source, 'cinematographer', relative), path.join(home, relative)]) fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(path.join(home, relative), before)
  fs.writeFileSync(path.join(source, 'cinematographer', relative), after)
  fs.mkdirSync(path.join(home, 'memories'))
  fs.writeFileSync(path.join(home, 'SOUL.md'), '保留审美倾向')
  fs.writeFileSync(path.join(home, 'memories/MEMORY.md'), '保留创作经验')
  fs.writeFileSync(path.join(home, 'memories/USER.md'), '保留用户偏好')
  fs.writeFileSync(path.join(home, '.oxlyc-creative-only-workflow-v1'), '{}')
  const manifest = path.join(source, '../prompt-template-v2-migration.json')
  fs.writeFileSync(manifest, JSON.stringify([{ profile: 'cinematographer', path: relative, previousSha256: [hash(before)] }]))
  return { source, home, relative, before, after, manifest }
}

describe('standalone prompt template migration', () => {
  it.each(['第一部分：基础设定与本段起始状态', '第一部分：本段设定'])('updates the older spatial table with heading %s even after a previous migration', heading => {
    const f = fixture()
    const source = f.source
    const file = 'skills/cinematography/references/prompt-template-body.md'
    const target = path.join(f.home, file)
    const current = '第一部分：本段设定\n机位与角度\n'
    const previous = heading + '\n机位与角度\n空间衔接对照\n'
    const bundled = path.join(source, 'cinematographer', file)
    fs.mkdirSync(path.dirname(bundled), {recursive:true})
    fs.writeFileSync(bundled, current)
    fs.writeFileSync(path.join(source, '../shot-continuity-presentation-v2-migration.json'),
      JSON.stringify([{ profile: 'cinematographer', path: file, previousSha256: [hash(previous)] }]))
    fs.mkdirSync(path.dirname(target), {recursive:true})
    fs.writeFileSync(target, previous)
    fs.writeFileSync(path.join(f.home, '.oxlyc-shot-continuity-v1'), '{}')
    fs.writeFileSync(path.join(f.home, '.oxlyc-shot-continuity-heading'), '{}')
    migrateShotContinuityDefaults(source, 'cinematographer', f.home)
    expect(fs.readFileSync(target, 'utf8')).toBe(current)
    const receipt = JSON.parse(fs.readFileSync(path.join(f.home, '.oxlyc-shot-continuity-presentation-v2'), 'utf8'))
    expect(receipt.updated).toEqual([file])
    expect(fs.readFileSync(path.join(receipt.backup, file), 'utf8')).toBe(previous)
  })
  it.each([
    ['shot-continuity-presentation-v2', 'crew-compact-presentation-v4'],
    ['crew-compact-presentation-v4', 'crew-concise-presentation-v5'],
    ['crew-concise-presentation-v5', 'crew-shot-performance-v5'],
    ['crew-shot-performance-v5', 'crew-reaction-shots-v1'],
    ['crew-reaction-shots-v1', 'crew-camera-batches-v1'],
  ])('after %s installs %s while preserving local edits', (previousStage, nextStage) => {
    const f = fixture()
    const oldSection = 'skills/cinematography/references/prompt-template-body.md'
    const target = path.join(f.home, oldSection)
    const original = '用户自己的列名'
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, original)
    const manifest = [f.relative, oldSection].map(relative => ({
      profile: 'cinematographer', path: relative, previousSha256: [hash(f.before)],
    }))
    fs.mkdirSync(path.dirname(path.join(f.source, 'cinematographer', oldSection)), { recursive: true })
    fs.writeFileSync(path.join(f.source, 'cinematographer', oldSection), f.after)
    fs.writeFileSync(path.join(f.source, `../${nextStage}-migration.json`), JSON.stringify(manifest))
    fs.writeFileSync(path.join(f.home, `.oxlyc-${previousStage}`), '{}')
    migrateShotContinuityDefaults(f.source, 'cinematographer', f.home)
    const receipt = JSON.parse(fs.readFileSync(path.join(f.home, `.oxlyc-${nextStage}`), 'utf8'))
    expect(receipt.updated).toEqual([f.relative])
    expect(receipt.preserved).toEqual([oldSection])
    expect(fs.readFileSync(path.join(f.home, f.relative), 'utf8')).toBe(f.after)
    expect(fs.readFileSync(path.join(receipt.backup, f.relative), 'utf8')).toBe(f.before)
    expect(fs.readFileSync(target, 'utf8')).toBe(original)
  })
  it('preserves deleted and linked references when upgrading reaction coverage', () => {
    const f = fixture()
    const reference = 'skills/cinematography/references/camera-style.md'
    const file = path.join(f.home, reference)
    const source = path.join(f.source, 'cinematographer', reference)
    fs.mkdirSync(path.dirname(source), { recursive: true })
    fs.writeFileSync(source, f.after)
    const stage = 'crew-reaction-shots-v1'
    fs.writeFileSync(path.join(f.source, `../${stage}-migration.json`), JSON.stringify([
      { profile: 'cinematographer', path: reference, previousSha256: [hash(f.before)] },
    ]))
    const run = () => migrateShotContinuityDefaults(f.source, 'cinematographer', f.home)
    run()
    expect(fs.existsSync(file)).toBe(false)
    const marker = path.join(f.home, `.oxlyc-${stage}`)
    expect(JSON.parse(fs.readFileSync(marker, 'utf8')).preserved).toEqual([reference])
    fs.unlinkSync(marker)
    const external = path.join(f.home, 'external')
    fs.mkdirSync(external)
    fs.writeFileSync(path.join(external, 'camera-style.md'), f.before)
    fs.symlinkSync(external, path.dirname(file), process.platform === 'win32' ? 'junction' : 'dir')
    run()
    expect(JSON.parse(fs.readFileSync(marker, 'utf8')).preserved).toEqual([reference])
    expect(fs.readFileSync(file, 'utf8')).toBe(f.before)
  })
  it('upgrades only known local copies after v2 and leaves external-only skills external', () => {
    const f = fixture()
    fs.renameSync(f.manifest, path.join(f.source, '../shot-continuity-v1-migration.json'))
    fs.writeFileSync(path.join(f.home, '.oxlyc-prompt-template-v2'), '{}')
    const run = () => migrateCreativeOnlyWorkflowDefaults(f.source, 'cinematographer', f.home, 'shot-continuity-v1')
    fs.unlinkSync(path.join(f.home, f.relative))
    run()
    expect(fs.existsSync(path.join(f.home, f.relative))).toBe(false)
    fs.writeFileSync(path.join(f.home, f.relative), f.before)
    run()
    expect(fs.readFileSync(path.join(f.home, f.relative), 'utf8')).toBe(f.after)
    expect(JSON.parse(fs.readFileSync(path.join(f.home, '.oxlyc-shot-continuity-v1'), 'utf8')).updated).toEqual([f.relative])
    fs.appendFileSync(path.join(f.home, f.relative), '项目自定义')
    run()
    expect(fs.readFileSync(path.join(f.home, f.relative), 'utf8')).toBe(f.after + '项目自定义')
  })
  it('upgrades a recognized baseline after the transport migration, backs it up, and preserves soul and memories', () => {
    const f = fixture()
    migrateCreativeOnlyWorkflowDefaults(f.source, 'cinematographer', f.home, 'prompt-template-v2')
    expect(fs.readFileSync(path.join(f.home, f.relative), 'utf8')).toBe(f.after)
    const receipt = JSON.parse(fs.readFileSync(path.join(f.home, '.oxlyc-prompt-template-v2'), 'utf8'))
    expect(receipt.updated).toEqual([f.relative])
    expect(fs.readFileSync(path.join(receipt.backup, f.relative), 'utf8')).toBe(f.before)
    expect(fs.readFileSync(path.join(f.home, 'SOUL.md'), 'utf8')).toBe('保留审美倾向')
    expect(fs.readFileSync(path.join(f.home, 'memories/MEMORY.md'), 'utf8')).toBe('保留创作经验')
    expect(fs.readFileSync(path.join(f.home, 'memories/USER.md'), 'utf8')).toBe('保留用户偏好')
    fs.appendFileSync(path.join(f.home, f.relative), '用户继续修改')
    migrateCreativeOnlyWorkflowDefaults(f.source, 'cinematographer', f.home, 'prompt-template-v2')
    expect(fs.readFileSync(path.join(f.home, f.relative), 'utf8')).toBe(f.after + '用户继续修改')
  })
  it('does not replace unknown custom creative content using the transport-section shortcut', () => {
    const f = fixture(), custom = '# 私人摄影\n## 原生协作与程序交付\n自定义内容\n'
    fs.writeFileSync(path.join(f.home, f.relative), custom)
    migrateCreativeOnlyWorkflowDefaults(f.source, 'cinematographer', f.home, 'prompt-template-v2')
    expect(fs.readFileSync(path.join(f.home, f.relative), 'utf8')).toBe(custom)
    expect(JSON.parse(fs.readFileSync(path.join(f.home, '.oxlyc-prompt-template-v2'), 'utf8')).preserved).toEqual([f.relative])
  })
  it('rejects soul or memory paths even if a malformed manifest lists them', () => {
    const f = fixture()
    fs.writeFileSync(f.manifest, JSON.stringify([{ profile: 'cinematographer', path: 'SOUL.md', previousSha256: [] }]))
    expect(() => migrateCreativeOnlyWorkflowDefaults(f.source, 'cinematographer', f.home, 'prompt-template-v2')).toThrow('Invalid creative-only')
    expect(fs.readFileSync(path.join(f.home, 'SOUL.md'), 'utf8')).toBe('保留审美倾向')
  })
})
