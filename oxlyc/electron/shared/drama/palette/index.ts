import cinematic from './cinematic.json'

export type DramaPalette = {
  id: string
  name: string
  skillId: string
  colors: Array<{ hex: string; name: string; role: string; cn?: string }>
}

export type PaletteEntry = DramaPalette & { group: string; tags: string }
export type PalettePack = { id: string; name: string; version: string; rows: PaletteEntry[] }

const roles: Record<string, string> = {
  tone1: 'primary tone', tone2: 'secondary tone', shadow: 'shadows', highlight: 'highlights',
  accent: 'accents', mid: 'midtones', transition: 'transitions',
}
const defaultRoles = ['tone1', 'tone2', 'shadow', 'highlight']
const names: Record<string, string[]> = cinematic.names

export function paletteObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function paletteLabel(value: unknown, max = 70): string {
  const label = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''
  if (label.length > max || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(label)) return ''
  return label
}

// A descriptive approximation for an unnamed color in an imported pack.
// The HEX value is always preserved. Author-supplied English names win.
function describe(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  const high = Math.max(r, g, b)
  const spread = high - Math.min(r, g, b)
  if (spread < 12) {
    if (high < 35) return 'Black'
    if (high > 245) return 'White'
    return high < 112 ? 'Charcoal Grey' : high < 184 ? 'Grey' : 'Light Grey'
  }
  const hue = high === r ? (g - b) / spread : high === g ? (b - r) / spread + 2 : (r - g) / spread + 4
  const wheel = ['Red', 'Orange', 'Yellow', 'Lime', 'Green', 'Jade', 'Cyan', 'Azure', 'Blue', 'Violet', 'Magenta', 'Rose']
  const color = wheel[Math.round(hue * 2 + 12) % 12]
  if (color === 'Orange' && high < 156) return 'Brown'
  const modifier = high < 85 ? 'Deep ' : high < 143 ? 'Dark ' : spread / high < .25 ? 'Pale ' : spread / high < .52 ? 'Muted ' : ''
  return modifier + color
}

function paletteColor(value: unknown, index: number): DramaPalette['colors'][number] | undefined {
  const source = paletteObject(value)
  const hex = paletteLabel(typeof value === 'string' ? value : source.hex, 7).toUpperCase()
  if (!/^#[A-F0-9]{6}$/.test(hex)) return
  const label = paletteLabel(source.en || source.name, 55)
  const named = /^[a-zA-Z][a-zA-Z '.-]*$/.test(label)
  const name = named ? label : names[hex]?.[0] || describe(hex)
  const cn = paletteLabel(source.cn || source.zh || (!named && label), 30) || names[hex]?.[1]
  const role = paletteLabel(source.role)
  return { hex, name, ...(cn ? { cn } : {}), role: Object.hasOwn(roles, role) ? role : defaultRoles[index] || 'accent' }
}

export function readDramaPalette(value: unknown): DramaPalette | undefined {
  const source = paletteObject(value)
  const id = paletteLabel(source.id, 32)
  const name = paletteLabel(source.name)
  const skillId = paletteLabel(source.skillId, 90)
  const raw = source.colors
  if (!id || !name || !skillId || !Array.isArray(raw) || raw.length < 2 || raw.length > 10) return
  const colors: DramaPalette['colors'] = []
  for (const item of raw) {
    const color = paletteColor(item, colors.length)
    if (!color) return
    colors.push(color)
  }
  return { id, name, skillId, colors }
}

export function palettePrompt(palette: DramaPalette): string {
  const colors = palette.colors.map(c => c.hex + ' (' + c.name + ')').join(', ')
  const directions = palette.colors.map(c => c.name.toLowerCase() + ' ' + (roles[c.role] || 'accents')).join(', ')
  return 'Color palette: ' + colors + '. Color grading: ' + directions + '.'
}

export const cinematicPaletteLicense = cinematic.credit
export const cinematicPalettePack: PalettePack = {
  id: cinematic.id, name: cinematic.name, version: '',
  rows: cinematic.rows.map(row => {
    const palette = readDramaPalette({ ...row, skillId: cinematic.id })
    if (!palette) throw new Error('内置配色方案无效 ' + row.id)
    return { ...palette, group: row.group, tags: row.tags }
  }),
}

// Assets retain the selected colours even when a later catalog reorganizes groups or tags.
export const builtInDramaPalettes: DramaPalette[] = cinematicPalettePack.rows.map(({ id, name, skillId, colors }) =>
  ({ id, name, skillId, colors }))
