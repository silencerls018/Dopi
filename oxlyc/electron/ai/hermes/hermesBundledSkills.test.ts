import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listHermesBundledSkills, resolveHermesSourceDir, countHermesBundledSkills } from './hermesBundledSkills'

let tmpRoot: string
let originalSourceEnv: string | undefined

beforeEach(() => {
  originalSourceEnv = process.env.OXLYC_HERMES_SOURCE_DIR
  delete process.env.OXLYC_HERMES_SOURCE_DIR
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hermes-bundled-skills-'))
})

afterEach(() => {
  if (originalSourceEnv === undefined) delete process.env.OXLYC_HERMES_SOURCE_DIR
  else process.env.OXLYC_HERMES_SOURCE_DIR = originalSourceEnv
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

function makeHermesRoot(): string {
  const hermesRoot = path.join(tmpRoot, 'Hermes')
  fs.mkdirSync(hermesRoot, { recursive: true })
  // pyproject.toml 用于确认这是 Hermes 源码根。
  fs.writeFileSync(path.join(hermesRoot, 'pyproject.toml'), '')
  const skillsRoot = path.join(hermesRoot, 'skills')
  fs.mkdirSync(skillsRoot, { recursive: true })
  return hermesRoot
}

function makeSkill(category: string, name: string, frontmatter: string): void {
  const dir = path.join(tmpRoot, 'Hermes', 'skills', category, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), frontmatter)
}

describe('resolveHermesSourceDir', () => {
  it('优先使用 OXLYC_HERMES_SOURCE_DIR 环境变量', () => {
    const hermesRoot = makeHermesRoot()
    process.env.OXLYC_HERMES_SOURCE_DIR = hermesRoot
    expect(resolveHermesSourceDir('/some/unrelated/cwd')).toBe(path.normalize(hermesRoot))
  })

  it('cwd 为 bundle 根（Hermes/ 与 oxlyc/ 平级）时能定位', () => {
    makeHermesRoot()
    // 模拟 cwd = bundle 根，即 tmpRoot 本身。
    const cwd = tmpRoot
    expect(resolveHermesSourceDir(cwd)).toBe(path.normalize(path.join(tmpRoot, 'Hermes')))
  })

  it('cwd 为 oxlyc 子目录（Hermes 在上级）时能定位', () => {
    makeHermesRoot()
    const cwd = path.join(tmpRoot, 'oxlyc')
    expect(resolveHermesSourceDir(cwd)).toBe(path.normalize(path.join(tmpRoot, 'Hermes')))
  })

  it('找不到 Hermes 时返回 null', () => {
    expect(resolveHermesSourceDir('/nonexistent/path')).toBeNull()
  })
})

describe('listHermesBundledSkills', () => {
  it('按分类分组返回 skills，并解析 name/description', () => {
    makeHermesRoot()
    makeSkill('research', 'llm-wiki', `---\nname: llm-wiki\ndescription: "Karpathy's LLM Wiki"\n---\n# body`)
    makeSkill('github', 'plan', `---\nname: plan\ndescription: Write a markdown plan\n---\n# body`)

    const groups = listHermesBundledSkills(tmpRoot)
    expect(groups.length).toBe(2)
    const research = groups.find((g) => g.category === 'research')!
    expect(research.skills.length).toBe(1)
    expect(research.skills[0].name).toBe('llm-wiki')
    expect(research.skills[0].description).toContain('Karpathy')
    const github = groups.find((g) => g.category === 'github')!
    expect(github.skills[0].name).toBe('plan')
  })

  it('已收录的 skill 展示中文一句话说明，未收录的回退英文', () => {
    makeHermesRoot()
    // llm-wiki 在中文映射中已收录 → 应展示中文。
    makeSkill('research', 'llm-wiki', `---\nname: llm-wiki\ndescription: "Karpathy's LLM Wiki"\n---\n# body`)
    // 不在映射中的自定义 skill → 回退英文 description。
    makeSkill('github', 'custom-helper', `---\nname: custom-helper\ndescription: Do a custom thing\n---\n# body`)

    const groups = listHermesBundledSkills(tmpRoot)
    const llmWiki = groups.find((g) => g.category === 'research')!.skills[0]
    expect(llmWiki.description).toContain('知识库')
    const custom = groups.find((g) => g.category === 'github')!.skills[0]
    expect(custom.description).toBe('Do a custom thing')
  })

  it('嵌套分类（如 mlops/evaluation/xxx）也能递归扫到', () => {
    makeHermesRoot()
    makeSkill('mlops/evaluation', 'evaluating-llms-harness', `---\nname: eval\ndescription: evaluate llms\n---`)
    const groups = listHermesBundledSkills(tmpRoot)
    const mlops = groups.find((g) => g.category === 'mlops')!
    expect(mlops.skills.length).toBe(1)
    expect(mlops.skills[0].name).toBe('eval')
  })

  it('跳过无 SKILL.md 的目录与 index-cache', () => {
    makeHermesRoot()
    makeSkill('research', 'llm-wiki', `---\nname: llm-wiki\ndescription: wiki\n---`)
    // 空分类目录 + index-cache。
    fs.mkdirSync(path.join(tmpRoot, 'Hermes', 'skills', 'empty-cat'), { recursive: true })
    fs.mkdirSync(path.join(tmpRoot, 'Hermes', 'skills', 'index-cache'), { recursive: true })
    const groups = listHermesBundledSkills(tmpRoot)
    expect(groups.some((g) => g.category === 'empty-cat')).toBe(false)
    expect(groups.some((g) => g.category === 'index-cache')).toBe(false)
  })

  it('找不到 Hermes 源码时返回空数组', () => {
    expect(listHermesBundledSkills('/nonexistent')).toEqual([])
  })
})

describe('countHermesBundledSkills', () => {
  it('统计跨分类总数', () => {
    makeHermesRoot()
    makeSkill('research', 'llm-wiki', '---\nname: llm-wiki\ndescription: wiki\n---')
    makeSkill('github', 'plan', '---\nname: plan\ndescription: plan\n---')
    makeSkill('github', 'issues', '---\nname: issues\ndescription: issues\n---')
    const groups = listHermesBundledSkills(tmpRoot)
    expect(countHermesBundledSkills(groups)).toBe(3)
  })
})
