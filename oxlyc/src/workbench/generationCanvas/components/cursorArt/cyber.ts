import { gradient, silhouette, type Drawing } from './drawing'

export const cyberCursors = [
  {
    id: 'dopi-cyber-pulse', hotspot: [3, 3],
    artwork: gradient('#2a526f', '#112338', '#05091b') +
      silhouette('M3 3 25 12 29 17H19L17 19 17 27 13 29Z', '#081326') + `
      <path d="M5.3 5.3 24 13 25.8 15 18 15 15 18 15 25 13.8 26Z" fill="#28faff"/>
      <path d="M8 8 21 13.6H17L13.6 17V21Z" fill="#142c40"/>
      <path d="M4 4 17 15 15 17Z" fill="#fff"/>
      <path d="m19 19 7 7m-3-7 4 4" stroke="#10213a" stroke-width="3.2"/>
      <path d="m19 19 7 7m-3-7 4 4" stroke="#15ecf6" stroke-width="1.4"/>`,
  },
  {
    id: 'dopi-cyber-ronin', hotspot: [3, 3],
    artwork: gradient('#fffc9e', '#ff6930', '#dc0035') +
      silhouette('M3 3 10 4 20 16 23 13 25 15 21 19 29 26 26 29 18 21 14 25 12 23 15 20 5 10Z', '#331328') + `
      <path d="M4 4 9 5 18.8 16.7 17 18Z" fill="#fff5d8"/>
      <path d="M4 4 7 9 16.8 18.5 15 19 6 9Z" fill="#ed163d"/>
      <path d="m13.3 23.3 10.2-9.1M19 19l8 8" fill="none" stroke="#261127" stroke-width="3.4"/>
      <path d="M21 17 16 21.5m6 2 1.5-1.5m1 4 1.5-1.5" stroke="#ffdd93" stroke-width="1.4"/>
      <path d="m16 4 3 4m-14 8 3 3" stroke="#ff4d31" stroke-width="2"/>`,
  },
  {
    id: 'dopi-cyber-owl', hotspot: [4, 3],
    artwork: gradient('#676fa0', '#352d5e', '#160e28') +
      silhouette('M4 3 13 9H19L28 4 26 13 28 16 26 23 16 29 6 23 4 16 6 13Z', '#1f163a') + `
      <path d="M6 6 16 13 26 7 24 14H8Z" fill="#8e88fe"/>
      <path d="M6 12 16 16 26 12V20L21 24 16 22 11 24 6 20Z" fill="#0c0824"/>
      <path d="M7 14 14.7 17 12 21 8 19ZM25 14 17.3 17 20 21 24 19Z" fill="#ff369e"/>
      <path d="m9 16 4 1.6m10-1.6-4 1.6" stroke="#ffe7ec" stroke-width="1.6"/>
      <path d="M16 19 18 21 16 25 14 21Z" fill="#62ecff"/>`,
  },
  {
    id: 'dopi-cyber-jet', hotspot: [3, 3],
    artwork: gradient('#bfefff', '#7482e6', '#2921a3') +
      silhouette('M3 3 14 8 26 8 29 11 18 14 23 18 27 18 28 21 21 28 18 27 18 23 14 18 11 29 8 26 8 14Z', '#161646') + `
      <path d="M4 4 14 9 26 9 18 12 25 20 20 25Z" fill="#c2edff"/>
      <path d="M7 7 14 11 16 15 15 16 11 14Z" fill="#162157"/>
      <path d="m9 9 4 2 1 2Z" fill="#41ffff"/>
      <path d="M10 25 10 16 13 19ZM25 10 16 10 19 13Z" fill="#4742e6"/>
      <path d="m19 25 6-6m-10-3 8 7" stroke="#23216e" stroke-width="2"/>
      <path d="m23 26 3 3m0-6 3 3" stroke="#0b678e" stroke-width="3.5"/>
      <path d="m23 26 3 3m0-6 3 3" stroke="#49fffc" stroke-width="2"/>`,
  },
  {
    id: 'dopi-cyber-glitch', hotspot: [5, 3],
    artwork: silhouette('M5 3H9V6H12V9H18V12H15V15H20V18H24V21H17V24H20V28H14V25H12V21H10V24H5V16H8V13H5Z', '#15132e', '#fbfafc') + `
      <path d="M6 5H8V12H6ZM4 14H11V16H4ZM6 17H9V21H6ZM19 12H23V14H19Z" fill="#02f6fc"/>
      <path d="M11 10H21V12H11ZM15 16H23V18H15ZM14 21H16V24H14ZM16 24H19V28H16ZM24 23H28V25H24Z" fill="#ff1987"/>
      <path d="M3 13H12V14.5H3ZM17 10H26V11.5H17ZM12 17H22V19H12ZM7 25H10V27H7Z" fill="#141527"/>`,
  },
  {
    id: 'dopi-cyber-viper', hotspot: [3, 3],
    artwork: gradient('#e5ff4d', '#96e90f', '#00ac63') +
      silhouette('M3 3 16 6 19 9 29 10 23 16 17 15 22 21 15 20 13 28 8 22 9 16 5 13Z', '#132729') + `
      <path d="M5 5 15 7 18 10 25 11 22 14 15 13Z" fill="#14282d"/>
      <path d="m10 8 6 1 2 2-5-1Z" fill="#ecff32"/>
      <path d="M6 8 16 18 13 17 12 25 10 22 11 15 7 12Z" fill="#105244"/>
      <path d="M9 11 13 15 12 19Z" fill="#edffb2"/>
      <path d="M21 17 25 21 25 26M25 21H29" stroke="#14252d" stroke-width="3.4" fill="none"/>
      <path d="M21 17 25 21 25 26M25 21H29" stroke="#b6ff0d" stroke-width="1.6" fill="none"/>`,
  },
  {
    id: 'dopi-cyber-sunset', hotspot: [4, 3],
    artwork: gradient('#280743', '#441577', '#090d3c') +
      silhouette('M4 3 28 19 18 20 11 28Z', '#20113e') + `
      <defs><linearGradient id="sun" x2="0" y2="1"><stop stop-color="#ffee5e"/><stop offset="1" stop-color="#ff106e"/></linearGradient></defs>
      <circle cx="14.3" cy="15.3" r="5.2" fill="url(#sun)"/>
      <path d="M8 16H20M8 18H20" stroke="#631453" stroke-width=".9"/>
      <path d="M8 17 11 15 16 19 20 15 26 18.5 18 19 11 26Z" fill="#180f41"/>
      <path d="M9 19H20M10 21H16M11 24H13M14 19 11 23" fill="none" stroke="#08e8ff" stroke-width=".9"/>
      <path d="M6 6 7.5 12M20 7H26M24 10H28" stroke="#ff539b" stroke-width="1.8"/>`,
  },
  {
    id: 'dopi-cyber-volt', hotspot: [3, 3],
    artwork: gradient('#fffca8', '#fc31ed', '#7622fc') +
      silhouette('M3 3 25 11 17 14 29 28 7 17 14 14Z', '#390d44') + `
      <path d="M6 5 22 11 16 13Z" fill="#ffef72"/>
      <path d="M6 5 18 13 13 17 25 25 10 17 16 14Z" fill="#fff"/>
      <path d="M6 13H3M8 22 5 25M14 26V29M24 4 21 6M26 17H29" stroke="#fc33b5" stroke-width="2"/>`,
  },
  {
    id: 'dopi-cyber-chip', hotspot: [3, 3],
    artwork: gradient('#295a55', '#12363c', '#0b1424') +
      silhouette('M3 3 12 6 15 9H25V12H28V15H25V20H28V23H25V25H23V28H20V25H15V28H12V25H9V15L6 12Z', '#061c2a') + `
      <path d="M5 5 11 7 16 12 12 16 7 11Z" fill="#6affbe"/>
      <path d="M9 9 13 13M16 10V14M21 10V14M10 17H14M10 21H14M22 14H26M22 21H26M14 22V26M21 22V26" stroke="#ffc758" stroke-width="1.5"/>
      <rect x="13" y="13" width="9" height="9" rx="1" fill="#0f182b" stroke="#72ffcb" stroke-width="1.5"/>
      <path d="M15.5 15.5H19.5V19.5H15.5Z" fill="#50ffac"/>`,
  },
  {
    id: 'dopi-cyber-mecha', hotspot: [4, 3],
    artwork: gradient('#fff', '#d3e5f4', '#8fa4b9') +
      silhouette('M4 3 18 8 19 11 24 11 29 17 20 17 17 14 14 17 17 20 17 29 11 24 11 19 8 18Z', '#192031') + `
      <path d="M6 6 16 10 18 14 14 18 10 16Z" fill="#192031"/>
      <path d="M8 8 15 11 16 14 14 16 11 15Z" fill="#ff6420"/>
      <path d="M18 13H23L25 15H20ZM13 18V23L15 25V20Z" fill="#343c4d"/>
      <path d="M20 20H24V24H20Z" fill="#ff692c" stroke="#192031" stroke-width="1.6"/>
      <path d="M23 27H27V23" stroke="#192031" stroke-width="3.6" fill="none"/>
      <path d="M23 27H27V23" stroke="#ffb200" stroke-width="1.6" fill="none"/>`,
  },
  {
    id: 'dopi-cyber-orbit', hotspot: [3, 3],
    artwork: gradient('#4427c5', '#170949', '#030820') +
      silhouette('M3 3 15 8A10 10 0 1 1 8 15Z', '#181232') + `
      <path d="M5 5 17 10 10 17Z" fill="#92efff"/>
      <circle cx="17.5" cy="17.5" r="7.8" fill="#0b0924" stroke="#8b7eff" stroke-width="1.7"/>
      <path d="M9 14C-4 31 23 21 28 11Q30 7 25 9" stroke="#231746" stroke-width="3.6" fill="none"/>
      <path d="M9 14C-4 31 23 21 28 11Q30 7 25 9" stroke="#3cfcff" stroke-width="1.8" fill="none"/>
      <path d="M12 16Q14 10 20 12" stroke="#fff" stroke-width="1.3" fill="none"/>
      <circle cx="24" cy="16" r="2" fill="#fff"/>`,
  },
  {
    id: 'dopi-cyber-lock', hotspot: [16, 16],
    artwork: `<defs><path id="sight" d="M7 10 11 5H21L25 10M7 22 11 27H21L25 22M4 16H9M23 16H28M16 5V9M16 23V27"/></defs>
      <g fill="none"><use href="#sight" stroke="#fff" stroke-width="4.6"/>
      <use href="#sight" stroke="#121320" stroke-width="3.6"/>
      <use href="#sight" stroke="#ffca09" stroke-width="1.7"/></g>
      <circle cx="16" cy="16" r="2.3" stroke="#fff" stroke-width="1.2" fill="#171b27"/>
      <circle cx="16" cy="16" r="1.3" fill="#ff4722"/>`,
  },
] as const satisfies readonly Drawing[]
