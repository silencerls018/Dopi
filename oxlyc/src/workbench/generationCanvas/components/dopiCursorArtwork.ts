// Original artwork. The preview and the CSS pointer use the same 32px drawing,
// including the transparent area around the tip. Hotspots are in this viewBox.
type Drawing = {
  id: string
  hotspot: [number, number]
  artwork: string
}

function gradient(...colors: string[]): string {
  const stops = colors.map((color, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`)
  return `<defs><linearGradient id="g" x1="0" y1="0" x2=".65" y2="1">${stops.join('')}</linearGradient></defs>`
}

// A fine light rim outside the dark contour keeps the tip visible over photos.
function silhouette(path: string, ink: string, fill = 'url(#g)'): string {
  return `<path d="${path}" transform="translate(0 1)" stroke="#14102b" stroke-opacity=".23" stroke-width="4" fill="none"/>
    <path d="${path}" stroke="#fff" stroke-width="3.5" fill="${fill}"/>
    <path d="${path}" stroke="${ink}" stroke-width="1.5" fill="${fill}"/>`
}

export const dopiCursorArtwork = [
  {
    id: 'dopi-prism', hotspot: [3, 3],
    artwork: gradient('#7dfbff', '#7093ff', '#8040ee') +
      silhouette('M3 3 28 14 17 17 12 28Z', '#332567') + `
      <path fill="#bffaff" d="M4.6 4.6 25.8 14 13 12Z"/>
      <path fill="#cd8cff" d="m13 12 12.8 2-9.4 2.4-4.3 9Z"/>
      <path fill="#ffdcfa" d="m13 12 12.8 2-9.4 2.4Z"/>
      <path d="m5.3 5.3 11.1 11.1" stroke="#fff" stroke-width="1.2"/>`,
  },
  {
    id: 'dopi-vesper', hotspot: [5, 3],
    artwork: gradient('#464560', '#18182f', '#0d0a1b') +
      silhouette('M5 3 25 17.5 16 18 20.5 26 16 28 12 20 6 26Z', '#141020') + `
      <path d="M6.5 6 21 16.5 14 17 18.6 25.5" stroke="#ffdb8b" stroke-width="1.25" fill="none"/>
      <path fill="#ffdb8b" d="M11 11q.5 4 4 4.5-3.5.5-4 4.5-.5-4-4-4.5 3.5-.5 4-4.5"/>
      <path d="M22.5 2q.4 4.2 4 4.5-3.6.3-4 4.5-.4-4.2-4-4.5 3.6-.3 4-4.5" stroke="#493251" fill="#ffdb8b"/>`,
  },
  {
    id: 'dopi-tide', hotspot: [4, 3],
    artwork: gradient('#e3fff9', '#42f2ce', '#0c9299') +
      silhouette('M4 3C7 6 25 8 26 15Q27 19 22 19C13 19 15 27 10 27Q7 27 7 21Q7 9 4 3Z', '#114446') + `
      <path d="M7 6.2C14 10 23 10 24 15C17 11 11 19 7 6.2" fill="#edfffe"/>
      <path d="M10 24Q11 16 22 16" fill="none" stroke="#0c8c8c" stroke-width="1.6"/>
      <circle cx="11.5" cy="11" r="1.5" fill="white"/>`,
  },
  {
    id: 'dopi-sorbet', hotspot: [4, 3],
    artwork: gradient('#ffeb90', '#ff8376', '#ec2266') +
      silhouette('M4 3Q10 5 25 15Q29 18 24 19L18 20 14 26Q11 30 10 24Z', '#762042') + `
      <path fill="#ff526a" d="M6 6Q11 15 25.5 17.5L17.5 19.4 12 26Z"/>
      <path d="M7 7Q13 15 23.5 16.5" stroke="#fff5ce" stroke-width="1.7" fill="none"/>
      <path fill="#bb165e" d="m12 26 1-9 4.4 2.4Z"/>
      <path d="m21 23 3 3m-5.5.5 1 2.5m5-8 3 1" stroke="#f66755" stroke-width="2"/>`,
  },
  {
    id: 'dopi-pearl', hotspot: [6, 3],
    artwork: gradient('#fff', '#f5f7ff', '#bbc4d7') +
      silhouette('M6 3 24 19 15 18.5 8 25Z', '#22283b') + `
      <path fill="#a3adc4" d="m8 7 6.7 10.7-6 5.6Z"/>
      <path fill="white" d="M7.4 6 21 17.4 15 17Z"/>`,
  },
  {
    id: 'dopi-glider', hotspot: [3, 4],
    artwork: gradient('#f5ffff', '#94dfff', '#3395f6') +
      silhouette('M3 4 29 12 21 18 19 26 14 21 8 28Z', '#143264') + `
      <path d="M5 5.5 20.6 18 19 25 14 20.5 8.4 27Z" fill="#3682e8"/>
      <path d="M5 5.5 14.2 20.5 8.5 26.4Z" fill="#e9ffff"/>
      <path d="m14.2 20.5 4.6 4.4L18 20Z" fill="#193b95"/>
      <path d="M5 5.5 20.6 18" stroke="#243382" stroke-width="1.2"/>`,
  },
  {
    id: 'dopi-kitten', hotspot: [4, 3],
    artwork: gradient('#fff6d0', '#ffce78', '#ef8b53') +
      silhouette('M4 3 14 10Q17 9 20 10L27 5 26 15C32 28 6 32 5 19Q5 16 7 14Z', '#593442') + `
      <path fill="#ff8a89" d="m6 6 5.5 5-3 1.8zm18.8 2-4 3 3.8 2.4Z"/>
      <path d="M14 10.8v2m3-2.5v2" stroke="#d97538" stroke-width="1.6"/>
      <ellipse cx="16.3" cy="22" rx="7" ry="4" fill="#fff6dd"/>
      <path d="M11 16.7v1.6m10-1.6v1.6" stroke="#382335" stroke-width="2.2"/>
      <path d="M14 21q1 1.3 2.2-.5 1 1.8 2.2.5" fill="none" stroke="#502736" stroke-width="1.2"/>
      <path d="M8.5 20h1m13-1h1" stroke="#ff8b80" stroke-width="2"/>`,
  },
  {
    id: 'dopi-heart', hotspot: [4, 3],
    artwork: silhouette('M4 3h4v3h3v3h3v3h3v3h3v3h-8v3H9v3H6v3H4Z', '#362143', '#fff5fa') + `
      <path fill="#ff9ccf" d="M6 8h2v12H6zm2 6h6v2H8z"/>
      <path fill="#471d41" d="M16 16h5v2h2v-2h5v2h2v5h-2v2h-2v2h-2v2h-4v-2h-2v-2h-2v-2h-2v-5h2z"/>
      <path fill="#ff487f" d="M17 18h3v2h4v-2h3v2h1v2h-2v2h-2v2h-4v-2h-2v-2h-2v-2h1z"/>
      <path fill="#fff" d="M17 19h2v2h-2z"/>`,
  },
  {
    id: 'dopi-sprout', hotspot: [3, 3],
    artwork: gradient('#fff9a7', '#b3ec53', '#3eaf67') +
      silhouette('M3 3C8 6 25 3 23 19L28 25Q29 28 26 28L20 22C5 26 6 9 3 3Z', '#214733') + `
      <path d="M5.5 6Q12 19 21 20C7.5 24 7.5 13 5.5 6Z" fill="#5cba64"/>
      <path d="M7.5 8 26.5 26.5M14 14v-4m3 7h-5" stroke="#325e32" fill="none" stroke-width="1.5"/>
      <path d="M10 7.3q6 0 9 3.7" stroke="#f7ffc2" stroke-width="1.6" fill="none"/>`,
  },
  {
    id: 'dopi-wand', hotspot: [3, 3],
    artwork: gradient('#fbdbff', '#ad81ff', '#774ada') +
      silhouette('M3 3 10 5 15 2 16 8 21 11 16 14 28 24Q30 27 26 28L13 16 11 21 8 16 2 15 6 10Z', '#483574') + `
      <path d="M3 3 10 5 15 2 16 8 21 11 14 14 11 21 8 16 2 15 6 10Z" fill="#ffca45" stroke="#483574" stroke-width="1.5"/>
      <path d="M5 5 10 7 13.8 4.4 13 10 10 12Z" fill="#fff8b9"/>
      <path d="m16 18 2-2.5m1.6 6 2.4-3" stroke="#fff4fc" stroke-width="1.7"/>
      <path d="M25 3v6m-3-3h6M6 22v5m-2.5-2.5h5" stroke="#ffb83e" stroke-width="1.8"/>`,
  },
  {
    id: 'dopi-focus', hotspot: [16, 16],
    artwork: `<g fill="none" stroke-linecap="round">
      <defs><path id="frame" d="M4 11V6Q4 4 6 4H11M21 4H26Q28 4 28 6V11M28 21V26Q28 28 26 28H21M11 28H6Q4 28 4 26V21"/></defs>
      <use href="#frame" stroke-width="4" stroke="#fff"/>
      <use href="#frame" stroke-width="2" stroke="#192034"/>
      <circle cx="16" cy="16" r="6" stroke="#fff" stroke-width="4"/>
      <circle cx="16" cy="16" r="6" stroke="#ff582e" stroke-width="2"/>
      <circle cx="16" cy="16" r="1.6" fill="#202137" stroke="#fff"/></g>`,
  },
] as const satisfies readonly Drawing[]
