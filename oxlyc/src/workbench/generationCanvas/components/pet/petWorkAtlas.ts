import React from 'react'
import lilac from '../../../../assets/canvas-pet/work-lilac.webp'
import mint from '../../../../assets/canvas-pet/work-mint.webp'
import berry from '../../../../assets/canvas-pet/work-berry.webp'
import denim from '../../../../assets/canvas-pet/work-denim.webp'
import { actions, type Outfit, type WorkLook } from './petWardrobe'

const sheets = { lilac, mint, berry, denim }
// The illustrations have slightly different margins. Anchor the 308px
// windows at the feet, keeping the two walking head positions aligned.
const cells: Record<Outfit, readonly [number, number][]> = {
  lilac: [
    [7, 3], [320, 3], [634, 3], [946, 3],
    [9, 317], [323, 317], [622, 316], [936, 317],
    [10, 625], [320, 625], [630, 630], [944, 625],
    [4, 944], [317, 946], [630, 944], [943, 941],
  ],
  mint: [
    [13, 2], [321, 2], [625, 2], [937, 2],
    [13, 312], [322, 312], [630, 315], [941, 315],
    [11, 628], [319, 628], [628, 628], [940, 628],
    [7, 942], [315, 942], [628, 942], [940, 939],
  ],
  berry: [
    [3, 6], [316, 6], [630, 6], [943, 6],
    [6, 318], [320, 318], [632, 318], [946, 318],
    [5, 632], [318, 632], [630, 632], [946, 632],
    [9, 944], [319, 944], [630, 944], [946, 940],
  ],
  denim: [
    [16, 2], [326, 2], [629, 2], [937, 2],
    [6, 310], [313, 310], [634, 314], [939, 314],
    [9, 627], [317, 627], [614, 627], [939, 627],
    [4, 941], [311, 941], [628, 941], [942, 941],
  ],
}

export type WorkDrawing = WorkLook & { image: HTMLImageElement }
export function workCell(look: WorkLook, step = 0) {
  const action = look.action === 'walk' && step % 2 ? 'stride' : look.action
  return [sheets[look.outfit], 1254, 1254, cells[look.outfit][actions.indexOf(action)]] as const
}

// Keep a single decoded work atlas. Never hide the classic drawing while
// switching outfits, or if this device cannot decode the WebP.
export function useWorkDrawing(look?: WorkLook) {
  const outfit = look?.outfit
  const [ready, setReady] = React.useState<{ outfit: Outfit; image: HTMLImageElement }>()
  const loaded = ready?.outfit
  React.useEffect(() => {
    if (!outfit || loaded === outfit) return
    let cancelled = false
    const image = new Image()
    image.src = sheets[outfit]
    void image.decode().then(() => {
      if (!cancelled) setReady({ outfit, image })
    }).catch(error => { if (!cancelled) console.warn('[canvas:pet] Work outfit fallback', error) })
    return () => { cancelled = true }
  }, [outfit, loaded])
  return React.useMemo(() => look && ready?.outfit === look.outfit ? { ...look, image: ready.image } : undefined, [look, ready])
}
