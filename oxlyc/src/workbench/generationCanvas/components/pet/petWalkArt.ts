import type { Outfit } from './petWardrobe'
import { legJoints, type gaitFrame } from './petGait'

type Stride = ReturnType<typeof gaitFrame>
// Use the last painted stride, not a prediction on a different animation
// clock. In lightweight mode the footfalls can run slower than the wire.
const painted = new WeakMap<HTMLCanvasElement, { hip: number; stride: Stride }>()
export function paintedWalk(canvas: HTMLCanvasElement) {
  return painted.get(canvas)
}

type Art = {
  hip: number; hem: string
  sleeve: string; shoulder: [number, number, number]; cuff: string; hair: string
  shoe: [angle: number, offset: number, sole: number]; sock?: string
}

// Local coordinates in a 308-unit side view. Keep the face, hair, ribbons,
// clothing and sleeves from one exposure. The printed legs end at the hem.
const styles: Record<Outfit | 'classic', Art> = {
  classic: {
    shoe: [.51, -1, 18], hip: 224,
    hem: 'L246 250 L210 250 L204 237 Q193 234 175 241 Q158 247 139 244 L124 240 L113 252 L111 284 L0 284',
    sleeve: 'M174 163 Q163 159 154 174 Q128 186 132 197 L129 202 Q118 205 122 214 Q128 221 139 215 L144 210 Q154 210 164 189 L175 175Z',
    shoulder: [169, 169, .81], cuff: 'M206 172 L245 178 V210 L218 208 Q210 197 206 172Z',
    hair: 'M170 159 C150 168 113 181 94 220 C140 226 165 217 170 159Z',
  },
  lilac: {
    shoe: [.56, 0, 22], hip: 225,
    hem: 'L235 252 L209 252 L201 238 Q184 238 170 241 L155 244 L135 247 L122 244 L106 255 L97 278 L0 278',
    sleeve: 'M171 165 Q161 160 151 175 L130 186 Q122 191 124 201 Q111 206 116 216 Q123 224 134 217 L140 210 Q153 214 166 187 Q178 171 171 165Z',
    shoulder: [165, 171, .83], cuff: 'M205 173 L250 179 V212 L218 211 Q208 199 205 173Z',
    hair: 'M166 161 C139 176 116 185 91 219 C134 228 166 218 166 161Z',
  },
  mint: {
    hip: 225, shoe: [.46, -2, 23], sock: '#fffbf8',
    hem: 'L230 245 L212 241 L201 235 Q180 240 169 251 Q157 248 141 239 L118 246 L96 280 L0 280',
    sleeve: 'M176 176 Q172 164 157 173 L125 191 Q120 194 121 204 L116 211 Q114 221 130 226 Q135 227 140 220 Q154 222 168 198 Q178 188 176 176Z',
    shoulder: [166, 179, .83], cuff: 'M204 172 L254 171 V215 L210 211 Q206 202 204 172Z',
    hair: 'M166 166 C135 175 110 190 96 240 C142 234 164 222 166 166Z',
  },
  berry: {
    hip: 234, shoe: [.42, -2, 26], sock: '#fff5e4',
    hem: 'L229 260 L216 255 Q205 261 184 260 Q164 259 145 250 L133 244 L117 250 L101 290 L0 290',
    sleeve: 'M181 182 Q175 178 161 191 Q143 193 145 207 L140 212 Q128 213 132 225 Q142 239 151 224 Q167 225 183 201 Q193 187 181 182Z',
    shoulder: [177, 192, .97], cuff: 'M208 188 L248 196 V234 L221 230 Q211 219 208 188Z',
    hair: 'M177 178 C148 187 132 207 108 245 C150 244 192 228 177 178Z',
  },
  denim: {
    hip: 224, shoe: [.4, -7, 25], sock: '#fffdf0',
    hem: 'L238 247 L216 244 Q174 252 143 240 L128 238 L119 249 L0 266',
    sleeve: 'M188 177 Q177 169 167 178 L130 194 Q122 204 128 214 Q120 227 139 232 Q148 234 154 221 Q165 224 178 201 Q189 186 188 177Z',
    shoulder: [177, 184, .81], cuff: 'M218 178 L261 189 V222 L225 220 Q221 196 218 178Z',
    hair: 'M173 169 C137 175 113 195 103 240 C153 238 182 220 173 169Z',
  },
}

type Context = CanvasRenderingContext2D
// Unroll the front shoe onto a horizontal sole. Both feet keep the actual
// costume's laces, straps, colours and highlights, even in the passing pose.
function shoe(image: HTMLImageElement, left: number, top: number, art: Art, rear: boolean) {
  const [angle, offset, sole] = art.shoe
  const patch = document.createElement('canvas')
  patch.width = 64
  patch.height = art.sock ? 28 : 24
  const ctx = patch.getContext('2d')!
  ctx.save()
  ctx.translate(22 + offset, patch.height - 1 - sole)
  ctx.rotate(angle)
  ctx.drawImage(image, left, top, 308, 308, -210, -280, 308, 308)
  ctx.restore()
  if (rear) {
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = '#53345245'
    ctx.fillRect(0, 0, patch.width, patch.height)
  }
  return patch
}

function leg(ctx: Context, a: Art, stride: Stride, rear: boolean, shoeImage: HTMLCanvasElement) {
  const { hipX, hipY, kneeX, kneeY, x, y, angle } = legJoints(stride, a.hip, rear)
  ctx.save()
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(hipX, hipY)
  ctx.lineTo(kneeX * .66 + hipX * .34, kneeY * .66 + hipY * .34)
  ctx.quadraticCurveTo(kneeX, kneeY, kneeX * .66 + x * .34, kneeY * .66 + y * .34)
  ctx.lineTo(x, y)
  const stroke = (color: string | CanvasGradient, size: number) => {
    ctx.strokeStyle = color
    ctx.lineWidth = size
    ctx.stroke()
  }
  const skin = ctx.createLinearGradient(0, a.hip, 0, 285)
  skin.addColorStop(0, rear ? '#bb8d8c' : '#d3a2a0')
  skin.addColorStop(.66, rear ? '#dfb5b1' : '#ffe4d9')
  skin.addColorStop(1, rear ? '#cf9f9c' : '#efc1b6')
  stroke('#80565c', 27)
  stroke(skin, 24)
  ctx.translate(x, y)
  if (a.sock) {
    ctx.save()
    ctx.rotate(Math.atan2(x - kneeX, y - kneeY) * -1)
    ctx.fillStyle = rear ? '#d6cbd3' : a.sock
    ctx.strokeStyle = '#8e7776'
    ctx.lineWidth = 1.3
    ctx.beginPath()
    ctx.roundRect(-13, -16, 26, 26, 4)
    ctx.fill()
    ctx.stroke()
    ctx.fillStyle = a === styles.denim ? '#586084' : '#b4a6ae'
    ctx.fillRect(-12.5, -13, 25, 1.6)
    if (a === styles.denim) ctx.fillRect(-12.5, -9, 25, 2.4)
    ctx.restore()
  }
  ctx.rotate(angle)
  ctx.drawImage(shoeImage, -22, 20 - shoeImage.height)
  ctx.restore()
}

export function walkPainter(image: HTMLImageElement, left: number, top: number, outfit?: Outfit) {
  const a = styles[outfit ?? 'classic']
  const silhouette = 'M0 0 H308 V232 ' + a.hem + ' Z'
  const body = new Path2D(silhouette)
  const nearShoe = shoe(image, left, top, a, false)
  const farShoe = shoe(image, left, top, a, true)
  const arm = new Path2D(a.sleeve), farArm = new Path2D(), hair = new Path2D(a.hair)
  // Exclude the fringe of the printed cuff from the cutout. Tuck the
  // moving sleeve behind the torso so rotation cannot open a gap.
  farArm.addPath(new Path2D(a.cuff), new DOMMatrix().translate(2, 0))
  const cut = new Path2D('M0 0H308V308H0Z')
  cut.addPath(new Path2D(a.cuff), new DOMMatrix().translate(0, -12).scale(1, 1.07))
  const [sx, sy, rest] = a.shoulder
  return (ctx: Context, stride: Stride, umbrella: boolean) => {
    const layer = (mask: Path2D, x = 0, y = 0, angle = 0, shift = 0, drop = 0) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      ctx.translate(-x, -y)
      ctx.clip(mask, 'evenodd')
      ctx.drawImage(image, left, top, 308, 308, shift, drop, 308, 308)
      ctx.restore()
    }
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    ctx.save()
    ctx.scale(ctx.canvas.width / 308, ctx.canvas.width / 308)
    ctx.translate(0, 28)
    painted.set(ctx.canvas, { hip: a.hip, stride })
    leg(ctx, a, stride, true, farShoe)
    leg(ctx, a, stride, false, nearShoe)
    ctx.translate(177, a.hip - stride.rise)
    ctx.rotate(stride.lean)
    ctx.translate(-177, -a.hip)
    ctx.save()
    ctx.translate(-5, 0)
    layer(farArm, 202, 184, umbrella ? 0 : .53 + stride.arm)
    ctx.restore()
    ctx.save()
    ctx.clip(cut, 'evenodd')
    layer(body)
    ctx.restore()
    // The near sleeve belongs in front of the dress. Expose the adjacent
    // lock of hair behind the original sleeve when the arm swings forward.
    layer(hair, 0, 0, 0, 39, a === styles.denim ? 12 : 7)
    layer(arm, sx, sy, -rest - stride.arm)
    ctx.restore()
  }
}
