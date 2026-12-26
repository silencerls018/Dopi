import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { reportClient } from './OriginalReportClient'
import { reconcileReportIdentity } from './OriginalReportIdentity'
import { sceneLabel } from './manualSceneChoice'
import reader from './rules/masterTableReader.js.txt?raw'
import stylesheet from './OriginalReportReader.css?raw'
import embeddedStyles from './OriginalReportEmbedded.css?raw'
import type { LibraryDocument } from './librarySession'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { wardrobeCardInstruction } from '../../../electron/shared/drama/wardrobeEdit'
import { isFinalDramaTurnaround } from '../../../electron/shared/drama/imageVersions'

const categories = { 人物资产: 'character', 场景资产: 'scene', 道具资产: 'prop' } as const
const statusLabels = {
  idle: '待制作',
  running: '制作中',
  ready: '已定稿',
  review: '待选图',
  failed: '生成失败',
  recoverable: '待找回',
}
export type ReportAsset = { id: string; name: string; status: string; url: string; editedPrompt: string; referencePrompt?: string; wardrobe?: true }
type Group = { key: string; title: string; eyebrow: string; sub: string; line: string; count: string }

function safeJson(data: unknown) {
  return JSON.stringify(data).replace(/[<>&]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}

export function originalAssetStates(doc: LibraryDocument, projectId: string): ReportAsset[] {
  return doc.library.assets
    .filter(isProductionAsset)
    .map((asset) => {
      const wardrobe = wardrobeCardInstruction(asset)
      const record = doc.generation[asset.id]
      const ref = record?.selected
      const address = parseOxlycLocalAssetUrl(ref?.url)
      const own =
        ref?.projectId === projectId &&
        address?.projectId === projectId &&
        address.relativePath === ref?.mediaKey &&
        /^\.oxlyc\/drama-media\/[0-9a-f]{64}\.(png|jpg|webp|gif|avif|bmp)$/.test(address.relativePath)
      return {
        id: asset.id,
        name: asset.name,
        status: record?.status === 'ready' && isFinalDramaTurnaround(record) ? '正式三视图' : statusLabels[record?.status || 'idle'],
        url: own ? ref!.url : '',
        editedPrompt: wardrobe ?? asset.prompt,
        ...(wardrobe !== undefined ? { wardrobe: true as const, referencePrompt: wardrobe }
          : asset.dependencies[0]?.editPrompt && { referencePrompt: asset.dependencies[0].editPrompt }),
      }
    })
}

export function findOriginalAsset(doc: LibraryDocument, category: string, name: string) {
  const kind = categories[category as keyof typeof categories]
  if (!kind || !name) return undefined
  const canonical = doc.library.assets.filter((a) => a.category === kind && a.canonicalName === name)
  let matches = canonical.filter((a) => !a.userDeleted)
  if (!canonical.length)
    matches = doc.library.assets.filter(
      (a) => !a.archived && a.category === kind && (a.sourceName === name || a.name === name),
    )
  if (matches.length !== 1) return undefined
  let asset = matches[0]
  const seen = new Set<string>()
  while (asset.archived && !seen.has(asset.id)) {
    seen.add(asset.id)
    const rule = doc.library.identityRules?.find((r) => r.kind === 'merge' && r.sourceId === asset.id)
    const target = rule && doc.library.assets.find((a) => a.id === rule.targetId)
    if (!target) return undefined
    asset = target
  }
  return asset.archived ? undefined : asset.id
}

const tags = new Set(
  'header main nav aside div section small h1 h2 h3 h4 h5 span p b strong i em button input select label article dl dt dd details summary ol ul li template dialog pre footer a br figure figcaption blockquote code q'.split(
    ' ',
  ),
)
const attrs = new Set(
  'id class title role hidden type checked selected open placeholder tabindex aria-label aria-pressed aria-current aria-hidden aria-labelledby data-asset data-category data-changed data-copy data-family data-key data-kind data-mode data-open-source data-order-role data-order-scene data-role data-scene data-source-name data-usage data-view'.split(
    ' ',
  ),
)

// Rebuild into an inert template with HTML elements only. Imported scripts, styles, URL attributes and handlers never enter the document.
function clean(node: Node, out: Node): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.appendChild(document.createTextNode(node.textContent || ''))
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return
  const from = node as Element
  if (from.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !tags.has(from.localName)) return
  const element = document.createElement(from.localName)
  for (const attr of Array.from(from.attributes)) {
    if (
      attrs.has(attr.name) &&
      !(attr.name === 'type' && element.tagName === 'INPUT' && !['search', 'checkbox', 'text'].includes(attr.value))
    ) {
      element.setAttribute(attr.name, attr.value)
    }
  }
  const inTemplate = from.localName === 'template'
  const children = inTemplate ? (from as HTMLTemplateElement).content : from
  const destination = inTemplate ? (element as HTMLTemplateElement).content : element
  for (const child of Array.from(children.childNodes)) clean(child, destination)
  out.appendChild(element)
}

function groupData(text: string) {
  const parsed = JSON.parse(text) as Record<string, unknown>
  return Object.fromEntries(
    ['role', 'scene', 'assets'].map((kind) => {
      const rows = parsed?.[kind]
      if (!Array.isArray(rows)) throw new Error('技能阅读总表缺少目录数据')
      return [
        kind,
        rows.map((row) => {
          if (!row || typeof row !== 'object' || typeof row.key !== 'string' || typeof row.title !== 'string')
            throw new Error('技能阅读总表目录无效')
          return Object.fromEntries(
            ['key', 'title', 'eyebrow', 'sub', 'line', 'count'].map((k) => [
              k,
              typeof row[k] === 'string' ? row[k] : '',
            ]),
          ) as Group
        }),
      ]
    }),
  )
}

function action(label: string, name: string, value: string) {
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = label
  button.dataset.dopiAction = name
  button.dataset.dopiValue = value
  return button
}

/** The saved HTML predates user-entered scenes. Add public records before the normal
 * supplement pass so its live and offline scene links share the original reader. */
function includeManualScenes(root: DocumentFragment, library: LibraryDocument['library'], dirs: Record<string, Group[]>) {
  const list = root.getElementById('record-list')
  const manual = library.scenes.filter(scene => scene.manual)
  if (!list || !manual.length) return
  const records = list.querySelectorAll<HTMLElement>('.record[data-scene]')
  const seen = new Set([...records].map(record => record.dataset.scene))
  const indexed = new Set(dirs.scene.map(group => group.key))
  let order = records.length
  for (const scene of manual) {
    const key = scene.id
    const title = sceneLabel(scene)
    if (!indexed.has(key)) {
      dirs.scene.push({ key, title, eyebrow: '', sub: '', line: '', count: '手填' })
      indexed.add(key)
    }
    if (seen.has(key)) continue
    seen.add(key)
    const row = document.createElement('article')
    row.className = 'record'
    Object.assign(row.dataset, { scene: key, role: 'public', orderRole: order, orderScene: order, changed: '0' })
    order++
    const heading = document.createElement('h3')
    const jump = document.createElement('button')
    jump.type = 'button'
    jump.className = 'jump'
    jump.dataset.mode = 'scene'
    jump.dataset.key = key
    jump.textContent = title
    heading.append(jump)
    row.append(heading)
    list.append(row)
  }
  const count = list.querySelectorAll('.record[data-role="public"]').length + ' 条'
  const group = dirs.role.find(item => item.key === 'public')
  if (group) group.count = count
  else dirs.role.push({ key: 'public', title: '场次公共资产', eyebrow: '', sub: '', line: '', count })
  const summary = root.querySelector('.mast-inner > p')
  for (const node of summary?.childNodes ?? []) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim().match(/^\d+\s*场戏$/u))
      node.textContent = ' ' + dirs.scene.length + ' 场戏 '
  }
}

function mediaSlot(asset: ReportAsset, live: boolean) {
  const box = document.createElement('div')
  box.className = 'dopi-report-media'
  box.dataset.dopiAsset = asset.id
  const img = document.createElement('img')
  img.loading = 'lazy'
  img.alt = asset.name
  img.hidden = !asset.url
  if (asset.url) img.src = asset.url
  const caption = document.createElement('span')
  caption.textContent = asset.name + ' · ' + asset.status
  box.append(img, caption)
  if (live) box.append(action('定位到资产', 'locate', asset.id))
  return box
}

const extraStyles =
  '.dopi-report-media,.dopi-report-scene{display:flex;align-items:center;flex-wrap:wrap;gap:.6rem;margin:.6rem 0}.dopi-report-media img{max-width:140px;max-height:100px;object-fit:contain;border-radius:4px}.dopi-report-media span{font-size:.88rem}.dopi-report-media [hidden]{display:none}@media print{[data-dopi-action]{display:none}}'

export function originalReportDocument(params: {
  html: string
  doc: LibraryDocument
  projectId: string
  channel?: string
}) {
  const { html, doc, projectId, channel } = params
  const live = !!channel
  const imported = document.createElement('template')
  imported.innerHTML = html
  const group = imported.content.querySelector('script#group-data[type="application/json"]')
  if (!group) throw new Error('该文件缺少原版技能阅读器的目录')
  const dirs = groupData(group.textContent || '')
  const sanitized = document.createElement('template')
  for (const child of Array.from(imported.content.childNodes)) clean(child, sanitized.content)
  const root = sanitized.content
  includeManualScenes(root, doc.library, dirs)
  reconcileReportIdentity(root, doc.library, doc.skillSource?.raw?.roles, dirs.assets)
  const catalog = Array.from(root.querySelectorAll<HTMLElement>('.catalog-card'))
  const states = new Map(originalAssetStates(doc, projectId).map((s) => [s.id, s]))
  for (const [index, card] of catalog.entries()) {
    const template = card.querySelector<HTMLTemplateElement>('template')
    const title = card.querySelector('.asset-title')
    if (card.id !== 'asset-' + index || !template || !template.content.querySelector('h2'))
      throw new Error('技能总表的资产索引不完整')
    const name =
      title?.getAttribute('aria-label') ||
      title?.textContent?.trim() ||
      template.content.querySelector('h2')!.textContent?.trim() ||
      ''
    const id = findOriginalAsset(doc, card.dataset.category || '', name)
    const state = id && states.get(id)
    if (!state) continue
    card.insertBefore(mediaSlot(state, live), template)
    template.content.querySelector('h2')!.after(mediaSlot(state, live))
    const full = template.content
      .querySelector('[data-copy="full"]')
      ?.closest('.prompt-part')
      ?.querySelector<HTMLElement>('.prompt-text')
    if (full) {
      if (live) full.dataset.dopiPrompt = state.id
      full.textContent = state.editedPrompt
    }
    const edit = template.content.querySelector('[data-copy="edit"]')?.closest('.prompt-part')?.querySelector<HTMLElement>('.prompt-text')
    if (edit && state.referencePrompt !== undefined) edit.textContent = state.referencePrompt
    if (edit && state.wardrobe) {
      full?.closest('.prompt-part')?.remove()
      if (live) edit.dataset.dopiPrompt = state.id
    }
  }
  const scenes = new Set(doc.library.scenes.map((s) => s.id))
  if (live)
    for (const record of Array.from(root.querySelectorAll<HTMLElement>('.record[data-scene]'))) {
      const id = record.dataset.scene!
      if (!scenes.has(id)) continue
      const row = document.createElement('div')
      row.className = 'dopi-report-scene'
      row.append(action('制作本场', 'produce', id), action('补漏', 'supplement', id), action('筛选本场资产', 'filter', id), action('生成本场缺失资产', 'generate', id))
      record.append(row)
    }
  for (const required of [
    'record-list',
    'catalog-list',
    'directory',
    'directory-title',
    'directory-count',
    'mobile-directory',
    'query',
    'changes',
    'show-prompts',
    'empty',
    'kind',
    'selected-title',
    'selected-sub',
    'selected-line',
    'prompt',
    'prompt-content',
    'copy-status',
    'print',
    'close',
  ]) {
    if (!root.getElementById(required)) throw new Error('技能总表缺少阅读器控件：' + required)
  }
  const nonce = crypto.randomUUID().replace(/-/g, '')
  const policy =
    "default-src 'none'; script-src 'nonce-" +
    nonce +
    "'; style-src 'nonce-" +
    nonce +
    "'; img-src data:" +
    (live ? ' oxlyc-local:' : '') +
    "; base-uri 'none'; form-action 'none'"
  const title = document.createElement('title')
  title.textContent = doc.library.title
  const tail = channel ? '<script nonce="' + nonce + '">' + reportClient + '</script>' : ''
  return (
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    title.outerHTML +
    (channel ? '<meta name="dopi-report-channel" content="' + channel + '">' : '') +
    '<style nonce="' +
    nonce +
    '">' +
    stylesheet +
    '\n' +
    extraStyles +
    (live ? '\n' + embeddedStyles : '') +
    '</style></head><body>' +
    sanitized.innerHTML +
    '<script id="group-data" type="application/json">' +
    safeJson(dirs) +
    '</script><script nonce="' +
    nonce +
    '">' +
    reader.replace(/\r\n?/g, '\n') +
    '</script>' +
    tail +
    '</body></html>'
  )
}
