import React from 'react'
import { IconArrowUpRight, IconMessageCircle, IconMovie, IconPhoto } from '@tabler/icons-react'
import { PetSprite, type PetPose } from './PetSprite'
import type { petChatCopy } from './petChat'
import './petChat.css'

const suggestions = [
  { id: 'picture', icon: IconPhoto, pose: 'draw' },
  { id: 'shots', icon: IconMovie, pose: 'clap' },
  { id: 'tease', icon: IconMessageCircle, pose: 'peek' },
] as const

export function PetPortrait({ busy, writing, answered }: { busy: boolean; writing: boolean; answered: boolean }) {
  const pose = busy ? 'think' : writing ? 'wink' : answered ? 'cheer' : 'wave'
  return <span className="canvas-pet-portrait" aria-hidden="true">
    <PetSprite size={44} pose={pose} />
  </span>
}

export function PetGreeting({ copy, hasDraft, disabled, onPick }: {
  copy: ReturnType<typeof petChatCopy>
  hasDraft: boolean
  disabled: boolean
  onPick: (text: string) => void
}) {
  const [pose, setPose] = React.useState<PetPose>('wave')
  return <div className="canvas-assistant__empty canvas-pet-greeting">
    <div className="canvas-pet-greeting__garden" aria-hidden="true">
      <PetSprite size={102} pose={hasDraft ? 'wink' : pose} />
    </div>
    <h3>{hasDraft ? copy.writing : copy.title}</h3>
    {!hasDraft && <>
      <p>{copy.hint}</p>
      <div className="canvas-assistant__suggestions" onMouseLeave={() => setPose('wave')}>
        {suggestions.map(({ id, icon: Icon, pose: next }) => {
          const [label, prompt] = copy[id]
          return <button type="button" key={id} title={prompt} disabled={disabled}
            onMouseEnter={() => setPose(next)} onFocus={() => setPose(next)} onBlur={() => setPose('wave')}
            onClick={() => { setPose('wave'); onPick(prompt) }}>
            <Icon size={16} stroke={1.7} aria-hidden="true" />
            <span>{label}</span>
            <IconArrowUpRight size={14} stroke={1.7} aria-hidden="true" />
          </button>
        })}
      </div>
    </>}
  </div>
}
