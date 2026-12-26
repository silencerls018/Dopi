const common = `precision highp float;
precision highp sampler2DArray;
uniform sampler2DArray field;
uniform vec3 eye;
uniform mat3 basis;
uniform vec3 lens;
uniform float time;
vec2 project(vec3 p){
 return vec2(.5)+p.xy*vec2(.73625654,-1.30890052)/(2.6-p.z);
}
`
export const volumeVertex = `out vec2 xy;
void main(){
 xy=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.;
 gl_Position=vec4(xy,0.,1.);
}`
export const volumeFragment =
  common +
  `
in vec2 xy;
out vec4 result;
void main(){
 vec3 dir=basis*vec3(xy*vec2(lens.x,1.)*lens.y,-1.);
 vec3 delta=dir*(-.125/dir.z);
 vec3 p=eye+dir*((.9375-eye.z)/dir.z);
 vec3 sum=vec3(0.),tr=vec3(1.);
 // Slowly evolving currents in world coordinates move dust independently of the camera.
 vec2 q=p.xy+delta.xy*7.;
 vec2 wind=vec2(sin(4.7*q.y+2.8*q.x+time*.23),cos(3.8*q.x-2.1*q.y-time*.185));
 vec2 swirl=vec2(cos(.22*time+4.*q.x-6.1*q.y),sin(-.29*time+3.7*q.y+5.43*q.x));
 vec2 wave=vec2(sin(time*.27+q.y*4.2),cos(time*.27+q.y*4.2));
 for(int k=0;k<16;k++){
   vec3 sampleP=p;
   sampleP.xy+=.007*wind+swirl*(wave.x*.0045)+vec2(-wind.y,wind.x)*(.007*p.z);
   vec2 uv=project(sampleP);
   vec2 b=abs(uv-.5);
   float edge=1.-smoothstep(.464,.499,max(b.x,b.y));
   vec4 v=textureLod(field,vec3(uv,float(k)),0.);
   vec3 s=v.rgb*v.rgb;
   vec3 l=.34*s/max(vec3(.006),1.-s);
   float t=mix(1.,v.a,edge);
   float optical=t*(1.-t);
   sum+=tr*l*edge*(1.+.057*wave.x+.033*wave.y);
   tr*=vec3(t+.277*optical,t,t-.344*optical);
   p+=delta;
   wave=mat2(.973666,.227978,-.227978,.973666)*wave;
 }
 vec3 c=sum+tr*vec3(.001,.0016,.0038);
 vec3 film=pow(c*.85,vec3(1.48));
 vec3 mapped=sqrt(film/(.68+film));
 float lum=dot(mapped,vec3(.2126,.7152,.0722));
 vec3 rgb=mix(vec3(lum),mapped,.845);
 result=vec4(rgb*(1.-.083*dot(xy,xy))+vec3(.004,.006,.013),1.);
}`
export const starVertex =
  common +
  `
in vec3 position;
in float radius;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
in vec4 tint;
out vec3 glow;
out float sharp;
void main(){
 vec4 clip=projectionMatrix*modelViewMatrix*vec4(position,1.);
 vec2 screen=clip.xy/max(.01,clip.w);
 float dist=length(position-eye);
 float energy=smoothstep(.30,1.07,dist);
 if(clip.w<.1||max(abs(screen.x),abs(screen.y))>1.23)energy=0.;
 float trans=1.;
 if(energy>0.){
   vec3 d=position-eye;
   for(int j=0;j<16;j++){
     float z=.9375-float(j)*.125;
     if(z<position.z)break;
     vec3 p=eye+d*((z-eye.z)/min(-.001,d.z));
     trans*=textureLod(field,vec3(project(p),float(j)),0.).a;
   }
 }
 sharp=step(20.,radius);
 float scale=clamp(2.55/max(.1,dist),.79,2.65)*lens.z/760.;
 float pulse=.93+.07*sin(time*.84+tint.a);
 gl_PointSize=clamp(radius*scale,1.15,245.);
 glow=tint.rgb*energy*pulse*pow(trans,.58);
 gl_Position=vec4(screen,0.,1.);
}`
export const starFragment = `precision highp float;
in vec3 glow;
in float sharp;
out vec4 result;
void main(){
 vec2 p=gl_PointCoord*2.-1.;
 float d=length(p);
 float a=exp(-4.9*d*d);
 if(sharp>.5){
   vec2 r=abs(mat2(.707,.707,-.707,.707)*p);
   float spike=exp(-min(r.x,r.y)*235.)*max(0.,1.-d);
   a=(2.15*exp(-d*d*1050.)+.47*exp(-15.*d)+.075*exp(-3.*d)+.133*spike)*(1.-smoothstep(.68,1.,d));
 }
 result=vec4(a*glow,1.);
}`
