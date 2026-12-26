import { strToU8, zipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  builtInDramaPalettes, cinematicPalettePack, palettePrompt, readDramaPalette,
} from '../../../../electron/shared/drama/palette'
import { importPalettePack, parsePaletteFiles, parsePack } from './paletteImport'
import { installPack, packChange, paletteMatch, paletteShelf, quickPalettes, selectPack } from './paletteLibrary'

const archive = (files: Record<string, string>) => new File([
  new Uint8Array(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))),
], '颜色.skill')
const row = { id: 'M01', name: '初冬', colors: ['#345951', { hex: '#fbfbfb', name: 'New Snow', role: 'highlight' }] }
const sample = { id: 'winter', name: '冬日', version: '1', palettes: [row] }

describe('project palette snapshots', () => {
  it('ships 18 named cinema examples and all 49 selected four-color community palettes', () => {
    const groups = cinematicPalettePack.rows.map(row => row.group)
    expect(groups.filter(g => g === '电影案例')).toHaveLength(18)
    expect(groups.filter(g => g === 'G 系列')).toHaveLength(27)
    expect(groups.filter(g => g === 'W 系列')).toHaveLength(22)
    expect(new Set(builtInDramaPalettes.map(p => p.id)).size).toBe(67)
    for (const palette of builtInDramaPalettes) {
      const snapshot = readDramaPalette(palette)!
      expect(snapshot.colors).toHaveLength(4)
      const prompt = palettePrompt(snapshot)
      expect(prompt.match(/#[\dA-F]{6} \([A-Za-z '.-]+\)/g)).toHaveLength(4)
      expect(prompt).toMatch(/primary tone, .*secondary tone, .*shadows, .*highlights/)
    }
    expect(palettePrompt(builtInDramaPalettes[2])).toContain('#53633D (Moss Green)')
    expect(quickPalettes(cinematicPalettePack, builtInDramaPalettes[66]).map(p => p.id)).toEqual(['03', '07', '09', '14', 'W22'])
  })

  it('rejects invalid snapshots and retains only safe color labels and roles', () => {
    expect(readDramaPalette({ ...row, skillId: 'ok', colors: ['#123456'] })).toBeUndefined()
    expect(readDramaPalette({ ...row, skillId: 'ok', colors: ['#123456', 'red'] })).toBeUndefined()
    const safe = readDramaPalette({
      ...row, skillId: 'ok', colors: [{ hex: '#111111', name: '<b>black</b>', role: 'constructor' }, '#abcdef'],
    })!
    expect(safe.colors[0]).toMatchObject({ hex: '#111111', role: 'tone1', name: 'Black' })
    expect(palettePrompt(safe)).not.toMatch(/<b>|undefined|function/u)
  })
})

describe('data-only Skill imports', () => {
  it('reads only palette data, ignoring script files, fenced examples and upstream color columns', async () => {
    const pkg = await importPalettePack(archive({
      'film/SKILL.md': '---\nname: cinematic-palette\nversion: 2\n---\n# 电影配色师',
      'film/scripts/run.js': 'throw Error("do not execute")',
      'film/references/materials.md': '## 01 海风 · 海边\n潮汐蓝 Tidal Blue #145788 / 海松绿 Sea Green #36AA99 / 午夜蓝 Midnight Blue #0E1833 / 月白 Moon White #CCE6ED',
      'film/references/library.md': '~~~\n## 忽略\n#FFFFFF #000000\n~~~\n| G01 | 记忆 | Marnie | #777777 #999999 | #8EBBD2 #AF9699 #95918E #F3E8CC |',
    }))
    expect(pkg).toMatchObject({ id: 'cinematic-palette', name: '电影配色师', version: '2' })
    expect(pkg.rows).toHaveLength(2)
    expect(pkg.rows[0].colors[1]).toEqual({ hex: '#36AA99', name: 'Sea Green', cn: '海松绿', role: 'tone2' })
    expect(pkg.rows[1].colors.map(c => c.name)).toEqual(['Mist Blue', 'Dusty Rose Grey', 'Warm Stone Grey', 'Vanilla Cream'])
  })

  it('accepts standalone Markdown, standalone JSON and packaged JSON', async () => {
    const md = await importPalettePack(new File(['# 夜景\n#AABBCC (Dust Blue), #FFFFFF (Chalk White)'], 'night.md'))
    expect(md.rows[0].colors.map(c => c.name)).toEqual(['Dust Blue', 'Chalk White'])
    const json = JSON.stringify(sample)
    const zip = await importPalettePack(archive({ 'data/palettes.json': json }))
    expect(zip).toEqual(await importPalettePack(new File([json], 'winter.json')))
    expect(zip.rows[0].colors[1]).toEqual({ hex: '#FBFBFB', name: 'New Snow', role: 'highlight' })
    expect(() => parsePaletteFiles(new Map([['palettes.json', '{']]), 'broken.zip')).toThrow('JSON')
    expect(() => parsePack({ ...sample, rows: [row, row] })).toThrow('重复')
  })

  it('rejects ambiguous updates and incomplete Markdown data before any replacement', async () => {
    const json = JSON.stringify(sample)
    await expect(importPalettePack(archive({ 'a/SKILL.md': '# a', 'b/SKILL.md': '# b' }))).rejects.toThrow('多份 SKILL.md')
    await expect(importPalettePack(archive({ 'palettes.json': json, 'b/palette.json': json }))).rejects.toThrow('多份配色 JSON')
    const broken = ['## 01 冬天', '#456789 #FFFF #FEFEFE', '## 02 夏天', '#FFFFFF #000000'].join('\n')
    await expect(importPalettePack(new File([broken], 'test.skill'))).rejects.toThrow('六位色号')
  })

  it('rejects corrupt archives, traversal, large documents, duplicates and script-only packages', async () => {
    await expect(importPalettePack(new File(['test'], 'bad.zip'))).rejects.toThrow()
    await expect(importPalettePack(archive({ '../palettes.json': JSON.stringify(sample) }))).rejects.toThrow()
    await expect(importPalettePack(archive({ 'big.md': 'x'.repeat(2 * 1024 * 1024 + 1) }))).rejects.toThrow()
    await expect(importPalettePack(archive({ 'A.md': '', 'a.md': '' }))).rejects.toThrow()
    await expect(importPalettePack(archive({ 'run.js': 'throw Error()' }))).rejects.toThrow('未找到配色')
  })
})

describe('installation and updates', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('installs new packs beside existing ones, confirms changes, and preserves earlier snapshots', () => {
    let saved: string | null = null
    vi.stubGlobal('localStorage', { getItem: () => saved, setItem: (_: string, raw: string) => { saved = raw } })
    const v1 = parsePack({ ...sample, rows: [row, { ...row, id: 'M02' }] })
    const v2 = parsePack({ ...sample, version: '2', rows: [{ ...row, colors: ['#111111', '#FFFFFF'] }, { ...row, id: 'M03' }] })
    installPack(v1, undefined)
    const old = readDramaPalette(paletteShelf().packs[1].rows[0])!
    const diff = packChange(v1, v2)
    expect([diff.changed.length, diff.added.length, diff.removed]).toEqual([1, 1, 1])
    installPack(v2, v1)
    expect(paletteShelf().packs).toHaveLength(2)
    expect(paletteShelf().selected).toBe(v2.id)
    expect(paletteMatch(old, v2.rows[0])).toBe(false)
    expect(old.colors[1].name).toBe('New Snow')
    expect(() => installPack(v1, v1)).toThrow('另一窗口')
    selectPack(cinematicPalettePack.id)
    expect(paletteShelf().selected).toBe(cinematicPalettePack.id)
    expect(JSON.parse(saved!).packs).toEqual([v2])
  })

  it('leaves the previous settings untouched if persistence fails', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('quota') } })
    expect(() => installPack(parsePack({ ...sample, rows: [row] }), undefined)).toThrow('无法保存')
    expect(paletteShelf().packs).toEqual([cinematicPalettePack])
  })
})
