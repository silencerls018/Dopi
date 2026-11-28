import React from 'react'
import * as cuteAssets from './cuteCursorAssets'
import * as phingerAssets from './phingerCursorAssets'
import * as blueArchiveAssets from './blueArchiveCursorAssets'

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

// Official cursor SVG sources downloaded from the upstream projects. Only the documented
// Bibata palette placeholders and output size are resolved here; path geometry is unchanged.
// Attribution and exact revisions: docs/licenses/canvas-cursor-presets.md
const bibataPath = 'M201.163 133.54L201.149 133.528L201.134 133.515L91.6855 36.4935C86.5144 31.7659 81.4269 27.9549 76.5421 25.525C71.7671 23.1497 66.0861 21.5569 60.4133 23.1213C54.3118 24.8039 50.4875 29.4674 48.3639 34.759C46.3122 39.8715 45.4999 46.2787 45.4999 53.5383L45.4999 200.431V200.493L45.5008 200.555C45.6218 208.862 50.4279 217.843 55.9963 223.894C58.8934 227.043 62.5163 229.986 66.6704 231.742C70.9172 233.537 76.217 234.254 81.4691 231.884C85.7536 229.951 89.6754 226.055 92.8565 222.651C94.6841 220.695 96.8336 218.252 99.0355 215.749C100.71 213.847 102.414 211.91 104.03 210.126C112.189 201.122 121.346 192.286 132.161 187.407C143.013 182.511 155.809 181.375 167.963 181.146C170.959 181.089 173.85 181.087 176.65 181.085H176.663H176.686C179.447 181.083 182.164 181.081 184.662 181.019C189.231 180.906 194.643 180.609 198.777 178.88C208.711 174.723 210.972 163.838 210.753 156.445C210.521 148.596 207.57 139.272 201.163 133.54Z'
const bibataModernIce = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 256 256"><path d="${bibataPath}" fill="#fff" stroke="#111" stroke-width="17"/></svg>`)
const bibataModernClassic = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 256 256"><path d="${bibataPath}" fill="#111" stroke="#fff" stroke-width="17"/></svg>`)
const capitaineDark = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><filter id="a" color-interpolation-filters="sRGB" height="1.271528" width="1.440622" x="-.220311" y="-.135764"><feGaussianBlur stdDeviation=".90509356"/></filter><g stroke-width=".758851"><path d="m3.2341734 2.0073307v12.1416143c.000038.397319.3615318.758813.7588509.758851 0 0 2.9462994-.955727 2.8277289-.922262l1.9388034 2.961674c.223603.224058.5944686.284197.8774214.142284l.765271-.363929c.248857-.120991.420092-.387363.426853-.663995l-.663903-3.53346 2.720609-1.272282c.277345-.280532.277345-.786602 0-1.067134l-8.3473596-8.7267854c-.6222501-.62225019-1.3170237-.178034-1.304275.5454241z" filter="url(#a)" opacity=".2"/><path d="m3.2341734 2.0073307v12.1416143c.000038.397319.3615318.758813.7588509.758851 0 0 2.9462994-.955727 2.8277289-.922262l1.9388034 2.961674c.223603.224058.5944686.284197.8774214.142284l.765271-.363929c.248857-.120991.420092-.387363.426853-.663995l-.663903-3.53346 2.720609-1.272282c.277345-.280532.277345-.786602 0-1.067134l-8.3473596-8.7267854c-.6222501-.62225019-1.3170237-.178034-1.304275.5454241z" fill="#fff"/><path d="m3.9930243 14.139217v-12.1416148l8.3473597 8.7267858-2.934036 1.485708.692224 3.866308-.7935913.339365-2.1759443-3.198814z" fill="#1a1a1a"/></g></svg>`)
const capitaineLight = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><filter id="a" color-interpolation-filters="sRGB" height="1.271528" width="1.440622" x="-.220311" y="-.135764"><feGaussianBlur stdDeviation=".90509356"/></filter><g stroke-width=".758851"><path d="m3.2341734 2.0073307v12.1416143c.000038.397319.3615318.758813.7588509.758851 0 0 2.9462994-.955727 2.8277289-.922262l1.9388034 2.961674c.223603.224058.5944686.284197.8774214.142284l.765271-.363929c.248857-.120991.420092-.387363.426853-.663995l-.663903-3.53346 2.720609-1.272282c.277345-.280532.277345-.786602 0-1.067134l-8.3473596-8.7267854c-.6222501-.62225019-1.3170237-.178034-1.304275.5454241z" filter="url(#a)" opacity=".2"/><path d="m3.2341734 2.0073307v12.1416143c.000038.397319.3615318.758813.7588509.758851 0 0 2.9462994-.955727 2.8277289-.922262l1.9388034 2.961674c.223603.224058.5944686.284197.8774214.142284l.765271-.363929c.248857-.120991.420092-.387363.426853-.663995l-.663903-3.53346 2.720609-1.272282c.277345-.280532.277345-.786602 0-1.067134l-8.3473596-8.7267854c-.6222501-.62225019-1.3170237-.178034-1.304275.5454241z" fill="#1a1a1a"/><path d="m3.9930243 14.139217v-12.1416148l8.3473597 8.7267858-2.934036 1.485708.692224 3.866308-.7935913.339365-2.1759443-3.198814z" fill="#fefefe"/></g></svg>`)

export type CanvasCursorCategoryId =
  | 'animal'
  | 'pixel'
  | 'anime'
  | 'future'
  | 'minimal'
  | 'dark'
  | 'colorful'
  | 'cute'
  | 'apple'

export type CanvasCursorRole =
  | 'default'
  | 'pointer'
  | 'text'
  | 'grab'
  | 'grabbing'
  | 'move'
  | 'crosshair'
  | 'notAllowed'
  | 'wait'
  | 'resizeHorizontal'
  | 'resizeVertical'
  | 'resizeDiagonalA'
  | 'resizeDiagonalB'
  | 'zoomIn'
  | 'zoomOut'

export type CanvasCursorSet = Record<CanvasCursorRole, string>

export type CanvasCursorPreset = {
  id: string
  name: string
  preview: string
  css: string
  categories: CanvasCursorCategoryId[]
  source: 'System' | 'Bibata' | 'Capitaine' | 'Catppuccin' | 'Apple Catppuccin' | 'Kenney' | 'Phinger' | 'Blue Archive'
  featured?: boolean
  cursors?: CanvasCursorSet
}

const CURSOR_ROLES: CanvasCursorRole[] = [
  'default', 'pointer', 'text', 'grab', 'grabbing', 'move', 'crosshair', 'notAllowed', 'wait',
  'resizeHorizontal', 'resizeVertical', 'resizeDiagonalA', 'resizeDiagonalB', 'zoomIn', 'zoomOut',
]

function cursorUrl(url: string, hotspotX: number, hotspotY: number, fallback: string): string {
  return `url("${url}") ${hotspotX} ${hotspotY}, ${fallback}`
}

function nativeCursorSet(defaultCss: string): CanvasCursorSet {
  return {
    default: defaultCss,
    pointer: 'pointer',
    text: 'text',
    grab: 'grab',
    grabbing: 'grabbing',
    move: 'move',
    crosshair: 'crosshair',
    notAllowed: 'not-allowed',
    wait: 'wait',
    resizeHorizontal: 'ew-resize',
    resizeVertical: 'ns-resize',
    resizeDiagonalA: 'nwse-resize',
    resizeDiagonalB: 'nesw-resize',
    zoomIn: 'zoom-in',
    zoomOut: 'zoom-out',
  }
}

function roleArtwork(role: CanvasCursorRole): string {
  switch (role) {
    case 'pointer': return '<path d="M11 3v13l-3-3c-3-2-5 2-3 4l6 8c2 3 11 2 12-3l1-8c.3-3-4-4-5-1l-.6 3V9c0-3-4-3-5 0V5c0-3-4-3-5 0v6"/>'
    case 'text': return '<path d="M9 4h14M9 28h14M16 4v24" fill="none" stroke-width="3"/>'
    case 'grab': return '<path d="M7 15v-4c0-3 4-3 4 0V7c0-3 4-3 4 0v4V6c0-3 4-3 4 0v6-3c0-3 4-3 4 0v9c0 9-13 12-17 4l-3-5c-2-3 2-5 4-2z"/>'
    case 'grabbing': return '<path d="M8 14V9c0-3 4-3 4 0V6c0-3 4-3 4 0v5-3c0-3 4-3 4 0v4-2c0-3 4-3 4 0v8c0 9-13 12-17 4l-3-5c-2-3 2-5 4-3z"/>'
    case 'move': return '<path d="M16 2l5 6h-3v6h6v-3l6 5-6 5v-3h-6v6h3l-5 6-5-6h3v-6H8v3l-6-5 6-5v3h6V8h-3z"/>'
    case 'crosshair': return '<circle cx="16" cy="16" r="7" fill="none" stroke-width="2"/><path d="M16 2v8m0 12v8M2 16h8m12 0h8" fill="none" stroke-width="2"/>'
    case 'notAllowed': return '<circle cx="16" cy="16" r="12" fill="none" stroke-width="4"/><path d="M7 7l18 18" fill="none" stroke-width="4"/>'
    case 'wait': return '<path d="M9 3h14v4c0 4-3 7-6 9 3 2 6 5 6 9v4H9v-4c0-4 3-7 6-9-3-2-6-5-6-9z"/><path d="M12 7h8M12 25h8" fill="none" stroke-width="2"/>'
    case 'resizeHorizontal': return '<path d="M2 16l7-6v4h14v-4l7 6-7 6v-4H9v4z"/>'
    case 'resizeVertical': return '<path d="M16 2l6 7h-4v14h4l-6 7-6-7h4V9h-4z"/>'
    case 'resizeDiagonalA': return '<path d="M5 3h9l-3 3 15 15 3-3v9h-9l3-3L8 9l-3 3z"/>'
    case 'resizeDiagonalB': return '<path d="M18 3h9v9l-3-3L9 24l3 3H3v-9l3 3L21 6z"/>'
    case 'zoomIn': return '<circle cx="13" cy="13" r="9"/><path d="M19 19l9 9M8 13h10m-5-5v10" fill="none" stroke-width="3"/>'
    case 'zoomOut': return '<circle cx="13" cy="13" r="9"/><path d="M19 19l9 9M8 13h10" fill="none" stroke-width="3"/>'
    default: return '<path d="M4 2l3 25 6-7 5 9 5-3-5-9 9-1z"/>'
  }
}

function vectorCursorSet(fill: string, stroke: string, defaultCss?: string): CanvasCursorSet {
  const fallback = nativeCursorSet(defaultCss ?? 'default')
  return Object.fromEntries(CURSOR_ROLES.map((role) => {
    if (role === 'default' && defaultCss) return [role, defaultCss]
    const svg = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><g fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${roleArtwork(role)}</g></svg>`)
    const centered = ['text', 'move', 'crosshair', 'notAllowed', 'wait', 'resizeHorizontal', 'resizeVertical', 'resizeDiagonalA', 'resizeDiagonalB'].includes(role)
    return [role, cursorUrl(svg, centered ? 16 : 4, centered ? 16 : 3, fallback[role])]
  })) as CanvasCursorSet
}

function pixelCursorSet(): CanvasCursorSet {
  const fallback = nativeCursorSet('default')
  const hotspots: Record<CanvasCursorRole, [number, number]> = {
    default: [2, 2], pointer: [16, 28], text: [16, 16], grab: [16, 16], grabbing: [16, 16], move: [16, 16],
    crosshair: [16, 16], notAllowed: [16, 16], wait: [16, 16], resizeHorizontal: [16, 16], resizeVertical: [16, 16],
    resizeDiagonalA: [16, 16], resizeDiagonalB: [16, 16], zoomIn: [16, 16], zoomOut: [16, 16],
  }
  return Object.fromEntries(CURSOR_ROLES.map((role) => {
    const source = cuteAssets[`pixel_${role}` as keyof typeof cuteAssets]
    const wrapped = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 16 16"><image href="${source}" width="16" height="16" style="image-rendering:pixelated"/></svg>`)
    return [role, cursorUrl(wrapped, hotspots[role][0], hotspots[role][1], fallback[role])]
  })) as CanvasCursorSet
}

function animalCursorSet(asset: string, accent: string): CanvasCursorSet {
  const fallback = nativeCursorSet('default')
  return Object.fromEntries(CURSOR_ROLES.map((role) => {
    const centered = ['text', 'move', 'crosshair', 'notAllowed', 'wait', 'resizeHorizontal', 'resizeVertical', 'resizeDiagonalA', 'resizeDiagonalB'].includes(role)
    const svg = svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><image href="${asset}" x="10" y="9" width="22" height="22" preserveAspectRatio="xMidYMid meet"/><g fill="white" stroke="#2f2930" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round">${roleArtwork(role)}</g><circle cx="27" cy="27" r="3" fill="${accent}" stroke="white" stroke-width="1"/></svg>`)
    return [role, cursorUrl(svg, centered ? 16 : 4, centered ? 16 : 3, fallback[role])]
  })) as CanvasCursorSet
}

function phingerCursorSet(): CanvasCursorSet {
  const fallback = nativeCursorSet('default')
  return Object.fromEntries(CURSOR_ROLES.map((role) => {
    const asset = phingerAssets.assets[role]
    const centered = !['default', 'pointer'].includes(role)
    const hotspot: [number, number] = centered ? [16, 16] : role === 'pointer' ? [9, 4] : [1, 1]
    return [role, cursorUrl(asset, hotspot[0], hotspot[1], fallback[role])]
  })) as CanvasCursorSet
}

function blueArchiveCursorSet(): CanvasCursorSet {
  const fallback = nativeCursorSet('default')
  return Object.fromEntries(CURSOR_ROLES.map((role) => [
    role,
    `url("${blueArchiveAssets.assets[role]}"), ${fallback[role]}`,
  ])) as CanvasCursorSet
}

const coreCursorPresets: CanvasCursorPreset[] = [
  { id: 'system', name: 'System', preview: capitaineLight, css: 'default', categories: ['minimal'], source: 'System', featured: true, cursors: nativeCursorSet('default') },
  { id: 'bibataModernIce', name: 'Bibata Modern Ice', preview: bibataModernIce, css: `url("${bibataModernIce}") 7 2, default`, categories: ['minimal'], source: 'Bibata', featured: true, cursors: vectorCursorSet('#fff', '#111', `url("${bibataModernIce}") 7 2, default`) },
  { id: 'bibataModernClassic', name: 'Bibata Modern Classic', preview: bibataModernClassic, css: `url("${bibataModernClassic}") 7 2, default`, categories: ['minimal', 'dark'], source: 'Bibata', featured: true, cursors: vectorCursorSet('#111', '#fff', `url("${bibataModernClassic}") 7 2, default`) },
  { id: 'capitaineDark', name: 'Capitaine Dark', preview: capitaineDark, css: `url("${capitaineDark}") 4 2, default`, categories: ['minimal', 'dark'], source: 'Capitaine', featured: true, cursors: vectorCursorSet('#1a1a1a', '#fff', `url("${capitaineDark}") 4 2, default`) },
  { id: 'capitaineLight', name: 'Capitaine Light', preview: capitaineLight, css: `url("${capitaineLight}") 4 2, default`, categories: ['minimal'], source: 'Capitaine', featured: true, cursors: vectorCursorSet('#fff', '#1a1a1a', `url("${capitaineLight}") 4 2, default`) },
]

type CatppuccinFlavor = {
  id: 'latte' | 'frappe' | 'macchiato' | 'mocha'
  name: string
  light: boolean
  base: string
  text: string
  colors: Record<string, string>
}

const catppuccinFlavors: CatppuccinFlavor[] = [
  { id: 'latte', name: 'Latte', light: true, base: '#eff1f5', text: '#4c4f69', colors: { rosewater: '#dc8a78', flamingo: '#dd7878', pink: '#ea76cb', mauve: '#8839ef', red: '#d20f39', maroon: '#e64553', peach: '#fe640b', yellow: '#df8e1d', green: '#40a02b', teal: '#179299', sky: '#04a5e5', sapphire: '#209fb5', blue: '#1e66f5', lavender: '#7287fd' } },
  { id: 'frappe', name: 'Frappé', light: false, base: '#303446', text: '#c6d0f5', colors: { rosewater: '#f2d5cf', flamingo: '#eebebe', pink: '#f4b8e4', mauve: '#ca9ee6', red: '#e78284', maroon: '#ea999c', peach: '#ef9f76', yellow: '#e5c890', green: '#a6d189', teal: '#81c8be', sky: '#99d1db', sapphire: '#85c1dc', blue: '#8caaee', lavender: '#babbf1' } },
  { id: 'macchiato', name: 'Macchiato', light: false, base: '#24273a', text: '#cad3f5', colors: { rosewater: '#f4dbd6', flamingo: '#f0c6c6', pink: '#f5bde6', mauve: '#c6a0f6', red: '#ed8796', maroon: '#ee99a0', peach: '#f5a97f', yellow: '#eed49f', green: '#a6da95', teal: '#8bd5ca', sky: '#91d7e3', sapphire: '#7dc4e4', blue: '#8aadf4', lavender: '#b7bdf8' } },
  { id: 'mocha', name: 'Mocha', light: false, base: '#1e1e2e', text: '#cdd6f4', colors: { rosewater: '#f5e0dc', flamingo: '#f2cdcd', pink: '#f5c2e7', mauve: '#cba6f7', red: '#f38ba8', maroon: '#eba0ac', peach: '#fab387', yellow: '#f9e2af', green: '#a6e3a1', teal: '#94e2d5', sky: '#89dceb', sapphire: '#74c7ec', blue: '#89b4fa', lavender: '#b4befe' } },
]

const catppuccinAccents = ['blue', 'dark', 'flamingo', 'green', 'lavender', 'light', 'maroon', 'mauve', 'peach', 'pink', 'red', 'rosewater', 'sapphire', 'sky', 'teal', 'yellow'] as const
const catppuccinShadowPath = 'M2.462 1.501a1 1 0 0 0-.948.998L1.5 22.498c-.001 1.136 1.59 1.394 1.948.316.91-2.735 3.035-5.176 5.113-6.284 1.276-.65 2.635-1.02 3.932-1.03a7.4 7.4 0 0 1 3.525.881c1.034.556 2.013-.818 1.152-1.615L3.194 1.767a1 1 0 0 0-.732-.266'
const catppuccinBodyPath = 'M1.962 1.001A1 1 0 0 0 1.014 2L1 21.998c-.001 1.136 1.59 1.394 1.948.316.91-2.735 3.035-5.176 5.113-6.284 1.276-.65 2.635-1.02 3.932-1.03a7.4 7.4 0 0 1 3.525.881c1.034.556 2.013-.818 1.152-1.615L2.694 1.267a1 1 0 0 0-.732-.266'
const catppuccinInnerPath = 'M2.014 2 2 22c1-3 3.247-5.604 5.603-6.857C9.023 14.419 10.54 14.01 12 14a8.4 8.4 0 0 1 4 1z'

function catppuccinCursor(flavor: CatppuccinFlavor, accent: typeof catppuccinAccents[number]): string {
  let border = flavor.base
  let inner = flavor.colors[accent] ?? flavor.text
  if ((flavor.light && accent === 'light') || (!flavor.light && accent === 'dark')) {
    border = flavor.text
    inner = flavor.base
  } else if (accent === 'dark' || accent === 'light') {
    inner = flavor.text
  }
  return svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><defs><filter id="a" width="1.171" height="1.124" x="-.085" y="-.062"><feGaussianBlur stdDeviation=".57"/></filter></defs><path d="${catppuccinShadowPath}" fill="#000" opacity=".2" filter="url(#a)"/><path d="${catppuccinBodyPath}" fill="${border}"/><path d="${catppuccinInnerPath}" fill="${inner}"/></svg>`)
}

const catppuccinCursorPresets: CanvasCursorPreset[] = catppuccinFlavors.flatMap((flavor) =>
  catppuccinAccents.map((accent) => {
    const cursor = catppuccinCursor(flavor, accent)
    const categories: CanvasCursorCategoryId[] = ['colorful']
    if (!flavor.light) categories.push('dark')
    const inner = flavor.colors[accent] ?? flavor.text
    const border = (flavor.light && accent === 'light') || (!flavor.light && accent === 'dark')
      ? flavor.text
      : flavor.base
    return {
      id: `catppuccin-${flavor.id}-${accent}`,
      name: `Catppuccin ${flavor.name} · ${accent[0].toUpperCase()}${accent.slice(1)}`,
      preview: cursor,
      css: `url("${cursor}") 3 2, default`,
      categories,
      source: 'Catppuccin' as const,
      cursors: vectorCursorSet(inner, border, `url("${cursor}") 3 2, default`),
    }
  }),
)

const applePath = 'M84.1001 48.5601V173.06L110.8 146.56L136.3 207.56L158.3 197.06L133.8 139.06H172.8L84.1001 48.5601Z'
const appleOutlinePath = 'M88.0281 44.7102L78.6001 35.0909V48.5601V173.06V186.268L87.9746 176.964L108.876 156.218L131.225 209.681L133.454 215.013L138.669 212.524L160.669 202.024L165.411 199.76L163.366 194.92L142.094 144.56H172.8H185.892L176.728 135.21L88.0281 44.7102Z'

function appleCursor(base: string, outline: string): string {
  return svgDataUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 256 256"><path fill-rule="evenodd" clip-rule="evenodd" d="${applePath}" fill="${base}"/><path d="${appleOutlinePath}" stroke="${outline}" stroke-width="11"/></svg>`)
}

const appleThemes = [
  ['macos-black', 'Apple Black', '#000000', '#ffffff', ['minimal', 'apple', 'dark']],
  ['macos-white', 'Apple White', '#ffffff', '#000000', ['minimal', 'apple']],
  ...catppuccinFlavors.flatMap((flavor) => [
    [`apple-${flavor.id}`, `Apple Catppuccin ${flavor.name}`, flavor.colors.mauve, flavor.base, ['apple', 'colorful']],
    [`apple-${flavor.id}-dark`, `Apple Catppuccin ${flavor.name} Dark`, flavor.base, flavor.colors.mauve, ['apple', 'dark']],
  ]),
] as Array<[string, string, string, string, CanvasCursorCategoryId[]]>

const appleCursorPresets: CanvasCursorPreset[] = appleThemes.map(([id, name, base, outline, categories]) => {
  const cursor = appleCursor(base, outline)
  const css = `url("${cursor}") 10 5, default`
  return { id, name, preview: cursor, css, categories, source: 'Apple Catppuccin', cursors: vectorCursorSet(base, outline, css) }
})

const kenneyCursorPresets: CanvasCursorPreset[] = [
  {
    id: 'kenney-pixel',
    name: 'Kenney Pixel',
    preview: cuteAssets.pixel_default,
    css: cursorUrl(cuteAssets.pixel_default, 2, 2, 'default'),
    categories: ['pixel', 'cute'],
    source: 'Kenney',
    cursors: pixelCursorSet(),
  },
  ...([
    ['panda', 'Kenney Panda', cuteAssets.animal_panda, '#79c7c5'],
    ['rabbit', 'Kenney Rabbit', cuteAssets.animal_rabbit, '#e9a8bd'],
    ['penguin', 'Kenney Penguin', cuteAssets.animal_penguin, '#87a9d9'],
  ] as const).map(([id, name, asset, accent]) => {
    const cursors = animalCursorSet(asset, accent)
    return {
      id: `kenney-${id}`,
      name,
      preview: asset,
      css: cursors.default,
      categories: ['animal', 'cute'] as CanvasCursorCategoryId[],
      source: 'Kenney' as const,
      cursors,
    }
  }),
]

const phingerDarkCursors = phingerCursorSet()
const blueArchiveCursors = blueArchiveCursorSet()
const communityCursorPresets: CanvasCursorPreset[] = [
  {
    id: 'phinger-dark',
    name: 'Phinger Dark',
    preview: phingerAssets.assets.default,
    css: phingerDarkCursors.default,
    categories: ['future', 'minimal', 'dark'],
    source: 'Phinger',
    cursors: phingerDarkCursors,
  },
  {
    id: 'blue-archive',
    name: 'Blue Archive',
    preview: blueArchiveAssets.assets.default,
    css: blueArchiveCursors.default,
    categories: ['anime', 'future', 'cute'],
    source: 'Blue Archive',
    cursors: blueArchiveCursors,
  },
]

export const CANVAS_CURSOR_PRESETS: CanvasCursorPreset[] = [
  ...coreCursorPresets,
  ...catppuccinCursorPresets,
  ...appleCursorPresets,
  ...kenneyCursorPresets,
  ...communityCursorPresets,
]

export const FEATURED_CANVAS_CURSOR_PRESETS = coreCursorPresets

export type CanvasCursorPresetId = string | 'custom'

const PRESET_KEY = 'oxlyc.canvas-cursor-preset.v1'
const CUSTOM_KEY = 'oxlyc.canvas-cursor-custom.v1'
const HIDDEN_KEY = 'oxlyc.canvas-cursor-hidden.v1'
const listeners = new Set<() => void>()

function isPreset(value: unknown): value is CanvasCursorPresetId {
  return value === 'custom' || CANVAS_CURSOR_PRESETS.some((preset) => preset.id === value)
}

export function readCanvasCursorPreference(): CanvasCursorPresetId {
  if (typeof window === 'undefined') return 'system'
  try {
    const selected = window.localStorage.getItem(PRESET_KEY)
    if (!isPreset(selected) || readHiddenCanvasCursorIds().includes(selected)) return 'system'
    if (selected === 'custom' && !window.localStorage.getItem(CUSTOM_KEY)) return 'system'
    return selected
  } catch {
    return 'system'
  }
}

export function readHiddenCanvasCursorIds(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const parsed = JSON.parse(window.localStorage.getItem(HIDDEN_KEY) || '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function hiddenSnapshot(): string {
  if (typeof window === 'undefined') return '[]'
  try {
    return window.localStorage.getItem(HIDDEN_KEY) || '[]'
  } catch {
    return '[]'
  }
}

export function hideCanvasCursorPreset(id: string): void {
  if (id === 'system' || !CANVAS_CURSOR_PRESETS.some((preset) => preset.id === id)) return
  const hidden = new Set(readHiddenCanvasCursorIds())
  hidden.add(id)
  try {
    window.localStorage.setItem(HIDDEN_KEY, JSON.stringify([...hidden]))
    if (window.localStorage.getItem(PRESET_KEY) === id) window.localStorage.setItem(PRESET_KEY, 'system')
  } catch {
    return
  }
  listeners.forEach((listener) => listener())
}

export function restoreHiddenCanvasCursorPresets(): void {
  try {
    window.localStorage.removeItem(HIDDEN_KEY)
  } catch {
    return
  }
  listeners.forEach((listener) => listener())
}

export function readCustomCanvasCursor(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const value = window.localStorage.getItem(CUSTOM_KEY)
    return value?.startsWith('data:image/png;base64,') ? value : null
  } catch {
    return null
  }
}

export function setCanvasCursorPreference(preset: CanvasCursorPresetId): void {
  try {
    window.localStorage.setItem(PRESET_KEY, preset)
  } catch {
    // Privacy mode can deny storage; listeners still update any mounted views.
  }
  listeners.forEach((listener) => listener())
}

export function setCustomCanvasCursor(dataUrl: string): void {
  if (!dataUrl.startsWith('data:image/png;base64,')) return
  try {
    window.localStorage.setItem(CUSTOM_KEY, dataUrl)
    window.localStorage.setItem(PRESET_KEY, 'custom')
  } catch {
    return
  }
  listeners.forEach((listener) => listener())
}

export function removeCustomCanvasCursor(): void {
  try {
    window.localStorage.removeItem(CUSTOM_KEY)
    window.localStorage.setItem(PRESET_KEY, 'system')
  } catch {
    // Keep the in-memory notification behavior consistent if storage is unavailable.
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useCanvasCursorPreference(): CanvasCursorPresetId {
  return React.useSyncExternalStore(subscribe, readCanvasCursorPreference, () => 'system')
}

export function useHiddenCanvasCursorIds(): string[] {
  const snapshot = React.useSyncExternalStore(subscribe, hiddenSnapshot, () => '[]')
  return React.useMemo(() => {
    try {
      const parsed = JSON.parse(snapshot)
      return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
    } catch {
      return []
    }
  }, [snapshot])
}

export function resolveCanvasCursorCss(preset: CanvasCursorPresetId): string {
  return resolveCanvasCursorSet(preset).default
}

export function resolveCanvasCursorSet(preset: CanvasCursorPresetId): CanvasCursorSet {
  if (preset === 'custom') {
    const custom = readCustomCanvasCursor()
    return nativeCursorSet(custom ? `url("${custom}") 4 4, default` : 'default')
  }
  const selected = CANVAS_CURSOR_PRESETS.find((option) => option.id === preset)
  return selected?.cursors ?? nativeCursorSet(selected?.css ?? 'default')
}
