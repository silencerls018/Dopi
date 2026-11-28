/** Compositor hints belong to bounded media cards, and only to pure pans. */
export function createCanvasViewportRenderPolicy(getStage: () => HTMLElement | null) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let scaling = false
  const clear = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    scaling = false
    getStage()?.removeAttribute('data-viewport-moving')
    getStage()?.removeAttribute('data-viewport-panning')
  }
  return {
    update(zoom: number, previousZoom: number) {
      const stage = getStage()
      if (!stage) return
      if (stage.getAttribute('data-viewport-moving') !== 'true') stage.setAttribute('data-viewport-moving', 'true')
      scaling ||= zoom !== previousZoom
      if (scaling) stage.removeAttribute('data-viewport-panning')
      else if (stage.getAttribute('data-viewport-panning') !== 'true') stage.setAttribute('data-viewport-panning', 'true')
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(clear, 200)
    },
    clear,
  }
}
