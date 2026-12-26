#version 300 es
#define SKY false
#define REFLECT false
precision highp float;
in vec3 P,N; // position and normal in weapon space: X muzzle, Y up, Z left
in vec3 Q;   // position in the world
in float G;
flat in float M;
uniform vec4 K;
uniform mat3 B; // weapon axes to world axes
uniform vec3 E; // eye position in the world
uniform float q,l,X; // charge, lamp, and 1 to write linear colour (room.frag)
uniform sampler2D D,H; // the display's image, and the room's detail map: slopes and height
out vec4 o;
#include ../../../modules/lighting/light.glsl
float detailVisibility(float footprint){
 return 1.-smoothstep(.3,1.,footprint);
}
// The share of a repeating profile that rises from a to b at coordinate c.
// Below the pixel size it fades to its mean. w is c's footprint: take it
// outside branches, where derivatives are defined.
float stripe(float c,float w,float a,float b,float mean){
 float h=max(.00001,min(w*.5,.49));
 return mix(mean,smoothstep(a-h,b+h,fract(c)),detailVisibility(w));
}
// Carving bends the normal and darkens, leaving the mesh flat. Each cut is a
// groove of half-width w along a rounded box; the slope tilts its two walls.
vec2 slope=vec2(0.);
float carved=1.,px;
// Signed distance to a box. a is how far the point lies past its half-size.
float box(vec2 a){
 return length(max(a,0.))+min(max(a.x,a.y),0.);
}
void cut(vec2 p,vec2 b,float r,float w){
 vec2 a=abs(p)-b+r;
 float t=clamp((box(a)-r)/w,-1.,1.),e=(1.-t*t)*detailVisibility(px/w*.6);
 slope+=sign(p)*(min(a.x,a.y)>0.?normalize(a):a.x>a.y?vec2(1,0):vec2(0,1))*t*e;
 carved*=1.-.75*e;
}
// A slotted screw head.
void screw(vec2 p,float r){
 cut(p,vec2(r),r,.011);
 cut(p,vec2(r*.62,.001),.001,.007);
}
// Authored display colours as linear light.
vec3 linear(vec3 c){
 return pow(c,vec3(2.2));
}
// The radiance that display() turns back into the linear display colour y.
vec3 shown(vec3 y){
 vec3 b=.59*y-.03,a=2.51-2.43*y;
 return (b+sqrt(b*b+.56*y*a))/(3.6*a);
}
void main(){
 vec3 n=normalize(N),v=normalize((E-Q)*B);
 if(dot(n,v)<0.)n=-n;
 vec3 f=abs(n),d3=fwidth(P);
 px=max(max(d3.x,.0001),max(d3.y,d3.z));
 // Face axes: seen from behind for X, from the left for Z and from above for Y.
 bool back=f.x>.95,side=f.z>.95,top=f.y>.95;
 vec3 U=back?vec3(0,0,1):vec3(1,0,0),W=top?vec3(0,0,1):vec3(0,1,0);
 // Names in capitals come from assets/weapons (tools/weapon-finishes.mjs).
 // The screen shows a 0.70 x 0.30 image, centred in its block.
 vec2 at=P.zy-vec2(0,REAR_SCREEN_Y);
 vec3 image=linear(texture(D,vec2(.5,.5)-at*vec2(1./.7,1./.3)).rgb);
 float glass=0.,rim=0.;
 if(M==9.&&back){
  rim=.03-box(abs(at)-vec2(.35,.15)+.03);
  glass=smoothstep(-px*.5,px*.5,rim);
  cut(at,vec2(.355,.155),.035,.016);
  // Slightly convex glass, so that reflections slide across it.
  slope=mix(slope,-at*.9,glass);
 }
 float metallic=FINISH_METALNESS;
 // Wear from the room's detail map, laid on the face that the normal is nearest
 // to: fine marks, drawn out along the metal, and broad stains. The recipe says
 // how much of it a material takes. The screen's glass stays clean.
 vec2 face=f.x>max(f.y,f.z)?P.zy:f.y>f.z?P.xz:P.xy;
 vec3 worn=texture(H,face*(metallic>.5?vec2(.12,1.3):vec2(1.6))).xyz-.5
  +(texture(H,face.yx*.19+.37).xyz-.5)*vec3(.6,.6,1.2);
 worn*=FINISH_WEAR*(1.-glass);
 slope+=worn.xy*.44;
 // The normal rolls across a bevel, and turns far less in the same distance on a
 // tube and not at all on a sloped face.
 vec3 roll=fwidth(N);
 float rubbed=smoothstep(30.,70.,max(roll.x,max(roll.y,roll.z))/px);
 // Grooves and screws: if(face&&...){cut(...);screw(...);} for each carving.
 CARVINGS
 n=normalize(n-(U*slope.x+W*slope.y)*1.4);
 vec3 idle=linear(PLASMA_IDLE),hot=linear(PLASMA_HOT),plasma=mix(idle,hot,step(.001,q));
 // Recipe IDs are the units digit after gun.vert removes animation tens.
 // 0/2 anodized, 1 steel, 3 rubber, 4 copper, 5 polymer, 8 glass, 9 bezel.
 // The screen's glass has the finish of the optics.
 vec3 base=linear(FINISH_COLOR)*(1.-glass);
 float roughness=mix(FINISH_ROUGHNESS,GLASS_ROUGHNESS,glass);
 base*=1.+worn.z*3.2;
 roughness=clamp(roughness-worn.z*1.8,.06,1.);
 // Metal is rubbed bare on its bevels, and a little on faces along no axis,
 // where the wear then shows in light from the side.
 if(metallic>.5){
  float sloped=step(max(f.x,max(f.y,f.z)),.95);
  base+=.12*rubbed+.025*sloped;
  roughness+=.06*sloped;
 }
 float seamCoord=P.x*.89+P.y*.46+.22;
 float seamFootprint=fwidth(seamCoord);
 float gripCoord=P.y*62.+P.x*32.;
 float gripFootprint=fwidth(gripCoord);
 float braidCoord=61.*P.x+24.*P.z+24.*P.y;
 float braidFootprint=fwidth(braidCoord);
 // Worn seams, the grip's ribs and the copper trim change the finish, so
 // they need the room's light to show.
 vec3 copper=linear(COPPER_COLOR);
 float wear=1.;
 if(M==1.){
  float seam=abs(fract(seamCoord)-.5);
  float seamHalf=max(.00001,min(seamFootprint*.5,.5));
  float seamInner=1.-smoothstep(.006-seamHalf,.006+seamHalf,seam);
  float seamOuter=1.-smoothstep(.011-seamHalf,.011+seamHalf,seam);
  float seamVisibility=detailVisibility(seamFootprint);
  wear=1.-.66*mix(.012,seamInner,seamVisibility);
  base+=mix(.0015,.15*(seamOuter-seamInner),seamVisibility);
  if(P.x>1.91&&P.x<2.11&&P.y>.0&&abs(P.z)>.4)base=mix(base,copper,.85);
 }
 if(M==3.&&P.y<-.42&&P.x<-.55){
  base+=.042*stripe(gripCoord,gripFootprint,.5,.5,.5);
 }
 if(P.x>.78&&P.x<2.1&&abs(P.z)>.37)base+=copper*.23/(1.+18.*abs(P.y-.13));
 if(abs(P.z)>.595&&P.y<-.31)wear*=.53+.47*stripe(braidCoord,braidFootprint,.05,.93,.88);
 wear*=1.-.49*exp(-abs(P.y-.39)*9.)*exp(-abs(P.x+.82)*2.)
  -.28*exp(-abs(P.x-.33)*11.)*(1.-smoothstep(.04,.48,abs(P.y)))
  -.25*exp(-abs(P.x+1.16)*7.)*(1.-smoothstep(.2,.52,abs(P.y)));
 wear*=carved*.91*(.8+.21*smoothstep(-.43,.34,P.y));
 // The room lights the weapon as it lights itself (light.glsl). Flat glass
 // takes no panel highlight: its peak would light the whole disk or screen.
 // Plasma (6 and 7) takes none either, only the bounce light.
 vec3 Nw=B*n,V=B*v;
 vec3 col=bounce(Q,Nw,V,base,metallic,roughness);
 vec3 direct=vec3(0);
 if(M<6.||M==9.)direct=panels(Q,Nw,V);
 col=(col+direct*(1.-glass))*wear;
 // The weapon's own lights, authored for a display curve of c / (1 + c); the
 // sum below scales them to the room's exposure.
 vec3 own=plasma*(.16+.42*q)/(1.+12.*dot(P.yz-vec2(.22,0),P.yz-vec2(.22,0)))*smoothstep(.2,1.,P.x)*wear;
 float energy=length(P-vec3(2.78,.56,0));
 own+=hot*q*1.3/(1.+8.*energy*energy);
 own+=.14*idle*smoothstep(.44,.67,P.y)*exp(-abs(P.x)*2.1);
 if(M==6.||M==7.){
  // A lens over the lamp: bright where it faces the eye and darker towards the
  // rim, with the room's reflection on it.
  float lens=max(dot(n,v),0.);
  own=(M==6.?plasma+.04:hot*1.25)*(.2+.9*lens*lens*lens);
 }
 if(M==8.){
  // Opaque optical glass, recessed in its rim: the dark tube interior
  // lightens towards the rim, the room's reflection picks up a blue-violet
  // coating, and the lamp adds a soft glint rather than whitening the disk.
  // GLASS_AXIS is the optic axis from the recipe.
  vec2 u=(P.yz-GLASS_AXIS)*6.;
  float edge=smoothstep(.1,1.2,dot(u,u));
  u-=vec2(.38,.3);
  col*=vec3(.8,.78,1.)/wear;
  own=mix(vec3(.0015,.002,.006),vec3(.012,.016,.04),edge)
   +l*vec3(.42,.38,.3)*(.02+.22*exp(-7.*dot(u,u)));
 }
 // The screen lights the housing around it with its own mean colour, too faint
 // to see a unit away.
 vec3 away=vec3(-1.36,REAR_SCREEN_Y,0)-P;
 vec3 gap=max(abs(away)-vec3(0,.15,.35),0.);
 float reach=length(gap);
 if(reach<1.&&(M<6.||M==9.))own+=(1.-glass)*linear(textureLod(D,vec2(.5),9.).rgb)*exp(-9.*reach)*(.25+.75*max(0.,dot(n,normalize(away))));
 // Parts glow while they change shape.
 own+=vec3(0.8,0.621,0.336)*G;
 // The screen keeps its authored colours, a tenth down so that white stays
 // below the bloom threshold, shaded by the lip above it.
 col+=own*.2+glass*shown(image*.9)*(.45+.55*smoothstep(0.,.03,rim));
 // Alpha holds the view depth for the contact shade in post.frag, 0 being the
 // world. The range fits the Longrail's muzzle (4.8 units forward) and stock
 // (3.1 back).
 o=X<.5?vec4(display(col),1):vec4(col,.6+.115*dot(P.xz,K.xy));
}
