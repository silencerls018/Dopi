import { PetSprite } from './PetSprite'
import type { petChatCopy } from './petChat'
import './petChat.css'

export function PetPortrait({ busy, writing, answered }: { busy: boolean; writing: boolean; answered: boolean }) {
  const pose = busy ? 'think' : writing ? 'wink' : answered ? 'cheer' : 'wave'
  return <span className="canvas-pet-portrait" aria-hidden="true">
    <PetSprite size={44} pose={pose} />
  </span>
}

export function PetGreeting({ copy, hasDraft }: {
  copy: ReturnType<typeof petChatCopy>
  hasDraft: boolean
}) {
  return <div className="canvas-assistant__empty canvas-pet-greeting">
    <div className="canvas-pet-greeting__garden" aria-hidden="true">
      <PetSprite size={102} pose={hasDraft ? 'wink' : 'wave'} />
    </div>
    <h3>{hasDraft ? copy.writing : copy.title}</h3>
  </div>
}
