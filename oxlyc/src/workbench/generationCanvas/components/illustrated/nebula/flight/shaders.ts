export const quadVertex = `out vec2 coord;
void main(){
 vec2 xy=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 coord=xy;
 gl_Position=vec4(2.*xy-1.,0.,1.);
}`

const common = `precision highp float;
precision highp sampler3D;
uniform vec3 eye;
uniform mat3 basis;
uniform vec3 lens;
uniform sampler3D shape;
const vec3 bounds=vec3(1.8,1.2,1.2);
const vec3 invBox=vec3(.27777778,.41666667,.41666667);
const vec3 cluster=vec3(-.595,.065,0.);
vec2 box(vec3 ray){
 vec3 inv=1./(ray+vec3(1.e-7));
 vec3 a=(-bounds-eye)*inv;
 vec3 b=( bounds-eye)*inv;
 vec3 lo=min(a,b),hi=max(a,b);
 return vec2(max(.0001,max(max(lo.x,lo.y),lo.z)),min(hi.z,min(hi.x,hi.y)));
}
`

export const marchFragment =
  common +
  `
in vec2 coord;
out vec4 fragment;
uniform float stride;
uniform vec3 shift;
uniform sampler3D illumination,embers,young,noiseField;
uniform float instant;
uniform vec2 sampleOffset;
uniform vec2 pixel;
vec4 noise3(vec3 v){
 return textureLod(noiseField,(v+shift)/64.,0.)-.5;
}
vec3 rotate3(vec3 p){
 return vec3(.8*p.y+.6*p.z,-.8*p.x+.36*p.y-.48*p.z,-.6*p.x-.48*p.y+.64*p.z);
}
float bell(float x){return exp(-x*x);}
float nearEdge(vec3 q){
 vec3 v=abs(q-.5);
 return 1.-smoothstep(.397,.496,max(v.z,max(v.x,v.y)));
}
// Integrate narrow ionization fronts over a ray segment. Stable even when
// a single step crosses the entire filament.
vec3 strands(float a,float b,float blur){
 vec3 center=vec3(.027,-.009,.049);
 vec3 v=vec3(1.,.81,1.18)*blur;
 vec3 l=(a-center)/v,r=(b-center)/v;
 vec3 integral=abs(l*inversesqrt(1.+l*l)-r*inversesqrt(1.+r*r));
 vec3 weight=integral/(abs(a-b)+.0001);
 if(abs(a-b)<.0004)weight=exp(-l*l)/v;
 return vec3(.0136,.0102,.0138)*weight;
}
vec3 decodeColor(vec3 v,float scale){
 vec3 x=v*v;
 return scale*x/max(vec3(.001),1.-x);
}
void main(){
 vec2 xy=(coord+pixel*sampleOffset)*2.-1.;
 vec3 ray=normalize(basis*vec3(xy*vec2(lens.x,1.)*lens.y,-1.));
 vec2 span=box(ray);
 float t=span.x;
 float previous=1.;
 float ds=.009*stride;
 float lastStep=ds;
 vec3 T=vec3(1.), sum=vec3(0.);
 float depth=0.,weight=0.;
 vec3 p0=eye;
 float bias=1.-.42*(1.-smoothstep(.25,1.1,distance(eye,cluster)));
 float phaseShift=.0035*sin(.4*instant);
 for(int i=0;i<360;i++){
   if(t>=span.y||T.r<.008)break;
   vec3 p=p0+t*ray;
   vec3 q=p*invBox+.5;
   vec4 mat=textureLod(shape,q,0.);
   vec2 offsets=(mat.xy-.375)*1.12994;
   offsets*=abs(offsets)+.21909;
   float d=min(offsets.x,offsets.y);
   float warm=step(offsets.x,offsets.y);
   float raw=56.*mat.z*mat.z;
   float grain=mat.a;
   float boundary=nearEdge(q);
   float hint=abs(d-.024);
   vec3 origin=p-cluster;
   float r=max(.025,length(origin));
   vec3 radial=origin/r;
   float mu=dot(-radial,ray);
   // Spend samples on the broken edges and on nearby dust, skip empty space.
   float nearView=smoothstep(.18,.74,t);
   float closeStep=mix(.0026,.0049,nearView);
   float farStep=mix(.017,.039,nearView);
   float offsetToFront=abs(offsets.x+.322*p.z-.209+.075*p.x);
   hint=min(hint,offsetToFront+.068);
   float target=mix(closeStep,farStep,smoothstep(.016,.204,hint));
   if(raw>1.8)target=min(target,mix(.0055,.014,nearView));
   ds=target*stride;
   if(boundary<.001||(hint>.25&&raw<.005&&r>1.18)){
     previous=d;
     t+=ds;lastStep=ds;
     continue;
   }
   vec4 lite=textureLod(illumination,q,0.);
   vec4 seed=textureLod(embers,q,0.);
   float diffuse=.045*(seed.a*seed.a)/max(.004,1.-seed.a*seed.a);
   float direct=12.*lite.r*lite.r;
   float visibleLight=pow(direct+.001,.68);
   float facing=smoothstep(.22,.92,lite.g);
   float contact=facing*facing;
   vec4 base=noise3(p*7.+grain*.41+phaseShift);
   vec4 n=noise3(rotate3(p*26.)+base.xyz*1.45);
   vec4 detail=noise3(p*72.+n.yzx*2.);
   float contrast=clamp(.65+1.7*base.z+.35*grain,.19,1.42);
   float shoulder=grain-.5+.52*base.y;
   float rough=.053*n.x+.019*detail.y;
   float detailBias=1.-smoothstep(.18,1.76,t);
   vec4 pores=vec4(0.);
   if(hint<.117||raw>1.){
     pores=noise3(rotate3(p)*149.+1.37*detail.zxw+2.75*n.xyz);
     rough+=.011*pores.y;
     if(t<1.)rough+=.0055*detailBias*noise3(p*344.+1.6*pores.xyz).z;
   }
   d+=rough*contrast;
   float width=.00125+.0013*grain+.185*lastStep+.00084*min(1.,t);
   vec3 filament=strands(previous,d,width);
   previous=d;
   float crystal=clamp(.55+1.1*n.z+.84*detail.x+1.5*base.w,0.,1.);
   float braid=filament.x+mix(filament.y,filament.z,crystal)*.61;
   float mottled=clamp(1.+1.25*n.y+1.4*detail.y+.9*pores.z,.15,2.4);
   float rim=bell((d-.047)/.034);
   float halo=bell((d-.112)/.10);
   float sunlit=.085+contact*1.3;
   float broken=clamp(.55+shoulder*1.57+n.w*.79,.10,1.39);
   float slope=smoothstep(.274,.948,p.y-.35*p.x+base.x*.17);
   vec3 pigment=mix(mix(vec3(.166,.309,.401),vec3(.904,.141,.299),slope),vec3(.094,.368,.402),smoothstep(-.17,.45,p.x));
   vec3 gold=mix(vec3(1.,.155,.059),vec3(1.,.42,.114),clamp(grain+.79*base.z,0.,1.));
   pigment=mix(pigment,gold*vec3(1.,.865,.75),warm);
   float folds=(braid*12.3*mottled+rim*1.14+halo*.25)*sunlit*mix(.68,1.45,warm);
   vec3 wall=pigment*folds*broken*(visibleLight+.026);
   wall+=vec3(1.,.78,.53)*braid*visibleLight*1.45*broken*contact;
   float phase=.107+.972/(pow(1.24-.98*mu,1.5)+.071);
   float wash=mix(phase*.19,min(1.38,phase*1.12),smoothstep(.12,.72,r));
   float gap=.21+.79*smoothstep(.136,.677,r);
   float haze=bell((r-.51-shoulder*.29)/.49)*smoothstep(-.025,.236,d);
   float veil=bell((r-.607-.47*shoulder-rough)/.036);
   float air=(.078*haze*gap+.176*halo+.28*haze*veil)*(.21+broken*1.24);
   vec3 cool=mix(vec3(.049,.25,.59),vec3(.212,.126,.65),slope);
   float holes=smoothstep(.08,.87,grain+.72*base.x);
   float wave=d-(.138+.35*shoulder)-.055*n.g;
   float wind=(.23*bell(wave/.043)+.22*bell(wave/.012))*smoothstep(.01,.19,d);
   vec3 sky=cool*air*(.102+1.62*holes);
   vec3 shroud=mix(cool,vec3(.71,.54,.36),mix(.08,.78,warm))*wind*(.19+grain)*(.63+facing);
   vec3 blue=(sky+shroud)*visibleLight+(.16*sky+.47*shroud)+diffuse*(.038*gap+halo*.77+rim*.23+air)*(.34+holes);
   blue+=vec3(.013,.02,.037)*gap*direct*bell((r-.354-shoulder*.16)/.357)*(.18+grain)*(.16+holes);
   float bank=smoothstep(.07,.37,p.z)*warm;
   float embersGlow=.019+1.12*braid+rim*.41+halo*.16+air*.18+smoothstep(.32,1.24,p.x)*(.086+braid*2.9+halo*.24);
   // Embedded stars light both the gas and the foreground grains.
   float graininess=clamp(.25+grain+base.z*1.28+.73*n.z+.43*detail.x,.04,1.45);
   float dust=mix(raw,mix(11.,27.,warm)*(.31+1.42*grain)*smoothstep(-.048,.042,-d)*boundary,.67*(1.-smoothstep(.04,.23,abs(d))));
   dust*=max(.08,1.+1.65*n.z+detail.z*1.18);
   vec3 reflection=vec3(0.);
   float frost=0.;
   if(dust>.005||hint<.095){
     vec3 shear=rotate3(radial)*27.+7.3*p+2.87*base.yzx+1.32*n.xyz+.73*detail.xyz;
     vec4 striation=noise3(shear);
     vec4 fib=noise3(rotate3(shear)*2.31+3.2*striation.zyx+.79*detail.xwy+.5*pores.yzx);
     float trace=abs(striation.x+.34*fib.y+.17*pores.z);
     frost=bell(trace/.042);
     float threads=clamp(.14+1.45*pow(clamp(.55+2.5*striation.z+1.15*fib.z,0.,1.),2.)+1.42*frost,.11,2.8);
     dust*=mix(1.,threads,bank);
     float glints=.15+1.1*frost+.44*fib.w;
     float perforation=smoothstep(.12,.8,grain*.91+base.z+n.w*.65+detail.z*.59+.38*pores.g);
     float illuminationGate=mix(1.,.05+.81*lite.w+.28*facing,bank*(1.-smoothstep(.04,.36,d)));
     vec3 grains=vec3(.54,.337,.254)*dust*(.07+grain*.78)*graininess*graininess*mottled*(.54+1.24*perforation);
     grains*=mix(1.,.65+glints,bank)*illuminationGate;
     float shadow=smoothstep(.17,.39,p.y)*smoothstep(.05,.32,p.z);
     reflection=grains*(direct*mix(.28,.029,shadow)+(.114+diffuse)*clamp(phase,.51,1.41));
     reflection+=vec3(1.,.51,.23)*bank*(.59*filament.y+.22*filament.x)*mottled*(.08+.91*perforation)*(.6+glints)*(.3+graininess)*(.45+facing)*(.27*direct+.053+diffuse);
   }
   vec3 lamps=decodeColor(seed.rgb,.06)*(embersGlow+dust*.11)*(1.+2.65*smoothstep(.36,.8,p.y));
   vec3 stars=decodeColor(textureLod(young,q,0.).rgb,.02);
   lamps+=stars*(.051+air*2.45+halo*.94+rim*.4+vec3(.79,.54,.47)*dust*(.21+.68*grain)*graininess+mix(pigment,vec3(.69),.32)*mottled*braid*3.4);
   float level=offsets.x+.322*p.z-.209+.075*p.x-.127*shoulder+rough*.94;
   float reach=smoothstep(-.62,-.13,p.x)*smoothstep(-.18,.0,p.y)*bell((p.z+.103)/.387)*smoothstep(.03,.182,offsets.x);
   vec3 plume=mix(vec3(.91,.604,.364),vec3(.098,.469,.566),smoothstep(.071,.43,offsets.x))*reach*(.14+broken)*(.37+facing);
   plume*=(.45*bell(level/.049)+.95*bell(level/.016)*mottled)*(.32+1.03*wash);
   vec3 emissivity=wall+blue*wash+lamps+reflection+plume;
   float stepLen=.5*(ds+lastStep);
   vec3 tau=(vec3(.78,1.,1.32)*dust+vec3(.51*rim+.77*filament.x+.15*air))*boundary*stepLen;
   vec3 increment=T*emissivity*boundary*stepLen*exp(-tau*.5);
   sum+=increment;
   float w=dot(increment,vec3(.27,.55,.18));
   depth+=t*w;
   weight+=w;
   T*=exp(-tau);
   t+=ds;
   lastStep=ds;
 }
 vec3 hdr=(sum+T*vec3(.001,.0015,.0039))*bias;
 vec3 film=pow(max(vec3(0.),hdr*.847),vec3(1.447));
 vec3 mapped=sqrt(film/(.685+film));
 float lum=dot(mapped,vec3(.2126,.7152,.0722));
 vec3 rgb=mix(vec3(lum),mapped,.92);
 float dist=weight>.005?depth/weight:max(1.,length(eye));
 fragment=vec4(rgb+vec3(.004,.006,.012),clamp(dist*.16,.001,1.));
}`

export const resolveFragment = `precision highp float;
in vec2 coord;
out vec4 fragment;
uniform sampler2D rays,history;
uniform vec2 pixel;
uniform vec2 sampleOffset;
uniform mat4 lastVP;
uniform mat3 basis;
uniform vec3 eye;
uniform vec3 lens;
uniform float temporal;
void main(){
 vec2 uv=coord-sampleOffset*pixel;
 vec4 raw=texture(rays,uv);
 vec3 a=texture(rays,uv+vec2(pixel.x,0.)).rgb;
 vec3 b=texture(rays,uv-vec2(pixel.x,0.)).rgb;
 vec3 c=texture(rays,uv+vec2(0.,pixel.y)).rgb;
 vec3 d=texture(rays,uv-vec2(0.,pixel.y)).rgb;
 vec3 lo=min(raw.rgb,min(min(a,b),min(c,d)));
 vec3 hi=max(raw.rgb,max(max(a,b),max(c,d)));
 vec3 mean=(a+b+c+d)*.25;
 vec3 dir=normalize(basis*vec3((coord*2.-1.)*vec2(lens.x,1.)*lens.y,-1.));
 vec4 prev=lastVP*vec4(eye+dir*raw.a*6.25,1.);
 vec2 old=prev.xy/max(.001,prev.w)*.5+.5;
 vec3 prior=texture(history,old).rgb;
 float inside=step(.0,min(old.x,old.y))*step(max(old.x,old.y),1.)*step(.001,prev.w);
 float reuse=temporal*inside*(1.-smoothstep(.025,.22,distance(prior,raw.rgb)));
 vec3 sharp=raw.rgb+clamp((raw.rgb-mean)*.41,vec3(-.04),vec3(.055));
 vec3 rgb=mix(sharp,clamp(prior,lo-.012,hi+.012),reuse);
 fragment=vec4(rgb,1.);
}`

export const displayFragment = `precision highp float;
in vec2 coord;
out vec4 frag;
uniform sampler2D image;
uniform vec2 pixel;
void main(){
 vec3 rgb=texture(image,coord).rgb;
 vec2 p=pixel*1.08;
 vec3 narrow=texture(image,coord+p).rgb+texture(image,coord-p).rgb+
         texture(image,coord+vec2(p.x,-p.y)).rgb+texture(image,coord+vec2(-p.x,p.y)).rgb;
 p=pixel*5.8;
 vec3 wide=texture(image,coord+vec2(p.x,0.)).rgb+texture(image,coord-vec2(p.x,0.)).rgb+
         texture(image,coord+vec2(0.,p.y)).rgb+texture(image,coord-vec2(0.,p.y)).rgb;
 vec3 detail=(rgb-narrow*.25)*.55+(rgb-wide*.25)*.205;
 vec3 x=rgb+clamp(detail,vec3(-.062),vec3(.074));
 float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 frag=vec4(x*(1.-.085*dot(coord-.5,coord-.5))+.003*noise,1.);
}`

export const starsVertex =
  common +
  `
in vec3 position;
in vec4 tint;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
out vec3 glow;
out float size;
out float kind;
void main(){
 vec3 toStar=position-eye;
 float dist=length(toStar);
 vec3 ray=toStar/max(.0001,dist);
 vec4 clip=projectionMatrix*modelViewMatrix*vec4(position,1.);
 kind=float(gl_VertexID<17);
 gl_Position=clip;
 glow=vec3(0.);
 size=1.;
 gl_PointSize=1.;
 if(clip.w<.014||max(abs(clip.x),abs(clip.y))>clip.w*(1.03+kind*.65))return;
 vec2 segment=box(ray);
 float end=min(segment.y,dist);
 float tau=0.;
 float steps=gl_VertexID<17?108.:22.;
 if(end>segment.x){
   float dt=(end-segment.x)/steps;
   for(int i=0;i<108;i++){
     if(float(i)>=steps||tau>7.)break;
     vec3 q=(eye+ray*(segment.x+(float(i)+.5)*dt))*invBox+.5;
     float d=textureLod(shape,q,0.).b;
     tau+=d*d*56.*dt;
   }
 }
 float k=tint.a;
 float ratio=clamp(2.5/dist,.68,4.);
 float px=clamp(lens.z/920.,.65,2.);
 float scale=clamp(.30/sqrt(dist*.23+.009),.38,2.42);
 size=mix((1.5+17.*k)*max(1.,sqrt(ratio)),(50.+106.*k)*sqrt(ratio),kind);
 float appear=smoothstep(.04,.23,dist);
 glow=tint.rgb*exp(-vec3(.72,.91,1.21)*tau)*appear;
 glow*=mix((.19+k*3.4)*max(.71,1.18*scale),.36+sqrt(k)*.82,kind);
 gl_PointSize=clamp(size*px,1.,420.);
}`

export const starsFragment = `precision highp float;
in vec3 glow;
in float kind;
in float size;
out vec4 outColor;
void main(){
 vec2 pos=gl_PointCoord*2.-1.;
 float r=length(pos);
 float a=exp(-r*r*4.7);
 if(kind>.5){
   vec2 u=abs(mat2(.707,.707,-.707,.707)*pos);
   float spike=exp(-235.*min(u.x,u.y))*(1.-min(1.,r));
   a=(2.15*exp(-r*r*1470.)+.52*exp(-15.*r)+.123*exp(-3.*r)+.142*spike)*(1.-smoothstep(.6,1.,r));
 }
 outColor=vec4(a*glow,1.);
}`
