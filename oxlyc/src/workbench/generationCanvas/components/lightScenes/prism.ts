import type { LightPointer, LightRenderer } from './types'
import { createLightResources, easeInteraction } from './webgl'

/** Each single-pass shader uses normalized upper-left coordinates, matching the stage. */
const prismBase = `#version 300 es
precision highp float;
uniform vec2 res,mouse;
uniform float t,pressure,follow;
out vec4 outColor;
vec2 relativeToPointer(vec2 uv){return (uv-mouse)*vec2(res.x/res.y,1.);}
float sq(float x){ return x*x; }
float sat(float x){return clamp(x,0.,1.);}
float hash(vec2 p){
  vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  p3+=dot(p3,p3.yzx+33.33);
  return fract((p3.x+p3.y)*p3.z);
}
float hash1(float f){return hash(vec2(f,1.73));}
float wave(float a){
  float f=fract(a);
  return mix(hash1(floor(a)),hash1(floor(a)+1.),f*f*(3.-2.*f));
}
float noise(vec2 p){
  vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
mat2 rot(float r){return mat2(cos(r),sin(r),-sin(r),cos(r));}
float clouds(vec2 p){
  float s=0.;float amp=.51;
  for(int i=0;i<5;i++){s+=noise(p)*amp;p=rot(.52)*p*2.03+11.9;amp*=.49;}
  return s;
}
float pinpoints(vec2 uv,float n,float size,float threshold){
  vec2 f=uv*n;
  vec2 i=floor(f);
  float k=hash(i);
  vec2 r=fract(f)-.12-.76*vec2(hash(i+73.9),hash(i+vec2(181.32,2.)));
  float r2=dot(r,r);
  float w=max(n/res.y*.52,size*(.3+.7*k));
  return clamp(res.y/640.,.33,1.)*smoothstep(threshold,1.,k)*(.61+.39*sin(t*(.33+k)+k*1371.))*(exp(-r2/sq(w))+.075*exp(-r2/sq(w*4.)));
}
`
const paintings = {
  1: `
// Many thin luminous sheets, each with a different phase and angle to the eye.
vec3 paint(vec2 uv,vec2 plane){
  float T=t*.30;
  vec2 v=uv-(mouse-.5)*vec2(.083,.10);
  float x=v.x,y=v.y;
  // Pull a section of the curtain toward the pointer without moving the stars.
  vec2 delta=relativeToPointer(uv);
  float draw=follow*exp(-sq(delta.x/.32));
  float halo=draw*exp(-sq(delta.y/.18));
  float h=clouds(plane*3.-vec2(T*.11,0.));
  vec3 back=vec3(.009,.017,.050)+vec3(.011,.035,.076)*h;
  back+=mix(vec3(.0,.12,.15),vec3(.095,.027,.20),uv.x)*(.4+h)*exp(-sq((y-.34)/.42));
  back+=vec3(.025,.045,.095)*smoothstep(.48,1.,h);
  vec3 col=vec3(0.);
  float drift=.07*sin(T*.53);
  for(int i=0;i<19;i++){
    float a=float(i)/18.;
    float depth=a-.5;
    float u=x+.055*depth+.033*sin(T*.74+depth)+drift;
    float lift=.39+.135*sin(u*6.95-1.28+T*.47)+.067*sin(12.*u+T*.58+.84);
    lift+=.048*sin(u*3.8+T*.24+3.)+.036*sin(u*17.+T*.65+2.4);
    lift+=depth*(.19+.17*sin(u*6.7+2.9+T*.37))+.031*sin(depth*6.3+10.5*u+T*.37);
    lift+=.036*(wave(u*10.+T*.59+2.5*a)-.5);
    lift=mix(lift,mouse.y+.068+.16*depth,draw*(.59+.10*pressure));
    float dist=y-lift;
    float s=1.0+dist*.72;
    float u2=(x-.52)*s+.52+drift+a*.043-.035*dist+T*.042;
    float rays=.22+.50*wave(65.*u2)+.25*wave(160.*u2+T*.64)+.16*wave(370.*u2);
    float brightness=(.62+.60*wave(u2*12.-T*.59))*(.9+.24*cos(9.*u+8.*a));
    float fade=exp(-max(0.,-dist)*(6.5-2.6*wave(u2*12.+T*.46)+depth));
    float light=fade*(1.-smoothstep(-.009,.031,dist))*rays*rays;
    float shell=exp(-abs(dist)*32.)*.53+.075*exp(-abs(dist)*5.);
    float hue=smoothstep(.0,.98,u-.045+depth*.48+dist*.38+.08*sin(T*.46));
    vec3 dye=mix(vec3(.02,.92,.52),vec3(.00,.60,.92),smoothstep(.00,.52,hue));
    dye=mix(dye,vec3(.20,.18,1.12),smoothstep(.38,.68,hue));
    dye=mix(dye,vec3(.77,.22,1.07),smoothstep(.63,1.,hue));
    dye=mix(dye,vec3(.10,.24,.99),sat(-dist*1.63));
    col+=dye*(light+shell)*brightness*(.037+.18*pow(1.-abs(2.*a-1.),3.));
  }
  float stars=pinpoints(plane,76.,.052,.55)+pinpoints(plane+.37,28.,.027,.69);
  col+=vec3(.90,.97,1.12)*stars*.86;
  col+=vec3(.015,.065,.105)*exp(-sq((y-.5)/.23));
  vec3 glow=mix(vec3(.08,.74,.65),vec3(.47,.28,.92),uv.x);
  return back+col+glow*halo*.35;
}
`,
  3: `
float fold(vec2 z,float T){
  z.x+=.12*sin(z.y*3.9+T)+.23*sin(z.x*3.-z.y*1.6-T*.46);
  z.y+=.13*sin(z.x*4.7-T*.56)+.105*cos(z.x*2.77+z.y*1.93+T);
  return z.y+.12*sin(z.x*2.3+z.y*2.1+T*.8)+.048*sin(z.x*4.8-z.y*3.1+T*.52);
}
vec3 paint(vec2 uv,vec2 p){
  float T=.29*t;
  vec2 delta=relativeToPointer(uv);
  float pull=follow*exp(-dot(delta,delta)*10.);
  vec2 z=rot(.86+.24*(mouse.x-.5))*(p-.28*(mouse-.5)-.67*delta*pull);
  z.y+=.038*pull;
  float b=fold(z,T);
  float c=fold(z+vec2(.71,-.25),T+.08);
  float k=.31*sin(b*8.3+T*.32)+.27*sin(6.8*c-T*.88)+.21*sin(19.1*b+c*4.6+T*.75);
  float l=.5+.5*sin(c*8.4+3.6*b+T*.32);
  float f=b*15.+.79*sin(c*9.)+1.3*sin(b*9.5+T*.39)+T*.34;
  float a=.5+.5*sin(f+.46*sin(f-1.)+.27*sin(z.x*3.8+T));
  vec3 col=mix(vec3(.083,.020,.060),vec3(.74,.28,.39),pow(a,1.5));
  float ridge=pow(a,8.);
  col+=vec3(.74,.49,.505)*ridge*(.39+.57*l);
  col+=vec3(.32,.15,.185)*pow(1.-l,4.);
  col*=.69+.62*k+.42*sin(.8+c*6.1-T*.46);
  col+=vec3(.18,.07,.079)*pow(.5+.5*sin(37.*b+k*2.8),3.);
  col*=.88+.17*noise(vec2(b*940.,z.x*5.))+pull*(.24+pressure*.12);
  col+=vec3(.16,.062,.085)*pull;
  return col;
}`,
  7: `
float oil(vec2 p,float T){
  vec2 z=p;
  for (int i=1;i<=5;i++){
    float j=float(i);
    z+=.74/j*cos(z.yx*1.34*j+vec2(1.42*j+T*.81,2.03*j-T*.51)+.4*cos(z.xy*.03));
  }
  return z.x*.49+z.y*.65;
}
vec3 paint(vec2 uv,vec2 p){
  float T=t*.245;
  vec2 delta=relativeToPointer(uv);
  float stir=follow*exp(-dot(delta,delta)*9.);
  vec2 bend=(rot(stir*(1.16+pressure*.45))*delta-delta);
  vec2 z=(p+bend)*1.31-.22*(mouse-.5)+vec2(.28,.17);
  float f=oil(z,T);
  float g=.39*sin(f*5.+T)+f*.93;
  vec3 foil=.58+.42*cos(vec3(0.,1.89,4.19)+g*5.11+T);
  vec3 glaze=vec3(.59,.47,.91)+.40*cos(vec3(2.,.68,3.51)+f*6.0);
  float rim=pow(.5+.5*cos(f*9.+T),9.);
  vec3 col=mix(foil,glaze,.43)*(.68+.35*sin(f*6.-.63+T));
  col+=vec3(.47,.48,.40)*rim+vec3(.03,.01,.095);
  col+=.2*pow(.5+.5*cos(22.*g),5.)*foil;
  return col;
}`,
  8: `
vec3 paint(vec2 uv,vec2 plane){
  vec3 col=vec3(.012,.019,.045)+vec3(.035,.066,.13)*exp(-abs(plane.y)*4.);
  float T=t*.60, x=uv.x;
  float span=exp(-sq((x-mouse.x)*4.7));
  float focus=span*(.22+follow*(.22+1.2*abs(mouse.y-.5)+pressure*.33));
  float line=max(.00065,.84/res.y);
  for (int i=0;i<56;i++){
    float k=float(i)/55.;
    float u=x*6.65+1.67*k+.72*sin(T*.42);
    float f=.468+.136*sin(u+T*.63)+.143*cos(x*4.48+4.36*k+T*.42);
    f+=.048*sin(x*9.57+4.3*k+T*.68)+.028*cos(u*1.86-k*5.+T*.87);
    f=mix(f,mouse.y,.60*span*follow);
    f+=.36*focus*tanh(5.*(k-.5));
    float d=abs(uv.y-f);
    vec3 c=mix(vec3(.22,.40,1.),vec3(.12,.94,1.),smoothstep(.0,.7,k));
    c=mix(c,vec3(.90,.74,1.),.42+.41*sin(x*5.13+2.9*k+T));
    c*=.41+.59*pow(.5+.5*cos(x*7.6+3.7*k-T*1.54),1.7);
    col+=c*(.87*exp(-d/line)+.055*exp(-d*86.)+.006*exp(-d*7.));
  }
  return col;
}`,
  9: `
vec3 paint(vec2 uv,vec2 p){
  float T=.20*t;
  vec2 source=vec2(.70,-.115)+(mouse-.5)*vec2(.34,.10);
  vec2 z=(uv-source)*vec2(res.x/res.y,1.);
  float r=length(z),ang=atan(z.x,z.y);
  vec2 toPointer=(mouse-source)*vec2(res.x/res.y,1.);
  float beam=atan(toPointer.x,toPointer.y);
  float a=ang-mix(-.42-.075*sin(T*.72),beam,follow*.87);
  float radius=exp(-sq(a*1.26));
  float veins=wave(ang*17.-T)*.61+.26*wave(ang*32.+T*.91)+.13*wave(ang*101.+T*1.15);
  float shaft=pow(sat(veins),2.1)*(.70+.41*sin(ang*9.1+T));
  float vapor=.34+.93*clouds(p*3.65+vec2(-T*.38,T*.20));
  float direct=exp(-sq((ang-beam)*9.))*follow;
  float light=(.09+shaft*2.75)*radius*exp(-r*1.63)*vapor;
  light+=direct*(.62+pressure*.24)*exp(-r*.91)*vapor;
  float mote=pinpoints(p+vec2(.028,-.045)*T,42.,.039,.69)+pinpoints(p+vec2(.018,-.050)*T,22.,.043,.87);
  return vec3(.021,.017,.022)+vec3(1.,.72,.417)*light+vec3(1.65,1.38,.98)*exp(-r*5.1)
    +vec3(.79,.66,.51)*mote*sat(.23+light*4.);
}`,
}

export function makePrism(gl: WebGL2RenderingContext, id: 1 | 3 | 7 | 8 | 9): LightRenderer {
  const { program, destroy } = createLightResources(gl)
  const frag =
    prismBase +
    paintings[id] +
    `
  void main(){
    vec2 uv=gl_FragCoord.xy/res;
    uv.y=1.-uv.y;
    vec2 plane=(uv-.5)*vec2(res.x/res.y,1.);
    vec3 col=paint(uv,plane);
    col*=1.-.42*dot(uv-.5,uv-.5);
    col+=.037*(hash(gl_FragCoord.xy)-.5);
    outColor=vec4(col,1.);
  }`
  try {
    const { prog, loc } = program(frag)
    let follow = 0
    return {
      draw(w, h, time, dt, p: LightPointer) {
        follow = easeInteraction(follow, p.active, dt)
        gl.viewport(0, 0, w, h)
        gl.useProgram(prog)
        gl.uniform1f(loc.t, time)
        gl.uniform2f(loc.res, w, h)
        gl.uniform2f(loc.mouse, p.x, p.y)
        gl.uniform1f(loc.follow, follow)
        gl.uniform1f(loc.pressure, p.down ? 1 : 0)
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      },
      destroy,
    }
  } catch (error) {
    destroy()
    throw error
  }
}
