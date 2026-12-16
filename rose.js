#!/usr/bin/env node
// Rose: a flower opens over black water and bleeds, in your terminal. Real 3D, drawn with letters.
'use strict';
const os = require('os');
const fs = require('fs');
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const { abs, min, max, sqrt, floor, round, sin, cos, exp, atan2, pow, PI } = Math;

const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const smooth = v => { const t = clamp(v); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const noise1 = i => { const n = sin(i * 12.9898) * 43758.5453; return n - floor(n); };
const random = seed => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = sqrt(dot(a, a)) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ------------------------------------------------------------------ the story, in seconds
const T = { enter: .95, gather: 1.7, grow: 2.2, bloom: 4.0, open: 8.4, words: 14.4, fade: 17.0, black: 17.8, end: 18.6 };
const COMMAND = 'node rose.js', WORDS = 'even beauty bleeds';
const GRAVITY = 4.0; // time runs slowly here
// Where the blood runs: direction of the petal seen from above, when it starts to run, when the drop starts to grow, when it falls.
const WOUNDS = [{ way: -1.45, run: 7.2, bead: 8.9, fall: 10.1 }, { way: 3.75, run: 10.6, bead: 12.0, fall: 12.9 }, { way: 5.75, run: 11.6, bead: 13.2, fall: 14.1 }, { way: -1.45, run: 7.2, bead: 14.2, fall: 15.3 }];
const FALLING = [{ t: 12.3, x: .75, z: -.5, spin: 1 }, { t: 13.6, x: -.8, z: -.25, spin: -1.3 }]; // loose petals

//              time  around height far  look at          zoom
const CAMERA = [[1.5, -1.25, .10, 4.6, 0, 1.15, 0, .42], [4.4, -.75, .16, 4.1, 0, 1.75, 0, .42], [6.6, -.25, .58, 3.1, 0, 2.28, 0, .42], [8.6, .10, .40, 2.6, .05, 2.25, 0, .42], [10.0, .26, .24, 2.3, 0, 2.2, 0, .42], [11.3, .40, .22, 2.4, 0, 2.2, 0, .42], [13.4, .62, .24, 3.7, 0, 1.6, 0, .42], [15.2, .85, .20, 4.2, 0, 1.30, 0, .42], [18, 1.10, .18, 4.6, 0, 1.28, 0, .42]];
function track(keys, t) { // monotone cubic through [time, ...values]
  const n = keys.length, out = []; t = clamp(t, keys[0][0], keys[n - 1][0]); let i = 0; while (i < n - 2 && t > keys[i + 1][0]) i++;
  const a = keys[i], b = keys[i + 1], h = b[0] - a[0], s = (t - a[0]) / h, s2 = s * s, s3 = s2 * s;
  for (let c = 1; c < a.length; c++) {
    const slope = k => { if (k === 0 || k === n - 1) return 0; const l = (keys[k][c] - keys[k - 1][c]) / (keys[k][0] - keys[k - 1][0]), r = (keys[k + 1][c] - keys[k][c]) / (keys[k + 1][0] - keys[k][0]); return l * r <= 0 ? 0 : 2 * l * r / (l + r); };
    out.push((2 * s3 - 3 * s2 + 1) * a[c] + (s3 - 2 * s2 + s) * h * slope(i) + (3 * s2 - 2 * s3) * b[c] + (s3 - s2) * h * slope(i + 1));
  }
  return out;
}

// ------------------------------------------------------------------ surfaces: every thing is a grid of points with smooth normals
const MOST = 120000; // points
const pos = new Float32Array(MOST * 3), nor = new Float32Array(MOST * 3), tex = new Float32Array(MOST * 2), mat = new Uint8Array(MOST), tri = new Uint32Array(MOST * 6);
let points = 0, triangles = 0; const P3 = [0, 0, 0];
const STEM = 1, LEAF = 2, BLOOD = 3, DEW = 4, PETAL = 10;
let rich = false; // the film gets finer surfaces than the live show
function grid(nu, nv, shape, material) { // shape(u, v) puts a point into P3, u and v are 0..1
  const base = points, w = nu + 1;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { shape(i / nu, j / nv); const p = points++; pos[p * 3] = P3[0]; pos[p * 3 + 1] = P3[1]; pos[p * 3 + 2] = P3[2]; tex[p * 2] = i / nu; tex[p * 2 + 1] = j / nv; mat[p] = material; }
  const ring = abs(pos[base * 3 + (nv >> 1) * w * 3] - pos[base * 3 + ((nv >> 1) * w + nu) * 3]) + abs(pos[base * 3 + 2 + (nv >> 1) * w * 3] - pos[base * 3 + 2 + ((nv >> 1) * w + nu) * 3]) < 1e-5;
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const l = (base + j * w + (i ? i - 1 : ring ? nu - 1 : 0)) * 3, r = (base + j * w + (i < nu ? i + 1 : ring ? 1 : nu)) * 3, d = (base + max(0, j - 1) * w + i) * 3, u = (base + min(nv, j + 1) * w + i) * 3, o = (base + j * w + i) * 3;
    const ax = pos[r] - pos[l], ay = pos[r + 1] - pos[l + 1], az = pos[r + 2] - pos[l + 2], bx = pos[u] - pos[d], by = pos[u + 1] - pos[d + 1], bz = pos[u + 2] - pos[d + 2]; let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx; const n = sqrt(x * x + y * y + z * z) || 1;
    nor[o] = x / n; nor[o + 1] = y / n; nor[o + 2] = z / n;
    if (i < nu && j < nv) { const q = base + j * w + i, k = triangles * 3; tri[k] = q; tri[k + 1] = q + 1; tri[k + 2] = q + w; tri[k + 3] = q + 1; tri[k + 4] = q + w + 1; tri[k + 5] = q + w; triangles += 2; }
  }
}
// A round body around an upright axis: side(v) gives [radius, height].
const turned = (c, nu, nv, side, material) => grid(nu, nv, (u, v) => { const [r, y] = side(v), a = u * 2 * PI; P3[0] = c[0] + r * cos(a); P3[1] = c[1] + y; P3[2] = c[2] + r * sin(a); }, material);
const ball = (c, r, material, stretch = 0) => turned(c, 18, 14, v => { const a = v * PI; return [r * sin(a) * (1 - stretch * .55 * (1 + cos(a)) / 2), r * cos(a) * (cos(a) > 0 ? 1 + stretch * 1.5 : 1)]; }, material);

// ------------------------------------------------------------------ the flower
const N = 40, STEPS = 28; // petals, and points on the side view of one petal
const grown = t => smooth((t - T.grow) / 2.6), sway = t => .035 * sin(t * .8) + .018 * sin(t * 1.37 + 1);
function stemAt(h, t) { const s = sway(t) * h * h; return [.16 * sin(h * 2.6) * (1 - h) * 1.6 + s, 2.02 * h, .12 * sin(h * 4.1) * (1 - h) + s * .4]; }
function flowerAt(t) {
  const g = max(.02, grown(t)), o = stemAt(g, t), open = smooth((t - 4) / 4), up = unit([.10 * open + sway(t) * .8, 1, -.30 * open]), x = unit(cross([0, 0, 1], up)), z = cross(x, up);
  return { o, up, x, z: [-z[0], -z[1], -z[2]], size: .16 + .84 * smooth((t - T.grow) / 3.6) };
}
function petalAt(i, t) {
  const k = i / (N - 1), far = clamp((t - T.bloom) / (T.open - T.bloom)), o = smooth(far * 1.65 - (1 - k) * .62), breath = .012 * sin(t * 1.1 + i), L = mix(.58, 1.10, pow(k, .8)) * mix(.80, 1, o), r = new Float32Array(STEPS + 1), y = new Float32Array(STEPS + 1);
  const base = mix(mix(.55, 1.0, k), mix(.60, 1.52, k), o), lean = mix(mix(.02, -.34, k), mix(.05, 1.36, pow(k, 1.25)), o) + breath, curl = o * mix(.12, 1.45, pow(k, 1.3)); let a = .015 + .045 * k, b = .10 * (1 - k);
  for (let s = 0; s <= STEPS; s++) { r[s] = max(.008, a); y[s] = b; const v = (s + .5) / STEPS, f = mix(base, lean, smooth(v / .55)) + curl * smooth((v - .60) / .42); a += sin(f) * L / STEPS; b += cos(f) * L / STEPS; }
  return { i, k, o, r, y, way: i * 2.39996, wide: mix(.36, .74, k) * mix(.85, 1, o) };
}
function onPetal(p, F, u, v) { // u is -1..1 across, v is 0..1 from the heart to the tip
  const e = abs(u), s = v * (1 - .30 * pow(e, 2.5) + .035 * exp(-u * u * 40) + .010 * sin(u * 17 + p.i * 3) + .006 * sin(u * 41 + p.i)) / 1.035, q = s * STEPS, i = min(STEPS - 1, floor(q)), f = q - i; let r = p.r[i] * (1 - f) + p.r[i + 1] * f, y = p.y[i] * (1 - f) + p.y[i + 1] * f;
  const w = p.wide * pow(sin(PI / 2 * min(1, s * 1.25 + .06)), .8), a = p.way + clamp(u * w / max(r, .085), -2.5, 2.5), open = p.o * p.k;
  r += .05 * u * (1 - .6 * p.k) + open * .030 * sin(u * 6 + p.i * 2.1) * s * s; y += open * (.030 * sin(u * 8 + p.i * 1.3) * s * s * s + .016 * sin(u * 21 + p.i * 2.7) * pow(s, 7) - .13 * u * u * s * s) + (1 - open) * .05 * u * u * s; r = max(.004, r);
  const x = r * cos(a) * F.size, z = r * sin(a) * F.size; y *= F.size; P3[0] = F.o[0] + F.x[0] * x + F.up[0] * y + F.z[0] * z; P3[1] = F.o[1] + F.x[1] * x + F.up[1] * y + F.z[1] * z; P3[2] = F.o[2] + F.x[2] * x + F.up[2] * y + F.z[2] * z;
}
const runs = (i, v) => .20 * sin(v * 5.5 + i) * (1 - v); // the way of the blood over a petal

let drops = null; // wounds with their petals, and the moments when the water is hit
function wounds() {
  if (drops) return drops;
  const best = way => { let k = 0, e = 9; for (let i = 31; i < N; i++) { const d = abs(atan2(sin(i * 2.39996 - way), cos(i * 2.39996 - way))); if (d < e) { e = d; k = i; } } return k; };
  drops = WOUNDS.map(w => { const i = best(w.way); onPetal(petalAt(i, w.fall), flowerAt(w.fall), 0, 1); const from = [P3[0], P3[1] - .07, P3[2]]; return { ...w, petal: i, from, hit: w.fall + sqrt(2 * from[1] / GRAVITY) }; });
  return drops;
}
function dropAt(w, t) { // the place of one drop at any time
  if (t < w.fall) { onPetal(petalAt(w.petal, t), flowerAt(t), 0, 1); return [P3[0], P3[1] - .07 * smooth((t - w.bead) / (w.fall - w.bead)), P3[2]]; }
  return [w.from[0], max(0, w.from[1] - GRAVITY / 2 * (t - w.fall) ** 2), w.from[2]];
}
function looseAt(p, t) { // a petal that comes down like a feather
  const s = t - p.t, land = 2.15 / .62, q = min(s, land), y = 2.15 - .62 * q, calm = smooth((s - land + .5) / .5), w = (1 - calm);
  return { y: max(.012, y), x: p.x + .30 * sin(q * 2.3) * p.spin * .7, z: p.z - .12 * q + .12 * sin(q * 1.7), roll: w * .9 * sin(q * 2.3 + 1.2) * p.spin, pitch: w * .6 * cos(q * 1.9), turn: q * .8 * p.spin, show: smooth(s / .4), hit: p.t + land };
}

let heartTime = -1; const heart = [.5, .5];
function cameraAt(t) {
  const [a, h, far, x, y, z, zoom] = track(CAMERA, t), w = wounds()[0], follow = smooth((t - 8.5) / 1.5) * (1 - smooth((t - 11.9) / 1.9)); let look = [x, y, z], d = far;
  if (follow > 0) { const p = [0, 0, 0]; for (let i = 0; i < 12; i++) { const q = dropAt(w, t - .30 + i * .045); for (let c = 0; c < 3; c++) p[c] += q[c] / 12; } p[1] = max(.22, p[1]) + .06; look = look.map((v, i) => mix(v, p[i], follow)); d = mix(far, 1.35, follow); }
  const e = h + .012 * sin(t * .9), b = a + .012 * sin(t * .7), eye = [look[0] + d * sin(b) * cos(e), max(.12, look[1] + d * sin(e)), look[2] - d * cos(b) * cos(e)], f = unit(sub(look, eye)), r = unit(cross([0, 1, 0], f));
  return { eye, f, r, u: cross(f, r), zoom, yaw: b };
}
function project(cam, p, shape) { const d = sub(p, cam.eye), z = dot(d, cam.f), k = 1 / (cam.zoom * 16 / 9) / z / 2; return [.5 + dot(d, cam.r) * k / shape, .5 - dot(d, cam.u) * k]; }

function build(t) {
  points = triangles = 0; const g = grown(t), F = flowerAt(t), W3 = wounds();
  if (g <= 0) return F;
  // stem, thorns and leaves
  const tube = (u, v) => { const h = v * g, c = stemAt(h, t), a = u * 2 * PI, r = .034 * (1.15 - .35 * h) * (.4 + .6 * smooth((g - h) / .15 + .55)); P3[0] = c[0] + r * cos(a); P3[1] = c[1]; P3[2] = c[2] + r * sin(a); }; grid(10, 40, tube, STEM);
  for (const [h, a] of [[.22, .5], [.36, 3.4], [.50, 1.9], [.63, 5.2], [.76, .2]]) { const s = smooth((g - h) / .15) * .09; if (s <= 0) continue; const c = stemAt(h, t); grid(6, 4, (u, v) => { const r = .022 * (1 - v) * s / .09, q = u * 2 * PI, l = .02 + s * v; P3[0] = c[0] + cos(a) * l - sin(a) * r * cos(q); P3[1] = c[1] + r * sin(q) * 1.6 + .025 * v * v; P3[2] = c[2] + sin(a) * l + cos(a) * r * cos(q); }, STEM); }
  for (const [h, a, L] of [[.34, 2.5, .80], [.50, -.35, .86], [.67, 3.9, .62]]) {
    const s = smooth((g - h) / .33); if (s <= 0) continue; const c = stemAt(h, t), lift = mix(1.25, .42, s) + .04 * sin(t * .9 + a), ca = cos(a), sa = sin(a);
    grid(10, 22, (u, v) => { const l = v * L * s, w = (v < .16 ? .012 : .012 + .25 * L * pow(sin(PI * pow((v - .16) / .84, .72)), .85) * (1 + .07 * sin(v * 70))) * s, x = (u * 2 - 1) * w, out = l * cos(lift * (1 - .9 * v)), y = l * sin(lift * (1 - .9 * v)) - .20 * v * v * L * s + abs(x) * .42 + .012 * sin(v * 26) * abs(x) * 8; P3[0] = c[0] + ca * out - sa * x; P3[1] = c[1] + y; P3[2] = c[2] + sa * out + ca * x; }, LEAF);
  }
  ball(add(F.o, F.up, -.015 * F.size), .115 * F.size, LEAF);
  const bent = smooth((t - 4.6) / 2.4);
  for (let k = 0; k < 5; k++) { const a = k / 5 * 2 * PI + .3; grid(4, 12, (u, v) => { const f = mix(.45 - .7 * v, 1.5 + 1.2 * v, bent), r = .06 + .42 * v * sin(f), y = .42 * v * cos(f) - .01, w = .075 * (1 - v) * (.6 + 1.6 * v), x = (u * 2 - 1) * w, q = [cos(a) * r - sin(a) * x, y, sin(a) * r + cos(a) * x].map(m => m * F.size); for (let c = 0; c < 3; c++) P3[c] = F.o[c] + F.x[c] * q[0] + F.up[c] * q[1] + F.z[c] * q[2]; }, LEAF); }
  for (let i = 0; i < N; i++) { const p = petalAt(i, t), fine = rich ? 44 : p.k > .4 ? 24 : 20; grid(fine, rich ? 34 : 20, (u, v) => onPetal(p, F, u * 2 - 1, v), PETAL + i); }
  // dew on the petals and leaves
  const damp = smooth((t - 7) / 2); if (damp > 0) for (let i = 0; i < 64; i++) { const k = 14 + floor(noise1(i + 7) * 26), v = .52 + .44 * noise1(i + 2.3), u = (noise1(i + 4.1) - .5) * 1.5, q = (.007 + .017 * pow(noise1(i + 9.7), 2)) * damp; onPetal(petalAt(k, t), F, u, v); ball([P3[0], P3[1] + q * .55, P3[2]], q, DEW); }
  // blood: drops that grow and fall
  for (const w of W3) {
    if (t < w.bead || t > w.hit) continue; const s = smooth((t - w.bead) / (w.fall - w.bead)), p = dropAt(w, t), fell = t - w.fall, r = .062 * pow(max(.02, s), .5), wobble = fell > 0 ? .16 * exp(-fell * 4) * sin(fell * 22) : 0;
    ball(p, r * (1 + wobble * .3), BLOOD, fell > 0 ? .55 * exp(-fell * 2.2) + .10 + wobble : .25 + .75 * smooth((s - .55) / .45));
    if (fell > .02 && fell < .5) { const q = fell * .55; for (let i = 1; i < 3; i++) ball([p[0], p[1] + q * i * .55, p[2]], .016 / i, BLOOD); }
  }
  // the water answers: a crown, small drops around it, then a slim column
  for (const w of W3) {
    const s = t - w.hit; if (s < 0 || s > 2) continue; const c = [w.from[0], 0, w.from[2]], big = w === W3[0] ? 1 : .8;
    if (s < .95) { const R = (.07 + .25 * (1 - exp(-s * 3.4))) * big, h = .27 * big * pow(sin(PI * pow(s / .95, .7)), .9); grid(54, 8, (u, v) => { const a = u * 2 * PI, tooth = pow(.5 + .5 * sin(a * 9 + 1), 2), r = R * (1 + .38 * v * v), y = h * v * (.62 + .55 * tooth * v); P3[0] = c[0] + r * cos(a); P3[1] = y; P3[2] = c[2] + r * sin(a); }, BLOOD); }
    for (let i = 0; i < 12; i++) { const n = noise1(i + w.hit), a = (i + .05) / 9 * 2 * PI + n * .3, up = (.95 + .55 * n) * big, y = .10 + up * s - 1.25 * s * s, l = (.12 + (.26 + .22 * noise1(i + 5)) * s) * big * 1.25; if (y > 0) ball([c[0] + l * cos(a), y, c[2] + l * sin(a)], (.010 + .013 * n) * big, BLOOD); }
    const j = (s - .50) / 1.15; if (j > 0 && j < 1) { const h = .46 * big * sin(PI * j); turned(c, 14, 14, v => [(.012 + .075 * pow(1 - v, 3) + (v > .8 ? .022 * sin((v - .8) / .2 * PI) : 0)) * (1 - .3 * j) * (v === 1 ? .05 : 1), h * v], BLOOD); if (j > .3) ball([c[0], h + .06 + .12 * sin(PI * (j - .3) / .7), c[2]], .026 * big * (1 - smooth((j - .9) / .1)), BLOOD); }
  }
  for (const p of FALLING) {
    if (t < p.t) continue; const a = looseAt(p, t), ct = cos(a.turn), st = sin(a.turn), cr = cos(a.roll), sr = sin(a.roll), cp = cos(a.pitch), sp = sin(a.pitch), z = .30 * a.show;
    grid(14, 14, (u, v) => { const m = u * 2 - 1, w = pow(sin(PI / 2 * min(1, v * 1.2 + .08)), .8); let x = m * w * .95, d = (v * (1 - .28 * pow(abs(m), 2.5)) - .5) * 2, y = .30 * x * x + .22 * d * d - .04; let X = x * cr - y * sr; y = x * sr + y * cr; const D = d * cp - y * sp; y = d * sp + y * cp; P3[0] = a.x + z * (X * ct - D * st); P3[1] = max(.004, a.y + z * y); P3[2] = a.z + z * (X * st + D * ct); }, PETAL + 34);
  }
  return F;
}

// ------------------------------------------------------------------ drawing: triangles first, then light for every pixel
const PIX = .75; // width of a pixel compared to its height
let W = 0, H = 0, rgb = null, scene = null, main3 = null, mirror = null;
const view = (w, h) => ({ w, h, z: new Float32Array(w * h), id: new Int32Array(w * h), a: new Float32Array(w * h), b: new Float32Array(w * h), rgb: new Float32Array(w * h * 3) });
const sx = new Float32Array(MOST), sy = new Float32Array(MOST), sz = new Float32Array(MOST);
function fill(w, h, zb, id, A, B) { // sz is larger when nearer, below 0 means behind the camera
  for (let n = 0; n < triangles; n++) {
    const i = tri[n * 3], j = tri[n * 3 + 1], k = tri[n * 3 + 2], zi = sz[i], zj = sz[j], zk = sz[k]; if (zi <= 0 || zj <= 0 || zk <= 0) continue;
    const xi = sx[i], yi = sy[i], xj = sx[j], yj = sy[j], xk = sx[k], yk = sy[k], area = (xj - xi) * (yk - yi) - (xk - xi) * (yj - yi); if (area > -1e-9 && area < 1e-9) continue;
    const x0 = max(0, Math.ceil(min(xi, xj, xk) - .5)), x1 = min(w - 1, floor(max(xi, xj, xk) - .5)), y0 = max(0, Math.ceil(min(yi, yj, yk) - .5)), y1 = min(h - 1, floor(max(yi, yj, yk) - .5)), q = 1 / area;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + .5, py = y + .5, a = ((xj - px) * (yk - py) - (xk - px) * (yj - py)) * q, b = ((xk - px) * (yi - py) - (xi - px) * (yk - py)) * q, c = 1 - a - b; if (a < -1e-4 || b < -1e-4 || c < -1e-4) continue;
      const z = a * zi + b * zj + c * zk, o = y * w + x; if (z > zb[o]) { zb[o] = z; if (id) { id[o] = n + 1; A[o] = a; B[o] = b; } }
    }
  }
}
// shadows: the flower seen from the lamp
const SHADE = 560, REACH = 1.85, lampMap = new Float32Array(SHADE * SHADE), K = [0, 1, 0], KX = [1, 0, 0], KY = [0, 0, 1], R = [0, 0, 1], MID = [0, 1.45, 0];
function shadows() {
  for (let i = 0; i < points; i++) { const x = pos[i * 3] - MID[0], y = pos[i * 3 + 1] - MID[1], z = pos[i * 3 + 2] - MID[2]; sx[i] = ((x * KX[0] + y * KX[1] + z * KX[2]) / REACH * .5 + .5) * SHADE; sy[i] = ((x * KY[0] + y * KY[1] + z * KY[2]) / REACH * .5 + .5) * SHADE; sz[i] = 10 + x * K[0] + y * K[1] + z * K[2]; }
  lampMap.fill(0); fill(SHADE, SHADE, lampMap);
}
function lampAt(x, y, z) { // how much of the lamp is seen from here
  x -= MID[0]; y -= MID[1]; z -= MID[2]; const u = ((x * KX[0] + y * KX[1] + z * KX[2]) / REACH * .5 + .5) * SHADE, v = ((x * KY[0] + y * KY[1] + z * KY[2]) / REACH * .5 + .5) * SHADE, d = 10 + x * K[0] + y * K[1] + z * K[2] + .022; let s = 0;
  for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const a = floor(u + i * 2.2), b = floor(v + j * 2.2); if (a < 0 || b < 0 || a >= SHADE || b >= SHADE || lampMap[b * SHADE + a] < d) s++; }
  return s / 9;
}
const box = (x, a, b) => { const t = (x - a) / (b - a); return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t); };
function room(x, y, z) { return 2.6 * box(x * K[0] + y * K[1] + z * K[2], .86, .95) + 1.5 * box(x * R[0] + y * R[1] + z * R[2], .84, .95) + .05 * (1 + y); } // the lamps as a wet thing sees them

let wet = new Map(), now = 0, sunk = 0;
function draw(V, eye, f, r, u, focal) {
  const { w, h, z, id, a: A, b: B } = V, px = focal * h / H; z.fill(0); id.fill(0);
  for (let i = 0; i < points; i++) { const x = pos[i * 3] - eye[0], y = pos[i * 3 + 1] - eye[1], c = pos[i * 3 + 2] - eye[2], d = x * f[0] + y * f[1] + c * f[2]; if (d < .08) { sz[i] = -1; continue; } const k = px / d; sz[i] = 1 / d; sx[i] = w / 2 + (x * r[0] + y * r[1] + c * r[2]) * k * (w / h) / (W / H) / PIX; sy[i] = h / 2 - (x * u[0] + y * u[1] + c * u[2]) * k; }
  fill(w, h, z, id, A, B); const out = V.rgb; out.fill(0);
  for (let o = 0; o < w * h; o++) {
    if (!id[o]) continue; const n = (id[o] - 1) * 3, i = tri[n], j = tri[n + 1], k = tri[n + 2], a = A[o], b = B[o], c = 1 - a - b, m = mat[i];
    const X = pos[i * 3] * a + pos[j * 3] * b + pos[k * 3] * c, Y = pos[i * 3 + 1] * a + pos[j * 3 + 1] * b + pos[k * 3 + 1] * c, Z = pos[i * 3 + 2] * a + pos[j * 3 + 2] * b + pos[k * 3 + 2] * c, U = tex[i * 2] * a + tex[j * 2] * b + tex[k * 2] * c, V2 = tex[i * 2 + 1] * a + tex[j * 2 + 1] * b + tex[k * 2 + 1] * c;
    let nx = nor[i * 3] * a + nor[j * 3] * b + nor[k * 3] * c, ny = nor[i * 3 + 1] * a + nor[j * 3 + 1] * b + nor[k * 3 + 1] * c, nz = nor[i * 3 + 2] * a + nor[j * 3 + 2] * b + nor[k * 3 + 2] * c, l = 1 / (sqrt(nx * nx + ny * ny + nz * nz) || 1); nx *= l; ny *= l; nz *= l;
    let vx = eye[0] - X, vy = eye[1] - Y, vz = eye[2] - Z; l = 1 / sqrt(vx * vx + vy * vy + vz * vz); vx *= l; vy *= l; vz *= l; let nv = nx * vx + ny * vy + nz * vz; if (nv < 0) { nx = -nx; ny = -ny; nz = -nz; nv = -nv; }
    const key = nx * K[0] + ny * K[1] + nz * K[2], back = nx * R[0] + ny * R[1] + nz * R[2], q = 1 - nv, seen = lampAt(X, Y, Z), edge = q * q * q; let cr, cg, cb;
    if (m >= PETAL) {
      const p = (m - PETAL) / (N - 1), s = V2, deep = box(s, .05, .95), shut = (.10 + .90 * deep) * mix(.62, 1, p), fan = (U - .5) * (1.25 - .45 * s), line1 = pow(abs(cos(fan * 58 + .5 * sin(s * 9 + m))), 7), line2 = pow(abs(cos(s * 34 - abs(fan) * 40 + m)), 9), vein = 1.06 - (.50 * line1 + .32 * line2) * box(s, .18, .5) * (1 - .6 * box(s, .88, 1)) + .07 * sin(U * 173 + s * 61) * sin(s * 97);
      const lamp = seen * pow(max(0, key * .85 + .15), 1.9) * .78, through = seen * max(0, -key) * .85 + .20 * max(0, -back) * deep, soft = (.060 + .025 * ny) * shut, e = (lamp * (.35 + .65 * shut) + soft + through) * vein, tip = box(s, .80, 1);
      cr = e * mix(.60, .92, deep * .7 + tip * .3) + through * .16; cr += tip * lamp * .30; cg = lamp * lamp * .050 * deep + tip * lamp * .026; cb = e * mix(.040, .026, deep) + tip * lamp * .034;
      { const d = 2 * nv, vel = room(nx * d - vx, ny * d - vy, nz * d - vz) * (.030 + .20 * edge) * (.3 + .7 * shut) * (.4 + .6 * seen) * vein, lip = box(s, .945, .985) * (.10 + lamp * .9 + .25 * max(0, back)); cr += vel * 1.0 + lip * .85; cg += vel * .13 + lip * lip * .16 + lip * .05; cb += vel * .09 + lip * lip * .10 + lip * .03; }
      const rim = (edge * .55 + .30 * max(0, back) * q) * (.25 + .75 * shut); cr += rim * .42; cg += rim * .020; cb += rim * .060;
      const wound = wet.get(m - PETAL); // blood running over the petal
      if (wound) for (const front of wound) {
        const x = (U * 2 - 1) - runs(m - PETAL, s), wide = .080 + .045 * exp(-(((s - front) * 18) ** 2)) + .012 * sin(s * 31), d = abs(x) / wide; if (d >= 1 || s > front || s < .30) continue;
        const hill = sqrt(1 - d * d), bend = x / wide * .75, ax = KX[0] * bend + nx, ay = ny, az = KX[2] * bend + nz, g = 1 / sqrt(ax * ax + ay * ay + az * az), dotv = 2 * (ax * vx + ay * vy + az * vz) * g * g, gl = room(ax * dotv - vx, ay * dotv - vy, az * dotv - vz) * .30 * box(hill, .80, 1), body = .07 + .13 * lamp, on = box(hill, 0, .35);
        cr = mix(cr, body + gl, on); cg = mix(cg, gl * .50, on); cb = mix(cb, body * .01 + gl * .42, on);
      }
    } else if (m === DEW) { // clear water: dark where the light enters, bright where it leaves, and one sharp spark
      const d = 2 * nv, gl = room(nx * d - vx, ny * d - vy, nz * d - vz), out2 = pow(max(0, .25 - key), 1.5) * 1.5 * seen + .06; cr = out2 * .95 + gl * .95 * (.25 + edge); cg = out2 * .10 + gl * .80 * (.25 + edge); cb = out2 * .12 + gl * .82 * (.25 + edge);
    } else if (m === BLOOD) {
      const d = 2 * nv, rx = nx * d - vx, ry = ny * d - vy, rz = nz * d - vz, gl = room(rx, ry, rz) * (.22 + .78 * edge + .25), inside = .20 + .55 * max(0, key) + .75 * pow(max(0, -(nx * K[0] + ny * K[1] + nz * K[2]) * .7 + .3), 2) + .35 * edge;
      cr = inside * .80 + gl * .80; cg = inside * .004 + gl * .52; cb = inside * .008 + gl * .44;
    } else {
      const d = 2 * nv, gl = room(nx * d - vx, ny * d - vy, nz * d - vz) * (.05 + .25 * edge), rib = m === LEAF ? 1 - .35 * exp(-(((U - .5) * 26) ** 2)) - .16 * abs(sin((V2 * 13 - abs(U - .5) * 5) * PI)) : 1, e = (seen * max(0, key * .85 + .15) * 1.7 + .16 + .08 * ny + seen * max(0, -key) * .6) * rib;
      cr = e * .050 + gl * .5; cg = e * .165 + gl * .6; cb = e * .085 + gl * .6; const rim = edge * .22 + .30 * max(0, back) * q; cr += rim * .30; cg += rim * .42; cb += rim * .45;
    }
    out[o * 3] = cr; out[o * 3 + 1] = cg; out[o * 3 + 2] = cb;
  }
}
function folds(focal) { // a point is darker when something close stands in front of it
  const { w, h, z, id, rgb: c } = main3, near = new Float32Array(w * h).fill(1);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * w + x; if (!id[o]) continue; const d = 1 / z[o], size = .11 * focal * z[o]; let s = 0;
    for (let k = 0; k < 16; k++) { const a = k * 2.39996, q = size * sqrt((k + .5) / 16), i = floor(x + .5 + cos(a) * q / PIX), j = floor(y + .5 + sin(a) * q); if (i < 0 || j < 0 || i >= w || j >= h) continue; const n = z[j * w + i]; if (!n) continue; const g = d - 1 / n; if (g > .010 && g < .40) s += 1 - g / .40; }
    near[o] = 1 - .84 * min(1, s / 10);
  }
  for (let o = 0; o < w * h; o++) if (id[o]) { const k = near[o]; c[o * 3] *= k; c[o * 3 + 1] *= k; c[o * 3 + 2] *= k; }
}
function crisp(amount) { // every small light and dark place stands out from its surroundings
  const { w, h, id } = main3, n = w * h, a = new Float32Array(n), b = new Float32Array(n), q = max(2, round(h / 190)); for (let o = 0; o < n; o++) a[o] = .5 * rgb[o * 3] + .35 * rgb[o * 3 + 1] + .15 * rgb[o * 3 + 2]; const l = a.slice();
  const pass = (from, to, m, k, sm, sk) => { for (let j = 0; j < k; j++) { let s = 0; const o = j * sk; for (let i = -q; i <= q; i++) s += from[o + clamp(i, 0, m - 1) * sm]; for (let i = 0; i < m; i++) { to[o + i * sm] = s / (2 * q + 1); s += from[o + min(m - 1, i + q + 1) * sm] - from[o + max(0, i - q) * sm]; } } };
  pass(a, b, w, h, 1, w); pass(b, a, h, w, w, 1);
  for (let o = 0; o < n; o++) if (id[o]) { const k = clamp(1 + amount * (l[o] - a[o]) / (l[o] + a[o] + .03) * 2, .25, 2.2); rgb[o * 3] *= k; rgb[o * 3 + 1] *= k; rgb[o * 3 + 2] *= k; }
}
function glow(cam, focal, x, y, z, r, g, b, size, focus) { // a soft point of light
  x -= cam.eye[0]; y -= cam.eye[1]; z -= cam.eye[2]; const d = x * cam.f[0] + y * cam.f[1] + z * cam.f[2]; if (d < .25) return;
  const k = focal / d, X = W / 2 + (x * cam.r[0] + y * cam.r[1] + z * cam.r[2]) * k / PIX, Y = H / 2 - (x * cam.u[0] + y * cam.u[1] + z * cam.u[2]) * k, px = H / 576, sharp = max(.47, size * k), blur = min(11, abs(1 / d - 1 / focus) * 16) * px, hy = sqrt(sharp * sharp + blur * blur), hx = hy / PIX, a = pow(sharp / hy, 1.4);
  for (let j = max(0, floor(Y - 2 * hy)); j <= min(H - 1, Y + 2 * hy); j++) for (let i = max(0, floor(X - 2 * hx)); i <= min(W - 1, X + 2 * hx); i++) { const p = j * W + i; if (main3.z[p] > 1 / d) continue; const u = (i + .5 - X) / hx, v = (j + .5 - Y) / hy, e = a * exp(-(u * u + v * v) * 1.6); rgb[p * 3] += r * e; rgb[p * 3 + 1] += g * e; rgb[p * 3 + 2] += b * e; }
}

function prepare() {
  const n = 128, rnd = random(3), cell = Float32Array.from({ length: 64 }, () => rnd()), noise = new Float32Array(n * n); // a small tile of soft noise
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const u = x / 16, v = y / 16, i = floor(u), j = floor(v), a = smooth(u - i), b = smooth(v - j), c = (p, q) => cell[(q % 8) * 8 + p % 8]; noise[y * n + x] = mix(mix(c(i, j), c(i + 1, j), a), mix(c(i, j + 1), c(i + 1, j + 1), a), b); }
  scene = { noise };
}
const cloud = (x, y) => { x = x * 16 + 1280; y = y * 16 + 1280; const i = floor(x), j = floor(y), a = x - i, b = y - j, n = scene.noise, at = (p, q) => n[(q & 127) * 128 + (p & 127)]; return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b; };

// ------------------------------------------------------------------ one picture
function paint(t, w, h, opt = {}) {
  if (!main3 || w !== W || h !== H) { W = w; H = h; main3 = view(w, h); mirror = view(max(8, w >> 1), max(8, h >> 1)); }
  rgb = main3.rgb; now = t; rich = !!opt.rich; const cam = cameraAt(t), { eye, f, r, u } = cam, focal = h / 2 / (cam.zoom * 16 / 9);
  // the lamps move with the camera, so the flower is always lit from the left and from behind
  const lamp = (a, e) => [sin(cam.yaw + a) * cos(e), sin(e), -cos(cam.yaw + a) * cos(e)], set = (to, v) => { for (let c = 0; c < 3; c++) to[c] = v[c]; };
  set(K, lamp(-.95, .85)); set(KX, unit(cross([0, 1, 0], K))); set(KY, cross(K, KX)); set(R, lamp(2.6, .35));
  wet = new Map(); for (const m of wounds()) if (t > m.run && !wet.has(m.petal)) { const s = clamp((t - m.run) / (m.bead - m.run + .05)); wet.set(m.petal, [.30 + .72 * s * (2 - s)]); }
  build(t); shadows(); draw(main3, eye, f, r, u, focal);
  folds(focal); crisp(.75);
  draw(mirror, [eye[0], -eye[1], eye[2]], [f[0], -f[1], f[2]], [r[0], -r[1], r[2]], [u[0], -u[1], u[2]], focal);

  // air and water
  const bud = flowerAt(t), mid = unit(sub(add(bud.o, bud.up, .3), eye)), halo = smooth((t - 2.4) / 2.5), hits = wounds().filter(m => t > m.hit).map(m => ({ x: m.from[0], z: m.from[2], s: t - m.hit, blood: 1, a: m === wounds()[0] ? 1 : .75 }));
  for (const p of FALLING) { const q = looseAt(p, t); if (t > q.hit) hits.push({ x: q.x, z: q.z, s: t - q.hit, blood: 0, a: .35 }); }
  hits.push({ x: 0, z: 0, s: max(0, t - T.grow), blood: 0, a: .30 }); // the stem breaks the water
  const M = mirror, mr = M.rgb, tan = h / 2 / focal;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const o = j * w + i; if (main3.id[o]) continue;
    const py = (1 - 2 * (j + .5) / h) * tan, px = (2 * (i + .5) / w - 1) * tan * w * PIX / h; let dx = f[0] + r[0] * px + u[0] * py, dy = f[1] + r[1] * px + u[1] * py, dz = f[2] + r[2] * px + u[2] * py; const l = 1 / sqrt(dx * dx + dy * dy + dz * dz); dx *= l; dy *= l; dz *= l;
    const air = (x, y, z) => halo * .014 * exp(-(1 - (x * mid[0] + y * mid[1] + z * mid[2])) * 11);
    if (dy > -.004) { const g = air(dx, dy, dz) * (1.9 * cloud(dx * 2.5 + t * .03, dy * 2.5 + dz) ** 2); rgb[o * 3] = g * 1.15; rgb[o * 3 + 1] = g * .30; rgb[o * 3 + 2] = g * .50; continue; }
    const far = -eye[1] / dy, x = eye[0] + dx * far, z = eye[2] + dz * far, fade = 1 / (1 + pow(far / 6.5, 4)); let gx = .010 * sin(x * 5 + t * 1.1) + .006 * sin(z * 9 - t * 1.4 + x * 3), gz = .010 * sin(z * 6 - t * .9 + x * 2), red = 0;
    for (const m of hits) {
      const ax = x - m.x, az = z - m.z, d = sqrt(ax * ax + az * az) + 1e-4, front = .62 * m.s - d, k = front < -.05 ? 0 : box(front, -.05, .10) * exp(-front * .95) * exp(-m.s * .16) / (1 + d * .9) * .30 * m.a, s = k * cos(front * 17) * min(1, d * 9); gx += ax / d * s; gz += az / d * s;
      if (m.blood) { const reach = .16 + .42 * sqrt(m.s), arms = cloud(ax * 1.6 + m.x * 9 + t * .02, az * 1.6 + m.z * 5), c = d / (reach * (.55 + .95 * arms)); if (c < 1) red = max(red, (1 - c) * (1 - c * .4) * exp(-m.s * .06)); }
    }
    // the mirrored ray, bent by the waves, finds its place in the mirrored picture
    let nx = -gx, nz = -gz; const nl = 1 / sqrt(1 + nx * nx + nz * nz), ny = nl; nx *= nl; nz *= nl; const c = 2 * (dx * nx + dy * ny + dz * nz), rx = dx - nx * c, ry = dy - ny * c, rz = dz - nz * c, qx = x + rx * 1.8 - eye[0], qy = ry * 1.8 + eye[1], qz = z + rz * 1.8 - eye[2], qd = qx * f[0] - qy * f[1] + qz * f[2];
    let cr = 0, cg = 0, cb = 0; const g = air(rx, ry, rz); cr = g * 1.15; cg = g * .30; cb = g * .50;
    if (qd > .05) {
      const kk = focal / qd, X = (w / 2 + (qx * r[0] - qy * r[1] + qz * r[2]) * kk / PIX) * M.w / w - .5, Y = (h / 2 - (qx * u[0] - qy * u[1] + qz * u[2]) * kk) * M.h / h - .5, a = floor(X), b = floor(Y);
      if (a >= 0 && b >= 0 && a < M.w - 1 && b < M.h - 1) { const fu = X - a, fv = Y - b; for (let e = 0; e < 4; e++) { const p = (b + (e >> 1)) * M.w + a + (e & 1), m = (e & 1 ? fu : 1 - fu) * (e >> 1 ? fv : 1 - fv); if (M.id[p]) { cr += mr[p * 3] * m; cg += mr[p * 3 + 1] * m; cb += mr[p * 3 + 2] * m; } } }
    }
    const look = abs(dx * nx + dy * ny + dz * nz), shine = .30 + .70 * pow(1 - look, 3), spark = room(rx, ry, rz) * shine * .6 * box(abs(gx) + abs(gz), .05, .22), e = box(red, 0, .75);
    cr = (cr * shine * .80 + spark * .62 + .003 + e * (.21 + .8 * max(0, gx * K[0] + gz * K[2] + .12))) * fade; cg = (cg * shine * .80 + spark * .20 + .001 + e * .004) * fade; cb = (cb * shine * .84 + spark * .19 + .003 + e * .012) * fade;
    rgb[o * 3] = cr; rgb[o * 3 + 1] = cg; rgb[o * 3 + 2] = cb;
  }
  // dust in the light
  const focus = dot(sub(add(bud.o, bud.up, .2), eye), f); for (let i = 0; i < 170; i++) { const a = noise1(i), b = noise1(i + .31), c = noise1(i + .67), y = (a * 4 + t * (.05 + .07 * b)) % 4, k = halo * (.35 + .65 * sin(t * (.6 + b) + i) ** 2) * smooth(y / .4) * smooth((4 - y) / .8) * .5; glow(cam, focal, (b - .5) * 5 + .25 * sin(t * .4 + i), y, (c - .5) * 5 + .25 * cos(t * .33 + i), k * .95, k * .42, k * .36, .011, max(.5, focus)); }
  const w0 = wounds()[0]; return { rgb, hit: t > w0.hit ? exp(-(t - w0.hit) * 3) : 0 };
}

// ------------------------------------------------------------------ the picture becomes letters
// How much ink every printable character has in each part of its cell (4 by 6), so a letter is chosen by its shape.
const INK = '00000000000000000000000008c21iu51hr51dk31bh301104cd99stj388500000000000014449qpmkzzxozztaiia111129k7gzzihzzhatzxeyvg27418c69otqkdtxgbrxsedhi11114ee4hyzgkzzhtzzyfqto122107c21gq4058100000000000004f91hr86sf16te13np506j93f812kr607vg06ug1ft94hb128b4axzj9syg134100000000000006a29qxebtzh1bh301100000000001101dk43nw75ga1000000003bd63eh7000000000000000001101el41el40110006a04nk1es95qg2fp5076101673euwouxwzszrv9oqf01211561buw75kx84kzdaqwl122126739pwk29sn8svcdutj122126739pwj4jzp7huuanpf122102742izkdtznrzzy6ali00113895fytfduvk4crtaooc121014759qtgozvnnwov8nqg01214897dqzt1awj3nr55ka101002684evwngzzqlxuubpqg01212673guwmpvtyapytboma1210000003511dj418d21cj40110000003511dk41em53lx85gb2001105ga9so77qr805ga001000001332cpqidrtk4896000001005g912hvh3jue5g9101002cd43gwm1fwm2ij42fd101102agadsqsszyxyzzztqlfepm905724rzbcwynpzzzkgdl11014884kyxoozzuoytxgtri12211585bssjqr63nvd97mqg01215873pyvnsmexsrmvjtpd12103896fyshhzqehzkbbsrh12213895fysghzpdhwc5bi3011001585dtsktqkmqtox8nrm01214425niapsytzrqjwhe7j11014896bvzj2kv64oyabrvi122138948ozl14qo5cum8mo901104435jonlozxanzyhfhgj11112510dp40ft50fwd6asri12215546nuourzywqkfrh83h10015625pxfoszwwqrzzgdgp11111673gtuoulcwsqjvaoqf01214883kyvpnysunyi8eg2011001673ftuoulcwtrkvbwzl19qm4883lzxmozzonwwnfgdk11112673fvregxsf9huvcoqf12215997fxzn2kv71ju50cj301105325nh9pslbuprkuapqg01216315qi9pjuor8yzi2kr701105214nb4lrrptszwyilgn11115435hsqo7yzfdxzmhhdl11115325lmfp9wzi1lw60cj301104896crzr2gucbwl8fusj12214mp86ti36sc06sc06se14op87a10bq803ln409te02jn00384lr81dwc08uc08uc19vc4kt904514msabhfg11110000000000000000000000002332jopl6c405ha1011000000000000000003883auzqkzzycqrl02218910lq94nztrmunvdrqg122100001584ctoejxf86mqe0121005b16ktiuwxqtpvbpql011100001673gzzqozul8orh012105fe3mxifzzj4qo42fe1011000001697exzukzzinzztgtsl8910lq94nzupmqhtegai111106b23io57rv64mzcbrwk122102a73bpf8lzl04rm37tlbopa8a10kp75lzvglzzedjii11116he36qw71gw74mzcbrwk122100005776rzzvsuvuhjjj111100004774kxupmqhtegai111100002684itsqqtmvapqg012100004774kxtrmvnvnzrggj3100001685iutsqtqwbpwx02bl00003675fxqkht62bi30110000001673cxveaszp8nrf012104308ql7gzxf4sp71frh012100004435kmfqluqvapql012100005325kmfp9uxj2io7011000005214qmjprzzygnkm111100004535cttk8vzidigj111100005325kngp9wzi5sw7goa1000038968pzj6rsabsth122108nd1js77rl29tk21kp40bpd1en41hr41hr41hr41hr40cj36le23ks60bwf0bxh1gt76mi300000000cjeaagok01220000';
function inkTable(sx, sy) {
  const out = new Float32Array(95 * sx * sy), kx = 4 / sx, ky = 6 / sy;
  for (let c = 0; c < 95; c++) for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
    let s = 0; for (let y = 0; y < ky; y++) for (let x = 0; x < kx; x++) s += parseInt(INK[c * 24 + (j * ky + y) * 4 + i * kx + x], 36) / 20;
    out[c * sx * sy + j * sx + i] = s / kx / ky;
  }
  return out;
}
// For every cell: character code, ink colour and a faint colour behind it, in linear light.
function toLetters(cols, rows, sx, sy, gain, table, code, ink, back, last, wash = 0) {
  const ns = sx * sy, p = new Float32Array(ns);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let r = 0, g = 0, b = 0, any = 0; const at = y * cols + x;
    for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
      const q = ((y * sy + j) * W + x * sx + i) * 3, R = rgb[q], G = rgb[q + 1], B = rgb[q + 2]; r += R; g += G; b += B;
      const v = 1.05 * pow(1 - exp(-2.5 * gain * (.35 * R + .45 * G + .2 * B)), .55); p[j * sx + i] = v; any += v;
    }
    let best = 1e9, k = 0, kept = 1e9; r *= gain / ns; g *= gain / ns; b *= gain / ns;
    if (any > .06 * ns) for (let c = 0; c < 95; c++) {
      let e = 0; for (let m = 0, o = c * ns; m < ns; m++) { const d = p[m] - table[o + m]; e += d * d; if (e > best * 1.2 + .06) break; }
      if (last && c === last[at]) kept = e; if (e < best) { best = e; k = c; }
    }
    if (last) { if (kept < best * 1.12 + .05) k = last[at]; last[at] = k; } // keep the old letter when it is almost as good: less noise
    const grey = .35 * r + .45 * g + .2 * b; r = max(0, grey + (r - grey) * 1.12); g = max(0, grey + (g - grey) * 1.12); b = max(0, grey + (b - grey) * 1.12); // deeper colour
    const top = max(r, g, b, 1e-6), v = 1 - exp(-2.2 * top), f = (.10 + 1.35 * pow(v, 1.2)) * min(1, top * 22) / top, white = max(0, v - .8) * 2.2 * min(r, g, b) / top, w = (wash ? wash * v : .11 * v * v) / top;
    code[at] = k + 32; ink[at * 3] = r * f + white; ink[at * 3 + 1] = g * f + white; ink[at * 3 + 2] = b * f + white; back[at * 3] = r * w; back[at * 3 + 1] = g * w; back[at * 3 + 2] = b * w;
  }
}

// ------------------------------------------------------------------ the code that gathers into a bud
function sourceLetters(cols, rows) {
  const lines = fs.readFileSync(__filename, 'utf8').split('\n').map(s => s.trim()).filter(s => s.length > 14 && s.length < 900).slice(24), rnd = random(1), out = [];
  const TINTS = [[.62, .58, .62], [.95, .10, .16], [1, .42, .20], [.55, .30, .42], [.90, .72, .68]];
  for (let r = 0, k = 0; r < rows; r++) {
    let text = ''; while (text.length < cols) text += lines[k++ % lines.length].slice(0, 170) + '  ';
    let c = TINTS[0];
    for (let i = 0; i < cols; i++) {
      const ch = text.charCodeAt(i); if (i === 0 || text[i - 1] === ' ') { const q = rnd(); c = TINTS[q < .36 ? 0 : q < .52 ? 1 : q < .68 ? 2 : q < .86 ? 3 : 4]; }
      if (ch > 32 && ch < 127) out.push({ ch, x: i + .5, y: r + .5, c, a: rnd(), b: rnd(), d: rnd(), e: rnd() });
    }
  }
  return out;
}
function letterAt(l, t, cols, rows, out) {
  const age = (t - T.enter) / .42 - l.y / rows * .8 - l.a * .25; if (age <= 0) return false;
  if (t !== heartTime) { heartTime = t; const F = flowerAt(max(t, T.gather)), p = project(cameraAt(t), add(F.o, F.up, .3 * F.size), cols / rows / 2); heart[0] = p[0]; heart[1] = p[1]; }
  const dx = (l.x / cols - heart[0]) * cols / rows / 2, dy = l.y / rows - heart[1], d = sqrt(dx * dx + dy * dy), s = clamp((t - T.gather - 1.0 * min(1, d * 1.1) - .25 * l.b) / 1.55); if (s >= 1) return false;
  const e = s * s * (3 - 2 * s), a = atan2(dy, dx) + (2.1 + .7 * l.d) * e * e, q = d * (1 - e) * (1 + .10 * sin(PI * s)), v = 1 + 2.5 * exp(-age * 7), f = smooth(s * 2.2), dim = (.55 + .5 * f) * (1 - smooth((s - .80) / .2));
  out.x = (heart[0] + cos(a) * q * 2 * rows / cols) * cols; out.y = (heart[1] + sin(a) * q) * rows; out.spin = (l.d - .5) * 5 * e; out.size = 1 - .55 * e; out.ch = age < .25 ? 33 + (l.ch * 7 + floor(t * 30) * 13) % 94 : l.ch;
  for (let c = 0; c < 3; c++) out[c] = mix(l.c[c], [1.25, .05, .10][c], f) * dim * v; return out.x >= 0 && out.x < cols && out.y >= 0 && out.y < rows + 1;
}
function typed(t) {
  if (t < T.enter) return { text: '> ' + COMMAND.slice(0, floor(clamp((t - .12) / .62) * COMMAND.length + .001)), cursor: true, y: .5, light: 1, fall: 0, wide: COMMAND.length + 2 };
  if (t < 2.4) return { text: '> ' + COMMAND, cursor: false, y: .5, light: 1 - smooth((t - T.gather) / .6), fall: 0, wide: COMMAND.length + 2 };
  if (t >= T.words && t < T.fade + .5) { const n = floor(clamp((t - T.words) / 1.4) * WORDS.length); return { text: '> ' + WORDS.slice(0, n), cursor: n < WORDS.length || t % .9 < .6, y: .17, light: 1 - smooth((t - T.fade) / .5), fall: 0, wide: WORDS.length + 2 }; }
  if (t > T.black + .15) return { text: '> ', cursor: true, y: .5, light: 1, fall: 0, wide: COMMAND.length + 2 };
  return null;
}
const worldLight = t => smooth((t - 2.0) / 1.4) * (1 - smooth((t - T.fade) / .75));

// ------------------------------------------------------------------ live: workers draw whole frames, the main thread prints them in order
function work() {
  scene = workerData.scene;
  let table = inkTable(2, 3), letters = null, key = '', code, ink, back; const at = {};
  parentPort.on('message', ({ id, t, cols, rows, opt }) => {
    const began = performance.now(), n = cols * rows;
    if (key !== cols + 'x' + rows) { key = cols + 'x' + rows; code = new Uint8Array(n); ink = new Float32Array(n * 3); back = new Float32Array(n * 3); letters = sourceLetters(cols, rows); }
    const out = new Uint32Array(n * 2), light = worldLight(t), px = v => { v = max(0, v); v = 1.5 * v * v / (v + .055) / (1 + .45 * v); return min(255, round(255 * pow(max(0, v), 1 / 2.2))); };
    code.fill(32); ink.fill(0); back.fill(0);
    if (light > 0) { paint(t, cols * 2, rows * 3, { ...opt, coarse: [2, 3] }); if (light < 1) for (let i = 0; i < rgb.length; i++) rgb[i] *= light; toLetters(cols, rows, 2, 3, 1.6, table, code, ink, back, null, .30); }
    for (let i = 0; i < n; i++) { out[i] = code[i] === 32 ? 32 : (code[i] | px(ink[i * 3]) << 8 | px(ink[i * 3 + 1]) << 16 | px(ink[i * 3 + 2]) << 24) >>> 0; out[n + i] = (px(back[i * 3]) & 252) | (px(back[i * 3 + 1]) & 252) << 8 | (px(back[i * 3 + 2]) & 252) << 16; }
    const set = (x, y, ch, r, g, b) => { x = floor(x); y = floor(y); if (x >= 0 && y >= 0 && x < cols && y < rows) out[y * cols + x] = (ch | px(r) << 8 | px(g) << 16 | px(b) << 24) >>> 0; };
    if (t > T.enter && t < 4.6) for (const l of letters) if (letterAt(l, t, cols, rows, at)) set(at.x, at.y, at.ch, at[0], at[1], at[2]);
    const s = typed(t);
    if (s) {
      const x0 = floor((cols - s.wide) / 2), y0 = floor(rows * s.y);
      if (!s.fall) for (let y = y0 - 1; y <= y0 + 1; y++) for (let x = x0 - 2; x < x0 + s.wide + 3; x++) { set(x, y, 32, 0, 0, 0); if (x >= 0 && x < cols && y >= 0 && y < rows) out[n + y * cols + x] = out[n + y * cols + x] >> 2 & 0x3f3f3f; }
      for (let i = 0; i < s.text.length; i++) { const f = max(0, s.fall - noise1(i + 5) * .3), l = s.light; if (s.text[i] !== ' ') set(x0 + i - cols * .2 * f * f, y0 + rows * 1.2 * f * f, s.text.charCodeAt(i), i ? .9 * l : l, i ? .95 * l : .42 * l, i ? l : .06 * l); }
      if (s.cursor) set(x0 + s.text.length, y0, 1, s.light, .42 * s.light, .06 * s.light);
    }
    parentPort.postMessage({ id, cols, rows, out, cost: performance.now() - began }, [out.buffer]);
  });
  parentPort.postMessage({ ready: true });
}

const HELP = `
Rose: a flower opens over black water and bleeds, in your terminal.

  node rose.js

Keys: Space pause, R from the beginning, Q or Esc quit.
Make the window large and the text small (Ctrl and minus) for a sharp picture.
`;

function main() {
  const args = process.argv.slice(2), bad = args.find(a => !['--help', '-h'].includes(a)), fail = s => { process.stderr.write(s); process.exitCode = 1; };
  if (args.includes('--help') || args.includes('-h')) return void process.stdout.write(HELP);
  if (bad) return fail(`Unknown option: ${bad}\n${HELP}`);
  if (!process.stdout.isTTY || !process.stdin.isTTY) return fail('Run this in a terminal window.\n');
  const done = new Map(), idle = [], plan = new Map(); let cols, rows, shown, clock = 0, sent = 0, printed = 0, gap = 33, cost = 60, detail = .6, due = 0, writing = false, closed = false, paused = false;
  const size = () => { cols = max(24, process.stdout.columns || 80); rows = max(8, process.stdout.rows || 24); shown = new Uint32Array(cols * rows * 2).fill(1); process.stdout.write('\x1b[0m\x1b[2J'); };
  const quit = code => { if (closed) return; closed = true; process.stdout.write('\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l', () => process.exit(code)); };
  const crew = clamp((os.availableParallelism ? os.availableParallelism() : os.cpus().length) - 2, 1, 8);
  function feed() {
    while (idle.length && sent - printed < crew * 2) {
      const now = performance.now(), next = max(due + gap, now); if (!paused && due) clock += min(.2, (next - due) / 1000); due = next; if (clock >= T.end) clock = 0;
      plan.set(sent, due); idle.pop().postMessage({ id: sent++, t: clock, cols, rows, opt: { detail } });
    }
  }
  function print() {
    if (closed || writing) return;
    const f = done.get(printed);
    if (f && performance.now() >= plan.get(printed) + cost * 1.1) {
      done.delete(printed); plan.delete(printed); printed++;
      if (f.cols === cols && f.rows === rows) {
        const o = [], n = cols * rows, near = (a, b, k) => abs((a >>> k & 255) - (b >>> k & 255)) < 7; let x = -1, y = -1, color = -1, behind = -1;
        for (let i = 0; i < n; i++) {
          const v = f.out[i], w = shown[i], bg = f.out[n + i], old = shown[n + i];
          if ((v & 255) === (w & 255) && near(v, w, 8) && near(v, w, 16) && near(v, w, 24) && near(bg, old, 0) && near(bg, old, 8) && near(bg, old, 16)) continue;
          shown[i] = v; shown[n + i] = bg; const row = floor(i / cols), col = i - row * cols, ch = v & 255;
          if (col !== x || row !== y) o.push(`\x1b[${row + 1};${col + 1}H`);
          if (bg !== behind) { behind = bg; o.push(`\x1b[48;2;${bg & 255};${bg >> 8 & 255};${bg >> 16}m`); }
          if (ch !== 32 && v >>> 8 !== color) { color = v >>> 8; o.push(`\x1b[38;2;${color & 255};${color >> 8 & 255};${color >> 16}m`); }
          o.push(ch === 1 ? '\u2588' : String.fromCharCode(ch)); x = col + 1; y = row;
        }
        writing = true; process.stdout.write('\x1b[?2026h' + o.join('') + '\x1b[?2026l', () => { writing = false; });
      }
    }
    feed();
  }
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8');
  process.stdin.on('data', d => {
    if (d === '\x03' || d === '\x1b') return quit(0);
    for (const k of d.toLowerCase()) { if (k === 'q' || k === 'й') quit(0); else if (k === ' ') paused = !paused; else if (k === 'r' || k === 'к') clock = 0; }
  });
  process.stdout.on('resize', size); process.stdout.on('error', () => process.exit(0));
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => quit(0));
  process.on('uncaughtException', e => { closed = true; process.stdout.write('\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l'); console.error(e); process.exit(1); });
  process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?7l'); size(); prepare();
  for (const k in scene) { const a = new Float32Array(new SharedArrayBuffer(scene[k].byteLength)); a.set(scene[k]); scene[k] = a; }
  let ready = 0;
  for (let i = 0; i < crew; i++) {
    const w = new Worker(__filename, { workerData: { live: true, scene } });
    w.on('error', e => { throw e; });
    w.on('message', m => {
      if (m.ready) { idle.push(w); if (++ready === crew) setInterval(print, 4); return; }
      done.set(m.id, m); idle.push(w); cost = max(cost * .9, m.cost); const need = m.cost / crew * 1.25;
      gap += (clamp(need, 33, 66) - gap) * .1; if (need > 50) detail = max(.15, detail * .97); else if (need < 33) detail = min(1, detail * 1.01);
    });
  }
}

if (!isMainThread && workerData && workerData.live) work();
else if (require.main === module) main();
module.exports = { scene: () => scene, T, COMMAND, WORDS, WOUNDS, wounds, clamp, smooth, noise1, random, prepare, paint, inkTable, toLetters, sourceLetters, letterAt, typed, worldLight };
