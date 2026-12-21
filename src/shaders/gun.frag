#version 300 es
precision highp float;
in vec3 P,N;
in float G;
flat in float M;
uniform vec4 K;
uniform vec2 C;
uniform float q,l;
uniform vec4 L[LIGHT_ROWS]; // the room's lights as room.frag gets them: (position, radius), (colour, live power)
uniform vec3 E;             // eye position in the corridor
uniform highp sampler3D I;       // the room's bounce-light probes, as room.frag gets them
out vec4 o;
float detailVisibility(float footprint){
 return 1.-smoothstep(.3,1.,footprint);
}
vec3 environment(vec3 r,float roughness){
 float blur=mix(.003,.12,roughness),shine=1.-.72*roughness;
 vec3 c=mix(vec3(.018,.035,.040),vec3(.12,.22,.24),r.y*.5+.5);
 c+=vec3(.12,.85,.82)*exp(-abs(r.y-.08)/(.022+blur))*abs(r.x)*shine;
 c+=vec3(.13,.055,.024)*pow(max(0.,dot(r,normalize(vec3(-.72,.31,.62)))),mix(38.,5.,roughness));
 return c;
}
void main(){
 vec3 n=normalize(N),v=normalize(vec3(K.x,.29,K.y));
 if(dot(n,v)<0.)n=-n;
 vec3 r=reflect(-v,n);
 // Weapon X points along the view direction; weapon Z points to camera right.
 // C is the camera's horizontal forward vector in the world corridor.
 vec2 forward=normalize(C),right=vec2(-forward.y,forward.x);
 vec3 corridorR=vec3(forward.x*r.x+right.x*r.z,r.y,forward.y*r.x+right.y*r.z);
 float nv=max(dot(n,v),.001);
 vec3 idle=pow(vec3(1.0,0.776,0.42),vec3(2.2)),hot=pow(vec3(1.0,0.329,0.2),vec3(2.2)),plasma=mix(idle,hot,step(.001,q));
 vec3 base=M==1.?vec3(0.161,0.247,0.259):M==2.?vec3(0.181,0.296,0.301):M==3.?vec3(0.038,0.066,0.071):M==4.?vec3(0.78,0.439,0.212):M==5.?vec3(0.208,0.443,0.424):vec3(0.063,0.11,0.118);
 // Recipe IDs are the units digit after gun.vert removes animation tens.
 // 0/2 anodized, 1 steel, 3 rubber, 4 copper, 5 polymer, 8 glass.
 float metallic=M==1.||M==4.?1.:M==0.||M==2.?.9:0.;
 float roughness=M==1.?.20:M==4.?.24:M==3.?.78:M==5.?.58:M==8.?.06:.28;
 base=pow(base,vec3(2.2)); // Palette is authored in display colour.
 vec3 f0=mix(vec3(.04),base,metallic);
 vec3 F=f0+(1.-f0)*pow(1.-nv,5.);
 vec3 reflected=environment(corridorR,roughness)*F;
 float a=roughness*roughness,a2=a*a,k=(roughness+1.)*(roughness+1.)*.125;
 // Light the weapon with the room's own panels, live power included, so it
 // dims and flickers with the light above it. The weapon hangs below and in
 // front of the eye; 0.1 m per weapon unit. Panels use room.frag's falloff
 // and no shadows. Radiance is scaled so the corridor's typical light at the
 // weapon (luminance 0.2) gives the authored look.
 vec3 W=E+vec3(0,-.35+.1*P.y,0);
 W.xz+=forward*(.4+.1*P.x)+right*(.2+.1*P.z);
 vec3 direct=vec3(0),diffuse=vec3(0);
 for(int i=0;i<LIGHT_COUNT;i++){
  vec3 d=L[i].xyz-W;
  float dist=length(d);
  vec4 c=L[i+LIGHT_COUNT];
  vec3 radiance=c.rgb*c.w*5.*pow(clamp(1.-pow(dist/L[i].w,4.),0.,1.),2.)/(dist*dist+1.)*max(d.y/dist,0.);
  // Diffuse from the panel's centre. The highlight aims at the point of the
  // 1.2 x 0.6 m diffuser nearest the reflected ray, as in room.frag, and
  // keeps its energy by widening with the panel's apparent size.
  vec2 hp=clamp(corridorR.xz*(d.y/max(corridorR.y,.001))-d.xz,-vec2(.6,.3),vec2(.6,.3));
  vec3 e=d+vec3(hp.x,0,hp.y);
  // Directions in weapon space: X forward, Y up, Z right.
  vec3 s=vec3(dot(d.xz,forward),d.y,dot(d.xz,right))/dist,h=normalize(v+normalize(vec3(dot(e.xz,forward),e.y,dot(e.xz,right))));
  float nl=max(dot(n,s),0.),nh=max(dot(n,h),0.),den=nh*nh*(a2-1.)+1.,al=min(max(a,.02)+.2/dist,1.);
  float visibility=1./max(4.*(nv*(1.-k)+k)*(nl*(1.-k)+k),.001);
  vec3 Fh=f0+(1.-f0)*pow(1.-max(dot(v,h),0.),5.);
  direct+=radiance*Fh*(a2/(3.14159*den*den))*a2/(al*al)*visibility*nl*.43;
  diffuse+=radiance*.43*nl;
 }
 // Bounce light from the room's probes at the weapon, mapped as in
 // room.frag: a + b.n per channel for the world normal. Scaled by 9 so the
 // corridor's bounce gives the authored ambient. The analytic environment
 // keeps its detail and scales with the probes' mean light (1 at 0.24/9).
 vec3 pg=clamp((W-vec3(-6,.3,-12))/vec3(1.5,1.18,2),vec3(0),vec3(8,5,12))+.5;
 pg=mix(pg,vec3(clamp(W.x+4.5,.5,8.5),pg.y,6.5),smoothstep(12.,17.,-W.z));
 mat3x4 sh;
 for(int i=0;i<3;i++)sh[i]=texture(I,(pg+vec3(i*9,0,0))/vec3(27,6,13));
 vec3 bounce=max(vec4(1,forward.x*n.x+right.x*n.z,n.y,forward.y*n.x+right.y*n.z)*sh,0.)*9.;
 if(TERMINAL)bounce+=.86*smoothstep(-(TERMINAL_START_Z),-(TERMINAL_START_Z)+4.,-W.z);
 reflected*=dot(vec4(1,0,0,0)*sh,vec3(.2126,.7152,.0722))*37.5;
 float seamCoord=P.x*.89+P.y*.46+.22;
 float seamFootprint=fwidth(seamCoord);
 float gripCoord=P.y*62.+P.x*32.;
 float gripFootprint=fwidth(gripCoord);
 float braidCoord=61.*P.x+24.*P.z+24.*P.y;
 float braidFootprint=fwidth(braidCoord);
 vec3 col=base*(1.-metallic)*(1.-F)*(bounce+diffuse)+direct+reflected;
 col+=plasma*(.16+.42*q)/(1.+12.*dot(P.yz-vec2(.22,0),P.yz-vec2(.22,0)))*smoothstep(.2,1.,P.x);
 float ao=1.-.49*exp(-abs(P.y-.39)*9.)*exp(-abs(P.x+.82)*2.);
 ao-=.28*exp(-abs(P.x-.33)*11.)*(1.-smoothstep(.04,.48,abs(P.y)));
 ao-=.25*exp(-abs(P.x+1.16)*7.)*(1.-smoothstep(.2,.52,abs(P.y)));
 col*=.91*ao*(.8+.21*smoothstep(-.43,.34,P.y));
 if(M==1.){
  float seam=abs(fract(seamCoord)-.5);
  float seamHalf=max(.00001,min(seamFootprint*.5,.5));
  float seamInner=1.-smoothstep(.006-seamHalf,.006+seamHalf,seam);
  float seamOuter=1.-smoothstep(.011-seamHalf,.011+seamHalf,seam);
  float seamVisibility=detailVisibility(seamFootprint);
  col*=1.-.66*mix(.012,seamInner,seamVisibility);
  col+=mix(.0015,.15*(seamOuter-seamInner),seamVisibility);
  if(P.x>1.91&&P.x<2.11&&P.y>.0&&abs(P.z)>.4)col=mix(col,pow(vec3(0.78,0.439,0.212),vec3(2.2)),.85);
 }
 if(M==3.&&P.y<-.42&&P.x<-.55){
  float gripPhase=fract(gripCoord);
  float gripHalf=max(.00001,min(gripFootprint*.5,.49));
  float gripLine=smoothstep(.5-gripHalf,.5+gripHalf,gripPhase);
  col+=.042*mix(.5,gripLine,detailVisibility(gripFootprint));
 }
 if(P.x>.78&&P.x<2.1&&abs(P.z)>.37)col+=pow(vec3(0.78,0.439,0.212),vec3(2.2))*.23/(1.+18.*abs(P.y-.13));

 float braid=fract(braidCoord);
 float braidHalf=max(.00001,min(braidFootprint*.5,.49));
 float braidPattern=smoothstep(.05-braidHalf,.93+braidHalf,braid);
 if(abs(P.z)>.595&&P.y<-.31)col*=.53+.47*mix(.88,braidPattern,detailVisibility(braidFootprint));
 float energy=length(P-vec3(2.78,.56,0));
 col+=hot*q*1.3/(1.+8.*energy*energy);
 col+=.14*idle*smoothstep(.44,.67,P.y)*exp(-abs(P.x)*2.1);
 if(M==6.)col=plasma+.04;
 if(M==7.)col=hot*1.25;
 if(M==8.){
  // Opaque optical glass, recessed in its rim: the dark tube interior
  // lightens towards the rim, reflections follow the same Schlick term and
  // pick up a blue-violet coating, and the lamp adds a soft glint rather
  // than whitening the disk. The disk is flat, so the sun's GGX peak would
  // light all of it at once; it is left out. GLASS_AXIS is the optic axis
  // from the recipe.
  vec2 u=(P.yz-GLASS_AXIS)*6.;
  float edge=smoothstep(.1,1.2,dot(u,u));
  u-=vec2(.38,.3);
  col=mix(vec3(.0015,.002,.006),vec3(.012,.016,.04),edge)*(1.-F)+reflected*vec3(.8,.78,1.)
   +l*vec3(.42,.38,.3)*(.02+.22*exp(-7.*dot(u,u)));
 }
 // Parts glow while they change shape.
 col+=vec3(0.8,0.621,0.336)*G;
 // Store view depth in alpha for the contact and glow pass. The range fits
 // the Longrail's muzzle (4.8 units forward) and stock (3.1 back).
 // The overlay is an RGBA8 canvas; encode the linear result for display.
 col=max(col,vec3(0.));
 o=vec4(pow(col/(1.+col),vec3(1./2.2)),.6+.115*dot(P.xz,K.xy));

}
