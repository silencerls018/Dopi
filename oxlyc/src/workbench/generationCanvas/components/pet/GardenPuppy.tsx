import React from 'react'
import { useFlowPaused } from '../useFlowPaused'
import type { PetMemory } from './petFrames'
import type { PuppyEvents, PuppyFriend } from './puppyBond'
import { PuppySprite } from './PuppySprite'
import { PuppyPost, PuppyEffect, PuppyCushions } from './PuppyProps'
import { PuppyCage } from './PuppyCage'
import { startPuppyLife, type PuppyFrame } from './puppyLife'
import './gardenPuppy.css'

type Props = {
  host: HTMLElement
  owner: () => PuppyFriend | undefined
  events: React.MutableRefObject<PuppyEvents | undefined>
  memory: PetMemory
  en: boolean
  decorated: boolean
  busy: boolean
  locked: boolean
  onPresence: (present: boolean) => void
}
export function GardenPuppy({ host, owner, events, memory, en, decorated, busy, locked, onPresence }: Props) {
  const still = useFlowPaused()
  const button = React.useRef<HTMLButtonElement>(null)
  const ball = React.useRef<HTMLSpanElement>(null)
  const life = React.useRef<ReturnType<typeof startPuppyLife>>(undefined)
  const blocked = React.useRef(busy)
  const [frame, show] = React.useState<PuppyFrame>({ pose: 'lie', west: true, left: true, stake: 55, tethered: true, game: 'rest', caged: locked })
  const { pose, game, home, left, west, tethered, hint, caged, chase } = frame
  const present = !!home
  React.useLayoutEffect(() => onPresence(present), [onPresence, present])
  const side = west ? 1 : -1
  const chainTitle = tethered ? en ? 'Unleash Xiaobai' : '解开小白的锁链' : en ? 'Call Xiaobai home' : '叫小白回窝'
  const tip = caged ? en ? 'Click the door to let Xiaobai out' : '点笼门放小白出来'
    : en ? 'Xiaobai · Click to pet' : '小白 · 点一下摸头'
  React.useEffect(() => {
    if (!button.current || !ball.current) return
    const pet = startPuppyLife({ button: button.current, ball: ball.current, host, memory, still, owner, show,
      isBlocked: () => blocked.current })
    life.current = events.current = pet
    return () => {
      events.current = undefined
      life.current = undefined
      pet.destroy()
    }
  }, [events, host, memory, owner, still])
  React.useEffect(() => { life.current?.scene('ready') }, [decorated])
  React.useLayoutEffect(() => { life.current?.syncCage(locked) }, [locked])
  React.useLayoutEffect(() => {
    blocked.current = busy
    if (busy) life.current?.interrupt()
  }, [busy])
  return <div className="garden-puppy" hidden={!home} data-still={still || undefined} data-west={west}
    onContextMenu={e => { e.preventDefault(); e.stopPropagation() }}>
    {home && <div className="puppy-bed" style={{ left: home.x, top: home.y }}>
      <svg aria-hidden="true" className="puppy-rug" viewBox="0 0 112 25">
        <ellipse cx="56" cy="15" rx="52" ry="9" fill="#3119263d" />
        <ellipse cx="56" cy="12" rx="51" ry="9.5" fill="#d99c70" stroke="#72433d" strokeWidth="1.7" />
        <ellipse cx="56" cy="10" rx="51" ry="9.5" fill="#ffe3ad" stroke="#885048" strokeWidth="1.5" />
        <ellipse cx="56" cy="10" rx="46" ry="7.5" stroke="#df9674" fill="#fac397" strokeDasharray="4 2" strokeWidth="1.6" />
        <ellipse cx="56" cy="10" rx="37" ry="6" fill="#aa493a2e" />
      </svg>
      {chase && ['caught', 'windup', 'kick', 'flight'].includes(chase) ?
        <span className="puppy-open-cage" aria-hidden="true"><PuppyCage open still={still} /></span> :
        !caged && <button type="button" data-puppy-chain="" data-canvas-keyboard-lock="" aria-label={chainTitle}
        title={chainTitle}
        style={{ left: side * frame.stake - 16 }} onClick={() => life.current?.action(tethered ? 'release' : 'home')}>
        <PuppyPost tied={tethered} pose={pose} toward={west !== left} stake={frame.stake} />
      </button>}
    </div>}
    <span hidden ref={ball} data-puppy-ball="" aria-hidden="true" />
    <button type="button" ref={button} data-puppy="" data-pose={pose} data-puppy-game={game}
      data-puppy-chase={chase} data-puppy-cage={caged || undefined}
      data-tethered={tethered} data-leftward={left} data-canvas-keyboard-lock=""
      title={tip} aria-label={caged ? tip : en ? 'Xiaobai' : '小白'} aria-description={tip}
      onClick={e => {
        e.stopPropagation()
        life.current?.action(caged ? 'release' : 'pat')
      }}>
      {frame.perch && <PuppyCushions rise={frame.perch} />}
      <span className="puppy-facing" aria-hidden="true"><PuppySprite pose={pose} still={still} /><PuppyEffect pose={pose} /></span>
      {caged && <PuppyCage still={still} />}
      {hint && <span className="puppy-hint">{en ? 'I need more room' : '这里太挤啦'}</span>}
    </button>
  </div>
}
