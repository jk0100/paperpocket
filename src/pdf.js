// Minimal PDF writer that embeds JPEG pages without re-encoding.

export const PAGE_SIZES = {
  letter: [612, 792],
  a4: [595.28, 841.89],
};

const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

// Read width, height and color channels from a JPEG's frame header.
export function jpegInfo(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('not a JPEG');
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) throw new Error('bad JPEG marker');
    const m = bytes[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (SOF_MARKERS.has(m)) {
      return {
        height: (bytes[i + 5] << 8) | bytes[i + 6],
        width: (bytes[i + 7] << 8) | bytes[i + 8],
        components: bytes[i + 9],
      };
    }
    i += 2 + len;
  }
  throw new Error('JPEG has no frame header');
}

function num(n) {
  return Number(n.toFixed(2)).toString();
}

// PDF text string as UTF-16BE hex so any name survives.
function pdfString(s) {
  let hex = 'FEFF';
  for (const ch of String(s)) {
    const code = ch.codePointAt(0);
    if (code > 0xffff) {
      const v = code - 0x10000;
      hex += (0xd800 + (v >> 10)).toString(16).padStart(4, '0');
      hex += (0xdc00 + (v & 0x3ff)).toString(16).padStart(4, '0');
    } else {
      hex += code.toString(16).padStart(4, '0');
    }
  }
  return `<${hex.toUpperCase()}>`;
}

function pdfDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `(D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())})`;
}

// Common shapes the auto size snaps to, in points (short side, long side).
export const KNOWN_SHAPES = [
  ['letter', 612, 792],
  ['a4', 595.28, 841.89],
  ['legal', 612, 1008],
  ['envelope10', 297, 684],
];

const LONG_SIDE = 792; // 11 in, for paper of unknown size

// Page box and image placement for one page.
export function layoutPage(imgW, imgH, pageSize) {
  const landscape = imgW > imgH;
  if (pageSize === 'auto' || pageSize === 'fit') {
    const ratio = Math.max(imgW, imgH) / Math.min(imgW, imgH);
    const known = KNOWN_SHAPES.find(([, a, b]) => Math.abs(ratio / (b / a) - 1) < 0.025);
    let w;
    let h;
    if (known) {
      [w, h] = landscape ? [known[2], known[1]] : [known[1], known[2]];
    } else {
      const s = LONG_SIDE / Math.max(imgW, imgH);
      w = imgW * s;
      h = imgH * s;
    }
    return { pageW: w, pageH: h, x: 0, y: 0, w, h, shape: known ? known[0] : 'custom' };
  }
  const [a, b] = PAGE_SIZES[pageSize] || PAGE_SIZES.letter;
  const pageW = landscape ? b : a;
  const pageH = landscape ? a : b;
  const s = Math.min(pageW / imgW, pageH / imgH);
  const w = imgW * s;
  const h = imgH * s;
  return { pageW, pageH, x: (pageW - w) / 2, y: (pageH - h) / 2, w, h };
}

// pages: [{ jpeg: Uint8Array }] -> PDF bytes.
export function buildPdf(pages, { pageSize = 'auto', title = 'Scan', date = new Date() } = {}) {
  if (!pages.length) throw new Error('no pages');
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (data) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const startObj = (n) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
  };

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const pageIds = pages.map((_, k) => 4 + k * 3);
  const total = 3 + pages.length * 3;

  startObj(1);
  push('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  startObj(2);
  push(`<< /Type /Pages /Count ${pages.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>\nendobj\n`);
  startObj(3);
  push(`<< /Title ${pdfString(title)} /Producer ${pdfString('PaperPocket')} /CreationDate ${pdfDate(date)} >>\nendobj\n`);

  pages.forEach((page, k) => {
    const info = jpegInfo(page.jpeg);
    const colorSpace = info.components === 1 ? '/DeviceGray' : info.components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    const box = layoutPage(info.width, info.height, pageSize);
    const pageId = 4 + k * 3;
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    const content = `q ${num(box.w)} 0 0 ${num(box.h)} ${num(box.x)} ${num(box.y)} cm /Im0 Do Q\n`;

    startObj(pageId);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(box.pageW)} ${num(box.pageH)}] ` +
        `/Resources << /XObject << /Im0 ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`,
    );
    startObj(contentId);
    push(`<< /Length ${enc.encode(content).length} >>\nstream\n${content}endstream\nendobj\n`);
    startObj(imageId);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} ` +
        `/ColorSpace ${colorSpace} /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>\nstream\n`,
    );
    push(page.jpeg);
    push('\nendstream\nendobj\n');
  });

  const xref = length;
  let table = `xref\n0 ${total + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= total; n++) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${total + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}
