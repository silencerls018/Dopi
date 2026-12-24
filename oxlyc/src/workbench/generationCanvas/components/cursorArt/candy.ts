import { gradient, silhouette, type Drawing } from './drawing'

export const candyCursors = [
  {
    id: 'dopi-candy-bunny', hotspot: [4, 3],
    artwork: gradient('#fffef0', '#fff8ec', '#ffcbd8') +
      silhouette('M4 3Q11 4 15 11L18 10C17 -1 28 1 24 12C31 16 29 26 20 27Q8 30 5 22Q3 18 8 14Q5 11 4 3Z', '#5e3746') + `
      <path d="M7 6.6Q10 8 12.5 12L10 13Q8.5 11 7 6.6M20 10Q20 5 22 5Q24 5 22 11Z" fill="#ff96ac"/>
      <path d="M6 20Q10 28 22 24Q26 23 27 20Q26 26 17 26.6Q8 27 6 20" fill="#efafbe"/>
      <path d="M11 18.5v1.2M21.8 17.4v1.2" stroke="#431e36" stroke-width="2.5"/>
      <path d="M8.6 21.8h1.9M22 20.6h2" stroke="#ff889d" stroke-width="2.1"/>
      <path d="M15 21q1 1.3 1.8-.2q1.1 1.3 1.8-.2" stroke="#663140" stroke-width="1.3" fill="none"/>
      <path d="M21 12C17 8 21 7 22 9C24 7 27 10 21 12" fill="#ff537a" stroke="#973759"/>`,
  },
  {
    id: 'dopi-candy-berry', hotspot: [4, 3],
    artwork: gradient('#ffb697', '#ff526a', '#e30453') +
      silhouette('M4 3C10 4 29 3 24 17Q26 17 29 21L24 22L27 26L24 28L21 24L17 28L15 24C3 27 5 10 4 3Z', '#69213b') + `
      <path d="M5.7 5Q15 5 18 7Q10 6 6.7 14Z" fill="#ffdcbb"/>
      <path d="M18 17Q19 13 22 12Q23 19 29 21L24 22L27 26L24 28L21 24Q20 26 17 28Q17.5 23 12 21Q12 19 16 19L13.5 14.5Z"
        fill="#72de72" stroke="#343d2f" stroke-width="1.4"/>
      <path d="M17 18L21 22L14.3 20.8L17.7 20L15.7 16.7ZM22 20L21 14Q23 19 26 20" fill="#cfff77"/>
      <path d="M9.8 9.7l.4.6m4-1.7.6.6M9 14l.5.6M19 10l.6.7M13 12l.6.6M10.8 18.2l.6.4" stroke="#ffefd6" stroke-width="1.9"/>`,
  },
  {
    id: 'dopi-candy-bow', hotspot: [3, 4],
    artwork: gradient('#fff1f8', '#ff88d8', '#e338aa') +
      silhouette('M3 4Q10 4 15 11L18 11Q27 -1 28 8L28 15Q28 20 20 17Q23 21 28 21L25 24V28Q19 27 16 18Q14 26 6 28L7 24L3 22Q9 20 11 16Q3 18 4 12Z', '#6f2453') + `
      <path d="M10 17L15 15L13 21L11 19L6 22ZM22 17L17 15L20 21L22 20L26 22Z" fill="#b62d84"/>
      <path d="M6 12Q5 9 15 13L13 15Q6 16 6 12M26 13Q26 10 17 13L18 16Q26 18 26 13" fill="#bb2379"/>
      <path d="M6 7Q9 7 12 10M22 9L25 7" stroke="#fff5fb" stroke-width="1.8"/>
      <path d="M16 18C7 12 13 8 16 11C20 8 24 13 16 18Z" fill="#ffcb55" stroke="#742448" stroke-width="1.4"/>
      <circle cx="14.1" cy="12.7" r="1.3" fill="#fffad6"/>`,
  },
  {
    id: 'dopi-candy-bee', hotspot: [3, 3],
    artwork: gradient('#fff592', '#ffcd29', '#ff8e33') +
      silhouette('M3 3L10 5Q13 4 16 6C21 -2 31 6 21 10C35 18 25 32 15 25Q11 23 10 20C6 30 -3 20 6 15Q5 12 6 10Z', '#462838') + `
      <path d="M3 3L10 5L6 10ZM6 15Q7 7 16 6L19 9Q10 11 10 20Z" fill="#4b2a40"/>
      <path d="M7 15C-2 19 6 30 10 19ZM16 6C22 -2 30 6 20 10Z" fill="#adf7ff" stroke="#462838" stroke-width="1.4"/>
      <path d="M13 23C11 16 16 11 22 11L25 14Q16 14 16 25Z" fill="#4b2a40"/>
      <path d="M8 12Q10 9 13 8M20 6L22 5" stroke="#fffcd5" stroke-width="1.8" fill="none"/>
      <path d="M19 19.2v1M25 18v1" stroke="#472338" stroke-width="2"/>
      <path d="M21 22q1.4 1 2.2-.5" stroke="#673142" stroke-width="1.2" fill="none"/>`,
  },
  {
    id: 'dopi-candy-mint', hotspot: [3, 3],
    artwork: gradient('#fff3a6', '#ffcb62', '#db7334') +
      silhouette('M3 3L23 10Q25 11 22 13C32 15 29 30 18 28Q13 27 12 23Q10 25 9 22Z', '#553342') + `
      <path d="M8 6L9 16M13 8L14 15M6 9L17 10M8 14L14 15" stroke="#d97b34" stroke-width="1.5"/>
      <path d="M10 17C6 14 11 12 13 13C12 9 15 9 17 10Q21 6 23 13C32 15 29 29 19 28Q13 27 12 23C7 23 6 19 10 17Z"
        fill="#90f8d1" stroke="#553342" stroke-width="1.4"/>
      <path d="M12 22Q15 21 14 19C16 26 24 26 27 19C28 28 16 31 12 22" fill="#30c3b3"/>
      <path d="M17 13L18.5 11L20 13ZM11 18L14 15L13 18ZM20 21L22 18L23 21ZM16 23L17 20L19 22Z" fill="#62304a"/>
      <path d="M16 16Q19 13 22 16" stroke="#fff" stroke-width="2" fill="none"/>`,
  },
  {
    id: 'dopi-candy-cloud', hotspot: [3, 3],
    artwork: gradient('#ff809a', '#ff537f') +
      silhouette('M3 3Q17 4 22 12Q27 12 26 18C32 20 28 28 23 26C21 30 15 28 14 26Q7 28 8 21Q9 19 11 18Z', '#46375e') + `
      <path d="M5 5Q17 9 20 16L11 17Z" fill="#ffe060"/>
      <path d="M6 7Q13 11 16 16L12 18Z" fill="#60eeed"/>
      <path d="M6 9L14 17L11 19Z" fill="#9f7cff"/>
      <path d="M12 18Q11 12 17 14C20 9 27 12 26 18C32 20 28 28 23 26C21 30 15 28 14 26Q8 28 8 22Q8 19 12 18Z"
        fill="#fffbff" stroke="#46375e" stroke-width="1.5"/>
      <path d="M9 22Q10 25 15 23Q18 26 22 23Q26 25 28 21Q28 27 22.5 25Q19 29 14 25Q9 27 9 22Z" fill="#c9b7ff"/>
      <path d="M13.5 20Q15 22 16 20M21 20Q22 22 23.5 20" stroke="#49304f" stroke-width="1.6" fill="none"/>
      <path d="M24 2Q25 5 28 6Q25 7 24 10Q23 7 20 6Q23 5 24 2Z" fill="#ffdb51" stroke="#b45d18"/>`,
  },
  {
    id: 'dopi-candy-paw', hotspot: [4, 3],
    artwork: gradient('#fffefc', '#fffbfc', '#e4bbff') +
      silhouette('M4 3Q9 4 12 8C12 1 21 1 21 9C28 3 32 15 26 17C29 25 22 30 17 27C10 31 4 25 7 19C0 16 3 9 7 10Z', '#50325e') + `
      <path d="M7 20Q7 25 16 23Q24 26 25.6 19Q27 28 17 26Q8 29 7 20" fill="#d7a4f4"/>
      <g fill="#ff79a3" stroke="#ac4975" stroke-width="1.1">
        <path d="M11 19C13 18 13 14 16 14C19 14 19 17 22 18C25 21 22 24 18 22Q16 21 14 22C10 24 8 21 11 19Z"/>
        <ellipse cx="8.4" cy="14" rx="2" ry="2.5" transform="rotate(-36 8.4 14)"/>
        <ellipse cx="16.4" cy="8.5" rx="2.1" ry="2.9"/>
        <ellipse cx="24" cy="12.4" rx="2" ry="2.6" transform="rotate(24 24 12.4)"/>
      </g>
      <path d="M14.4 18L15.6 16.5" stroke="#ffdbef" stroke-width="1.5"/>`,
  },
  {
    id: 'dopi-candy-duck', hotspot: [4, 3],
    artwork: gradient('#fff6ac', '#ffdb36', '#ff9823') +
      silhouette('M4 3Q9 3 13 6C19 6 22 11 21 16Q24 18 28 14C31 29 9 31 7 21L3 19L5 16Q4 11 8 8Z', '#633345') + `
      <path d="M5 16Q10 15 12 18Q8 22 3 19Z" fill="#ff6947" stroke="#633345" stroke-width="1.4"/>
      <circle cx="12.5" cy="13" r="1.7" fill="#42233b"/>
      <circle cx="13" cy="12.5" r=".6" fill="#fff"/>
      <path d="M15 16H17" stroke="#ff9183" stroke-width="2.6"/>
      <path d="M8.5 12Q10 8.5 14 9" stroke="#ffffdc" stroke-width="1.8" fill="none"/>
      <path d="M15 21Q18 17 25 20Q20 26 15 21Z" fill="#ffba2d" stroke="#ab562e" stroke-width="1.3"/>
      <path d="M10 22Q15 26 23 23Q16 29 10 22" fill="#ec7d36"/>`,
  },
  {
    id: 'dopi-candy-melon', hotspot: [3, 3],
    artwork: gradient('#ffad8c', '#ff6d6a', '#ff1e5c') +
      silhouette('M3 3L28 10Q27 26 9 28Z', '#4d2541') + `
      <path d="M8 23Q21 21 23 9L28 10Q27 26 9 28Z" fill="#53d87c" stroke="#4d2541" stroke-width="1.3"/>
      <path d="M8 22Q20 21 22 9" fill="none" stroke="#fff3bf" stroke-width="2"/>
      <path d="M10 9l.6 1.2M16 10l1 1M14 15l1.1.9M10 16l.6 1.2" stroke="#4d2541" stroke-width="2"/>
      <path d="M6 6L11 7" stroke="#ffe1d0" stroke-width="1.6"/>
      <path d="M23 25L25 27M27 21H29M19 27V29" stroke="#ff7293" stroke-width="2"/>`,
  },
  {
    id: 'dopi-candy-jelly', hotspot: [4, 3],
    artwork: gradient('#eef1ff', '#9dd7ff', '#b17cff', '#ff96cb') +
      silhouette('M4 3Q11 6 16 5C25 4 31 15 26 19Q24 20 25 23Q28 27 24 27Q20 26 21 21L19 21C20 31 12 30 14 25Q15 23 14 21L12 20Q11 27 7 25Q5 24 8 19C4 18 4 13 6 10Z', '#422859') + `
      <path d="M8 19Q10 17 13 20Q16 23 19 20Q21 18 25 19" stroke="#573771" stroke-width="1.5" fill="none"/>
      <path d="M9 12Q11 8 16 8" stroke="#fff" stroke-width="2" fill="none"/>
      <path d="M12 13v1M21 13v1" stroke="#442352" stroke-width="2.4"/>
      <path d="M15 15Q16.5 17 18 15" stroke="#442352" stroke-width="1.3" fill="none"/>
      <path d="M9.8 16H11M22 16H23.2" stroke="#ff8cbc" stroke-width="2.3"/>
      <circle cx="25" cy="5" r="2.1" fill="#a9fcff" stroke="#564487"/>`,
  },
  {
    id: 'dopi-candy-taffy', hotspot: [3, 3],
    artwork: gradient('#fff391', '#ffb236', '#ff6864') +
      silhouette('M3 3L8 5L12 3L12 8C20 4 28 12 24 20L29 21L26 24L28 28L23 26L20 29L19 24C12 27 5 20 8 12L3 12L5 8Z', '#64294a') + `
      <path d="M12 8C20 4 28 12 24 20C20 28 9 25 8 18Q6 11 12 8Z" fill="#fff4ef" stroke="#64294a" stroke-width="1.3"/>
      <path d="M16 16Q11 15 9 12Q13 7 18 8Q12 10 16 16Q21 14 21 9.7Q27 15 22 21Q23 14 16 16Q16 21 20 23Q14 26 10 20Q13 22 16 16Z" fill="#ff397c"/>
      <circle cx="16" cy="16" r="1.5" fill="#ff397c"/>
      <path d="M10 17Q9 13 14 10" stroke="#fff" stroke-width="1.8" fill="none"/>
      <path d="M7 7L9 9M22 22L24 24" stroke="#bb5d35" stroke-width="1.6"/>`,
  },
  {
    id: 'dopi-candy-love', hotspot: [4, 3],
    artwork: gradient('#ffe4fa', '#ff74b4', '#e20d68') +
      silhouette('M4 3C11 6 27 2 27 12Q27 19 19 19C20 31 6 31 6 19Q6 10 4 3Z', '#712043') + `
      <path d="M7 16C8 27 18 24 17 17C24 18 27 12 24 9Q29 17 18 18C20 29 6 30 7 16Z" fill="#aa1255"/>
      <path d="M8 7.5Q12 7 17 8" stroke="#fff7fc" stroke-width="2.6" fill="none"/>
      <path d="M10 10L10.5 14" stroke="#ffdcef" stroke-width="1.8"/>
      <path d="M24 19Q25 24 29 24Q25 25 24 29Q23 25 19 24Q23 24 24 19Z" fill="#ffe869" stroke="#902955" stroke-width="1.2"/>`,
  },
] as const satisfies readonly Drawing[]
