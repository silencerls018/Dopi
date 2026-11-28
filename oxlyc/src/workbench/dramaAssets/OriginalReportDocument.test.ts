import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { reportClient } from './OriginalReportClient'
import { findOriginalAsset, originalAssetStates } from './OriginalReportDocument'
import { renderDramaReportHtml } from './reportExport'
import { importDramaMasterTable } from './model'
import { addIdentityRule, identityUsageKey } from './identity'
import { resolveReportIdentity } from './OriginalReportIdentity'
import type { LibraryDocument } from './librarySession'

const zip = unzipSync(
  readFileSync(new URL('../../../resources/drama-master-table/drama-master-table.zip', import.meta.url)),
)
const sample = JSON.parse(strFromU8(zip['drama-master-table/assets/example/末班车.json']))
const fixture = (): LibraryDocument => ({
  version: 1,
  library: importDramaMasterTable(sample),
  layout: {},
  generation: {},
})

describe('original skill report', () => {
  it('uses the skill 1.7.1 reader and stylesheet shipped in the package; executable bytes match the narrow CSP allowlist', () => {
    const sha = (value: string) => createHash('sha256').update(value.replace(/\r\n?/g, '\n')).digest('base64')
    const reader = readFileSync(new URL('./rules/masterTableReader.js.txt', import.meta.url), 'utf8')
    const css = readFileSync(new URL('./OriginalReportReader.css', import.meta.url), 'utf8')
    expect(sha(reader)).toBe(sha(strFromU8(zip['drama-master-table/assets/reader.js'])))
    expect(sha(css)).toBe(sha(strFromU8(zip['drama-master-table/assets/reader.css'])))
    expect(sha(reader)).toBe('a6ncylFRQzp7B1BhjbadNXhTqdTEhU0/JMW6tKnK+jA=')
    expect(sha(reportClient)).toBe('Awd74v3uHN+g+QJH3j0wLCY7Z4GwBjsbGa1AR3hjYIY=')
  })
  it('uses original category and canonical name to find a renamed card or its surviving merge target', () => {
    const doc = fixture(),
      asset = doc.library.assets[0],
      other = doc.library.assets[1]
    asset.name = '手改显示名'
    expect(findOriginalAsset(doc, '人物资产', asset.canonicalName)).toBe(asset.id)
    expect(findOriginalAsset(doc, '道具资产', asset.canonicalName)).toBeUndefined()
    asset.archived = true
    expect(findOriginalAsset(doc, '人物资产', asset.canonicalName)).toBeUndefined()
    doc.library.identityRules = [{ kind: 'merge', sourceId: asset.id, targetId: other.id }]
    expect(findOriginalAsset(doc, '人物资产', asset.canonicalName)).toBe(other.id)
  })
  it('only maps selected, project-owned managed images to the original card', () => {
    const doc = fixture(),
      asset = doc.library.assets[0]
    const mediaKey = '.oxlyc/drama-media/' + 'a'.repeat(64) + '.png'
    const selected = { name: asset.name, projectId: 'P', mediaKey, url: 'oxlyc-local://asset/P/' + mediaKey }
    doc.generation[asset.id] = { selected, history: [], status: 'ready' }
    expect(originalAssetStates(doc, 'P')[0].url).toBe(selected.url)
    expect(originalAssetStates(doc, 'other')[0].url).toBe('')
    selected.url = 'https://remote.example/image.png'
    expect(originalAssetStates(doc, 'P')[0].url).toBe('')
  })
  it('resolves a split only on its selected role and fragment, and follows later merges', () => {
    const doc = fixture()
    const ticket = doc.library.assets.find((a) => a.canonicalName === '缺角红车票')!
    const [primary, variant] = ticket.usages
    doc.library = addIdentityRule(doc.library, {
      kind: 'split',
      sourceId: ticket.id,
      targetId: 'damaged',
      name: '残破车票',
      editPrompt: '沿用图1印刷图案并撕开一角',
      uses: [identityUsageKey(variant)],
    })
    const rules = doc.library.identityRules!
    expect(resolveReportIdentity(ticket.id, rules, identityUsageKey(primary))).toBe(ticket.id)
    expect(resolveReportIdentity(ticket.id, rules, identityUsageKey(variant))).toBe('damaged')
    expect(
      resolveReportIdentity(
        ticket.id,
        [...rules, { kind: 'merge', sourceId: 'damaged', targetId: 'approved' }],
        identityUsageKey(variant),
      ),
    ).toBe('approved')
  })
  it('sends the restored source prompt when the user reverts a previous edit', () => {
    const doc = fixture()
    const asset = doc.library.assets[0]
    asset.prompt = '替换为新提示词'
    expect(originalAssetStates(doc, 'P')[0].editedPrompt).toBe(asset.prompt)
    asset.prompt = asset.sourcePrompt
    expect(originalAssetStates(doc, 'P')[0].editedPrompt).toBe(asset.sourcePrompt)
  })
  it('shows the same outfit instruction in the live report and exported card for an older saved project', () => {
    const doc = fixture()
    const outfit = doc.library.assets.find(asset => asset.canonicalName === '林岚（米白色针织衫）')!
    const edit = '把图1中人物的上衣换成米白色针织衫。'
    outfit.prompt = outfit.sourcePrompt = '旧版整套构图：左侧脸部特写、右侧全身像。'
    outfit.dependencies[0].editPrompt = edit
    doc.library.assets = [outfit]
    expect(originalAssetStates(doc, 'project')[0]).toMatchObject({ editedPrompt: edit, referencePrompt: edit, wardrobe: true })
    const html = renderDramaReportHtml(doc)
    expect(html).not.toContain('旧版整套构图')
    expect(html.split(edit)).toHaveLength(2)
  })
})
