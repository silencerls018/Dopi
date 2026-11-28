import fs from 'node:fs'
import path from 'node:path'
import { stripManagedCrewRules } from './aiCrewRules'

/** 写 SOUL.md（Profile 身份槽）。 */
export function writeSoul(home: string, soul: string): void {
  const file = path.join(home, 'SOUL.md')
  const content = soul.trim() || `# Role\n\nYou are a member of this film crew.\n`
  fs.writeFileSync(file, stripManagedCrewRules(content), 'utf8')
}

/**
 * 补齐 Hermes 原生持久记忆文件。只创建缺失文件，绝不覆盖角色已积累的内容。
 * 空文件是合法初始状态；Hermes 会在后续会话中通过 memory 工具按需写入。
 */
export function ensureMemoryFiles(home: string): void {
  const dir = path.join(home, 'memories')
  fs.mkdirSync(dir, { recursive: true })
  for (const name of ['MEMORY.md', 'USER.md']) {
    const file = path.join(dir, name)
    if (!fs.existsSync(file)) fs.writeFileSync(file, '', 'utf8')
  }
}

/** 写 memories/MEMORY.md（角色长期记忆），避免每次覆盖已有记忆。 */
export function writeMemory(home: string, text: string): void {
  const dir = path.join(home, 'memories')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, 'MEMORY.md')
  const content = text.trim()
  if (!content) return
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  // 只在项目记忆变化时追加/重建：用「oxlyc 项目记忆」作为章节追加，保留历史。
  if (!existing.includes(content)) {
    const next = existing.trim()
      ? `${existing}\n\n## 项目事实（oxlyc 同步 ${new Date().toISOString().slice(0, 10)}）\n${content}\n`
      : `# 角色记忆\n\n## 项目事实（oxlyc 同步 ${new Date().toISOString().slice(0, 10)}）\n${content}\n`
    fs.writeFileSync(file, next, 'utf8')
  }
}

/**
 * 初始化共享知识库的 llm-wiki 骨架（SCHEMA.md / index.md / log.md / 各层目录）。
 * 共享知识库是单一根（`${HERMES_HOME}/wiki`），各角色作为其中的子目录存在。
 */
export function ensureSharedWikiRoot(roleWikiRoot: string): void {
  fs.mkdirSync(roleWikiRoot, { recursive: true })
  fs.mkdirSync(path.join(roleWikiRoot, 'entities'), { recursive: true })
  fs.mkdirSync(path.join(roleWikiRoot, 'concepts'), { recursive: true })
  fs.mkdirSync(path.join(roleWikiRoot, 'comparisons'), { recursive: true })
  fs.mkdirSync(path.join(roleWikiRoot, 'raw'), { recursive: true })
  fs.mkdirSync(path.join(roleWikiRoot, 'queries'), { recursive: true })
  fs.mkdirSync(path.join(roleWikiRoot, 'roles'), { recursive: true })
  const today = new Date().toISOString().slice(0, 10)

  // SCHEMA.md（领域与约定，llm-wiki 技能要求）
  const schemaPath = path.join(roleWikiRoot, 'SCHEMA.md')
  if (!fs.existsSync(schemaPath)) {
    fs.writeFileSync(
      schemaPath,
      [
        '# Wiki Schema',
        '',
        '## Domain',
        '影视项目角色知识库：由 Hermes llm-wiki 技能统一维护，各 Hermes Profile 角色在共享知识库内的对应子目录（roles/<roleId>/）中读写属于自己的知识。',
        '',
        '## Conventions',
        '- 文件命名：小写、连字符（如 `knowledge-1.md`）。',
        '- 每个页面必须有 YAML frontmatter（title/created/updated/type/tags）。',
        '- 每个新页面必须登记到 `index.md` 并追加到 `log.md`。',
        '- 标签取自本文档 taxonomy，新增前先登记。',
        '- 各角色知识位于 `roles/<roleId>/` 子目录，互不串扰。',
        '',
        '## Tag Taxonomy',
        '- 角色知识: role-knowledge',
        '',
        '## Page Thresholds',
        '- 一条 Dopi 角色专属知识条目 = 一个 concept 页面。',
      ].join('\n'),
      'utf8',
    )
  }

  // log.md（追加型操作日志，llm-wiki 技能要求）
  const logPath = path.join(roleWikiRoot, 'log.md')
  const existingLog = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
  if (!existingLog.trim()) {
    fs.writeFileSync(logPath, `# Wiki Log\n\n> Chronological record of all wiki actions. Append-only.\n\n## [${today}] create | Wiki initialized\n- Domain: 影视项目角色知识\n- Shared knowledge base with per-role folders under roles/\n`)
  }

  // index.md：共享知识库内容目录。
  const indexPath = path.join(roleWikiRoot, 'index.md')
  if (!fs.existsSync(indexPath)) {
    fs.writeFileSync(indexPath, `# Wiki Index\n\n> Content catalog. Every wiki page listed under its type with a one-line summary.\n> Read this first to find relevant pages for any query.\n> Last updated: ${today} | Total pages: 0\n\n## Concepts\n\n## Entities\n\n## Comparisons\n\n## Queries\n\n## Roles\n- 各角色知识见 roles/<roleId>/ 子目录。\n`)
  }
}

/**
 * 初始化某角色在共享知识库内的子目录。
 *
 * 这里只补缺失的骨架，绝不重建 index.md，也不把项目专属知识写进全局角色 Wiki。
 * 目录和内容页由 Wiki 整理流程维护；项目专属知识在每轮会话中按 projectId 动态注入。
 */
export function ensureRoleWiki(roleWikiDir: string, roleName: string): void {
  fs.mkdirSync(roleWikiDir, { recursive: true })
  fs.mkdirSync(path.join(roleWikiDir, 'entities'), { recursive: true })
  fs.mkdirSync(path.join(roleWikiDir, 'concepts'), { recursive: true })
  fs.mkdirSync(path.join(roleWikiDir, 'comparisons'), { recursive: true })
  fs.mkdirSync(path.join(roleWikiDir, 'raw'), { recursive: true })
  fs.mkdirSync(path.join(roleWikiDir, 'queries'), { recursive: true })
  const today = new Date().toISOString().slice(0, 10)

  // SCHEMA.md（领域与约定，llm-wiki 技能要求）
  const schemaPath = path.join(roleWikiDir, 'SCHEMA.md')
  if (!fs.existsSync(schemaPath)) {
    fs.writeFileSync(
      schemaPath,
      [
        '# Wiki Schema',
        '',
        '## Domain',
        `${roleName} 角色知识：本子目录属于共享知识库 roles/ 下的一个角色，仅供本角色工作读取。`,
        '',
        '## Conventions',
        '- 文件命名：小写、连字符（如 `knowledge-1.md`）。',
        '- 每个页面必须有 YAML frontmatter（title/created/updated/type/tags）。',
        '- 每个新页面必须登记到 `index.md` 并追加到 `log.md`。',
        '- 标签取自本文档 taxonomy，新增前先登记。',
        '',
        '## Tag Taxonomy',
        '- 角色知识: role-knowledge',
        '',
        '## Page Thresholds',
        '- 一条 Dopi 角色专属知识条目 = 一个 concept 页面。',
      ].join('\n'),
      'utf8',
    )
  }

  // log.md（追加型操作日志，llm-wiki 技能要求）
  const logPath = path.join(roleWikiDir, 'log.md')
  const existingLog = fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : ''
  if (!existingLog.trim()) {
    fs.writeFileSync(logPath, `# Wiki Log\n\n> Chronological record of all wiki actions. Append-only.\n\n## [${today}] create | Role wiki initialized\n- Role: ${roleName}\n- Structure created with SCHEMA.md, index.md, log.md, concepts/\n`)
  }

  const indexPath = path.join(roleWikiDir, 'index.md')
  if (!fs.existsSync(indexPath)) {
    fs.writeFileSync(
      indexPath,
      `# Wiki Index\n\n> Content catalog. Every wiki page listed under its type with a one-line summary.\n> Read this first to find relevant pages for any query.\n> Last updated: ${today} | Total pages: 0\n\n## Concepts\n\n## Entities\n\n## Comparisons\n\n## Queries\n`,
      'utf8',
    )
  }
}
