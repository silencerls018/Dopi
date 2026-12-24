import { paintedWalk } from './petWalkArt'
import { scriptAnchors, type ScriptLink } from './petScriptPaint'
import type { PetPoint, PetRect } from './petPaths'

const cell = { left: 0, top: 0, right: 308, bottom: 308 }

// Each 308px cell of choices.webp has its own hairpin. The two knocks and
// book poses swap in CSS steps, independently of the React choice layout.
const choices = [
  [198, 55], [206, 55], [198, 59],
  [202, 47], [182, 75], [198, 61],
]

export function visibleBowSprite(actor: HTMLElement) {
  const choice = actor.querySelector<HTMLElement>(':scope > .pet-offer-art')
  if (choice && getComputedStyle(choice).visibility === 'visible') return choice
  return actor.querySelector<HTMLElement>('.pet-knocking, .canvas-pet-sprite')
}

// Coordinates of the painted picture relative to its 308-unit sprite. The
// extra walking headroom is above that sprite, so its 28px inset cancels.
function pictureMatrix(canvas: HTMLCanvasElement) {
  const walk = paintedWalk(canvas)
  if (walk) {
    const { hip, stride } = walk
    return new DOMMatrix().translate(177, hip - stride.rise)
      .rotate(stride.lean * 180 / Math.PI).translate(-177, -hip)
  }
  if (!canvas.style.transform) return
  const style = getComputedStyle(canvas)
  const [x, y] = style.transformOrigin.split(' ').map(n => parseFloat(n) * 308 / canvas.offsetWidth)
  return new DOMMatrix().translate(x, y).multiply(new DOMMatrix(style.transform)).translate(-x, -y)
}

function cheekPose(sprite: HTMLElement) {
  const style = getComputedStyle(sprite)
  const right = parseFloat(style.backgroundPositionX) > 50
  return parseFloat(style.backgroundPositionY) > 50 ? right ? 'surprise' : 'pucker' : right ? 'squish' : 'pinch'
}

/** Project the same painted pose into the wire and foreground surfaces.
 * A transformed bounding box loses the direction and centre of rotation. */
export function readBowAnchor(actor: HTMLElement, sprite: HTMLElement | null, rect: PetRect,
  toStage: (x: number, y: number) => PetPoint): ScriptLink {
  const guide = sprite?.querySelector<SVGSVGElement>('[data-pet-bow-guide]')
  const basis = guide?.getScreenCTM()
  const current = sprite?.dataset.pose || actor.dataset.petPose || 'idle'
  if (!guide || !basis) return scriptAnchors(rect, current, actor.dataset.petOutfit,
    actor.dataset.workAction, actor.hasAttribute('data-left'))
  const canvas = sprite?.querySelector<HTMLCanvasElement>('canvas[data-pet-rig="ready"]')
  const local = canvas && pictureMatrix(canvas)
  // Chromium still exposes SVGMatrix on SVG elements, even though TS
  // declares a DOMMatrix. Normalise before composing with the canvas.
  const matrix = DOMMatrix.fromMatrix(basis)
  if (local) matrix.multiplySelf(local)
  const drawing = sprite && !canvas && current === 'squish' ? cheekPose(sprite) : canvas?.dataset.petDrawing || current
  const link = scriptAnchors(cell, drawing, guide.dataset.outfit, guide.dataset.action)
  if (sprite?.matches('.pet-offer-art, .pet-knocking')) {
    const style = getComputedStyle(sprite)
    const index = Math.round(parseFloat(style.backgroundPositionY) / 100) * 3 + Math.round(parseFloat(style.backgroundPositionX) / 50)
    const mark = choices[index]
    if (mark) link.pin = { x: mark[0], y: mark[1] }
  }
  const project = ({ x, y }: PetPoint) => {
    const p = matrix.transformPoint({ x, y })
    return toStage(p.x, p.y)
  }
  const pin = project(link.pin), hand = project(link.hand)
  const unit = project({ x: link.pin.x + 1, y: link.pin.y })
  return { pin, hand, tint: link.tint, size: Math.hypot(unit.x - pin.x, unit.y - pin.y),
    side: matrix.a * matrix.d - matrix.b * matrix.c < 0 ? -1 : 1 }
}

export function bowInMotion(actor: HTMLElement) {
  if (actor.hasAttribute('data-carrying')) return true
  const sprite = visibleBowSprite(actor)
  const moving = (el?: Element | null) => el?.getAnimations().some(animation => animation.playState === 'running')
  return moving(sprite) || moving(sprite?.closest('.pet-character'))
}
