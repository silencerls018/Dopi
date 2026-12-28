import { getUiTextLocale } from '../../../../electron/i18n/uiText'
import { cinematicPalettePack, type DramaPalette, type PalettePack } from '../../../../electron/shared/drama/palette'
import { paletteGroups, paletteNames, paletteTones } from '../../../i18n/locales/dramaAssets/palettes'

export function palettePackLabel(pack: PalettePack) {
  return pack === cinematicPalettePack && getUiTextLocale() === 'en' ? 'Cinematic Palette' : pack.name
}

export function paletteGroupLabel(pack: PalettePack, group: string) {
  if (pack !== cinematicPalettePack || getUiTextLocale() !== 'en') return group
  return paletteGroups[group as keyof typeof paletteGroups] ?? group
}

// A saved choice may have been cloned, or a newer, imported pack can reuse an ID.
const builtinRows = new Map(cinematicPalettePack.rows.map(row => [row.id, row]))
export function paletteLabel(value: DramaPalette) {
  if (getUiTextLocale() !== 'en' || value.skillId !== cinematicPalettePack.id) return value.name
  const original = builtinRows.get(value.id)
  if (!original || original.name !== value.name || original.colors.length !== value.colors.length ||
    original.colors.some((color, i) => color.hex !== value.colors[i].hex)) return value.name
  const parts = /^(.+?)( [ⅠⅡⅢ])?(?: · ([浅中深]))?$/u.exec(value.name)
  if (!parts) return value.name
  const title = paletteNames[parts[1] as keyof typeof paletteNames]
  const tone = paletteTones[parts[3] as keyof typeof paletteTones]
  return title ? title + (parts[2] ?? '') + (tone ? ' · ' + tone : '') : value.name
}
