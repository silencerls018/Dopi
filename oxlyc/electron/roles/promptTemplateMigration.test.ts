import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { migrateCreativeOnlyWorkflowDefaults } from './creativeOnlyWorkflowMigration'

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
  it('upgrades a recognized baseline after the transport migration, backs it up, and preserves soul and memories', () => {
    const f = fixture()
    migrateCreativeOnlyWorkflowDefaults(f.source, 'cinematographer', f.home, true)
    expect(fs.readFileSync(path.join(f.home, f.relative), 'utf8')).toBe(f.after)
    const receipt = JSON.parse(fs.readFileSync(path.join(f.home, '.oxlyc-prompt-template-v2'), 'utf8'))
    expect(receipt.updated).toEqual([f.relative])
    expect(fs.readFileSync(path.join(receipt.backup, f.relative), 'utf8')).toBe(f.before)
    expect(fs.readFileSync(path.join(f.home, 'SOUL.md'), 'utf8')).toBe('保留审美倾向')
    expect(fs.readFileSync(path.join(f.home, 'memories/MEMORY.md'), 'utf8')).toBe('保留创作经验')
    expect(fs.readFileSync(path.join(f.home, 'memories/USER.md'), 'utf8')).toBe('保留用户偏好')
    fs.appendFileSync(path.join(f.home, f.relative), '用户继续修改')
    migrateCreativeOnlyWorkflowDefaults(f.source, 'cinematographer', f.home, true)
    expect(fs.readFileSync(path.join(f.home, f.relative), 'utf8')).toBe(f.after + '用户继续修改')
  })
  it('does not replace unknown custom creative content using the transport-section shortcut', () => {
    const f = fixture(), custom = '# 私人摄影\n## 原生协作与程序交付\n自定义内容\n'
    fs.writeFileSync(path.join(f.home, f.relative), custom)
    migrateCreativeOnlyWorkflowDefaults(f.source, 'cinematographer', f.home, true)
    expect(fs.readFileSync(path.join(f.home, f.relative), 'utf8')).toBe(custom)
    expect(JSON.parse(fs.readFileSync(path.join(f.home, '.oxlyc-prompt-template-v2'), 'utf8')).preserved).toEqual([f.relative])
  })
  it('rejects soul or memory paths even if a malformed manifest lists them', () => {
    const f = fixture()
    fs.writeFileSync(f.manifest, JSON.stringify([{ profile: 'cinematographer', path: 'SOUL.md', previousSha256: [] }]))
    expect(() => migrateCreativeOnlyWorkflowDefaults(f.source, 'cinematographer', f.home, true)).toThrow('Invalid creative-only')
    expect(fs.readFileSync(path.join(f.home, 'SOUL.md'), 'utf8')).toBe('保留审美倾向')
  })
})
