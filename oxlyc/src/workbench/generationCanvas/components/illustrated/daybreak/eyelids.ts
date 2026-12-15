import * as T from 'three'
import { canvasContext } from './drawing'

const { max, sin, PI } = Math
type Curve = (x: number) => number
type Paint = string | CanvasGradient

const mix = T.MathUtils.lerp
export function eyelidState(t: number) {
  let v = 0
  for (const [a, b, c, d, w] of [
    [1.81, 1.944, 2.02, 2.28, 1],
    [5.36, 5.533, 5.64, 5.999, 1],
    [8.36, 8.47, 8.49, 8.686, 0.56],
  ]) {
    if (t > a && t < d) v = w * (t < b ? T.MathUtils.smoothstep(t, a, b) : 1 - T.MathUtils.smoothstep(t, c, d))
  }
  return v
}
export const eyeShader = `
  uniform sampler2D lidMap;
  vec3 expression(vec2 p, vec3 orig){
    bool nearEye=p.x>1350.;
    vec2 d=p-(nearEye?vec2(1545.,1004.):vec2(826.,627.));
    vec2 u=(nearEye?mat2(.965926,-.258819,.258819,.965926):mat2(.694658,-.71934,.71934,.694658))*d;
    if(u.x< -145.||u.x>736.||abs(u.y)>222.)return orig;
    vec2 center=nearEye?vec2(322.,2.):vec2(286.,-1.);
    vec2 r=nearEye?vec2(150.,134.):vec2(117.,74.);
    vec2 local=u-center;
    vec2 lc=local/r;
    float mask=1.-smoothstep(.91,1.39,length(lc));
    float upper=nearEye?-76.+local.x*.141:-67.+local.x*.094;
    float lower=nearEye?150.-.00125*(u.x-245.)*(u.x-245.):106.-.00169*(u.x-251.)*(u.x-251.);
    mask*=smoothstep(upper-14.,upper+35.,u.y)*(1.-smoothstep(lower-35.,lower-6.,u.y));
    vec2 gaze=vec2(looking.x*.74,looking.y*.62);
    vec2 irisMotion=(nearEye?mat2(.966,.259,-.259,.966):mat2(.695,.719,-.719,.695))*gaze*(nearEye?1.:.63)+vec2(1.2,-1.7)*sin(2.*clockRad);
    vec2 imp=p-irisMotion*mask;
    vec3 color=at(imp);
    float bright=sin(clockRad*4.+.8)*.5+.5;
    vec2 offset=vec2(sin(clockRad*2.),cos(clockRad*3.))*5.+motion*.04;
    // Two reflected windows and shifting wet highlights on the curved cornea.
    vec2 glint=(nearEye?vec2(1874.,1055.):vec2(1057.,806.))+irisMotion*.66+offset;
    float hi=oval(p-glint,vec2(49.,45.))*.245;
    float glimmer=sin(3.*clockRad+.3);
    float spec=twinkle(p-glint, .58+.46*glimmer)*(.44+.32*glimmer);
    float lowerLight=oval(lc-vec2(.05,.49),vec2(.85,.31));
    color+=vec3(.66,.88,1.)*(.078+.091*bright)*lowerLight*mask;
    color+=vec3(.82,.86,1.)*hi*(.45+.43*bright)+vec3(.92,.95,1.)*spec;
    vec2 refraction=local-offset-vec2(56.,nearEye?75.:38.);
    color+=vec3(.81,.9,1.)*(.37+.29*bright)*oval(refraction,vec2(9.,6.));
    if(close>.0001){
      vec2 st=(u+vec2(150.,nearEye?225.:725.))/vec2(900.,1000.);
      vec4 lid=texture2D(lidMap,vec2(st.x,1.-st.y));
      float topSoft=nearEye?smoothstep(-145.,-76.,u.y):smoothstep(-112.,-66.,u.y);
      float edgeSoft=nearEye?smoothstep(-16.,26.,u.x)*(1.-smoothstep(510.,573.,u.x)):smoothstep(-50.,44.,u.x)*(1.-smoothstep(399.,429.,u.x));
      float feather=mix(topSoft*edgeSoft,1.,.98*(1.-smoothstep(.27,.58,lid.g)));
      color=mix(color,lid.rgb,feather*lid.a*smoothstep(.0,.165,close));
    }
    return color;
  }
`

// Each eye has its own tangent frame, upper arc, closure arc, and hand-drawn lash fans.
// Rendering an atlas only during the blink keeps the rest of the loop inexpensive.
export function makeLids() {
  // Keep native art coordinates. The lids are smaller than this even on a 1080p display.
  const c = canvasContext(900, 1000)
  const texture = new T.CanvasTexture(c.canvas)
  texture.minFilter = T.LinearFilter
  texture.generateMipmaps = false
  function arc(a: number, b: number, h: [number, number, number, number], k: number): Curve {
    return (x) => {
      const t = T.MathUtils.clamp((x - a) / (b - a), 0, 1)
      const n = 1 - t
      return h[0] * n * n * n + 3 * h[1] * n * n * t + 3 * h[2] * n * t * t + h[3] * t * t * t + k * sin(PI * 2 * t)
    }
  }
  const paint = (color: Paint, blur = 0) => {
    c.fillStyle = color
    c.filter = blur ? 'blur(' + blur + 'px)' : 'none'
    c.fill()
    c.filter = 'none'
  }
  function area(x0: number, x1: number, low: Curve, high: Curve, color: Paint, blur = 0) {
    c.beginPath()
    for (let x = x0; x <= x1; x += 2) c.lineTo(x, low(x))
    for (let x = x1; x >= x0; x -= 2) c.lineTo(x, high(x))
    c.closePath()
    paint(color, blur)
  }
  function slash(
    x: number,
    y: number,
    cx: number,
    cy: number,
    ex: number,
    ey: number,
    w: number,
    color: Paint,
    blur = 0,
  ) {
    c.beginPath()
    c.moveTo(x, y)
    c.quadraticCurveTo(cx, cy, ex, ey)
    c.quadraticCurveTo(cx + w, cy + w * 0.94, x + w * 0.63, y + w * 0.36)
    c.closePath()
    paint(color, blur)
  }
  function grad(x0: number, x1: number, ...colors: string[]) {
    const g = c.createLinearGradient(x0, 0, x1, 0)
    for (let i = 0; i < colors.length; i++) g.addColorStop(i / (colors.length - 1), colors[i])
    return g
  }
  function draw(k: number, near: boolean) {
    c.save()
    c.translate(150, near ? 225 : 725)
    const l = near ? -18 : -51,
      r = near ? 557 : 411
    const top = near ? arc(l, r, [-9, -157, -66, -1], -17) : arc(l, r, [-13, -61, -128, 30], 12)
    const lower = near ? arc(l, r, [44, 210, 160, 11], -12) : arc(l, r, [8, 97, 162, 29], -22)
    const edge: Curve = (x) => mix(top(x), lower(x), k)
    const t: Curve = (x) => T.MathUtils.clamp((x - l) / (r - l), 0, 1)
    const curve: Curve = (x) => Math.pow(max(0, sin(t(x) * PI)), 0.51)
    const thick: Curve = (x) => (near ? 15 + 19 * t(x) : 29 - 17 * t(x)) * curve(x) * (1.6 - k * 0.63)
    const fold = near ? arc(l, r, [-50, -184, -152, -67], -17) : arc(l, r, [-50, -117, -150, -13], 10)
    const base: Curve = (x) => fold(x) + 12 + 14 * k * curve(x)
    const skin = near
      ? grad(l, r, '#f9dadf', '#f3d8d9', '#ffe9e5', '#fce1de', '#e4b9bc', '#a57877')
      : grad(l, r, '#735050', '#bc8e90', '#f1cbcc', '#f3d9d8', '#f4dee1', '#e6cbca')
    const liner = near
      ? grad(l, r, '#774444', '#34202b', '#181321', '#18131b', '#110e14', '#21151c')
      : grad(l, r, '#21171a', '#120e10', '#140e11', '#21151d', '#36212b', '#703d4b')
    const mid: Curve = (x) => edge(x) - thick(x) * 0.32
    const line: Curve = (x) => edge(x) - thick(x)
    // Shadow moving across the sclera and the dome of the lid.
    area(l + 11, r - 8, line, (x) => edge(x) + 29 * curve(x), 'rgba(87,38,62,.5)', 10)
    area(
      l + 4,
      r - 8,
      (x) => base(x) - 10,
      (x) => edge(x) + 3,
      skin,
      9,
    )
    area(
      l + 10,
      r - 9,
      (x) => base(x) + 7,
      (x) => edge(x),
      skin,
      5,
    )
    if (!near && k > 0.6) {
      c.globalAlpha = T.MathUtils.smoothstep(k, 0.6, 0.98)
      c.beginPath()
      c.ellipse(391, 11, 22, 22, 0, 0, PI * 2)
      paint('#e9cfcf', 6)
      c.globalAlpha = 1
    }
    area(
      l + 9,
      r - 13,
      (x) => base(x) + 3,
      (x) => base(x) + 28 * curve(x),
      'rgba(109,56,70,.21)',
      9,
    )
    area(l + 8, r - 11, (x) => line(x) - 24 * curve(x), mid, 'rgba(169,71,96,.37)', 15)
    area(
      l + 20,
      r - 19,
      (x) => base(x) + 0.36 * (line(x) - base(x)),
      (x) => base(x) + 0.69 * (line(x) - base(x)),
      'rgba(255,250,238,.26)',
      12,
    )
    area(l, r, (x) => line(x) - 9, edge, 'rgba(46,10,28,.50)', 8)
    area(l, r, line, edge, liner, 2.8)
    area(
      l + 8,
      r - 13,
      (x) => line(x) + 0.14 * thick(x),
      (x) => edge(x) - 0.16 * thick(x),
      liner,
      1.15,
    )
    area(
      l + 15,
      r - 15,
      (x) => line(x) - 1,
      (x) => line(x) + curve(x) * 2.2,
      'rgba(254,212,213,.43)',
      1.5,
    )
    if (near) {
      for (const [at, dx, dy, w] of [
        [216, 48, 35, 5],
        [254, 36, 62, 9],
        [302, 61, 76, 14],
        [337, 26, 69, 8],
        [371, 79, 78, 15],
        [390, 79, 73, 6],
        [425, 83, 50, 10],
        [451, 110, 44, 14],
        [463, 106, 32, 7],
        [489, 108, 14, 11],
        [504, 141, -26, 10],
        [494, 172, -28, 17],
        [503, 148, -54, 5],
        [516, 103, 59, 5],
        [188, 5, 36, 4],
      ]) {
        const y = edge(at)
        slash(at - 6, y - 8, at + dx * 0.23 + 4, y + dy * 0.78 + 5, at + dx + 8, y + dy * 0.9, w, '#1b111c', 1.05)
      }
      slash(386, edge(386) - 12, 503, edge(498) + 24, 655, edge(493) - 56, 14, '#21151d', 1)
      slash(445, edge(445) - 9, 517, edge(502) + 30, 632, edge(512) + 17, 6, '#21151d', 0.5)
    } else {
      for (const [at, dx, dy, w] of [
        [2, -106, -33, 11],
        [28, -109, 8, 15],
        [46, -108, 38, 10],
        [57, -94, 67, 11],
        [75, -88, 67, 7],
        [94, -53, 72, 16],
        [127, -48, 67, 14],
        [158, -33, 61, 6],
        [183, -28, 47, 7],
        [220, 9, 28, 4],
      ]) {
        const y = edge(at)
        slash(at + 5, y - 8, at + dx * 0.16, y + dy * 0.8 + 7, at + dx * 0.84, y + dy * 0.8, -w * 0.78, '#160f14', 1.15)
      }
    }
    for (let i = 0; i < 7; i++) {
      const x = near ? 275 + 39 * sin(i * 3.84) : 166 + 35 * sin(i * 3.29)
      c.beginPath()
      c.ellipse(x, line(x) - 5 - (i % 4) * 3, 3.2 - i * 0.32, 1.83, 0, 0, 2 * PI)
      paint('#fff5f2bc', 0.84)
    }
    // Keep a few fine locks in front of the lid as it closes.
    c.globalAlpha = T.MathUtils.smoothstep(k, 0, 0.6)
    if (near) {
      slash(2, -124, 97, 19, 196, 61, 3, '#36222499', 0.3)
      slash(16, -115, 109, 20, 196, 62, 5, '#fffaff58', 0.5)
      slash(343, -171, 317, -25, 255, -5, 4, '#362224bd', 0.3)
      slash(354, -171, 316, -19, 255, -5, 4, '#fffaff55', 0.4)
    } else {
      slash(-3, -100, 102, -19, 210, 4, 3, '#342329ac', 0.4)
      slash(35, -114, 82, -39, 268, 6, 2, '#342329be', 0.4)
    }
    c.restore()
  }
  let last = 0
  return {
    texture,
    pose(k: number) {
      if (k < 0.0001 || last === k) return
      c.clearRect(0, 0, 900, 1000)
      draw(k, true)
      draw(k, false)
      texture.needsUpdate = true
      last = k
    },
  }
}
