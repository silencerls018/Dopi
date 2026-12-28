import { palettePrompt, readDramaPalette, type DramaPalette } from './palette'
import { paletteAdvice } from './palette/recommend'

// Imported examples sometimes come from a web page where every hex value became a link.
const linkedHex = /https?:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/hashtag\/([\da-f]{6})\b(?:\?[\w=&%-]+)?/giu
const swatch = /#[\da-f]{6}\b(?:[ \t]*\([a-z][a-z '.-]*\))?/
const table = new RegExp('(?:\\bcolor palette\\s*:|\\bthe palette is|配色表[：:])\\s*(' +
  swatch.source + '(?:\\s*[,，]\\s*' + swatch.source + ')+)\\s*[.。]?', 'iu')
const colorRole = /\b(?:shadows?|midtones?|transitions?|accents?|reflections?|highlights?|primary tone|secondary tone)$/iu

// Preserve the names from the supplied film examples when a link carries only
// the hex triplet. Names written next to a colour always take precedence.
const filmNames: Record<string, string> = {
  '#343D42': 'Slate Charcoal', '#597D94': 'Celestial Blue', '#B87C38': 'Amber Ochre',
  '#A64F42': 'Weathered Vermilion', '#E9DCC2': 'Warm Ivory',
  '#14191F': 'Graphite Black', '#354B65': 'Cobalt Blue', '#587E91': 'Steel Blue',
  '#C84973': 'Raspberry Magenta', '#D9E5E8': 'Porcelain White',
  '#22241F': 'Charcoal Black', '#484B43': 'Graphite Gray', '#73766B': 'Mineral Gray',
  '#A5A79B': 'Dusty Silver', '#D1D2C7': 'Aged Off-White',
  '#22282E': 'Graphite Charcoal', '#536D80': 'Steel Blue', '#9C7965': 'Copper Brown',
  '#C8A44D': 'Mustard Gold', '#D8DFE2': 'Silver Gray',
  '#302B3D': 'Plum Charcoal', '#637A65': 'Cypress Green', '#B88B49': 'Antique Gold',
  '#8E4B59': 'Faded Burgundy', '#E8DCC5': 'Warm Marble',
}

export function plainHex(text: string) {
  return text.replace(linkedHex, (_, code: string) => '#' + code.toUpperCase())
}

// Only remove grading adjacent to the labelled table. Keep the contrast, lighting,
// camera and material clauses, even if they use the same colour words.
export function splitFilmPalette(text: string) {
  const clean = plainHex(text)
  const match = table.exec(clean)
  if (!match) return { before: clean.trim(), after: '', palette: undefined }
  const before = clean.slice(0, match.index).trim()
  const tail = clean.slice(match.index + match[0].length).trim()
  const grading = tail.match(/^(?:Color grading|调色)\s*[:：]\s*([^\r\n.!?。]+)[.。]?/i)
  const clauses = (grading?.[1] ?? tail).split(/,\s*/u)
  const colors = match[1].match(/#[a-f\d]{6}(?:[ \t]*\([a-z][a-z '.-]*\))?/giu) ?? []
  const roles = colors.length === 5 ? ['shadow', 'mid', 'transition', 'accent', 'highlight'] :
    colors.length === 4 ? ['tone1', 'tone2', 'shadow', 'highlight'] :
    colors.length === 3 ? ['shadow', 'mid', 'highlight'] : ['shadow', 'highlight']
  const palette = readDramaPalette({
    id: 'film', skillId: 'asset-prompt', name: '提示词配色',
    colors: colors.map((token, i) => {
      const name = token.match(/\(([^)]+)\)/u)?.[1] || filmNames[token.slice(0, 7).toUpperCase()]
      const label = clauses[i]?.match(/\b(primary tone|secondary tone|shadows|midtones|transitions|accents|highlights)$/iu)?.[1]
      const role = grading && label ? ({ 'primary tone': 'tone1', 'secondary tone': 'tone2', shadows: 'shadow',
        midtones: 'mid', transitions: 'transition', accents: 'accent', highlights: 'highlight' } as Record<string, string>)[label.toLowerCase()] : undefined
      return { hex: token.slice(0, 7), name, role: role || roles[i] }
    }),
  })
  const unlabelledGrade = tail.match(/^[^.\n]{0,250}\bshadows?\b[^.\n]{0,160}\bhighlights?\./iu)
  const after = grading ? tail.slice(grading[0].length).trim() : unlabelledGrade ? tail.slice(unlabelledGrade[0].length).trim() :
    clauses.filter(part => !colorRole.test(part.trim())).join(', ').trim()
  return { before, after, palette }
}

// A model can return a subject with no catalogue match. Keep a neutral range,
// without inventing a story theme or taking colours from another project.
const neutral: DramaPalette = {
  id: 'neutral', name: '中性灰阶', skillId: 'asset-prompt',
  colors: [
    { hex: '#242527', name: 'Soft Black', role: 'shadow' },
    { hex: '#575A5E', name: 'Graphite Grey', role: 'mid' },
    { hex: '#898B8C', name: 'Neutral Grey', role: 'transition' },
    { hex: '#B0B1AE', name: 'Silver Grey', role: 'accent' },
    { hex: '#E4E3DF', name: 'Warm White', role: 'highlight' },
  ],
}
export function filmColorText(genre: string, palette?: DramaPalette) {
  return palettePrompt(palette ?? paletteAdvice({ fields: { genre: { value: genre, source: 'manual' } } })?.choice ?? neutral)
}
