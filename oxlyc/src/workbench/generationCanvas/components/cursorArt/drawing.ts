// Original artwork. The preview and the CSS pointer use the same 32px drawing,
// including the transparent area around the tip. Hotspots are in this viewBox.
export type Drawing = {
  id: `dopi-${string}`
  hotspot: readonly [number, number]
  artwork: string
}

export function gradient(...colors: string[]): string {
  const stops = colors.map((color, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`)
  return `<defs><linearGradient id="g" x1="0" y1="0" x2=".65" y2="1">${stops.join('')}</linearGradient></defs>`
}

// A fine light rim outside the dark contour keeps the tip visible over photos.
export function silhouette(path: string, ink: string, fill = 'url(#g)'): string {
  return `<path d="${path}" transform="translate(0 1)" stroke="#14102b" stroke-opacity=".23" stroke-width="4" fill="none"/>
    <path d="${path}" stroke="#fff" stroke-width="3.5" fill="${fill}"/>
    <path d="${path}" stroke="${ink}" stroke-width="1.5" fill="${fill}"/>`
}
