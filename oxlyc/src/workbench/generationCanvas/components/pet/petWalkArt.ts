import type { Outfit } from './petWardrobe'
import type { gaitFrame } from './petGait'

type Stride = ReturnType<typeof gaitFrame>
type Art = {
  hip: number; hem: string
  sleeve: string; shoulder: [number, number, number]; cuff: string
  shoe: [angle: number, offset: number, sole: number]; sock?: string
}

// Local coordinates in a 308-unit side view. Keep the face, hair, ribbons,
// clothing and sleeves from one exposure. The printed legs end at the hem.
const styles: Record<Outfit | 'classic', Art> = {
  classic: {
    shoe: [.51, -1, 18], hip: 224,
    hem: 'L246 250 L210 250 L204 237 Q193 234 175 241 Q158 247 139 244 L124 240 L113 252 L111 284 L0 284',
    sleeve: 'M174 163 Q163 159 154 174 Q137 180 134 193 L135 198 Q118 201 121 213 L126 217 L140 215 L144 208 Q155 212 164 189 L175 175Z',
    shoulder: [169, 169, .81], cuff: 'M208 176 L245 172 L254 221 L219 221 L208 190Z',
  },
  lilac: {
    shoe: [.56, 0, 22], hip: 225,
    hem: 'L235 252 L209 252 L201 238 Q184 238 170 241 L155 244 L135 247 L122 244 L106 255 L97 278 L0 278',
    sleeve: 'M171 165 Q161 160 151 175 L127 184 L125 194 L128 200 Q110 206 116 216 L130 219 L139 209 L149 208 Q162 190 172 176Z',
    shoulder: [165, 171, .83], cuff: 'M207 178 L245 172 L252 220 L220 220 L207 191Z',
  },
  mint: {
    hip: 225, shoe: [.46, -2, 23], sock: '#fffbf8',
    hem: 'L230 245 L212 241 L201 235 Q180 240 169 251 Q157 248 141 239 L118 246 L96 280 L0 280',
    sleeve: 'M178 175 Q173 163 157 173 L125 191 L120 203 L116 211 Q114 221 130 226 L136 223 L140 218 Q156 220 166 196 L178 180Z',
    shoulder: [166, 179, .83], cuff: 'M203 174 L254 173 L260 218 L212 218 L203 195Z',
  },
  berry: {
    hip: 234, shoe: [.42, -2, 26], sock: '#fff5e4',
    hem: 'L229 260 L216 255 Q205 261 184 260 Q164 259 145 250 L133 244 L117 250 L101 290 L0 290',
    sleeve: 'M184 181 Q171 184 160 192 L146 197 L144 208 L139 211 L133 210 L128 220 Q129 227 141 231 L151 224 L165 222 L183 202Z',
    shoulder: [177, 192, .97], cuff: 'M209 192 L247 196 L250 239 L224 239 L209 206Z',
  },
  denim: {
    hip: 224, shoe: [.4, -7, 25], sock: '#fffdf0',
    hem: 'L238 247 L216 244 Q174 252 143 240 L128 238 L119 249 L0 266',
    sleeve: 'M188 177 Q177 169 167 178 L130 194 Q122 204 128 214 L128 222 Q128 229 139 232 L150 229 L157 224 L168 220 Q181 202 188 177Z',
    shoulder: [177, 184, .81], cuff: 'M215 183 L267 184 L269 233 L227 233 L215 205Z',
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
  const foot = rear ? stride.far : stride.near
  const hipX = 177 + (rear ? -3 : 3), hipY = a.hip - stride.rise
  const x = hipX + foot.x, y = 283 + foot.y
  const dx = x - hipX, dy = y - hipY
  const span = Math.hypot(dx, dy)
  // Two bones meet at the forward solution of the knee. The shin folds
  // back during recovery while the other ankle stays on the ground.
  // Stand tall on the loaded leg. Let the knee fold as the toe lifts.
  const bend = Math.min(7 - foot.y * 1.4, Math.sqrt(Math.max(0, (292 - a.hip) ** 2 - span ** 2)) / 2)
  const kneeX = (x + hipX) / 2 + bend * dy / span
  const kneeY = (y + hipY) / 2 - bend * dx / span
  ctx.save()
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(hipX, hipY)
  ctx.lineTo(kneeX, kneeY)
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
  ctx.rotate(foot.angle)
  ctx.drawImage(shoeImage, -22, 20 - shoeImage.height)
  ctx.restore()
}

export function walkPainter(image: HTMLImageElement, left: number, top: number, outfit?: Outfit) {
  const a = styles[outfit ?? 'classic']
  const silhouette = 'M0 0 H308 V232 ' + a.hem + ' Z'
  const body = new Path2D(silhouette)
  const nearShoe = shoe(image, left, top, a, false)
  const farShoe = shoe(image, left, top, a, true)
  const arm = new Path2D(a.sleeve), farArm = new Path2D(a.cuff)
  const cut = new Path2D('M0 0H308V308H0Z' + a.cuff)
  const [sx, sy, rest] = a.shoulder
  return (ctx: Context, stride: Stride, umbrella: boolean) => {
    const layer = (mask: Path2D, x = 0, y = 0, angle = 0, shift = 0) => {
      ctx.save()
      ctx.translate(x, y)
      ctx.rotate(angle)
      ctx.translate(-x, -y)
      ctx.clip(mask, 'evenodd')
      ctx.drawImage(image, left, top, 308, 308, shift, 0, 308, 308)
      ctx.restore()
    }
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
    ctx.save()
    ctx.scale(ctx.canvas.width / 308, ctx.canvas.width / 308)
    ctx.translate(0, 28)
    leg(ctx, a, stride, true, farShoe)
    leg(ctx, a, stride, false, nearShoe)
    ctx.translate(177, a.hip - stride.rise)
    ctx.rotate(stride.lean)
    ctx.translate(-177, -a.hip)
    layer(farArm, 205, 180, umbrella ? 0 : .58 + stride.arm)
    ctx.save()
    ctx.clip(cut, 'evenodd')
    layer(body)
    ctx.restore()
    // The near sleeve belongs in front of the dress. Expose the adjacent
    // lock of hair behind the original sleeve when the arm swings forward.
    ctx.save()
    ctx.translate(sx - 2, sy - 4)
    ctx.scale(1.07, 1.14)
    ctx.translate(-sx, -sy)
    layer(arm, 0, 0, 0, 46)
    ctx.restore()
    layer(arm, sx, sy, -rest - stride.arm)
    ctx.restore()
  }
}
