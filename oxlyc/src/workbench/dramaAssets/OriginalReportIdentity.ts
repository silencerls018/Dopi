import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import type { DramaAsset, DramaLibrary } from './model'
import type { IdentityRule } from './identity'

const categories: Record<DramaAsset['category'], string> = {
  character: '人物资产',
  prop: '道具资产',
  scene: '场景资产',
}

function named<T extends keyof HTMLElementTagNameMap>(tag: T, text: string, className = '') {
  const element = document.createElement(tag)
  element.textContent = text
  element.className = className
  return element
}

function usage(asset: DramaAsset) {
  const list = named('div', '', 'usage asset-usage')
  list.append(named('span', '出场场次', 'usage-label'))
  for (const id of new Set(asset.usages.map((u) => u.sceneId))) {
    const button = named('button', id, 'jump scene-chip')
    button.dataset.mode = 'scene'
    button.dataset.key = id
    list.append(button)
  }
  if (!asset.usages.length) list.append('仅作参考')
  return list
}

function source(asset: DramaAsset, byId: Map<string, number>) {
  const dep = asset.dependencies[0]
  if (!dep) return named('p', '制作方式　直接生成', 'look-route')
  const route = named('p', '底图（图1）　', 'look-route image-input')
  const sourceIndex = dep.sourceId ? byId.get(dep.sourceId) : undefined
  if (sourceIndex === undefined) route.append(dep.sourceName)
  else {
    const button = named('button', dep.sourceName, 'source-link')
    button.dataset.openSource = String(sourceIndex)
    route.append(button)
  }
  return route
}

function splitCard(asset: DramaAsset, index: number, byId: Map<string, number>) {
  const card = named('article', '', 'catalog-card')
  card.dataset.category = categories[asset.category]
  card.dataset.family = asset.subject
  const head = named('div', '', 'catalog-head')
  const show = named('button', asset.dependencies.length ? '查看编辑指令' : '查看资产', 'chip asset-action')
  show.dataset.asset = String(index)
  head.append(named('h3', asset.name, 'asset-title'), show)
  const template = document.createElement('template')
  template.content.append(
    named('small', categories[asset.category]),
    named('h2', asset.name),
    source(asset, byId),
    usage(asset),
  )
  for (const [kind, label, text] of [
    ['edit', '参考图编辑提示词', asset.dependencies[0]?.editPrompt],
    ['full', '完整生成提示词', asset.prompt],
  ] as const) {
    if (!text && kind === 'edit') continue
    const section = named('div', '', 'prompt-part')
    const prompt = named('p', text ?? '', 'prompt-text')
    prompt.dataset.kind = kind
    const copy = named('button', '复制' + label, 'copy-prompt')
    copy.dataset.copy = kind
    section.append(named('h3', label), prompt, copy)
    template.content.append(section)
  }
  card.append(head, source(asset, byId), usage(asset), template)
  return card
}

export function resolveReportIdentity(id: string, rules: readonly IdentityRule[], usageKey?: string) {
  for (const rule of rules) {
    if (rule.sourceId !== id) continue
    if (rule.kind === 'merge' || (rule.kind === 'split' && usageKey && rule.uses.includes(usageKey))) id = rule.targetId
  }
  return id
}

/** Reindex upstream HTML only when project identity decisions change its original asset inventory. */
export function reconcileReportIdentity(
  root: DocumentFragment,
  library: DramaLibrary,
  rawRoles: unknown,
  dirs: { key: string; count: string }[],
) {
  const rules = (library.identityRules || []).filter((r) => r.kind !== 'separate')
  const removed = library.assets.filter(a => a.userDeleted)
  if (!removed.length && !rules.length && !library.supplements?.length && !library.assets.some(a => a.propProduction && !isProductionAsset(a))) return
  const deferred = new Map(library.assets.filter(a => !a.archived && !isProductionAsset(a)).map(a => [a.id, a]))
  const original = [...root.querySelectorAll<HTMLElement>('.catalog-card')]
  // A new card with the same name has its own scenes. Never attach it to the old script buttons.
  const byCanonical = new Map([...library.assets, ...removed].map((a) => [JSON.stringify([categories[a.category], a.canonicalName]), a]))
  const assets = new Map(library.assets.filter(isProductionAsset).map((a) => [a.id, a]))
  const originalIds = original.map((card) => {
    const title = card.querySelector('.asset-title')
    return byCanonical.get(
      JSON.stringify([card.dataset.category, title?.getAttribute('aria-label') || title?.textContent?.trim()]),
    )?.id
  })
  // Unknown upstream entries stay readable rather than being mapped to an unrelated DOPI card.
  if (!removed.length && originalIds.some((id) => !id)) return
  const slots = new Map<number, number>()
  const indexById = new Map<string, number>()
  for (const [i, id] of originalIds.entries()) {
    if (id && !assets.has(id)) continue
    if (id) indexById.set(id, slots.size)
    slots.set(i, slots.size)
  }
  const added = [...assets.values()].filter((a) => !indexById.has(a.id))
  added.forEach((asset, i) => indexById.set(asset.id, slots.size + i))

  const roles = Array.isArray(rawRoles) ? rawRoles : []
  const affected = new Set([...rules.flatMap((rule) => [rule.sourceId, rule.targetId]), ...(library.supplements ?? []).map(s => s.assetId)])
  const roleByName = new Map(
    library.assets.flatMap((a) => a.usages.filter((u) => u.roleName).map((u) => [u.roleName, u.roleKey] as const)),
  )
  const roots = [root, ...original.map((c) => c.querySelector('template')?.content).filter((t) => !!t)]
  for (const scope of roots)
    for (const button of scope.querySelectorAll<HTMLElement>('[data-asset],[data-open-source]')) {
      const isSource = button.dataset.openSource !== undefined
      const key = isSource ? 'openSource' : 'asset'
      const oldIndex = Number(button.dataset[key])
      const originalId = originalIds[oldIndex]
      if (!originalId) {
        if (slots.has(oldIndex)) button.dataset[key] = String(slots.get(oldIndex))
        continue
      }
      const row = !isSource && button.closest<HTMLElement>('.record')
      let useKey: string | undefined
      if (row) {
        const fragment = row.querySelector('.ident h3')?.textContent?.split(' · ').slice(1).join(' · ') ?? ''
        const role =
          row.dataset.role === 'public'
            ? ''
            : (roles[Number(row.dataset.role)]?.key ??
              roleByName.get(row.querySelector('[data-mode="role"]')?.textContent || ''))
        useKey = JSON.stringify([row.dataset.scene, fragment, role])
      }
      const id = resolveReportIdentity(originalId, rules, useKey)
      const index = indexById.get(id)
      const asset = assets.get(id)
      const item = deferred.get(id)
      if (!asset && item) {
        button.replaceWith(named('span', item.canonicalName + (item.propProduction?.decision === 'integrated' ? '（随场景／造型制作）' : '（待确认）')))
      } else if (asset && index !== undefined) {
        button.dataset[key] = String(index)
        if (id !== originalId && (row || isSource)) button.textContent = asset.name
        if (row && asset.category === 'character' && id !== originalId)
          row.querySelector('.look-route')?.replaceWith(source(asset, indexById))
      } else if (isSource) {
        button.replaceWith(named('span', '原底图已移除', 'dopi-retired-source'))
      } else {
        // Keep the script readable without a clickable index pointing into a different card.
        if (row && removed.some(a => a.id === id && a.category === 'character')) row.querySelector('.look-route')?.remove()
        button.replaceWith(named('span', button.textContent || ''))
      }
    }
  for (const [index, card] of original.entries()) {
    const asset = assets.get(originalIds[index]!)
    if (!asset) {
      if (slots.has(index)) card.id = 'asset-' + slots.get(index)
      else card.remove()
      continue
    }
    card.id = 'asset-' + indexById.get(asset.id)
    if (affected.has(asset.id) || removed.length) {
      const template = card.querySelector('template')!
      for (const field of [card, template.content]) {
        const route = field.querySelector('.dopi-retired-source')?.closest('.look-route')
        if (route) {
          route.replaceWith(source(asset, indexById))
          if (!asset.dependencies.length) field.querySelector('[data-copy="edit"]')?.closest('.prompt-part')?.remove()
        }
        if (!affected.has(asset.id)) continue
        const originalUsage = field.querySelector('.asset-usage')
        if (originalUsage) originalUsage.replaceWith(usage(asset))
      }
    }
  }
  const container = root.getElementById('catalog-list')!
  for (const asset of added) {
    const index = indexById.get(asset.id)!
    const card = splitCard(asset, index, indexById)
    card.id = 'asset-' + index
    // The upstream reader resolves the template by the original standard name.
    card.querySelector('.asset-title')?.setAttribute('aria-label', asset.canonicalName)
    container.append(card)
  }
  const recordByScene = new Map<string, HTMLElement>()
  for (const record of root.querySelectorAll<HTMLElement>('.record[data-scene]')) {
    const id = record.dataset.scene!
    if (!recordByScene.has(id) || record.dataset.role === 'public') recordByScene.set(id, record)
  }
  for (const [sceneId, record] of recordByScene) {
    const supplements = library.supplements?.filter(s => s.sceneId === sceneId)
    if (!supplements?.length) continue
    const list = named('div', '本场补录　', 'usage')
    for (const row of supplements) {
      const id = resolveReportIdentity(row.assetId, rules)
      const asset = assets.get(id), index = indexById.get(id)
      if (!asset || index === undefined) continue
      const button = named('button', asset.name, 'chip')
      button.dataset.asset = String(index)
      if (row.quote) button.title = row.quote
      list.append(button)
    }
    if (list.children.length) record.append(list)
  }
  const summary = root.querySelector('.mast-inner > p')
  if (summary?.lastChild?.nodeType === Node.TEXT_NODE) summary.lastChild.textContent = ' ' + assets.size + ' 项资产'
  for (const group of dirs)
    group.count = [...assets.values()].filter((a) => categories[a.category] === group.key).length + ' 项'
}
