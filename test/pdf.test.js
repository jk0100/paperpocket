import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildPdf, jpegInfo, layoutPage } from '../src/pdf.js';

const fixture = (name) => new Uint8Array(readFileSync(fileURLToPath(new URL(`fixtures/${name}`, import.meta.url))));

test('reads JPEG size and channels', () => {
  assert.deepEqual(jpegInfo(fixture('page-rgb.jpg')), { width: 300, height: 400, components: 3 });
  assert.deepEqual(jpegInfo(fixture('page-gray.jpg')), { width: 400, height: 300, components: 1 });
  assert.deepEqual(jpegInfo(fixture('page-progressive.jpg')), { width: 300, height: 400, components: 3 });
  assert.throws(() => jpegInfo(new Uint8Array([1, 2, 3, 4])));
});

test('fits pages onto Letter and turns wide pages sideways', () => {
  const tall = layoutPage(300, 400, 'letter');
  assert.equal(tall.pageW, 612);
  assert.equal(tall.pageH, 792);
  assert.ok(tall.w <= 612 && tall.h <= 792);
  const wide = layoutPage(400, 300, 'a4');
  assert.ok(wide.pageW > wide.pageH);
});

test('auto size matches the paper with no margins', () => {
  const letter = layoutPage(1700, 2200, 'auto');
  assert.equal(letter.shape, 'letter');
  assert.deepEqual([letter.pageW, letter.pageH, letter.x, letter.y], [612, 792, 0, 0]);
  const a4 = layoutPage(1000, 1414, 'auto');
  assert.equal(a4.shape, 'a4');
  const envelope = layoutPage(2300, 1000, 'auto');
  assert.equal(envelope.shape, 'envelope10');
  assert.deepEqual([envelope.pageW, envelope.pageH], [684, 297]);
  const receipt = layoutPage(600, 2400, 'auto');
  assert.equal(receipt.shape, 'custom');
  assert.equal(receipt.pageH, 792);
  assert.equal(receipt.pageW, 198);
  assert.equal(receipt.w, receipt.pageW);
  assert.equal(layoutPage(600, 2400, 'fit').shape, 'custom');
});

test('builds a PDF whose cross-reference table points at each object', () => {
  const bytes = buildPdf(
    [{ jpeg: fixture('page-rgb.jpg') }, { jpeg: fixture('page-gray.jpg') }, { jpeg: fixture('page-progressive.jpg') }],
    { pageSize: 'letter', title: 'Taxes 2026 – é', date: new Date(2026, 11, 9, 10, 30, 0) },
  );
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  assert.match(text, /\/Count 3/);
  assert.match(text, /\/ColorSpace \/DeviceGray/);

  const startxref = Number(text.match(/startxref\n(\d+)/)[1]);
  assert.ok(text.slice(startxref).startsWith('xref'));
  const rows = text.slice(startxref).split('\n').slice(3).filter((l) => / n $/.test(l));
  assert.equal(rows.length, 3 + 3 * 3);
  rows.forEach((row, k) => {
    const off = Number(row.slice(0, 10));
    assert.ok(text.slice(off).startsWith(`${k + 1} 0 obj`), `object ${k + 1} at ${off}`);
  });

  mkdirSync(fileURLToPath(new URL('output/', import.meta.url)), { recursive: true });
  writeFileSync(fileURLToPath(new URL('output/sample.pdf', import.meta.url)), bytes);
});

test('refuses an empty document', () => {
  assert.throws(() => buildPdf([]));
});
