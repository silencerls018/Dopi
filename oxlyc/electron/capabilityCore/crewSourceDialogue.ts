import type { Issue, Performance } from './crewDeliveryContract'

// An unlabelled quotation may be a sign, an instruction or quoted writing.
// Only identify a line when the frozen screenplay provides a speaker.
const quotes = /“([^”\r\n]+)”|「([^」\r\n]+)」|『([^』\r\n]+)』|‘([^’\r\n]+)’|"([^"\r\n]+)"/gu
const speaker = /^(?:\[(VO|OS)\]\s*)?(?:【([^】\r\n]+)】|([^：:（(，。！？；“”「」『』"\r\n]{1,40}?))(?:\s*[（(][^（）()\r\n]+[）)])?$/iu
const speechVerb = /(?:轻声|低声|大声)?(?:说道|说|问道|问|答道|回答|喊道|喊|念道|念出)$/u
type SpokenLine = { text: string; certain: boolean; direct: boolean; number: number; name: string }

function quoteText(match: RegExpMatchArray): string { return match.slice(1).find(value => value !== undefined)! }

function spokenLines(source: string, firstLine: number, cast: Set<string>): SpokenLine[] {
  function resolve(prefix: string) {
    const label = speaker.exec(prefix.trim())
    if (!label) return undefined
    const raw = (label[2] || label[3]).trim(), name = cast.has(raw) ? raw : raw.replace(speechVerb, '').trim()
    const tagged = Boolean(label[1]) || /^(旁白|画外音)$/u.test(name)
    const direct = !tagged && !/[（(]|念出|念道/u.test(prefix)
    return tagged || cast.has(name) ? { name, tagged, direct, verb: name !== raw } : undefined
  }
  return source.split(/\r?\n/u).flatMap((line, index) => {
    const found: SpokenLine[] = []
    let previousEnd = 0
    for (const match of line.matchAll(quotes)) {
      const prefix = line.slice(previousEnd, match.index).split(/[。！？；;]/u).at(-1)!.trim()
      previousEnd = match.index! + match[0].length
      const colon = /[:：]$/u.test(prefix)
      const who = resolve(colon ? prefix.slice(0, -1) : prefix)
      if (who && (colon || who.verb)) found.push({ text: quoteText(match), certain: true, direct: who.direct, number: firstLine + index, name: who.name })
    }
    if (found.length || previousEnd) return found
    const label = /^\s*([^：:]+)[：:]\s*(.+)$/u.exec(line)
    const who = label && resolve(label[1])
    if (!label || !who) return []
    const body = label[2].trim()
    // A bare NAME: line can mix blocking directions into its prose. Report a
    // difference for review only. Explicit VO/OS lines also need no quotation.
    if (/[(（[【]/u.test(body)) return []
    return [{ text: body, certain: who.tagged, direct: false, number: firstLine + index, name: who.name }]
  })
}

function characterCounts(text: string) {
  const counts = new Map<string, number>()
  for (const character of text) counts.set(character, (counts.get(character) ?? 0) + 1)
  return counts
}

/** Compare only explicit speech in the immutable scene selected by the director.
 * No inference of a speaker, wording, timing or inside/outside-the-frame status. */
export function sourceDialogueCoverage(source: string, firstLine: number, names: string[], events: Performance[]) {
  const missing: Issue[] = [], notices: Issue[] = []
  if (!Array.isArray(events) || events.some(event => !event || typeof event.text !== 'string')) return { missing, notices }
  const cast = new Set(names)
  const lines = spokenLines(source, firstLine, cast)
  if (!lines.length) return { missing, notices }
  const body = events.map(event => event.text).join('')
  const spoken = events.flatMap(event => [...event.text.matchAll(quotes)].map(quoteText)).join('')
  const fragments = new Map<string, string[]>()
  const sourceSpeakers = new Map<string, Set<string>>(), actualSpeakers = new Map<string, Set<string>>()
  function recordSpeaker(table: Map<string, Set<string>>, line: SpokenLine) {
    const speakers = table.get(line.text)
    if (speakers) speakers.add(line.name)
    else table.set(line.text, new Set([line.name]))
  }
  for (const line of lines) recordSpeaker(sourceSpeakers, line)
  for (const part of spokenLines(events.map(event => event.text).join('\n'), 1, cast)) {
    if (part.direct) recordSpeaker(actualSpeakers, part)
    const list = fragments.get(part.name)
    if (list) list.push(part.text)
    else fragments.set(part.name, [part.text])
  }
  const voices = new Map([...fragments].map(([name, parts]) => [name, parts.join('')]))
  const voiceCursors = new Map<string, number>()
  const characters = characterCounts(body)
  // Keep separate cursors for repeated identical lines, irrespective of how
  // parallel reactions are ordered in the event list.
  const cursors = new Map<string, { body: number; spoken: number; definiteCopies: number }>()
  for (const line of lines) {
    const cursor = cursors.get(line.text) ?? { body: 0, spoken: 0, definiteCopies: 0 }
    const definiteCopies = cursor.definiteCopies + Number(line.certain)
    const inBody = body.indexOf(line.text, cursor.body)
    const inSpeech = spoken.indexOf(line.text, cursor.spoken)
    const voiceKey = line.name + '\0' + line.text
    const inVoice = voices.get(line.name)?.indexOf(line.text, voiceCursors.get(voiceKey) ?? 0) ?? -1
    if (inVoice >= 0) voiceCursors.set(voiceKey, inVoice + line.text.length)
    const actual = actualSpeakers.get(line.text)
    if (line.direct && inVoice < 0 && actual?.size === 1 && sourceSpeakers.get(line.text)?.size === 1 && !actual.has(line.name)
      && inBody === body.indexOf(line.text) && inBody >= 0 && body.indexOf(line.text, inBody + line.text.length) < 0) {
      notices.push({ path: 'acting.events', message: '固定原文第' + line.number + '行由' + line.name + '说“' + line.text.slice(0, 160)
        + '”，表演稿将这句完整台词标给' + [...actual][0] + '，请核对说话人。' })
    }
    if (inBody < 0 && inSpeech < 0 && inVoice < 0) {
      const issue = { path: 'acting.events', message: '请对照固定原文第' + line.number + '行 ' + line.name + ' 的台词“' + line.text.slice(0, 160) + '”，核对本轮各表演事件中的字词、标点及出现次数。' }
      // Before the camera schedules parallel beats, event order is only a hint.
      // A character missing even from the entire acting draft is conclusive.
      const deficit = [...characterCounts(line.text)].some(([char, count]) => count * definiteCopies > (characters.get(char) ?? 0))
      if (line.certain && deficit) missing.push(issue)
      else notices.push(issue)
    }
    cursors.set(line.text, {
      body: inBody < 0 ? cursor.body : inBody + line.text.length,
      spoken: inSpeech < 0 ? cursor.spoken : inSpeech + line.text.length,
      definiteCopies,
    })
  }
  return { missing, notices }
}
