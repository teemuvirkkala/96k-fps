#version 300 es
precision highp float;
in vec3 P,N; // position and normal in weapon space: X muzzle, Y up, Z left
in vec3 Q;   // position in the world
in float G;
flat in float M;
flat in mat3 B; // weapon axes to world axes
uniform vec4 K;
uniform vec3 E; // eye position in the world
uniform float q,l,X; // charge, lamp, and 1 to write linear colour (room.frag)
uniform sampler2D D; // the display's image
out vec4 o;
#include light.glsl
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
void cut(vec2 p,vec2 b,float r,float w){
 vec2 a=abs(p)-b+r,m=max(a,0.);
 float t=clamp((length(m)+min(max(a.x,a.y),0.)-r)/w,-1.,1.),e=(1.-t*t)*detailVisibility(px/w*.6);
 slope+=sign(p)*(min(a.x,a.y)>0.?normalize(m):a.x>a.y?vec2(1,0):vec2(0,1))*t*e;
 carved*=1.-.75*e;
}
// A slotted screw head.
void screw(vec2 p,float r){
 cut(p,vec2(r),r,.011);
 cut(p,vec2(r*.62,.001),.001,.007);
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
 bool back=f.x>.95,flank=f.z>.95,top=f.y>.95;
 vec3 U=back?vec3(0,0,1):vec3(1,0,0),W=top?vec3(0,0,1):vec3(0,1,0);
 // Both screens show one 0.70 x 0.30 image, centred in their blocks.
 vec2 at=back?vec2(-P.z,P.y-.61):vec2(-P.x-.47,P.y-.075);
 vec3 image=pow(texture(D,vec2(.5,.5)+at*vec2(1./.7,-1./.3)).rgb,vec3(2.2));
 float glass=0.,rim=0.;
 if(M==9.&&!top){
  vec2 e=abs(at)-vec2(.35,.15)+.03;
  rim=.03-length(max(e,0.))-min(max(e.x,e.y),0.);
  glass=smoothstep(-px*.5,px*.5,rim);
  cut(vec2(back?P.z:P.x+.47,at.y),vec2(.355,.155),.035,.016);
  // Slightly convex glass, so that reflections slide across it.
  slope=mix(slope,-vec2(back?P.z:P.x+.47,at.y)*.9,glass);
 }
 if(M==2.&&back&&P.x<-1.2&&P.y>.88){
  cut(P.zy-vec2(0,.965),vec2(.262,.03),.03,.012);
  screw(vec2(abs(P.z)-.315,P.y-.958),.03);
 }
 if(top&&P.x<-1.2&&P.y<.45){
  cut(P.xz-vec2(-1.7,0),vec2(.47,.165),.04,.013);
  screw(vec2(abs(P.x+1.75)-.3,abs(P.z)-.23),.028);
 }
 // The lid of the rear screen and the bar above it.
 if(top&&P.x>-1.36&&P.x<-1.16&&abs(P.y-.9)<.13){
  vec2 c=vec2(P.x+(P.y>.9?1.22:1.3),P.z);
  cut(c,vec2(.014,.24),.014,.014);
  screw(vec2(c.x,abs(c.y)-.31),.026);
 }
 // The receiver's front shoulder.
 if(M==1.&&flank&&abs(P.z)>.5&&P.x<.95)cut(P.xy-vec2(.58,.02),vec2(.2,.11),.04,.014);
 n=normalize(n-(U*slope.x+W*slope.y)*1.4);
 vec3 idle=pow(vec3(1.0,0.776,0.42),vec3(2.2)),hot=pow(vec3(1.0,0.329,0.2),vec3(2.2)),plasma=mix(idle,hot,step(.001,q));
 vec3 base=M==1.?vec3(0.161,0.247,0.259):M==2.?vec3(0.181,0.296,0.301):M==3.?vec3(0.038,0.066,0.071):M==4.?vec3(0.78,0.439,0.212):M==5.?vec3(0.208,0.443,0.424):vec3(0.063,0.11,0.118);
 // Recipe IDs are the units digit after gun.vert removes animation tens.
 // 0/2 anodized, 1 steel, 3 rubber, 4 copper, 5 polymer, 8 glass.
 float metallic=M==1.||M==4.?1.:M==0.||M==2.?.9:0.;
 float roughness=M==1.?.20:M==4.?.24:M==3.?.78:M==5.?.58:M==8.?.06:M==9.?mix(.45,.06,glass):.28;
 base=M==8.?vec3(0):pow(base,vec3(2.2))*(1.-glass); // Palette is authored in display colour.
 float seamCoord=P.x*.89+P.y*.46+.22;
 float seamFootprint=fwidth(seamCoord);
 float gripCoord=P.y*62.+P.x*32.;
 float gripFootprint=fwidth(gripCoord);
 float braidCoord=61.*P.x+24.*P.z+24.*P.y;
 float braidFootprint=fwidth(braidCoord);
 // Worn seams, the grip's ribs and the copper trim change the finish, so
 // they need the room's light to show.
 vec3 copper=pow(vec3(0.78,0.439,0.212),vec3(2.2));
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
 vec3 Nw=B*n,V=B*v;
 vec3 col=bounce(Q,Nw,V,base,metallic,roughness);
 vec3 direct=panels(Q,Nw,V);
 col=(col+direct*(M==8.?0.:1.-glass))*wear;
 // The weapon's own lights, authored for a display curve of c / (1 + c); the
 // sum below scales them to the room's exposure.
 vec3 own=plasma*(.16+.42*q)/(1.+12.*dot(P.yz-vec2(.22,0),P.yz-vec2(.22,0)))*smoothstep(.2,1.,P.x)*wear;
 float energy=length(P-vec3(2.78,.56,0));
 own+=hot*q*1.3/(1.+8.*energy*energy);
 own+=.14*idle*smoothstep(.44,.67,P.y)*exp(-abs(P.x)*2.1);
 if(M==6.||M==7.){col=vec3(0);own=M==6.?plasma+.04:hot*1.25;}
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
 // The screen lights the housing around it with its own mean colour.
 vec3 away=vec3(-1.36,.61,0)-P;
 vec3 gap=max(abs(away)-vec3(0,.15,.35),0.);
 if(M<6.||M==9.)own+=(1.-glass)*pow(textureLod(D,vec2(.5),9.).rgb,vec3(2.2))*exp(-9.*length(gap))*(.25+.75*max(0.,dot(n,normalize(away))));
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
