import './petWorkAccent.css'

const glint = 'M0 -8Q1.2 -1.1 6.5 0Q1.2 1.1 0 8Q-1.1 1 -6.5 0Q-1.1 -1 0 -8Z'
const focus = 'M6 38V32Q6 29 9 29H15M16 46H21Q24 46 24 43V38'

// Draw only around the silhouette. The centre belongs to her face and tools.
function marks(action: string, outfit: string) {
  switch (action) {
    case 'ponder':
      return <g>
        <circle className="pet-idea-dot" cx="78" cy="28" r="2.1" fill="#fffaf7" />
        <circle className="pet-idea-dot" cx="85" cy="22" r="3" />
        <g className="pet-idea-dot">
          <circle cx="90" cy="12" r="4.3" />
          <path d="M87.6 11.8Q87.8 10.3 89.5 10" fill="none" stroke="white" strokeWidth="1.4" />
        </g>
      </g>
    case 'spark':
    case 'show':
      return <g className="pet-idea-glow">
        <path d={glint} transform="translate(85 19) rotate(12)" fill="#ffe481" />
        <path d={glint} transform="translate(92 29) scale(.56)" strokeWidth="1.5" />
        <circle cx="85" cy="19" r="1.8" fill="white" stroke="none" />
      </g>
    case 'search':
      return <g className="pet-idea-glow">
        <path d={focus} strokeWidth="2.5" fill="none" />
        <path d={focus} strokeWidth="1.35" stroke="currentColor" fill="none" />
        <path d={glint} fill="#ffe695" transform="translate(15 37) scale(.67)" />
      </g>
    case 'read':
      return <g className="pet-idea-page">
        <path d="M4 48Q4 45 7 45L15 44L20 48L21 61L6 63Z" fill="#fffaf1" />
        <path d="M15 44V49L20 48Z" />
        <path d="M8 51L13 50M9 58L15 57" fill="none" />
        <path className="pet-idea-line" d="M7 55L18 53.5" stroke="currentColor" strokeWidth="2.4" />
      </g>
    case 'type':
    case 'typeFast':
      return <>
        <path className="pet-idea-tap" d="M17 60Q12 56 14 53Q18 52 17 60ZM14 63Q7 59 6 63Q7 66 14 63Z" />
        <path className="pet-idea-tap" d="M81 58Q80 50 83 51Q86 52 81 58ZM84 61Q89 55 91 58Q92 61 84 61Z" fill="#ffe483" />
      </>
    case 'tune':
      return <g className="pet-idea-clack">
        <path d="M13 51Q4 57 13 65Q8 57 13 51ZM8 51Q1 55 6 61Q4 56 8 51Z" />
        <path d="M85 51Q94 57 85 65Q90 57 85 51ZM90 51Q97 55 92 61Q94 56 90 51Z" />
      </g>
    case 'create':
      return outfit === 'denim' ? <g className="pet-idea-flash">
        <circle cx="16" cy="47" r="10.5" fill="#ffdc6c" opacity=".3" stroke="none" />
        <path d="M16 35Q17 45 25 41Q19 47 27 50Q17 48 18 58Q15 49 8 55Q14 48 5 46Q15 47 11 39Q16 44 16 35Z"
          fill="#fffef8" stroke="#f8c45d" />
      </g> : <g>
        <path className="pet-idea-paint" d="M82 57Q81 48 86 45C91 43 90 51 82 57Z" />
        <circle className="pet-idea-paint" cx="91" cy="54" r="2.4" fill="#ffe078" />
        <circle className="pet-idea-paint" cx="80" cy="42" r="1.9" fill="#8ee9eb" />
      </g>
    case 'ask':
      return <g className="pet-idea-tilt">
        <path d="M79 17C78 10 90 7 91 15Q91 19 87 21Q85 22 85 24L81 25Q80 21 85 18C90 14 83 12 83 17Z" />
        <circle cx="84" cy="29" r="2.4" />
      </g>
    case 'oops':
      return <g className="pet-idea-sweat">
        <path d="M78 19C79 25 72 31 80 33C87 33 84 26 78 19Z" fill="#9ee7ff" stroke="#476ca2" />
        <path d="M81 30Q82 29 81 27" fill="none" stroke="white" strokeWidth="1.6" />
      </g>
    default:
      return null
  }
}

export function PetWorkAccent({ action, outfit }: { action: string; outfit: string }) {
  const art = marks(action, outfit)
  if (!art) return null
  // The two typing drawings alternate rapidly. Let their taps finish together.
  return <svg key={action === 'typeFast' ? 'type' : action} data-pet-work-accent={action} data-tint={outfit}
    aria-hidden="true" focusable="false" viewBox="0 0 98 98" fill="currentColor"
    stroke="#72517c" strokeWidth="1" strokeLinejoin="round" strokeLinecap="round">
    {art}
  </svg>
}
