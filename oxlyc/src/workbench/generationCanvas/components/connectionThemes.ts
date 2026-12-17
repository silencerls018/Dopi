export const FLORAL_STYLES = ['rose', 'crimson', 'heart', 'kitten', 'sakura'] as const
export const TECH_STYLES = ['circuit', 'reactor', 'plasma', 'orbit'] as const
export type FloralStyle = typeof FLORAL_STYLES[number]
export type TechStyle = typeof TECH_STYLES[number]
export type DecoratedStyle = FloralStyle | TechStyle | 'plasmaFilm'
type Stops = readonly [string, string, string, string, string]

// Keep the same dyes on the thread, terminals and frame. The pairs are
// tuned separately so a pastel thread still has a silhouette on paper.
const colors: Record<DecoratedStyle, [Stops, Stops]> = {
  plasmaFilm: [
    ['#193773', '#2059b9', '#3981c8', '#4759be', '#253164'],
    ['#254992', '#4074f1', '#9ddafa', '#6969cf', '#293974'],
  ],
  rose: [
    ['#7b1833', '#941137', '#d6223d', '#9d1532', '#72132b'],
    ['#ae1c3e', '#d42b42', '#ff5669', '#bb1a39', '#e62f4a'],
  ],
  crimson: [
    ['#a40217', '#ce071c', '#ed1423', '#d00823', '#a20a1a'],
    ['#ed1524', '#ff3838', '#ff5549', '#ff292b', '#ea1029'],
  ],
  heart: [
    ['#bf377e', '#ff749f', '#ee4c83', '#e55aa8', '#ba408c'],
    ['#ff70ad', '#ffb2d4', '#ff87a8', '#ffc2dc', '#f785ca'],
  ],
  kitten: [
    ['#8e483a', '#db8554', '#c67448', '#d96878', '#a5543a'],
    ['#efa974', '#ffcd92', '#ffbd8e', '#ffa4b0', '#ffc988'],
  ],
  sakura: [
    ['#713e56', '#97526a', '#e6729a', '#986584', '#82445a'],
    ['#ae7079', '#cf819a', '#ffc2d3', '#da8aa2', '#b7758c'],
  ],
  circuit: [
    ['#00635f', '#01968b', '#088173', '#059f85', '#096b70'],
    ['#0cb3b0', '#39ecd5', '#84ffe0', '#38e6ce', '#18bbcc'],
  ],
  reactor: [
    ['#483832', '#cd5713', '#e17504', '#b04911', '#534039'],
    ['#b67239', '#ff983a', '#ffcf62', '#ff8831', '#e08d49'],
  ],
  plasma: [
    ['#353acc', '#6542f4', '#166aec', '#5353df', '#8924e9'],
    ['#786cff', '#869fff', '#65eaff', '#929dff', '#c688ff'],
  ],
  orbit: [
    ['#253d88', '#5279b4', '#3565ac', '#5978c2', '#334d91'],
    ['#749bff', '#99c2fb', '#bfdcff', '#a6baf5', '#858aef'],
  ],
}
export function isDecoratedStyle(art: string): art is DecoratedStyle {
  return Object.hasOwn(colors, art)
}
export function themeColors(art: DecoratedStyle, dark: boolean): Stops {
  return colors[art][dark ? 1 : 0]
}

export function linkAccent(art: string, fallback: string) {
  return isDecoratedStyle(art) ? `light-dark(${colors[art][0][2]}, ${colors[art][1][2]})` : fallback
}

export function revealProgress(ageMs: number, delayMs: number) {
  return Math.min(1, Math.max(0, (ageMs - delayMs) / 550))
}
