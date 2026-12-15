import * as T from 'three'
import { eyeShader } from './eyelids'
import { F, H, W, canvasContext, smooth, tau, type Random } from './drawing'

const { sin, cos, exp } = Math
const mix = T.MathUtils.lerp
const sockets = [
  [1822, 1080, 0.262, 239, 153],
  [984, 784, 0.803, 204, 112],
] as const
const sample = (x: number, y: number, dx: number, dy: number) => exp(-((x / dx) ** 2 + (y / dy) ** 2))
export function head(x: number, y: number) {
  const arm = smooth(-35, 32, y - 1440 + 77 * cos(0.0023 * x + 0.35))
  const side = 1 - smooth(330, 550, x + 70 * sin((y - 300) * 0.0027))
  const edge = 1 - smooth(680, 860, x - 0.15 * (y - 500)),
    right = smooth(1950, 2590, x - 0.1 * (y - 1000))
  const fringe = 1 - smooth(360, 1160, y - 0.24 * (x - 1350))
  const front = fringe * sample(x - 1440, 0, 690, 1)
  let depth = -195 + 340 * sample(x - 1580, y - 1000, 1150, 1320)
  depth += 190 * sample(x - 1070, y - 1315, 206, 239) + 69 * sample(x - 1210, y - 1210, 340, 380)
  depth += 95 * sample(x - 1518, y - 500, 1190, 920)
  depth += 95 * right + 135 * front + 132 * sample(x - 2290, y - 320, 435, 690)
  depth += 170 * edge - 865 * side
  for (const [xc, yc, rad, rx, ry] of sockets) {
    const vx = (x - xc) * cos(rad) + (y - yc) * sin(rad),
      vy = -(x - xc) * sin(rad) + (y - yc) * cos(rad)
    depth += 66 * sample(vx, vy, rx * 0.78, ry * 0.85) - 54 * sample(vx, vy, rx * 1.25, ry * 1.42)
  }
  const head = 1 - arm
  depth = mix(depth, 372 + 60 * sample(x - 1730, y - 1630, 978, 289), arm)
  const leftHair = 1 - smooth(652, 837, x - 0.14 * (y - 750))
  const tuft = sample(x - 1100 - 0.31 * y, y - 887, 153, 348) + 0.78 * sample(x - 1000 - 0.23 * y, y - 708, 93, 307)
  const bang = (0.52 + 0.46 * cos(x * 0.032 - y * 0.009)) * front * smooth(60, 640, y)
  const stray = sample(x - 2250 - 0.22 * (y - 800), y - 966, 152, 378)
  let gust =
    leftHair * (0.22 + 0.68 * smooth(40, 1060, y)) * (0.56 + 0.44 * cos(0.018 * x + 0.7 * cos(0.004 * y))) +
    tuft +
    0.45 * bang +
    0.72 * stray
  gust *= head * (1 - smooth(1320, 1490, y))
  return [depth, head, gust]
}
export function point(x: number, y: number, z: number): [number, number, number] {
  const d = (F - z) / F
  return [(x - W * 0.5) * d, (H * 0.5 - y) * d, z]
}
export function surface() {
  // Project the reference from the neutral camera onto a curved head, hair mass, and supporting arm.
  const g = new T.PlaneGeometry(W, H, 232, 138),
    p = g.attributes.position,
    uv = g.attributes.uv
  const data = new Float32Array(p.count * 2)
  for (let i = 0; i < p.count; i++) {
    const x = uv.getX(i) * W,
      y = (1 - uv.getY(i)) * H,
      [z, m, h] = head(x, y)
    p.setXYZ(i, ...point(x, y, z))
    data[i * 2] = m
    data[i * 2 + 1] = h
  }
  g.setAttribute('rigInfo', new T.BufferAttribute(data, 2))
  return g
}
export const vertexShader = `
  uniform float clockRad, wind,close;
  attribute vec2 rigInfo;
  varying vec2 vCoord;
  varying float vZ;
  void main(){
    vec2 p=vec2(uv.x,1.-uv.y)*vec2(2999.,1687.);
    vCoord=p;
    vec3 q=position;
    float r=clockRad;
    float breath=sin(2.*r-.35)+.19*sin(4.*r-.4);
    q.y+=breath*(4.7+rigInfo.x*5.)+sin(r-.9)*rigInfo.x*3.5;
    q.z+=rigInfo.x*12.*breath;
    q.x+=rigInfo.x*(5.*sin(r+.23)+3.*sin(2.*r));
    float gust=rigInfo.y*(wind+5.5*sin(3.*r-p.y*.003+p.x*.008));
    q.x+=gust;
    q.y+=gust*.37;
    q.z+=gust*.83;
    // Follow the round of the eye with the lids. Relax the eyebrow with a blink.
    float d=length((p-vec2(1780.,907.))/vec2(297.,157.));
    float d2=length((p-vec2(988.,638.))/vec2(182.,187.));
    q.y-=7.*close*exp(-min(d*d,d2*d2));
    q.z+=5.*close*exp(-min(d*d,d2*d2));
    vZ=q.z;
    gl_Position=projectionMatrix*modelViewMatrix*vec4(q,1.);
  }`
export const fragmentShader = `
  uniform sampler2D tex,shadeMap;
  uniform float clockRad,close;
  uniform vec2 looking,motion;
  varying vec2 vCoord;
  varying float vZ;
  float oval(vec2 d,vec2 scale){vec2 w=d/scale;return exp(-dot(w,w));}
  vec3 at(vec2 p){return texture2D(tex,vec2(p.x/2999.,1.-p.y/1687. )).rgb;}
  float twinkle(vec2 p,float k){
    p=mat2(.841,-.54,.54,.841)*p;
    float shine=oval(p,vec2(3.,44.*k))+oval(p,vec2(41.*k,2.8));
    return .46*shine+.53*oval(p,vec2(14.*k))+.29*oval(p,vec2(52.*k));
  }
  ${eyeShader}
  void main(){
    vec2 p=vCoord,uv=p/vec2(2999.,1687.);
    float t=clockRad;
    vec3 col=at(p);
    if(p.x>680.&&p.x<2270.&&p.y>395.&&p.y<1370.)col=expression(p,col);
    // Leaf shadows in the light, projected across the relief with slight shear.
    vec2 w=uv*vec2(.79,.79)+vec2(.115,.085)+vec2(.00008,-.0001)*vZ;
    w+=vec2(.041*sin(t)+.01*sin(3.*t+p.y*.003),.027*cos(t)+.013*sin(2.*t+p.x*.005));
    float shadows=texture2D(shadeMap,w).r;
    float band=sin(uv.x*8.3+uv.y*5.7+.48*cos(t-.2));
    float sky=oval(p-vec2(385.+125.*cos(t+.5),195.+95.*sin(t)),vec2(1160.,915.));
    float shade=(.65+.35*band)*(.82+.18*sin(t-.3));
    float occlusion=shadows*shade*(1.-.58*oval(p-vec2(1510.,982.),vec2(980.,430.)));
    col*=1.-vec3(.24,.185,.117)*occlusion;
    float light=(1.-shadows)*(.48+.45*cos(uv.x*10.45+uv.y*5.3+.55*sin(t)))+.42*sky;
    col=mix(col,col*vec3(1.,.963,.97)+vec3(.027,.014,.024),.68);
    col=1.-(1.-col)*(1.-vec3(1.,.74,.49)*light*.125);
    col+=vec3(.105,.078,.071)*sky*(.75+.25*sin(t))*(1.-col*.66);
    float pool=oval(p-vec2(2670.-145.*sin(t),1090.-70.*sin(2.*t)),vec2(750.,630.));
    col+=vec3(.073,.058,.105)*pool;
    vec2 pin=p-vec2(2229.,188.);
    float gleam=mod(t+1.4,6.2831853)-3.14159265;
    float k=exp(-16.*gleam*gleam);
    float pinGlow=oval(pin,vec2(228.,205.));
    if(pinGlow>.018){
      float streak=oval(vec2(dot(pin,vec2(.83,.55))-gleam*590.,0.),vec2(15.,1.));
      float silver=smoothstep(.495,.79,col.g)*pinGlow;
      col+=vec3(.74,.86,1.)*silver*streak;
      col+=vec3(.84,.92,1.)*(twinkle(pin,1.+1.2*k)*k+.45*twinkle(pin+vec2(78.,54.),.96)*exp(-21.*(gleam+.19)*(gleam+.19)));
    }
    float edge=dot(uv-.5,uv-.5);
    col=mix(col,col*vec3(.93,.92,.97),smoothstep(.1,.57,edge));
    gl_FragColor=vec4(col,1.);
  }`

export function makeShadows(rand: Random) {
  const h = canvasContext(1050, 640)
  const c = h.canvas
  h.fillStyle = 'black'
  h.fillRect(0, 0, c.width, c.height)
  h.fillStyle = 'white'
  function cluster(x: number, y: number, scale: number) {
    for (let j = 0; j < 19; j++) {
      const d = rand() * scale,
        a = rand() * tau
      h.beginPath()
      h.ellipse(x + cos(a) * d, y + sin(a) * d * 0.85, 15 + rand() * 39, 9 + rand() * 13, a + rand() * 0.8, 0, tau)
      h.fill()
    }
  }
  for (let i = 0; i < 31; i++) cluster(-25 + rand() * 1100, -22 + rand() * 160, 83)
  for (const [x, y] of [
    [186, 278],
    [356, 347],
    [200, 498],
    [581, 268],
    [873, 383],
    [752, 591],
    [486, 603],
    [954, 282],
    [960, 521],
  ])
    cluster(x, y, 98)
  const ctx = canvasContext(c.width, c.height)
  ctx.filter = 'blur(15px)'
  ctx.drawImage(c, 0, 0)
  return new T.CanvasTexture(ctx.canvas)
}
