// Synthetic images for tests.
import { homography, applyHomography } from '../src/imaging.js';

export function blank(w, h, rgb) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }
  return { width: w, height: h, data };
}

// Seeded random so tests are repeatable.
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// A "photo" of a light page with text lines on a darker, noisy desk.
export function photoOfPage(w, h, quad, { seed = 1, shadow = false } = {}) {
  const img = blank(w, h, [70, 62, 55]);
  const rand = rng(seed);
  const toPage = homography(quad, [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let v;
      const { x: u, y: t } = applyHomography(toPage, x, y);
      if (u >= 0 && u <= 1 && t >= 0 && t <= 1) {
        v = 238;
        if (u > 0.12 && u < 0.88 && t > 0.1 && t < 0.9 && (t * 30) % 1 < 0.35) v = 40;
        if (shadow) v *= 0.55 + 0.45 * (x / w);
        img.data[i] = v;
        img.data[i + 1] = v - 2;
        img.data[i + 2] = v - 8;
      } else {
        v = 70 + (rand() - 0.5) * 30;
        img.data[i] = v;
        img.data[i + 1] = v - 8;
        img.data[i + 2] = v - 15;
      }
    }
  }
  return img;
}
