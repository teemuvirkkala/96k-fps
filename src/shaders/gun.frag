#version 300 es
precision highp float;
in vec3 P,N;
in float G;
flat in float M;
uniform vec4 K;
uniform vec2 C;
uniform float q,l;
out vec4 o;
float detailVisibility(float footprint){
 return 1.-smoothstep(.3,1.,footprint);
}
vec3 environment(vec3 r,float roughness){
 float blur=mix(.003,.12,roughness),shine=1.-.72*roughness;
 vec3 c=mix(vec3(.018,.035,.040),vec3(.12,.22,.24),r.y*.5+.5);
 c+=vec3(.45,1.,.92)*smoothstep(1.-blur,1.-blur*.18,r.y)*shine;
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
 float facing=clamp(dot(v,n),0.,1.),fresnel=pow(1.-facing,5.);
 float light=max(0.,dot(n,normalize(vec3(-.4,.84,.53))));
 vec3 idle=vec3(1.0,0.776,0.42),hot=vec3(1.0,0.329,0.2),plasma=mix(idle,hot,step(.001,q));
 vec3 base=M==1.?vec3(0.161,0.247,0.259):M==2.?vec3(0.181,0.296,0.301):M==3.?vec3(0.038,0.066,0.071):M==4.?vec3(0.78,0.439,0.212):M==5.?vec3(0.208,0.443,0.424):vec3(0.063,0.11,0.118);
 float spec=M==1.?.23:M==3.?.08:.59;
 float roughness=M==1.?.2:M==2.?.3:M==3.?.78:M==4.?.24:M==5.?.38:.55;
 vec3 f0=mix(vec3(.04),base,M==1.||M==2.||M==4.||M==5.? .72:.04);
 vec3 reflected=environment(corridorR,roughness)*(f0+(1.-f0)*fresnel)*spec;
 float seamCoord=P.x*.89+P.y*.46+.22;
 float seamFootprint=fwidth(seamCoord);
 float gripCoord=P.y*62.+P.x*32.;
 float gripFootprint=fwidth(gripCoord);
 float braidCoord=61.*P.x+24.*P.z+24.*P.y;
 float braidFootprint=fwidth(braidCoord);
 vec3 col=base*(.24+.43*light+.1*n.y)+reflected;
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
  if(P.x>1.91&&P.x<2.11&&P.y>.0&&abs(P.z)>.4)col=mix(col,vec3(0.78,0.439,0.212),.85);
 }
 if(M==3.&&P.y<-.42&&P.x<-.55){
  float gripPhase=fract(gripCoord);
  float gripHalf=max(.00001,min(gripFootprint*.5,.49));
  float gripLine=smoothstep(.5-gripHalf,.5+gripHalf,gripPhase);
  col+=.042*mix(.5,gripLine,detailVisibility(gripFootprint));
 }
 col+=vec3(0.036,0.077,0.073)*pow(1.-abs(n.y),5.)*(.5+.5*P.y);

 if(M==4.){
  col+=vec3(0.359,0.202,0.097)*pow(max(0.,dot(n,normalize(vec3(.1,.79,.51)))),8.);
  col*=.97;
 }
 if(P.x>.78&&P.x<2.1&&abs(P.z)>.37)col+=vec3(0.78,0.439,0.212)*.23/(1.+18.*abs(P.y-.13));

 float braid=fract(braidCoord);
 float braidHalf=max(.00001,min(braidFootprint*.5,.49));
 float braidPattern=smoothstep(.05-braidHalf,.93+braidHalf,braid);
 if(abs(P.z)>.595&&P.y<-.31)col*=.53+.47*mix(.88,braidPattern,detailVisibility(braidFootprint));
 float energy=length(P-vec3(2.78,.56,0));
 col+=hot*q*1.3/(1.+8.*energy*energy);
 col+=.14*idle*smoothstep(.44,.67,P.y)*exp(-abs(P.x)*2.1);
 if(M==0.||M==2.)col+=.12*reflected;

 if(M==6.)col=plasma+.04;
 if(M==7.)col=hot*1.25;
 if(M==8.)col=vec3(.29,.44,.53)+l+reflected;
 // Parts glow while they change shape.
 col+=vec3(0.8,0.621,0.336)*G;
 // Store view depth in alpha for the contact and glow pass. The range fits
 // the Longrail's muzzle (4.8 units forward) and stock (3.1 back).
 o=vec4(col,.6+.115*dot(P.xz,K.xy));

}
