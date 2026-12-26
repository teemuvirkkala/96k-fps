#version 300 es
uniform mat4 V;
uniform float W;
uniform vec4 G; // world position and radius
uniform vec2 R; // clip scale
out vec2 uv;
void main(){
  if (W > 1.) {
    // One spinning triangle per shard. G.w is seconds since the first hit.
    float i = float(gl_VertexID / 3), a = i * 2.4, t = G.w;
    vec2 dir = vec2(cos(a), sin(a));
    float speed = .45 + fract(i * .37);
    float fall = min(t, .94);
    vec3 p = G.xyz;
    p.xz += dir * (vec2(.45, .2) + speed * fall);
    p.y = max(.009, p.y - 4.91 * t * t - speed * t);
    int j = gl_VertexID % 3;
    float spin = a + 13. * fall;
    vec2 q = j == 0 ? vec2(-.07, -.03) : j == 1 ? vec2(.09, 0) : vec2(.02, .05);
    q *= speed;
    p.xz += dir * q.x + vec2(-dir.y, dir.x) * q.y * cos(spin);
    p.y += q.y * sin(spin) * smoothstep(.01, .15, p.y);
    uv = vec2((.22 + .65 * pow(abs(cos(spin)), 8.)) * (1. - smoothstep(3.,4.,t)),0);
    gl_Position = V * vec4(p,1.);
    return;
  }
  uv = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.);
  gl_Position = V * vec4(G.xyz, 1.);
  gl_Position.xy += R * uv * G.w;
}
