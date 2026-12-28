import React from 'react'
import { PuppyPartner } from './PuppyDuet'
import type { PuppyContact } from './puppyBond'
import atlas from '../../../../assets/canvas-pet/dopi.webp'
import pastimes from '../../../../assets/canvas-pet/pastimes.webp'
import director from '../../../../assets/canvas-pet/director.webp'
import handoff from '../../../../assets/canvas-pet/handoff.webp'
import cheeks from '../../../../assets/canvas-pet/cheeks.webp'
import toybox from '../../../../assets/canvas-pet/toybox.webp'
import friends from '../../../../assets/canvas-pet/puppy-friends.webp'
import { createPetRig } from './petRig'
import { PetWalk } from './PetWalk'
import { workCell, type WorkDrawing } from './petWorkAtlas'
import { RIG_SIZE } from './petSkin'
import { PET_SIZE } from './petStage'
import { PetBowGuide } from './PetBowGuide'
import type { PetRigInput } from './petMotion'
import './petSprite.css'

// Each frame is a 308px square, aligned to the feet, in the original
// transparent 1230 × 1278 sheet. The side drawing anchors the walking rig.
const frames = {
  idle: [14, 5], blink: [310, 5], wave: [608, 5], wink: [906, 5],
  walk: [9, 320],
  carry: [10, 630], flail: [318, 630], land: [614, 630], cheer: [920, 630],
  think: [11, 961], sleep: [310, 954], flower: [614, 950], tease: [922, 961],
} as const

// The two new 1254² sheets have slightly different row spacing. Align each
// animation to the planted foot, rather than to the varying extent of the hair.
const activities = {
  reach: [7, 4], nose: [326, 4], inhale: [632, 4], sneeze: [945, 4],
  berry: [14, 316], bite: [328, 316], chew: [635, 316], heart: [946, 316],
  can: [17, 629], pour: [316, 629], bouquet: [637, 629], crown: [946, 629],
  yawn: [19, 942], hug: [330, 942], bunnyNap: [638, 942], stretch: [946, 942],
} as const
const performances = {
  twirl: [20, 5], spinRight: [326, 5], spinBack: [626, 5], spinLeft: [931, 5],
  camera: [17, 317], snap: [323, 317], print: [637, 317], photoShow: [940, 317],
  imagine: [17, 630], draw: [326, 626], sketchShow: [641, 626], clap: [925, 626],
  hide: [19, 945], peek: [329, 945], nuzzle: [644, 945], gift: [946, 945],
} as const

const receiving = {
  reachOut: [22, 6], brace: [320, 6], caught: [632, 6], wobble: [935, 6],
  plop: [14, 314], dazed: [322, 314], examine: [630, 315], proud: [936, 315],
  ask: [20, 628], cuddle: [323, 628], study: [632, 628], beam: [936, 628],
  pout: [632, 941], giggle: [936, 941],
} as const
const lifted = { pinch: [6, 0], squish: [317, 0] } as const
const playtime = {
  toyChest: [8, 0], toyOpen: [318, 0], toyDig: [634, 0], toyClose: [942, 0],
  toyCup: [9, 314], toyWindup: [311, 314], toyThrow: [624, 314], toyWatch: [935, 314],
  toyToe: [3, 623], toyKick: [311, 623], toyDive: [627, 623], toyMiss: [942, 623],
  toyPick: [7, 946], toyHug: [314, 940], toyLaugh: [630, 940], toyInnocent: [945, 940],
} as const

export type PetPose = keyof typeof frames | keyof typeof activities | keyof typeof performances | keyof typeof receiving | keyof typeof lifted | keyof typeof playtime | PuppyContact

function cell(pose: PetPose) {
  if (Object.hasOwn(playtime, pose)) return [toybox, 1254, 1254, playtime[pose as keyof typeof playtime]] as const
  // This sheet contains two 616px cells per row. Work in half pixels.
  if (Object.hasOwn(lifted, pose)) return [cheeks, 631.5, 623, lifted[pose as keyof typeof lifted]] as const
  if (Object.hasOwn(receiving, pose)) return [handoff, 1254, 1254, receiving[pose as keyof typeof receiving]] as const
  if (Object.hasOwn(activities, pose)) return [pastimes, 1254, 1254, activities[pose as keyof typeof activities]] as const
  if (Object.hasOwn(performances, pose)) return [director, 1254, 1254, performances[pose as keyof typeof performances]] as const
  return [atlas, 1230, 1278, frames[pose as keyof typeof frames]] as const
}

function LiveDrawing({ pose, input, work }: { pose: PetPose; input: PetRigInput; work?: WorkDrawing }) {
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const live = React.useRef<ReturnType<typeof createPetRig>>(undefined)
  React.useLayoutEffect(() => {
    if (canvas.current) live.current = createPetRig(canvas.current, input, cell)
    return () => { live.current?.destroy(); live.current = undefined }
  }, [input])
  React.useLayoutEffect(() => { live.current?.set(pose, work) }, [input, pose, work])
  return <canvas ref={canvas} data-pet-rig="" width={RIG_SIZE} height={RIG_SIZE} />
}

type Costume = { pose: PetPose; work?: WorkDrawing }

// Keep the last drawing on screen during the first read of a new sheet.
// Body language can change faster than decoding, especially on a cold start.
function useVisiblePose(pose: PetPose, work?: WorkDrawing): Costume {
  const contact = pose === 'stroke' || pose === 'five' || pose === 'boop'
  const sheet = contact ? friends : cell(pose)[0]
  const [ready, setReady] = React.useState(sheet)
  const previous = React.useRef<Costume>({ pose, work })
  const visible = !!work || ready === sheet
  React.useLayoutEffect(() => {
    if (visible) previous.current = { pose, work }
  }, [visible, pose, work])
  React.useLayoutEffect(() => {
    if (visible) return
    const image = new Image()
    image.src = sheet
    if (image.complete && image.naturalWidth) {
      setReady(sheet)
      return
    }
    let current = true
    void image.decode().then(() => {
      if (current) setReady(sheet)
    }).catch(error => {
      if (current) console.warn('[canvas:pet] Keeping the last illustration', error)
    })
    return () => { current = false }
  }, [visible, sheet])
  return visible ? { pose, work } : previous.current
}

export function PetSprite({ size, rig, ...requested }: Costume & { size: number; rig?: PetRigInput }) {
  const { pose, work } = useVisiblePose(requested.pose, requested.work)
  if (pose === 'stroke' || pose === 'five' || pose === 'boop') return <PuppyPartner beat={pose} size={size} />
  const [sheet, width, height, [x, y]] = work ? workCell(work) : cell(pose)
  return <span aria-hidden="true" className="canvas-pet-sprite" data-pose={pose} style={{
    width: size, height: size, backgroundImage: `url("${sheet}")`,
    backgroundSize: `${width / 308 * 100}% ${height / 308 * 100}%`,
    backgroundPosition: `${x / (width - 308) * 100}% ${y / (height - 308) * 100}%`,
  }}>
    {pose === 'walk' ? <PetWalk sheet={sheet} x={x} y={y} work={work} lightweight={!rig} />
      : rig && <LiveDrawing pose={pose} input={rig} work={work} />}
    {size === PET_SIZE && <PetBowGuide work={work} />}
  </span>
}
