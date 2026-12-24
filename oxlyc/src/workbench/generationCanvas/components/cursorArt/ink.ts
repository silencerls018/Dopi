import { gradient, silhouette, type Drawing } from './drawing'

// The leading point belongs to the object itself, e.g. the crane's beak or the tip of the brush.
export const inkCursors = [
  {
    id: 'dopi-ink-jade', hotspot: [3, 3],
    artwork: gradient('#fbffff', '#9ffbec', '#0cae98') +
      silhouette('M3 3Q10 5 19 13Q20 9 25 9L22 16 20 18 26 24Q29 24 28 27Q26 30 23 26L18 20 16 22 9 25Q9 20 13 19Q5 10 3 3Z', '#103951') + `
      <path fill="#f6ffff" d="M4.5 4.6Q10 7 19 14L16 16Z"/>
      <path d="M6 6 16 16" stroke="#0c7287" stroke-width="1.3"/>
      <path d="M19 19 26 26" stroke="#223750" stroke-width="3.4"/>
      <path d="M19.5 21.5 21.5 19.5M22 24 24 22" stroke="#ffd570" stroke-width="1.25"/>
      <path d="M9 25Q9 20 14 18L14 14 18 14Q20 9 25 9L22 16 16 22Z" fill="#ffce64" stroke="#563331" stroke-width="1.4"/>
      <circle cx="17.5" cy="17.5" r="2.4" fill="#087f73" stroke="#fff9c2"/>
      <path d="M26 25Q20 29 13 26L9 29Q19 32 26 26Z" fill="#ff4f4b" stroke="#801944" stroke-width="1.2"/>
      <circle cx="26" cy="26" r="2.2" fill="#ffda70" stroke="#63362d"/>
      <path d="M15 5h4M17 3v4" stroke="#11cabc" stroke-width="1.65"/>`,
  },
  {
    id: 'dopi-ink-koi', hotspot: [4, 3],
    artwork: gradient('#fffdf2', '#fffbe7', '#ffc4a6') +
      silhouette('M4 3Q9 6 15 6C21 3 25 7 25 10L21 11Q23 15 23 19Q28 18 29 24L23 23Q24 28 17 29L19 22Q14 20 11 15Q9 19 4 17L7.5 12Q5 9 4 3Z', '#69263a') + `
      <path d="M5 4.4Q10 6 13 6.7L15.7 10Q12.5 14.6 8.5 12Q6.3 10 5 4.4M16.8 8Q22 10 22 16Q18 18 15 15Q13 12 18 11Z" fill="#ff5229"/>
      <path d="M19 21 17 17Q21 15 22.4 19L21 21.8Z" fill="#e61e37"/>
      <path d="M16 6Q21 7 22 10M8 12Q9 14 11 15M19.7 21.5 18.3 27M22.8 19.9 27.8 23" stroke="#f96730" stroke-width="1.4" fill="none"/>
      <path d="M9.5 7.7h.1M8 10h.1M13 13h.6" stroke="#291d30" stroke-width="1.8"/>
      <path d="M14 8.5q2 0 3 2" stroke="white" stroke-width="1.5" fill="none"/>`,
  },
  {
    id: 'dopi-ink-butterfly', hotspot: [3, 3],
    artwork: gradient('#8efff6', '#29bafa', '#7053eb', '#c27aff') +
      silhouette('M3 3 10 8Q20 2 27 4Q31 8 22 14Q28 17 24 21L28 25 20.5 23Q16 26 14 21Q8 31 4 27Q2 23 8.5 10Z', '#142451') + `
      <path d="M10 10Q15 10 24 6M12 12Q17 15 24 12M11 11Q8 16 6 24M12 12Q15 17 12 24M16 16 22 15M16 16 15 22" stroke="#1b3562" stroke-width="1.2" fill="none"/>
      <path d="M4 4 17 17 20 22 15 19Z" fill="#101e4a"/>
      <path d="M12 9.5 16 7.7M9.5 12 7.7 16" stroke="#ccfffb" stroke-width="1.8"/>
      <path d="M25 7h.2M23 10h.2M7 25h.2M10 23h.2M20.5 19h.2" stroke="#fffde2" stroke-width="2"/>`,
  },
  {
    id: 'dopi-ink-bamboo', hotspot: [3, 3],
    artwork: gradient('#dbf37b', '#55b469', '#006752') +
      silhouette('M3 3Q12 4 16 10Q23 6 29 11Q24 15 19 14L28 25 25 28 15 17Q13 24 8 27Q6 20 12 14Q5 13 3 3Z', '#19372c') + `
      <path d="M5.5 5.5 13.5 12M17 12Q21 10 26 11M13.5 15Q10.5 18 9.5 23" fill="none" stroke="#e8ffad" stroke-width="1.25"/>
      <path d="M15 14 26 26" stroke="#235640" stroke-width="3.6"/>
      <path d="M16 14 26.5 25.5" stroke="#bbdf6f" stroke-width="1.4"/>
      <path d="M13 17 18 12M20.5 24.5 25 20" stroke="#1c3627" stroke-width="2.3"/>
      <path d="M15 17 18.5 13.5M22 24 25 21" stroke="#ffdf79" stroke-width="1.25"/>`,
  },
  {
    id: 'dopi-ink-brush', hotspot: [3, 3],
    artwork: gradient('#101629', '#2b2933', '#ef4f30') +
      silhouette('M3 3C8 5 11 3 15 9L16 8 18 10 17 12 28 24Q30 27 26 28L13 17 11 18 8 15 9 14Q5 12 5 7Z', '#322031') + `
      <path d="M4.6 4.5Q11 9 13 12L9.5 14Q6 12 5.7 7Z" fill="#141729"/>
      <path d="M7 5Q12 6 13 9" stroke="#cbd1df" stroke-width="1.25" fill="none"/>
      <path d="M8.5 14.5 15 8.5 18 11 11.5 17.5Z" fill="#f5be5a" stroke="#322031" stroke-width="1.3"/>
      <path d="M13.6 16 16.5 13 28 25 25.8 27.4Z" fill="#ca3425"/>
      <path d="M16.3 14.5 25 23" stroke="#ffab5b" stroke-width="1.1"/>
      <path d="M23.7 25 26.2 22.5" stroke="#331c27" stroke-width="1.5"/>
      <path d="M20 6q.7-3.5 5-2M3 20q-.5 3 2 4" stroke="#de452d" stroke-width="2.4" fill="none"/>
      <circle cx="26.5" cy="8" r="1.3" fill="#de452d"/>`,
  },
  {
    id: 'dopi-ink-fan', hotspot: [3, 4],
    artwork: gradient('#ffdbab', '#ff7781', '#b72b4c') +
      silhouette('M3 4Q10 2 14 6Q20 5 23 10Q28 12 28 19L9 26Q6 29 5 25Z', '#542635') + `
      <path d="M4 14Q12 12 18 22.5L8 26 6 25Z" fill="#492338"/>
      <path d="M7.5 24.5 13.5 6.5 10.2 5ZM7.5 24.5 22.8 10.7 19.5 8ZM7.5 24.5 26.9 18.7 26.2 15Z" fill="#742034" opacity=".5"/>
      <path d="M4 5 7 25 27 18.5M7 25 14 6.8M7 25 22.8 10.7" stroke="#ffdb83" fill="none" stroke-width="1.1"/>
      <path d="M7 7 10 11 17 11M9 10 9 13" stroke="#71213a" stroke-width="1.3" fill="none"/>
      <path d="M11 10h.1M17 10h.1M15 13h.1M21 15h.1" stroke="#fff5da" stroke-width="2.5"/>
      <circle cx="7.5" cy="24" r="1.7" fill="#ffdc9e" stroke="#552538"/>`,
  },
  {
    id: 'dopi-ink-porcelain', hotspot: [4, 3],
    artwork: gradient('#fbfcff', '#edf8ff', '#99c5ea') +
      silhouette('M4 3 28 15Q29 17 25 17L16 18 11 27Q9 30 8 26Z', '#142951') + `
      <path d="M8 20 10 23.5 15.8 16 24 15 21 12.4" fill="none" stroke="#215cb5" stroke-width="1.45"/>
      <path d="M9 14Q7 10 10 10Q9 7.8 12 9T14 11Q18 11 16 13Q16 16 13 15Q11 18 10 15Z" fill="#124596"/>
      <circle cx="12.4" cy="12.6" r="1.55" fill="white"/>
      <path d="M8.6 16Q12 16.8 11 20.3Q8.2 19.7 8.6 16M16.4 14Q17 11 21 13.6Q19 15.3 16.4 14M6 6 9.2 8.5 7.5 10Z" fill="#1e58b9"/>
      <path d="M19 6q3-2 6 2-4 1-6-2M23 21q-3 1-3 5 4-.6 3-5" fill="#2e76cd" stroke="#1b4e99"/>`,
  },
  {
    id: 'dopi-ink-crane', hotspot: [3, 4],
    artwork: gradient('#fff', '#fafcfe', '#b4c6db') +
      silhouette('M3 4 10 5Q16 4 14 10Q13 13 17 13Q18 7 27 3L25 10 28 8Q27 15 22 18L28 23 21 22Q20 26 13 28L14 24 8 26Q10 20 14 17Q9 16 11 9Z', '#192637') + `
      <path fill="#162234" d="M4 4.5 12 6 11.3 9 13 14Q16 16 19 13Q18 18 14 17Q9 16 11 9ZM27 3 25 10 28 8Q26 15 21 18L19 16 24 10 21 12ZM8 26Q9 22 13 20L12 23 17 21 13 28 14 24ZM22 18 28 23 20 21Z"/>
      <path d="M11 5.8Q13 4.8 14 7" fill="none" stroke="#f63832" stroke-width="2.4"/>
      <path d="M17 15 23 9M16 19 12 22" stroke="#aec6d4" stroke-width="1.6"/>
      <circle cx="11.5" cy="7" r=".8" fill="white"/>`,
  },
  {
    id: 'dopi-ink-plum', hotspot: [3, 3],
    artwork: gradient('#ffa8b0', '#ff576b', '#c00943') +
      silhouette('M3 3 10 7 12 12 18 13 21 8 20.5 15 28 21 27 24 17 16 11 15 10 23 7.5 25 9 14 7.5 9Z', '#331929', '#734136') + `
      <defs><g id="flower">
        <path d="M-1.8-2.2C-3-6 3-6 2-2.2C5-4 7 1 3 1Q5 6 0 4Q-5 6-3 1C-7 1-5-4-1.8-2.2Z" fill="url(#g)" stroke="#852041" stroke-width="1.2"/>
        <circle r="1.65" fill="#ffdf88"/><circle r=".65" fill="#9a1632"/>
      </g></defs>
      <use href="#flower" transform="translate(18 10) rotate(30) scale(1.35)"/>
      <use href="#flower" transform="translate(9 20) rotate(-26)"/>
      <use href="#flower" transform="translate(24 23) scale(.87)"/>
      <circle cx="25.5" cy="6" r="2.3" stroke="#85163d" fill="#fd6176"/>
      <circle cx="4.5" cy="13" r="1.6" fill="#ff7a85"/>`,
  },
  {
    id: 'dopi-ink-knot', hotspot: [4, 3],
    artwork: gradient('#ffad4b', '#f53335', '#b5022d') +
      silhouette('M4 3Q11 4 13 8Q19 2 21 8Q24 10 21 14Q28 15 23 21L29 25 25 29 20 23Q14 27 13 21Q6 25 6 18Q4 16 8 13Q5 11 4 3Z', '#801426') + `
      <path d="M6.5 5.5 21 21M22.5 23 26 27M24.5 22 28 25" stroke="#ffcf63" stroke-width="1.4"/>
      <path d="M10 14 14 10 20 16 16 20ZM14 10Q18 5 19.6 9.4Q21 12 16 16L11 20Q6 20 9 15.5Z" fill="none" stroke="#841029" stroke-width="3.2"/>
      <path d="M10 14 14 10 20 16 16 20ZM14 10Q18 5 19.6 9.4Q21 12 16 16L11 20Q6 20 9 15.5Z" fill="none" stroke="#ffdf82" stroke-width="1.5"/>
      <circle cx="15" cy="15" r="2" fill="#b3ffe1" stroke="#9d142b"/>
      <circle cx="21.5" cy="21" r="2.1" fill="#ffe389" stroke="#9d142b"/>`,
  },
  {
    id: 'dopi-ink-cloud', hotspot: [3, 4],
    artwork: gradient('#fff6a2', '#ffc050', '#f17539') +
      silhouette('M3 4C10 8 15 1 22 6Q24 7 25 11C31 13 29 22 23 22Q20 28 14 25L8 28 10 23Q3 21 8 14Q5 11 3 4Z', '#7b3624') + `
      <path d="M7 8Q9 14 15 14C20 14 20 8 16 9Q14 9 15 11M13 15C12 20 19 22 21 16Q22 12 25 14Q27 16 24 18M17 20Q18 24 13 23" fill="none" stroke="#ad4821" stroke-width="1.8"/>
      <path d="M6 6.5Q12 7 16 6Q21 5 22 9M10 16Q6 21 12 21M20 14Q18 17 16 17" fill="none" stroke="#fff9be" stroke-width="1.6"/>
      <path d="m25 23-1 6 5-5-4 1" fill="#ffcd41" stroke="#944825" stroke-width="1.1"/>`,
  },
  {
    id: 'dopi-ink-peaks', hotspot: [3, 3],
    artwork: gradient('#061947', '#186793', '#8aebe3') +
      silhouette('M3 3Q13 7 27 17L18 19 11 28Q9 15 3 3Z', '#172942') + `
      <circle cx="14.7" cy="12" r="2.8" fill="#ffdb86"/>
      <path d="M8.6 15 11 12 15 17 19 13 24.5 16.7 17.8 18.4 11.5 25Z" fill="#b9fff5"/>
      <path d="M9 16 11.3 13 14 17 19 14 20 16 24 17 17.8 18.4 11.5 25Z" fill="#23acaa"/>
      <path d="M10.5 20 15 16.3 17 17.7 20 17.5 17.5 18.5 11.5 26Z" fill="#172950"/>
      <path d="M11.1 20.4 17.1 18M11.5 22.4 14.4 21" stroke="#ffdb86" stroke-width="1"/>
      <path d="M20 4q2 0 3 3 1-3 4-3" stroke="#ec984a" stroke-width="1.6" fill="none"/>`,
  },
] as const satisfies readonly Drawing[]
