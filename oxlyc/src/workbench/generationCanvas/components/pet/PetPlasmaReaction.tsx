import React from 'react'
import { KittenSprite } from './KittenSprite'
import type { PlasmaPose } from './usePetPlasma'
import './petPlasmaReaction.css'

function HairSpark() {
  return <svg aria-hidden="true" focusable="false" className="pet-hair-spark" viewBox="0 0 98 98">
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path stroke="#a4e9ff" strokeWidth="1.1" d="M70 24l3-8 2 2 4-10 2 5 5-4M76 16l7 1 3-3M33 9l-5-5 -2 4 -5-10 -1 4 -6-3M16 43l-6 2 1-4 -8 1"/>
      <path stroke="#fff" strokeWidth=".65" d="M67 24l4-6 1 2 4-10M34 7l-6-2 -1 4 -4-6M80 40l5 1 -1 4 8-3"/>
      <path fill="#8c6f65" stroke="#d9b9a5" strokeWidth=".28"
        d="M52 9Q57-9 68-3Q59-7 55 9M44 8Q36-5 30 0Q36-3 42 10M47 8Q48 1 43-4Q49 0 49 8"/>
    </g>
    <path fill="#fff" d="M76 1l1.4 6 5.6 1-5.6 1L76 15l-1.4-6L69 8l5.6-1ZM11 18l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z"/>
  </svg>
}

// Cover the clasped hands in the smiling sprite with the collar of the
// same dress. The kitten sits between this panel and the moving sleeves.
function DressCollar() {
  const fabric = React.useId()
  return <svg className="pet-kitten-collar" aria-hidden="true" focusable="false" viewBox="0 0 98 98">
    <defs>
      <linearGradient id={fabric} x2=".25" y2="1">
        <stop stopColor="#fff9fe" /><stop offset=".52" stopColor="#e9e0f6" /><stop offset="1" stopColor="#b5a6d8" />
      </linearGradient>
    </defs>
    <path fill={`url(#${fabric})`} d="M38 53Q40 49 44 49Q52 51 60 49Q65 51 67 60L59 67H39Z" />
    <path fill="#fff9ff" stroke="#b5a6cf" strokeWidth=".36"
      d="M44 49Q48 50 52 50Q56 50 60 49L57 54L54 53.4L52 55L49 53.4L46 54Z"/>
    <path fill="#ba9bd6" d="M52 54Q48 50 48 54L49 56L52 55Q56 57 56 53Q55 52 52 54Z" />
    <circle cx="52" cy="54.5" r=".82" fill="#f8d4ff" />
  </svg>
}

// The right hand supports the kitten from below. The other wrist follows
// an arc around the elbow, brushing from the ears towards the shoulders.
function CradlingArms() {
  const cuff = React.useId(), skin = React.useId()
  return <svg className="pet-kitten-arms" aria-hidden="true" focusable="false" viewBox="0 0 98 98">
    <defs>
      <linearGradient id={cuff} x1="0" y1="0" x2=".4" y2="1">
        <stop stopColor="#fffaff" /><stop offset=".55" stopColor="#eee9fc" /><stop offset="1" stopColor="#b5a6d8" />
      </linearGradient>
      <linearGradient id={skin} x1="0" y1="0" x2=".3" y2="1">
        <stop stopColor="#fff6ee" /><stop offset="1" stopColor="#fabba8" />
      </linearGradient>
    </defs>
    <g className="pet-kitten-hold" strokeWidth=".48" strokeLinejoin="round" strokeLinecap="round">
      <path fill={`url(#${cuff})`} stroke="#957ca3" d="M64 59C70 58 71 65 68 68Q66 73 58 73L55 68Q61 66 64 59Z"/>
      <path fill="none" stroke="#c4b4db" d="M68 63Q67 65 64 65M68 65Q66 67 65 67M64 71Q65 68 62 67"/>
      <path fill={`url(#${skin})`} stroke="#b67472" d="M58 68Q56 65 54 66L51 68Q46 68 46 70L48 72Q53 74 59 72Z"/>
      <path fill="none" stroke="#e29f93" d="M47 70l3 .3m-2 1 3 .3"/>
      <path fill={`url(#${cuff})`} stroke="#ae9dbd" d="M56 66Q58 64 59 66Q62 66 61 68Q63 70 61 71Q62 74 58 74L57 70Z"/>
    </g>
    <g className="pet-kitten-stroke" strokeWidth=".45" strokeLinejoin="round" strokeLinecap="round">
      <path fill={`url(#${cuff})`} stroke="#9381a8" d="M33 60Q31 65 27 62Q24 57 31 52L35 55Z"/>
      <path fill="none" stroke="#b6a9d3" d="M27 57Q28 58 30 58M27 60Q29 59 31 60"/>
      <path fill={`url(#${skin})`} stroke="#ba7776" d="M31 53Q33 49 37 49L41 49.6Q43 50 41.4 51Q43 52 41 52.3Q41 53.7 38 53.1L36 53Q37 55 35 54L33 55Z"/>
      <path stroke="#dc9a8f" fill="none" d="M41.4 51l-3-.4m2.6 1.7-3.1-.6"/>
      <path fill={`url(#${cuff})`} stroke="#a790af" d="M30 51Q31 49 32 51Q35 51 34 53Q37 55 34 56Q33 58 31 55Q28 55 30 51Z"/>
    </g>
    <path className="pet-kitten-love" fill="#ff829e" stroke="#fff4f9" strokeWidth=".8"
      d="M75 46C67 40 72 37 75 40C78 37 83 40 75 46Z"/>
  </svg>
}

export function PetPlasmaReaction({ pose }: { pose?: PlasmaPose }) {
  const held = pose === 'catch' || pose === 'stroke'
  return <>
    {pose === 'spark' && <HairSpark />}
    {pose === 'stroke' && <DressCollar />}
    <span data-cat-cradle="" aria-hidden="true">{held && <KittenSprite pose="cuddle" />}</span>
    {pose === 'stroke' && <CradlingArms />}
  </>
}
