/** Resolve people mentioned on screen against the project register. A group asset may cover several people. */
export type BlockingRole = { id: string; name: string; aliases?: string[]; coach?: boolean }
const norm = (s: string) => s.trim().toLowerCase()
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
const aliasCue = /改名(?:为|叫)?|更名|化名|曾用名|原名|又名|别名|真名|另一个身份|同一(?:个)?人|化身为|changed (?:his|her|their) name to|now known as|formerly known as|formerly named|alias of|also known as/iu
const groupCue = /群像|群演|人群|群体|群众|众人|球迷|观众席|crowd|ensemble/iu
const parts = (s: string) => s.split(/\s*[/／、|｜,，·]\s*/u).map(v => v.trim()).filter(Boolean)
function mention(text: string, name: string) {
  if (!name) return -1
  if (!/[a-z]/iu.test(name)) return text.indexOf(name)
  return text.search(new RegExp('(?<![a-z0-9])' + escaped(name) + '(?![a-z0-9])', 'iu'))
}
const firstName = (s: string) => /^[a-z][a-z'’-]+\s+[a-z]/iu.test(s) ? s.split(/\s/u)[0] : ''
const actorNouns = /裁判员?|队医|救护人员|医护人员|急救员|记者|解说员|观众|球迷|教练|保安|警察|乘客|服务员|路人|司机/gu
/** Keep preamble/bible identity declarations along with their immediate antecedent. */
export function blockingIdentityContext(script: string): string {
  const clauses = script.split(/[\n。！？；;]/u).map(s => s.trim()).filter(Boolean)
  return clauses.flatMap((line,i) => aliasCue.test(line)
    ? [(/(?:他|她)(?:曾经?|已经|后来|现已|就)?(?:改名|化名|更名)|\b(?:he|she|they) (?:changed|is now known)/iu.test(line) && i
      ? clauses[i-1].slice(-200) + ' ' : '') + line.slice(0, 600)] : []).join('\n')
}
// Only use explicit identity statements. Slashes also occur in pairs, lists and ensemble assets.
function samePerson(names: string[], identityLines: string[]) {
  if (names.length !== 2 || names.some(name => groupCue.test(name))) return false
  return identityLines.some(line => {
    const cue = aliasCue.exec(line)
    if (!cue) return false
    const before = line.slice(0, cue.index)
    const after = line.slice(cue.index + cue[0].length).replace(/^[为叫作是：:\s"“]+/u, '')
    const has = (text: string, name: string) => [name, firstName(name)].filter(Boolean).some(v => mention(text, v) >= 0)
    return names.some((name,i) => has(before, name) && [names[1-i],firstName(names[1-i])].some(v => v && mention(after,v) === 0))
  })
}
function options(role: BlockingRole) {
  const bracket = role.name.match(/^([^（(]+)[（(](?:含|包括)?([^）)]+)[）)]$/u)
  if (bracket && groupCue.test(bracket[1])) {
    const members = parts(bracket[2])
    return { names: [bracket[1].trim(), ...members], ensemble: true }
  }
  const names = role.name.split(/\s*[/／]\s*/u).map(s => s.trim()).filter(Boolean)
  return { names, ensemble: names.length > 1 }
}
export function resolveOnScreenCast(names: string[], stage: string[], roster: BlockingRole[], identityContext: string) {
  const evidence = [...stage, ...names].join('\n')
  const identityLines = identityContext.split('\n').filter(Boolean)
  const entries: { id: string; name: string; aliases: string[] }[] = []
  for (const role of roster) {
    const { names: variants, ensemble } = options(role)
    const aliases = role.aliases?.filter(name => !/[／/、]|群像/u.test(name)) ?? []
    const identity = samePerson(variants, identityLines)
    if (identity || !ensemble) {
      for (const name of variants) entries.push({ id: role.id, name, aliases: identity ? [] : aliases })
    } else {
      for (const name of variants) {
        // "观众席旁" and "记者证" are locations/objects, not evidence of a crowd or a reporter.
        if (groupCue.test(role.name) && !names.some(n => norm(n) === norm(name))) continue
        entries.push({ id: norm(name), name, aliases: [] })
      }
    }
  }
  // Named speakers and action subjects can exist before the project has an asset library.
  for (const name of names) {
    if (!name || name.length > 80 || Object.prototype.hasOwnProperty.call(Object.prototype, name)) continue
    if (!entries.some(row => [row.name, ...row.aliases].some(v => norm(v) === norm(name)))) {
      entries.push({ id: norm(name), name, aliases: [] })
    }
  }
  // With no asset register yet, an explicit two-name introduction can still supply a stable identity.
  const latinName = /(?<![A-Za-z])([A-Z][A-Z'’-]+(?:[ \t]+[A-Z][A-Z'’-]+)?)(?![A-Za-z])/gu
  for (const line of identityLines) {
    const cue = aliasCue.exec(line)
    if (!cue) continue
    const original = [...line.slice(0,cue.index).matchAll(latinName)].at(-1)?.[1]
    const later = line.slice(cue.index + cue[0].length).replace(/^[为叫作是：:\s"“]+/u, '').match(/^[A-Z][A-Z'’-]+(?:[ \t]+[A-Z][A-Z'’-]+)?/u)?.[0]
    if (!original || !later || !samePerson([original, later], [line])) continue
    const forms = [original,later]
    const candidate = (row: {name:string}) => forms.some(v => norm(v) === norm(row.name) || v === firstName(row.name) || firstName(v) === row.name)
    if (roster.length && !entries.some(candidate)) continue
    const sharedId = entries.find(row => candidate(row) && roster.some(r => r.id === row.id))?.id || norm(original)
    for (const row of entries.filter(candidate)) row.id = sharedId
    for (const name of forms) if (!entries.some(row => row.name === name)) entries.push({id:sharedId,name,aliases:[]})
  }
  const distinct = new Map<string, Set<string>>()
  for (const { name } of entries) {
    const short = norm(firstName(name))
    if (!short) continue
    const matching = distinct.get(short) ?? new Set()
    matching.add(norm(name))
    distinct.set(short, matching)
  }
  const matched = new Map<string, { id: string; name: string; at: number }>()
  for (const row of entries) {
    if (distinct.get(norm(row.name))?.size === 1) continue
    const short = firstName(row.name)
    const aliases = [row.name, ...row.aliases]
    if (short && distinct.get(norm(short))?.size === 1) aliases.push(short)
    const positions = aliases.map(v => mention(evidence, v)).filter(i => i >= 0)
    if (!positions.length) continue
    const at = Math.min(...positions)
    // For a documented identity change use the name spoken/seen in this scene's timeline.
    const prev = matched.get(row.id)
    if (!prev || at < prev.at) matched.set(row.id, { id: row.id, name: row.name, at })
  }
  return [...matched.values()].sort((a,b) => a.at-b.at).map(({ id, name }) => ({
    id, name, ...(roster.some(role => role.id === id && role.coach) && { coach: true }),
  }))
}

/** Capture screenplay introductions, not arbitrary capitalized titles, locations or props. */
export function introducedPeople(clause: string): string[] {
  const names: string[] = []
  const personCue = /(?:对手(?:球员)?|球员|队长|主角|男主|女主|伤员|裁判|队医|记者|教练|警察|男子|女子|男孩|女孩|男人|女人)\s*[（(：:]?\s*([A-Z][A-Za-z'’-]+(?:[ \t]+[A-Z][A-Za-z'’-]+){0,2})/gu
  for (const match of clause.matchAll(personCue)) names.push(match[1].trim())
  for (const match of clause.matchAll(/(?<![a-zA-Z])([A-Z][A-Za-z'’-]+(?:[ \t]+[A-Z][A-Za-z'’-]+){0,2})\s*(?=(?:[（(][^）)]{1,35}[）)])?\s*(?:站|坐|倚|靠在|躺|蹲|跪|挡|受伤|倒地|倒在|倒下|倒卧|失去意识|抱住|摔倒|撞上|被撞|被抬|冲向|走到|滑向|身穿|穿着|正要|扑倒|握住))/gu)) names.push(match[1].trim())
  // If the script identifies a referee/medic by name, use that name once.
  for (const match of clause.matchAll(actorNouns)) {
    const start = match.index!
    const around = clause.slice(Math.max(0, start - 44), start + match[0].length + 44)
    if (names.some(name => new RegExp(escaped(match[0]) + '\\s*[（(：:]?\\s*' + escaped(name) + '|' + escaped(name) + '\\s*[（(]\\s*' + escaped(match[0]), 'iu').test(around))) continue
    if (match[0] === '观众' && /^席(?:上|中|内)?(?:尖叫|欢呼|沸腾|爆发|站起|起立|躁动)/u.test(clause.slice(start + 2))) { names.push('观众'); continue }
    if (/^(?:员?席|区|室|台|证|车|制服|哨|口哨|通道|入口|手册|的(?:声音|哨声|喊声|口哨))/u.test(clause.slice(start + match[0].length))) continue
    if (new RegExp(escaped(match[0]) + '(?:们|员|正|仍|立即|立刻|一边|赶紧|随即|已经|连忙|一起|纷纷)?(?:站|坐|冲|跑|跪|蹲|聚|退|赶|上前|扶|检查|围|进入|举|走|吹哨|吹响|挥|分开|拉开|倒|拦|抬|挤|看向|起身)', 'u').test(clause.slice(start))) names.push(match[0])
  }
  return names
}
