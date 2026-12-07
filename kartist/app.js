const N = 256;
const H = N >> 1;
const CX = (N - 1) / 2;
const CY = (N - 1) / 2;

const objectCanvas = document.getElementById("object");
const kCanvas = document.getElementById("kspace");
const objectCtx = objectCanvas.getContext("2d", { alpha: false });
const kCtx = kCanvas.getContext("2d", { alpha: false });
const angleEl = document.getElementById("angle");
const sizeEl = document.getElementById("size");
const thickEl = document.getElementById("thick");
const filledEl = document.getElementById("filled");
const colorEl = document.getElementById("color");
const displayEl = document.getElementById("display");
const uploadEl = document.getElementById("upload");

const sr = new Float32Array(N * N);
const sg = new Float32Array(N * N);
const sb = new Float32Array(N * N);
const ur = new Float32Array(N * N);
const ug = new Float32Array(N * N);
const ub = new Float32Array(N * N);
const mask = new Uint8Array(N * N);
const re = new Float32Array(N * N);
const im = new Float32Array(N * N);
const mr = new Float32Array(N * N);
const mg = new Float32Array(N * N);
const mb = new Float32Array(N * N);
let hasUpload = false;
const objectImage = objectCtx.createImageData(N, N);
const kImage = kCtx.createImageData(N, N);
const fft = createFFT2D(N);

function parseHex(hex) {
  const h = hex.replace("#", "");
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ];
}

function shapeRgb(shape) {
  return parseHex(shape.color || "#0100ff");
}

const shapes = [];
let selected = -1;
let angle = 0;
let tool = "move";
let pending = false;
let drag = null;
let draft = null;

function ellipse(nx, ny, cx, cy, rx, ry, rot) {
  const dx = nx - cx;
  const dy = ny - cy;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const u = c * dx + s * dy;
  const v = -s * dx + c * dy;
  return (u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1;
}

function phantomAt(nx, ny) {
  const body = ellipse(nx, ny, 0, 0, 0.72, 0.55, 0);
  const hole = ellipse(nx, ny, -0.18, 0.08, 0.16, 0.22, 0.4);
  const blob = ellipse(nx, ny, 0.22, -0.12, 0.14, 0.1, -0.3);
  return (body && !hole) || blob;
}

function makeShape(type, x, y) {
  const shape = {
    type,
    x,
    y,
    rot: 0,
    size: 40,
    thick: 8,
    filled: filledEl.checked,
    color: colorEl.value || "#0100ff",
  };
  if (type === "disk") shape.size = 36;
  else if (type === "square") shape.size = 40;
  else if (type === "bar") {
    shape.size = 78;
    shape.thick = 12;
  } else if (type === "ring") {
    shape.size = 48;
    shape.thick = 8;
    shape.filled = false;
  } else if (type === "cross") {
    shape.size = 56;
    shape.thick = 12;
  } else if (type === "triangle") shape.size = 48;
  else if (type === "pentagon") shape.size = 46;
  else if (type === "hexagon") shape.size = 46;
  else if (type === "dots") {
    shape.size = 34;
    shape.thick = 14;
  } else if (type === "stripes") {
    shape.size = 72;
    shape.thick = 8;
  } else if (type === "phantom") shape.size = 108;
  else if (type === "brain") {
    shape.size = 100;
    shape.thick = 3;
    shape.filled = false;
  }
  return shape;
}

function usesOutline(shape) {
  if (!shape || shape.type === "stroke") return false;
  if (shape.type === "ring") return true;
  if (shape.type === "bar" || shape.type === "cross" || shape.type === "stripes") return false;
  return !shape.filled;
}

function dimensionMode(shape) {
  if (!shape) return "both";
  if (shape.type === "stroke") return "thick";
  if (shape.type === "bar" || shape.type === "ring" || shape.type === "cross" || shape.type === "dots" || shape.type === "stripes") {
    return "both";
  }
  if (usesOutline(shape)) return "both";
  return "size";
}

function localOf(shape, x, y) {
  const dx = x - shape.x;
  const dy = y - shape.y;
  const c = Math.cos(shape.rot);
  const s = Math.sin(shape.rot);
  return [dx * c + dy * s, -dx * s + dy * c];
}

function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointInPoly(lx, ly, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const yi = pts[i][1];
    const xj = pts[j][0];
    const yj = pts[j][1];
    if ((yi > ly) !== (yj > ly) && lx < ((xj - xi) * (ly - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

function distToPoly(lx, ly, pts) {
  let d = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    d = Math.min(d, distToSeg(lx, ly, a[0], a[1], b[0], b[1]));
  }
  return d;
}

function regularPoly(sides, radius) {
  const pts = [];
  const start = -Math.PI / 2;
  for (let i = 0; i < sides; i++) {
    const a = start + (i * 2 * Math.PI) / sides;
    pts.push([Math.cos(a) * radius, Math.sin(a) * radius]);
  }
  return pts;
}

function trianglePoly(size) {
  return regularPoly(3, size);
}

function cortexLoop(scale, phase, amp) {
  const pts = [];
  const n = 56;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rx = 0.66 + 0.1 * Math.pow(Math.abs(Math.sin(a)), 1.4);
    const ry = 0.86;
    const g = 1 + amp * Math.sin(6 * a + phase) + amp * 0.45 * Math.sin(10 * a + phase * 1.7);
    pts.push([Math.sin(a) * rx * scale * g, -Math.cos(a) * ry * scale * g]);
  }
  return pts;
}

function buildBrain(size) {
  const scalePts = (pts) => pts.map(([x, y]) => [x * size, y * size]);
  const mirror = (pts) => pts.map(([x, y]) => [-x, y]);
  const open = [
    [[0, -0.66], [0, 0.4]],
    [[0.04, -0.04], [0.24, -0.16], [0.48, 0.02]],
    [[0.08, 0.1], [0.32, 0.22], [0.54, 0.14]],
    [[0.03, 0.28], [0.2, 0.4], [0.36, 0.5]],
  ];
  const lines = [];
  for (let i = 0; i < open.length; i++) {
    lines.push(scalePts(open[i]));
    if (open[i][0][0] !== 0) lines.push(scalePts(mirror(open[i])));
  }
  return {
    outline: scalePts(cortexLoop(1, 0.2, 0.045)),
    gyri: [scalePts(cortexLoop(0.78, 1.1, 0.03))],
    lines,
  };
}

function brainCovers(lx, ly, geom, shape) {
  if (shape.filled) return pointInPoly(lx, ly, geom.outline);
  const half = shape.thick * 0.5;
  if (distToPoly(lx, ly, geom.outline) <= half) return true;
  for (let g = 0; g < geom.gyri.length; g++) {
    if (distToPoly(lx, ly, geom.gyri[g]) <= half) return true;
  }
  for (let n = 0; n < geom.lines.length; n++) {
    const line = geom.lines[n];
    for (let i = 1; i < line.length; i++) {
      if (distToSeg(lx, ly, line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]) <= half) return true;
    }
  }
  return false;
}

function squarePoly(size) {
  return [
    [-size, -size],
    [size, -size],
    [size, size],
    [-size, size],
  ];
}

function shapePoly(shape) {
  if (shape.type === "triangle") return trianglePoly(shape.size);
  if (shape.type === "square") return squarePoly(shape.size);
  if (shape.type === "pentagon") return regularPoly(5, shape.size);
  if (shape.type === "hexagon") return regularPoly(6, shape.size);
  return null;
}

function coversPoly(lx, ly, pts, filled, thick) {
  if (filled) return pointInPoly(lx, ly, pts);
  return distToPoly(lx, ly, pts) <= thick * 0.5;
}

function covers(shape, x, y) {
  if (shape.type === "stroke") return false;
  if (shape.type === "disk") {
    const dx = x - shape.x;
    const dy = y - shape.y;
    const d = Math.hypot(dx, dy);
    if (shape.filled) return d <= shape.size;
    return Math.abs(d - shape.size) <= shape.thick * 0.5;
  }
  const [lx, ly] = localOf(shape, x, y);
  if (shape.type === "brain") {
    if (!shape._geom || shape._geomSize !== shape.size) {
      shape._geom = buildBrain(shape.size);
      shape._geomSize = shape.size;
    }
    return brainCovers(lx, ly, shape._geom, shape);
  }
  const poly = shapePoly(shape);
  if (poly) return coversPoly(lx, ly, poly, shape.filled, shape.thick);

  if (shape.type === "bar") {
    if (shape.filled) return Math.abs(lx) <= shape.size && Math.abs(ly) <= shape.thick;
    const pts = [
      [-shape.size, -shape.thick],
      [shape.size, -shape.thick],
      [shape.size, shape.thick],
      [-shape.size, shape.thick],
    ];
    return coversPoly(lx, ly, pts, false, Math.max(1, shape.thick * 0.35));
  }
  if (shape.type === "ring") {
    const d2 = lx * lx + ly * ly;
    const outer = shape.size;
    const inner = Math.max(0, shape.size - shape.thick);
    return d2 <= outer * outer && d2 >= inner * inner;
  }
  if (shape.type === "cross") {
    const arm = shape.size;
    const t = shape.thick * 0.5;
    if (shape.filled) {
      return (Math.abs(lx) <= t && Math.abs(ly) <= arm) || (Math.abs(ly) <= t && Math.abs(lx) <= arm);
    }
    const inCross =
      (Math.abs(lx) <= t && Math.abs(ly) <= arm) || (Math.abs(ly) <= t && Math.abs(lx) <= arm);
    if (!inCross) return false;
    const inset = Math.max(1, shape.thick * 0.25);
    const inner =
      (Math.abs(lx) <= t - inset && Math.abs(ly) <= arm - inset) ||
      (Math.abs(ly) <= t - inset && Math.abs(lx) <= arm - inset);
    return !inner;
  }
  if (shape.type === "dots") {
    const r = shape.thick;
    const a = Math.hypot(lx - shape.size, ly);
    const b = Math.hypot(lx + shape.size, ly);
    if (shape.filled) return a <= r || b <= r;
    return Math.abs(a - r) <= Math.max(1, shape.thick * 0.25) || Math.abs(b - r) <= Math.max(1, shape.thick * 0.25);
  }
  if (shape.type === "stripes") {
    if (Math.abs(lx) > shape.size || Math.abs(ly) > shape.size) return false;
    const period = Math.max(2, shape.thick * 2);
    const u = lx + shape.size;
    const on = ((u % period) + period) % period < shape.thick;
    if (shape.filled) return on;
    if (!on) return false;
    const edge = Math.min(u % period, shape.thick - (u % period), shape.size - Math.abs(lx), shape.size - Math.abs(ly));
    return edge <= Math.max(1, shape.thick * 0.25);
  }
  if (shape.type === "phantom") {
    const nx = lx / shape.size;
    const ny = ly / shape.size;
    if (shape.filled) return phantomAt(nx, ny);
    const on = phantomAt(nx, ny);
    if (!on) return false;
    const step = 1.5 / shape.size;
    const neighbors =
      phantomAt(nx + step, ny) &&
      phantomAt(nx - step, ny) &&
      phantomAt(nx, ny + step) &&
      phantomAt(nx, ny - step);
    return !neighbors;
  }
  return false;
}

function shapeRadius(shape) {
  const pad = usesOutline(shape) ? shape.thick * 0.5 + 2 : 2;
  if (shape.type === "disk" || shape.type === "ring") return shape.size + pad;
  if (shape.type === "square" || shape.type === "stripes") return shape.size * Math.SQRT2 + pad;
  if (shape.type === "bar") return Math.hypot(shape.size, shape.thick) + pad;
  if (shape.type === "cross") return Math.hypot(shape.size, shape.thick * 0.5) + pad;
  if (shape.type === "triangle" || shape.type === "pentagon" || shape.type === "hexagon") return shape.size + pad;
  if (shape.type === "brain") return shape.size + pad;
  if (shape.type === "dots") return shape.size + shape.thick + pad;
  if (shape.type === "phantom") return shape.size * 0.78 + pad;
  return shape.size + pad;
}

function paintBBox(x0, y0, x1, y1, test, rgb) {
  const [cr, cg, cb] = rgb;
  const xa = Math.max(0, Math.floor(x0));
  const ya = Math.max(0, Math.floor(y0));
  const xb = Math.min(N - 1, Math.ceil(x1));
  const yb = Math.min(N - 1, Math.ceil(y1));
  for (let y = ya; y <= yb; y++) {
    const row = y * N;
    for (let x = xa; x <= xb; x++) {
      if (!test(x, y)) continue;
      const i = row + x;
      sr[i] = cr;
      sg[i] = cg;
      sb[i] = cb;
    }
  }
}

function stamp(cx, cy, r, rgb) {
  const [cr, cg, cb] = rgb;
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(cx - r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const x1 = Math.min(N - 1, Math.ceil(cx + r));
  const y1 = Math.min(N - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = y * N;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      if (dx * dx + dy * dy > r2) continue;
      const i = row + x;
      sr[i] = cr;
      sg[i] = cg;
      sb[i] = cb;
    }
  }
}

function rasterStroke(shape) {
  const pts = shape.points;
  const r = Math.max(0.5, shape.thick);
  const rgb = shapeRgb(shape);
  if (!pts || pts.length === 0) return;
  if (pts.length === 1) {
    stamp(pts[0].x, pts[0].y, r, rgb);
    return;
  }
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      stamp(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, r, rgb);
    }
  }
}

function rasterShape(shape) {
  if (shape.type === "stroke") {
    rasterStroke(shape);
    return;
  }
  const rad = shapeRadius(shape) + 2;
  const rgb = shapeRgb(shape);
  paintBBox(shape.x - rad, shape.y - rad, shape.x + rad, shape.y + rad, (x, y) => covers(shape, x, y), rgb);
}

function composeMode() {
  if (!hasUpload) return "image";
  const el = document.querySelector('input[name="compose"]:checked');
  const value = el ? el.value : "image";
  return value === "mask" || value === "inverse" ? value : "image";
}

function syncComposeUi() {
  document.querySelectorAll('input[name="compose"]').forEach((el) => {
    if (el.value === "image") {
      el.disabled = false;
      return;
    }
    el.disabled = !hasUpload;
  });
  if (!hasUpload) {
    const imageRadio = document.querySelector('input[name="compose"][value="image"]');
    if (imageRadio) imageRadio.checked = true;
  }
}

function setUploadStatus(text) {
  const el = document.getElementById("uploadStatus");
  if (el) el.textContent = text;
}

function stampMask(cx, cy, r) {
  const r2 = r * r;
  const x0 = Math.max(0, Math.floor(cx - r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const x1 = Math.min(N - 1, Math.ceil(cx + r));
  const y1 = Math.min(N - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    const row = y * N;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      if (dx * dx + dy * dy <= r2) mask[row + x] = 1;
    }
  }
}

function fillMaskFromShape(shape) {
  mask.fill(0);
  if (!shape) return;
  if (shape.type === "stroke") {
    const pts = shape.points;
    const r = Math.max(0.5, shape.thick);
    if (!pts || !pts.length) return;
    if (pts.length === 1) {
      stampMask(pts[0].x, pts[0].y, r);
      return;
    }
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        stampMask(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, r);
      }
    }
    return;
  }
  const rad = shapeRadius(shape) + 2;
  const xa = Math.max(0, Math.floor(shape.x - rad));
  const ya = Math.max(0, Math.floor(shape.y - rad));
  const xb = Math.min(N - 1, Math.ceil(shape.x + rad));
  const yb = Math.min(N - 1, Math.ceil(shape.y + rad));
  for (let y = ya; y <= yb; y++) {
    const row = y * N;
    for (let x = xa; x <= xb; x++) {
      if (covers(shape, x, y)) mask[row + x] = 1;
    }
  }
}

function rasterizeDrawing() {
  sr.fill(0);
  sg.fill(0);
  sb.fill(0);
  for (let i = 0; i < shapes.length; i++) rasterShape(shapes[i]);
  if (draft) rasterStroke(draft);
}

function rasterizeMaskedUpload(mode) {
  sr.set(ur);
  sg.set(ug);
  sb.set(ub);
  const shape = draft || (shapes.length ? shapes[shapes.length - 1] : null);
  fillMaskFromShape(shape);
  const invert = mode === "inverse";
  for (let i = 0; i < mask.length; i++) {
    const cut = invert ? mask[i] : !mask[i];
    if (!cut) continue;
    sr[i] = 0;
    sg[i] = 0;
    sb[i] = 0;
  }
}

function rasterize() {
  const mode = composeMode();
  if (mode === "image") {
    rasterizeDrawing();
    return;
  }
  rasterizeMaskedUpload(mode);
}

function ingestImage(img) {
  const c = document.createElement("canvas");
  c.width = N;
  c.height = N;
  const ctx = c.getContext("2d", { alpha: false, willReadFrequently: true });
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, N, N);
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) throw new Error("empty image");
  const scale = Math.min(N / iw, N / ih);
  const w = iw * scale;
  const h = ih * scale;
  ctx.drawImage(img, (N - w) * 0.5, (N - h) * 0.5, w, h);
  const data = ctx.getImageData(0, 0, N, N).data;
  for (let i = 0, p = 0; i < ur.length; i++, p += 4) {
    ur[i] = data[p] / 255;
    ug[i] = data[p + 1] / 255;
    ub[i] = data[p + 2] / 255;
  }
}

function setComposeMode(value) {
  const el = document.querySelector(`input[name="compose"][value="${value}"]`);
  if (el && !el.disabled) el.checked = true;
}

function loadUpload(file) {
  if (!file) return;
  setUploadStatus("Loading…");
  const reader = new FileReader();
  reader.onerror = () => setUploadStatus("Load failed");
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      try {
        ingestImage(img);
        hasUpload = true;
        syncComposeUi();
        setComposeMode("mask");
        setUploadStatus(file.name);
        schedule();
      } catch (err) {
        hasUpload = false;
        syncComposeUi();
        setUploadStatus("Load failed");
      }
    };
    img.onerror = () => {
      setUploadStatus("Load failed");
      syncComposeUi();
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

function clearUpload() {
  ur.fill(0);
  ug.fill(0);
  ub.fill(0);
  hasUpload = false;
  if (uploadEl) uploadEl.value = "";
  setUploadStatus("No image");
  syncComposeUi();
  schedule();
}

function hitStroke(shape, x, y) {
  const pts = shape.points;
  const limit = shape.thick + 3;
  if (pts.length === 1) return Math.hypot(x - pts[0].x, y - pts[0].y) <= limit;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (distToSeg(x, y, a.x, a.y, b.x, b.y) <= limit) return true;
  }
  return false;
}

function hitTest(x, y) {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i];
    if (shape.type === "stroke" ? hitStroke(shape, x, y) : covers(shape, x, y)) return i;
  }
  return -1;
}

function syncSliders() {
  const shape = shapes[selected];
  const mode = dimensionMode(shape);
  sizeEl.disabled = mode === "thick";
  thickEl.disabled = mode === "size";
  filledEl.disabled = !shape || shape.type === "stroke" || shape.type === "ring";
  colorEl.disabled = !shape;
  if (!shape) return;
  colorEl.value = shape.color || "#0100ff";
  if (shape.type !== "stroke" && shape.type !== "ring") filledEl.checked = !!shape.filled;
  if (mode !== "thick") sizeEl.value = String(Math.round(shape.size));
  if (mode !== "size") thickEl.value = String(Math.round(shape.thick));
}

function selectShape(index) {
  selected = index;
  syncSliders();
}

function addShape(type) {
  const n = shapes.length;
  const x = CX + (n === 0 ? 0 : (n * 18) % 50 - 25);
  const y = CY + (n === 0 ? 0 : (n * 11) % 36 - 18);
  const shape = makeShape(type, x, y);
  shapes.push(shape);
  selectShape(shapes.length - 1);
  setTool("move");
  schedule();
}

function removeAt(index) {
  if (index < 0) return;
  shapes.splice(index, 1);
  if (selected === index) selected = shapes.length - 1;
  else if (selected > index) selected -= 1;
  syncSliders();
  schedule();
}

function canvasPos(e) {
  const rect = objectCanvas.getBoundingClientRect();
  return [
    ((e.clientX - rect.left) / rect.width) * (N - 1),
    ((e.clientY - rect.top) / rect.height) * (N - 1),
  ];
}

function rotatePoint(x, y, theta) {
  const dx = x - CX;
  const dy = y - CY;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  return [CX + dx * c - dy * s, CY + dx * s + dy * c];
}

function rotateObject(deltaDeg) {
  angle = (angle + deltaDeg) % 360;
  if (angle < 0) angle += 360;
  const theta = (deltaDeg * Math.PI) / 180;
  for (let i = 0; i < shapes.length; i++) {
    const shape = shapes[i];
    if (shape.type === "stroke") {
      for (let p = 0; p < shape.points.length; p++) {
        const pt = shape.points[p];
        const [x, y] = rotatePoint(pt.x, pt.y, theta);
        pt.x = x;
        pt.y = y;
      }
    } else {
      const [x, y] = rotatePoint(shape.x, shape.y, theta);
      shape.x = x;
      shape.y = y;
      shape.rot += theta;
    }
  }
  angleEl.textContent = angle.toFixed(1) + "°";
  schedule();
}

function pathPoly(pts) {
  objectCtx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) objectCtx.lineTo(pts[i][0], pts[i][1]);
  objectCtx.closePath();
}

function drawSelection() {
  const shape = shapes[selected];
  if (!shape) return;
  objectCtx.save();
  objectCtx.strokeStyle = "#5b8def";
  objectCtx.lineWidth = 1.5;
  if (shape.type === "stroke") {
    const pts = shape.points;
    if (pts.length > 0) {
      objectCtx.beginPath();
      objectCtx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) objectCtx.lineTo(pts[i].x, pts[i].y);
      objectCtx.stroke();
    }
  } else {
    objectCtx.translate(shape.x, shape.y);
    objectCtx.rotate(shape.rot);
    objectCtx.beginPath();
    if (shape.type === "disk" || shape.type === "ring") {
      objectCtx.arc(0, 0, shape.size, 0, Math.PI * 2);
    } else if (shape.type === "bar") {
      objectCtx.rect(-shape.size, -shape.thick, shape.size * 2, shape.thick * 2);
    } else if (shape.type === "dots") {
      objectCtx.arc(-shape.size, 0, shape.thick, 0, Math.PI * 2);
      objectCtx.moveTo(shape.size + shape.thick, 0);
      objectCtx.arc(shape.size, 0, shape.thick, 0, Math.PI * 2);
    } else if (shape.type === "brain") {
      const geom = buildBrain(shape.size);
      pathPoly(geom.outline);
      for (let g = 0; g < geom.gyri.length; g++) pathPoly(geom.gyri[g]);
      for (let n = 0; n < geom.lines.length; n++) {
        const line = geom.lines[n];
        objectCtx.moveTo(line[0][0], line[0][1]);
        for (let i = 1; i < line.length; i++) objectCtx.lineTo(line[i][0], line[i][1]);
      }
    } else {
      const poly = shapePoly(shape);
      if (poly) pathPoly(poly);
      else {
        const r = shape.type === "phantom" ? shape.size * 0.75 : shape.size;
        objectCtx.rect(-r, -r, r * 2, r * 2);
      }
    }
    objectCtx.stroke();
  }
  objectCtx.restore();
}

function renderObject() {
  const data = objectImage.data;
  for (let i = 0; i < sr.length; i++) {
    const o = i << 2;
    data[o] = Math.max(0, Math.min(255, sr[i] * 255));
    data[o + 1] = Math.max(0, Math.min(255, sg[i] * 255));
    data[o + 2] = Math.max(0, Math.min(255, sb[i] * 255));
    data[o + 3] = 255;
  }
  objectCtx.putImageData(objectImage, 0, 0);
  drawSelection();
}

function displayValue(m, max, mode) {
  if (mode === "linear") return m / max;
  const t = Math.log1p(m) / Math.log1p(max);
  if (mode === "flat") return Math.sqrt(t);
  if (mode === "deep") return t * t;
  return t;
}

function fftMagnitude(src, out) {
  re.set(src);
  im.fill(0);
  fft.forward(re, im);
  let max = 1e-8;
  for (let i = 0; i < re.length; i++) {
    const m = Math.hypot(re[i], im[i]);
    out[i] = m;
    if (m > max) max = m;
  }
  return max;
}

function renderKSpace() {
  const mode = displayEl.value;
  const maxR = fftMagnitude(sr, mr);
  const maxG = fftMagnitude(sg, mg);
  const maxB = fftMagnitude(sb, mb);

  const data = kImage.data;
  for (let y = 0; y < N; y++) {
    const sy = (y + H) % N;
    for (let x = 0; x < N; x++) {
      const sx = (x + H) % N;
      const i = sy * N + sx;
      const o = (y * N + x) << 2;
      data[o] = Math.max(0, Math.min(255, displayValue(mr[i], maxR, mode) * 255));
      data[o + 1] = Math.max(0, Math.min(255, displayValue(mg[i], maxG, mode) * 255));
      data[o + 2] = Math.max(0, Math.min(255, displayValue(mb[i], maxB, mode) * 255));
      data[o + 3] = 255;
    }
  }
  kCtx.putImageData(kImage, 0, 0);
}

function render() {
  rasterize();
  renderObject();
  renderKSpace();
}

function schedule() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    render();
  });
}

function setTool(next) {
  tool = next;
  document.getElementById("move").classList.toggle("active", tool === "move");
  document.getElementById("draw").classList.toggle("active", tool === "draw");
  document.getElementById("erase").classList.toggle("active", tool === "erase");
  objectCanvas.classList.toggle("tool-move", tool === "move");
  objectCanvas.classList.toggle("tool-erase", tool === "erase");
}

objectCanvas.addEventListener("pointerdown", (e) => {
  objectCanvas.setPointerCapture(e.pointerId);
  const [x, y] = canvasPos(e);
  if (tool === "draw") {
    draft = {
      type: "stroke",
      thick: Math.max(1, Number(thickEl.value)),
      color: colorEl.value || "#0100ff",
      points: [{ x, y }],
    };
    schedule();
    return;
  }
  const hit = hitTest(x, y);
  if (tool === "erase") {
    removeAt(hit);
    return;
  }
  if (hit < 0) {
    selectShape(-1);
    schedule();
    return;
  }
  const shape = shapes.splice(hit, 1)[0];
  shapes.push(shape);
  selectShape(shapes.length - 1);
  if (shape.type === "stroke") {
    drag = {
      points: shape.points.map((p) => ({ x: p.x - x, y: p.y - y })),
    };
  } else {
    drag = { dx: shape.x - x, dy: shape.y - y };
  }
  schedule();
});

objectCanvas.addEventListener("pointermove", (e) => {
  const [x, y] = canvasPos(e);
  if (draft) {
    const pts = draft.points;
    const last = pts[pts.length - 1];
    if (Math.hypot(x - last.x, y - last.y) >= 1.5) pts.push({ x, y });
    schedule();
    return;
  }
  if (!drag) return;
  const shape = shapes[selected];
  if (!shape) return;
  if (shape.type === "stroke") {
    for (let i = 0; i < shape.points.length; i++) {
      shape.points[i].x = x + drag.points[i].x;
      shape.points[i].y = y + drag.points[i].y;
    }
  } else {
    shape.x = x + drag.dx;
    shape.y = y + drag.dy;
  }
  schedule();
});

function endPointer(e) {
  if (draft) {
    if (draft.points.length > 0) {
      shapes.push(draft);
      selectShape(shapes.length - 1);
    }
    draft = null;
    schedule();
  }
  drag = null;
  if (objectCanvas.hasPointerCapture(e.pointerId)) objectCanvas.releasePointerCapture(e.pointerId);
}

objectCanvas.addEventListener("pointerup", endPointer);
objectCanvas.addEventListener("pointercancel", endPointer);

document.getElementById("presets").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-preset]");
  if (!btn) return;
  addShape(btn.dataset.preset);
});

document.getElementById("move").addEventListener("click", () => setTool("move"));
document.getElementById("draw").addEventListener("click", () => setTool("draw"));
document.getElementById("erase").addEventListener("click", () => setTool("erase"));
document.getElementById("clear").addEventListener("click", () => {
  shapes.length = 0;
  selected = -1;
  draft = null;
  drag = null;
  angle = 0;
  angleEl.textContent = "0.0°";
  syncSliders();
  schedule();
});

sizeEl.addEventListener("input", () => {
  const shape = shapes[selected];
  if (!shape || shape.type === "stroke") return;
  shape.size = Number(sizeEl.value);
  schedule();
});

thickEl.addEventListener("input", () => {
  const shape = shapes[selected];
  if (!shape || dimensionMode(shape) === "size") return;
  shape.thick = Number(thickEl.value);
  schedule();
});

filledEl.addEventListener("change", () => {
  const shape = shapes[selected];
  if (!shape || shape.type === "stroke" || shape.type === "ring") return;
  shape.filled = filledEl.checked;
  syncSliders();
  schedule();
});

colorEl.addEventListener("input", () => {
  const shape = shapes[selected];
  if (!shape) return;
  shape.color = colorEl.value;
  schedule();
});

uploadEl.addEventListener("change", () => {
  const file = uploadEl.files && uploadEl.files[0];
  if (file) loadUpload(file);
});

document.getElementById("clearImage").addEventListener("click", clearUpload);

document.querySelectorAll('input[name="compose"]').forEach((el) => {
  el.addEventListener("change", schedule);
});

syncComposeUi();

const rotateBtn = document.getElementById("rotate");
let rotateTimer = 0;
function stopRotateRepeat() {
  if (rotateTimer) {
    clearInterval(rotateTimer);
    rotateTimer = 0;
  }
}
rotateBtn.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  rotateObject(0.5);
  stopRotateRepeat();
  rotateTimer = setInterval(() => rotateObject(0.5), 30);
});
rotateBtn.addEventListener("pointerup", stopRotateRepeat);
rotateBtn.addEventListener("pointerleave", stopRotateRepeat);
rotateBtn.addEventListener("pointercancel", stopRotateRepeat);

displayEl.addEventListener("change", schedule);

window.addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === "r" || e.key === "R") rotateObject(e.shiftKey ? -0.5 : 0.5);
  if (e.key === "m" || e.key === "M") setTool("move");
  if (e.key === "d" || e.key === "D") setTool("draw");
  if (e.key === "e" || e.key === "E") setTool("erase");
  if (e.key === "Delete" || e.key === "Backspace") {
    e.preventDefault();
    removeAt(selected);
    return;
  }
  const shape = shapes[selected];
  if (!shape) return;
  const step = e.shiftKey ? 8 : 1;
  let dx = 0;
  let dy = 0;
  if (e.key === "ArrowLeft") dx = -step;
  else if (e.key === "ArrowRight") dx = step;
  else if (e.key === "ArrowUp") dy = -step;
  else if (e.key === "ArrowDown") dy = step;
  else return;
  e.preventDefault();
  if (shape.type === "stroke") {
    for (let i = 0; i < shape.points.length; i++) {
      shape.points[i].x += dx;
      shape.points[i].y += dy;
    }
  } else {
    shape.x += dx;
    shape.y += dy;
  }
  schedule();
});

addShape("triangle");
setTool("move");
