import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  provisionFilmCrewProfiles,
  provisionStartupCrewProfiles,
  readToolkitSkills,
  readToolkitAlwaysLoad,
  ROLE_WORKFLOW_LEARNING_SKILL,
  type FilmCrewProvisionOptions,
} from './filmCrewProvision'
import { hermesProfileHome } from '../ai/hermes/hermesHome'
import { stripManagedCrewRules } from '../ai/hermes/aiCrewRules'
import { ensureProfilePluginEnabled } from '../ai/hermes/roleProfileConfig'
import { PROJECT_SCOPE_PLUGIN } from '../ai/hermes/projectScopePlugin'
import { parse } from 'yaml'
import { RETIRED_ART_REFERENCES } from './retiredArtReferences'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const TOOLKIT_SOURCE = path.join(REPO_ROOT, 'resources', 'film-crew-profiles-v2', 'profiles')

let tmpRoot: string
let homeDir: string

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-film-crew-'))
  homeDir = path.join(tmpRoot, 'hermes-home')
  fs.mkdirSync(homeDir, { recursive: true })
  process.env.HERMES_HOME = homeDir
})

afterEach(() => {
  delete process.env.HERMES_HOME
  fs.rmSync(tmpRoot, { recursive: true, force: true })
})

function options(): FilmCrewProvisionOptions {
  return { sourceDir: TOOLKIT_SOURCE, homeDir }
}

function snapshotTree(root: string): Record<string, string> {
  const snapshot: Record<string, string> = {}
  const visit = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name)
      const relative = path.relative(root, absolute).replace(/\\/g, '/')
      if (entry.isDirectory()) visit(absolute)
      else if (entry.isFile()) snapshot[relative] = fs.readFileSync(absolute, 'utf8')
    }
  }
  if (fs.existsSync(root)) visit(root)
  return snapshot
}

// 工具包四部门 → 内置角色 profile 名（与 roleProfileStore 内置角色一致；
// 供给落到 profileNameForRole(roleId)，让 UI 能读到）。
const PROFILE_BY_DEPT: Record<string, string> = {
  'film-director': 'film-director',
  cinematographer: 'cinematographer',
  gaffer: 'gaffer',
  'production-designer': 'production-designer',
}

describe('filmCrewProvision 工具包供给（完全照搬，不改内容）', () => {
  it('allows cancellation between departments and completes on the next launch', async () => {
    const controller = new AbortController()
    const pending = provisionStartupCrewProfiles(controller.signal, options())
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    const signal = new AbortController().signal
    expect(await provisionStartupCrewProfiles(signal, options())).toBe(true)
    expect(provisionFilmCrewProfiles(options())).toBe(5)
  })

  it.each([false, true])('retires legacy art references with backups, including native profiles (existing=%s)', existing => {
    if (existing) expect(provisionFilmCrewProfiles(options())).toBe(5)
    const home = hermesProfileHome('production-designer', homeDir)
    const skill = path.join(home, 'skills/production-design')
    fs.mkdirSync(path.join(skill, 'references'), { recursive: true })
    for (const name of RETIRED_ART_REFERENCES) fs.writeFileSync(path.join(skill, 'references', name), `legacy ${name}`)
    if (existing) fs.writeFileSync(path.join(skill, 'SKILL.md'), '# Current custom responsibilities')
    fs.writeFileSync(path.join(home, 'state.db'), 'project history')
    expect(provisionFilmCrewProfiles(options())).toBe(5)
    expect(provisionFilmCrewProfiles(options())).toBe(5)
    for (const name of RETIRED_ART_REFERENCES) expect(fs.existsSync(path.join(skill, 'references', name))).toBe(false)
    const backups = path.join(home, 'backups/retired-art-references-v1')
    const dirs = fs.readdirSync(backups)
    expect(dirs).toHaveLength(1)
    for (const name of RETIRED_ART_REFERENCES) {
      expect(fs.readFileSync(path.join(backups, dirs[0], 'skills/production-design/references', name), 'utf8')).toBe(`legacy ${name}`)
    }
    if (existing) expect(fs.readFileSync(path.join(skill, 'SKILL.md'), 'utf8')).toBe('# Current custom responsibilities')
    expect(fs.readFileSync(path.join(home, 'state.db'), 'utf8')).toBe('project history')
  })
  it('四部门资源随包存在（SOUL + skill 树 + config.yaml）', () => {
    for (const dept of ['film-director', 'cinematographer', 'gaffer', 'production-designer']) {
      const deptDir = path.join(TOOLKIT_SOURCE, dept)
      expect(fs.existsSync(path.join(deptDir, 'SOUL.md')), `${dept} SOUL 缺失`).toBe(true)
      expect(fs.existsSync(path.join(deptDir, 'skills')), `${dept} skills 缺失`).toBe(true)
      expect(fs.existsSync(path.join(deptDir, 'config.yaml')), `${dept} config 缺失`).toBe(true)
    }
  })

  it('把工具包 SOUL 原样供给到对应 Profile（不注入 A2A 铁律、不加守卫规则）', () => {
    const count = provisionFilmCrewProfiles(options())
    expect(count).toBe(5)

    // 导演 Profile（director，内置角色真身）
    const directorHome = hermesProfileHome('film-director', homeDir)
    const soul = fs.readFileSync(path.join(directorHome, 'SOUL.md'), 'utf8')
    // 工具包导演 SOUL 原文。
    expect(soul).toContain('# 导演')
    expect(soul).toContain('区分已知事实、创作建议和待确认事项')
    expect(fs.readFileSync(path.join(directorHome, 'skills', 'film-directing', 'SKILL.md'), 'utf8')).toContain('Hermes 原生协作能力')
    expect(soul).not.toContain('程序组装成品')
    expect(soul).not.toContain('oxlyc-ai-crew-rules:start')
    expect(soul).not.toContain('final-video-prompts/v2')
    expect(soul).not.toContain('final-prompt/v1')
    // 绝不能出现我们此前注入的 A2A「铁律·主动调度」。
    expect(soul).not.toContain('a2a_call')
    expect(soul).not.toContain('铁律·主动调度')
    // 不注入守卫规则。
    expect(soul).not.toContain('只回应影视创作、影视制作和剧组协作相关问题')

    // 美术 Profile（art-director，内置角色真身）——验证「看不到 skill」的根因已修复。
    const artHome = hermesProfileHome('production-designer', homeDir)
    expect(fs.existsSync(path.join(artHome, 'SOUL.md'))).toBe(true)
    expect(fs.existsSync(path.join(artHome, 'skills', 'production-design', 'SKILL.md'))).toBe(true)

    // 编剧的默认人格也有母版，供显式恢复；已有人格仍保留。
    const screenwriterHome = hermesProfileHome('screenwriter', homeDir)
    expect(fs.existsSync(path.join(screenwriterHome, 'skills', 'screenwriting', 'SKILL.md'))).toBe(true)
    expect(fs.readFileSync(path.join(screenwriterHome, 'SOUL.md'), 'utf8').replace(/\r\n/g, '\n')).toBe(
      fs.readFileSync(path.join(TOOLKIT_SOURCE, 'screenwriter', 'SOUL.md'), 'utf8').replace(/\r\n/g, '\n'),
    )
  })

  it('adopts an existing screenwriter without replacing user persona or skill edits', () => {
    const home = hermesProfileHome('screenwriter', homeDir)
    fs.mkdirSync(path.join(home, 'skills', 'screenwriting'), { recursive: true })
    fs.writeFileSync(path.join(home, 'SOUL.md'), '# Edited screenwriter\n')
    fs.writeFileSync(path.join(home, 'skills', 'screenwriting', 'SKILL.md'), '# Edited writing method\n')
    provisionFilmCrewProfiles(options())
    expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toBe('# Edited screenwriter\n')
    expect(fs.readFileSync(path.join(home, 'skills', 'screenwriting', 'SKILL.md'), 'utf8')).toBe('# Edited writing method\n')
  })

  it('保留工具包人格并为每个岗位供给统一 AI 提示词规则', () => {
    provisionFilmCrewProfiles(options())
    for (const dept of ['film-director', 'cinematographer', 'gaffer', 'production-designer']) {
      const profile = PROFILE_BY_DEPT[dept]
      const original = fs.readFileSync(path.join(TOOLKIT_SOURCE, dept, 'SOUL.md'), 'utf8')
      const provisioned = fs.readFileSync(path.join(hermesProfileHome(profile, homeDir), 'SOUL.md'), 'utf8')
      expect(provisioned).toBe(stripManagedCrewRules(original))
    }
  })

  it('把工具包 skill 树（含 references/）原样供给到对应 Profile', () => {
    provisionFilmCrewProfiles(options())

    // 导演 skill 树含 references/ 子目录
    const directingDir = path.join(hermesProfileHome('film-director', homeDir), 'skills', 'film-directing')
    expect(fs.existsSync(path.join(directingDir, 'SKILL.md'))).toBe(true)
    const refs = fs.readdirSync(path.join(directingDir, 'references'))
    expect(refs.length).toBeGreaterThan(0)
    expect(refs).toContain('prompt-template.md')
    expect(refs).not.toContain('cinedance-director-01.md')
    expect(fs.existsSync(path.join(directingDir, 'references', 'workflow.md'))).toBe(true)

    // 旧条件技能已经并入导演主技能，不再供给独立目录。
    const actingDir = path.join(hermesProfileHome('film-director', homeDir), 'skills', 'acting-direction')
    expect(fs.existsSync(actingDir)).toBe(false)
    expect(fs.existsSync(path.join(hermesProfileHome('film-director', homeDir), 'skills', 'tig-blocking-map'))).toBe(false)
    expect(fs.existsSync(path.join(directingDir, 'references', 'handoff-contract.md'))).toBe(true)
    expect(fs.existsSync(path.join(directingDir, 'references', 'handoff-contract.md'))).toBe(true)
    const directorSkills = fs.readdirSync(path.join(hermesProfileHome('film-director', homeDir), 'skills'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(hermesProfileHome('film-director', homeDir), 'skills', entry.name, 'SKILL.md')))
      .map((entry) => entry.name)
    expect(directorSkills).toEqual(['film-directing'])

    // 摄影 / 灯光 / 美术（美术落 art-director）
    expect(fs.existsSync(path.join(hermesProfileHome('cinematographer', homeDir), 'skills', 'cinematography', 'references', 'handoff-contract.md'))).toBe(true)
    expect(fs.existsSync(path.join(hermesProfileHome('gaffer', homeDir), 'skills', 'acting-direction', 'references', 'handoff-contract.md'))).toBe(true)
    for (const name of RETIRED_ART_REFERENCES) {
      expect(fs.existsSync(path.join(hermesProfileHome('production-designer', homeDir), 'skills', 'production-design', 'references', name))).toBe(false)
    }
  })

  it('为非导演角色建立独立工作流学习 skill，导演只保留主技能', () => {
    provisionFilmCrewProfiles(options())
    for (const profile of ['film-director', 'screenwriter', 'cinematographer', 'gaffer', 'production-designer']) {
      const home = hermesProfileHome(profile, homeDir)
      const skillPath = path.join(home, 'skills', ROLE_WORKFLOW_LEARNING_SKILL, 'SKILL.md')
      const usagePath = path.join(home, 'skills', '.usage.json')
      const config = fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')
      if (['film-director', 'cinematographer', 'gaffer'].includes(profile)) {
        expect(fs.existsSync(skillPath)).toBe(false)
        expect(config).not.toContain(`- ${ROLE_WORKFLOW_LEARNING_SKILL}`)
        continue
      }
      const usage = JSON.parse(fs.readFileSync(usagePath, 'utf8'))
      expect(fs.readFileSync(skillPath, 'utf8')).toContain(`name: ${ROLE_WORKFLOW_LEARNING_SKILL}`)
      if (profile !== 'screenwriter') {
        expect(config).not.toContain(`- ${ROLE_WORKFLOW_LEARNING_SKILL}`)
      }
      if (profile === 'cinematographer') {
        expect(config).toContain('reasoning_effort: low')
        expect(config).toContain('max_tokens: 8192')
      } else if (profile === 'screenwriter') {
        expect(config).toContain(`- ${ROLE_WORKFLOW_LEARNING_SKILL}`)
      }
      expect(usage[ROLE_WORKFLOW_LEARNING_SKILL].created_by).toBe('agent')
      expect(usage[ROLE_WORKFLOW_LEARNING_SKILL].pinned).toBe(false)
    }
    const artHome = hermesProfileHome('production-designer', homeDir)
    expect(fs.existsSync(path.join(artHome, 'skills', 'crimson-stage-editorial', 'SKILL.md'))).toBe(true)
    expect(fs.readFileSync(path.join(artHome, 'config.yaml'), 'utf8')).not.toContain('- crimson-stage-editorial')
  })

  it('重复供给不覆盖工作流学习 skill 已沉淀的经验', () => {
    provisionFilmCrewProfiles(options())
    const skillPath = path.join(
      hermesProfileHome('screenwriter', homeDir),
      'skills',
      ROLE_WORKFLOW_LEARNING_SKILL,
      'SKILL.md',
    )
    fs.appendFileSync(skillPath, '\n- learned sentinel\n', 'utf8')
    provisionFilmCrewProfiles(options())
    expect(fs.readFileSync(skillPath, 'utf8')).toContain('- learned sentinel')
  })

  it('岗位提示不再强制 Wiki 执行流程', () => {
    provisionFilmCrewProfiles(options())
    for (const [profile, skillName] of [
      ['film-director', 'film-directing'],
      ['cinematographer', 'cinematography'],
      ['gaffer', 'acting-direction'],
      ['production-designer', 'production-design'],
    ] as const) {
      const home = hermesProfileHome(profile, homeDir)
      const soul = fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')
      const skill = fs.readFileSync(path.join(home, 'skills', skillName, 'SKILL.md'), 'utf8')
      expect(soul).not.toContain('Hermes Wiki')
      expect(skill).not.toContain('## Hermes Wiki')
      expect(skill).not.toContain('开关关闭时不得访问 Wiki')
    }
  })

  it('供给幂等：重复调用后的完整 Profile 文件树逐字一致', () => {
    provisionFilmCrewProfiles(options())
    const directorHome = hermesProfileHome('film-director', homeDir)
    const first = snapshotTree(directorHome)
    provisionFilmCrewProfiles(options())
    expect(snapshotTree(directorHome)).toEqual(first)
    expect(fs.readdirSync(path.join(directorHome, 'skills')).some((name) => name.startsWith('.oxlyc-'))).toBe(false)
  })

  it('迁移后不再覆盖用户修改的人格、技能与原生配置', () => {
    provisionFilmCrewProfiles(options())
    const home = hermesProfileHome('film-director', homeDir)
    const edits = new Map([
      ['SOUL.md', '# My director\n'],
      ['skills/film-directing/SKILL.md', '# My directing skill\n'],
      ['config.yaml', 'model:\n  default: my-native-model\nkanban:\n  auto_decompose: false\n'],
    ])
    for (const [file, content] of edits) fs.writeFileSync(path.join(home, file), content)
    provisionFilmCrewProfiles(options())
    for (const [file, content] of edits) expect(fs.readFileSync(path.join(home, file), 'utf8')).toBe(
      file === 'config.yaml' ? ensureProfilePluginEnabled(content, PROJECT_SCOPE_PLUGIN) : content,
    )
  })

  it('为四部门启用 kanban 工具集', () => {
    provisionFilmCrewProfiles(options())
    for (const dept of ['film-director', 'cinematographer', 'gaffer', 'production-designer']) {
      const profile = PROFILE_BY_DEPT[dept]
      const config = fs.readFileSync(path.join(hermesProfileHome(profile, homeDir), 'config.yaml'), 'utf8')
      expect(config).toMatch(/kanban/)
      expect(config).toMatch(/api_server:\n(?:[ \t]+.*\n)*[ \t]+- oxlyc(?:\n|$)/)
    }
  })

  it('不抢先覆盖 A2A 开关状态：保留既有 a2a 配置，交给后续设置层处理', () => {
    const directorHome = hermesProfileHome('film-director', homeDir)
    fs.mkdirSync(directorHome, { recursive: true })
    fs.writeFileSync(
      path.join(directorHome, 'config.yaml'),
      [
        'platform_toolsets:',
        '  api_server:',
        '    - a2a',
        'a2a_agents:',
        '  - name: cinematographer',
        'platforms:',
        '  a2a:',
        '    enabled: true',
        '',
      ].join('\n'),
      'utf8',
    )

    provisionFilmCrewProfiles(options())
    const config = fs.readFileSync(path.join(directorHome, 'config.yaml'), 'utf8')
    expect(config).toMatch(/^\s{4}- a2a$/m)
    expect(config).toContain('a2a_agents:')
    expect(config).toContain('enabled: true')
    expect(config).toMatch(/^\s{4}- kanban$/m)
    expect(config).toMatch(/^\s{4}- skills$/m)
  })

  it('顶层 toolsets 保留工具包能力并加入只读 wiki', () => {
    provisionFilmCrewProfiles(options())
    // 导演 Profile：顶层 `toolsets:` 应含 kanban + file（与工具包 config.yaml 一致），
    // 这是 tools/kanban_tools.py check_fn 真正读取的键，此前误写进 platform_toolsets 是看板没激活的根因。
    const directorConfig = fs.readFileSync(path.join(hermesProfileHome('film-director', homeDir), 'config.yaml'), 'utf8')
    const topToolsets = directorConfig.match(/^toolsets:[\s\S]*?(?=^\S)/m)?.[0] ?? ''
    expect(topToolsets).toMatch(/^toolsets:$/m)
    expect(topToolsets).toMatch(/^\s*- kanban$/m)
    expect(topToolsets).toMatch(/^\s*- file$/m)
    // API Server 还需显式装载 kanban；只有顶层开关时，工具会在 registry 前被过滤。
    const ptMatch = directorConfig.match(/^platform_toolsets:[\s\S]*?(?=^\S)/m)?.[0] ?? ''
    expect(ptMatch).toContain('- kanban')
    expect(ptMatch).toContain('- skills')
    expect(ptMatch).toContain('- wiki')
    expect(directorConfig).toMatch(/^\s{4}- oxlyc-role-wiki$/m)
    expect(fs.existsSync(path.join(hermesProfileHome('film-director', homeDir), 'plugins', 'oxlyc-role-wiki', '__init__.py'))).toBe(true)
    expect(ptMatch).not.toContain('  cli:')
    // 四部门顶层 toolsets 均含 kanban。
    for (const dept of ['film-director', 'cinematographer', 'gaffer', 'production-designer']) {
      const profile = PROFILE_BY_DEPT[dept]
      const cfg = fs.readFileSync(path.join(hermesProfileHome(profile, homeDir), 'config.yaml'), 'utf8')
      expect(cfg).toMatch(/^toolsets:$/m)
      expect(cfg).toMatch(/^\s*- kanban$/m)
      expect(cfg).toMatch(/^\s*- wiki$/m)
    }
    const artConfig = fs.readFileSync(path.join(hermesProfileHome('production-designer', homeDir), 'config.yaml'), 'utf8')
    expect(artConfig).not.toMatch(/^\s*- mcp-oxlyc$/m)
  })

  it('新导演 Profile 使用 Hermes 原生编排默认值', () => {
    provisionFilmCrewProfiles(options())
    const config = fs.readFileSync(path.join(hermesProfileHome('film-director', homeDir), 'config.yaml'), 'utf8')
    expect(config).not.toContain('orchestrator_profile:')
    expect(config).not.toContain('auto_decompose:')
    expect(config).not.toContain('default_assignee:')
  })

  it('四个岗位通过 Hermes 原生 skills.auto_load 加载自己的主 skill', () => {
    provisionFilmCrewProfiles(options())
    for (const [profile, skill] of [['film-director', 'film-directing'], ['gaffer', 'acting-direction'], ['cinematographer', 'cinematography'], ['production-designer', 'production-design']]) {
      const config = parse(fs.readFileSync(path.join(hermesProfileHome(profile, homeDir), 'config.yaml'), 'utf8'))
      expect(config.skills.auto_load).toEqual([skill])
      expect(config.skills.always_load).toBeUndefined()
      expect(config.agent?.disabled_toolsets).toBeUndefined()
      expect(config.auxiliary?.background_review?.enabled).toBeUndefined()
      expect(config.skills.write_approval).toBeUndefined()
    }
    // 工具包声明的常驻 skill 名可被解析出来。
    expect(readToolkitAlwaysLoad(path.join(TOOLKIT_SOURCE, 'film-director'))).toContain('film-directing')
  })

  it('已完成工作流迁移的岗位只修正旧技能加载字段，并保留后续用户选择', () => {
    const home = hermesProfileHome('film-director', homeDir)
    fs.mkdirSync(path.join(home, 'skills', 'film-directing'), { recursive: true })
    fs.writeFileSync(path.join(home, '.oxlyc-native-crew-workflow-v1'), 'already migrated\n')
    for (const marker of ['.oxlyc-crew-handoff-v1', '.oxlyc-photography-on-demand-v1']) fs.writeFileSync(path.join(home, marker), '{}')
    fs.writeFileSync(path.join(home, 'SOUL.md'), '# User persona\n')
    fs.writeFileSync(path.join(home, 'skills', 'film-directing', 'SKILL.md'), '# User directing knowledge\n')
    const before = 'model:\n  default: user-model\nskills:\n  always_load: [film-directing, private-skill]\n  external_dirs: [/user/skills]\n'
    fs.writeFileSync(path.join(home, 'config.yaml'), before)
    provisionFilmCrewProfiles(options())
    expect(parse(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).skills).toEqual({ auto_load: ['film-directing', 'private-skill'], external_dirs: ['/user/skills'] })
    expect(parse(fs.readFileSync(path.join(home, 'retired-workflow', 'config.before-native-skill-loading.yaml'), 'utf8'))).toMatchObject(parse(before))
    expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toBe('# User persona\n')
    expect(fs.readFileSync(path.join(home, 'skills', 'film-directing', 'SKILL.md'), 'utf8')).toBe('# User directing knowledge\n')
    const optedOut = 'model:\n  default: user-model\nskills:\n  auto_load: []\n'
    fs.writeFileSync(path.join(home, 'config.yaml'), optedOut)
    provisionFilmCrewProfiles(options())
    expect(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')).toBe(ensureProfilePluginEnabled(optedOut, PROJECT_SCOPE_PLUGIN))
  })

  it('导演 Skill 不再限制原生任务工具的参数', () => {
    const skill = fs.readFileSync(
      path.join(TOOLKIT_SOURCE, 'film-director', 'skills', 'film-directing', 'SKILL.md'),
      'utf8',
    )
    expect(skill).not.toContain('部门卡不得传 `skills`')
    expect(skill).toContain('Hermes')
  })

  it('保留 Profile 既有非 A2A 配置（如 skills 工具集）', () => {
    const directorHome = hermesProfileHome('film-director', homeDir)
    fs.mkdirSync(directorHome, { recursive: true })
    fs.writeFileSync(
      path.join(directorHome, 'config.yaml'),
      ['platform_toolsets:', '  api_server:', '    - skills', ''].join('\n'),
      'utf8',
    )
    provisionFilmCrewProfiles(options())
    const config = fs.readFileSync(path.join(directorHome, 'config.yaml'), 'utf8')
    expect(config).toContain('- kanban')
    expect(config).toContain('- skills')
    expect(config).not.toContain('- a2a')
  })

  it('导演 CLI 工具集保留用户原生配置', () => {
    const directorHome = hermesProfileHome('film-director', homeDir)
    fs.mkdirSync(directorHome, { recursive: true })
    fs.writeFileSync(
      path.join(directorHome, 'config.yaml'),
      ['platform_toolsets:', '  cli:', '    - terminal', '    - code_execution', '    - memory', ''].join('\n'),
      'utf8',
    )
    provisionFilmCrewProfiles(options())
    const config = fs.readFileSync(path.join(directorHome, 'config.yaml'), 'utf8')
    const ptMatch = config.match(/^platform_toolsets:[\s\S]*?(?=^\S)/m)?.[0] ?? ''
    expect(ptMatch).toContain('  cli:')
    provisionFilmCrewProfiles(options())
    const secondConfig = fs.readFileSync(path.join(directorHome, 'config.yaml'), 'utf8')
    expect(secondConfig).toBe(config)
    expect(ptMatch).toContain('    - terminal')
    expect(ptMatch).toContain('    - code_execution')
    expect(ptMatch).toContain('    - memory')
  })

  it('把重复的受管顶层块可靠合并为唯一块，并保留 external_dirs 与其它配置', () => {
    const directorHome = hermesProfileHome('film-director', homeDir)
    fs.mkdirSync(directorHome, { recursive: true })
    fs.writeFileSync(
      path.join(directorHome, 'config.yaml'),
      [
        'model:',
        '  provider: custom',
        '  default: preserved-model',
        'skills:',
        '  external_dirs:',
        '    - /existing/native-skills',
        '  custom_flag: true',
        'skills:',
        '  always_load:',
        '    - user-always-load',
        '  external_dirs:',
        '    - /existing/user-skills',
        'platform_toolsets:',
        '  api_server:',
        '    - a2a',
        '  desktop:',
        '    - file',
        'platform_toolsets:',
        '  api_server:',
        '    - skills',
        'toolsets:',
        '  - browser',
        'toolsets:',
        '  - file',
        'kanban:',
        '  max_workers: 2',
        '  auto_decompose: true',
        'kanban:',
        '  user_flag: preserved',
        '',
      ].join('\n'),
      'utf8',
    )

    provisionFilmCrewProfiles(options())
    const config = fs.readFileSync(path.join(directorHome, 'config.yaml'), 'utf8')
    for (const key of ['skills', 'platform_toolsets', 'toolsets', 'kanban']) {
      expect((config.match(new RegExp(`^${key}:`, 'gm')) || []).length, `${key} 必须唯一`).toBe(1)
    }
    expect(config).toContain('- /existing/native-skills')
    expect(config).toContain('- /existing/user-skills')
    expect(config).toContain('- user-always-load')
    expect(config).toContain('- film-directing')
    expect(config).toContain('custom_flag: true')
    expect(config).toContain('provider: custom')
    expect(config).toContain('default: preserved-model')
    expect(config).toContain('max_workers: 2')
    expect(config).toContain('user_flag: preserved')
    // 原生编排选项由用户决定。
    expect(config).toContain('auto_decompose: true')
    expect(config).toMatch(/^\s{4}- a2a$/m)
    expect(config).toContain('  desktop:')
  })

  it('镜像替换受管 skill：删除旧 reference 残留，同时保留用户 skill', () => {
    const directorHome = hermesProfileHome('film-director', homeDir)
    const managed = path.join(directorHome, 'skills', 'film-directing')
    const userSkill = path.join(directorHome, 'skills', 'my-private-skill')
    const retiredActing = path.join(directorHome, 'skills', 'acting-direction')
    const retiredBlocking = path.join(directorHome, 'skills', 'tig-blocking-map')
    const retiredLearning = path.join(directorHome, 'skills', ROLE_WORKFLOW_LEARNING_SKILL)
    fs.mkdirSync(path.join(managed, 'references'), { recursive: true })
    fs.writeFileSync(path.join(managed, 'SKILL.md'), '# stale managed skill\n', 'utf8')
    fs.writeFileSync(path.join(managed, 'references', 'removed-in-new-version.md'), 'stale\n', 'utf8')
    fs.writeFileSync(path.join(managed, 'obsolete-top-level.txt'), 'stale\n', 'utf8')
    fs.mkdirSync(userSkill, { recursive: true })
    fs.writeFileSync(path.join(userSkill, 'SKILL.md'), '# user owned\n', 'utf8')
    fs.mkdirSync(retiredActing, { recursive: true })
    fs.mkdirSync(retiredBlocking, { recursive: true })
    fs.mkdirSync(retiredLearning, { recursive: true })
    fs.writeFileSync(path.join(retiredActing, 'SKILL.md'), '# old acting\n', 'utf8')
    fs.writeFileSync(path.join(retiredBlocking, 'SKILL.md'), '# old blocking\n', 'utf8')
    fs.writeFileSync(path.join(retiredLearning, 'SKILL.md'), '# old learning\n', 'utf8')

    provisionFilmCrewProfiles(options())

    expect(fs.existsSync(path.join(managed, 'references', 'removed-in-new-version.md'))).toBe(false)
    expect(fs.existsSync(path.join(managed, 'obsolete-top-level.txt'))).toBe(false)
    expect(fs.readFileSync(path.join(managed, 'SKILL.md'), 'utf8')).toBe(
      fs.readFileSync(path.join(TOOLKIT_SOURCE, 'film-director', 'skills', 'film-directing', 'SKILL.md'), 'utf8'),
    )
    expect(fs.existsSync(retiredActing)).toBe(false)
    expect(fs.existsSync(retiredBlocking)).toBe(false)
    expect(fs.existsSync(retiredLearning)).toBe(false)
    expect(fs.readFileSync(path.join(userSkill, 'SKILL.md'), 'utf8')).toBe('# user owned\n')
  })

  it('绝不修改 Hermes 根级原生 skills 目录', () => {
    const nativeSkill = path.join(homeDir, 'skills', 'native-example', 'SKILL.md')
    fs.mkdirSync(path.dirname(nativeSkill), { recursive: true })
    fs.writeFileSync(nativeSkill, '# Hermes native sentinel\n', 'utf8')

    provisionFilmCrewProfiles(options())

    expect(fs.readFileSync(nativeSkill, 'utf8')).toBe('# Hermes native sentinel\n')
  })

  it('资源目录缺失时静默返回 0，不抛异常', () => {
    expect(provisionFilmCrewProfiles({ sourceDir: path.join(tmpRoot, 'nope'), homeDir })).toBe(0)
  })

  it('供给后删除 oxlyc-roles 里与工具包重名的 skill，避免 Ambiguous', () => {
    const cineHome = hermesProfileHome('cinematographer', homeDir)
    fs.mkdirSync(path.join(cineHome, 'skills', 'oxlyc-roles', 'cinematography'), { recursive: true })
    fs.writeFileSync(path.join(cineHome, 'skills', 'oxlyc-roles', 'cinematography', 'SKILL.md'), '# duplicate\n', 'utf8')
    provisionFilmCrewProfiles(options())
    expect(fs.existsSync(path.join(cineHome, 'skills', 'cinematography', 'SKILL.md'))).toBe(true)
    expect(fs.existsSync(path.join(cineHome, 'skills', 'oxlyc-roles', 'cinematography', 'SKILL.md'))).toBe(false)
  })
})

describe('readToolkitSkills 读取 references/', () => {
  it('读取带 references/ 子目录的 skill 时还原 references 字段', () => {
    const skills = readToolkitSkills(path.join(TOOLKIT_SOURCE, 'film-director'))
    const directing = skills.find((s) => s.name === 'film-directing.md')
    expect(directing).toBeDefined()
    expect(directing!.references).toBeDefined()
    expect(directing!.references!['prompt-template.md']).toBeTruthy()
    expect(directing!.references!['workflow.md']).toBeTruthy()
  })
})
