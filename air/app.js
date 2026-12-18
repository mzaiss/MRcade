const Sig = window.AirSignal;

const LABEL = {
  fat: "Fat",
  wm: "White matter",
  gm: "Gray matter",
  csf: "CSF",
};
const COLOR = {
  fat: "#e2b657",
  wm: "#d5dde8",
  gm: "#7f93a8",
  csf: "#3ec8c6",
};
const AMBER = [255, 176, 48];
const BLUE = [70, 150, 255];
const ARM_MS = 200;
const FLIP_MS = 340;
const T_AXIS = 4.2;
const HOT = 0.08;

const tissuesEl = document.getElementById("tissues");
const invertBtn = document.getElementById("invert");
const exciteBtn = document.getElementById("excite");
const clockEl = document.getElementById("clock");
const scoreEl = document.getElementById("score");
const metaEl = document.getElementById("meta");
const statusEl = document.getElementById("status");
const plot = document.getElementById("plot");
const plotCtx = plot.getContext("2d");
const magCanvas = document.getElementById("mag");
const phaseCanvas = document.getElementById("phase");
const magEdge = document.getElementById("magEdge");
const phaseEdge = document.getElementById("phaseEdge");

let nx = 0;
let ny = 0;
let nxy = 0;
let tissues = [];
let selected = 0;
let pdSum = null;
let scale = 1;
let frameS = null;
let magCtx;
let phaseCtx;
let edgeCtxA;
let edgeCtxB;
let magImg;
let phaseImg;
let edgeImg;
let buttons = [];

// eq → (arm) → flip → run → shot
let mode = "eq";
let armFrom = null;
let armStart = 0;
let flipStart = 0;
let runStart = 0;
let shotT = 0;
let score = null;
let best = {};
let ready = false;
let hold = false;

function parseRef(ref) {
  const m = /^(.+)\[(\d+)\]$/.exec(String(ref).trim());
  if (!m) throw new Error("Bad density reference " + ref);
  return { file: m[1], index: Number(m[2]) };
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function gunzip(bytes) {
  if (typeof DecompressionStream !== "function") {
    throw new Error("This browser cannot decompress the phantom.");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

function parseNifti(buffer) {
  const view = new DataView(buffer);
  const le = view.getInt32(0, true) === 348;
  if (!le && view.getInt32(0, false) !== 348) throw new Error("Not a NIfTI file");
  const nd = view.getInt16(40, le);
  const dim = [];
  for (let i = 1; i <= 7; i++) dim.push(view.getInt16(40 + 2 * i, le));
  const datatype = view.getInt16(70, le);
  const vox = view.getFloat32(108, le);
  let slope = view.getFloat32(112, le);
  const inter = view.getFloat32(116, le) || 0;
  if (!Number.isFinite(slope) || slope === 0) slope = 1;
  const x = dim[0];
  const y = dim[1];
  const z = dim[2] || 1;
  const t = nd >= 4 ? dim[3] || 1 : 1;
  if (datatype !== 16) throw new Error("Expected float32 NIfTI, got type " + datatype);
  const count = x * y * z * t;
  const offset = Math.round(vox);
  let data;
  data = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    data[i] = view.getFloat32(offset + i * 4, le) * slope + inter;
  }
  if (data.length !== count) throw new Error("NIfTI volume is short");
  return { nx: x, ny: y, nz: z, nt: t, data };
}

function plane(nifti, index) {
  const voxels = nifti.nx * nifti.ny * nifti.nz;
  const start = index * voxels;
  return nifti.data.subarray(start, start + voxels);
}

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function edgesOf(density) {
  const inside = (x, y) => {
    if (x < 0 || y < 0 || x >= nx || y >= ny) return false;
    return density[x + nx * y] >= 0.12;
  };
  const edge = new Uint8Array(nxy);
  const mark = (x, y) => {
    if (x < 0 || y < 0 || x >= nx || y >= ny) return;
    edge[x + nx * y] = 1;
  };
  for (let y = 0; y < ny; y++) {
    for (let x = 0; x < nx; x++) {
      if (!inside(x, y)) continue;
      const steps = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (let s = 0; s < steps.length; s++) {
        const dx = steps[s][0];
        const dy = steps[s][1];
        if (!inside(x + dx, y + dy)) {
          mark(x, y);
          mark(x + dx, y + dy);
        }
      }
    }
  }
  return edge;
}

async function loadPhantom() {
  const pack = window.AIR_BIFTI;
  if (!pack || !pack.json || !pack.niiGz) throw new Error("Phantom embed is missing.");
  const spec = pack.json;
  if (spec.units && spec.units.T1 !== "s") throw new Error("T1 must be in seconds.");
  const names = Object.keys(spec.tissues);
  if (!names.length) throw new Error("Phantom has no tissues.");
  const refs = names.map((name) => parseRef(spec.tissues[name].density));
  const files = new Set(refs.map((r) => r.file));
  if (files.size !== 1) throw new Error("This game expects one density NIfTI.");

  const nifti = parseNifti(await gunzip(b64ToBytes(pack.niiGz)));
  nx = nifti.nx;
  ny = nifti.ny;
  nxy = nx * ny;

  tissues = names.map((name, i) => {
    const cfg = spec.tissues[name];
    const t1 = Number(cfg.T1);
    if (!Number.isFinite(t1) || t1 <= 0) throw new Error(name + " needs a finite T1.");
    const density = plane(nifti, refs[i].index);
    if (density.length !== nxy) throw new Error(name + " density is the wrong shape.");
    return {
      name,
      label: LABEL[name] || name,
      color: COLOR[name] || "#9fb0cc",
      rgb: hexRgb(COLOR[name] || "#9fb0cc"),
      t1,
      density,
      edge: null,
    };
  });
  tissues.sort((a, b) => a.t1 - b.t1);
  tissues.forEach((tissue) => {
    tissue.edge = edgesOf(tissue.density);
  });

  pdSum = new Float32Array(nxy);
  scale = 0;
  for (let i = 0; i < nxy; i++) {
    let s = 0;
    for (let k = 0; k < tissues.length; k++) s += tissues[k].density[i];
    pdSum[i] = s;
    if (s > scale) scale = s;
  }
  if (scale <= 0) throw new Error("Phantom density is empty.");
  frameS = new Float32Array(pdSum);

  magCanvas.width = phaseCanvas.width = magEdge.width = phaseEdge.width = nx;
  magCanvas.height = phaseCanvas.height = magEdge.height = phaseEdge.height = ny;
  magCtx = magCanvas.getContext("2d", { willReadFrequently: true });
  phaseCtx = phaseCanvas.getContext("2d", { willReadFrequently: true });
  edgeCtxA = magEdge.getContext("2d");
  edgeCtxB = phaseEdge.getContext("2d");
  magImg = magCtx.createImageData(nx, ny);
  phaseImg = phaseCtx.createImageData(nx, ny);
  edgeImg = edgeCtxA.createImageData(nx, ny);
}

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}

function currentT(ts) {
  if (mode === "shot") return shotT;
  if (mode === "run") return Math.max(0, (ts - runStart) / 1000);
  return 0;
}

function paintImages() {
  const mag = magImg.data;
  const phase = phaseImg.data;
  const edge = tissues[selected].edge;
  const rgb = tissues[selected].rgb;
  const line = edgeImg.data;
  line.fill(0);
  for (let i = 0; i < nxy; i++) {
    const s = frameS[i];
    const magN = Math.min(1, Math.abs(s) / scale);
    const g = Math.round(magN * 255);
    const o = i * 4;
    const src = s >= 0 ? AMBER : BLUE;
    mag[o] = g;
    mag[o + 1] = g;
    mag[o + 2] = g;
    mag[o + 3] = 255;
    phase[o] = Math.round(src[0] * magN);
    phase[o + 1] = Math.round(src[1] * magN);
    phase[o + 2] = Math.round(src[2] * magN);
    phase[o + 3] = 255;
    if (edge[i]) {
      line[o] = rgb[0];
      line[o + 1] = rgb[1];
      line[o + 2] = rgb[2];
      line[o + 3] = 255;
    }
  }
  magCtx.putImageData(magImg, 0, 0);
  phaseCtx.putImageData(phaseImg, 0, 0);
  edgeCtxA.putImageData(edgeImg, 0, 0);
  edgeCtxB.putImageData(edgeImg, 0, 0);
}

function fillEquilibrium() {
  frameS.set(pdSum);
}

function fillFactor(factor) {
  for (let i = 0; i < nxy; i++) frameS[i] = pdSum[i] * factor;
}

function fillLerp(from, u) {
  const v = 1 - u;
  for (let i = 0; i < nxy; i++) frameS[i] = from[i] * v + pdSum[i] * u;
}

function fillRecovery(t) {
  frameS.fill(0);
  for (let k = 0; k < tissues.length; k++) {
    const f = 1 - 2 * Math.exp(-t / tissues[k].t1);
    const density = tissues[k].density;
    for (let i = 0; i < nxy; i++) frameS[i] += density[i] * f;
  }
}

function drawPlot(tCursor, showCursor) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = plot.getBoundingClientRect();
  const w = Math.max(2, Math.round(rect.width * dpr));
  const h = Math.max(2, Math.round(108 * dpr));
  if (plot.width !== w || plot.height !== h) {
    plot.width = w;
    plot.height = h;
  }
  const g = plotCtx;
  g.clearRect(0, 0, w, h);
  g.fillStyle = "#0b0d10";
  g.fillRect(0, 0, w, h);

  const padL = 34 * dpr;
  const padR = 12 * dpr;
  const padT = 12 * dpr;
  const padB = 22 * dpr;
  const yMin = -1.15;
  const yMax = 1.15;
  const xOf = (t) => padL + (Math.max(0, Math.min(T_AXIS, t)) / T_AXIS) * (w - padL - padR);
  const yOf = (v) => padT + ((yMax - v) / (yMax - yMin)) * (h - padT - padB);

  g.strokeStyle = "#2c3648";
  g.lineWidth = 1 * dpr;
  g.beginPath();
  g.moveTo(padL, yOf(0));
  g.lineTo(w - padR, yOf(0));
  g.stroke();

  const steps = 240;
  for (let k = 0; k < tissues.length; k++) {
    const tissue = tissues[k];
    const on = k === selected;
    g.beginPath();
    g.strokeStyle = tissue.color;
    g.globalAlpha = on ? 1 : 0.45;
    g.lineWidth = (on ? 2.4 : 1.15) * dpr;
    for (let s = 0; s <= steps; s++) {
      const t = (T_AXIS * s) / steps;
      const v = 1 - 2 * Math.exp(-t / tissue.t1);
      const x = xOf(t);
      const y = yOf(v);
      if (s === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    if (on) {
      const tn = Sig.nullTime(tissue.t1);
      g.globalAlpha = 1;
      g.fillStyle = tissue.color;
      g.beginPath();
      g.arc(xOf(tn), yOf(0), 3.4 * dpr, 0, Math.PI * 2);
      g.fill();
    }
  }
  g.globalAlpha = 1;

  if (showCursor) {
    const x = xOf(tCursor);
    g.strokeStyle = "#e6eaf2";
    g.lineWidth = 1.4 * dpr;
    g.beginPath();
    g.moveTo(x, padT);
    g.lineTo(x, h - padB);
    g.stroke();
  }

  g.fillStyle = "#9fb0cc";
  g.font = 11 * dpr + "px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "alphabetic";
  g.fillText("0", xOf(0), h - 6 * dpr);
  g.fillText("TI (s)", (padL + w - padR) / 2, h - 6 * dpr);
  g.fillText(T_AXIS.toFixed(1), xOf(T_AXIS), h - 6 * dpr);
  g.textAlign = "right";
  g.textBaseline = "middle";
  g.fillText("+1", padL - 6 * dpr, yOf(1));
  g.fillText("0", padL - 6 * dpr, yOf(0));
  g.fillText("−1", padL - 6 * dpr, yOf(-1));
}

function paintHud(ts) {
  const tissue = tissues[selected];
  const t = currentT(ts);
  let fraction = 1;
  if (mode === "run" || mode === "shot") fraction = Sig.tissueRmse(tissue.density, tissue.t1, t).fraction;

  invertBtn.disabled = !ready || mode === "arm" || mode === "flip";
  exciteBtn.disabled = mode !== "run";
  exciteBtn.classList.toggle("hot", mode === "run" && fraction < HOT);
  setText(invertBtn, mode === "flip" ? "Inverting…" : "Invert");

  if (mode === "eq" || mode === "arm") setText(clockEl, "—");
  else if (mode === "flip") setText(clockEl, "0.000 s");
  else setText(clockEl, t.toFixed(3) + " s");

  scoreEl.className = "";
  if (score === null) setText(scoreEl, "—");
  else {
    setText(scoreEl, String(score.value));
    scoreEl.className = score.value >= 95 ? "good" : score.value >= 80 ? "ok" : "poor";
  }

  const bestValue = best[tissue.name];
  setText(
    metaEl,
    tissue.label + " · T1 " + tissue.t1.toFixed(3) + " s · best " + (bestValue == null ? "—" : bestValue)
  );

  if (!ready) return;
  if (mode === "eq") {
    setText(statusEl, "Equilibrium. Invert to tip every tissue from +M₀ to −M₀.");
  } else if (mode === "arm") {
    setText(statusEl, "Returning to equilibrium.");
  } else if (mode === "flip") {
    setText(statusEl, "Inverting.");
  } else if (mode === "run") {
    setText(
      statusEl,
      fraction < HOT
        ? "Now — " + tissue.label + " is near the null."
        : "TI " + t.toFixed(3) + " s. Excite when " + tissue.label + " crosses zero."
    );
  } else if (score) {
    const scored = tissues.find((item) => item.name === score.name) || tissue;
    const rmsePct = (score.fraction * 100).toFixed(1);
    const nullAt = Sig.nullTime(scored.t1);
    setText(
      statusEl,
      scored.label +
        " RMSE " +
        rmsePct +
        "% of M₀. Score " +
        score.value +
        ". Excited at " +
        score.t.toFixed(3) +
        " s, null at " +
        nullAt.toFixed(3) +
        " s."
    );
  }
}

function selectTissue(index) {
  selected = index;
  buttons.forEach((btn, k) => btn.classList.toggle("active", k === index));
}

function buildButtons() {
  tissues.forEach((tissue, index) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = tissue.label + " " + tissue.t1.toFixed(2) + " s";
    btn.style.borderBottomColor = tissue.color;
    btn.style.borderBottomWidth = "2px";
    btn.addEventListener("click", () => selectTissue(index));
    tissuesEl.appendChild(btn);
    buttons.push(btn);
  });
  selectTissue(0);
}

function invert(ts) {
  if (!ready || mode === "arm" || mode === "flip") return;
  score = null;
  if (mode === "eq") {
    mode = "flip";
    flipStart = ts;
    return;
  }
  armFrom = frameS.slice();
  armStart = ts;
  mode = "arm";
}

function excite(ts) {
  if (mode !== "run") return;
  const t = Math.max(0, (ts - runStart) / 1000);
  const tissue = tissues[selected];
  const result = Sig.tissueRmse(tissue.density, tissue.t1, t);
  const value = Sig.scorePercent(result.fraction);
  score = { value, fraction: result.fraction, t, name: tissue.name };
  if (best[tissue.name] == null || value > best[tissue.name]) best[tissue.name] = value;
  shotT = t;
  mode = "shot";
  fillRecovery(t);
  paintImages();
}

invertBtn.addEventListener("click", () => invert(performance.now()));
exciteBtn.addEventListener("click", () => excite(performance.now()));

window.addEventListener("keydown", (e) => {
  if (e.repeat) return;
  if (e.code === "Space") {
    e.preventDefault();
    excite(performance.now());
  } else if (e.code === "KeyI") {
    e.preventDefault();
    invert(performance.now());
  }
});

function frame(ts) {
  if (!ready || hold) {
    requestAnimationFrame(frame);
    return;
  }
  if (mode === "arm") {
    const u = Math.min(1, (ts - armStart) / ARM_MS);
    fillLerp(armFrom, u);
    if (u >= 1) {
      mode = "flip";
      flipStart = ts;
    }
  } else if (mode === "flip") {
    const u = Math.min(1, (ts - flipStart) / FLIP_MS);
    fillFactor(Math.cos(Math.PI * u));
    if (u >= 1) {
      mode = "run";
      runStart = ts;
      fillRecovery(0);
    }
  } else if (mode === "run") {
    fillRecovery(currentT(ts));
  } else if (mode === "eq") {
    fillEquilibrium();
  } else {
    fillRecovery(shotT);
  }

  paintImages();
  const showCursor = mode === "flip" || mode === "run" || mode === "shot";
  drawPlot(mode === "flip" ? 0 : currentT(ts), showCursor);
  paintHud(ts);
  requestAnimationFrame(frame);
}

async function main() {
  try {
    await loadPhantom();
    buildButtons();
    ready = true;
    fillEquilibrium();
    paintImages();
    paintHud(performance.now());
    window.__air = {
      tissues,
      nx,
      ny,
      scoreAt(name, t) {
        const tissue = tissues.find((item) => item.name === name);
        const result = Sig.tissueRmse(tissue.density, tissue.t1, t);
        return { fraction: result.fraction, score: Sig.scorePercent(result.fraction) };
      },
      pixel(which, x, y) {
        const ctx = which === "phase" ? phaseCtx : magCtx;
        const d = ctx.getImageData(x, y, 1, 1).data;
        return [d[0], d[1], d[2]];
      },
      renderAt(t) {
        hold = true;
        fillRecovery(t);
        paintImages();
      },
    };
    if (location.hash === "#selftest") runSelfTest();
  } catch (err) {
    setText(statusEl, err && err.message ? err.message : "Could not load the phantom.");
  }
  requestAnimationFrame(frame);
}

function purePixel(tissue) {
  for (let i = 0; i < nxy; i++) {
    if (tissue.edge[i] || tissue.density[i] < 0.45) continue;
    let other = 0;
    for (let k = 0; k < tissues.length; k++) {
      if (k !== tissues.indexOf(tissue)) other += tissues[k].density[i];
    }
    if (other < 0.02) return i;
  }
  return -1;
}

function runSelfTest() {
  const problems = [];
  const names = tissues.map((t) => t.name).join(",");
  if (names !== "fat,wm,gm,csf") problems.push("names " + names);
  tissues.forEach((tissue) => {
    const atNull = window.__air.scoreAt(tissue.name, Sig.nullTime(tissue.t1));
    if (atNull.score !== 100 || atNull.fraction > 1e-6) problems.push(tissue.name + " null " + atNull.fraction);
    const atStart = window.__air.scoreAt(tissue.name, 0);
    if (atStart.score !== 0 || Math.abs(atStart.fraction - 1) > 1e-6) problems.push(tissue.name + " t0");
    const p = purePixel(tissue);
    if (p < 0) return;
    const x = p % nx;
    const y = (p - x) / nx;
    window.__air.renderAt(0);
    const bright = window.__air.pixel("mag", x, y)[0];
    window.__air.renderAt(Sig.nullTime(tissue.t1));
    const dark = window.__air.pixel("mag", x, y)[0];
    if (bright < 40 || dark > 4) problems.push(tissue.name + " image " + bright + "→" + dark);
  });
  window.__air.renderAt(0.2);
  const a = magCtx.getImageData(0, 0, nx, ny).data;
  window.__air.renderAt(0.22);
  const b = magCtx.getImageData(0, 0, nx, ny).data;
  window.__air.renderAt(0.8);
  const c = magCtx.getImageData(0, 0, nx, ny).data;
  let near = 0;
  let far = 0;
  for (let i = 0; i < a.length; i += 4) {
    near += Math.abs(a[i] - b[i]);
    far += Math.abs(a[i] - c[i]);
  }
  if (!(near > 0 && near < far * 0.35)) problems.push("not smooth near " + near + " far " + far);
  document.documentElement.dataset.selftest = problems.length ? "fail" : "ok";
  document.title = problems.length ? "SELFTEST FAIL " + problems.join("; ") : "SELFTEST OK";
}

main();
