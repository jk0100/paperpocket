// Pure image routines on {width, height, data: RGBA} objects, shared by the app and tests.

export function luminance(img) {
  const { data, width, height } = img;
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; p < out.length; p++, i += 4) {
    out[p] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  }
  return out;
}

// Summed-area table with a zero row and column.
export function integral(src, w, h) {
  const W = w + 1;
  const I = new Float64Array(W * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      I[(y + 1) * W + x + 1] = I[y * W + x + 1] + row;
    }
  }
  return I;
}

function rectSum(I, W, x0, y0, x1, y1) {
  return I[(y1 + 1) * W + x1 + 1] - I[y0 * W + x1 + 1] - I[(y1 + 1) * W + x0] + I[y0 * W + x0];
}

export function boxBlur(src, w, h, r) {
  const I = integral(src, w, h);
  const W = w + 1;
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(h - 1, y + r);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w - 1, x + r);
      out[y * w + x] = rectSum(I, W, x0, y0, x1, y1) / ((x1 - x0 + 1) * (y1 - y0 + 1));
    }
  }
  return out;
}

export function otsu(gray) {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

// Largest 4-connected blob of 1s, as per-row min/max x plus its pixel count.
export function largestComponent(mask, w, h) {
  const labels = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  let next = 0;
  let bestLabel = 0;
  let bestArea = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || labels[start]) continue;
    next++;
    let top = 0;
    let area = 0;
    stack[top++] = start;
    labels[start] = next;
    while (top > 0) {
      const p = stack[--top];
      area++;
      const x = p % w;
      if (x > 0 && mask[p - 1] && !labels[p - 1]) { labels[p - 1] = next; stack[top++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !labels[p + 1]) { labels[p + 1] = next; stack[top++] = p + 1; }
      if (p >= w && mask[p - w] && !labels[p - w]) { labels[p - w] = next; stack[top++] = p - w; }
      if (p < mask.length - w && mask[p + w] && !labels[p + w]) { labels[p + w] = next; stack[top++] = p + w; }
    }
    if (area > bestArea) {
      bestArea = area;
      bestLabel = next;
    }
  }
  if (!bestLabel) return null;
  const minX = new Int32Array(h).fill(-1);
  const maxX = new Int32Array(h).fill(-1);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] !== bestLabel) continue;
      if (minX[y] < 0) minX[y] = x;
      maxX[y] = x;
    }
  }
  return { area: bestArea, minX, maxX };
}

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

// Andrew's monotone chain; returns hull in counter-clockwise order (math axes).
export function convexHull(points) {
  const pts = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

export function polygonArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

function triArea(a, b, c) {
  return Math.abs(cross(a, b, c)) / 2;
}

// Biggest quadrilateral whose corners are hull vertices.
export function maxAreaQuad(hull) {
  const n = hull.length;
  if (n < 4) return null;
  let best = -1;
  let quad = null;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      let k = -1;
      let ak = -1;
      for (let m = i + 1; m < j; m++) {
        const a = triArea(hull[i], hull[m], hull[j]);
        if (a > ak) { ak = a; k = m; }
      }
      let l = -1;
      let al = -1;
      for (let m = (j + 1) % n; m !== i; m = (m + 1) % n) {
        const a = triArea(hull[j], hull[m], hull[i]);
        if (a > al) { al = a; l = m; }
      }
      if (k < 0 || l < 0) continue;
      if (ak + al > best) {
        best = ak + al;
        quad = [hull[i], hull[k], hull[j], hull[l]];
      }
    }
  }
  return quad;
}

// Thin a hull to at most `max` points by dropping the least important vertex.
function thinHull(hull, max) {
  const pts = hull.slice();
  while (pts.length > max) {
    let worst = 0;
    let worstArea = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const a = triArea(pts[(i - 1 + pts.length) % pts.length], pts[i], pts[(i + 1) % pts.length]);
      if (a < worstArea) { worstArea = a; worst = i; }
    }
    pts.splice(worst, 1);
  }
  return pts;
}

// Order four points as top-left, top-right, bottom-right, bottom-left.
export function orderCorners(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length;
  const cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
  const sorted = pts.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let first = 0;
  for (let i = 1; i < 4; i++) {
    if (sorted[i].x + sorted[i].y < sorted[first].x + sorted[first].y) first = i;
  }
  return [0, 1, 2, 3].map((i) => ({ x: sorted[(first + i) % 4].x, y: sorted[(first + i) % 4].y }));
}

export function fullFrameCorners(w, h, inset = 0) {
  const dx = w * inset;
  const dy = h * inset;
  return [
    { x: dx, y: dy },
    { x: w - 1 - dx, y: dy },
    { x: w - 1 - dx, y: h - 1 - dy },
    { x: dx, y: h - 1 - dy },
  ];
}

// Find the page in a small preview image; returns ordered corners or null.
export function detectDocument(img) {
  const { width: w, height: h } = img;
  const gray = boxBlur(luminance(img), w, h, 2);
  const t = otsu(gray);
  const mask = new Uint8Array(w * h);
  let lit = 0;
  for (let i = 0; i < mask.length; i++) lit += mask[i] = gray[i] > t ? 1 : 0;
  if (lit > 0.97 * w * h || lit < 0.05 * w * h) return null;
  const comp = largestComponent(mask, w, h);
  if (!comp) return null;
  const points = [];
  let spanArea = 0;
  for (let y = 0; y < h; y++) {
    if (comp.minX[y] < 0) continue;
    points.push({ x: comp.minX[y], y }, { x: comp.maxX[y], y });
    spanArea += comp.maxX[y] - comp.minX[y] + 1;
  }
  let hull = convexHull(points);
  if (hull.length < 4) return null;
  if (hull.length > 80) hull = thinHull(hull, 80);
  const quad = maxAreaQuad(hull);
  if (!quad) return null;
  const area = polygonArea(quad);
  if (area < 0.12 * w * h) return null;
  if (spanArea / area < 0.85) return null;
  return orderCorners(quad);
}

function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => row.concat(b[i]));
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) throw new Error('singular matrix');
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (!f) continue;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

// 3x3 matrix (row-major) mapping from[i] onto to[i].
export function homography(from, to) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = from[i];
    const { x: u, y: v } = to[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  return solve(A, b).concat(1);
}

export function applyHomography(H, x, y) {
  const d = H[6] * x + H[7] * y + H[8];
  return { x: (H[0] * x + H[1] * y + H[2]) / d, y: (H[3] * x + H[4] * y + H[5]) / d };
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// True width/height of a photographed rectangle (Zhang & He, assumes a centered pinhole camera).
export function estimateAspect(corners, imgW, imgH) {
  const [tl, tr, br, bl] = corners;
  const m = (p) => [p.x - imgW / 2, p.y - imgH / 2, 1];
  const m1 = m(tl);
  const m2 = m(tr);
  const m3 = m(bl);
  const m4 = m(br);
  const crossV = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const c14 = crossV(m1, m4);
  const k2 = dot(c14, m3) / dot(crossV(m2, m4), m3);
  const k3 = dot(c14, m2) / dot(crossV(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]);
  const n3 = m3.map((v, i) => k3 * v - m1[i]);
  const affine = Math.hypot(n2[0], n2[1]) / Math.hypot(n3[0], n3[1]);
  if (!Number.isFinite(affine)) return null;
  if (Math.abs(n2[2]) < 1e-3 || Math.abs(n3[2]) < 1e-3) return affine;
  const f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  const long = Math.max(imgW, imgH);
  if (!(f2 > (0.4 * long) ** 2 && f2 < (3 * long) ** 2)) return affine;
  const r = Math.sqrt((n2[0] ** 2 / f2 + n2[1] ** 2 / f2 + n2[2] ** 2) / (n3[0] ** 2 / f2 + n3[1] ** 2 / f2 + n3[2] ** 2));
  if (!Number.isFinite(r) || r < affine / 2 || r > affine * 2) return affine;
  return r;
}

export function outputSize(corners, maxSide, aspect) {
  const [tl, tr, br, bl] = corners;
  let w = Math.max(dist(tl, tr), dist(bl, br));
  let h = Math.max(dist(tl, bl), dist(tr, br));
  if (aspect > 0) {
    w = Math.max(w, h * aspect);
    h = w / aspect;
  }
  const s = Math.min(1, maxSide / Math.max(w, h, 1));
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) };
}

// Pull corners slightly toward the middle so no desk shows at the edges.
export function insetCorners(corners, frac) {
  const cx = corners.reduce((s, p) => s + p.x, 0) / 4;
  const cy = corners.reduce((s, p) => s + p.y, 0) / 4;
  return corners.map((p) => ({ x: p.x + (cx - p.x) * frac, y: p.y + (cy - p.y) * frac }));
}

// Flatten the quad `corners` of src into an outW x outH image (bilinear).
export function warpPerspective(src, corners, outW, outH) {
  const rect = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];
  const H = homography(rect, corners);
  const out = new Uint8ClampedArray(outW * outH * 4);
  const sw = src.width;
  const sh = src.height;
  const sd = src.data;
  let o = 0;
  for (let y = 0; y < outH; y++) {
    const bx = H[1] * y + H[2];
    const by = H[4] * y + H[5];
    const bd = H[7] * y + H[8];
    for (let x = 0; x < outW; x++, o += 4) {
      const d = H[6] * x + bd;
      let sx = (H[0] * x + bx) / d;
      let sy = (H[3] * x + by) / d;
      if (!(sx > 0)) sx = 0; else if (sx > sw - 1) sx = sw - 1;
      if (!(sy > 0)) sy = 0; else if (sy > sh - 1) sy = sh - 1;
      const x0 = sx | 0;
      const y0 = sy | 0;
      const x1 = x0 + 1 < sw ? x0 + 1 : x0;
      const y1 = y0 + 1 < sh ? y0 + 1 : y0;
      const fx = sx - x0;
      const fy = sy - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      for (let c = 0; c < 3; c++) {
        const top = sd[i00 + c] + (sd[i10 + c] - sd[i00 + c]) * fx;
        const bot = sd[i01 + c] + (sd[i11 + c] - sd[i01 + c]) * fx;
        out[o + c] = top + (bot - top) * fy;
      }
      out[o + 3] = 255;
    }
  }
  return { width: outW, height: outH, data: out };
}

// Paper brightness at every pixel, ignoring text, for shadow removal.
export function backgroundMap(gray, w, h) {
  const s = Math.max(1, Math.ceil(Math.max(w, h) / 64));
  const sw = Math.ceil(w / s);
  const sh = Math.ceil(h / s);
  const pooled = new Uint8ClampedArray(sw * sh);
  for (let y = 0; y < h; y++) {
    const row = ((y / s) | 0) * sw;
    for (let x = 0; x < w; x++) {
      const v = gray[y * w + x];
      const k = row + ((x / s) | 0);
      if (v > pooled[k]) pooled[k] = v;
    }
  }
  const dilated = new Uint8ClampedArray(sw * sh);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.min(sh - 1, Math.max(0, y + dy));
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(sw - 1, Math.max(0, x + dx));
          if (pooled[yy * sw + xx] > m) m = pooled[yy * sw + xx];
        }
      }
      dilated[y * sw + x] = m;
    }
  }
  const small = boxBlur(dilated, sw, sh, 2);
  const sortedSmall = Array.from(small).sort((a, b) => a - b);
  const floor = sortedSmall[Math.floor(sortedSmall.length * 0.95)] * 0.6;
  const out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) / s - 0.5));
    const y0 = fy | 0;
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) / s - 0.5));
      const x0 = fx | 0;
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const top = small[y0 * sw + x0] + (small[y0 * sw + x1] - small[y0 * sw + x0]) * tx;
      const bot = small[y1 * sw + x0] + (small[y1 * sw + x1] - small[y1 * sw + x0]) * tx;
      out[y * w + x] = Math.max(floor, top + (bot - top) * ty, 1);
    }
  }
  return out;
}

function gammaLut(g) {
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = 255 * Math.pow(i / 255, g);
  return lut;
}

// Per-channel gains that turn the paper's tint white, from pixels near paper brightness.
function paperBalance(data, gray, bg) {
  const sum = [0, 0, 0];
  let n = 0;
  const step = Math.max(1, Math.floor(gray.length / 40000));
  for (let p = 0; p < gray.length; p += step) {
    if (gray[p] < bg[p] * 0.92) continue;
    const i = p * 4;
    const k = 255 / bg[p];
    sum[0] += data[i] * k;
    sum[1] += data[i + 1] * k;
    sum[2] += data[i + 2] * k;
    n++;
  }
  if (n < 50) return [1, 1, 1];
  const avg = sum.map((v) => v / n);
  const target = Math.max(...avg);
  return avg.map((v) => Math.min(1.25, target / Math.max(v, 1)));
}

export const FILTERS = ['auto', 'original', 'gray', 'bw'];

// Clean up a flattened page: auto (bright color), original, gray, or bw.
export function applyFilter(img, mode) {
  const { width: w, height: h, data } = img;
  if (mode === 'original') return { width: w, height: h, data: new Uint8ClampedArray(data) };
  const gray = luminance(img);
  const bg = backgroundMap(gray, w, h);
  const out = new Uint8ClampedArray(data.length);
  if (mode === 'auto') {
    const lut = gammaLut(1.35);
    const gain = paperBalance(data, gray, bg);
    for (let p = 0, i = 0; p < gray.length; p++, i += 4) {
      const k = 255 / bg[p];
      out[i] = lut[Math.min(255, data[i] * k * gain[0]) | 0];
      out[i + 1] = lut[Math.min(255, data[i + 1] * k * gain[1]) | 0];
      out[i + 2] = lut[Math.min(255, data[i + 2] * k * gain[2]) | 0];
      out[i + 3] = 255;
    }
    return { width: w, height: h, data: out };
  }
  const norm = new Uint8ClampedArray(gray.length);
  for (let p = 0; p < gray.length; p++) norm[p] = (gray[p] * 255) / bg[p];
  if (mode === 'gray') {
    const lut = gammaLut(1.4);
    for (let p = 0, i = 0; p < norm.length; p++, i += 4) {
      const v = lut[norm[p]];
      out[i] = out[i + 1] = out[i + 2] = v;
      out[i + 3] = 255;
    }
    return { width: w, height: h, data: out };
  }
  if (mode === 'bw') {
    const r = Math.max(8, Math.round(Math.min(w, h) / 40));
    const I = integral(norm, w, h);
    const W = w + 1;
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h - 1, y + r);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r);
        const x1 = Math.min(w - 1, x + r);
        const mean = rectSum(I, W, x0, y0, x1, y1) / ((x1 - x0 + 1) * (y1 - y0 + 1));
        const p = y * w + x;
        const v = norm[p] < mean * 0.88 || norm[p] < 90 ? 0 : 255;
        const i = p * 4;
        out[i] = out[i + 1] = out[i + 2] = v;
        out[i + 3] = 255;
      }
    }
    return { width: w, height: h, data: out };
  }
  throw new Error(`unknown filter: ${mode}`);
}

// Rotate clockwise by 90 degrees `turns` times.
export function rotate90(img, turns) {
  const t = ((turns % 4) + 4) % 4;
  if (t === 0) return img;
  const { width: w, height: h, data } = img;
  const ow = t === 2 ? w : h;
  const oh = t === 2 ? h : w;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let nx;
      let ny;
      if (t === 1) { nx = h - 1 - y; ny = x; }
      else if (t === 2) { nx = w - 1 - x; ny = h - 1 - y; }
      else { nx = y; ny = w - 1 - x; }
      const si = (y * w + x) * 4;
      const di = (ny * ow + nx) * 4;
      out[di] = data[si];
      out[di + 1] = data[si + 1];
      out[di + 2] = data[si + 2];
      out[di + 3] = data[si + 3];
    }
  }
  return { width: ow, height: oh, data: out };
}
