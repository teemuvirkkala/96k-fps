#version 300 es
#include ../../../modules/lighting/lamps.glsl
layout(location=0) in vec3 p;
layout(location=1) in vec3 n;
layout(location=2) in float m;
// The next weapon's mesh during a switch. T runs from 0 to 1 and the change
// sweeps from stock to muzzle; match sweep() in src/applications/game/weapons.js.
layout(location=3) in vec3 p2;
layout(location=4) in vec3 n2;
uniform vec4 K,J;
uniform float q,T;
uniform mat3 B; // weapon axes to world axes (overlay.js)
uniform vec3 E; // eye position
uniform float R; // the room it is in, whose lamps light the weapon
out vec3 P,N,Q;
out float G;
flat out float M;
flat out highp uvec2 list;
invariant gl_Position; // the depth pass must match
void main(){
 float s=clamp(T*1.6-clamp((p.x+2.7)*.18,0.,1.)*.6,0.,1.);
 G=s*(1.-s)*4.;
 s=s*s*(3.-2.*s);
 P=mix(p,p2,s);N=mix(n,n2,s);M=m;
 list=O[int(R)].xy;
 // The tens digit selects spreading rails, rising fins or both.
 if(M>9.){
  float k=floor(M/10.);
  M=mod(M,10.);
  if(k==1.)P.z+=sign(P.z)*q*.148;
  if(k==2.)P.y+=q*.155;
  if(k==3.)P+=vec3(.07,.145,sign(P.z)*.148)*q;
 }
 // View position in model units of 10 cm: right, up and forward from the eye.
 // The weapon keeps its own projection J, so the world's field of view and
 // the scope never distort it. K.z lowers it on tall screens.
 float d=dot(P.xz,K.xy),z=K.w-d;
 vec3 c=vec3(vec2(dot(P.xz,vec2(-K.y,K.x)),P.y-GUN_TILT*d)+J.xy,z);
 c.y+=K.z*z;
 gl_Position=vec4(c.xy*J.zw,-d,z);
 // The weapon lies in the world where it shows on screen, so it takes the light
 // and the shadows that fall there: c turned back into weapon axes, then by B.
 Q=E+B*vec3(-K.y*c.x-K.x*z,c.y,K.x*c.x-K.y*z)*.1;
}
