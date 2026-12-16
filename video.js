#!/usr/bin/env node
// Renders rose.js as a vertical video with sound: 1080x1920, 30 frames a second. Needs ffmpeg 7 or newer.
//   node video.js                 rose.mp4
//   node video.js --stills 5 7 15 single frames as PNG
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { Worker, isMainThread, workerData } = require('worker_threads');
const show = require('./rose.js');
const { T, COMMAND, WORDS, clamp, smooth, noise1, random } = show;
const { abs, min, max, sqrt, floor, round, sin, cos, exp, pow, tanh, PI } = Math;

const FONT = process.env.FONT || (process.platform === 'win32' ? 'C:/Windows/Fonts/consolab.ttf' : '/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf');
const W = 1080, H = 1920, FPS = 30, CW = 6, CH = 12, COLS = W / CW, ROWS = H / CH, SX = 4, SY = 6;

function ffmpeg(args, input) {
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...args], { input, maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error('ffmpeg: ' + (r.error || r.stderr));
  return r.stdout;
}

// All printable characters in one row, drawn by ffmpeg.
function atlas(dir, w, h) {
  for (let i = 1; i < 95; i++) fs.writeFileSync(path.join(dir, `c${i}`), String.fromCharCode(32 + i));
  const font = FONT.replace(/\\/g, '/').replace(/:/g, '\\\\:'), draw = [];
  for (let i = 1; i < 95; i++) draw.push(`drawtext=fontfile=${font}:textfile=c${i}:expansion=none:fontsize=${floor(w / .55)}:fontcolor=white:x=${i * w}:y=${round(h * .76)}:y_align=baseline`);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=black:s=${95 * w}x${h}:r=1:d=1`, '-vf', draw.join(','), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { cwd: dir, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error('ffmpeg: ' + r.stderr);
  const a = new Float32Array(95 * w * h);
  for (let c = 0; c < 95; c++) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) a[(c * h + y) * w + x] = r.stdout[y * 95 * w + c * w + x] / 255;
  return { a, w, h };
}

// ------------------------------------------------------------------ pictures
let img = null;
function sprite(font, ch, x0, y0, size, spin, r, g, b) {
  const { a, w, h } = font, ca = cos(spin) / size, sa = sin(spin) / size, rad = size * .5 * sqrt(w * w + h * h) + 1, base = (ch - 32) * h * w;
  for (let y = max(0, floor(y0 - rad)); y < min(H, y0 + rad + 1); y++) for (let x = max(0, floor(x0 - rad)); x < min(W, x0 + rad + 1); x++) {
    const dx = x + .5 - x0, dy = y + .5 - y0, u = dx * ca + dy * sa + w / 2 - .5, v = -dx * sa + dy * ca + h / 2 - .5;
    if (u < 0 || v < 0 || u >= w - 1 || v >= h - 1) continue;
    const i = floor(u), j = floor(v), fu = u - i, fv = v - j, o = base + j * w + i;
    const e = (a[o] * (1 - fu) + a[o + 1] * fu) * (1 - fv) + (a[o + w] * (1 - fu) + a[o + w + 1] * fu) * fv, p = (y * W + x) * 3;
    img[p] += r * e; img[p + 1] += g * e; img[p + 2] += b * e;
  }
}
function line(font, s) { // what is typed
  const x0 = (W - (s.wide + (s.y === .5 ? .5 : 0)) * font.w) / 2, y0 = H * s.y;
  if (s.y !== .5) for (let y = floor(y0 - 46); y < y0 + 46; y++) for (let x = 0; x < W; x++) { const k = 1 - .5 * s.light; for (let c = 0; c < 3; c++) img[(y * W + x) * 3 + c] *= k; }
  for (let i = 0; i < s.text.length; i++) {
    const q = (i * .618) % 1, f = max(0, s.fall - q * .5), l = s.light;
    if (s.text[i] !== ' ') sprite(font, s.text.charCodeAt(i), x0 + (i + .5) * font.w + 30 * sin(f * 3 + q * 9) * min(f, 1), y0 + 900 * (f - (1 - exp(-1.6 * f)) / 1.6), 1, (q - .5) * 3 * f, i ? l : l, i ? 1.05 * l : .42 * l, i ? 1.15 * l : .06 * l);
  }
  if (s.cursor) for (let y = floor(y0 - 34); y < y0 + 34; y++) for (let x = floor(x0 + s.text.length * font.w) + 4; x < x0 + (s.text.length + 1) * font.w - 4; x++) { const p = (y * W + x) * 3; img[p] = s.light; img[p + 1] = .42 * s.light; img[p + 2] = .06 * s.light; }
}
function lens(x0, y0, size, r, g, b) { // glow with a thin horizontal streak
  for (let y = 0; y < H; y++) {
    const dy = y - y0, streak = .5 * exp(-abs(dy) / (size * .1 + 1));
    for (let x = 0; x < W; x++) { const dx = x - x0, e = pow(1 + (dx * dx + dy * dy) / (size * size), -1.6) + streak / (1 + dx * dx / (36 * size * size)), p = (y * W + x) * 3; img[p] += r * e; img[p + 1] += g * e; img[p + 2] += b * e; }
  }
}
function soften(a, w, h, radius) { // three box blurs are close to a Gaussian
  const b = new Float32Array(a.length), k = 1 / (2 * radius + 1);
  const pass = (src, dst, n, m, sn, sm) => { for (let j = 0; j < m; j++) for (let c = 0; c < 3; c++) { let s = 0; const o = j * sm + c; for (let i = -radius; i <= radius; i++) s += src[o + clamp(i, 0, n - 1) * sn]; for (let i = 0; i < n; i++) { dst[o + i * sn] = s * k; s += src[o + min(n - 1, i + radius + 1) * sn] - src[o + max(0, i - radius) * sn]; } } };
  for (let i = 0; i < 3; i++) { pass(a, b, w, h, 3, w * 3); pass(b, a, h, w, w * 3, 3); }
  return a;
}
const GAMMA = Uint8Array.from({ length: 8193 }, (_, i) => round(255 * pow(i / 8192, 1 / 2.2)));
function develop(t, { bloom = 1, shake = 0, split = .002, flash = 0 }) { // bloom, colour split, vignette, film curve
  const w = W / 4, h = H / 4, small = new Float32Array(w * h * 3), sum = new Float32Array(w * h * 3), out = Buffer.allocUnsafe(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const p = (y * W + x) * 3, q = ((y >> 2) * w + (x >> 2)) * 3; small[q] += img[p] / 16; small[q + 1] += img[p + 1] / 16; small[q + 2] += img[p + 2] / 16; }
  for (const [radius, k] of [[2, .34], [6, .22], [19, .13]]) { const s = soften(small.slice(), w, h, radius); for (let i = 0; i < s.length; i++) sum[i] += s[i] * k * bloom; }
  const px = [0, 0, 0], mx = shake * (sin(t * 91) + .6 * sin(t * 57 + 2)), my = shake * (cos(t * 83) + .6 * sin(t * 49));
  const at = (a, aw, ah, x, y, c) => { const i = x < 0 ? 0 : x > aw - 2 ? aw - 2 : floor(x), j = y < 0 ? 0 : y > ah - 2 ? ah - 2 : floor(y), u = clamp(x - i), v = clamp(y - j), p = (j * aw + i) * 3 + c, q = p + aw * 3; return (a[p] * (1 - u) + a[p + 3] * u) * (1 - v) + (a[q] * (1 - u) + a[q + 3] * u) * v; };
  for (let y = 0; y < H; y++) { const ny = y / H - .5; for (let x = 0; x < W; x++) {
    const nx = x / W - .5, rr = nx * nx + ny * ny, dim = 1 - .55 * rr;
    for (let c = 0; c < 3; c++) { const k = 1 + (c - 1) * split * (.15 + rr), sx = (nx * k + .5) * W + mx, sy = (ny * k + .5) * H + my; px[c] = (at(img, W, H, sx, sy, c) + at(sum, w, h, sx / 4 - .375, sy / 4 - .375, c)) * dim + flash; }
    const grey = .3 * px[0] + .5 * px[1] + .2 * px[2];
    for (let c = 0; c < 3; c++) { // deep colour, then the film curve
      let v = max(0, grey + (px[c] - grey) * 1.08); v = v * v / (v + .030); v = v * (1 + .12 * v) / (1 + .62 * v) * 1.10; out[(y * W + x) * 3 + c] = GAMMA[v >= 1 ? 8192 : floor(v * 8192)];
    }
  } }
  return out;
}

function painter(dir) {
  show.prepare();
  const tiny = atlas(dir, CW, CH), code = atlas(dir, 18, 36), big = atlas(dir, 44, 88), table = show.inkTable(SX, SY), lc = W / 18, lr = floor(H / 36) + 1, letters = show.sourceLetters(lc, lr);
  const ch = new Uint8Array(COLS * ROWS), ink = new Float32Array(ch.length * 3), back = new Float32Array(ch.length * 3), last = new Uint8Array(ch.length), at = {};
  img = new Float32Array(W * H * 3);
  return t => {
    const since = (t0, k) => (t >= t0 ? exp(-(t - t0) * k) : 0), light = show.worldLight(t); let hit = 0;
    img.fill(0);
    if (light > 0) {
      const s = show.paint(t, COLS * SX, ROWS * SY, { rich: true }); hit = s.hit;
      for (let i = 0; i < s.rgb.length; i++) s.rgb[i] *= light;
      show.toLetters(COLS, ROWS, SX, SY, 1.5, table, ch, ink, back, last, .19);
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
        const o = (r * COLS + c) * 3, g = (ch[r * COLS + c] - 32) * CH * CW;
        for (let y = 0; y < CH; y++) for (let x = 0; x < CW; x++) { const a = tiny.a[g + y * CW + x], p = ((r * CH + y) * W + c * CW + x) * 3; for (let q = 0; q < 3; q++) img[p + q] = ink[o + q] * a + back[o + q] * (1 - a); }
      }
    }
    if (t > T.enter && t < 4.6) for (let k = 0; k < 4; k++) for (const l of letters) if (show.letterAt(l, t - k / 100, lc, lr, at)) sprite(code, at.ch, at.x * 18, at.y * 36, at.size, at.spin, at[0] / 4, at[1] / 4, at[2] / 4);
    const s = show.typed(t);
    if (s) {
      if (t > T.enter && t < 2.4) { const k = 1 - .88 * s.light; for (let i = (H / 2 - 60) * W * 3; i < (H / 2 + 60) * W * 3; i++) img[i] *= k; }
      line(big, s);
    }
    return develop(t, { bloom: 1.15 + .25 * hit, split: .0015 + .004 * hit, flash: .05 * since(T.enter, 14) });
  };
}

// ------------------------------------------------------------------ sound: everything is synthesized here
function sound(file) {
  const sr = 48000, n = round(T.end * sr), rnd = random(4), gauss = () => sqrt(-2 * Math.log(rnd() + 1e-9)) * cos(2 * PI * rnd());
  const bus = () => [new Float64Array(n), new Float64Array(n)], dry = bus(), wet = bus(), tone = note => 440 * pow(2, (note - 69) / 12);
  const make = (sec, f) => { const a = new Float64Array(floor(sec * sr)); for (let i = 0; i < a.length; i++) a[i] = f(i / sr, i); return a; };
  const put = (to, a, at, gain = 1, pan = 0) => { const o = floor(at * sr), l = gain * sqrt((1 - pan) / 2), r = gain * sqrt((1 + pan) / 2); if (o < 0) return; for (let i = 0; i < a.length && o + i < n; i++) { to[0][o + i] += a[i] * l; to[1][o + i] += a[i] * r; } };
  const band = (a, lo, hi) => { // one high-pass and one low-pass
    for (const [f, high] of [[lo, true], [hi, false]]) {
      const w = 2 * PI * f / sr, q = sin(w) / 1.4142, c = cos(w), a0 = 1 + q, b1 = high ? -(1 + c) : 1 - c, b0 = high ? (1 + c) / 2 : b1 / 2; let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < a.length; i++) { const x = a[i], y = (b0 * x + b1 * x1 + b0 * x2 + 2 * c * y1 - (1 - q) * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; a[i] = y; }
    }
    return a;
  };
  const hiss = (sec, lo, hi, env) => { const a = band(make(sec, gauss), lo, hi); for (let i = 0; i < a.length; i++) a[i] *= env(i / sr); return a; };
  const bell = (note, sec = 1.6) => { const f = 2 * PI * tone(note); return make(sec, t => min(1, t * 900) * (sin(f * t) * exp(-t * 2.8) + .55 * sin(2 * f * t) * exp(-t * 4) + .3 * sin(3.01 * f * t) * exp(-t * 6) + .2 * sin(4.17 * f * t) * exp(-t * 9) + .1 * sin(6.8 * f * t) * exp(-t * 14))); };
  const drum = size => { let ph = 0; const a = make(.7 + 1.8 * size, t => { ph += 2 * PI * (38 + 75 * exp(-t * (14 - 6 * size))) / sr; return tanh(2.2 * sin(ph) * exp(-t * (5 - 2.2 * size))); }), b = hiss(.7 + 1.8 * size, 60, 1400, t => .7 * exp(-t * 8)); return a.map((v, i) => v + b[i]); };
  const sweep = (from, to, f) => { for (let i = floor(from * sr); i < min(n, to * sr); i++) f(i, (i / sr - from) / (to - from)); };

  show.prepare(); const hits = show.wounds().map(w => w.hit), click = () => hiss(.05, 1500, 6000, t => exp(-t * 160));
  for (let i = 0; i < COMMAND.length; i++) put(dry, click(), .12 + .62 * i / COMMAND.length, .20, rnd() * .6 - .3);
  for (let i = 1; i <= WORDS.length; i++) put(dry, click(), T.words + 1.4 * i / WORDS.length, .07);
  // the letters swirl together: a breath of air
  put(wet, hiss(3.2, 300, 2600, t => pow(sin(PI * clamp(t / 3.2)), 2)), T.enter + .2, .22); put(wet, hiss(2.4, 2000, 9000, t => pow(clamp(t / 2.2), 3) * clamp((2.4 - t) / .3)), 1.7, .07);
  // slow strings, one chord melts into the next
  const pad = (at, sec, notes, gain) => { for (const note of notes) for (const pan of [-.75, .75]) { const f = 2 * PI * tone(note) * (1 + pan * .0028), p = [1, 2, 3, 4, 5].map(() => rnd() * 6); put(wet, make(sec, t => smooth(t / (sec * .4)) * smooth((sec - t) / (sec * .4)) * (1 + .12 * sin(t * 4.6 + pan)) * p.reduce((s, q, h) => s + sin(f * (h + 1) * t + q) / pow(h + 1, 1.7), 0)), at, gain, pan); } };
  pad(1.6, 4.6, [45, 52, 57, 60], .045); pad(4.2, 4.4, [41, 53, 57, 64], .055); pad(6.6, 4.0, [43, 50, 59, 62], .055); pad(8.8, 3.0, [45, 52, 60], .035); pad(11.0, 4.2, [38, 53, 57, 62, 65], .060); pad(13.6, 4.6, [45, 52, 57, 60, 64], .055);
  // single notes, like a music box in a large hall
  for (const [at, note, g] of [[2.6, 69, .5], [3.3, 72, .5], [4.1, 76, .7], [5.0, 74, .6], [5.7, 77, .8], [6.5, 76, .7], [7.2, 71, .6], [7.9, 74, .7], [8.7, 72, .5], [9.5, 69, .4], [11.9, 77, .7], [12.6, 76, .6], [13.3, 74, .6], [14.4, 72, .6], [15.1, 71, .5], [15.8, 69, .7], [16.9, 64, .4]]) put(wet, bell(note, 2.6), at, .15 * g, rnd() - .5);
  // a slow heart under it all, it stops while the drop falls
  for (const at of [4.4, 5.8, 7.2, 8.5, 9.5, 12.4, 13.8, 15.2]) for (const [d, g] of [[0, .5], [.24, .34]]) put(dry, make(.4, t => sin(2 * PI * (44 + 16 * exp(-t * 26)) * t) * exp(-t * 10) * min(1, t * 120)), at + d, g);
  // drops: a low body, then the bright ring of a bubble
  hits.forEach((at, i) => { const g = i ? .55 : 1; let ph = 0; put(wet, make(.5, t => { ph += 2 * PI * (520 + 1500 * (1 - exp(-t * 16))) / sr; return sin(ph) * exp(-t * 17) * min(1, t * 400); }), at + .05, .34 * g); put(dry, make(.9, t => sin(2 * PI * (52 + 40 * exp(-t * 18)) * t) * exp(-t * 5)), at, .85 * g); put(wet, hiss(.5, 900, 6000, t => exp(-t * 13)), at, .16 * g); if (!i) { put(wet, bell(81, 3), at + .06, .12); put(wet, bell(57, 3), at, .22); for (let k = 0; k < 9; k++) put(wet, make(.14, t => sin(2 * PI * (1300 + 900 * rnd() * 0 + 160 * k) * t) * exp(-t * 34) * min(1, t * 500)), at + .5 + .09 * k + .05 * rnd(), .07, rnd() * 1.6 - .8); } });
  const hall = (x, spread) => { // eight combs and four all-passes
    const out = new Float64Array(n), lines = [1557, 1617, 1491, 1422, 1277, 1356, 1188, 1116].map(d => ({ b: new Float64Array(d + spread), i: 0, s: 0 })), all = [556, 441, 341, 225].map(d => ({ b: new Float64Array(d + spread), i: 0 }));
    for (let i = 0; i < n; i++) {
      let s = 0; const v = x[i] * .03;
      for (const l of lines) { const y = l.b[l.i]; l.s = y * .75 + l.s * .25; l.b[l.i] = v + l.s * .86; l.i = (l.i + 1) % l.b.length; s += y; }
      for (const l of all) { const y = l.b[l.i]; l.b[l.i] = s + y * .5; s = y - s; l.i = (l.i + 1) % l.b.length; }
      out[i] = s;
    }
    return out;
  };
  let peak = 0; const mix = [0, 1].map(c => { const r = hall(wet[c], c * 23); return r.map((v, i) => { const t = i / sr, y = tanh((dry[c][i] + .85 * wet[c][i] + 1.6 * v) * 1.25) * min(1, (T.end - t) / .5); peak = max(peak, abs(y)); return y; }); });
  const raw = Buffer.alloc(n * 4); for (let i = 0; i < n; i++) { raw.writeInt16LE(round(mix[0][i] / peak * 30000), i * 4); raw.writeInt16LE(round(mix[1][i] / peak * 30000), i * 4 + 2); }
  ffmpeg(['-f', 's16le', '-ar', String(sr), '-ac', '2', '-i', '-', file], raw);
}

// ------------------------------------------------------------------ workers render pieces of the film, ffmpeg joins them
const RAW = ['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${W}x${H}`, '-r', String(FPS), '-i', '-'];
async function piece({ dir, id, from, to }) {
  const draw = painter(path.join(dir, String(id))), ff = spawn('ffmpeg', ['-y', '-v', 'error', ...RAW, '-c:v', 'libx264rgb', '-preset', 'ultrafast', '-crf', '4', path.join(dir, `${id}.mkv`)], { stdio: ['pipe', 'inherit', 'inherit'] });
  const end = new Promise((ok, no) => ff.on('close', c => (c ? no(new Error('ffmpeg ' + c)) : ok())));
  for (let i = from; i < to; i++) if (!ff.stdin.write(draw(i / FPS))) await new Promise(ok => ff.stdin.once('drain', ok));
  ff.stdin.end(); await end;
}
async function main() {
  const args = process.argv.slice(2), still = args.indexOf('--stills'), where = path.resolve(args.includes('--out') ? args[args.indexOf('--out') + 1] : path.join(__dirname, 'rose.mp4')), dir = fs.mkdtempSync(path.join(path.dirname(where), 'tmp-')); // pieces need about 2 GB
  try {
    if (still >= 0) {
      const draw = painter(dir);
      for (const a of args.slice(still + 1)) { const t = Number(a); if (Number.isNaN(t)) break; const t1 = Date.now(), f = draw(t); console.log(a, Date.now() - t1, 'ms'); ffmpeg([...RAW, '-frames:v', '1', path.join(path.dirname(where), `still_${a.padStart(5, '0')}.png`)], f); }
      return;
    }
    const total = round(T.end * FPS), crew = clamp(os.cpus().length - 2, 1, 6), jobs = [];
    for (let id = 0; id < crew; id++) {
      fs.mkdirSync(path.join(dir, String(id)));
      jobs.push(new Promise((ok, no) => new Worker(__filename, { workerData: { film: true, dir, id, from: floor(total * id / crew), to: floor(total * (id + 1) / crew) } }).on('error', no).on('exit', c => (c ? no(new Error('worker ' + c)) : ok()))));
    }
    sound(path.join(dir, 'sound.wav'));
    await Promise.all(jobs);
    fs.writeFileSync(path.join(dir, 'list.txt'), jobs.map((_, i) => `file '${i}.mkv'`).join('\n'));
    ffmpeg(['-f', 'concat', '-i', path.join(dir, 'list.txt'), '-i', path.join(dir, 'sound.wav'), '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-c:v', 'libx264', '-preset', 'slow', '-crf', '19', '-maxrate', '20M', '-bufsize', '40M', '-pix_fmt', 'yuv420p',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-af', 'volume=-2.4dB', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', where]);
    console.log(where);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

if (!isMainThread && workerData && workerData.film) piece(workerData).catch(e => { throw e; });
else if (require.main === module) main().catch(e => { console.error(e); process.exitCode = 1; });
