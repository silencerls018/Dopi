import { paletteLabel, paletteObject, readDramaPalette, type PalettePack } from '../../../../electron/shared/drama/palette'
import { readPaletteFiles } from './paletteArchive'

const noPalettes = '未找到配色方案。请导入带有名称和色号的 Markdown 色板或 palettes.json。'
const fallbackGroup = '自定义'

export function parsePack(input: unknown): PalettePack {
  const source = paletteObject(input)
  const id = paletteLabel(source.id, 90)
  const name = paletteLabel(source.name)
  const version = paletteLabel(source.version, 26)
  if (!id || !name) throw new Error('配色 Skill 需要有效的标识和名称。')
  if (!Array.isArray(source.rows) || !source.rows.length) throw new Error(noPalettes)
  if (source.rows.length > 400) throw new Error('每份色库最多包含 400 个方案。')
  const ids = new Set<string>()
  const rows = source.rows.map((raw, i) => {
    const row = paletteObject(raw)
    const key = paletteLabel(row.id ?? String(i + 1).padStart(2, '0'), 32)
    const title = paletteLabel(row.name ?? row.title ?? row.label ?? key)
    const palette = readDramaPalette({ skillId: id, id: key, name: title, colors: row.colors })
    if (!palette) throw new Error('第 ' + (i + 1) + ' 个方案需要有效名称、编号及 2 至 10 个六位色号，例如 #53633D。')
    if (ids.has(key)) throw new Error('方案编号「' + key + '」重复，请使用不同编号。')
    ids.add(key)
    return { ...palette, group: paletteLabel(row.group, 40) || fallbackGroup, tags: paletteLabel(row.tags, 160) }
  })
  return { id, name, version, rows }
}

function jsonPack(text: string, fallback: { id: string; name: string; version: string }) {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new Error('配色 JSON 格式有误。原有方案已保留。') }
  const obj = paletteObject(data)
  if (Array.isArray(obj.colors)) return parsePack({ ...fallback, id: obj.skillId || fallback.id, rows: [obj] })
  return parsePack({
    id: obj.skillId ?? obj.id ?? fallback.id,
    name: obj.title ?? obj.name ?? fallback.name,
    version: obj.version ?? fallback.version,
    rows: Array.isArray(data) ? data : obj.palettes ?? obj.schemes ?? obj.rows,
  })
}

const hexCode = /#[a-f\d]{6}\b/gi
const colorToken = /#[a-z\d]{3,8}\b/gi
const separators = /^[,，、/|:：·\s-]+|[,，、/|:：·\s-]+$/g

function colorLine(line: string) {
  const codes = Array.from(line.matchAll(hexCode))
  if (codes.length && line.match(colorToken)?.length !== codes.length) {
    throw new Error('方案中有不完整或无效的色号。请统一使用六位色号，例如 #53633D。')
  }
  if (codes.length < 2) return []
  if (codes.length > 10) throw new Error('一个配色方案最多包含 10 个色号。')
  const namesAfter = !line.slice(0, codes[0].index).replace(separators, '')
  return codes.map((m, i) => {
    const before = i ? (codes[i - 1].index ?? 0) + 7 : 0
    const label = (namesAfter
      ? line.slice((m.index ?? 0) + 7, codes[i + 1]?.index)
      : line.slice(before, m.index)).replace(separators, '').replace(/^\((.+)\)$/, '$1')
    const en = label.length < 90 ? /[A-Za-z][A-Za-z .'-]*$/.exec(label)?.[0] || '' : ''
    return { hex: m[0], name: en, cn: label.slice(0, label.length - en.length).trim() }
  })
}

// The cinematic-palette library contains the upstream colors and a second,
// editorial selection. Only the latter belongs in the generated prompt.
function tableRow(line: string) {
  const cells = line.replace(/^\||\|$/g, '').split('|').map(t => t.trim())
  const colored = cells.filter(t => t.match(colorToken))
  if (!colored.length) return
  const source = colored.every(t => t.match(colorToken)?.length === 1) ? colored.join(' / ') : colored[colored.length - 1]
  const colors = colorLine(source)
  if (!colors.length) return
  const numbered = cells[1] && !cells[1].includes('#')
  const id = numbered ? cells[0] : undefined
  const group = id && /^[GW]\d+$/.test(id) ? id[0] + ' 系列' : '主题色板'
  return { id, name: cells[numbered ? 1 : 0], group, tags: cells[2]?.includes('#') ? '' : cells[2], colors }
}

function markdownRows(text: string, path: string) {
  const rows: unknown[] = []
  const group = /(?:^|\/)(materials|light|story)\.md$/i.test(path) ? '电影案例' : '主题色板'
  let header: { id?: string; name: string; tags: string } | undefined
  let fence = ''
  for (const raw of text.split('\n')) {
    if (raw.length > 4096) continue
    const trimmed = raw.trim()
    const marker = /^(\x60{3,}|~{3,})/.exec(trimmed)?.[1]
    if (marker && !fence) { fence = marker; continue }
    if (fence) { if (marker?.startsWith(fence)) fence = ''; continue }
    const line = trimmed.replaceAll('**', '').replaceAll('\x60', '')
    const head = /^#{1,6}\s+(.+)$/.exec(line)
    if (head) {
      const title = /^(?:([A-Za-z]{0,4}\d{1,5})[.、\s]+)?(.+)$/.exec(head[1])
      if (!title) continue
      const [name, ...tags] = title[2].split('·').map(part => part.trim())
      header = { id: title[1], name, tags: tags.join(' · ') }
    } else if (line.includes('#')) {
      if (line.startsWith('|')) {
        const row = tableRow(line)
        if (row) rows.push(row)
      } else if (header) {
        const colors = colorLine(line)
        if (colors.length) {
          rows.push({ ...header, group, colors })
          header = undefined
        }
      }
    }
    if (rows.length > 400) throw new Error('每份色库最多包含 400 个方案。')
  }
  return rows
}

export function parsePaletteFiles(files: ReadonlyMap<string, string>, filename: string): PalettePack {
  const entries = Array.from(files, ([path, text]) => [path, text.replace(/^\uFEFF/, '').replaceAll('\r', '')] as const)
  const markdown = entries.filter(([path]) => /\.md$/i.test(path))
  const isSkill = (path: string) => /(?:^|\/)SKILL\.md$/i.test(path)
  const manifests = markdown.filter(([path]) => isSkill(path))
  if (manifests.length > 1) throw new Error('找到了多份 SKILL.md。请每次导入一个配色 Skill。')
  const skill = manifests[0]?.[1] || (entries.length === 1 ? markdown[0]?.[1] : '') || ''
  const front = /^---[ \t]*\n([\s\S]*?)\n---/.exec(skill)?.[1] || ''
  const meta = (key: string) => new RegExp('^' + key + ':[ \\t]*(.+)$', 'mi').exec(front)?.[1].trim().replace(/^["']|["']$/g, '')
  const id = meta('name') || filename.replace(/\.[^.]+$/, '')
  const fallback = { id, name: /^#[ \t]+(.+)$/m.exec(skill)?.[1] || id, version: meta('version') || '' }
  const datasets = entries.filter(([path]) => /(?:^|\/)(?:palettes?|color-?schemes?)\.json$/i.test(path))
  if (datasets.length > 1) throw new Error('找到了多份配色 JSON。请每次导入一个配色文件。')
  const json = datasets[0]
    || (entries.length === 1 && /\.json$/i.test(entries[0][0]) ? entries[0] : undefined)
  if (json) return jsonPack(json[1], fallback)
  const refs = markdown.filter(([path]) => !isSkill(path) && !/(?:^|\/)(?:handoff|derive|index|scene|readme)\.md$/i.test(path))
  const rows: unknown[] = []
  for (const [path, text] of refs) {
    rows.push(...markdownRows(text, path))
    if (rows.length > 400) throw new Error('每份色库最多包含 400 个方案。')
  }
  if (!rows.length && skill) rows.push(...markdownRows(skill, 'SKILL.md'))
  rows.sort((a, b) => paletteLabel(paletteObject(a).id).localeCompare(paletteLabel(paletteObject(b).id), 'en', { numeric: true }))
  return parsePack({ ...fallback, rows })
}

export async function importPalettePack(file: File) {
  return parsePaletteFiles(await readPaletteFiles(file), file.name)
}
