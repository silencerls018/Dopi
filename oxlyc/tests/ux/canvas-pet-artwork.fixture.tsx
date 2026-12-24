import React from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { PetSprite } from '../../src/workbench/generationCanvas/components/pet/PetSprite'
import { outfits, actions } from '../../src/workbench/generationCanvas/components/pet/petWardrobe'
import { workCell } from '../../src/workbench/generationCanvas/components/pet/petWorkAtlas'
import { workSequence } from '../../src/workbench/generationCanvas/components/pet/petWorkMoves'

const root = createRoot(document.getElementById('root')!)
const wait = () => new Promise(resolve => requestAnimationFrame(resolve))

// Compare the rendered body with the source itself. Accent layers can still
// animate, and a different cell can be selected at the next beat.
async function checkArtwork() {
  const ref = document.createElement('canvas')
  ref.width = ref.height = 308
  const context = ref.getContext('2d', { willReadFrequently: true })!
  const input = { look: { x: 0, y: 0, at: 0 } }
  const sequence = workSequence('draft')
  let checked = 0
  for (const outfit of outfits) {
    const image = new Image()
    image.src = workCell({ outfit, action: 'type' })[0]
    await image.decode()
    for (const action of actions) {
      if (action === 'walk' || action === 'stride') continue
      const work = { outfit, action, image }
      const pose = sequence.find(beat => beat.action === action)?.pose ?? 'idle'
      const [, , , [x, y]] = workCell(work)
      context.clearRect(0, 0, 308, 308)
      context.drawImage(image, x, y, 308, 308, 0, 0, 308, 308)
      const expected = context.getImageData(0, 0, 308, 308).data
      flushSync(() => root.render(<div className="workbench-generation__canvas">
        <div data-pet-layer=""><button data-canvas-pet="" data-pet-pose={pose} data-work-action={action}
          style={{ width: 294, height: 294, padding: 0, border: 0 }}>
          <PetSprite size={98} pose={pose} rig={input} work={work} />
        </button></div>
      </div>))
      const canvas = document.querySelector<HTMLCanvasElement>('canvas[data-pet-rig="ready"]')
      if (!canvas || canvas.width !== 308 || canvas.height !== 308) throw Error('Missing 3x work drawing')
      for (const direction of [-1, 1]) {
        input.look = { x: 120 * direction, y: 60, at: performance.now() }
        await wait()
        await wait()
        const pixels = canvas.getContext('2d')!.getImageData(0, 0, 308, 308).data
        if (pixels.some((v, index) => v !== expected[index]) || canvas.style.transform) {
          throw Error(`Work drawing moved or distorted: ${outfit} / ${action}`)
        }
      }
      checked++
    }
  }
  return checked
}

Object.assign(window, { checkArtwork })
