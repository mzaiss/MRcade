const B = window.ExciteBloch;

const LEVELS = [];
for (let i = 1; i <= 12; i++) LEVELS.push(i * 0.25);

const START_PHASE = (220 * Math.PI) / 180;
const HOT = (15 * Math.PI) / 180;

const canvas = document.getElementById("view");
const ctx = canvas.getContext("2d");
const levelsEl = document.getElementById("levels");
const pulseBtn = document.getElementById("pulse");
const againBtn = document.getElementById("again");
const flipEl = document.getElementById("flip");
const highEl = document.getElementById("high");
const metaEl = document.getElementById("meta");
const statusEl = document.getElementById("status");
const mxyEl = document.getElementById("mxy");
const mxEl = document.getElementById("mx");
const mzEl = document.getElementById("mz");
const pips = document.querySelectorAll("#pips i");

const sphere = buildSphere();

let levelIndex = 0;
let omega = 0;
let dur = 0;
let perfOrigin = 0;
let committed = { m: [0, 0, 1], t: 0 };
let pulse = null;
let phases = [];
let result = null;
let highScore = null;
let trail = [];
let started = false;

let azimuth = Math.atan2(5.6, 2.4);
let elevation = Math.asin(1.5 / Math.hypot(2.4, 5.6, 1.5));
const homeAzimuth = azimuth;
const homeElevation = elevation;
const camRadius = 7.35;
const FOV = (28 * Math.PI) / 180;

const levelButtons = LEVELS.map((f, i) => {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = f.toFixed(2) + " Hz";
  btn.addEventListener("click", () => setLevel(i));
  levelsEl.appendChild(btn);
  return btn;
});

function setLevel(i) {
  levelIndex = i;
  const f = LEVELS[i];
  omega = Math.PI * 2 * f;
  dur = 0.1 / f;
  levelButtons.forEach((btn, k) => btn.classList.toggle("active", k === i));
  reset(performance.now());
  paintMeta();
}

function reset(ts) {
  perfOrigin = ts / 1000 - START_PHASE / omega;
  const t = phys(ts);
  committed = { m: [0, 0, 1], t };
  pulse = null;
  phases = [];
  result = null;
  trail = [];
}

function phys(ts) {
  return ts / 1000 - perfOrigin;
}

function advance(t) {
  if (!pulse || t < pulse.t0 + pulse.dur) return;
  const end = pulse.t0 + pulse.dur;
  committed = {
    m: B.samplePulse(pulse.m0, omega, pulse.t0, pulse.alpha, pulse.dur, end),
    t: end,
  };
  phases.push(pulse.alpha);
  pulse = null;
  if (phases.length >= 3 && result === null) {
    result = B.flipDegrees(committed.m);
    if (highScore === null || Math.abs(result - 90) < Math.abs(highScore - 90)) highScore = result;
  }
}

function labAt(t) {
  if (pulse && t >= pulse.t0 && t < pulse.t0 + pulse.dur) {
    return B.samplePulse(pulse.m0, omega, pulse.t0, pulse.alpha, pulse.dur, t);
  }
  return B.free(committed.m, omega, committed.t, t);
}

function fire(ts) {
  const t = phys(ts);
  advance(t);
  if (pulse || phases.length >= 3) return;
  pulse = {
    t0: t,
    alpha: B.phase(omega, t),
    m0: labAt(t),
    dur,
  };
}

function targetAlpha() {
  return phases.length ? phases[0] : 0;
}

function circDist(a, b) {
  let d = (a - b) % B.TAU;
  d = ((d % B.TAU) + B.TAU) % B.TAU;
  if (d > Math.PI) d -= B.TAU;
  return Math.abs(d);
}

function formatDur(sec) {
  if (sec >= 0.1) return sec.toFixed(2) + " s";
  return Math.round(sec * 1000) + " ms";
}

function paintMeta() {
  const f = LEVELS[levelIndex];
  metaEl.textContent = "ω₀ = " + f.toFixed(2) + " Hz · sinc " + formatDur(dur);
}

function formatFlip(deg) {
  const text = Math.max(0, Math.min(180, deg)).toFixed(2);
  const dot = text.indexOf(".");
  return text.slice(0, dot).padStart(3, "0") + text.slice(dot);
}

function deg(alpha) {
  let d = Math.round((alpha * 180) / Math.PI) % 360;
  if (d < 0) d += 360;
  return d;
}

function paintHud(m, t) {
  const flip = B.flipDegrees(m);
  const mxy = Math.hypot(m[0], m[1]);
  flipEl.textContent = formatFlip(flip) + "°";
  mxyEl.textContent = "|Mxy| " + mxy.toFixed(2);
  mxEl.textContent = "Mx " + m[0].toFixed(2);
  mzEl.textContent = "Mz " + m[2].toFixed(2);

  flipEl.className = "";
  if (result !== null) {
    const err = Math.abs(result - 90);
    flipEl.className = err < 0.5 ? "good" : err < 5 ? "ok" : "poor";
  }
  if (highScore === null) {
    highEl.textContent = "—";
    highEl.className = "";
  } else {
    highEl.textContent = formatFlip(highScore) + "°";
    const err = Math.abs(highScore - 90);
    highEl.className = err < 0.5 ? "good" : err < 5 ? "ok" : "";
  }

  pips.forEach((pip, i) => {
    pip.className = i < phases.length ? "on" : pulse && i === phases.length ? "busy" : "";
  });

  const hot = !pulse && phases.length < 3 && circDist(B.phase(omega, t), targetAlpha()) < HOT;
  pulseBtn.classList.toggle("hot", hot);
  pulseBtn.disabled = !!pulse || phases.length >= 3;
  pulseBtn.textContent = pulse ? "sinc…" : "30° sinc";

  if (result !== null) {
    const caught = phases.map((a) => deg(a) + "°").join(", ");
    const mark = highScore === result ? " High score." : "";
    statusEl.textContent = "Flip " + formatFlip(result) + "°." + mark + " Phases " + caught + ".";
  } else if (phases.length === 0) {
    statusEl.textContent = hot
      ? "Now — fire the first 30° sinc."
      : "Fire as the cyan spin crosses the white tick.";
  } else if (phases.length === 1) {
    statusEl.textContent = "Flip " + formatFlip(flip) + "°. Match that phase twice more.";
  } else {
    statusEl.textContent = "Flip " + formatFlip(flip) + "°. One more pulse on that phase.";
  }
}

pulseBtn.addEventListener("click", () => fire(performance.now()));
againBtn.addEventListener("click", () => {
  reset(performance.now());
  paintMeta();
});

window.addEventListener("keydown", (e) => {
  if (e.code !== "Space") return;
  e.preventDefault();
  if (e.repeat) return;
  fire(performance.now());
});

let drag = null;
canvas.addEventListener("pointerdown", (e) => {
  drag = { x: e.clientX, y: e.clientY, moved: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x;
  const dy = e.clientY - drag.y;
  if (dx * dx + dy * dy > 9) drag.moved = true;
  drag.x = e.clientX;
  drag.y = e.clientY;
  azimuth -= dx * 0.007;
  elevation = Math.max(0.1, Math.min(1.2, elevation - dy * 0.005));
});
window.addEventListener("pointerup", () => {
  drag = null;
});
canvas.addEventListener("dblclick", () => {
  azimuth = homeAzimuth;
  elevation = homeElevation;
});

function frame(ts) {
  if (!started) {
    started = true;
    setLevel(0);
  }
  fit();
  const t = phys(ts);
  advance(t);
  const m = labAt(t);
  if (pulse || phases.length) pushTrail(m, t);
  draw(m, t);
  paintHud(m, t);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function pushTrail(m, t) {
  const windowSec = Math.max(dur * 2.2, 1 / LEVELS[levelIndex]);
  const step = pulse ? dur / 48 : 0.016;
  const last = trail.length ? trail[trail.length - 1].t : t - step;
  if (pulse && t > last + step) {
    const start = Math.max(last + step, pulse.t0);
    let guard = 0;
    for (let s = start; s < t - step * 0.25 && guard < 80; s += step, guard++) {
      const ms = B.samplePulse(pulse.m0, omega, pulse.t0, pulse.alpha, pulse.dur, s);
      trail.push({ m: ms, t: s });
    }
  }
  if (!trail.length || t - trail[trail.length - 1].t >= step * 0.5) {
    trail.push({ m: [m[0], m[1], m[2]], t });
  }
  const keep = t - windowSec;
  while (trail.length && trail[0].t < keep) trail.shift();
}

function fit() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(2, Math.round(rect.width * dpr));
  const h = Math.max(2, Math.round(rect.height * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
}

function eyePosition() {
  const ce = Math.cos(elevation);
  return [
    camRadius * ce * Math.cos(azimuth),
    camRadius * ce * Math.sin(azimuth),
    camRadius * Math.sin(elevation),
  ];
}

function camera() {
  const eye = eyePosition();
  const forward = norm(scale(eye, -1));
  const right = norm(cross([0, 0, 1], forward));
  const up = cross(forward, right);
  return { eye, forward, right, up };
}

function project(p, cam) {
  const rel = sub(p, cam.eye);
  const x = dot(rel, cam.right);
  const y = dot(rel, cam.up);
  const z = dot(rel, cam.forward);
  const f = (canvas.height * 0.5) / Math.tan(FOV / 2);
  return {
    x: canvas.width * 0.5 + (x / z) * f,
    y: canvas.height * 0.5 - (y / z) * f,
    z,
  };
}

function draw(m, t) {
  const cam = camera();
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w * 0.5, h * 0.42, h * 0.1, w * 0.5, h * 0.5, h * 0.72);
  g.addColorStop(0, "#12161c");
  g.addColorStop(1, "#000");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  const c = project([0, 0, 0], cam);
  const rad = ((h * 0.5) / Math.tan(FOV / 2)) / c.z;
  ctx.beginPath();
  ctx.fillStyle = "rgba(8, 10, 14, 0.92)";
  ctx.arc(c.x, c.y, rad, 0, B.TAU);
  ctx.fill();

  const segs = sphere.map((seg) => {
    const a = project(seg.a, cam);
    const b = project(seg.b, cam);
    return { a, b, z: (a.z + b.z) * 0.5, equator: seg.equator };
  });
  segs.sort((p, q) => q.z - p.z);
  for (const seg of segs) {
    const front = seg.z < c.z;
    ctx.beginPath();
    ctx.moveTo(seg.a.x, seg.a.y);
    ctx.lineTo(seg.b.x, seg.b.y);
    ctx.strokeStyle = seg.equator
      ? front ? "rgba(210, 220, 235, 0.8)" : "rgba(150, 165, 185, 0.35)"
      : front ? "rgba(176, 190, 210, 0.45)" : "rgba(120, 135, 155, 0.18)";
    ctx.lineWidth = seg.equator ? Math.max(1.25, h * 0.0022) : Math.max(1, h * 0.0014);
    ctx.stroke();
  }

  drawAxes(cam, c.z);

  if (trail.length > 1) strokeTrail(cam, t);

  const foot = [m[0], m[1], 0];
  if (Math.hypot(m[0], m[1]) > 0.03) {
    stroke3(cam, [0, 0, 0], foot, "rgba(255,255,255,0.28)", Math.max(1, h * 0.0015));
    stroke3(cam, foot, m, "rgba(255,255,255,0.22)", Math.max(1, h * 0.0015));
  }

  const tris = [];
  addArrow(tris, m, 1, 0.046, 0.115, 0.26, [255, 206, 36]);
  addArrow(tris, B.reference(omega, t), 1.22, 0.02, 0.058, 0.16, [64, 214, 255]);
  for (const tri of tris) {
    tri.za = centroidZ(tri, cam);
    tri.pa = [project(tri.a, cam), project(tri.b, cam), project(tri.c, cam)];
  }
  tris.sort((p, q) => q.za - p.za);
  const light = norm(add(cam.eye, [0.2, 0.15, 1.4]));
  for (const tri of tris) {
    const n = outward(tri);
    if (dot(n, sub(cam.eye, tri.a)) <= 0) continue;
    const nd = Math.max(0, dot(n, light));
    const spec = Math.pow(nd, 18) * 0.35;
    const k = 0.22 + 0.78 * nd;
    ctx.beginPath();
    ctx.moveTo(tri.pa[0].x, tri.pa[0].y);
    ctx.lineTo(tri.pa[1].x, tri.pa[1].y);
    ctx.lineTo(tri.pa[2].x, tri.pa[2].y);
    ctx.closePath();
    ctx.fillStyle = rgb(tri.rgb, k, spec);
    ctx.fill();
  }

  drawPhaseMarks(cam, t);
  drawLabels(cam);
  badge();
}

function drawAxes(cam, cz) {
  const axes = [
    { dir: [1, 0, 0], color: "#e23d3d", name: "x" },
    { dir: [0, 1, 0], color: "#2faf5a", name: "y" },
    { dir: [0, 0, 1], color: "#d5dbe6", name: "z" },
  ];
  for (const axis of axes) {
    const a = project(scale(axis.dir, -1.15), cam);
    const b = project(scale(axis.dir, 1.38), cam);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = axis.color;
    ctx.globalAlpha = b.z < cz ? 0.95 : 0.4;
    ctx.lineWidth = Math.max(1.4, canvas.height * 0.002);
    ctx.stroke();
    ctx.globalAlpha = 1;
    head2d(b, a, axis.color);
  }
}

function head2d(tip, tail, color) {
  const dx = tip.x - tail.x;
  const dy = tip.y - tail.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const s = Math.max(8, canvas.height * 0.016);
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(tip.x - ux * s - uy * s * 0.45, tip.y - uy * s + ux * s * 0.45);
  ctx.lineTo(tip.x - ux * s + uy * s * 0.45, tip.y - uy * s - ux * s * 0.45);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function strokeTrail(cam, t) {
  const fade = Math.max(dur * 2.2, 1 / LEVELS[levelIndex]);
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(1.6, canvas.height * 0.003);
  for (let i = 1; i < trail.length; i++) {
    const a = project(trail[i - 1].m, cam);
    const b = project(trail[i].m, cam);
    const alpha = Math.max(0, 1 - (t - trail[i].t) / fade);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = "rgba(255, 196, 48, " + (0.15 + 0.75 * alpha).toFixed(3) + ")";
    ctx.stroke();
  }
}

function stroke3(cam, a, b, color, width) {
  const pa = project(a, cam);
  const pb = project(b, cam);
  ctx.beginPath();
  ctx.moveTo(pa.x, pa.y);
  ctx.lineTo(pb.x, pb.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash([Math.max(3, canvas.height * 0.006), Math.max(4, canvas.height * 0.008)]);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawPhaseMarks(cam, t) {
  const target = targetAlpha();
  const hot = !pulse && phases.length < 3 && circDist(B.phase(omega, t), target) < HOT;
  ctx.save();
  ctx.shadowColor = hot ? "rgba(255, 220, 120, 0.95)" : "rgba(255, 196, 70, 0.55)";
  ctx.shadowBlur = hot ? canvas.height * 0.03 : canvas.height * 0.012;
  strokeArc(cam, target, HOT, hot ? "#ffe7a3" : "#f0c14a", hot ? 7.5 : 5.5);
  drawTick(cam, target, "#fffdf6", 1);
  ctx.restore();
  if (phases.length && circDist(phases[0], 0) > 0.14) {
    drawTick(cam, 0, "rgba(255,255,255,0.55)", 0.72);
  }
}

function strokeArc(cam, alpha, half, color, width) {
  ctx.beginPath();
  const steps = 16;
  for (let i = 0; i <= steps; i++) {
    const a = alpha - half + (2 * half * i) / steps;
    const p = project(phasePoint(a, 1.2), cam);
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(width, canvas.height * 0.0035);
  ctx.lineCap = "round";
  ctx.stroke();
}

function drawTick(cam, alpha, color, scale) {
  const inner = project(phasePoint(alpha, 1.16), cam);
  const outer = project(phasePoint(alpha, 1.16 + 0.42 * scale), cam);
  const left = project(phasePoint(alpha - 0.05, 1.16 + 0.42 * scale), cam);
  const right = project(phasePoint(alpha + 0.05, 1.16 + 0.42 * scale), cam);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(3, canvas.height * 0.006);
  ctx.beginPath();
  ctx.moveTo(inner.x, inner.y);
  ctx.lineTo(outer.x, outer.y);
  ctx.moveTo(left.x, left.y);
  ctx.lineTo(right.x, right.y);
  ctx.stroke();
}

function drawLabels(cam) {
  const labels = [
    { p: [1.48, -0.22, -0.12], text: "x", color: "#ff6a6a" },
    { p: [0, 1.62, 0], text: "y", color: "#5dce7c" },
    { p: [0, 0, 1.55], text: "z", color: "#e6ebf4" },
  ];
  ctx.font = "600 " + Math.round(canvas.height * 0.03) + "px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = Math.max(3, canvas.height * 0.006);
  for (const label of labels) {
    const p = project(label.p, cam);
    if (p.x < 8 || p.y < 8 || p.x > canvas.width - 8 || p.y > canvas.height - 8) continue;
    ctx.strokeStyle = "rgba(0,0,0,0.85)";
    ctx.strokeText(label.text, p.x, p.y);
    ctx.fillStyle = label.color;
    ctx.fillText(label.text, p.x, p.y);
  }
}

function badge() {
  ctx.font = Math.round(canvas.height * 0.022) + "px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = "rgba(190, 200, 214, 0.8)";
  ctx.fillText("lab frame", canvas.height * 0.02, canvas.height * 0.018);
}

function addArrow(tris, dir, len, shaftR, headR, headLen, rgb) {
  const d = norm(dir);
  const tip = scale(d, len);
  const base = scale(d, Math.max(0, len - headLen));
  const [bx, by] = basis(d);
  const n = 12;
  const shaft = ring(base, shaftR, bx, by, n);
  const root = ring([0, 0, 0], shaftR, bx, by, n);
  const brim = ring(base, headR, bx, by, n);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push({ a: root[i], b: shaft[i], c: shaft[j], rgb, dir: d });
    tris.push({ a: root[i], b: shaft[j], c: root[j], rgb, dir: d });
    tris.push({ a: brim[i], b: tip, c: brim[j], rgb, dir: d });
  }
}

function ring(center, radius, bx, by, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push(add(center, add(scale(bx, Math.cos(a) * radius), scale(by, Math.sin(a) * radius))));
  }
  return pts;
}

function basis(d) {
  const up = Math.abs(d[2]) < 0.85 ? [0, 0, 1] : [1, 0, 0];
  const x = norm(cross(up, d));
  return [x, cross(d, x)];
}

function outward(tri) {
  let n = cross(sub(tri.b, tri.a), sub(tri.c, tri.a));
  const mid = scale(add(add(tri.a, tri.b), tri.c), 1 / 3);
  const radial = sub(mid, scale(tri.dir, dot(mid, tri.dir)));
  if (dot(n, radial) < 0) n = scale(n, -1);
  return norm(n);
}

function centroidZ(tri, cam) {
  const mid = scale(add(add(tri.a, tri.b), tri.c), 1 / 3);
  return dot(sub(mid, cam.eye), cam.forward);
}

function rgb(c, k, spec) {
  const r = Math.max(0, Math.min(255, Math.round(c[0] * k + 255 * spec)));
  const g = Math.max(0, Math.min(255, Math.round(c[1] * k + 255 * spec)));
  const b = Math.max(0, Math.min(255, Math.round(c[2] * k + 255 * spec)));
  return "rgb(" + r + "," + g + "," + b + ")";
}

function phasePoint(alpha, radius) {
  return [radius * Math.cos(alpha), radius * -Math.sin(alpha), 0];
}

function buildSphere() {
  const segs = [];
  const seg = (a, b, equator) => segs.push({ a, b, equator: !!equator });
  for (let lon = 0; lon < 360; lon += 30) {
    const p = (lat) => {
      const cl = Math.cos(lat);
      const t = (lon * Math.PI) / 180;
      return [cl * Math.cos(t), cl * Math.sin(t), Math.sin(lat)];
    };
    for (let k = 0; k < 24; k++) {
      const a0 = -Math.PI / 2 + (k / 24) * Math.PI;
      const a1 = -Math.PI / 2 + ((k + 1) / 24) * Math.PI;
      seg(p(a0), p(a1), false);
    }
  }
  for (const latDeg of [-60, -30, 0, 30, 60]) {
    const lat = (latDeg * Math.PI) / 180;
    const ringAt = (lon) => {
      const cl = Math.cos(lat);
      const t = (lon * Math.PI) / 180;
      return [cl * Math.cos(t), cl * Math.sin(t), Math.sin(lat)];
    };
    for (let lon = 0; lon < 360; lon += 6) {
      seg(ringAt(lon), ringAt(lon + 6), latDeg === 0);
    }
  }
  return segs;
}

function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function scale(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function norm(a) {
  const n = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
}
