import React from 'react'
import './puppyCage.css'

// Use one cool bevel for all the square tubes, including the moving gate.
// A muted outer rim keeps the silhouette legible on a black canvas.
function Tubes({ d, weight = 4 }: { d: string; weight?: number }) {
  return <g>
    <path d={d} stroke="#a5b2c9" strokeOpacity=".84" strokeWidth={weight + 1.3} />
    <path d={d} stroke="#090b10" strokeWidth={weight} />
    <path d={d} transform="translate(-.48 -.55)" stroke="#3f4858" strokeWidth={weight * .39} />
  </g>
}

function Padlock() {
  const loop = 'M36 14V8a7 7 0 0 1 14 0v6'
  return <g className="pup-cage-latch" stroke="#291b19" strokeLinejoin="round">
    <g className="pup-cage-loop">
      <path d={loop} stroke="#16141a" strokeWidth="6.2" />
      <path d={loop} stroke="#ecad35" strokeWidth="3.8" />
      <path d={loop} stroke="#fff5ba" strokeWidth="1.4" transform="translate(-.55 -.45)" />
    </g>
    <rect x="31" y="10" width="24" height="18" rx="3.4" fill="#cc7917" strokeWidth="2" />
    <rect x="32" y="11" width="22" height="14.8" rx="2.5" fill="#ffcb43" stroke="none" />
    <path d="M33 21L42 12H48L34 25H33Z" fill="#ffe580" stroke="none" />
    <path d="M33.6 16V14Q33.6 12.6 35 12.6H50" stroke="#fff6c5" strokeWidth="1.6" />
    <path d="M52 18V23" stroke="#e6a028" strokeWidth="1.4" />
    <path d="M41.7 20a2.7 2.7 0 1 1 2.6 0L45 23.5H41Z" stroke="none" fill="#311f1e" />
  </g>
}

/** The same hinge position for the empty crate and the occupied crate means
 * a new closed instance picks up exactly where the open one left off. */
export const PuppyCage = React.memo(function PuppyCage({ still, open = false }: { still: boolean; open?: boolean }) {
  return <svg className="pup-cage" data-still={still || undefined} data-open={open}
    aria-hidden="true" focusable="false" viewBox="0 0 92 80" fill="none" strokeLinejoin="round">
    {open && <g opacity=".46">
      <rect x="13" y="5" width="76" height="62" fill="#171c26" opacity=".25" />
      <Tubes d="M13 5V67H89M13 67L3 75M28 5V67M57 5V67M73 5V67M13 23H89M13 56H89" weight={1.8} />
    </g>}
    <path d="M3 13L13 5H89V67L80 75V13Z" fill="#222634" opacity=".44" />
    <Tubes d="M3 13L13 5H89V67L80 75M80 13L89 5" weight={3.7} />
    <Tubes d="M18 13L28 5M32 13L42 5M48 13L58 5M63 13L73 5M80 31L89 23M80 50L89 42M80 64L89 56" weight={2.4} />
    <Tubes d="M3 13H80V75H3Z" weight={5.6} />
    <g className="pup-cage-door">
      <Tubes d="M7 17H77V71H7Z" weight={3} />
      {/* A wider interval around the eyes works in either orientation. */}
      <Tubes d="M16 17V71M46 17V71M72 17V71M7 31H77M7 65H77" weight={2.5} />
    </g>
    <path d="M4 11H22M3 18V38M79 16V69M7 74H53M83 9L87 6" stroke="#8894aa" strokeWidth="1.2" />
    {[23, 54].map(y => <g key={y} transform={`translate(74 ${y})`}>
      <rect width="9" height="9.5" rx="1.4" fill="#252932" stroke="#0c0e17" strokeWidth="1.7" />
      <path d="M1 2H8M1 6.8H8" stroke="#8693a9" strokeWidth="1.2" />
    </g>)}
    <path d="M4 13H5M4 74H5M79 13H80M79 74H80" stroke="#adb6cb" strokeWidth="2.2" strokeLinecap="round" />
    {!open && <Padlock />}
  </svg>
})
