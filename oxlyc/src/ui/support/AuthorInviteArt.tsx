import { useId } from 'react'

// One decorative layer. Stretch the fine threads, keep the cut-glass mark at its native aspect.
export function AuthorInviteArt() {
  const id = useId()
  return (
    <>
      <svg className="author-invite__threads" viewBox="0 0 500 60" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="1" y2="0">
            <stop stopColor="#8fbdfd" stopOpacity="0" />
            <stop offset=".23" stopColor="var(--thread-blue)" />
            <stop offset=".46" stopColor="var(--thread-violet)" />
            <stop offset=".66" stopColor="var(--thread-pink)" />
            <stop offset=".84" stopColor="var(--thread-blue)" />
            <stop offset="1" stopColor="#89baff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g fill="none" stroke={'url(#' + id + ')'}>
          {Array.from({ length: 22 }, (_, i) => (
            <path
              key={i}
              opacity={i === 0 ? 1 : 0.11 + i * 0.006}
              strokeWidth={i === 0 ? 1.35 : 0.65}
              d={
                'M0 ' +
                (58 - i * 1.6) +
                ' C124 ' +
                (91 - i * 4.3) +
                ' 160 ' +
                (5 + i * 3.5) +
                ' 267 ' +
                (31 + i * 0.87) +
                ' S397 ' +
                (-18 + i * 4) +
                ' 510 ' +
                (2 + i * 2.6)
              }
            />
          ))}
          {Array.from({ length: 12 }, (_, i) => (
            <path
              key={i}
              opacity={i === 0 ? 0.87 : 0.16}
              strokeWidth=".85"
              d={
                'M0 10 C116 ' +
                (76 - i * 4) +
                ' 180 ' +
                (93 + i * 2) +
                ' 280 ' +
                (28 - i * 0.7) +
                ' S421 ' +
                (74 - i * 5) +
                ' 500 30'
              }
            />
          ))}
        </g>
      </svg>
      <svg className="author-invite__gem" viewBox="0 0 36 36" aria-hidden="true">
        <path fill="var(--gem-shine)" d="M15 2c2 10 4 13 14 16-10 2-12 5-14 16C12 23 10 21 1 18 11 15 13 12 15 2Z" />
        <path fill="#64ceff" d="M15 2v16H1C11 15 13 12 15 2Z" />
        <path fill="#a58aff" d="M15 34V18h14c-10 2-12 5-14 16Z" />
        <path fill="#7562f7" d="m15 18-5-4L15 2Zm0 0 5 4-5 12Z" />
        <path fill="#facaff" d="m15 18 4-6 10 6Z" />
        <path fill="var(--gem-shine)" d="M28 1q1 6 7 7-6 1-7 7-1-6-7-7 6-1 7-7Z" />
        <circle cx="28" cy="28" r="1.65" fill="#8dddfc" />
      </svg>
    </>
  )
}
