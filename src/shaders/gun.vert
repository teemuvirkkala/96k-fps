#version 300 es
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in float m;
// The next weapon's mesh during a switch. T runs from 0 to 1 and the change
// sweeps from stock to muzzle; match sweep() in src/weapons.js.
layout(location=3) in vec3 p2;
layout(location=4) in vec3 n2;
uniform vec4 K,J;
uniform float q,T;
out vec3 P,N;
out float G;
flat out float M;
void main(){
 float s=clamp(T*1.6-clamp((p.x+2.7)*.18,0.,1.)*.6,0.,1.);
 G=s*(1.-s)*4.;
 s=s*s*(3.-2.*s);
 P=mix(p,p2,s);N=mix(n,n2,s);M=m;
 // The tens digit selects spreading rails, rising fins or both.
 if(M>9.){
  float k=floor(M/10.);
  M=mod(M,10.);
  if(k==1.)P.z+=sign(P.z)*q*.148;
  if(k==2.)P.y+=q*.155;
  if(k==3.)P+=vec3(.07,.145,sign(P.z)*.148)*q;
 }

 float d=dot(P.xz,K.xy);
 gl_Position=vec4((vec2(dot(P.xz,vec2(-K.y,K.x)),P.y-.29*d)+J.xy)*J.zw, -d,K.w-d);
}
