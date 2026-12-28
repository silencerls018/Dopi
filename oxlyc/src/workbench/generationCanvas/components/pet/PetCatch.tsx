import React from 'react'
import { PetNodePreview } from './PetNodePreview'
import { PrintWings } from './PetCatchFlight'
import type { CatchOrigin } from './petHandoff'
import { FLIGHT_MS, MENU_THROW_MS, windows } from './usePetExpression'
import type { PetPose } from './PetSprite'
import type { PetWorkPhase } from './petWork'
import type { CatchPractice } from './petPractice'
import './petCatch.css'

// Work poses reuse the same paper. Keep its drawing inside the illustration
// so the hands, shadows and outline stay visible at every canvas scale.
function WorkNote({ phase }: { phase: PetWorkPhase }) {
  return <svg viewBox="0 0 24 16" width="100%" height="100%" fill="none" strokeLinecap="round">
    {phase === 'waiting' ? <>
      <path d="M8.8 5.2C9.1 1.5 15.9 1.1 15.9 4.9C15.9 7.6 12 7 12 10" stroke="#9162c5" strokeWidth="2.5" />
      <circle cx="12" cy="13.2" r="1.4" fill="#e182a9" />
    </> : phase === 'done' ?
      <path d="M12 14C8 11 4.5 8.7 4.5 5.4C4.5 1 9.4 0 12 4C15 0 19.5 1 19.5 5.4C19.5 8.9 15.4 11.5 12 14Z" fill="#f48bb1" /> :
      <>
        <path d="M5 4H14M5 8H19M5 12H12" stroke="#987ac4" strokeWidth="1.8" />
        <path d="M18 2V5M16.5 3.5H19.5" stroke="#f391ad" strokeWidth="1.6" />
      </>}
  </svg>
}

// The little print cart rolls into the existing footprint. Her hands still
// own the one real thumbnail, the extra sheets are just coloured paper.
function PrintCart() {
  return <svg data-pet-cart="" aria-hidden="true" focusable="false" viewBox="0 0 62 36" fill="none"
    strokeLinejoin="round" strokeLinecap="round" strokeWidth="1.35" stroke="#774f80">
    <ellipse cx="34" cy="33" rx="23" ry="2.2" fill="#49384933" stroke="none" />
    <path d="M6 6H8Q10 6 11 9L16 21" stroke="#754879" strokeWidth="3.4" />
    <path d="M6 6H8Q10 6 11 9L16 21" stroke="#f6d6f9" strokeWidth="1.3" />
    <rect x="1" y="3.6" width="7" height="4.9" rx="2.4" fill="#ff99ae" />
    {[22, 46].map(x => <g className="pet-cart-wheel" key={x}>
      <circle cx={x} cy="28.5" r="5" fill="#957ab6" />
      <circle cx={x} cy="28.5" r="2.8" fill="#ffe3bb" stroke="#684e79" strokeWidth=".9" />
      <path d={`M${x - 2} 25.5l1 -.5`} stroke="#fff" />
    </g>)}
    <g className="pet-cart-load">
      <path d="M16 16L18 5L35 8L34 16Z" fill="#fff9dc" />
      <path d="M32 16L30 8L48 4L51 16Z" fill="#d8f3fc" />
      <path d="M41 10L47 9" stroke="#87b2cf" />
      <path d="M15 13H54L51 24Q50 27 47 27H22Q18 27 17 24Z" fill="#b5a1e6" />
      <path d="M17 14H52L50 22Q49 24 46 24H22Q19 24 18 21Z" fill="#ded0ff" stroke="none" />
      <rect x="13" y="11" width="42" height="4.3" rx="2.15" fill="#ffb4cc" />
      <path d="M17 12.6H25M27 12.6H29" stroke="#fff5fa" />
      <path d="M34 22C31 20 29 19 30 17Q32 15 34 17Q36 15 38 17C39 19 37 20 34 22Z"
        fill="#ff809c" stroke="#fff7f3" />
    </g>
    <path className="pet-cart-glint" d="M55 0Q55 5 60 5Q55 5 55 10Q54 5 50 5Q54 5 55 0Z"
      fill="#ffdb74" stroke="#fff7d5" strokeWidth="1" />
  </svg>
}

// Translate in fractions of the photo, not absolute screen pixels. Its
// last position is the exact same window used once the fingers close.
function flightStyle(from: CatchOrigin): React.CSSProperties {
  const [x, y, w, h] = windows.caught
  const dx = from.x * 308 - x - w / 2
  const dy = from.y * 308 - y - h / 2
  return {
    '--catch-ms': (from.toss ? MENU_THROW_MS : FLIGHT_MS) + 'ms',
    '--toss-height': from.toss ? from.toss.lift * 308 / h * 100 + '%' : undefined,
    '--catch-x': dx / w * 100 + '%', '--catch-y': dy / h * 100 + '%',
    '--catch-arc': (dx * .45 + from.side * 59) / w * 100 + '%',
    '--catch-lift': Math.max(-107, Math.min(-25, dy * .48 - 28)) / h * 100 + '%',
    '--catch-tip': from.side * 13 + 'deg', '--catch-turn': from.side * -7 + 'deg',
  } as React.CSSProperties
}

export function HeldPicture({ pose, id, work, children, practice, flight }: {
  pose: PetPose; id?: string; work?: PetWorkPhase; children?: React.ReactNode; practice?: CatchPractice
  flight?: CatchOrigin
}) {
  if (!flight && !Object.hasOwn(windows, pose)) return null
  const [x, y, width, height] = flight ? windows.caught : windows[pose as keyof typeof windows]
  return <>
    <span data-pet-held={id} data-pet-practice={practice} data-pet-flight={flight?.toss ? 'toss' : flight ? 'print' : undefined}
      data-pet-note={id ? undefined : children ? 'print' : work} aria-hidden="true" style={{
      left: x / 3.08 + '%', top: y / 3.08 + '%', width: width / 3.08 + '%', height: height / 3.08 + '%',
      ...flight && flightStyle(flight),
    }}>
      {id ? <PetNodePreview nodeId={id} /> : children ?? (work && <WorkNote phase={work} />)}
      {flight && <PrintWings />}
    </span>
    {id && practice === 'cart' && pose !== 'dazed' && !flight && <PrintCart />}
  </>
}
