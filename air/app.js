const Sig = window.AirSignal;

const LABEL = {
  fat: "Fat",
  wm: "White matter",
  gm: "Gray matter",
  csf: "CSF",
  vessels: "Vessels",
};
const COLOR = {
  fat: "#e2b657",
  wm: "#d5dde8",
  gm: "#7f93a8",
  csf: "#3ec8c6",
  vessels: "#d46a6a",
};
const AMBER = [255, 176, 48];
const BLUE = [70, 150, 255];
const TARGET = "csf";
const ARM_MS = 200;
const FLIP_MS = 340;
const T_AXIS = 5;
const HOT = 0.08;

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

let nx = 0;
let ny = 0;
let nxy = 0;
let tissues = [];
let csf = null;
let pdSum = null;
let scale = 1;
let frameS = null;
let magCtx;
let phaseCtx;
let magImg;
let phaseImg;

// eq → (arm) → flip → run → shot
let mode = "eq";
let armFrom = null;
let armStart = 0;
let flipStart = 0;
let runStart = 0;
let shotT = 0;
let score = null;
let best = null;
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
  const data = new Float32Array(count);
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
      t1,
      density,
    };
  });
  csf = tissues.find((tissue) => tissue.name === TARGET);
  if (!csf) throw new Error("This phantom has no CSF.");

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

  magCanvas.width = phaseCanvas.width = nx;
  magCanvas.height = phaseCanvas.height = ny;
  magCtx = magCanvas.getContext("2d", { willReadFrequently: true });
  phaseCtx = phaseCanvas.getContext("2d", { willReadFrequently: true });
  magImg = magCtx.createImageData(nx, ny);
  phaseImg = phaseCtx.createImageData(nx, ny);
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
  for (let i = 0; i < nxy; i++) {
    const s = frameS[i];
    const magN = Math.min(1, Math.abs(s) / scale);
    const g = Math.round(magN * 255);
    const o = i * 4;
    mag[o] = g;
    mag[o + 1] = g;
    mag[o + 2] = g;
    mag[o + 3] = 255;
    // Phase is only 0 or π, at full color. It flips where S crosses zero.
    // Empty background stays black so the exterior is not a solid phase.
    const src = pdSum[i] > 0 ? (s >= 0 ? AMBER : BLUE) : null;
    phase[o] = src ? src[0] : 0;
    phase[o + 1] = src ? src[1] : 0;
    phase[o + 2] = src ? src[2] : 0;
    phase[o + 3] = 255;
  }
  magCtx.putImageData(magImg, 0, 0);
  phaseCtx.putImageData(phaseImg, 0, 0);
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

function formatScore(value) {
  return String(value).padStart(3, "0");
}

function drawPlot(tCursor, revealed) {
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

  // Curve, null dot, and time marker stay in this canvas. They are invisible
  // until Excite and hidden again on Invert, so the plot box never changes size.
  g.save();
  g.globalAlpha = revealed ? 1 : 0;
  g.beginPath();
  g.strokeStyle = csf.color;
  g.lineWidth = 2.4 * dpr;
  const steps = 240;
  for (let s = 0; s <= steps; s++) {
    const t = (T_AXIS * s) / steps;
    const v = 1 - 2 * Math.exp(-t / csf.t1);
    const x = xOf(t);
    const y = yOf(v);
    if (s === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();
  const tn = Sig.nullTime(csf.t1);
  g.fillStyle = csf.color;
  g.beginPath();
  g.arc(xOf(tn), yOf(0), 3.4 * dpr, 0, Math.PI * 2);
  g.fill();

  const mark = xOf(tCursor);
  g.strokeStyle = "#e6eaf2";
  g.lineWidth = 1.4 * dpr;
  g.beginPath();
  g.moveTo(mark, padT);
  g.lineTo(mark, h - padB);
  g.stroke();
  g.restore();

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
  const t = currentT(ts);
  let fraction = 1;
  if (mode === "run" || mode === "shot") fraction = Sig.tissueRmse(csf.density, csf.t1, t).fraction;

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
    setText(scoreEl, formatScore(score.value));
    scoreEl.className = score.value >= 950 ? "good" : score.value >= 800 ? "ok" : "poor";
  }

  setText(
    metaEl,
    "CSF · T1 " +
      csf.t1.toFixed(3) +
      " s · null " +
      Sig.nullTime(csf.t1).toFixed(3) +
      " s · best " +
      (best == null ? "—" : formatScore(best))
  );

  if (!ready) return;
  if (mode === "eq") {
    setText(statusEl, "Equilibrium. Invert to tip the brain from +M₀ to −M₀.");
  } else if (mode === "arm") {
    setText(statusEl, "Returning to equilibrium.");
  } else if (mode === "flip") {
    setText(statusEl, "Inverting.");
  } else if (mode === "run") {
    setText(
      statusEl,
      fraction < HOT
        ? "Now — CSF is near the null."
        : "TI " + t.toFixed(3) + " s. Excite when CSF crosses zero."
    );
  } else if (score) {
    const rmsePct = (score.fraction * 100).toFixed(1);
    const nullAt = Sig.nullTime(csf.t1);
    setText(
      statusEl,
      "CSF RMSE " +
        rmsePct +
        "% of M₀. Score " +
        formatScore(score.value) +
        ". Excited at " +
        score.t.toFixed(3) +
        " s, null at " +
        nullAt.toFixed(3) +
        " s."
    );
  }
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
  const result = Sig.tissueRmse(csf.density, csf.t1, t);
  const value = Sig.scorePoints(result.fraction);
  score = { value, fraction: result.fraction, t, name: csf.name };
  if (best == null || value > best) best = value;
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
  drawPlot(mode === "flip" ? 0 : currentT(ts), mode === "shot");
  paintHud(ts);
  requestAnimationFrame(frame);
}

async function main() {
  try {
    await loadPhantom();
    ready = true;
    fillEquilibrium();
    paintImages();
    paintHud(performance.now());
    window.__air = {
      tissues,
      csf,
      nx,
      ny,
      scoreAt(t) {
        const result = Sig.tissueRmse(csf.density, csf.t1, t);
        return { fraction: result.fraction, score: Sig.scorePoints(result.fraction) };
      },
      curvePixels() {
        const d = plotCtx.getImageData(0, 0, plot.width, plot.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] < 120 && d[i + 1] > 160 && d[i + 2] > 140) n++;
        }
        return n;
      },
      cursorPixels() {
        const d = plotCtx.getImageData(0, 0, plot.width, plot.height).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 210) n++;
        }
        return n;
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

function csfPixel() {
  let bestI = -1;
  let bestRho = 0;
  for (let i = 0; i < nxy; i++) {
    const rho = csf.density[i];
    if (rho < 0.7 || rho <= bestRho) continue;
    let other = 0;
    for (let k = 0; k < tissues.length; k++) {
      if (tissues[k] !== csf) other += tissues[k].density[i];
    }
    if (other < 0.05) {
      bestRho = rho;
      bestI = i;
    }
  }
  return bestI;
}

function sameRgb(got, want) {
  return got[0] === want[0] && got[1] === want[1] && got[2] === want[2];
}

function runSelfTest() {
  const problems = [];
  const atNull = window.__air.scoreAt(Sig.nullTime(csf.t1));
  if (atNull.score !== 999 || atNull.fraction > 1e-6) problems.push("csf null " + atNull.score);
  const atStart = window.__air.scoreAt(0);
  if (atStart.score !== 0 || Math.abs(atStart.fraction - 1) > 1e-6) problems.push("csf t0");
  const off = window.__air.scoreAt(Sig.nullTime(csf.t1) + 0.02);
  if (off.score < 990 || off.score >= 999) problems.push("score steps " + off.score);
  if (window.__air.curvePixels() !== 0 || window.__air.cursorPixels() !== 0) problems.push("plot moving early");
  drawPlot(Sig.nullTime(csf.t1), true);
  if (window.__air.curvePixels() < 40) problems.push("curve missing");
  if (window.__air.cursorPixels() < 20) problems.push("cursor missing");
  drawPlot(0, false);
  if (window.__air.curvePixels() !== 0 || window.__air.cursorPixels() !== 0) problems.push("plot stuck");

  const p = csfPixel();
  if (p < 0) problems.push("no csf voxel");
  else {
    const x = p % nx;
    const y = (p - x) / nx;
    const tn = Sig.nullTime(csf.t1);
    window.__air.renderAt(0);
    const mag0 = window.__air.pixel("mag", x, y)[0];
    const phase0 = window.__air.pixel("phase", x, y);
    window.__air.renderAt(tn);
    const magN = window.__air.pixel("mag", x, y)[0];
    window.__air.renderAt(tn - 0.12);
    const before = window.__air.pixel("phase", x, y);
    window.__air.renderAt(tn + 0.12);
    const after = window.__air.pixel("phase", x, y);
    if (mag0 < 40 || magN > 8) problems.push("csf image " + mag0 + "→" + magN);
    if (!sameRgb(phase0, BLUE)) problems.push("phase at invert " + phase0.join(","));
    if (!sameRgb(before, BLUE)) problems.push("phase before null " + before.join(","));
    if (!sameRgb(after, AMBER)) problems.push("phase after null " + after.join(","));
  }

  window.__air.renderAt(1.2);
  const phase = phaseCtx.getImageData(0, 0, nx, ny).data;
  for (let i = 0; i < phase.length; i += 4) {
    const rgb = [phase[i], phase[i + 1], phase[i + 2]];
    if (sameRgb(rgb, [0, 0, 0]) || sameRgb(rgb, AMBER) || sameRgb(rgb, BLUE)) continue;
    problems.push("phase not binary " + rgb.join(","));
    break;
  }
  let background = 0;
  for (let i = 0; i < nxy; i++) {
    if (pdSum[i] > 0) continue;
    const o = i * 4;
    if (phase[o] !== 0 || phase[o + 1] !== 0 || phase[o + 2] !== 0) {
      problems.push("background phase");
      break;
    }
    background++;
  }
  if (background < 100) problems.push("background " + background);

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
