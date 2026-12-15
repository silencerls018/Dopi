import React from 'react'
import './petWeather.css'

// Her palm is in front of the cane. Split the grip at the fingertips instead
// of covering the drawing or compositing an extra copy of the whole body.
function RainParasol() {
  const silk = React.useId()
  return <>
    <svg className="pet-rain-canopy" viewBox="0 -12 98 42" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <linearGradient id={silk} x1="0" y1="0" x2="1" y2=".3">
          <stop stopColor="#79def6" />
          <stop offset=".29" stopColor="#c9c9ff" />
          <stop offset=".72" stopColor="#ffa7d6" />
          <stop offset="1" stopColor="#9686f6" />
        </linearGradient>
      </defs>
      <path d="M51 -5 50 -10" stroke="#fff1df" strokeWidth="2.4" />
      <path d="M2 21Q12 -4 46 -6Q80 -9 96 13Q87 10 79 17Q70 10 57 17Q46 12 34 20Q28 15 19 22Q11 16 2 21Z"
        fill={`url(#${silk})`} fillOpacity=".93" stroke="#fff6ff" strokeWidth="1.2" />
      <path d="M19 21Q25 -1 48 -6Q34 3 34 20M57 17Q58 4 48 -6Q71 -2 79 17" stroke="#fffaff" opacity=".7" />
      <path d="M18 6Q24 1 31 0M61 -3Q70 -1 74 2" stroke="white" strokeWidth="2.1" opacity=".72" />
      <path d="M16 8 17 11 20 12 17 13 16 16 15 13 12 12 15 11ZM69 3 70 6 73 7 70 8 69 11 68 8 65 7 68 6Z"
        fill="#fffde3" />
      <g fill="#f7fdff">
        <circle cx="19" cy="22" r="1.65" /><circle cx="34" cy="20" r="1.5" />
        <circle cx="57" cy="17" r="1.5" /><circle cx="79" cy="17" r="1.6" />
      </g>
    </svg>
    <svg className="pet-rain-grip" viewBox="0 0 98 98" fill="none" strokeLinecap="round">
      <path d="M79 17 68 63M67 67Q66 75 73 72Q75 71 75 68" stroke="#755991" strokeWidth="2.9" />
      <path d="M79 17 68 63M67 67Q66 75 73 72Q75 71 75 68" stroke="#ffebd2" strokeWidth="1.6" />
      <circle cx="79" cy="17" r="1.8" fill="#fff8f0" />
    </svg>
    <i className="pet-rain-drip" /><i className="pet-rain-drip" />
  </>
}

export const PetWeather = React.memo(function PetWeather({ resting, idle, onTickle }: {
  resting: boolean; idle: boolean; onTickle: () => void
}) {
  const anchor = React.useRef<HTMLSpanElement>(null)
  const [scene, setScene] = React.useState('')
  const last = React.useRef({ kind: '', until: 0 })

  // The pet is a sibling portal. Follow the actual main stage, including the
  // performance-mode override, without subscribing to viewport or node updates.
  React.useLayoutEffect(() => {
    const actor = anchor.current?.closest<HTMLElement>('[data-canvas-pet]')
    const host = actor?.closest('.workbench-generation__canvas')
    if (!actor || !host) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => {
      const scene = reduced.matches ? '' : host.querySelector<HTMLElement>('.generation-canvas-v2')?.dataset.canvasScene ?? ''
      if (scene) actor.dataset.petScene = scene
      else delete actor.dataset.petScene
      setScene(scene)
    }
    const changes = new MutationObserver(sync)
    changes.observe(host, { subtree: true, attributeFilter: ['data-canvas-scene', 'data-viewport-ready'] })
    reduced.addEventListener('change', sync)
    sync()
    return () => {
      changes.disconnect()
      reduced.removeEventListener('change', sync)
      delete actor.dataset.petScene
    }
  }, [])

  const guest = resting && idle && (scene === 'foliage' ? 'firefly' : scene === 'daybreak' ? 'petal' : '')
  React.useLayoutEffect(() => {
    const el = anchor.current
    const actor = el?.closest<HTMLElement>('[data-canvas-pet]')
    if (!el || !actor || !guest || el.closest('[inert], [hidden]')) return
    if (last.current.kind === guest && performance.now() < last.current.until) return
    // The invitation lasts one idle beat. The glint starts precisely when the
    // visitor touches down and serves as the cue for the eyes to follow it.
    el.dataset.visitor = guest
    const landed = (e: AnimationEvent) => {
      if (e.animationName !== 'pet-guest-glint') return
      actor.dataset.petGuest = guest
      last.current = { kind: guest, until: performance.now() + 18000 + Math.random() * 15000 }
    }
    const left = (e: AnimationEvent) => {
      delete actor.dataset.petGuest
      if (guest === 'firefly' && e.type === 'animationend' && e.animationName === 'pet-guest-glint') onTickle()
    }
    el.addEventListener('animationstart', landed)
    el.addEventListener('animationend', left)
    el.addEventListener('animationcancel', left)
    return () => {
      el.removeEventListener('animationstart', landed)
      el.removeEventListener('animationend', left)
      el.removeEventListener('animationcancel', left)
      delete el.dataset.visitor
      delete actor.dataset.petGuest
    }
  }, [guest, onTickle])

  return <span className="pet-weather" ref={anchor} aria-hidden="true">
    {resting && scene === 'neonHarbor' && <RainParasol />}
    {guest && <i key={guest} className="pet-weather-guest" />}
  </span>
})
