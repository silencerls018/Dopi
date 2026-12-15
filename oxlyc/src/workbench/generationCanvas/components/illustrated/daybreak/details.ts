import * as T from 'three'
import { tau, type Motion, type Random } from './drawing'
import { point, head } from './portrait'
const { sin, PI, pow, max } = Math

export function makeMotes(uniforms: Motion, rand: Random) {
  const n = 222
  const geo = new T.BufferGeometry()
  const pos = [],
    params = []
  for (let i = 0; i < n; i++) {
    const x = rand() * 3580 - 218,
      y = rand() * 2100 - 171,
      z = 448 + rand() * 1430
    const size = i < 21 ? 74 + rand() * 144 : 3 + rand() ** 3 * 20
    pos.push(...point(x, y, z))
    params.push(rand() * tau, size, rand(), rand())
  }
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  geo.setAttribute('speck', new T.Float32BufferAttribute(params, 4))
  const mat = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    uniforms: { clockRad: uniforms.clockRad, scale: { value: 1 } },
    vertexShader: `
      attribute vec4 speck;
      uniform float clockRad,scale;
      varying vec3 data;
      void main(){
        vec3 q=position;
        float x=speck.x;
        float r=clockRad;
        q.x+=(63.+109.*speck.w)*sin(r+x)+33.*sin(3.*r+3.*x);
        q.y+=115.*cos(r+speck.z*6.28)+42.*cos(2.*r+x);
        q.z+=75.*cos(r+x);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(q,1.);
        gl_PointSize=speck.y*scale;
        data=vec3(speck.y, .5+.5*sin(r*2.+3.*speck.x+.85*cos(r)),speck.w);
      }`,
    fragmentShader: `
      varying vec3 data;
      void main(){
        float radius=2.*length(gl_PointCoord-.5);
        vec3 col=mix(vec3(1.,.767,.51),vec3(1.,.81,.91),data.z);
        float v;
        if(data.x>60.) {
          v=.064*exp(-radius*radius*3.)+.065*(1.-smoothstep(.54,.91,radius))+.043*exp(-90.*(radius-.67)*(radius-.67));
        } else {
          v=.85*exp(-radius*radius*12.)+.42*exp(-radius*radius*3.);
        }
        gl_FragColor=vec4(col,v*(.085+.78*data.y*data.y));
      }`,
  })
  const stars = new T.Points(geo, mat)
  stars.frustumCulled = false
  stars.renderOrder = 5
  return stars
}

export function makeStrands(uniforms: Motion, rand: Random) {
  // Tapered ribbon curves anchored in the fringe and independent of the eyelids.
  const paths = [
    [
      [637, -52],
      [295, 370],
      [418, 728],
      [69, 991],
    ],
    [
      [535, -42],
      [480, 269],
      [174, 914],
      [397, 1255],
    ],
    [
      [578, 1],
      [394, 665],
      [263, 996],
      [602, 1404],
    ],
    [
      [622, 235],
      [690, 815],
      [804, 1094],
      [1014, 1134],
    ],
    [
      [782, -108],
      [642, 445],
      [852, 767],
      [969, 798],
    ],
    [
      [968, 11],
      [835, 321],
      [966, 573],
      [1088, 648],
    ],
    [
      [1097, -24],
      [951, 598],
      [1237, 979],
      [1394, 1040],
    ],
    [
      [1281, 283],
      [1199, 683],
      [1451, 1059],
      [1526, 1136],
    ],
    [
      [1530, -32],
      [1401, 561],
      [1599, 820],
      [1720, 858],
    ],
    [
      [1753, 327],
      [1925, 556],
      [2102, 760],
      [2089, 1012],
    ],
    [
      [1970, 279],
      [2105, 698],
      [1982, 843],
      [1835, 1006],
    ],
    [
      [2058, 361],
      [2212, 813],
      [1999, 1424],
      [1820, 1407],
    ],
    [
      [2211, 859],
      [2439, 1283],
      [2711, 1105],
      [2800, 1522],
    ],
    [
      [2446, 744],
      [2510, 1198],
      [2134, 1198],
      [2095, 1760],
    ],
  ]
  const p = [],
    data = [],
    indices = []
  for (let j = 0; j < paths.length; j++) {
    const count = j < 3 ? 4 : 2
    for (let i = 0; i < count; i++) {
      const vec = paths[j].map(([x, y]) => new T.Vector3(x + (rand() - 0.5) * i * 17, y + i * 6 * rand(), 0))
      const spline = new T.CubicBezierCurve3(...vec)
      const base = p.length / 3
      const width = i === 0 ? (j < 3 ? 3.4 : 2.0) : 0.67 + rand() * 1.0,
        param = rand() * tau
      for (let k = 0; k <= 60; k++) {
        const u = k / 60,
          v = spline.getPoint(u),
          n = spline.getTangent(u)
        const w = width * pow(max(0.0001, sin(u * PI)), 0.65) + 1.32
        const z = max(350, head(v.x, v.y)[0] + 84) + (j < 3 ? 55 : 20) + 50 * sin(u * PI)
        for (const sign of [-1, 1]) {
          p.push(...point(v.x - sign * w * n.y, v.y + sign * w * n.x, z))
          data.push(u, param, sign, (i === 0 ? 1 : -1) * (j < 3 ? 0.91 : 0.79))
        }
        if (k > 0) {
          const p0 = base + k * 2
          indices.push(p0 - 2, p0 - 1, p0, p0, p0 - 1, p0 + 1)
        }
      }
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  geo.setAttribute('coord', new T.Float32BufferAttribute(data, 4))
  geo.setIndex(indices)
  const m = new T.ShaderMaterial({
    uniforms: { clockRad: uniforms.clockRad, wind: uniforms.wind },
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    vertexShader: `
      attribute vec4 coord;
      varying vec4 strand;
      uniform float clockRad,wind;
      void main(){
        vec3 q=position;
        float u=coord.x,r=clockRad,v=coord.y;
        float breath=sin(r*2.-.35)+.19*sin(r*4.-.4);
        q.x+=5.*sin(r+.23)+3.*sin(2.*r);
        q.y+=9.7*breath+sin(r-.9)*3.5;
        float wave=wind+20.*sin(2.*r-u*2.+v)+8.*sin(3.*r-5.*u+v);
        q.x+=wave*u;
        q.y+=.43*wave*u;
        q.z+=12.*breath+u*17.*cos(2.*r+v-u*4.);
        strand=coord;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(q,1.);
      }`,
    fragmentShader: `
      varying vec4 strand;
      uniform float clockRad;
      void main(){
        float light=smoothstep(.35,.95,sin(strand.x*7.-clockRad+strand.y));
        float rim=smoothstep(.1,1.,strand.z);
        vec3 base=strand.w<0.?vec3(.95,.87,.85):vec3(.137,.086,.084);
        vec3 col=mix(base,vec3(.96,.83,.73),rim*(.36+.58*light));
        float a=exp(-strand.z*strand.z*4.1)*pow(max(.0,sin(strand.x*3.14159)),.53);
        gl_FragColor=vec4(col,a*abs(strand.w)*(strand.w<0.?.35:.68));
      }`,
  })
  m.forceSinglePass = true
  return new T.Mesh(geo, m)
}
