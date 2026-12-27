// Night, shore and water, drawn by one fragment shader at reduced resolution.
import { drawSkyline } from './skyline.js';

const VS = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const FS = `precision highp float;
uniform vec2 R;uniform float T,E,P,B,H,S,stars,fog,rain,sea,mSize,mPhase,calm;uniform vec2 M;
uniform vec3 cTop,cMid,cHor,cDeep,cMoon,cTile;uniform vec4 rip[6];uniform sampler2D sky;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float A;
vec3 skyc(vec2 u){ // u.y: 0 at the horizon, 1 at the top edge
  float y=clamp(u.y,0.,1.);
  vec3 c=mix(cHor,cMid,smoothstep(0.,.42,y));c=mix(c,cTop,smoothstep(.3,1.,y));
  float cl=ns(vec2(u.x*2.2+T*.008+S,y*7.))*.6+ns(vec2(u.x*5.-T*.012,y*15.+S))*.4;
  c+=cHor*.16*smoothstep(.5,.85,cl)*(1.-y)*(.4+fog);
  vec2 d=vec2((u.x-M.x),(u.y-M.y)*H*A);float r=length(d);
  float disc=(1.-smoothstep(mSize*.95,mSize,r));
  float bite=mPhase>0.?smoothstep(mSize*.95,mSize*1.02,length(d-vec2(mPhase*mSize,mPhase*mSize*.25))):1.;
  float crat=.92+.08*ns(d*60.);
  c+=mix(cMoon,cMid*2.2,.45)*exp(-r*(6.5-2.*E))*.3+cMoon*exp(-max(0.,r-mSize)*26.)*.26;
  c=mix(c,cMoon*crat,disc*bite);
  return c;}
vec3 scene(vec2 u,float lit){
  vec3 c=skyc(u);
  if(stars>0.&&u.y>.12){vec2 g=vec2(u.x*46.,u.y*46.*H*A);vec2 i=floor(g);float s=h1(i+S);
    if(s>.93){vec2 q=fract(g)-.5-(vec2(h1(i+3.),h1(i+7.))-.5)*.6;c+=stars*vec3(.9,.95,1.)*(1.-smoothstep(0.,.13,length(q)))*(.5+.5*sin(T*(1.+s*2.)+s*90.))*smoothstep(.1,.5,u.y);}}
  float sy=u.y*H*A/.27; // shore height is a fixed share of the width
  if(sy<1.){vec4 k=texture2D(sky,vec2(u.x*.74+.1,sy));
    vec3 body=mix(cTop*.42,cHor*.5,fog*.45*(1.-sy)+.05);
    c=mix(c,body,smoothstep(.3,.7,k.r));c+=cTile*k.g*lit;}
  c=mix(c,cHor,fog*.42*exp(-u.y*9.));
  return c;}
void main(){
  vec2 f=gl_FragCoord.xy/R;A=R.y/R.x;
  float hz=1.-H;vec3 c;float lit=.42+.85*E+.35*P;
  if(f.y>=hz){c=scene(vec2(f.x,(f.y-hz)/H),lit);}
  else{
    float d=(hz-f.y)/hz;                       // 0 at the horizon, 1 at the player's feet
    float z=1./(d*1.7+.06);
    float am=(.35+.65*E)*calm;
    vec2 w=vec2((f.x-.5)*z*3.2,z*5.5);
    float n1=ns(w*vec2(1.3,1.)+vec2(T*.12,T*.5)),n2=ns(w*vec2(3.1,2.3)-vec2(T*.21,-T*.7)),n3=ns(vec2((f.x-.5)/(.035+.075*d),55.*log(1.+2.*d))+vec2(T*.33,-T*1.3));
    vec2 g2=vec2((f.x-.5)/(.028+.06*d),62.*log(1.+2.*d));
    float wave=(n1-.5)*.55+(n2-.5)*.3+(n3-.5)*.18;
    vec2 off=vec2(wave*(.018+.075*d),abs(wave)*.12*(1.+am));
    float ring=0.;
    for(int i=0;i<6;i++){vec4 q=rip[i];if(q.w<=0.)continue;
      vec2 e=vec2(f.x-q.x,(f.y-q.y)*A*1.9);float r=length(e),a=q.z;
      ring+=q.w*exp(-(r-a*.42)*(r-a*.42)*(26.-9.*a)*(26.-9.*a))*pow(1.-a,1.6);}
    off.x+=ring*.02;
    float my=d*hz/H*.92;
    vec3 rf=scene(vec2(f.x+off.x,clamp(my*.8+off.y*.35,0.,1.)),lit*.8);
    float fres=mix(.8,.17,smoothstep(0.,.75,d));
    c=mix(cDeep,rf,fres);
    // moon road: the yakamoz itself
    float mx=abs(f.x+off.x*2.2-M.x),wd=.028+mSize*.55+d*.17;
    float road=exp(-mx*mx/(wd*wd));
    float gl=smoothstep(.5-.1*E,.82,n3*.55+n2*.45)*(.55+.45*sin(n1*17.+T*2.3));
    c+=cMoon*road*(gl*(.55+.5*E)+.05)*(1.-.45*d);
    c+=cMoon*.05*smoothstep(.62,.9,n3)*(1.-d);
    // living light in the water, waking with the music
    vec3 bio=mix(cTile,vec3(.3,1.,.88),.35+.5*sea);
    float sp=smoothstep(.72-.1*B,.95,ns(g2+vec2(-T*.3,-T*1.1)));
    c+=bio*sp*(B*.55+sea*.2+P*.1)*(.25+.75*d);
    c+=mix(cTile,bio,.4)*ring*.5;
    c=mix(c,cHor,fog*.4*exp(-d*13.));
  }
  if(rain>0.){vec2 q=vec2(f.x*70.+f.y*9.,f.y*7.+T*5.5);float s=h1(floor(q)*vec2(1.,1.));vec2 k=fract(q);
    c+=vec3(.6,.75,.8)*step(.9,s)*(1.-smoothstep(0.,.5,abs(k.x-.5)*3.))*k.y*.11;}
  c+=cHor*P*.05;
  c+=(h1(gl_FragCoord.xy+fract(T))-.5)/200.;
  gl_FragColor=vec4(pow(max(c,0.),vec3(.96)),1.);}`;

export class Scene {
  constructor(canvas) {
    this.canvas = canvas; this.ok = false; this.rip = new Float32Array(24); this.slot = 0;
    this.energy = 0.35; this.targetEnergy = 0.35; this.pulse = 0; this.bloom = 0; this.time = 40; this.theme = null; this.scale = 0.5; this.horizon = 0.3; this.calm = 1;
    this.init();
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.ok = false; });
    canvas.addEventListener('webglcontextrestored', () => { this.init(); if (this.theme) this.setTheme(this.theme); this.resize(); });
  }

  init() {
    const gl = this.canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) return;
    this.gl = gl;
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    try {
      const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
      gl.useProgram(pr); this.pr = pr;
    } catch (e) { console.warn('scene shader', e); return; }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const p = gl.getAttribLocation(this.pr, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    this.u = {}; for (const k of ['R', 'T', 'E', 'P', 'B', 'H', 'S', 'M', 'stars', 'fog', 'rain', 'sea', 'mSize', 'mPhase', 'calm', 'cTop', 'cMid', 'cHor', 'cDeep', 'cMoon', 'cTile', 'rip', 'sky']) this.u[k] = gl.getUniformLocation(this.pr, k);
    this.tex = gl.createTexture(); this.ok = true;
  }

  setTheme(t) {
    this.theme = t;
    this.canvas.style.background = `linear-gradient(${['top', 'mid', 'hor', 'deep'].map((k, i) => `rgb(${t[k].map(v => Math.round(v * 255))}) ${[0, 18, 30, 60][i]}%`).join(',')})`;
    if (!this.ok) return;
    const gl = this.gl, u = this.u;
    gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawSkyline(t.shore, t.seed));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform3fv(u.cTop, t.top); gl.uniform3fv(u.cMid, t.mid); gl.uniform3fv(u.cHor, t.hor); gl.uniform3fv(u.cDeep, t.deep); gl.uniform3fv(u.cMoon, t.moon); gl.uniform3fv(u.cTile, t.tile);
    gl.uniform1f(u.stars, t.stars); gl.uniform1f(u.fog, t.fog); gl.uniform1f(u.rain, t.rain); gl.uniform1f(u.sea, t.sea); gl.uniform1f(u.S, (t.seed % 89) + 1);
    gl.uniform1f(u.mSize, t.moonSize); gl.uniform1f(u.mPhase, t.moonPhase);
  }

  resize() {
    const r = this.canvas.getBoundingClientRect(), k = Math.min(devicePixelRatio || 1, 3) * this.scale;
    const w = Math.max(2, Math.round(r.width * k)), h = Math.max(2, Math.round(r.height * k));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  // x, y in 0..1 of the screen, y from the top
  ripple(x, y, power = 1) { const o = this.slot * 4; this.rip[o] = x; this.rip[o + 1] = 1 - y; this.rip[o + 2] = 0; this.rip[o + 3] = power; this.slot = (this.slot + 1) % 6; }

  draw(dt) {
    this.time += dt; this.energy += (this.targetEnergy - this.energy) * Math.min(1, dt * 1.6);
    this.pulse *= Math.exp(-dt * 5); this.bloom *= Math.exp(-dt * 0.35);
    for (let i = 0; i < 6; i++) { const o = i * 4; if (this.rip[o + 3] > 0) { this.rip[o + 2] += dt * 1.15; if (this.rip[o + 2] >= 1) this.rip[o + 3] = 0; } }
    if (!this.ok || !this.theme) return;
    const { gl, u, canvas, theme } = this;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u.R, canvas.width, canvas.height); gl.uniform1f(u.T, this.time); gl.uniform1f(u.E, this.energy); gl.uniform1f(u.P, this.pulse); gl.uniform1f(u.B, Math.min(1.2, this.bloom));
    gl.uniform1f(u.H, this.horizon); gl.uniform1f(u.calm, this.calm); gl.uniform2f(u.M, theme.moonX, 0.66); gl.uniform4fv(u.rip, this.rip);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
