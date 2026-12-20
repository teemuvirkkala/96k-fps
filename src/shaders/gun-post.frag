#version 300 es
 precision highp float;
 uniform sampler2D A;
 uniform vec2 B;
 out vec4 o;
 void main(){
  vec2 uv=gl_FragCoord.xy/vec2(textureSize(A,0));
  vec4 a=texture(A,uv);
  if(a.a<.036){o=vec4(0);return;}
  float ao=0.;
  vec3 glow=vec3(0.);
  vec2 dir=vec2(1.,0.);
  // Spiral samples around the fragment, skipping distant surfaces.
  for(int j=0;j<24;j++){
   dir=mat2(-.737,.675,-.675,-.737)*dir;
   float t=(float(j)+1.)/24.;
   vec4 b=texture(A,uv+B*dir*t);
   float diff=b.a-a.a;
   // Depth differences in units of .115 per model unit, set by gun.frag.
   ao+=smoothstep(.0034+.0067*t,.0151+.0185*t,diff)*(1.-smoothstep(.0453,.109,diff));
   glow+=b.rgb*smoothstep(.71,.95,max(b.b,b.r))*(1.-smoothstep(.16,.55,min(b.r,b.b)));
  }
  vec3 c=a.rgb*(1.-min(.59,ao*.059))+glow*.022;
  o=vec4(c,1.);
 }
