'use strict';
// Little Dark Beach. Everything is in world units: the beach is 400 wide and
// the sea is at the top (small y). step(dt) moves the world, draw() paints it.

const W = 400, SEA = 150, LAMP = { x: W + 26, y: 62 }, CLUTCH = 7;
const MASK = 1;              // light mask resolution, in pixels per world unit
const SCENE = 2;             // sand picture resolution
const TURTLE_R = 11, SPEED = 80;
const STRIKE = 1.6;          // seconds from being spotted to the gull landing
const LOOK = 0.55;           // how far one whole pass opens the gulls' eye on a turtle tucked in the open
const CALM = 1.2;            // how far one whole pass closes it on a turtle in a shadow
const SHADOW = 2.5;          // shadow length in rock widths, before distance from the lamp stretches it
const LINGER = 0.5;          // the lamp slows to this share of its speed as it crosses the turtle
const REACH = 46;            // a crab puts its claws up when a crawling turtle is this close
const PINCH = 34;            // and pinches one still this close when the warning runs out
const WARN = 0.75;           // seconds the claws are up before the pinch
const GLIDE = 1.5;           // seconds a gull's shadow takes to cross the sand
// Where each turtle that made it waits in the sea for the last one, whose place is the first.
const POD = [[172, 8], [128, -30], [216, -34], [172, -72], [84, -76], [258, -80], [128, -116]];
const TAU = Math.PI * 2;

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------- seeded maths

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function todaySeed() {
  const d = new Date();
  return d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  return c;
}

const wrap = a => ((a % TAU) + TAU) % TAU;
const angleGap = (a, b) => Math.abs(wrap(a - b + Math.PI) - Math.PI);

// ---------------------------------------------------------------- textures, made once

// Smooth noise from 0 to 1 that repeats every n cells, so a tile made from it has no seams.
function noise(seed, n) {
  const r = rng(seed), v = Float32Array.from({ length: n * n }, r), ease = t => t * t * (3 - 2 * t);
  return (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), u = ease(x - i), w = ease(y - j);
    const at = (a, c) => v[(((c % n) + n) % n) * n + (((a % n) + n) % n)];
    return lerp(lerp(at(i, j), at(i + 1, j), u), lerp(at(i, j + 1), at(i + 1, j + 1), u), w);
  };
}

// Fill a canvas one pixel at a time. dot returns [red, green, blue, alpha], each 0 to 255.
function pixels(w, h, dot) {
  const cv = canvas(w, h), g = cv.getContext('2d'), im = g.createImageData(cv.width, cv.height), d = im.data;
  for (let y = 0, i = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++, i += 4) d.set(dot(x, y), i);
  g.putImageData(im, 0, 0);
  return cv;
}

// Ridges in the sand, lit from the lamp's side: pale where they face it, brown where they don't.
const reliefTile = (() => {
  const n = noise(11, 4), m = noise(12, 32), S = 256;
  const high = (x, y) => Math.sin(TAU * (y / S * 9 + n(x / 64, y / 64) * 1.7)) * (0.35 + 0.65 * n(x / 64 + 2, y / 64 + 1)) + m(x / 8, y / 8) * 0.7;
  return pixels(S, S, (x, y) => {
    const up = (high(x + 1.5, y - 2) - high(x - 1.5, y + 2)) * 0.5;
    return up < 0 ? [255, 246, 214, Math.min(90, -up * 120)] : [126, 82, 48, Math.min(62, up * 80)];
  });
})();

// Haze: how much of the light in the air is missing at each spot.
const hazeTile = (() => {
  const a = noise(21, 4), c = noise(22, 8);
  return pixels(128, 128, (x, y) => [0, 0, 0, clamp((a(x / 32, y / 32) * 0.65 + c(x / 16, y / 16) * 0.35 - 0.28) * 2.1, 0, 1) * 205]);
})();

// The night sky, only ever seen lying in the sea.
const SKY = { top: -290, h: 460 };
const skyPic = (() => {
  const a = noise(31, 16), c = noise(32, 32), r = rng(33);
  const cloud = pixels(W / 2, SKY.h / 2, (x, y) => {
    const band = Math.exp(-(((y - 40 - x * 0.62 + a(x / 40, y / 40) * 50 - 25) / 34) ** 2)), k = band * (a(x / 22, y / 22) * 0.6 + c(x / 9, y / 9) * 0.4), t = a(x / 50 + 5, y / 50);
    return [lerp(70, 150, t), lerp(120, 95, t), 190, k * 135];
  });
  const cv = canvas(W * SCENE, SKY.h * SCENE), g = cv.getContext('2d');
  g.scale(SCENE, SCENE);
  g.drawImage(cloud, 0, 0, W, SKY.h);
  for (let i = 0; i < 330; i++) {
    const big = r() ** 6;
    g.fillStyle = `rgba(${r() < 0.3 ? '255,226,190' : '205,226,255'},${0.18 + r() * 0.4 + big * 0.35})`;
    g.beginPath(); g.arc(r() * W, r() * SKY.h, 0.35 + big * 1.1, 0, TAU); g.fill();
  }
  return cv;
})();

// ---------------------------------------------------------------- the crossings

// Each crossing adds one idea. Speed is radians a second.
const CROSSINGS = [
  { length: 760, rocks: 9, crabs: 0, pits: 0, speed: 0.92, wedge: 0.40 },
  { length: 860, rocks: 10, crabs: 2, pits: 0, speed: 1.0, wedge: 0.38 },
  { length: 960, rocks: 11, crabs: 2, pits: 5, speed: 1.08, wedge: 0.38 },
  { length: 1020, rocks: 11, crabs: 3, pits: 5, speed: -1.12, wedge: 0.38 },
  { length: 1080, rocks: 11, crabs: 4, pits: 6, speed: 1.2, wedge: 0.40, turns: true },
  { length: 1140, rocks: 12, crabs: 4, pits: 7, speed: -1.2, wedge: 0.40, storm: true },
  { length: 1240, rocks: 12, crabs: 5, pits: 8, speed: 1.28, wedge: 0.42, turns: true, storm: true },
];

function makeBeach(n, seed) {
  const c = CROSSINGS[n];
  const rand = rng(seed * 31 + n * 7919);
  const H = SEA + c.length + 210;
  const nest = { x: 120 + rand() * 160, y: H - 130 };
  const things = [];
  const circles = [];

  // Rocks keep a gap a turtle can always squeeze through, so no beach is a dead end.
  const GAP = TURTLE_R * 2 + 16;
  const top = SEA + 60, bottom = nest.y - 80;
  for (let i = 0; i < c.rocks; i++) {
    const bandTop = top + (bottom - top) * (i / c.rocks);
    const bandH = (bottom - top) / c.rocks;
    for (let tries = 0; tries < 40; tries++) {
      const log = rand() < 0.28;
      const x = 34 + rand() * (W - 68), y = bandTop + rand() * bandH;
      const parts = [];
      let tilt = 0;
      if (log) {
        tilt = (rand() - 0.5) * 0.9;
        for (let k = -2; k <= 2; k++) parts.push({ x: x + Math.cos(tilt) * k * 13, y: y + Math.sin(tilt) * k * 13, r: 11, log: { x, y, tilt } });
      } else {
        parts.push({ x, y, r: 19 + rand() * 16 });
      }
      const clear = parts.every(p =>
        circles.every(q => Math.hypot(p.x - q.x, p.y - q.y) > p.r + q.r + GAP) &&
        (p.x - p.r > GAP || p.x - p.r < 6) && (W - p.x - p.r > GAP || W - p.x - p.r < 6));
      if (!clear) continue;
      things.push({ kind: log ? 'log' : 'rock', x, y, tilt, r: parts[0].r, look: rand(), parts });
      circles.push(...parts);
      break;
    }
  }

  const free = (x, y, r) => circles.every(q => Math.hypot(x - q.x, y - q.y) > q.r + r);
  const pits = [];
  for (let i = 0, tries = 0; i < c.pits && tries < 300; tries++) {
    const x = 40 + rand() * (W - 80), y = lerp(top, bottom, rand());
    if (!free(x, y, 24) || pits.some(p => Math.hypot(p.x - x, p.y - y) < 60)) continue;
    pits.push({ x, y, tilt: -0.3 + rand() * 0.6, flip: rand() < 0.5 ? -1 : 1 });
    i++;
  }
  const crabs = [];
  for (let i = 0; i < c.crabs; i++) {
    const y = lerp(top + 40, bottom - 60, (i + 0.3 + rand() * 0.4) / c.crabs);
    crabs.push({ x: 60 + rand() * 280, y, vx: (rand() < 0.5 ? -1 : 1) * (26 + rand() * 16), walk: rand() * 9, seen: 0, held: false, rile: 0, click: rand() * 2 });
  }
  // Give each crab open sand to walk on: the nearest spot that is clear of rocks and has some
  // room to either side. This comes after the dice are rolled, so the rest of the beach stays put.
  const room = (x, y) => {
    let left = 26, right = W - 26;
    for (const q of circles) {
      const up = Math.abs(q.y - y), need = q.r + 15;
      if (up >= need) continue;
      const half = Math.sqrt(need * need - up * up);
      if (Math.abs(q.x - x) < half) return 0;
      if (q.x < x) left = Math.max(left, q.x + half); else right = Math.min(right, q.x - half);
    }
    return right - left;
  };
  for (const k of crabs) {
    let best = null, least = Infinity;
    for (let dy = -72; dy <= 72; dy += 6) for (let x = 40; x <= W - 40; x += 5) {
      const far = Math.abs(x - k.x) + Math.abs(dy) * 1.5;
      if (far < least && room(x, k.y + dy) >= 90) { least = far; best = { x, y: k.y + dy }; }
    }
    if (best && room(k.x, k.y) < 90) Object.assign(k, best);
  }
  return { n, ...c, H, nest, things, circles, pits, crabs, rand };
}

// ---------------------------------------------------------------- painting the sand once

function paintSand(b) {
  const cv = canvas(W * SCENE, b.H * SCENE), g = cv.getContext('2d');
  const rand = rng(b.n * 97 + 5);
  g.scale(SCENE, SCENE);
  const sand = g.createLinearGradient(0, SEA, 0, b.H);
  sand.addColorStop(0, '#c9a673');
  sand.addColorStop(0.12, '#e9c98d');
  sand.addColorStop(1, '#f3dba4');
  g.fillStyle = sand;
  g.fillRect(0, 0, W, b.H);

  // Wind ripples.
  g.lineWidth = 2.2;
  for (let y = SEA + 70; y < b.H; y += 11) {
    g.strokeStyle = `rgba(150,104,58,${0.08 + rand() * 0.13})`;
    g.beginPath();
    const p1 = rand() * 9, p2 = rand() * 9, from = rand() * 160 - 60, to = from + 120 + rand() * 330;
    for (let x = from; x <= to; x += 8) g.lineTo(x, y + Math.sin(x * 0.021 + p1) * 6 + Math.sin(x * 0.057 + p2) * 2.4);
    g.stroke();
  }
  g.save();
  g.beginPath(); g.rect(0, SEA + 30, W, b.H); g.clip();
  g.fillStyle = g.createPattern(reliefTile, 'repeat');
  g.fillRect(0, 0, W, b.H);
  g.restore();
  for (let i = 0; i < b.H * 4; i++) {
    g.fillStyle = rand() < 0.5 ? 'rgba(120,78,42,.22)' : 'rgba(255,246,214,.45)';
    g.fillRect(rand() * W, SEA + rand() * (b.H - SEA), 0.6 + rand(), 0.6 + rand());
  }
  // Shells, weed and pebbles.
  for (let i = 0; i < b.H / 26; i++) {
    const x = rand() * W, y = SEA + 50 + rand() * (b.H - SEA - 50), k = rand();
    g.save();
    g.translate(x, y);
    g.rotate(rand() * TAU);
    if (k < 0.4) {
      g.fillStyle = ['#fff3dc', '#eaa58d', '#f6cdb8'][(rand() * 3) | 0];
      g.beginPath(); g.moveTo(0, 5); g.arc(0, 0, 5, Math.PI * 1.08, Math.PI * 1.92); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(120,60,40,.35)'; g.lineWidth = 0.6;
      for (let a = -2; a <= 2; a++) { g.beginPath(); g.moveTo(0, 4.4); g.lineTo(a * 1.9, -4 + Math.abs(a) * 0.6); g.stroke(); }
    } else if (k < 0.7) {
      g.strokeStyle = '#6f7a45'; g.lineWidth = 2; g.lineCap = 'round';
      for (let s = 0; s < 3; s++) { g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(6, -6 + s * 7, 12, 8 - s * 6, 20 + s * 3, -4 + s * 5); g.stroke(); }
    } else {
      g.fillStyle = 'rgba(112,92,84,.7)';
      g.beginPath(); g.ellipse(0, 0, 2 + rand() * 3, 1.6 + rand() * 2, 0, 0, TAU); g.fill();
    }
    g.restore();
  }
  // Grit and broken shell, thousands of bits, thickest along the line the last tide left.
  for (let i = 0; i < b.H * 1.7; i++) {
    const x = rand() * W, tide = rand() < 0.16, y = tide ? SEA + 74 + Math.sin(x * 0.02 + 1) * 9 + (rand() + rand() - 1) * 24 : SEA + 40 + rand() * (b.H - SEA - 40), r = 0.45 + rand() ** 3 * 1.05;
    g.fillStyle = 'rgba(92,56,34,.4)'; g.beginPath(); g.arc(x - r * 0.7, y + r * 0.8, r, 0, TAU); g.fill();
    g.fillStyle = ['#fff4dd', '#d9a184', '#9a8a86', '#c9b08a', '#7b6f74'][(rand() * 5) | 0]; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
  }
  // Wet sand and foam lines.
  const wet = g.createLinearGradient(0, SEA - 10, 0, SEA + 66);
  wet.addColorStop(0, 'rgba(92,84,86,.95)');
  wet.addColorStop(1, 'rgba(150,115,80,0)');
  g.fillStyle = wet;
  g.fillRect(0, 0, W, SEA + 66);

  for (const p of b.pits) footprint(g, p);
  nestArt(g, b.nest);
  for (const t of b.things) (t.kind === 'log' ? logArt : rockArt)(g, t);
  // The lamp's light is white close up and turns amber with distance, the way film sees it.
  const warm = g.createRadialGradient(LAMP.x, LAMP.y, 60, LAMP.x, LAMP.y, 1100);
  warm.addColorStop(0, '#ffffff'); warm.addColorStop(0.4, '#fff8ea'); warm.addColorStop(1, '#fae3c4');
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = warm; g.fillRect(0, 0, W, b.H);
  g.globalCompositeOperation = 'source-over';
  return { cv, g };
}

function footprint(g, p) {
  g.save();
  g.translate(p.x, p.y);
  g.rotate(p.tilt);
  g.scale(p.flip, 1);
  const blob = (dx, dy, c) => {
    g.fillStyle = c;
    g.beginPath();
    g.ellipse(dx, 15 + dy, 9.5, 11, 0, 0, TAU);
    g.ellipse(dx + 1.5, -8 + dy, 12.5, 14, 0.12, 0, TAU);
    g.fill();
    for (let i = 0; i < 5; i++) {
      g.beginPath();
      g.arc(dx - 10 + i * 5.4, -27 + Math.abs(i - 0.8) * 1.9 + dy, 4.3 - i * 0.55, 0, TAU);
      g.fill();
    }
  };
  blob(-1.5, -2, 'rgba(255,244,208,.8)');
  blob(0, 0, '#a77a4b');
  blob(1.2, 2, '#c1935e');
  g.restore();
}

function nestArt(g, n) {
  g.save();
  g.translate(n.x, n.y);
  g.fillStyle = 'rgba(255,241,205,.8)';
  g.beginPath(); g.ellipse(0, 2, 47, 39, 0, 0, TAU); g.fill();
  g.fillStyle = '#b1824f';
  g.beginPath(); g.ellipse(0, 4, 37, 29, 0, 0, TAU); g.fill();
  g.fillStyle = '#8f6539';
  g.beginPath(); g.ellipse(0, 0, 32, 22, 0, 0, TAU); g.fill();
  for (const [x, y, a] of [[-17, 3, 0.3], [15, 6, -0.5], [-4, 11, 1.2], [20, -7, 0.9], [-20, -9, 2]]) {
    g.save(); g.translate(x, y); g.rotate(a);
    g.fillStyle = '#fff6e4'; g.beginPath(); g.arc(0, 0, 7.5, 0, Math.PI); g.lineTo(-4, -3); g.lineTo(-1, 1); g.lineTo(2, -3); g.lineTo(5, 1); g.closePath(); g.fill();
    g.fillStyle = 'rgba(140,110,90,.35)'; g.beginPath(); g.arc(0, 0, 7.5, 0.6, Math.PI - 0.2); g.fill();
    g.restore();
  }
  g.restore();
}

const STONE = [[58, 52, 68], [86, 80, 94], [122, 114, 123], [163, 153, 154], [205, 194, 184], [236, 226, 208]];
function lumps(t) {
  const id = (t.look * 1e6) | 0, r = rng(id), a = noise(id, 16), size = Math.ceil(t.r * 2.3 * SCENE), R = t.r * SCENE;
  const away = Math.hypot(LAMP.x - t.x, LAMP.y - t.y), lx = (LAMP.x - t.x) / away, ly = (LAMP.y - t.y) / away;
  // Broken faces: each spot belongs to its nearest point, and leans the way that point does.
  const faces = Array.from({ length: 13 }, (_, i) => {
    const turn = i * 2.4 + r() * 0.8, out = Math.sqrt((i + 0.4) / 13) * 0.98, x = Math.cos(turn) * out, y = Math.sin(turn) * out;
    return { x, y, lean: (x * lx + y * ly) * 0.85 + (r() - 0.5) * 0.5 };
  });
  return pixels(size, size, (px, py) => {
    const u = (px - size / 2) / R, v = (py - size / 2) / R, rough = a(u * 6 + 8, v * 6 + 8) - 0.5;
    const x = u + rough * 0.14, y = v + (a(v * 6 + 3, u * 6 + 3) - 0.5) * 0.14;
    let near = 9, next = 9, face = faces[0];
    for (const f of faces) {
      const d = Math.hypot(x - f.x, y - f.y);
      if (d < near) { next = near; near = d; face = f; } else if (d < next) next = d;
    }
    const edge = clamp(1 - (next - near) / 0.07, 0, 1);
    const k = clamp(0.5 + face.lean * 0.42 + (u * lx + v * ly) * 0.16 + rough * 0.16 + edge * (face.lean > 0 ? 0.09 : -0.12), 0, 0.999) * (STONE.length - 1), i = Math.floor(k);
    return [0, 1, 2].map(n => lerp(STONE[i][n], STONE[i + 1][n], k - i)).concat(255);
  });
}

function rockArt(g, t) {
  const r = rng((t.look * 1e6) | 0), pts = [], N = 11;
  for (let i = 0; i < N; i++) { const a = (i / N) * TAU, d = t.r * (0.92 + r() * 0.18); pts.push([Math.cos(a) * d, Math.sin(a) * d]); }
  const shape = (k, dx, dy) => {
    g.beginPath();
    for (let i = 0; i <= N; i++) {
      const a = pts[i % N], b = pts[(i + 1) % N], mx = (a[0] + b[0]) / 2 * k + dx, my = (a[1] + b[1]) / 2 * k + dy;
      i ? g.quadraticCurveTo(a[0] * k + dx, a[1] * k + dy, mx, my) : g.moveTo(mx, my);
    }
  };
  g.save();
  g.translate(t.x, t.y);
  g.fillStyle = 'rgba(110,70,40,.4)'; shape(1.1, -3, 5); g.fill();
  // The outline is the rock you bump into. Everything inside it is lumps, lit from the lamp's side.
  g.fillStyle = '#5f5a66'; shape(1, 0, 0); g.fill();
  g.save(); g.clip(); g.drawImage(lumps(t), -t.r * 1.15, -t.r * 1.15, t.r * 2.3, t.r * 2.3); g.restore();
  g.strokeStyle = 'rgba(50,44,56,.55)'; g.lineWidth = 1.4; g.lineCap = 'round';
  g.beginPath(); g.moveTo(-t.r * 0.5, -t.r * 0.1); g.lineTo(-t.r * 0.15, t.r * 0.2); g.lineTo(-t.r * 0.2, t.r * 0.55); g.stroke();
  g.fillStyle = '#e8ddca';
  for (let i = 0; i < 6; i++) { const a = r() * TAU, d = t.r * (0.3 + r() * 0.45); g.beginPath(); g.arc(Math.cos(a) * d, Math.sin(a) * d, 1.2 + r() * 1.2, 0, TAU); g.fill(); }
  g.restore();
}

function logArt(g, t) {
  g.save();
  g.translate(t.x, t.y);
  g.rotate(t.tilt);
  g.fillStyle = 'rgba(110,70,40,.4)'; g.beginPath(); g.roundRect(-39, -6, 78, 21, 10); g.fill();
  g.fillStyle = '#8b7564'; g.beginPath(); g.roundRect(-38, -11, 76, 22, 10); g.fill();
  g.fillStyle = '#b39d86'; g.beginPath(); g.roundRect(-36, -10, 70, 11, 6); g.fill();
  // Grain, knots and the odd barnacle.
  const r = rng((t.look * 1e6) | 0);
  g.lineCap = 'round';
  for (let i = 0; i < 30; i++) {
    const x = -34 + r() * 56, y = -8.5 + r() * 17, w = Math.min(31 - x, 6 + r() * 22), dark = r() < 0.6;
    g.strokeStyle = dark ? 'rgba(66,46,38,.5)' : 'rgba(232,212,184,.4)'; g.lineWidth = 0.5 + r() * 0.8;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 1.6 + r() * 2, x + w, y); g.stroke();
  }
  for (let i = 0; i < 2; i++) {
    const x = -26 + r() * 46, y = -4 + r() * 8;
    g.fillStyle = '#5b463b'; g.beginPath(); g.ellipse(x, y, 4, 2.4, 0, 0, TAU); g.fill();
    g.strokeStyle = 'rgba(214,190,160,.6)'; g.lineWidth = 0.7; g.beginPath(); g.ellipse(x, y, 5.4, 3.5, 0, 0, TAU); g.stroke();
  }
  for (let i = 0; i < 7; i++) {
    const x = -32 + r() * 14, y = -6 + r() * 12;
    g.fillStyle = '#e8ddca'; g.beginPath(); g.arc(x, y, 1.5, 0, TAU); g.fill();
    g.fillStyle = '#6a5a55'; g.beginPath(); g.arc(x, y, 0.6, 0, TAU); g.fill();
  }
  g.strokeStyle = 'rgba(70,50,40,.5)'; g.lineWidth = 1.2;
  g.fillStyle = '#d8c3a3'; g.beginPath(); g.ellipse(34, 0, 5, 10, 0, 0, TAU); g.fill();
  g.beginPath(); g.ellipse(34, 0, 2.4, 5.4, 0, 0, TAU); g.stroke();
  g.restore();
}

// ---------------------------------------------------------------- sprites

function turtleArt(g, t, tuck, phase) {
  g.save();
  g.translate(t.x, t.y);
  g.rotate(t.face + Math.PI / 2);
  const s = (t.scale || 1) * 1.12;
  g.scale(s, s);
  const out = 1 - tuck, w = Math.sin(phase);
  const limb = (x, y, a, rx, ry) => { g.save(); g.translate(x * (0.45 + 0.55 * out), y * (0.5 + 0.5 * out)); g.rotate(a); g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, TAU); g.fill(); g.restore(); };
  // Light goes through a flipper, so it glows warm. warm is 0 in the dark and 1 in the lamp.
  const warm = t.warm || 0;
  g.fillStyle = warm ? `rgb(${lerp(121, 214, warm)},${lerp(167, 178, warm)},${lerp(101, 92, warm)})` : '#79a765';
  limb(-10.5, -5, 0.5 + w * 0.5, 8, 3.5);
  limb(10.5, -5, -0.5 + w * 0.5, 8, 3.5);
  limb(-7, 9, -0.7 - w * 0.35, 4.6, 2.7);
  limb(7, 9, 0.7 - w * 0.35, 4.6, 2.7);
  const hy = lerp(-6, -14, out);
  g.fillStyle = '#8fbd76';
  g.beginPath(); g.ellipse(w * 0.6 * out, hy, 5.1, 5.7, 0, 0, TAU); g.fill();
  if (out > 0.4) {
    g.fillStyle = '#141a22';
    g.beginPath(); g.arc(-2.8 + w * 0.6, hy - 1.6, 1.25, 0, TAU); g.arc(2.8 + w * 0.6, hy - 1.6, 1.25, 0, TAU); g.fill();
  }
  g.fillStyle = '#274d3e'; g.beginPath(); g.ellipse(0, 0, 9.6, 11.6, 0, 0, TAU); g.fill();
  g.fillStyle = '#4c8259';
  g.beginPath(); g.moveTo(0, -7.4); g.lineTo(4.4, -3.6); g.lineTo(4, 3); g.lineTo(0, 6.6); g.lineTo(-4, 3); g.lineTo(-4.4, -3.6); g.closePath(); g.fill();
  g.strokeStyle = '#8cb96f'; g.lineWidth = 0.9;
  g.stroke();
  for (const [a, b, c, d] of [[4.4, -3.6, 8.2, -5], [4, 3, 7.8, 5.8], [-4.4, -3.6, -8.2, -5], [-4, 3, -7.8, 5.8], [0, 6.6, 0, 10.6], [0, -7.4, 0, -10.6]]) { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); }
  if (warm) {
    const to = Math.atan2(LAMP.y - t.y, LAMP.x - t.x) - t.face - Math.PI / 2;
    g.strokeStyle = `rgba(255,236,176,${0.85 * warm})`; g.lineWidth = 1.7; g.lineCap = 'round';
    g.beginPath(); g.ellipse(0, 0, 8.8, 10.8, 0, to - 0.85, to + 0.85); g.stroke();
  }
  g.restore();
}

// claws runs from -1 (over its eyes, in the light) through 0 (walking) to 1 (up, about to pinch).
function crabArt(g, x, y, walk, claws) {
  const up = Math.max(0, claws), shy = Math.max(0, -claws);
  g.save();
  g.translate(x, y);
  g.scale(1 + up * 0.2, 1 + up * 0.2);
  g.lineCap = 'round';
  for (const s of [-1, 1]) {
    g.strokeStyle = '#a8412f'; g.lineWidth = 2.2;
    for (let i = 0; i < 3; i++) {
      const l = Math.sin(walk * 9 + i * 2 + s) * 2.4;
      g.beginPath(); g.moveTo(s * 8, i * 3 - 1); g.lineTo(s * 14, i * 4 - 4 + l); g.lineTo(s * 17, i * 5 + 1 + l); g.stroke();
    }
  }
  g.fillStyle = '#d5563f'; g.beginPath(); g.ellipse(0, 0, 11.5, 8.4, 0, 0, TAU); g.fill();
  g.fillStyle = '#ec8263'; g.beginPath(); g.ellipse(-1, -2.4, 7.6, 3.6, 0, 0, TAU); g.fill();
  g.fillStyle = '#fff'; g.beginPath(); g.arc(-3.6, -8.6, 2.5, 0, TAU); g.arc(3.6, -8.6, 2.5, 0, TAU); g.fill();
  g.fillStyle = '#1c1420'; g.beginPath(); g.arc(-3.4, -8.8, 1.2, 0, TAU); g.arc(3.8, -8.8, 1.2, 0, TAU); g.fill();
  const cx = 13 + up * 5 - shy * 8, cy = -13 - up * 11 + shy * 4, size = 5 + up * 2.5;
  for (const s of [-1, 1]) {
    g.strokeStyle = '#a8412f'; g.lineWidth = 2.2 + up;
    g.beginPath(); g.moveTo(s * 8, -4); g.lineTo(s * (13 + up * 5), -9 - up * 5); g.lineTo(s * cx, cy); g.stroke();
    // Each claw is a disc with a bite out of it. The bite points up when the claws do.
    const bite = lerp(-0.25, -Math.PI / 2, up), open = 0.45 + up * 0.2;
    g.fillStyle = '#e0644a';
    g.beginPath(); g.moveTo(s * cx, cy); g.arc(s * cx, cy, size, bite + open, bite - open + TAU); g.fill();
  }
  g.restore();
}

// A crab's eyes hold the light for a few seconds after the lamp has gone.
function crabEyes(g, x, y, glow) {
  for (const s of [-1, 1]) {
    g.fillStyle = `rgba(255,214,130,${0.22 * glow})`;
    g.beginPath(); g.arc(x + s * 3.8, y - 8.6, 5.5, 0, TAU); g.fill();
    g.fillStyle = `rgba(255,232,170,${0.95 * glow})`;
    g.beginPath(); g.arc(x + s * 3.8, y - 8.6, 2, 0, TAU); g.fill();
  }
}

function gullArt(g, x, y, s, flap) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  const f = Math.sin(flap) * 9;
  g.fillStyle = '#8f9bb0';
  for (const d of [-1, 1]) {
    g.beginPath(); g.moveTo(d * 5, -8); g.quadraticCurveTo(d * 32, -34 + f, d * 70, 2 + f); g.quadraticCurveTo(d * 38, -8 + f, d * 6, 14); g.fill();
    g.fillStyle = '#20263a'; g.beginPath(); g.moveTo(d * 53, -13 + f); g.quadraticCurveTo(d * 63, -8 + f, d * 70, 2 + f); g.quadraticCurveTo(d * 58, -4 + f, d * 48, -5 + f); g.fill();
    g.fillStyle = '#8f9bb0';
  }
  g.fillStyle = '#f7f7f2'; g.beginPath(); g.ellipse(0, 2, 10, 22, 0, 0, TAU); g.fill();
  g.beginPath(); g.moveTo(-7, 18); g.lineTo(0, 36); g.lineTo(7, 18); g.fill();
  g.beginPath(); g.arc(0, -21, 8.6, 0, TAU); g.fill();
  g.fillStyle = '#f2a33a'; g.beginPath(); g.moveTo(-3.6, -27); g.lineTo(0, -40); g.lineTo(3.6, -27); g.fill();
  g.fillStyle = '#d8402f'; g.beginPath(); g.arc(0.6, -34, 1.4, 0, TAU); g.fill();
  g.fillStyle = '#151a28'; g.beginPath(); g.arc(-4.4, -23, 1.6, 0, TAU); g.arc(4.4, -23, 1.6, 0, TAU); g.fill();
  g.restore();
}

// ---------------------------------------------------------------- sound, all synthesised

const sound = {
  on: true, ctx: null,
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const c = this.ctx = new AC();
    this.out = c.createGain();
    this.out.gain.value = this.on ? 0.8 : 0;
    this.out.connect(c.destination);
    const buf = this.noise = c.createBuffer(1, c.sampleRate * 3, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const surf = c.createBufferSource(); surf.buffer = buf; surf.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    this.surf = c.createGain(); this.surf.gain.value = 0.05;
    const swell = c.createOscillator(), depth = c.createGain();
    swell.frequency.value = 0.13; depth.gain.value = 0.035;
    swell.connect(depth).connect(this.surf.gain); swell.start();
    surf.connect(lp).connect(this.surf).connect(this.out); surf.start();
    const hum = c.createOscillator(); hum.type = 'triangle'; hum.frequency.value = 87;
    this.hum = c.createGain(); this.hum.gain.value = 0;
    hum.connect(this.hum).connect(this.out); hum.start();
  },
  set(v) { this.on = v; if (this.ctx) this.out.gain.setTargetAtTime(v ? 0.8 : 0, this.ctx.currentTime, 0.05); },
  tone(f0, f1, len, vol, type = 'sine', pan = 0, when = 0) {
    const c = this.ctx; if (!c) return;
    const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + when;
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + len);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g);
    if (c.createStereoPanner) { const p = c.createStereoPanner(); p.pan.value = clamp(pan, -1, 1); g.connect(p).connect(this.out); } else g.connect(this.out);
    o.start(t); o.stop(t + len + 0.05);
  },
  hiss(freq, len, vol) {
    const c = this.ctx; if (!c) return;
    const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), t = c.currentTime;
    s.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    s.connect(f).connect(g).connect(this.out); s.start(t, Math.random() * 2); s.stop(t + len);
  },
  crawl() { this.hiss(1900, 0.09, 0.05); },
  look() { this.tone(62, 44, 0.16, 0.3); this.tone(58, 40, 0.2, 0.24, 'sine', 0, 0.2); this.tone(980, 640, 0.4, 0.035, 'sawtooth', -0.3, 0.3); },
  missed() { this.tone(330, 247, 0.5, 0.06); },
  tuck() { this.tone(300, 170, 0.09, 0.09, 'triangle'); },
  crab(pan, v) { this.tone(1500, 900, 0.03, v, 'square', pan); this.tone(1700, 950, 0.03, v, 'square', pan, 0.07); },
  claws(pan) { for (let i = 0; i < 4; i++) this.tone(2100, 1200, 0.04, 0.13, 'square', pan, i * 0.11); },
  gull() { for (let i = 0; i < 3; i++) this.tone(1250 - i * 60, 720, 0.24, 0.1, 'sawtooth', 0.2, i * 0.2); },
  bonk() { this.tone(210, 70, 0.17, 0.3, 'triangle'); this.tone(760, 420, 0.2, 0.06, 'sawtooth', 0, 0.16); },
  snatch() { this.hiss(700, 0.35, 0.35); this.tone(420, 90, 0.4, 0.2, 'triangle'); },
  rumble() { this.hiss(90, 1.4, 0.9); },
  found(n) { [196, 294, 392, 494, 587, 740, 784].slice(0, n).forEach((f, i) => this.tone(f, f, 1.6, 0.07, 'sine', (i % 3 - 1) * 0.4, i * 0.16)); },
  sea() { this.hiss(900, 1.3, 0.16); [392, 494, 587, 784].forEach((f, i) => this.tone(f, f, 0.7, 0.09, 'sine', 0, i * 0.12)); },
};

// ---------------------------------------------------------------- state

let b, sandPic, boltCv, mask, maskG, beamCv, beamG, litCv, litG;
let turtle, results = [], mode = 'title', clock = 0, camY = 0, seed = todaySeed(), daily = true;
let angle = 0, spin = 1, spinFor = 0, notice = 0, dive = null, storm = null, stormIn = 8, flash = 0;
let manual = false, blind = false;           // for tests: hand-driven clock, no light painting
let glance = null, swept = 0, told = {};       // a gull's shadow going over, how far the lamp just turned, tips already given
let puff = null;                              // sand and feathers where a gull hit a rock
let pod = null;                               // the turtles in the sea, once the seventh gets home
let tipIn = 0, dusk = 0;                     // first crossing: when the shadow tip shows, how long the first light lingers
let hintFor = 0, pointer = null, trackGap = 0, over = 0, stats;
const keys = new Set();

function load(n) {
  b = makeBeach(n, seed);
  const s = paintSand(b);
  sandPic = s;
  mask = canvas(W * MASK, b.H * MASK); maskG = mask.getContext('2d');
  beamCv = canvas(W * MASK, b.H * MASK); beamG = beamCv.getContext('2d');
  boltCv = b.storm ? castBolt() : null;
  turtle = { x: b.nest.x, y: b.nest.y - 6, face: -Math.PI / 2, tuck: 1, phase: 0, scale: 1, lit: false, moving: false, stuck: 0, seen: 0, hid: 0, eyed: 0 };
  angle = b.speed > 0 ? Math.PI * 1.35 : Math.PI * 0.05;
  spin = b.speed; spinFor = 9;
  notice = 0; dive = null; glance = null; storm = null; stormIn = 6; flash = 0; over = 0;
  // The first turtle hatches just as the light has gone over, so the player starts with a look at
  // the beach and its shadows, and the light isn't back for a whole turn.
  pod = null; puff = null; tipIn = 2.8; dusk = n === 0 ? TAU - 1 : 0;
  if (dusk) {
    const past = Math.atan2(turtle.y - LAMP.y, turtle.x - LAMP.x) + b.wedge / 2 + 0.06;
    for (angle = Math.PI / 2 - b.wedge / 2; angle < past; angle += 0.04) castBeam(0);
    angle = past;
  }
  camY = targetCam();
}

function begin() {
  sound.start();
  results = []; told = {};
  $('title').hidden = $('end').hidden = true;
  load(0);
  mode = 'crawl';
  eggs();
  say('Hold to crawl up to the sea.', 2.7);
}

function say(text, secs) { $('hint').textContent = text; $('hint').classList.add('on'); hintFor = secs; }

const HINTS = [null, 'The light stops crabs. Look where they are.', 'Footprints are deep. Go around them.', 'The light is going the other way.', 'Now it changes its mind.', 'Thunder, then lightning. Shadows still hide you.', 'Last one. Go.'];

// Each result is 'home', or what got the turtle: 'gull' or 'crab'.
const homeCount = () => results.filter(r => r === 'home').length;

function finish(how) {
  results.push(how);
  eggs();
  if (results.length < CLUTCH) {
    load(results.length);
    mode = 'crawl';
    if (HINTS[b.n]) say(HINTS[b.n], 3.4);
    return;
  }
  mode = 'end';
  const n = homeCount();
  $('tally').textContent = n === 0 ? 'None of the seven made it' : `${n} of 7 reached the sea`;
  $('verdict').textContent = ['The gulls slept well.', 'One is a start.', 'Two sets of tracks in the wet sand.', 'Three heads in the waves.', 'More than half. Good night for turtles.', 'Five of them, already past the breakers.', 'One short of the whole nest.', 'The whole nest. The gulls went hungry.'][n];
  if (!n && !results.includes('gull')) $('verdict').textContent = 'The crabs ate well.';
  $('row').innerHTML = results.map(egg).join('');
  $('share').textContent = 'Copy my result';
  $('end').hidden = false;
  $('again').focus({ preventScroll: true });
}

function egg(kind) {
  if (kind === 'home') return '<svg viewBox="0 0 32 38"><g fill="#79a765"><ellipse cx="6" cy="13" rx="7" ry="3.4" transform="rotate(30 6 13)"/><ellipse cx="26" cy="13" rx="7" ry="3.4" transform="rotate(-30 26 13)"/><circle cx="16" cy="6" r="5"/><ellipse cx="8" cy="30" rx="4" ry="2.6" transform="rotate(-40 8 30)"/><ellipse cx="24" cy="30" rx="4" ry="2.6" transform="rotate(40 24 30)"/></g><ellipse cx="16" cy="20" rx="10" ry="12.5" fill="#4c8259"/><path d="M16 12l5 4-1 7-4 4-4-4-1-7z" fill="#8cb96f"/></svg>';
  if (kind === 'crab') return '<svg viewBox="0 0 32 38"><g transform="rotate(14 16 19)"><path d="M12 36Q11 28 16 22" stroke="#a8412f" stroke-width="4.5" stroke-linecap="round" fill="none"/><path d="M17 16L23 6.6A11 11 0 1 1 11 6.6Z" fill="#e0644a"/><path d="M9.6 10.5A8.4 8.4 0 0 0 11 21" stroke="#f39a7c" stroke-width="2" stroke-linecap="round" fill="none"/></g></svg>';
  if (kind === 'gull') return '<svg viewBox="0 0 32 38"><path d="M9 35C10 20 16 8 25 3c2 12-3 23-13 27z" fill="#b9c3d3"/><path d="M8 36C12 24 17 14 23 7" stroke="#59647c" stroke-width="1.6" fill="none"/></svg>';
  return `<svg viewBox="0 0 32 38"><ellipse cx="16" cy="20" rx="11" ry="14" fill="#fff6e4" opacity="${kind === 'now' ? 1 : 0.5}"/></svg>`;
}

function eggs() {
  $('clutch').innerHTML = Array.from({ length: CLUTCH }, (_, i) => egg(i < results.length ? results[i] : i === results.length ? 'now' : 'egg')).join('');
}

// ---------------------------------------------------------------- light

const inBeam = (x, y) => angleGap(Math.atan2(y - LAMP.y, x - LAMP.x), angle) < b.wedge / 2;

// How far from the lamp a shadow ends, looking along one ray. The lamp is high up, so shadows
// are longer far down the beach and short near the sea. off runs from -1 to 1 across the shadow.
function shadowEnd(c, ray, off) {
  const away = Math.hypot(c.x - LAMP.x, c.y - LAMP.y);
  if (!c.log) return away + c.r * (SHADOW + away / 260) * (0.6 + 0.4 * Math.sqrt(Math.max(0, 1 - off * off)));
  // A log's shadow is measured from where the ray leaves the whole log, so its five parts make one clean edge.
  const l = c.log, dx = l.x - LAMP.x, dy = l.y - LAMP.y, D = Math.hypot(dx, dy);
  return logExit(l, ray, D) - 10 + 20 * (SHADOW + D / 260);
}

// Where a ray from the lamp comes out of a log: a box with a round end either side.
function logExit(l, ray, D) {
  const r = 11 * 0.96, half = 26, c = Math.cos(l.tilt), s = Math.sin(l.tilt), ox = LAMP.x - l.x, oy = LAMP.y - l.y;
  const u = ox * c + oy * s, v = oy * c - ox * s, du = Math.cos(ray - l.tilt), dv = Math.sin(ray - l.tilt);
  let out = 0;
  for (const end of [-half, half]) {
    const near = (end - u) * du - v * dv, miss = (end - u) * dv + v * du;
    if (Math.abs(miss) <= r) out = Math.max(out, near + Math.sqrt(r * r - miss * miss));
  }
  const span = (at, step, reach) => [(-reach - at) / step, (reach - at) / step].sort((a, b) => a - b);
  const [inU, outU] = span(u, du || 1e-9, half), [inV, outV] = span(v, dv || 1e-9, r);
  if (Math.max(inU, inV) < Math.min(outU, outV)) out = Math.max(out, Math.min(outU, outV));
  return out || D;
}

function shaded(x, y) {
  const dx = x - LAMP.x, dy = y - LAMP.y, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len;
  return b.circles.some(c => {
    const along = (c.x - LAMP.x) * ux + (c.y - LAMP.y) * uy;
    if (along <= 0 || along >= len - 2) return false;
    const off = ((c.x - LAMP.x) * uy - (c.y - LAMP.y) * ux) / (c.r * 0.96);
    return Math.abs(off) < 1 && len < shadowEnd(c, Math.atan2(dy, dx), off);
  });
}

function castBeam(fade) {
  maskG.globalCompositeOperation = 'destination-out';
  maskG.fillStyle = `rgba(0,0,0,${fade})`;
  maskG.fillRect(0, 0, mask.width, mask.height);

  // Only bother with the shadows while the wedge is over the beach.
  if (angleGap(angle, Math.PI * 0.75) > Math.PI * 0.25 + b.wedge) return;
  const g = beamG, far = b.H + 600;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'source-over';
  g.clearRect(0, 0, beamCv.width, beamCv.height);
  g.setTransform(MASK, 0, 0, MASK, 0, 0);
  g.fillStyle = '#fff';
  for (const [k, a] of [[1, 0.35], [0.88, 0.5], [0.74, 1]]) {
    g.globalAlpha = a;
    g.beginPath();
    g.moveTo(LAMP.x, LAMP.y);
    g.arc(LAMP.x, LAMP.y, far, angle - b.wedge / 2 * k, angle + b.wedge / 2 * k);
    g.fill();
  }
  g.globalAlpha = 1;
  cutShadows(g);
  maskG.globalCompositeOperation = 'source-over';
  maskG.drawImage(beamCv, 0, 0);
}

// Rub every rock and log's shadow out of a picture of the light.
function cutShadows(g) {
  g.globalCompositeOperation = 'destination-out';
  for (const c of b.circles) {
    const a = Math.atan2(c.y - LAMP.y, c.x - LAMP.x), px = -Math.sin(a) * c.r * 0.96, py = Math.cos(a) * c.r * 0.96;
    const back = c.log ? c.r : 0, ox = c.x + Math.cos(a) * back, oy = c.y + Math.sin(a) * back;
    const ax = ox + px, ay = oy + py, bx = ox - px, by = oy - py;
    const away = Math.hypot(c.x - LAMP.x, c.y - LAMP.y);
    g.beginPath();
    g.moveTo(ax, ay);
    for (let i = 8; i >= -8; i--) {
      const off = i / 8, turn = a + Math.asin(off * c.r * 0.96 / away), d = shadowEnd(c, turn, off);
      g.lineTo(LAMP.x + Math.cos(turn) * d, LAMP.y + Math.sin(turn) * d);
    }
    // A rock's shadow starts from its far side, so the light keeps the whole rock.
    if (c.log) g.lineTo(bx, by); else g.arc(c.x, c.y, c.r * 0.96, a - Math.PI / 2, a + Math.PI / 2);
    if (c.log) {
      // A log keeps its own shadow off its back.
      const l = c.log, back = new Path2D(), hole = new Path2D();
      back.rect(-200, -400, W + 600, b.H + 800);
      hole.roundRect(-38, -11, 77, 22, 10);
      back.addPath(hole, new DOMMatrix().translate(l.x, l.y).rotate(l.tilt * 360 / TAU));
      g.save(); g.clip(back, 'evenodd'); g.fill(); g.restore();
    } else g.fill();
  }
}

// Lightning lights the whole beach at once, from the lamp's side, so its shadows are the ones
// the player already knows. They never move, so this is painted once for each beach.
function castBolt() {
  const cv = canvas(W * MASK, b.H * MASK), g = cv.getContext('2d');
  g.scale(MASK, MASK);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, b.H);
  cutShadows(g);
  // Rocks and logs stay lit on top, and a little light gets into the shadows.
  g.globalCompositeOperation = 'source-over';
  for (const t of b.things) {
    g.save();
    g.translate(t.x, t.y);
    g.rotate(t.tilt);
    g.beginPath();
    if (t.kind === 'log') g.roundRect(-38, -11, 77, 22, 10); else g.arc(0, 0, t.r, 0, TAU);
    g.fill();
    g.restore();
  }
  g.globalCompositeOperation = 'destination-over';
  g.globalAlpha = 0.15;
  g.fillRect(0, 0, W, b.H);
  return cv;
}

// ---------------------------------------------------------------- moving the world

let W2H = 1.7;                                // view height over view width
const viewH = () => W * W2H;
function targetCam() { return pod ? -230 : mode === 'title' ? -30 : clamp(turtle.y - viewH() * 0.6, -30, Math.max(-30, b.H - viewH())); }

function wantedDirection() {
  let x = 0, y = 0;
  if (keys.has('ArrowLeft') || keys.has('a')) x--;
  if (keys.has('ArrowRight') || keys.has('d')) x++;
  if (keys.has('ArrowUp') || keys.has('w')) y--;
  if (keys.has('ArrowDown') || keys.has('s')) y++;
  if (x || y) return Math.atan2(y, x);
  if (pointer) {
    const wx = pointer.x * W, wy = camY + pointer.y * viewH();
    if (Math.hypot(wx - turtle.x, wy - turtle.y) > 7) return Math.atan2(wy - turtle.y, wx - turtle.x);
  }
  return null;
}

function step(dt) {
  clock += dt;
  if (hintFor > 0 && (hintFor -= dt) <= 0) $('hint').classList.remove('on');

  // The lamp.
  if (b.turns && mode === 'crawl') {
    spinFor -= dt;
    // Only turn round while the light is out over the sea, so it never flips on top of you.
    if (spinFor < 0 && Math.sin(angle) < -0.5) { spin = -spin; spinFor = 7 + b.rand() * 8; }
  }
  // Behind the title the beam idles back and forth over the beach.
  // Crossing, it drags a little as it passes the turtle.
  let turn = spin * dt;
  if (mode === 'crawl') {
    const gap = angleGap(Math.atan2(turtle.y - LAMP.y, turtle.x - LAMP.x), angle) - b.wedge / 2;
    turn *= lerp(1, LINGER, clamp(1 - gap / 0.2, 0, 1));
  }
  swept = Math.abs(turn);
  if (pod) {
    // The last look goes out to sea, and stays there.
    const to = Math.atan2(-50 - LAMP.y, 172 - LAMP.x) + Math.sin(clock * 0.5) * 0.05;
    b.wedge = Math.min(0.66, b.wedge + dt * 0.12);   // wide enough to hold them all
    turn = clamp(wrap(to - angle + Math.PI) - Math.PI, -1.3 * dt, 1.3 * dt);
  }
  angle = mode === 'title' ? 2.12 + Math.sin(clock * 0.55 - 0.5) * 0.42 : wrap(angle + turn);
  if (glance && (glance.t += dt) > GLIDE) glance = null;
  if (puff && (puff.t += dt) > 2) puff = null;
  if (mode === 'crawl') dusk = Math.max(0, dusk - swept);
  if (!blind) castBeam(1 - Math.exp(-dt * (dusk ? 0.4 : 0.7)));
  flash = Math.max(0, flash - dt * 1.5);

  if (sound.ctx && sound.hum) {
    const here = Math.atan2(turtle.y - LAMP.y, turtle.x - LAMP.x);
    const near = mode === 'crawl' ? clamp(1 - angleGap(here, angle) / 0.9, 0, 1) : 0;
    sound.hum.gain.setTargetAtTime(near * near * 0.13, sound.ctx.currentTime, 0.05);
  }
  const shone = inBeam(turtle.x, turtle.y) && !shaded(turtle.x, turtle.y) ? 1 : 0;
  turtle.warm = lerp(turtle.warm || 0, shone, 1 - Math.exp(-dt * (shone ? 14 : 5)));
  if (turtle.warm < 0.01) turtle.warm = 0;
  crabs(dt);
  if (mode === 'crawl') crawl(dt);
  else if (pod) swimOut(dt);
  else if (mode === 'swim') {
    over += dt;
    turtle.y -= 46 * dt; turtle.phase += dt * 7; turtle.tuck = 0;
    turtle.face = lerp(turtle.face, -Math.PI / 2, 0.08);
    if (over > 2.3) finish('home');
  } else if (mode === 'taken') {
    over += dt;
    if (dive) dive.t += dt;
    if (turtle.by === 'crab') haul(dt);
    if (over > (turtle.by === 'crab' ? 2.4 : 2)) finish(turtle.by);
  }
  if (pod) camY = lerp(camY, targetCam(), 1 - Math.exp(-dt * 1.4));
  else if (mode !== 'end') camY = lerp(camY, targetCam(), 1 - Math.exp(-dt * 4));
}

// The seventh turtle swims out to the ones that got there first. The light finds them all, then the score.
function swimOut(dt) {
  const t = turtle, [x, y] = POD[0], d = Math.hypot(x - t.x, y - t.y);
  over += dt;
  t.tuck = 0;
  const want = d > 12 ? Math.atan2(y - t.y, x - t.x) : -Math.PI / 2;
  t.face += (wrap(want - t.face + Math.PI) - Math.PI) * (1 - Math.exp(-dt * 3));
  if (d > 1) { const v = Math.min(62, d * 2) * dt; t.x += (x - t.x) / d * v; t.y += (y - t.y) / d * v; }
  for (const p of pod.all) { p.phase += dt * (p === t && d > 12 ? 7 : 3); if (p !== t) p.warm = pod.glow; }
  if (!pod.found && over > 2 && angleGap(Math.atan2(-50 - LAMP.y, 172 - LAMP.x), angle) < 0.12) { pod.found = over; sound.found(pod.all.length); }
  pod.glow = clamp(pod.glow + (pod.found ? dt : 0), 0, 1);
  if (mode === 'swim' && pod.found && over > pod.found + 3) finish('home');
}

// Which way along the beach a crab has the longest clear run: -1 for left, 1 for right.
function clearSide(c) {
  const run = side => Math.min(140, ...b.circles.filter(q => (q.x - c.x) * side > 0 && Math.abs(q.y - c.y) < q.r + 14).map(q => Math.abs(q.x - c.x) - q.r));
  const left = run(-1), right = run(1);
  return left === right ? (c.x < W / 2 ? -1 : 1) : left > right ? -1 : 1;
}

// A pinched turtle gets picked up and carried off sideways, still paddling.
function haul(dt) {
  const t = turtle, c = t.crab, lift = 1 - Math.exp(-dt * 9);
  if (over > 0.45 && !(inBeam(c.x, c.y) && !shaded(c.x, c.y))) {   // even now, the light stops a crab
    c.x += c.vx * dt; c.walk += dt * 2.4;
    for (const q of b.circles) {
      const dx = c.x - q.x, dy = c.y - q.y, d = Math.hypot(dx, dy) || 1, need = q.r + 14;
      if (d < need) { c.x = q.x + dx / d * need; c.y = q.y + dy / d * need; }
    }
    c.click -= dt;
    if (c.click < 0) { sound.crab((c.x - W / 2) / 200, 0.05 * clamp(2.4 - over, 0, 1)); c.click = 0.17; }
  }
  t.x = lerp(t.x, c.x, lift);
  t.y = lerp(t.y, c.y - 31 + Math.sin(c.walk * 9) * 1.5, lift);
  if (over > 0.45) t.x = c.x;
  t.face += (wrap(-Math.PI / 2 - t.face + Math.PI) - Math.PI) * lift;
  t.tuck = lerp(t.tuck, 0.25, lift); t.phase += dt * 13;
}

// The light stops a crab where it stands, and so does a gull overhead. In the dark it walks, and if
// a turtle crawls too close it puts its claws up first. Tuck in or back off and it loses interest.
function crabs(dt) {
  const t = turtle;
  for (const c of b.crabs) {
    const lit = flash > 0.3 || (inBeam(c.x, c.y) && !shaded(c.x, c.y)), d = Math.hypot(c.x - t.x, c.y - t.y);
    c.held = lit || !!dive;
    c.seen = lit ? 1 : Math.max(0, c.seen - dt * 0.28);
    if (mode === 'taken' && t.by === 'crab') continue;
    if (mode === 'crawl' && !c.held && d < REACH && t.tuck < 0.5) {
      if (!c.rile) {
        sound.claws((c.x - t.x) / 60);
        if (!told.claws) { told.claws = true; say('Claws up. Let go!', 1.6); }
      }
      c.rile = Math.min(1, c.rile + dt / WARN);
      if (c.rile === 1 && d < PINCH) { lose('crab', c); return; }
      continue;
    }
    if (c.rile) {
      c.rile = Math.max(0, c.rile - dt / 0.5);
      if (!c.rile) c.vx = Math.abs(c.vx) * (c.x < t.x ? -1 : 1);   // off it goes, away from the turtle
      continue;
    }
    if (c.held) continue;
    c.walk += dt;
    c.x += c.vx * dt;
    const bump = b.circles.some(q => Math.hypot(c.x - q.x, c.y - q.y) < q.r + 15 && (q.x - c.x) * c.vx > 0);
    if (bump || (c.x < 26 && c.vx < 0) || (c.x > W - 26 && c.vx > 0)) c.vx = -c.vx;
    c.click -= dt;
    if (mode === 'crawl' && d < 150 && c.click < 0) { sound.crab((c.x - t.x) / 120, 0.05 * (1 - d / 160)); c.click = 0.5 + d / 200; }
  }
}

// A gull can't land on a turtle pressed up against a rock or a log.
const cover = t => b.circles.find(c => Math.hypot(t.x - c.x, t.y - c.y) < c.r + TURTLE_R + 9);

function crawl(dt) {
  const want = wantedDirection();
  const t = turtle;
  t.moving = want !== null;
  if (t.moving && t.tuck > 0.99) t.wasTucked = true;
  if (!t.moving && t.tuck === 0) sound.tuck();
  t.tuck = clamp(t.tuck + (t.moving ? -7 : 6) * dt, 0, 1);

  const inPit = b.pits.some(p => Math.hypot(t.x - p.x, t.y - p.y) < 19);
  if (t.moving) {
    t.face += (wrap(want - t.face + Math.PI) - Math.PI) * (1 - Math.exp(-dt * 11));
    const v = SPEED * (inPit ? 0.32 : 1) * (1 - t.tuck);
    t.x += Math.cos(t.face) * v * dt;
    t.y += Math.sin(t.face) * v * dt;
    t.phase += dt * 11;
    trackGap += v * dt;
    if (trackGap > 7) { trackGap = 0; track(); sound.crawl(); }
  }
  t.x = clamp(t.x, 13, W - 13);
  t.y = Math.min(t.y, b.H - 60);
  for (const c of b.circles) {
    const dx = t.x - c.x, dy = t.y - c.y, d = Math.hypot(dx, dy) || 1, need = c.r + TURTLE_R - 1;
    if (d < need) { t.x = c.x + dx / d * need; t.y = c.y + dy / d * need; }
  }

  // Being seen. Crawling in the light is nearly always fatal. Tucked in the open, the gulls look
  // once and remember, so a second pass brings one down. Only the light missing you in a shadow
  // makes them forget. Passes are counted by how far the lamp turns, so its speed doesn't matter.
  const under = inBeam(t.x, t.y), dark = shaded(t.x, t.y), beam = under && !dark, part = swept / b.wedge;
  t.lit = beam || (flash > 0.35 && !dark);
  if (!dive) {
    if (beam) {
      if (!t.seen) { glance = { t: 0, x: t.x, y: t.y }; sound.look(); }
      t.seen += part;
      notice += t.tuck > 0.6 ? LOOK * part : 3.4 * dt;
    } else if (t.lit) notice += t.tuck > 0.6 ? 0 : 3.4 * dt;   // lightning only catches a crawler in the open
    else if (under) { t.hid += part; notice -= CALM * part; }
    if (!under && (t.seen || t.hid)) {
      if (t.seen > 0.5 && !told.look) { told.look = true; say('They saw something. Next time, be in a shadow.', 3.4); }
      else if (t.hid > 0.8 && t.eyed > 0.3) { sound.missed(); if (!told.missed) { told.missed = true; say('Missed you. They\u2019ve forgotten.', 2.4); } }
      t.seen = t.hid = 0;
    }
    if (!under) t.eyed = notice;
    notice = clamp(notice, 0, 1);
    if (notice >= 1) { dive = { t: 0, x: t.x, y: t.y, from: t.x < W / 2 ? W + 120 : -120, hit: false }; sound.gull(); say('Gull! Get against a rock!', 1.5); }
  }
  if (dive) {
    dive.t += dt;
    if (dive.t < STRIKE - 0.25) { dive.x = t.x; dive.y = t.y; }
    // A turtle up against a rock makes the gull swing into the rock. This only moves the picture.
    const rock = cover(t), edge = rock ? rock.r * 0.55 / Math.hypot(t.x - rock.x, t.y - rock.y) : 0, late = dive.t > STRIKE - 0.35;
    const to = rock && late ? { x: rock.x + (t.x - rock.x) * edge, y: rock.y + (t.y - rock.y) * edge } : dive;
    if (!dive.aim || !late) dive.aim = { x: dive.x, y: dive.y };
    else if (!dive.hit) { const k = 1 - Math.exp(-dt * 12); dive.aim.x = lerp(dive.aim.x, to.x, k); dive.aim.y = lerp(dive.aim.y, to.y, k); }
    if (!dive.hit && dive.t >= STRIKE) {
      dive.hit = true;
      if (!rock) return lose('gull');
      sound.hiss(700, 0.2, 0.2); sound.bonk(); notice = 0.5;
      dive.bonk = true; puff = { t: 0, ...dive.aim };
      say(told.bonk ? 'Missed.' : rock.log ? 'Beak, meet log.' : 'Beak, meet rock.', 1.8); told.bonk = true;
    }
    if (dive.t > STRIKE + 1) dive = null;
  }

  if (b.storm) {
    stormIn -= dt;
    if (stormIn < 1.1 && !storm) { storm = true; sound.rumble(); }
    if (stormIn < 0) { flash = 1; storm = null; stormIn = 7 + b.rand() * 5; }
  }

  // First crossing teaches by timing.
  if (b.n === 0 && !dive) {
    const here = Math.atan2(t.y - LAMP.y, t.x - LAMP.x), eta = wrap(here - angle) / spin;
    if (eta < 0.95 && eta > 0.1 && !shaded(t.x, t.y)) say('Light coming. Let go and tuck in.', 0.7);
    else if ((tipIn -= dt) <= 0 && hintFor <= 0 && !t.lit) { tipIn = 9; say('Rocks throw shadows. The gulls can\u2019t see you there.', 3); }
  }
  if (t.y < SEA + 6) {
    mode = 'swim'; over = 0; dive = null; sound.sea();
    if (results.length === CLUTCH - 1) return lastHome();
    say(['Home.', 'In she goes.', 'Splash.', 'Gone, under a wave.'][b.n % 4], 1.8);
  }
}

function lastHome() {
  const n = homeCount();
  pod = { all: [turtle], found: 0, glow: 0 };
  glance = null; storm = null;
  for (let i = 1; i <= n; i++) pod.all.push({ x: POD[i][0], y: POD[i][1], face: -Math.PI / 2, phase: i * 1.7, scale: 1 });
  say(['Just the one.', 'The other one waited.'][n] || 'The others waited.', 3);
}

function lose(to, crab) {
  mode = 'taken'; over = 0; turtle.by = to; turtle.crab = crab;
  if (to === 'crab') { dive = null; sound.crab(0, 0.2); crab.vx = 74 * clearSide(crab); crab.click = 0; }
  sound.snatch();
  say(to === 'gull' ? 'The gull saw.' : 'Pinched.', 1.7);
}

function track() {
  const g = sandPic.g, t = turtle;
  g.save();
  g.translate(t.x, t.y);
  g.rotate(t.face + Math.PI / 2);
  g.fillStyle = 'rgba(128,86,46,.42)';
  const s = Math.sin(t.phase) * 2;
  g.beginPath(); g.ellipse(-10, s, 4.2, 1.7, 0.5, 0, TAU); g.fill();
  g.beginPath(); g.ellipse(10, -s, 4.2, 1.7, -0.5, 0, TAU); g.fill();
  g.fillRect(-0.8, -3.5, 1.6, 7);
  g.restore();
}

// ---------------------------------------------------------------- drawing

const view = $('view'), G = view.getContext('2d');
let px = 1, airCv, airG, glowCv, glowG, haloCv, haloG;
let rich = true;                              // off on a phone that can't keep up

function resize() {
  const r = view.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  view.width = Math.round(r.width * dpr);
  view.height = Math.round(r.height * dpr);
  px = view.width / W;
  W2H = view.height / view.width;
  litCv = canvas(view.width, view.height);
  litG = litCv.getContext('2d');
  airCv = canvas(view.width / 3, view.height / 3); airG = airCv.getContext('2d');
  glowCv = canvas(view.width / 8, view.height / 8); glowG = glowCv.getContext('2d');
  haloCv = canvas(view.width / 24, view.height / 24); haloG = haloCv.getContext('2d');
  if (b) camY = targetCam();
}

function sceneTo(g, alpha) {
  // The slice of the sand picture behind the camera.
  const sy = Math.max(0, camY), h = Math.min(viewH(), b.H - sy), off = sy - camY;
  g.globalAlpha = alpha;
  g.drawImage(sandPic.cv, 0, sy * SCENE, W * SCENE, h * SCENE, 0, off * px, W * px, h * px);
  g.globalAlpha = 1;
}

function draw() {
  const g = G, vh = viewH();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#0a1226';
  g.fillRect(0, 0, view.width, view.height);
  sceneTo(g, 0.05);

  // Lit sand, cut out by the light mask.
  litG.globalCompositeOperation = 'copy';
  const sy = Math.max(0, camY), h = Math.min(vh, b.H - sy);
  litG.imageSmoothingEnabled = true;
  litG.drawImage(mask, 0, sy * MASK, W * MASK, h * MASK, 0, (sy - camY) * px, W * px, h * px);
  litG.globalCompositeOperation = 'source-over';
  if (flash > 0 && boltCv) {
    litG.globalAlpha = Math.min(0.7, flash);
    litG.drawImage(boltCv, 0, sy * MASK, W * MASK, h * MASK, 0, (sy - camY) * px, W * px, h * px);
    litG.globalAlpha = 1;
  }
  litG.globalCompositeOperation = 'source-in';
  sceneTo(litG, 1);
  g.drawImage(litCv, 0, 0);

  g.setTransform(px, 0, 0, px, 0, -camY * px);
  sea(g);

  air(g);
  if (rich) weather(g);

  if (glance && mode !== 'swim') gullShadow(g);
  const t = turtle;
  for (const c of b.crabs) {
    const near = clamp(1.5 - Math.hypot(c.x - t.x, c.y - t.y) / 62, 0, 0.75) * (mode === 'end' ? 0 : 1);
    const body = c === t.crab ? clamp((2.3 - over) / 0.5, 0, 1) : c.rile ? 1 : Math.max(near, c.seen * 4 - 3);   // the body fades fast, the eyes slowly
    if (body > 0 && c.held && inBeam(c.x, c.y) && c.seen === 1) footing(g, c.x, c.y + 3, 11, 1);
    if (body > 0) { g.globalAlpha = body; crabArt(g, c.x, c.y, c.walk, c.rile ? Math.min(1, c.rile * 5) : c.held ? -1 : 0); g.globalAlpha = 1; }
    if (body < 1 && c.seen > 0 && c !== t.crab) crabEyes(g, c.x, c.y, c.seen);
    g.globalAlpha = 1;
  }

  // The turtle carries a scrap of its own moonlight so you never lose it.
  const taken = mode === 'taken' && t.by === 'gull' && dive;
  if (pod) podArt(g);
  else if (!taken) {
    const glow = g.createRadialGradient(t.x, t.y, 4, t.x, t.y, 58);
    glow.addColorStop(0, 'rgba(150,190,235,.26)');
    glow.addColorStop(1, 'rgba(150,190,235,0)');
    g.globalAlpha = t.crab ? clamp((2.3 - over) / 0.5, 0, 1) : 1;
    g.fillStyle = glow; g.fillRect(t.x - 60, t.y - 60, 120, 120);
    if (mode === 'taken') g.globalAlpha = clamp((2.3 - over) / 0.5, 0, 1);
    if (mode === 'swim') g.globalAlpha = clamp(2 - over, 0, 1);
    if (t.warm && t.y > SEA + 8 && !t.crab) footing(g, t.x, t.y, 11, t.warm);
    turtleArt(g, t, t.tuck, t.phase);
    g.globalAlpha = 1;
  }
  if (dive) drawDive(g, t, taken);
  if (puff) puffArt(g);
  lighthouse(g);
  if (rich) bloom(g);

  g.setTransform(px, 0, 0, px, 0, 0);
  if (storm) { g.fillStyle = `rgba(150,170,220,${calm ? 0.05 : 0.04 + 0.04 * Math.sin(clock * 9)})`; g.fillRect(0, 0, W, vh); }
  const shade = g.createLinearGradient(0, 0, 0, 110);
  shade.addColorStop(0, 'rgba(7,13,28,.62)'); shade.addColorStop(1, 'rgba(7,13,28,0)');
  g.fillStyle = shade; g.fillRect(0, 0, W, 110);
  if (mode === 'crawl' || mode === 'taken') { eye(g, W / 2, 82); dial(g); }
}

// Where the lamp's light falls, from 0 to 1 at the middle of the beam.
const beamAt = (x, y) => clamp((1 - angleGap(Math.atan2(y - LAMP.y, x - LAMP.x), angle) / (b.wedge / 2)) * 2.5, 0, 1);

// The light in the air: shafts with haze drifting through, and gaps where a rock or a log is in the way.
function air(g) {
  if (!pod && !(Math.sin(angle) > -0.35 && Math.cos(angle) < 0.3)) return;
  const a = airG, s = airCv.width / W, w = b.wedge;
  a.setTransform(1, 0, 0, 1, 0, 0);
  a.globalCompositeOperation = 'source-over';
  a.clearRect(0, 0, airCv.width, airCv.height);
  a.setTransform(s, 0, 0, s, 0, -camY * s);
  const beam = a.createRadialGradient(LAMP.x, LAMP.y, 10, LAMP.x, LAMP.y, 1000);
  beam.addColorStop(0, 'rgba(255,232,196,.5)');
  beam.addColorStop(0.3, 'rgba(255,224,186,.15)');
  beam.addColorStop(1, 'rgba(255,216,170,.07)');
  a.fillStyle = beam;
  const wedge = (mid, half) => { a.beginPath(); a.moveTo(LAMP.x, LAMP.y); a.arc(LAMP.x, LAMP.y, 2200, mid - half, mid + half); a.fill(); };
  a.globalAlpha = 0.4; wedge(angle, w / 2);
  a.globalAlpha = 0.5; wedge(angle, w * 0.42);
  for (let i = 0; i < 6; i++) {
    a.globalAlpha = 0.35 + 0.25 * Math.sin(clock * 0.6 + i * 2.1);
    wedge(angle + w * (i - 2.5) * 0.14 + Math.sin(clock * 0.23 + i * 1.7) * w * 0.05, w * (0.012 + (i * 5 % 4) * 0.009));
  }
  a.globalAlpha = 1;
  a.fillStyle = '#fff';
  cutShadows(a);
  a.fillStyle = a.createPattern(hazeTile, 'repeat');
  const drift = calm ? 0 : clock * 7;
  a.save(); a.translate(drift % 384, 0); a.scale(3, 3); a.fillRect(-128, camY / 3 - 1, 128 + W / 3 + 1, viewH() / 3 + 2); a.restore();
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'lighter';
  g.drawImage(airCv, 0, 0, view.width, view.height);
  g.restore();
}

// Blown sand in the beam, and rain on the stormy crossings. All of it follows the clock, so nothing is stored.
function weather(g) {
  if (calm) return;
  const vh = viewH() + 40, wrapY = y => camY - 20 + (((y - camY) % vh) + vh) % vh;
  for (let i = 0; i < 46; i++) {
    const x = ((i * 137.5 + clock * (14 + i % 5 * 5)) % (W + 20)) - 10, y = wrapY(i * 71.3 + Math.sin(clock * 0.7 + i) * 9 + clock * 5);
    if (y < SEA + 14) continue;
    const k = beamAt(x, y);
    if (!k || shaded(x, y)) continue;
    g.fillStyle = `rgba(255,248,220,${k * (0.3 + 0.3 * Math.sin(i * 7 + clock))})`;
    g.beginPath(); g.ellipse(x, y, 1.7, 0.8, 0.3, 0, TAU); g.fill();
  }
  if (!b.storm) return;
  g.lineCap = 'round'; g.lineWidth = 0.9;
  for (let i = 0; i < 90; i++) {
    const fall = clock * (1.5 + i % 4 * 0.12) + i * 0.618, n = Math.floor(fall), k = fall - n;
    const x = (i * 83.7 + n * 151.3) % (W + 40) - 20, y = wrapY(i * 47.9 + n * 211.7);
    const lit = Math.max(beamAt(x, y) * (shaded(x, y) ? 0.25 : 1), flash * 0.6);
    if (k < 0.6) {
      const h = (0.6 - k) * 170;
      g.strokeStyle = `rgba(214,228,246,${0.09 + 0.36 * lit})`;
      g.beginPath(); g.moveTo(x + h * 0.16, y - h); g.lineTo(x + h * 0.16 + 2.4, y - h - 15); g.stroke();
    } else {
      const o = (k - 0.6) / 0.4;
      g.strokeStyle = `rgba(214,228,246,${(1 - o) * (0.1 + 0.4 * lit)})`;
      g.beginPath(); g.ellipse(x, y, 1 + o * 5, 0.6 + o * 3, 0, 0, TAU); g.stroke();
    }
  }
}

// The small shadow of something standing in the lamp's light.
function footing(g, x, y, r, k) {
  const a = Math.atan2(y - LAMP.y, x - LAMP.x);
  g.save();
  g.translate(x + Math.cos(a) * r * 1.1, y + Math.sin(a) * r * 1.1);
  g.rotate(a);
  g.fillStyle = `rgba(38,24,32,${0.42 * k})`;
  g.beginPath(); g.ellipse(0, 0, r * 1.5, r * 0.85, 0, 0, TAU); g.fill();
  g.restore();
}

// Bright things spill a soft glow. The picture is shrunk, darkened so only the bright parts are left,
// shrunk again to blur it, and laid back over itself.
function bloom(g) {
  const w = glowCv.width, h = glowCv.height;
  glowG.globalCompositeOperation = 'copy';
  glowG.drawImage(view, 0, 0, w, h);
  glowG.globalCompositeOperation = 'multiply';
  glowG.drawImage(glowCv, 0, 0);
  glowG.drawImage(glowCv, 0, 0);
  haloG.globalCompositeOperation = 'copy';
  haloG.drawImage(glowCv, 0, 0, haloCv.width, haloCv.height);
  glowG.globalCompositeOperation = 'source-over';
  glowG.globalAlpha = 0.6;
  glowG.drawImage(haloCv, 0, 0, w, h);
  glowG.globalAlpha = 1;
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'lighter';
  g.globalAlpha = 0.2;
  g.drawImage(glowCv, 0, 0, view.width, view.height);
  g.restore();
}

function sea(g) {
  if (camY > SEA + 40) return;
  const swell = Math.sin(clock * 0.9) * 7, top = Math.min(-60, camY - 20);
  const edge = (y, amp, sp) => {
    g.beginPath(); g.moveTo(0, top);
    for (let x = 0; x <= W; x += 10) g.lineTo(x, y + swell + Math.sin(x * 0.024 + clock * sp) * amp + Math.sin(x * 0.061 - clock * sp * 0.7) * amp * 0.4);
    g.lineTo(W, top); g.closePath();
  };
  g.fillStyle = 'rgba(205,235,232,.55)'; edge(SEA + 5, 6, 0.7); g.fill();
  const deep = g.createLinearGradient(0, -30, 0, SEA);
  deep.addColorStop(0, '#0c1f42'); deep.addColorStop(1, '#1d5a72');
  g.fillStyle = deep; edge(SEA, 6, 0.7); g.fill();
  g.save();
  g.clip();
  // The sky, lying in the water in wobbling strips.
  g.globalCompositeOperation = 'lighter';
  const strip = Math.round(6 * px), first = Math.max(0, Math.floor((SKY.top - camY) * px / strip)), end = Math.min(viewH(), SEA + 20 - camY) * px;
  g.setTransform(1, 0, 0, 1, 0, 0);          // whole pixels, so no seams show between strips
  for (let i = first; i * strip < end; i++) {
    const y = camY + i * strip / px, sway = Math.sin(y * 0.11 + clock * 0.8) * (1 + (y - SKY.top) / 130);
    if (y < SKY.top) continue;
    g.globalAlpha = 0.85 * clamp((SEA + 8 - y) / 90, 0.15, 1);
    g.drawImage(skyPic, 0, (y - SKY.top) * SCENE, W * SCENE, strip / px * SCENE, Math.round((sway - 6) * px), i * strip, view.width + 12 * px, strip);
  }
  g.setTransform(px, 0, 0, px, 0, -camY * px);
  g.globalAlpha = 1;
  // Light goes through the thin water at the edge and turns it green.
  if (Math.sin(angle) > -0.3) {
    const thin = g.createLinearGradient(0, SEA - 75, 0, SEA + 8);
    thin.addColorStop(0, 'rgba(70,220,190,0)'); thin.addColorStop(1, 'rgba(80,200,170,.15)');
    g.fillStyle = thin;
    g.beginPath(); g.moveTo(LAMP.x, LAMP.y); g.arc(LAMP.x, LAMP.y, 700, angle - b.wedge / 2, angle + b.wedge / 2); g.fill();
  }
  g.restore();
  // Wet sand is a poor mirror: it pulls the light into long streaks.
  for (let i = 0; i < 70; i++) {
    const x = (i * 5.9 + Math.sin(i * 5) * 5) % W, y = SEA + 7 + swell, k = beamAt(x, y + 16);
    if (!k) continue;
    const len = 22 + (i * 29) % 34, wide = 1.6 + i % 4, streak = g.createLinearGradient(0, y, 0, y + len);
    streak.addColorStop(0, 'rgba(255,240,205,0)'); streak.addColorStop(0.3, `rgba(255,240,205,${0.2 * k})`); streak.addColorStop(1, 'rgba(255,230,190,0)');
    g.fillStyle = streak;
    g.beginPath(); g.ellipse(x + Math.sin(clock * 0.8 + i) * 1.5, y + len / 2, wide, len / 2, 0, 0, TAU); g.fill();
  }
  g.lineCap = 'round';
  // Glints down the beam.
  for (let i = 0; i < 120; i++) {
    const y = camY > -60 ? -30 + (i * 61.7) % 172 : -270 + (i * 61.7) % 412, x = (i * 113.3 + Math.sin(clock * 0.5 + i) * 6) % W, k = beamAt(x, y);
    if (!k) continue;
    g.fillStyle = `rgba(255,244,206,${k * (0.32 + 0.3 * Math.sin(clock * 1.3 + i * 1.9))})`;
    g.beginPath(); g.ellipse(x, y, 2 + i % 4 * 1.3, 0.8, 0, 0, TAU); g.fill();
  }
  // Spray where the water runs up the sand.
  if (rich && !calm) for (let i = 0; i < 34; i++) {
    const life = (clock * 0.55 + i * 0.37) % 1, x = (i * 53.9 + Math.floor(clock * 0.55 + i * 0.37) * 97) % W, up = Math.sin(life * Math.PI);
    g.fillStyle = `rgba(226,246,242,${(1 - life) * (0.22 + 0.6 * beamAt(x, SEA + 8))})`;
    g.beginPath(); g.arc(x + (i % 5 - 2) * life * 5, SEA + 9 + swell - up * (5 + i % 4 * 4) + life * 7, 0.7 + i % 3 * 0.35, 0, TAU); g.fill();
  }
  for (let i = 0; i < (pod ? 62 : 26); i++) {
    const x = (i * 97 + clock * (4 + i % 3)) % (W + 40) - 20, y = i < 26 ? -20 + (i * 53) % 150 : -250 + (i * 53) % 230, w = 8 + (i * 7) % 18;
    const lit = clamp(1 - angleGap(Math.atan2(y - LAMP.y, x - LAMP.x), angle) / (b.wedge * 0.6), 0, 1);
    g.strokeStyle = `rgba(190,232,232,${0.1 + 0.07 * Math.sin(clock * 1.5 + i) + lit * 0.6})`;
    g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + w / 2, y - 3, x + w, y); g.stroke();
  }
  if (mode === 'swim' && !pod) {
    // Sea sparkle around a turtle that made it.
    for (let i = 0; i < 16; i++) {
      const a = i * 2.4, d = 10 + ((i * 13 + over * 40) % 44);
      g.fillStyle = `rgba(140,255,232,${clamp(1 - d / 54, 0, 1) * clamp(2.3 - over, 0, 1)})`;
      g.beginPath(); g.arc(turtle.x + Math.cos(a) * d, turtle.y + 8 + Math.sin(a) * d * 0.7, 2, 0, TAU); g.fill();
    }
  }
}

function podArt(g) {
  for (const t of pod.all) {
    const x = t.x, y = t.y + Math.sin(clock * 1.6 + t.phase * 0.1) * 2, wet = clamp((SEA - t.y) / 30, 0, 1);
    const glow = g.createRadialGradient(x, y, 4, x, y, 46);
    glow.addColorStop(0, `rgba(170,240,230,${0.16 + 0.24 * pod.glow})`);
    glow.addColorStop(1, 'rgba(170,240,230,0)');
    g.fillStyle = glow; g.fillRect(x - 46, y - 46, 92, 92);
    // A ripple either side, trailing behind.
    g.strokeStyle = `rgba(205,240,235,${wet * (0.18 + 0.4 * pod.glow)})`; g.lineWidth = 1.6; g.lineCap = 'round';
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(x + s * 13, y - 6); g.quadraticCurveTo(x + s * 19, y + 8, x + s * 25, y + 25); g.stroke(); }
    g.globalAlpha = t === turtle ? 1 : 0.4 + 0.6 * pod.glow;
    turtleArt(g, { ...t, y }, 0, t.phase);
    g.globalAlpha = 1;
  }
}

function lighthouse(g) {
  if (camY > 200) return;
  g.fillStyle = '#1a1c2c';
  g.beginPath(); g.moveTo(W, 8); g.quadraticCurveTo(W - 40, 20, W - 36, 58); g.quadraticCurveTo(W - 44, 100, W, 122); g.fill();
  g.fillStyle = '#2b2d41';
  g.beginPath(); g.moveTo(W, 20); g.quadraticCurveTo(W - 28, 30, W - 25, 60); g.quadraticCurveTo(W - 30, 92, W, 108); g.fill();
  g.fillStyle = '#efe6d6'; g.beginPath(); g.arc(W + 4, LAMP.y, 23, 0, TAU); g.fill();
  g.strokeStyle = '#c8473a'; g.lineWidth = 6; g.beginPath(); g.arc(W + 4, LAMP.y, 15, 0, TAU); g.stroke();
  // Railing posts and window bars.
  g.strokeStyle = '#4a4458'; g.lineWidth = 1.3; g.beginPath(); g.arc(W + 4, LAMP.y, 21.5, 0, TAU); g.stroke();
  for (let i = 0; i < 18; i++) {
    const a = i / 18 * TAU, c = Math.cos(a), d = Math.sin(a);
    g.fillStyle = '#4a4458'; g.beginPath(); g.arc(W + 4 + c * 21.5, LAMP.y + d * 21.5, 1.5, 0, TAU); g.fill();
    if (i % 2) { g.strokeStyle = 'rgba(60,40,40,.7)'; g.lineWidth = 1; g.beginPath(); g.moveTo(W + 4 + c * 7, LAMP.y + d * 7); g.lineTo(W + 4 + c * 11.5, LAMP.y + d * 11.5); g.stroke(); }
  }
  const lamp = g.createRadialGradient(W + 2, LAMP.y, 1, W + 2, LAMP.y, 46);
  lamp.addColorStop(0, 'rgba(255,240,190,1)'); lamp.addColorStop(0.2, 'rgba(255,221,140,.8)'); lamp.addColorStop(1, 'rgba(255,210,120,0)');
  g.fillStyle = lamp; g.beginPath(); g.arc(W + 2, LAMP.y, 46, 0, TAU); g.fill();
}

function drawDive(g, t, taken) {
  const k = clamp(dive.t / STRIKE, 0, 1), leave = Math.max(0, dive.t - STRIKE);
  if (k < 1) {
    g.fillStyle = `rgba(0,0,0,${0.55 * k})`;
    g.beginPath(); g.ellipse(dive.x, dive.y + 4, lerp(8, 33, k), lerp(4, 22, k), 0, 0, TAU); g.fill();
    g.strokeStyle = `rgba(255,120,90,${0.3 + 0.6 * k})`; g.lineWidth = 2;
    g.beginPath(); g.ellipse(dive.x, dive.y + 4, lerp(60, 33, k), lerp(42, 22, k), 0, 0, TAU); g.stroke();
    // Point out the cover.
    g.strokeStyle = `rgba(160,235,190,${0.35 + 0.35 * Math.sin(clock * 10)})`;
    for (const c of b.circles) if (Math.hypot(c.x - t.x, c.y - t.y) < 170) { g.beginPath(); g.arc(c.x, c.y, c.r + 9, 0, TAU); g.stroke(); }
  }
  // Where the gull is at a moment of its dive. A few faint copies of the moments just gone make the blur.
  const aim = dive.aim || dive;
  const at = time => {
    // One that hit a rock needs a moment, then leaves in a hurry.
    const k = clamp(time / STRIKE, 0, 1), leave = Math.max(0, time - STRIKE - (dive.bonk ? 0.3 : 0)), e = k * k, up = leave * leave * (dive.bonk ? 900 : 330) + leave * 120;
    return { x: lerp(dive.from, aim.x, e) + (leave ? (dive.from > 0 ? -1 : 1) * leave * 90 : 0), y: lerp(dive.y + 330, aim.y + 14, e) - up, size: lerp(1.9, 0.92, k) + leave * 0.6, flap: clock * (k < 1 ? 5 : 15) };
  };
  if (rich && !calm) for (let i = 6; i > 0; i--) {
    const m = at(Math.max(0, dive.t - i * 0.016));
    g.globalAlpha = 0.2 - i * 0.025;
    gullArt(g, m.x, m.y, m.size, m.flap);
  }
  g.globalAlpha = 1;
  const now = at(dive.t);
  if (taken) turtleArt(g, { x: now.x, y: now.y - 24, face: Math.sin(clock * 10) * 0.3 - Math.PI / 2, scale: 1 + leave * 0.3 }, 0, clock * 20);
  const daze = dive.bonk ? Math.max(0, 1 - (dive.t - STRIKE) / 0.5) : 0;
  g.save();
  g.translate(now.x, now.y);
  g.rotate(Math.sin((dive.t - STRIKE) * 26) * 0.3 * daze);
  g.scale(1 + daze * 0.12, 1 - daze * 0.2);
  gullArt(g, 0, 0, now.size, now.flap);
  g.restore();
}

// Sand thrown up where a gull hit a rock, and the feathers it left behind.
function puffArt(g) {
  const { x, y, t } = puff, out = 1 - Math.exp(-t * 5), gone = clamp((2 - t) / 0.7, 0, 1);
  const dust = clamp(1 - t / 0.7, 0, 1);
  for (let i = 0; i < 14 && dust; i++) {
    const a = i * 2.4, d = out * (22 + i % 4 * 7);
    g.fillStyle = `rgba(232,206,156,${dust * 0.55})`;
    g.beginPath(); g.arc(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.8, 1.6 + i % 3 + out * 2.5, 0, TAU); g.fill();
  }
  for (let i = 0; i < 6; i++) {
    const a = i * 1.05 + 0.4, d = out * (24 + i * 13 % 30), sway = Math.sin(t * 3.4 + i * 2);
    g.save();
    g.translate(x + Math.cos(a) * d + sway * 7 * t, y + Math.sin(a) * d * 0.7 - out * 10 + t * 15);
    g.rotate(a + sway * 0.7);
    g.fillStyle = `rgba(238,242,248,${0.92 * gone})`;
    g.beginPath(); g.moveTo(-8, 0); g.quadraticCurveTo(-1, -4.6, 8, -0.6); g.quadraticCurveTo(0, 3.6, -8, 0); g.fill();
    g.strokeStyle = `rgba(120,132,156,${0.8 * gone})`; g.lineWidth = 0.7;
    g.beginPath(); g.moveTo(-10, 0.3); g.lineTo(6, -0.5); g.stroke();
    g.restore();
  }
}

// A gull going over for a look, seen only as its shadow on the sand.
function gullShadow(g) {
  const k = glance.t / GLIDE, f = Math.sin(glance.t * 5) * 5;
  g.save();
  g.translate(glance.x + lerp(230, -230, k), glance.y + lerp(-120, 120, k));
  g.rotate(-2.05);
  g.scale(1.15, 1.15);
  g.fillStyle = `rgba(7,13,28,${0.62 * Math.sin(Math.PI * k)})`;
  g.beginPath();
  g.moveTo(0, -30); g.quadraticCurveTo(8, -22, 8, -9);
  g.quadraticCurveTo(34, -30 + f, 70, 4 + f); g.quadraticCurveTo(36, -6 + f, 8, 12);
  g.lineTo(6, 32); g.lineTo(-6, 32); g.lineTo(-8, 12);
  g.quadraticCurveTo(-36, -6 + f, -70, 4 + f); g.quadraticCurveTo(-34, -30 + f, -8, -9);
  g.quadraticCurveTo(-8, -22, 0, -30);
  g.fill();
  g.restore();
}

// The gulls' attention: an eye that opens. Red means one more look brings a gull.
function eye(g, x, y) {
  const o = dive ? 1 : notice, w = 21, h = 1.2 + o * 11;
  g.save();
  g.translate(x, y);
  const wide = 1 + (glance ? 0.45 * Math.sin(Math.PI * glance.t / GLIDE) : 0);
  g.scale(wide, wide);
  g.beginPath(); g.moveTo(-w, 0); g.quadraticCurveTo(0, -h * 1.7, w, 0); g.quadraticCurveTo(0, h * 1.7, -w, 0); g.closePath();
  g.strokeStyle = 'rgba(7,13,28,.6)'; g.lineWidth = 7; g.lineJoin = 'round'; g.stroke();   // a dark edge, for bright sand
  g.fillStyle = '#f5ecd2'; g.fill();
  g.save(); g.clip();
  g.fillStyle = o > 0.45 ? '#e2553d' : '#e8a53c'; g.beginPath(); g.arc(0, 0, 8.6, 0, TAU); g.fill();
  g.fillStyle = '#10131f'; g.beginPath(); g.arc(0, 0, 4.2, 0, TAU); g.fill();
  g.restore();
  g.strokeStyle = '#f5ecd2'; g.lineWidth = 2; g.lineCap = 'round'; g.stroke();
  g.restore();
}

// Which way the lamp is pointing, for when it is off screen.
function dial(g) {
  if (camY < 30) return;
  g.save();
  g.translate(W - 30, 78);
  g.fillStyle = 'rgba(14,23,46,.8)'; g.beginPath(); g.arc(0, 0, 17, 0, TAU); g.fill();
  g.strokeStyle = 'rgba(160,180,220,.3)'; g.lineWidth = 1; g.stroke();
  g.fillStyle = '#ffdf94'; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 15, angle - 0.3, angle + 0.3); g.fill();
  g.beginPath(); g.arc(0, 0, 3.4, 0, TAU); g.fill();
  g.restore();
}

// ---------------------------------------------------------------- input and loop

function point(e) {
  const r = view.getBoundingClientRect();
  pointer = { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
}
view.addEventListener('pointerdown', e => { sound.start(); point(e); try { view.setPointerCapture(e.pointerId); } catch { /* synthetic pointers can't be captured */ } });
view.addEventListener('pointermove', e => { if (pointer) point(e); });
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) view.addEventListener(ev, () => { pointer = null; });
view.addEventListener('contextmenu', e => e.preventDefault());
const keyName = e => (e.key.length === 1 ? e.key.toLowerCase() : e.key);
addEventListener('keydown', e => { if (e.key.startsWith('Arrow')) e.preventDefault(); keys.add(keyName(e)); });
addEventListener('keyup', e => keys.delete(keyName(e)));
addEventListener('blur', () => { keys.clear(); pointer = null; });
addEventListener('resize', resize);

$('play').onclick = begin;
$('again').onclick = () => { seed = (Math.random() * 1e9) | 0; daily = false; begin(); };
$('mute').onclick = () => {
  sound.set(!sound.on);
  $('mute').textContent = sound.on ? 'Sound on' : 'Sound off';
  $('mute').setAttribute('aria-pressed', String(!sound.on));
};
$('share').onclick = async () => {
  const n = homeCount();
  const day = daily ? new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : 'practice beach';
  const link = location.hostname.endsWith('github.io') ? '\n' + location.origin + location.pathname : '';
  const text = `Little Dark Beach, ${day}\n${n}/7 ${results.map(r => ({ home: '\u{1F422}', gull: '\u{1FAB6}', crab: '\u{1F980}' })[r]).join('')}${link}`;
  try { await navigator.clipboard.writeText(text); $('share').textContent = 'Copied'; } catch { $('share').textContent = text; }
};

let last = 0, slow = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000 || 0);
  last = now;
  // A long run of slow frames turns off the glow, the weather and the blur. The game matters more.
  if (rich && !manual && !document.hidden) { slow = clamp(slow + (dt > 0.024 ? 1 : -1), 0, 90); if (slow === 90) rich = false; }
  if (!manual && !document.hidden) { step(dt); draw(); }
  requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => { if (sound.ctx) document.hidden ? sound.ctx.suspend() : sound.ctx.resume(); });

resize();
load(0);
turtle.x = 170; turtle.y = 268; turtle.tuck = 0;   // posed for the title
eggs();
requestAnimationFrame(frame);

// For tests and for filming: drive the clock by hand.
window.beach = {
  manual(v) { manual = v; }, blind(v) { blind = v; }, rich(v) { rich = v; }, step, draw, begin,
  seed(s) { seed = s; }, skipTo(n) { results = Array(n).fill('home'); eggs(); load(n); mode = 'crawl'; },
  steer(a) { keys.clear(); pointer = null; if (a) { pointer = { x: (turtle.x + Math.cos(a.dir) * 60) / W, y: (turtle.y + Math.sin(a.dir) * 60 - camY) / viewH() }; } },
  get state() { return { mode, turtle, b, angle, spin, notice, dive, flash, stormIn, results, LAMP, camY }; },
  lit: (x, y) => inBeam(x, y) && !shaded(x, y), shaded,
};
