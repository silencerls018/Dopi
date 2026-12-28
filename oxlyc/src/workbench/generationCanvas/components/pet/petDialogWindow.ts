import { dialogBounds, dragDialogEdge, loadDialogSize, margin, minWidth, saveDialogSize,
  type DialogBox, type DialogSize, type ResizeEdge } from './petDialogSize'

type Drag = {
  id: number; clientX: number; clientY: number; scaleX: number; scaleY: number
  edge?: ResizeEdge; box: DialogBox; saved: DialogSize
}

export function mountPetDialog(panel: HTMLDivElement, actor: HTMLButtonElement, host: HTMLElement, reply: boolean) {
  const controller = new AbortController()
  const options = { signal: controller.signal }
  const layer = actor.closest<HTMLElement>('[data-pet-layer]')
  const origin = actor.style.transform
  const moving = () => layer?.hidden || actor.style.transform !== origin || actor.matches('[data-pet-pose="walk"], [data-carrying]')
  const movement = new MutationObserver(() => { if (moving()) detach() })
  const detach = () => {
    movement.disconnect()
    delete panel.dataset.tail
  }

  let size: DialogSize = reply ? {} : loadDialogSize()
  let pinned: { x: number; y: number; manual: boolean } | undefined
  let anchorX = 0, anchorY = 0, radius = 0
  let drag: Drag | undefined
  const content = () => ({
    history: panel.dataset.history === 'true',
    attachment: panel.hasAttribute('data-pet-attachment'),
    skill: panel.hasAttribute('data-pet-skill'),
  })
  const box = (): DialogBox => ({ x: panel.offsetLeft, y: panel.offsetTop, width: panel.offsetWidth, height: panel.offsetHeight })
  const movePanel = (x: number, y: number, w: number, h: number) => {
    const gap = pinned?.manual ? margin : Math.max(margin, Math.min(68, (host.clientHeight - h) / 2))
    panel.style.left = Math.max(margin, Math.min(host.clientWidth - w - margin, x)) + 'px'
    panel.style.top = Math.max(gap, Math.min(host.clientHeight - h - gap, y)) + 'px'
  }
  const position = () => {
    const width = host.clientWidth, height = host.clientHeight
    if (!width || !height) return
    let preferred = reply ? 330 : Math.max(390, Math.min(540, Math.round(width * .27)))
    if (!pinned) {
      const r = actor.getBoundingClientRect(), root = host.getBoundingClientRect()
      if (!root.width || !root.height) return
      anchorX = r.width ? (r.left + r.width / 2 - root.left) * width / root.width : width - 12
      anchorY = r.width ? (r.top + r.height / 2 - root.top) * height / root.height : height - 120
      radius = r.width * width / root.width / 2
    }
    // Walking never relocates an open window. Limit its initial width only
    // when it can leave a useful amount of room next to the pet.
    const room = Math.max(anchorX, width - anchorX) - radius - 26
    if (room >= minWidth) preferred = Math.min(preferred, Math.round(room))
    const bounds = dialogBounds(width, height, size, preferred, content())
    const fit = reply ? Math.max(0, height - 2 * margin) : bounds.maxHeight
    panel.style.maxHeight = fit + 'px'
    panel.style.setProperty('--pet-fit', panel.style.maxHeight)
    panel.style.width = bounds.width + 'px'
    panel.toggleAttribute('data-user-height', !!bounds.height)
    panel.dataset.compact = String(fit < 285 || bounds.width < (reply ? 272 : 340))
    const w = panel.offsetWidth, h = panel.offsetHeight
    if (!pinned) {
      const left = anchorX > width / 2
      const sideX = left ? anchorX - w - radius - 18 : anchorX + radius + 18
      const above = sideX < margin || sideX + w > width - margin
      const below = above && anchorY < height / 2
      const y = above ? (below ? anchorY + radius + 15 : anchorY - h - radius - 41) : anchorY - h + 54
      pinned = { x: above ? anchorX - w / 2 : sideX, y, manual: false }
      if (!moving() && actor.offsetWidth) {
        panel.dataset.tail = above ? (below ? 'top' : 'bottom') : left ? 'right' : 'left'
        movement.observe(actor, { attributes: true, attributeFilter: ['style', 'data-pet-pose', 'data-carrying'] })
        if (layer) movement.observe(layer, { attributes: true, attributeFilter: ['hidden'] })
      }
    }
    movePanel(pinned.x, pinned.y, w, h)
    if (panel.dataset.tail) {
      const vertical = panel.dataset.tail === 'top' || panel.dataset.tail === 'bottom'
      const offset = vertical ? anchorX - panel.offsetLeft : anchorY - panel.offsetTop
      panel.style.setProperty('--tail', Math.max(24, Math.min((vertical ? w : h) - 24, offset)) + 'px')
    }
  }

  const resizeFrom = (start: DialogBox, edge: ResizeEdge, dx: number, dy: number, saved: DialogSize) => {
    const next = dragDialogEdge(start, edge, dx, dy, host.clientWidth, host.clientHeight, saved, content())
    size = next.size
    pinned = { x: next.x, y: next.y, manual: true }
    detach()
    position()
  }
  const edgeOf = (target: EventTarget | null) => !reply && target instanceof HTMLElement
    ? target.dataset.petResize as ResizeEdge | undefined : undefined
  panel.addEventListener('pointerdown', event => {
    if (drag || !event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return
    const edge = edgeOf(event.target)
    if (!edge && !event.target.closest('.pet-dialog__title')) return
    const trigger = event.target.closest('button')
    if (!edge && trigger && !trigger.hasAttribute('data-pet-agent')) return
    // Keep click and double-click targeting the grip. Only a title drag
    // transfers capture away from the agent picker to suppress its click.
    if (edge || !trigger) event.preventDefault()
    const capture = edge ? event.target : trigger ?? panel
    capture.setPointerCapture(event.pointerId)
    const root = host.getBoundingClientRect()
    drag = { id: event.pointerId, edge, box: box(), saved: size,
      clientX: event.clientX, clientY: event.clientY, scaleX: root.width / host.clientWidth || 1, scaleY: root.height / host.clientHeight || 1 }
  }, options)
  panel.addEventListener('pointermove', event => {
    if (!pinned || drag?.id !== event.pointerId) return
    const dx = event.clientX - drag.clientX, dy = event.clientY - drag.clientY
    if (!panel.hasAttribute('data-moving')) {
      if (Math.hypot(dx, dy) < 3) return
      if (!drag.edge) panel.setPointerCapture(event.pointerId)
      panel.dataset.moving = ''
      detach()
    }
    if (drag.edge) {
      resizeFrom(drag.box, drag.edge, dx / drag.scaleX, dy / drag.scaleY, drag.saved)
    } else {
      pinned = { x: drag.box.x + dx / drag.scaleX, y: drag.box.y + dy / drag.scaleY, manual: true }
      movePanel(pinned.x, pinned.y, drag.box.width, drag.box.height)
    }
  }, options)
  const finish = (cancel: boolean) => {
    if (!drag) return
    if (panel.hasAttribute('data-moving')) {
      if (cancel) {
        size = drag.saved
        pinned = { x: drag.box.x, y: drag.box.y, manual: true }
        position()
      } else if (drag.edge) saveDialogSize(size)
    }
    drag = undefined
    delete panel.dataset.moving
  }
  panel.addEventListener('lostpointercapture', event => {
    if (event.pointerId === drag?.id && !panel.hasPointerCapture(event.pointerId)) finish(false)
  }, options)
  panel.addEventListener('pointercancel', event => { if (event.pointerId === drag?.id) finish(true) }, options)
  const reset = () => {
    size = {}
    saveDialogSize(size)
    position()
  }
  panel.addEventListener('dblclick', event => {
    if (!edgeOf(event.target)) return
    event.stopPropagation()
    reset()
  }, options)
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && drag) {
      event.preventDefault()
      event.stopPropagation()
      finish(true)
      return
    }
    if (!edgeOf(event.target)) return
    const step = event.shiftKey ? 40 : 10
    const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0
    const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0
    if (dx || dy) {
      resizeFrom(box(), 'se', dx, dy, size)
      saveDialogSize(size)
    } else if (event.key === 'Enter' || event.key === ' ') reset()
    else return
    event.preventDefault()
    event.stopPropagation()
  }, options)
  position()
  const observer = new ResizeObserver(position)
  observer.observe(host)
  observer.observe(panel)
  return { position, dispose() { controller.abort(); observer.disconnect(); movement.disconnect() } }
}
