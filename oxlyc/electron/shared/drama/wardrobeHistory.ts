import type { RawProject } from './originalBreakdownMerge'

const continuity = /借穿|借[来用]|换回|穿回|披上|套上|归还|同款|来时|原先|先前|原来|之前|最初|(?:的|那件|那身|那套)[^。！？\n]{0,12}(?:衣|衫|裤|裙|外套|制服|工装|西装|大衣|鞋|帽)|\b(?:borrow(?:s|ed)?|back into|previous|original|arrived in)\b|['’]s\s/iu
const clothing = /衣|衫|穿|披|装|服|外套|夹克|背心|裙|裤|鞋|靴|帽|袍|围巾|T恤|\b(?:clothes|outfit|shirt|jacket|suit|dress|coat|shoes)\b/iu

// The identity catalog omits scene-by-scene fits. Include only the accepted rows
// for people actually named in a clothing continuity request. Never copy dialogue.
export function priorWardrobe(raw: RawProject | null, text: string) {
  if (!raw || !Array.isArray(raw.roles) || !Array.isArray(raw.rows) || !continuity.test(text) || !clothing.test(text)) return
  const aliases = new Map<string, string | null>()
  const names = new Map<string, string>()
  for (const role of raw.roles) {
    if (typeof role?.name !== 'string' || typeof role.key !== 'string') continue
    const name = role.name.trim()
    names.set(role.key, name)
    for (const alias of [name, name.split(/[·•・\s]/u)[0]]) {
      if (alias.length < 2) continue
      const previous = aliases.get(alias)
      aliases.set(alias, previous === undefined || previous === role.key ? role.key : null)
    }
  }
  const wanted = new Set<string>()
  // A full name takes priority over a shared given name or a shorter substring.
  let remaining = text
  for (const [alias, key] of [...aliases].sort(([a], [b]) => b.length - a.length)) {
    if (!remaining.includes(alias)) continue
    const parts = remaining.split(alias)
    if (key && parts.slice(1).some((after, i) =>
      !(/[a-z]$/iu.test(parts[i]) && /^[a-z]/iu.test(alias)) && !(/[a-z]$/iu.test(alias) && /^[a-z]/iu.test(after)))) wanted.add(key)
    remaining = parts.join(' ')
  }
  if (!wanted.size) return
  const rows = raw.rows.flatMap(row => {
    if (!wanted.has(row?.role_key) || typeof row.fit !== 'string' || !clothing.test(row.fit)) return []
    return [{ role_key: row.role_key, name: names.get(row.role_key), sc: row.sc, asset: row.asset, fit: row.fit }]
  })
  if (rows.length) return { guide: '按人物和时点核对已登记的穿着。多套候选无法区分时保留缺项，不默认最近一套。', rows }
}
