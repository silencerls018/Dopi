import { gradient, silhouette, type Drawing } from './drawing'

export const retroCursors = [
  {
    id: 'dopi-retro-race', hotspot: [3, 3],
    artwork: silhouette('M3 3 28 13 20 16 27 20 20 20 23 27 16 22 13 28Z', '#231932', '#ff383d') + `
      <clipPath id="flag"><path d="M3 3 24 13 16 16 13 24Z"/></clipPath>
      <g clip-path="url(#flag)">
        <path fill="white" d="M3 3H24V24H3Z"/>
        <path d="M3 3h4v4H3ZM7 7h4v4H7Zm8 0h4v4h-4ZM11 11h4v4h-4Zm8 0h4v4h-4ZM7 15h4v4H7Zm8 0h4v4h-4ZM11 19h4v4h-4Z" fill="#19162c"/>
      </g>
      <path d="M3 3 13 24 16 16 24 13Z" fill="none" stroke="#19162c" stroke-width="1.25"/>
      <path d="m16 16 4.5 7-3.6-3Z" fill="#ffea61"/>`,
  },
  {
    id: 'dopi-retro-orbit', hotspot: [3, 3],
    artwork: gradient('#fff', '#b7caff', '#413aa7', '#ffeeff', '#8a82f9') +
      silhouette('M3 3Q15 11 25 5Q19 15 26 27Q15 20 5 26Q11 15 3 3Z', '#382565') + `
      <path d="M3 3Q15 11 25 5L15 15ZM15 15 26 27Q15 20 5 26Z" fill="#fff"/>
      <path d="M4.5 4.5 15 15 5.8 25Q11 15 4.5 4.5M24 6Q19 15 25 26L15 15Z" fill="url(#g)"/>
      <path d="M15 15 23 7.6 16.6 16.6 6.5 24.5Z" fill="#3733a5"/>
      <path d="M3 3Q15 11 25 5M26 27Q15 20 5 26" stroke="#382565" fill="none" stroke-width="1.5"/>
      <path d="M8 14C-9 28 35 14 27 10Q26 9 23 10" fill="none" stroke="#531163" stroke-width="3.6"/>
      <path d="M8 14C-9 28 35 14 27 10Q26 9 23 10" fill="none" stroke="#ff54b9" stroke-width="1.9"/>
      <path d="m15 3 1 2.5L18 6l-2 1-1 2-1-2-2-1 2-.5Z" fill="#fb50bc" stroke="#591168" stroke-width=".8"/>`,
  },
  {
    id: 'dopi-retro-smile', hotspot: [3, 3],
    artwork: silhouette('M3 3Q8 5 16 5A11.5 11.5 0 1 1 5 16Q5 10 3 3Z', '#20172e', '#ffdb0d') + `
      <path d="M6 17A11 11 0 0 0 27 15Q24 22 17 23Q9 24 6 17" fill="#ff961b"/>
      <g transform="rotate(-19 16 16)" stroke="#211630" fill="none">
        <path d="M13 11v4m6-4v4" stroke-width="2.8"/>
        <path d="M9 17.5C11 25.5 21 25.5 23 17.5m-15 1 2-1.7m12 0 2 1.7" stroke-width="1.8"/>
      </g>
      <path d="M7.8 12Q9 9 12 8" fill="none" stroke="#fffde4" stroke-width="1.7"/>
      <path d="m25 21 1.3 3 2.7 1-2.7 1-1.3 3-1.2-3-3-1 3-1Z" fill="#4effd4" stroke="#20172e" stroke-width="1.25"/>`,
  },
  {
    id: 'dopi-retro-roller', hotspot: [4, 3],
    artwork: silhouette('M4 3 16 5 17 11Q18 13 24 14Q29 15 28 21H6L7 14Z', '#362252', '#50ece0') + `
      <path d="M5.5 5 15.5 6.5 16 10 6.5 8Z" fill="#ff57ac"/>
      <path d="M6.5 10 15 12M7 13 18 15" stroke="#fcffd8" stroke-width="1.7"/>
      <path d="M13 7.5 16 7M14 10.5 17 10M15 14 18 12.8" stroke="#362252" stroke-width="1.6"/>
      <path d="M7 16 17 19 25 18 27 20H7Z" fill="#2099d7"/>
      <path d="M7 21H27L25 24H8Z" fill="#ffde55" stroke="#362252" stroke-width="1.5"/>
      <path d="M21 15Q25 15 26 17" stroke="#fff" stroke-width="1.5" fill="none"/>
      <path d="M10 25h.1m12.9 0h.1" stroke="white" stroke-width="10"/>
      <g stroke="#362252" fill="#ff59a8" stroke-width="1.5">
        <circle cx="10" cy="25" r="3.6"/><circle cx="23" cy="25" r="3.6"/>
      </g>
      <path d="M10 25h.1m13 0h.1" stroke="white" stroke-width="2.2"/>`,
  },
  {
    id: 'dopi-retro-vinyl', hotspot: [3, 3],
    artwork: silhouette('M3 3 22 6 20 26 6 25Z', '#261c38', '#fff1b8') + `
      <path d="M4.5 9 14 5.5 19 6.3 5 13Z" fill="#ff4853"/>
      <path d="M5 13 19 6.3 20 10 5.5 17Z" fill="#ff9231"/>
      <path d="M5.5 17 20 10 17 16 6 21Z" fill="#2bc6c4"/>
      <circle cx="18.5" cy="17.7" r="10.5" fill="#201b35" stroke="white" stroke-width="1.5" paint-order="stroke"/>
      <path d="M10 18A8.5 8.5 0 0 1 17 9.4M27 17A8.5 8.5 0 0 1 20 26" fill="none" stroke="#8882bf" stroke-width="1.5"/>
      <path d="M13 17Q13 14 16 13M24 18Q24 21 21 22" fill="none" stroke="#e2d7ff" stroke-width="1.5"/>
      <circle cx="18.5" cy="17.7" r="4" fill="#ff3559"/>
      <circle cx="18.5" cy="17.7" r="1.5" fill="#fff1ad"/>`,
  },
  {
    id: 'dopi-retro-surf', hotspot: [3, 3],
    artwork: gradient('#ffe977', '#ff9551', '#f55087') +
      silhouette('M3 3Q9 6 16 5C27 3 31 17 25 22Q22 25 14 28Q5 25 5 14Z', '#163552') + `
      <circle cx="19.5" cy="12.5" r="5.5" fill="#fff0a1"/>
      <path d="M11 11H25M12 14H26M15 17H26" stroke="#ff8254" stroke-width="1.4"/>
      <path d="M5.5 13C10 7 21 10 21 18C16 14 13 23 26 20Q24 24 14 27C7 25 5 18 5.5 13Z" fill="#0fc8c7"/>
      <path d="M6 13Q14 7 20 16C16 14 13 23 25 21" fill="none" stroke="#fcffff" stroke-width="2"/>
      <path d="M6 17Q9 12 15 15Q9 22 20 24L14 27Q7 24 6 17" fill="#255ea6"/>
      <path d="M8.5 18Q9 17 11 17" stroke="#8dffec" stroke-width="1.5"/>`,
  },
  {
    id: 'dopi-retro-flame', hotspot: [3, 3],
    artwork: gradient('#ff7d23', '#ff392c', '#dd0c56') +
      silhouette('M3 3C9 6 16 3 20 12Q23 10 21 6Q31 11 27 22Q26 16 22 17Q19 19 25 27Q15 26 13 20Q11 22 13 28C3 23 7 13 3 3Z', '#401627') + `
      <path d="M5 5C8 8 14 6 17 14Q18 17 22 14C16 16 17 20 20 24C14 21 15 16 11 17Q9 18 10 21C7 16 9 10 5 5Z" fill="#ffce19"/>
      <path d="M7 7C11 9 13 9 15 15Q11 12 10 15Z" fill="#fffde0"/>
      <path d="M25 11Q27 12 27 15" fill="none" stroke="#ffcf4a" stroke-width="1.5"/>`,
  },
  {
    id: 'dopi-retro-guitar', hotspot: [3, 3],
    artwork: silhouette('M3 3 9 5 10 8 17 15C19 13 17 11 16 10Q22 10 22 16C23 19 26 15 28 20C30.5 26 21 31 17 26C14 22 17 21 12 20Q9 20 9 16Q13 19 14 17L7 10 5 9Z', '#361b39', '#ff404c') + `
      <path d="M20 13Q22 18 24 19L19 24Q17 20 13 19Z" fill="#fff4d1"/>
      <path d="M7 8 19 20" stroke="#3c2449" stroke-width="3.7"/>
      <path d="M6 7 18 19" stroke="#ffd466" stroke-width="1.4"/>
      <path d="m9 12 2-2m0 4 2-2m5 12 5-5" stroke="#3c2449" stroke-width="1.7"/>
      <path d="M21 26Q25 27 26 23" fill="none" stroke="#ffa358" stroke-width="1.8"/>
      <path d="M20 3v4m-2-2h4M5 21v5m-2.5-2.5h5" stroke="#ffb129" stroke-width="2"/>`,
  },
  {
    id: 'dopi-retro-daisy', hotspot: [3, 3],
    artwork: silhouette('M3 3Q12 3 14 10C17 0 26 4 22 11C30 8 31 18 24 18C32 22 25 30 20 23C20 30 10 29 12 22C3 27 2 17 9 15C4 14 4 8 3 3Z', '#572543', '#fc80be') + `
      <path d="M5 5Q12 6 13 13Q8 12 5 5M17 11Q17 6 21 7L20 10M22 14Q26 12 27 15L22 16M14 22Q14 27 17 26L17 22M10 17Q6 19 9 21L12 19" fill="#ffe9ce"/>
      <circle cx="16" cy="16" r="6" fill="#ffb21c" stroke="#56213e" stroke-width="1.5"/>
      <path d="M13 15Q14 12 17 13" stroke="#fffad3" stroke-width="1.7" fill="none"/>
      <path d="M21 21Q25 21 25 25Q22 25 21 21" fill="#ffe9ce"/>`,
  },
  {
    id: 'dopi-retro-pop', hotspot: [3, 3],
    artwork: silhouette('M3 3 13 8 18 3 19 11 27 8 24 16 29 19 21 21 21 28 14 24 7 28 8 20 3 17 7 13Z', '#191935', '#fb278f') + `
      <path d="m7 8 8 5 3-4-1 7 7-1-5 4v5l-5-3-4 3 1-5-4-2 3-3Z" fill="#75dcff"/>
      <path d="M18 22 27 26 21 20" stroke="white" stroke-width="3.5"/>
      <path d="M3 3 16 10 12 13 23 16 19 18 27 26 12 19 16 17 7 14 10 11Z" fill="#ffe51a" stroke="#191935" stroke-width="1.45"/>
      <path stroke="#19204a" stroke-width="1.6" d="M20 13h.1m2-1h.1M11 22h.1m2 1h.1"/>
      <path d="m8 7 4 3" stroke="#fff" stroke-width="1.4"/>`,
  },
  {
    id: 'dopi-retro-mvp', hotspot: [4, 3],
    artwork: silhouette('M4 3 27 9 26 14 29 17 24 18 23 23 17 25 14 28 12 24 9 25Z', '#1b1937', '#ff3049') + `
      <path d="M4 3 26 9 10 24Z" fill="#2547c3" stroke="#1b1937" stroke-width="1.4"/>
      <path d="M11 10 13.5 9 13.5 15.5M11.5 15.5H15.5" stroke="#fff9d8" stroke-width="2.2" fill="none"/>
      <path d="M12 22 24 11" stroke="#fff9d8" stroke-width="1.6"/>
      <path d="m21 19 3-4m-6 6-1 2" stroke="#ffdb32" stroke-width="1.6"/>`,
  },
  {
    id: 'dopi-retro-spray', hotspot: [3, 3],
    artwork: silhouette('M3 3 12 6 11 9 8 9 7 12Z', '#311441', '#ff2da2') + `
      <path d="m14 4 1-.5M4 15v1" stroke="#ed278c" stroke-width="2.5"/>
      <g transform="translate(1.2 1) scale(.9) rotate(-36 19 19)">` +
      silhouette('M12.5 28V14L16.5 11V7H22V11L26 14V28Z', '#30144a', '#8a4df1') + `
        <path d="M17 8H21V11H17Z" fill="#ff49b2"/>
        <path d="M13 15H25V25H13Z" fill="#44e9d5"/>
        <path d="M14 14H25M14 25H25" stroke="#30144a" stroke-width="1.5"/>
        <path d="M19 15 20.6 18 24 18.5 21.6 21 22 24 19 22 16 24 16.4 21 14 18.5 17.4 18Z" stroke="#371345" fill="#ff55b3"/>
        <path d="M15 13 17 12" stroke="white" stroke-width="1.5"/>
      </g>`,
  },
] as const satisfies readonly Drawing[]
