// Sound sphere: Spectrum bars' feed (48 bands of 0–100, ~30 frames a second from SpectrumAnalyzer.cs) drawn as a
// sphere of dots that swells, ripples and throws sparks with the music. Plain WebGL with no library, so it works
// offline on a phone that only has the USB cable. It rides on Spectrum bars' capture lease (spectrum.js): while a
// sphere is on screen the agent keeps capturing, and the frames arrive as the same "spectrum" events.
import { W } from '../registry.js';
import { h, D, t, DEFAULT_AMBIENT } from '../main.js';
import { mountedBars, shows, ambientStops } from './spectrum.js';

const BANDS = 48;
const DENSITY = { low: 60, medium: 95, high: 150 }; // latitude rings: about 4.6k, 11k and 29k dots
const PALETTES = {                                   // top, middle, bottom of the sphere
  aurora: ['#4db8ff', '#c0479d', '#ff9a3c'],
  fire: ['#fde047', '#f97316', '#b91c1c'],
  ice: ['#f0f9ff', '#22d3ee', '#2563eb'],
};

const VERT = `
attribute vec3 aPos;
attribute vec2 aSeed;
uniform mat4 uMV, uProj;
uniform mat3 uNM;
uniform float uTime, uBass, uMid, uHigh, uDisp, uNoise, uScatter, uSize, uPR, uSens, uRef, uCam;
uniform sampler2D uSpec;
uniform vec3 uC1, uC2, uC3;
varying vec3 vCol;
varying float vA;
float hash(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float vn(vec3 x){
  vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
void main(){
  vec3 n=normalize(aPos);
  float lat=n.y*.5+.5;
  float tt=uTime*.12;
  float f=vn(n*uNoise+tt)-.5;
  float rg=1.-abs(vn(n*uNoise*2.1-tt*1.7)*2.-1.); rg*=rg;
  float bin=clamp(lat*.88+.25*f,0.,1.);
  float spec=texture2D(uSpec,vec2(bin,.5)).r*uSens;
  float d=f*uDisp*.5+rg*uDisp*.22*(.5+uMid*2.)+spec*uDisp*.9+uBass*.12;
  float sc=step(.5,aSeed.x)*pow(aSeed.y,2.5);
  d+=sc*uScatter*(.1+spec*.9+uHigh*1.1);
  vec3 p=n*(1.+d);
  vec4 mv=uMV*vec4(p,1.);
  gl_Position=uProj*mv;
  float nz=abs(normalize(uNM*n).z);
  float rim=max(1.-nz,0.);
  vec3 c=lat<.5?mix(uC3,uC2,lat*2.):mix(uC2,uC1,(lat-.5)*2.);
  c=mix(c,vec3(.05,.2,.32),pow(nz,2.5)*.75);
  vCol=c*(.8+spec*.9);
  vA=(.2+.8*pow(rim,1.6)+spec*.3)*(1.-.5*sc);
  float star=step(.99,fract(aSeed.x*37.7));
  float tw=.5+.5*sin(uTime*2.+aSeed.x*60.);
  vCol=mix(vCol,vec3(1.),star); vA=mix(vA,.35+.65*tw,star);
  gl_PointSize=uSize*uPR*uRef*(1.+spec*.9+star*.8)*(uCam/-mv.z);
}`;
const FRAG = `
precision mediump float;
varying vec3 vCol;
varying float vA;
void main(){
  float d=length(gl_PointCoord-.5);
  if(d>.5) discard;
  gl_FragColor=vec4(vCol,(1.-smoothstep(.12,.5,d))*vA);
}`;

// column-major matrices, just enough for a spinning sphere and a camera
const rotX = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, s, 0, -s, c]; };
const rotY = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, -s, 0, 1, 0, s, 0, c]; };
const mul3 = (A, B) => {
  const C = new Array(9);
  for (let col = 0; col < 3; col++) for (let row = 0; row < 3; row++) {
    C[col * 3 + row] = A[row] * B[col * 3] + A[3 + row] * B[col * 3 + 1] + A[6 + row] * B[col * 3 + 2];
  }
  return C;
};
const persp = (fovDeg, aspect, near, far) => {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
};
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const num = (v, d, lo, hi) => { const n = +v; return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };

W.sphere = {
  needs: ['spectrum'],
  create(box, ctx) {
    const o = ctx.o;
    const me = { box, page: ctx.page };
    mountedBars.add(me);
    const S = {
      sens: num(o.sensitivity, 1, 0.2, 3), disp: num(o.displacement, 0.5, 0, 1), scatter: num(o.scatter, 0.9, 0, 3),
      size: num(o.pointSize, 1.9, 0.5, 4), rot: num(o.rotation, 0.1, 0, 1), fps: String(o.fps) === '60' ? 60 : 30,
    };
    const style = PALETTES[o.style] || o.style === 'single' || o.style === 'album' ? o.style : 'aurora';
    const single = /^#[0-9a-f]{6}$/i.test(o.color || '') ? o.color : '#2dd4bf';
    let ambient = null, palette = style === 'single' ? [single, single, single] : PALETTES[style] || PALETTES.aurora;

    const canvas = h('canvas', 'sph-canvas');
    const wrap = h('div', 'sph-wrap', canvas);
    const msg = h('div', 'sph-msg', t('w.spectrum.waiting'));
    if (o.title) box.append(h('div', 'w-title', o.title));
    box.append(wrap, msg);

    // the dots: rings of latitude with evenly spaced dots, each with two random seeds (sparks and stars)
    const R = DENSITY[o.density] || DENSITY.medium;
    const P = [];
    for (let i = 0; i <= R; i++) {
      const lat = -Math.PI / 2 + (Math.PI * i) / R, c = Math.cos(lat), m = Math.max(1, Math.round(2 * R * c));
      for (let j = 0; j < m; j++) {
        const lon = (2 * Math.PI * j) / m;
        P.push(Math.cos(lon) * c, Math.sin(lat), Math.sin(lon) * c, Math.random(), Math.random());
      }
    }
    const dots = new Float32Array(P), count = dots.length / 5;

    const specBytes = new Uint8Array(BANDS);     // what the shader samples
    const target = new Float32Array(BANDS);      // the latest frame, 0–100
    const spec = new Float32Array(BANDS);        // 0–255, falls smoothly between frames
    let gl = null, prog = null, tex = null, U = {}, ready = false, dead = false;
    let W2 = 1, H2 = 1, dpr = 1, cssMin = 300, raf = 0, last = 0, lastDraw = 0, rot = 0, bass = 0, mid = 0, high = 0;
    const t0 = performance.now();

    const shader = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      return s;
    };
    const applyColors = () => {
      if (!ready) return;
      gl.uniform3fv(U.uC1, rgb(palette[0])); gl.uniform3fv(U.uC2, rgb(palette[1])); gl.uniform3fv(U.uC3, rgb(palette[2]));
    };
    const setup = () => {
      try {
        if (gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) < 1) throw new Error('no vertex textures');
        prog = gl.createProgram();
        gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
        gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) || 'link');
        gl.useProgram(prog);
        U = {};
        for (const k of ['uMV', 'uProj', 'uNM', 'uTime', 'uBass', 'uMid', 'uHigh', 'uDisp', 'uNoise', 'uScatter', 'uSize', 'uPR',
          'uSens', 'uRef', 'uCam', 'uSpec', 'uC1', 'uC2', 'uC3']) U[k] = gl.getUniformLocation(prog, k);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, dots, gl.STATIC_DRAW);
        const aPos = gl.getAttribLocation(prog, 'aPos'), aSeed = gl.getAttribLocation(prog, 'aSeed');
        gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 20, 0);
        gl.enableVertexAttribArray(aSeed); gl.vertexAttribPointer(aSeed, 2, gl.FLOAT, false, 20, 12);
        tex = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, BANDS, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, specBytes);
        gl.uniform1i(U.uSpec, 0);
        gl.uniform1f(U.uNoise, 2.2);
        gl.uniform1f(U.uDisp, S.disp); gl.uniform1f(U.uScatter, S.scatter); gl.uniform1f(U.uSize, S.size); gl.uniform1f(U.uSens, S.sens);
        gl.disable(gl.DEPTH_TEST);
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE); // additive, and the alpha adds up for the card behind
        gl.clearColor(0, 0, 0, 0);
        ready = true;
        applyColors();
        return true;
      } catch (e) {
        ready = false; dead = true;
        msg.textContent = 'WebGL ✗'; msg.hidden = false;
        return false;
      }
    };

    gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' })
      || canvas.getContext('experimental-webgl', { alpha: true, antialias: false, premultipliedAlpha: true });
    if (!gl) { dead = true; msg.textContent = 'WebGL ✗'; msg.hidden = false; } else setup();
    // a WebView may take the GL context away (memory pressure, the app in the background): build everything again
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); ready = false; });
    canvas.addEventListener('webglcontextrestored', () => { if (!dead && setup()) { resize(); kick(); } });

    const resize = () => {
      if (!box.isConnected) return ro.disconnect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.max(1, wrap.clientWidth), ch = Math.max(1, wrap.clientHeight);
      W2 = Math.max(1, Math.round(cw * dpr)); H2 = Math.max(1, Math.round(ch * dpr));
      canvas.width = W2; canvas.height = H2;
      cssMin = Math.min(cw, ch);
      kick();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    const step = (now) => {
      raf = 0;
      if (!box.isConnected || !ready || gl.isContextLost()) return;
      // not on screen (another page, the night screen, a hidden stack card, a panel nobody sees): stop; the check below restarts it
      if (!shows(me)) { last = 0; return; }
      const live = Date.now() - (D.spectrumAt || 0) < 600;
      const gap = 1000 / (live ? S.fps : 20); // a calm sphere needs fewer frames than a loud one
      if (now - lastDraw < gap - 2) { raf = requestAnimationFrame(step); return; }
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now; lastDraw = now;
      const time = (now - t0) / 1000;

      if (style === 'album') {
        const a = document.documentElement.style.getPropertyValue('--ambient').trim() || DEFAULT_AMBIENT;
        if (a !== ambient) { ambient = a; const s = ambientStops(a); palette = [s[2][1], s[1][1], s[0][1]]; applyColors(); }
      }

      // bands: jump up with the music, fall smoothly, never below a faint ripple so a quiet sphere still breathes
      const fall = Math.pow(0.86, dt * 60);
      for (let i = 0; i < BANDS; i++) {
        const idle = (0.5 + 0.5 * Math.sin(i * 0.24 - time * 0.9)) * 26 + 6;
        const v = Math.max(live ? target[i] * 2.55 : 0, spec[i] * fall, idle);
        spec[i] = v;
        specBytes[i] = Math.min(255, v);
      }
      const avg = (a, b) => { let s = 0; for (let k = a; k < b; k++) s += spec[k]; return s / (b - a) / 255; };
      const ease = (cur, tgt) => cur + (tgt - cur) * (1 - Math.pow(1 - (tgt > cur ? 0.5 : 0.12), dt * 60));
      bass = ease(bass, avg(0, 11)); mid = ease(mid, avg(11, 31)); high = ease(high, avg(31, BANDS));
      rot += dt * S.rot * (1 + bass * 2.5);

      const aspect = W2 / H2, camZ = 4.8 / Math.min(1, aspect);
      const M = mul3(rotX(0.1 + Math.sin(time * 0.2) * 0.04), rotY(rot));
      gl.viewport(0, 0, W2, H2);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniformMatrix4fv(U.uMV, false, [M[0], M[1], M[2], 0, M[3], M[4], M[5], 0, M[6], M[7], M[8], 0, 0, 0, -camZ, 1]);
      gl.uniformMatrix3fv(U.uNM, false, M);
      gl.uniformMatrix4fv(U.uProj, false, persp(42, aspect, 0.1, 50));
      gl.uniform1f(U.uTime, time); gl.uniform1f(U.uBass, bass); gl.uniform1f(U.uMid, mid); gl.uniform1f(U.uHigh, high);
      gl.uniform1f(U.uPR, dpr); gl.uniform1f(U.uRef, Math.max(0.45, Math.min(1.2, cssMin / 720))); gl.uniform1f(U.uCam, camZ);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, BANDS, 1, gl.LUMINANCE, gl.UNSIGNED_BYTE, specBytes);
      gl.drawArrays(gl.POINTS, 0, count);
      raf = requestAnimationFrame(step);
    };
    function kick() { if (!raf && ready && !dead && shows(me)) raf = requestAnimationFrame(step); }

    // the hint only while no frames arrive (also says when the agent cannot capture); the same check restarts the loop
    // when the sphere is on screen again after its page was away
    const timer = setInterval(() => {
      if (!box.isConnected) return clearInterval(timer);
      if (!dead) {
        const stale = Date.now() - (D.spectrumAt || 0) > 3000;
        msg.textContent = t(D.spectrumShown === false ? 'w.spectrum.save' : D.spectrumOk === false ? 'w.spectrum.unavailable' : 'w.spectrum.waiting');
        msg.hidden = !stale;
      }
      kick();
    }, 500);

    return {
      update() {
        const src = D.spectrum;
        if (!src || !src.length) return;
        // the agent's bands into ours: the loudest band in each range (a no-op while both are 48)
        for (let i = 0; i < BANDS; i++) {
          const a = Math.floor(i * src.length / BANDS), b = Math.max(a + 1, Math.floor((i + 1) * src.length / BANDS));
          let m = 0;
          for (let k = a; k < b; k++) m = Math.max(m, src[k] || 0);
          target[i] = Math.max(0, Math.min(100, m));
        }
        if (!dead) msg.hidden = true;
        kick();
      },
      destroy() {
        clearInterval(timer);
        if (raf) cancelAnimationFrame(raf);
        raf = 0; dead = true; ready = false;
        ro.disconnect();
        mountedBars.delete(me);
        const lose = gl && gl.getExtension && gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      },
    };
  },
};
