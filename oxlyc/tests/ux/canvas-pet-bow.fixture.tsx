// Keep animation timing deterministic. canvas-pet-connect covers the full handoff.
import React from 'react'
import { createRoot } from 'react-dom/client'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { PetSprite, type PetPose } from '../../src/workbench/generationCanvas/components/pet/PetSprite'
import { PetBowGuide } from '../../src/workbench/generationCanvas/components/pet/PetBowGuide'
import { PetScriptEffects } from '../../src/workbench/generationCanvas/components/pet/PetScriptEffects'
import { PET_SIZE } from '../../src/workbench/generationCanvas/components/pet/petStage'
import { startTravel } from '../../src/workbench/generationCanvas/components/pet/petGait'
import { useWorkDrawing } from '../../src/workbench/generationCanvas/components/pet/petWorkAtlas'
import type { PetRigInput } from '../../src/workbench/generationCanvas/components/pet/petMotion'
import type { WorkLook } from '../../src/workbench/generationCanvas/components/pet/petWardrobe'
import '../../src/workbench/generationCanvas/components/pet/canvasPet.css'
import '../../src/workbench/generationCanvas/components/pet/petKnock.css'
import '../../src/workbench/generationCanvas/components/pet/petChoices.css'
import '../../src/workbench/generationCanvas/components/pet/petCatch.css'

type Scene = { scale?: number; pose?: PetPose; work?: WorkLook; choice?: string; left?: boolean; quiet?: boolean
  held?: boolean; virtual?: boolean }
const root = createRoot(document.getElementById('root')!)
const input: PetRigInput = {}
useWorkbenchStore.setState({ activeCategoryId: 'shots' })
useGenerationCanvasStore.getState().restoreSnapshot({
  nodes: [{ id: 'shot', kind: 'image', title: 'shot', categoryId: 'shots',
    position: { x: 30, y: 125 }, size: { width: 125, height: 100 } }],
  edges: [], groups: [], selectedNodeIds: [],
})

function Scene({ scale = 3, pose = 'idle', work, left, choice, quiet, held, virtual }: Scene) {
  const [actor, setActor] = React.useState<HTMLButtonElement | null>(null)
  const host = React.useRef<HTMLDivElement>(null)
  const picture = useWorkDrawing(work)
  const knock = choice === 'knock'
  return <div className="workbench-generation__canvas" ref={host}
    style={{ position: 'absolute', left: 35, top: 23, width: 1010, height: 740, overflow: 'hidden', background: '#252637' }}>
    <div className="generation-canvas-v2__stage" style={{ position: 'absolute', inset: 0 }}>
      <div className="generation-canvas-v2__canvas" style={{ position: 'absolute', inset: 0, transformOrigin: '0 0' }}>
        <div className="generation-canvas-v2__nodes">
          {!virtual && <div className="generation-canvas-v2-node" data-node-id="shot"
            style={{ position: 'absolute', top: 125, left: 30, width: 125, height: 100, background: '#457' }} />}
        </div>
      </div>
    </div>
    <div className="canvas-pet-layer" data-pet-layer="">
      <button data-canvas-pet="" ref={setActor} data-pet-pose={pose} data-left={left || undefined}
        data-work-action={work?.action} data-pet-outfit={work?.outfit} data-pet-knock={knock ? 'right' : undefined}
        data-carrying={held || undefined} data-pet-cheek={held ? 'right' : undefined}
        style={{ left: 0, top: 0, width: PET_SIZE * scale, height: PET_SIZE * scale, transform: 'translate(590px, 300px)' }}>
        <span className="pet-figure" style={{ width: PET_SIZE, height: PET_SIZE, transform: 'scale(' + scale + ')' }}>
          <span className="pet-character">
            {knock ? <span className="pet-knocking"><i /><i /><PetBowGuide /></span> :
              <PetSprite size={PET_SIZE} pose={pose} work={picture} rig={quiet ? undefined : input} />}
          </span>
        </span>
        {choice && !knock && <span className="pet-offer-art" data-layout={choice}><PetBowGuide /></span>}
      </button>
    </div>
    {actor && host.current && <PetScriptEffects host={host.current} actor={actor} active preview={false} side="right"
      nodeId="shot" onLanded={() => {}} onTug={() => {}} lightweight={!!quiet} />}
  </div>
}

let trip: Animation | undefined
function draw(scene: Scene) {
  trip?.cancel()
  input.hold = scene.held ? { dx: 0, dy: 0, cheek: 1, travel: 0 } : undefined
  root.render(<Scene {...scene} />)
}
Object.assign(window, { draw,
  move(dx: number) {
    if (input.hold) input.hold = { ...input.hold, dx }
  },
  travel(run: boolean, left: boolean) {
    const actor = document.querySelector<HTMLElement>('[data-canvas-pet]')!
    const path = [{ x: 250, y: 240 }, { x: 665, y: 320 }]
    trip = startTravel(actor, left ? path.reverse() : path, 423, 1500, run, false, 3)
  },
})
draw({})
