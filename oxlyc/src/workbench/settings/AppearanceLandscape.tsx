import { useId } from 'react'

// Inline artwork keeps this sample independent of project media and network access.
export function AppearanceLandscape({ night = false }: { night?: boolean }): React.JSX.Element {
  const id = useId()
  return (
    <svg viewBox="0 0 140 92" preserveAspectRatio="xMidYMid slice" width="100%" height="100%">
      <defs>
        <linearGradient id={id} x2="0" y2="1">
          <stop stopColor={night ? '#393d8b' : '#8877d4'} />
          <stop offset=".56" stopColor={night ? '#ac87df' : '#ffa4a0'} />
          <stop offset=".78" stopColor={night ? '#ffc2ac' : '#ffdb9f'} />
          <stop offset="1" stopColor={night ? '#8a8ecf' : '#ee979e'} />
        </linearGradient>
      </defs>
      <rect width="140" height="92" fill={`url(#${id})`} />
      <circle cx={night ? 101 : 57} cy={night ? 26 : 41} r={night ? 11 : 17} fill="#fff2cf" />
      {night && <path d="M18 21h.1m23-8h.1m-7 17h.1m47-9h.1m44 15h.1M68 10h.1m-23 32h.1M119 9h.1" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />}
      <path d="M0 47 13 38 33 46 48 42 86 59 110 48 140 51V68H0Z" fill={night ? '#8063b1' : '#be7094'} />
      <path d="m0 34 17 12 10-1 14 8 23 5 18 9H0ZM140 36l-14 7-10 10-17 1-21 12h62Z" fill={night ? '#514993' : '#854d82'} />
      <path d="M0 56Q26 58 65 74L40 77H0ZM140 49Q120 65 93 70L140 80Z" fill={night ? '#38366f' : '#573b6f'} />
      <path d="M140 69 99 76 72 92h68ZM0 63 44 80 58 92H0Z" fill={night ? '#25234c' : '#402c5a'} />
      <path d="M77 68h20m-28 4h18m-27 7h24m-18 4h8" stroke="#fff2d8" opacity=".65" />
    </svg>
  )
}
