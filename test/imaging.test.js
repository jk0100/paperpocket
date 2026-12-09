import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  otsu, convexHull, maxAreaQuad, orderCorners, detectDocument, homography, applyHomography,
  outputSize, warpPerspective, applyFilter, rotate90, luminance, polygonArea, estimateAspect,
} from '../src/imaging.js';
import { blank, photoOfPage } from './helpers.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('otsu splits two clear levels', () => {
  const g = new Uint8ClampedArray(1000);
  for (let i = 0; i < g.length; i++) g[i] = i < 600 ? 40 : 220;
  const t = otsu(g);
  assert.ok(t >= 40 && t < 220, `threshold ${t}`);
});

test('convex hull drops inner points', () => {
  const pts = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 5, y: 5 }, { x: 3, y: 7 }];
  assert.equal(convexHull(pts).length, 4);
});

test('max area quad picks the square corners from an octagon-ish hull', () => {
  const hull = convexHull([
    { x: 0, y: 0 }, { x: 50, y: -1 }, { x: 100, y: 0 }, { x: 101, y: 50 },
    { x: 100, y: 100 }, { x: 50, y: 101 }, { x: 0, y: 100 }, { x: -1, y: 50 },
  ]);
  const q = maxAreaQuad(hull);
  assert.ok(polygonArea(q) >= 10000);
});

test('orderCorners returns TL, TR, BR, BL', () => {
  const o = orderCorners([{ x: 90, y: 95 }, { x: 5, y: 10 }, { x: 10, y: 90 }, { x: 95, y: 5 }]);
  assert.deepEqual(o, [{ x: 5, y: 10 }, { x: 95, y: 5 }, { x: 90, y: 95 }, { x: 10, y: 90 }]);
});

test('detects a tilted page on a desk', () => {
  const quad = [{ x: 70, y: 40 }, { x: 330, y: 60 }, { x: 350, y: 440 }, { x: 50, y: 420 }];
  const img = photoOfPage(400, 480, quad, { seed: 7 });
  const found = detectDocument(img);
  assert.ok(found, 'page found');
  found.forEach((p, i) => {
    near(p.x, quad[i].x, 6, `corner ${i} x`);
    near(p.y, quad[i].y, 6, `corner ${i} y`);
  });
});

test('detects a page under a strong side shadow', () => {
  const quad = [{ x: 60, y: 50 }, { x: 300, y: 40 }, { x: 320, y: 400 }, { x: 40, y: 410 }];
  const img = photoOfPage(360, 460, quad, { seed: 3, shadow: true });
  const found = detectDocument(img);
  assert.ok(found, 'page found');
  found.forEach((p, i) => {
    near(p.x, quad[i].x, 10, `corner ${i} x`);
    near(p.y, quad[i].y, 10, `corner ${i} y`);
  });
});

test('returns null when there is no page', () => {
  const img = blank(200, 200, [128, 128, 128]);
  assert.equal(detectDocument(img), null);
});

test('homography maps the four points exactly', () => {
  const from = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 150 }, { x: 0, y: 150 }];
  const to = [{ x: 12, y: 8 }, { x: 95, y: 20 }, { x: 110, y: 160 }, { x: 3, y: 140 }];
  const H = homography(from, to);
  from.forEach((p, i) => {
    const q = applyHomography(H, p.x, p.y);
    near(q.x, to[i].x, 1e-6, 'x');
    near(q.y, to[i].y, 1e-6, 'y');
  });
});

test('warp of the full frame is the identity', () => {
  const img = blank(40, 30, [0, 0, 0]);
  for (let i = 0; i < img.data.length; i += 4) img.data[i] = (i / 4) % 256;
  const corners = [{ x: 0, y: 0 }, { x: 39, y: 0 }, { x: 39, y: 29 }, { x: 0, y: 29 }];
  const out = warpPerspective(img, corners, 40, 30);
  assert.deepEqual(Array.from(out.data), Array.from(img.data));
});

test('warp flattens a page so text lines come out level', () => {
  const quad = [{ x: 70, y: 40 }, { x: 330, y: 60 }, { x: 350, y: 440 }, { x: 50, y: 420 }];
  const img = photoOfPage(400, 480, quad, { seed: 7 });
  const size = outputSize(quad, 1000);
  const flat = warpPerspective(img, quad, size.width, size.height);
  const g = luminance(flat);
  // Each row should be mostly one tone: all paper or all text, not a slanted mix.
  let mixedRows = 0;
  for (let y = 5; y < flat.height - 5; y++) {
    let dark = 0;
    const x0 = Math.round(flat.width * 0.2);
    const x1 = Math.round(flat.width * 0.8);
    for (let x = x0; x < x1; x++) if (g[y * flat.width + x] < 128) dark++;
    const frac = dark / (x1 - x0);
    if (frac > 0.15 && frac < 0.85) mixedRows++;
  }
  assert.ok(mixedRows / flat.height < 0.12, `mixed rows ${mixedRows} of ${flat.height}`);
});

test('outputSize caps the long side', () => {
  const s = outputSize([{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 4000 }, { x: 0, y: 4000 }], 2000);
  assert.equal(s.height, 2000);
  assert.equal(s.width, 1500);
});

test('black & white filter removes a shadow and keeps text', () => {
  const w = 300;
  const h = 200;
  const img = blank(w, h, [0, 0, 0]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const shade = 0.5 + 0.5 * (x / w);
      const text = y >= 90 && y < 100 && x > 30 && x < 270;
      const v = (text ? 35 : 235) * shade;
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    }
  }
  const bw = applyFilter(img, 'bw');
  const at = (x, y) => bw.data[(y * w + x) * 4];
  assert.equal(at(10, 20), 255, 'shadowed paper turns white');
  assert.equal(at(290, 20), 255, 'bright paper stays white');
  assert.equal(at(40, 95), 0, 'text in shadow stays black');
  assert.equal(at(260, 95), 0, 'text in light stays black');
});

test('auto and gray filters brighten shadowed paper', () => {
  const img = blank(200, 200, [120, 118, 110]);
  for (const mode of ['auto', 'gray']) {
    const out = applyFilter(img, mode);
    assert.ok(out.data[0] > 240, `${mode} paper ${out.data[0]}`);
  }
  const orig = applyFilter(img, 'original');
  assert.equal(orig.data[0], 120);
});

test('rotate90 turns a 2x1 image', () => {
  const img = { width: 2, height: 1, data: new Uint8ClampedArray([1, 1, 1, 255, 2, 2, 2, 255]) };
  const r = rotate90(img, 1);
  assert.equal(r.width, 1);
  assert.equal(r.height, 2);
  assert.equal(r.data[0], 1);
  assert.equal(r.data[4], 2);
  const back = rotate90(rotate90(rotate90(r, 1), 1), 1);
  assert.deepEqual(Array.from(back.data), Array.from(img.data));
});

// Project a real-world rectangle through a pinhole camera.
function cameraShot(w, h, { f = 1100, ax = 0.5, ay = 0.25, z = 1.6, imgW = 1600, imgH = 1200 } = {}) {
  const pts = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  return pts.map(([x, y]) => {
    // Tilt around x, then y.
    const y1 = y * Math.cos(ax);
    const z1 = y * Math.sin(ax);
    const x2 = x * Math.cos(ay) + z1 * Math.sin(ay);
    const z2 = -x * Math.sin(ay) + z1 * Math.cos(ay) + z;
    return { x: imgW / 2 + (f * x2) / z2, y: imgH / 2 + (f * y1) / z2 };
  });
}

test('recovers a Letter page shape from a tilted photo', () => {
  const corners = cameraShot(8.5 / 11, 1);
  const aspect = estimateAspect(corners, 1600, 1200);
  near(aspect, 8.5 / 11, 0.01, 'aspect');
  const naive = outputSize(corners, 5000);
  assert.ok(Math.abs(naive.width / naive.height - 8.5 / 11) > 0.03, 'naive guess is off, so the fix matters');
  const fixed = outputSize(corners, 2000, aspect);
  near(fixed.width / fixed.height, 8.5 / 11, 0.01, 'output shape');
});

test('aspect falls back gracefully for a straight-on shot', () => {
  const corners = [{ x: 400, y: 100 }, { x: 1200, y: 100 }, { x: 1200, y: 1100 }, { x: 400, y: 1100 }];
  near(estimateAspect(corners, 1600, 1200), 0.8, 1e-9, 'aspect');
});
