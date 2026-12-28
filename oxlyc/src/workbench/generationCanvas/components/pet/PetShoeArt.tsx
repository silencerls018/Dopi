import React from 'react'
import { IconVolume, IconVolumeOff } from '@tabler/icons-react'
import { PetBowGuide } from './PetBowGuide'
import { setPetSqueak, usePetSqueak } from './petPreference'
import { shoeSheet, type ShoeFrame } from './petShoe'
import './petShoe.css'

const cells = {
  startled: ['shoeStart', '0 0'],
  squeal: ['shoeCry', '100% 0'],
  please: ['shoePlea', '0 100%'],
  huff: ['shoeHuff', '100% 100%'],
}

export function PetShoe({ pose, returnFrom }: ShoeFrame) {
  const [name, position] = cells[pose]
  return <span className="canvas-pet-sprite pet-shoes" data-pose={name} aria-hidden="true"
    style={{ backgroundImage: 'url("' + shoeSheet + '")', backgroundPosition: position,
      '--shoe-return': returnFrom !== undefined ? returnFrom + 'deg' : undefined } as React.CSSProperties}>
    <PetBowGuide />
  </span>
}

export function PetSoundSwitch({ en }: { en: boolean }) {
  const enabled = usePetSqueak()
  const Icon = enabled ? IconVolume : IconVolumeOff
  const label = en ? 'Shoe lift sound' : '拎鞋音效'
  return <button className="pet-sound-switch" type="button" aria-pressed={enabled} aria-label={label}
    title={label + (enabled ? (en ? ' · On' : ' · 已开启') : (en ? ' · Off' : ' · 已关闭'))}
    onClick={() => setPetSqueak(!enabled)}><Icon size={16} aria-hidden="true" /></button>
}
