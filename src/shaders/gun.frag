#version 300 es
precision highp float;
in vec3 P,N;
in float G;
flat in float M;
uniform vec4 K;
uniform float q,l;
out vec4 o;
float noise3(vec3 p){
 p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);
}
void main(){
 vec3 n=normalize(N),v=normalize(vec3(K.x,.29,K.y));
 if(dot(n,v)<0.)n=-n;
 vec3 r=reflect(-v,n);
 float edge=pow(clamp(1.-dot(v,n),0.,1.),3.);
 float light=max(0.,dot(n,normalize(vec3(-.4,.84,.53))));
 vec3 idle=vec3(1.0,0.776,0.42),hot=vec3(1.0,0.329,0.2),plasma=mix(idle,hot,step(.001,q));
 vec3 base=M==1.?vec3(0.161,0.247,0.259):M==2.?vec3(0.181,0.296,0.301):M==3.?vec3(0.038,0.066,0.071):M==4.?vec3(0.78,0.439,0.212):M==5.?vec3(0.208,0.443,0.424):vec3(0.063,0.11,0.118);
 float grain=noise3(floor(P*360.))-.5;
 float spec=M==1.?.23:M==3.?.08:.59;
 float band=smoothstep(.89,.99,r.y)*.45+smoothstep(.955,.98,dot(r,normalize(vec3(-.5,.4,.7))))+smoothstep(.94,.99,r.x);
 vec3 col=base*(.24+.43*light+.1*n.y)+vec3(0.272,0.579,0.555)*(spec*(.22+.2*r.y+band)+edge*.23);
 col+=grain*.04+plasma*(.16+.42*q)/(1.+12.*dot(P.yz-vec2(.22,0),P.yz-vec2(.22,0)))*smoothstep(.2,1.,P.x);
  float ao=1.-.49*exp(-abs(P.y-.39)*9.)*exp(-abs(P.x+.82)*2.);
 ao-=.28*exp(-abs(P.x-.33)*11.)*(1.-smoothstep(.04,.48,abs(P.y)));
 ao-=.25*exp(-abs(P.x+1.16)*7.)*(1.-smoothstep(.2,.52,abs(P.y)));
 col*=.91*ao*(.8+.21*smoothstep(-.43,.34,P.y));
 float br=noise3(floor(P*vec3(19,820,840)));
 col+=vec3(0.4,0.851,0.816)*(.08*br+.25*pow(max(0.,dot(r,normalize(vec3(.71,.64,-.25)))),18.))*spec;
 if(M==1.){
  float seam=abs(fract(P.x*.89+P.y*.46+.22)-.5);
  if(seam<.006)col*=.34;
  if(seam>.006&&seam<.011)col+=.15;
  if(P.x>1.91&&P.x<2.11&&P.y>.0&&abs(P.z)>.4)col=mix(col,vec3(0.78,0.439,0.212),.85);
 }
 if(M==3.&&P.y<-.42&&P.x<-.55)col+=.042*step(.5,fract(P.y*62.+P.x*32.));
 col+=vec3(0.036,0.077,0.073)*pow(1.-abs(n.y),5.)*(.5+.5*P.y);

 if(M==4.){
  col+=vec3(0.359,0.202,0.097)*pow(max(0.,dot(n,normalize(vec3(.1,.79,.51)))),8.);
  col*=.83+.28*noise3(floor(P*vec3(500.,15.,12.)));
 }
 if(P.x>.78&&P.x<2.1&&abs(P.z)>.37)col+=vec3(0.78,0.439,0.212)*.23/(1.+18.*abs(P.y-.13));
 if(M==1.||M==2.){
  float scratch=noise3(floor(P*vec3(9.,744.,620.)));
  if(scratch>.989)col*=.66;
  if(scratch<.01)col+=.126;
  float wear=smoothstep(.03,.16,abs(n.x*n.y)+abs(n.y*n.z)+abs(n.x*n.z));
  col=mix(col,vec3(.45,.46,.49)+.28*br,wear*(.27+grain*.25));
 }

 float braid=fract(61.*P.x+24.*P.z+24.*P.y);
 if(abs(P.z)>.595&&P.y<-.31)col*=.53+.47*smoothstep(.05,.93,braid);
 if(M==1.){
  col*=1.-.11*noise3(floor(P*vec3(120.,10.,10.)));
 }
 float energy=length(P-vec3(2.78,.56,0));
 col+=hot*q*1.3/(1.+8.*energy*energy);
 col+=.14*idle*smoothstep(.44,.67,P.y)*exp(-abs(P.x)*2.1);
 if(M==0.||M==2.)col+=.26*vec3(0.4,0.851,0.816)*pow(max(0.,dot(r,normalize(vec3(-.69,.55,.44)))),16.);

 if(M==6.)col=plasma+.04;
 if(M==7.)col=hot*1.25;
 if(M==8.)col=vec3(.29,.44,.53)+l+band;
 // Parts glow while they change shape.
 col+=vec3(0.8,0.621,0.336)*G;
 // Store view depth in alpha for the contact and glow pass. The range fits
 // the Longrail's muzzle (4.8 units forward) and stock (3.1 back).
 o=vec4(col,.6+.115*dot(P.xz,K.xy));

}
