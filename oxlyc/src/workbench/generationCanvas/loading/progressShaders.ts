// Ten visual effects supplied in progress-tool.html; parameters are driven by real loading.
export const GLSL_VS = `#version 300 es
void main(){
  vec2 pts[3] = vec2[3](vec2(-1.0,-1.0), vec2(3.0,-1.0), vec2(-1.0,3.0));
  gl_Position = vec4(pts[gl_VertexID], 0.0, 1.0);
}`;
export const GLSL_FS = `#version 300 es
precision highp float;
uniform vec2 uSize;
uniform float uStyle;
uniform float uProgress;
uniform float uAlive;
uniform float uWarp;
uniform float uScale;
uniform float uAmount;
uniform float uLag;
uniform float uEcho;
uniform float uBloom;
uniform float uJitter;
uniform float uGrain;
uniform float uFrontIn;
uniform float uFrontOut;
uniform float uFeather;
uniform float uChurn;
uniform float uRipple;
uniform float uFalloff;
uniform float uTrails;
uniform float uTrailGlow;
uniform float uHaze;
uniform float uVignette;
uniform float uPulse;
uniform float uPulseRate;
uniform float uStagger;
uniform float uCellSize;
uniform float uFill;
uniform float uDensity;
uniform float uTurbulence;
uniform float uSparkle;
uniform vec3 uBackground;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform vec3 uColor4;
uniform vec3 uColor5;
uniform vec3 uColor6;
uniform vec3 uColor7;
out vec4 fragColor;

float h21(vec2 p0){
  vec2 p = fract(p0 * vec2(123.34, 345.45));
  p = p + vec2(dot(p, p + vec2(34.345, 34.345)));
  return fract(p.x * p.y);
}
float vn(vec2 p0){
  vec2 i = floor(p0);
  vec2 f = fract(p0);
  vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), w.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), w.x),
    w.y);
}
float fbm(vec2 p0){
  float v = 0.0; float a = 0.5; vec2 p = p0;
  for (int i = 0; i < 4; i++){ v += a * vn(p); p = p * 2.03 + vec2(11.7, 11.7); a *= 0.5; }
  return v;
}
float sstep(float e0, float e1, float x){
  float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}
float wavef(int sid, float y, float tt, float amp){
  if (sid == 1) {
    float slosh = sin(y * 3.0 * uRipple + tt * 0.50 * uChurn) * 0.95;
    slosh += (y - 0.5) * sin(tt * 0.38 * uChurn) * 1.30;
    return slosh * amp;
  }
  if (sid == 3) {
    float env = sin(y * 3.14159);
    float w = sin(y * 24.0 * uRipple + tt * 1.70 * uChurn) * 0.70 + sin(y * 11.0 * uRipple - tt * 0.95 * uChurn) * 0.45;
    return w * env * env * amp;
  }
  if (sid == 5) {
    float q = floor(y * uScale);
    float s1 = sin(q * 2.10 * uRipple + tt * 1.50 * uChurn);
    float s2 = sin(q * 0.90 * uRipple - tt * 0.85 * uChurn);
    return (s1 * 0.72 + s2 * 0.34) * amp;
  }
  float w = sin(y * 19.0 * uRipple + tt * 1.55 * uChurn) * 0.55
          + sin(y * 31.0 * uRipple - tt * 1.05 * uChurn + 1.3) * 0.24
          + sin(y * 8.5 * uRipple + tt * 0.62 * uChurn) * 0.46;
  w += (fbm(vec2(y * 2.6 * uRipple, tt * 0.42 * uChurn)) - 0.5) * 1.15;
  return w * amp;
}
vec3 mfp_liquid(int sid, vec2 p, vec2 uv, float asp, float t, float uP, float uA){
  float amp = uAmount * uA;
  float ex = mix(uFrontIn, asp + uFrontOut, uP);
  float off = wavef(sid, uv.y, t, amp);
  float d = p.x - (ex + off);
  float px = 1.6 * uFeather / uSize.y;
  float inside = 1.0 - smoothstep(-px, px, d);
  float dl = max(0.0, -d);
  float prot = clamp(off / max(amp, 0.0001) * 0.5 + 0.5, 0.0, 1.0);
  float lum = uBloom;
  vec3 col = uColor1;
  col = mix(col, uColor2, exp(-dl * 2.1 * uFalloff));
  col = mix(col, uColor3, exp(-dl * 5.2 * uFalloff) * 0.9);
  col = mix(col, uColor4, exp(-dl * 9.0 * uFalloff) * (0.72 + 0.28 * prot) * lum);
  col = mix(col, uColor5, exp(-dl * 17.0 * uFalloff) * (0.55 + 0.45 * prot) * lum);
  for (int k = 1; k < 7; k++){
    if (k > int(uTrails + 0.5)) break;
    float fk = float(k);
    float ok = wavef(sid, uv.y, t - fk * uLag, amp * (1.0 + fk * 0.22));
    float dk = p.x - (ex + ok - fk * (uEcho + 0.030 * uA));
    col += uColor6 * exp(-abs(dk) * max(0.5, 15.0 - fk * 3.2) * uFalloff) * (0.34 / fk) * uTrailGlow;
    col += uColor7 * exp(-abs(dk) * max(0.5, 40.0 - fk * 7.0) * uFalloff) * (0.16 / fk) * lum * uTrailGlow;
  }
  float hz = fbm(vec2(p.x * 1.6 - t * 0.06 * uA * uChurn, uv.y * 1.9 + t * 0.05 * uA * uChurn));
  col *= mix(1.0, 0.86 + 0.28 * hz, uHaze);
  float vig = smoothstep(0.0, 0.42, uv.y) * sstep(1.0, 0.58, uv.y);
  col *= mix(1.0, mix(0.78, 1.06, vig), uVignette);
  return mix(uBackground, col, inside);
}
vec3 mfp_hex(vec2 p, vec2 uv, float asp, float t, float uP, float uA){
  float sc = uScale;
  vec2 q = vec2(p.x * sc, uv.y * sc * 1.15);
  q.x += mod(floor(q.y), 2.0) * 0.5;
  vec2 ci = floor(q);
  vec2 cf = fract(q) - vec2(0.5);
  float cell = max(abs(cf.x) * 1.15 + abs(cf.y) * 0.66, abs(cf.y) * 1.32);
  float body = 1.0 - smoothstep(0.46 - 0.04 * uFeather, 0.46 + 0.04 * uFeather, cell / uCellSize);
  float inner = 1.0 - smoothstep(0.35 - 0.05 * uFeather, 0.35 + 0.05 * uFeather, cell / uCellSize);
  float cx = (ci.x + 0.5) / sc;
  float front = mix(uFrontIn, asp + uFrontOut, uP);
  float lit = sstep(0.0, 0.12, front - cx - (h21(ci) - 0.5) * uStagger);
  float puls = (1.0 - uPulse) + uPulse * sin(t * uPulseRate * uA * uChurn + h21(ci) * 30.0);
  vec3 col = uBackground;
  col += uColor1 * body * 0.85;
  col += uColor3 * body * lit * puls;
  col += uColor2 * inner * lit * 0.45;
  return col;
}
vec3 mfp_smoke(vec2 p, vec2 uv, float asp, float t, float uP, float uA){
  float front = mix(uFrontIn, asp + uFrontOut, uP);
  vec2 w = vec2(p.x * uScale - t * 0.12 * uA * uChurn, uv.y * 2.00 + t * 0.05 * uA * uChurn);
  float n = fbm(w + vec2(fbm(w * 1.70) * 1.60 * uTurbulence));
  float dens = sstep(0.62, 0.05, (p.x - front) * 1.40 * uDensity + (0.5 - n) * 1.50 * uTurbulence);
  vec3 col = uBackground;
  col += uColor1 * dens;
  col += uColor2 * pow(dens, 2.20) * 0.80;
  col += uColor3 * pow(dens, 7.00) * 0.65;
  return col;
}
vec3 mfp_drops(vec2 p, vec2 uv, float asp, float t, float uP, float uA){
  float front = mix(uFrontIn, asp + uFrontOut, uP);
  float grade = sstep(front + 0.34, front - 0.30, p.x);
  float g = uScale;
  vec2 cell = floor(vec2(p.x, uv.y) * g);
  vec2 cf = fract(vec2(p.x, uv.y) * g) - vec2(0.5);
  float rnd = h21(cell);
  float rnd2 = h21(cell + vec2(13.0, 13.0));
  float jit = uA * uJitter;
  vec2 off = vec2(sin(t * 4.0 * uChurn + rnd * 40.0), cos(t * 3.1 * uChurn + rnd2 * 40.0)) * jit;
  float on = step(1.0 - grade * uFill, rnd);
  float rad = (0.16 + 0.26 * grade) * uCellSize;
  float disc = 1.0 - sstep(rad - 0.12 * uFeather, rad + 0.04 * uFeather, length(cf - off));
  vec3 col = uBackground;
  col += uColor1 * grade * 0.55;
  col += mix(uColor2, uColor3, grade) * disc * on;
  return col;
}
vec3 mfp_threads(vec2 p, vec2 uv, float asp, float t, float uP, float uA){
  float n = uScale;
  float ti = floor(uv.y * n);
  float tf = fract(uv.y * n) - 0.5;
  float strand = 1.0 - smoothstep(0.18 * uCellSize, 0.42 * uCellSize, abs(tf));
  float len = mix(uFrontIn, asp + uFrontOut, uP)
            + (h21(vec2(ti, 5.0)) - 0.5) * uStagger
            + sin(t * 2.20 * uChurn + ti * 0.70) * 0.055 * uA;
  float d = p.x - len;
  float px = 1.6 * uFeather / uSize.y;
  float on = 1.0 - smoothstep(-px * 2.0, px * 2.0, d);
  float dd = max(0.0, -d);
  vec3 col = uBackground;
  col += uColor1 * on * strand;
  col += uColor2 * exp(-dd * 3.00 * uFalloff) * on * strand;
  col += uColor3 * exp(-dd * 14.0 * uFalloff) * on * strand;
  return col;
}
vec3 mfp_diamond(vec2 p, vec2 uv, float asp, float t, float uP, float uA){
  float sc = uScale;
  vec2 q = vec2((p.x + uv.y) * 0.7071, (uv.y - p.x) * 0.7071) * sc;
  vec2 ci = floor(q);
  vec2 cf = fract(q) - vec2(0.5);
  float dia = abs(cf.x) + abs(cf.y);
  float cxw = (ci.x - ci.y) * 0.7071 / sc;
  float front = mix(uFrontIn, asp + uFrontOut, uP);
  float rnd = h21(ci);
  float appear = sstep(0.02, 0.14, front - cxw - (rnd - 0.5) * uStagger);
  float size = mix(0.06, 0.44, appear) * uCellSize;
  float tile = 1.0 - sstep(size - 0.05 * uFeather, size + 0.02 * uFeather, dia);
  float puls = (1.0 - uPulse) + uPulse * sin(t * uPulseRate * uA * uChurn + rnd * 30.0);
  vec3 col = uBackground;
  col += uColor1 * sstep(front + 0.10, front - 0.20, p.x);
  vec3 tint = mix(uColor2, uColor3, rnd);
  col += tint * tile * appear * puls;
  float rim = (1.0 - smoothstep(0.0, 0.06 * uFeather, abs(dia - size))) * appear;
  col += uColor4 * rim * 0.40;
  return col;
}
vec3 mfp_grain(vec2 p, vec2 uv, float asp, float t, float uP, float uA){
  float front = mix(uFrontIn, asp + uFrontOut, uP);
  float grade = sstep(front + 0.30, front - 0.35, p.x);
  float g = uScale;
  vec2 cell = floor(vec2(p.x, uv.y) * g);
  float rnd = h21(cell);
  float rnd2 = h21(cell + vec2(9.0, 9.0));
  float flick = h21(cell + vec2(floor(t * 7.0 * uA * uChurn) * 3.0));
  float on = step(1.0 - grade * uFill, rnd * 0.85 + flick * 0.15);
  vec3 tint = mix(uColor1, uColor2, rnd2);
  vec3 col = uBackground + tint * on * (0.30 + 0.70 * grade);
  col += uColor3 * on * step(1.0 - 0.015 * uSparkle, rnd2) * grade * 0.85;
  return col;
}
void main(){
  vec2 res = max(uSize, vec2(1.0, 1.0));
  vec2 uv01 = vec2(gl_FragCoord.x / res.x, 1.0 - gl_FragCoord.y / res.y);
  vec2 fc = floor(vec2(uv01.x, 1.0 - uv01.y) * res) + vec2(0.5, 0.5);
  vec2 uv = fc / res;
  float asp = res.x / res.y;
  vec2 p = vec2(uv.x * asp, uv.y);

  float uP = clamp(uProgress * 0.01, 0.0, 1.0);
  float uA = clamp(uAlive, 0.0, 1.0);
  float t = uWarp;
  int sid = int(uStyle + 0.5);

  vec3 col;
  if (sid == 0)      col = mfp_hex(p, uv, asp, t, uP, uA);
  else if (sid == 2) col = mfp_smoke(p, uv, asp, t, uP, uA);
  else if (sid == 4) col = mfp_drops(p, uv, asp, t, uP, uA);
  else if (sid == 6) col = mfp_threads(p, uv, asp, t, uP, uA);
  else if (sid == 7) col = mfp_diamond(p, uv, asp, t, uP, uA);
  else if (sid == 8) col = mfp_grain(p, uv, asp, t, uP, uA);
  else               col = mfp_liquid(sid, p, uv, asp, t, uP, uA);

  col += vec3(h21(fc) - 0.5) * uGrain;
  fragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;
