import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { FileStore } from '../src/store.js';
import { normalizeBook, validDocumentUrl } from '../src/book-import.js';
import { citationFor } from '../src/catalog-ui.js';

const credentials = { username: 'petugas', password: 'test-password' };
const form = fields => ({ method: 'POST', headers: { 'x-pustakaku-client': '1' }, body: new URLSearchParams(fields) });

async function fixture(run) {
  const dir = await mkdtemp(join(tmpdir(), 'pk-detail-'));
  const store = new FileStore(dir);
  const app = createApp(store, {});
  try {
    expect((await app.request('/install', form({ ...credentials, password2: credentials.password, profile: 'small', libraryName: 'Perpustakaan Uji' }))).status).toBe(302);
    const login = await app.request('/login', form(credentials));
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    expect(cookie).toContain('session=');
    await run(app, store, cookie);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('documentUrl accepts https only and rejects script/data/http/credential URLs', () => {
  expect(validDocumentUrl('https://example.org/buku.pdf')).toBe('https://example.org/buku.pdf');
  for (const bad of ['http://example.org/x.pdf', 'javascript:alert(1)', 'data:application/pdf;base64,AA', '//example.org/x', '/x.pdf', 'https://user:pass@example.org/x', 'https://localhost/x', 'bukan url', ''])
    expect(validDocumentUrl(bad)).toBe('');
  expect(normalizeBook({ title: 'T', author: 'A', pdf_url: 'https://example.org/a.pdf' }, 1).record.documentUrl).toBe('https://example.org/a.pdf');
  expect(normalizeBook({ title: 'T', author: 'A', documentUrl: 'javascript:alert(1)' }, 2).error.reason).toContain('https');
  expect(normalizeBook({ title: 'T', author: 'A' }, 3).record).not.toHaveProperty('documentUrl');
});

test('citation handles missing year and publisher', () => {
  expect(citationFor({ author: 'Pramoedya', title: 'Bumi Manusia', year: 1980, publisher: 'Hasta Mitra', isbn: '9789799731235' }))
    .toBe('Pramoedya (1980). Bumi Manusia. Hasta Mitra. ISBN 9789799731235.');
  expect(citationFor({ author: 'Anonim', title: 'Dongeng' })).toBe('Anonim (t.t.). Dongeng.');
});

test('catalog cards link to a public detail page with honest availability and no member PII', () => fixture(async (app, store) => {
  const book = await store.addRecord({ title: 'Bumi <Manusia>', author: 'Pramoedya', publisher: 'Hasta Mitra', year: 1980, isbn: '9789799731235', classification: '813', copies: 3, documentUrl: 'https://example.org/bumi.pdf', kind: 'book' });
  const related = await store.addRecord({ title: 'Anak Semua Bangsa', author: 'Pramoedya', classification: '899.221', copies: 1, kind: 'book' });
  await store.addRecord({ title: 'Filosofi Teras', author: 'Henry', classification: '158.1', copies: 1, kind: 'book' });
  const { revision } = await store.circulationSnapshot();
  const member = await store.createMember({ code: 'AG-777', name: 'Nama Rahasia' }, revision);
  await store.checkout({ loanId: randomUUID(), memberId: member.id, recordId: book.id, copyNumber: 1, copyVersion: 0 }, revision);

  const katalog = await (await app.request('/katalog')).text();
  const detailHref = katalog.match(/href="(\/katalog\/[A-Za-z0-9_-]{22})" aria-label="Detail Bumi/)?.[1];
  expect(detailHref).toBeTruthy();
  // Public identifier must not expose the record id behind staff copy codes.
  expect(katalog).not.toContain(book.id);
  const landing = await (await app.request('/')).text();
  expect(landing).toContain(`href="${detailHref}"`);
  expect(landing).not.toContain(book.id);
  expect((await app.request(`/katalog/${book.id}`)).status).toBe(404);

  const detail = await app.request(detailHref);
  expect(detail.status).toBe(200);
  const html = await detail.text();
  expect(html).toContain('Bumi &lt;Manusia&gt;');
  expect(html).toContain('Sastra (800)');
  expect(html).toContain('href="https://example.org/bumi.pdf" target="_blank" rel="noopener noreferrer"');
  expect(html).toContain('Pramoedya (1980). Bumi &lt;Manusia&gt;. Hasta Mitra. ISBN 9789799731235.');
  expect(html).not.toContain(related.id);
  expect(html).toMatch(/href="\/katalog\/[A-Za-z0-9_-]{22}"/);
  expect(html).not.toContain('Filosofi Teras');
  expect(html).not.toContain('Nama Rahasia');
  expect(html).not.toContain('AG-777');
  // 3 total, 2 available, 1 on loan
  expect(html).toContain('<div class="num">3</div><div class="lbl">Total eksemplar</div>');
  expect(html).toContain('<div class="num">2</div><div class="lbl">Tersedia</div>');
  expect(html).toContain('<div class="num">1</div><div class="lbl">Sedang dipinjam</div>');
}));

test('detail 404s unknown and demo records publicly, staff may open demo', () => fixture(async (app, store, cookie) => {
  expect((await app.request('/katalog/tidak-ada')).status).toBe(404);
  const records = await store.listRecords();
  const demo = records.find(r => r.kind !== 'book') || records[0];
  expect((await app.request(`/katalog/${demo.id}`)).status).toBe(404);
  if (demo.kind !== 'book') {
    const staffCatalog = await (await app.request('/katalog', { headers: { cookie } })).text();
    const demoHref = staffCatalog.match(/href="(\/katalog\/[A-Za-z0-9_-]{22})" aria-label="Detail Contoh/)?.[1];
    expect(demoHref).toBeTruthy();
    expect((await app.request(demoHref)).status).toBe(404);
    expect((await app.request(demoHref, { headers: { cookie } })).status).toBe(200);
  }
}));

test('legacy bad documentUrl is never rendered as href', () => fixture(async (app, store) => {
  const book = await store.addRecord({ title: 'Buku Lama', author: 'Penulis', copies: 1, documentUrl: 'javascript:alert(1)', kind: 'book' });
  const katalog = await (await app.request('/katalog')).text();
  const href = katalog.match(/href="(\/katalog\/[A-Za-z0-9_-]{22})"/)[1];
  const html = await (await app.request(href)).text();
  expect(html).not.toContain('javascript:');
  expect(html).not.toContain('Baca dokumen');
}));

test('records API stores documentUrl and rejects bad URL', () => fixture(async (app, store, cookie) => {
  const json = body => ({ method: 'POST', headers: { cookie, 'content-type': 'application/json', 'x-pustakaku-client': '1' }, body: JSON.stringify(body) });
  const ok = await app.request('/api/records', json({ title: 'Buku PDF', author: 'Penulis', publisher: 'P', year: 2024, classification: '500', copies: 2, documentUrl: 'https://example.org/x.pdf' }));
  expect(ok.status).toBe(201);
  const created = await ok.json();
  expect(created.documentUrl).toBe('https://example.org/x.pdf');
  expect(created.copies).toBe(2);
  const bad = await app.request('/api/records', json({ title: 'Buku Jahat', author: 'Penulis', documentUrl: 'data:text/html,hi' }));
  expect(bad.status).toBe(400);
  const magazine = await app.request('/api/records', json({ title: 'Majalah Uji', author: 'Redaksi', kind: 'Majalah' }));
  expect(magazine.status).toBe(201);
  expect((await magazine.json()).kind).toBe('Majalah');
  const reserved = await app.request('/api/records', json({ title: 'Demo Palsu', author: 'X', kind: 'demo' }));
  expect(reserved.status).toBe(400);
  // API representation round-trips: omitted year returns null and posts back.
  const noYear = await app.request('/api/records', json({ title: 'Tanpa Tahun', author: 'Penulis' }));
  expect(noYear.status).toBe(201);
  const noYearBody = await noYear.json();
  expect(noYearBody.year).toBeNull();
  const roundTrip = await app.request('/api/records', json({ ...noYearBody, title: 'Tanpa Tahun Lagi' }));
  expect(roundTrip.status).toBe(201);
}));

test('circulation scan box offers camera scan with honest fallbacks and no auto-confirm', () => fixture(async (app, store, cookie) => {
  const html = await (await app.request('/sirkulasi?mode=kembali', { headers: { cookie } })).text();
  expect(html).toContain('id="camera-scan"');
  expect(html).toContain('Scan pakai kamera');
  expect(html).toContain('BarcodeDetector');
  expect(html).toContain("'qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a'");
  expect(html).toContain('getUserMedia');
  expect(html).toContain('facingMode');
  expect(html).toContain('belum mendukung scan kamera');
  expect(html).toContain('Izin kamera ditolak');
  expect(html).toContain('butuh HTTPS');
  expect(html).toContain('action="/sirkulasi/pindai"');
  expect(html).toContain('generation');
  expect(html).toContain('camBtn.disabled = true');
  expect(html).toContain('pending.getTracks()');
  expect(html).toContain('rank(a) - rank(b)');
  expect(html).toContain('Beberapa kode terdeteksi sekaligus');
  expect(html).toContain('scanShapeOk');
  expect(html).not.toContain('Konfirmasi Pengembalian</button> <a');
  // Overlength QR must be rejected, never truncated into another code.
  expect(html).not.toContain('.slice(0, scan.maxLength');
  expect(html).toContain('scanValueOk(v, limit)');
  expect(html).toContain('terlalu panjang, tidak dipakai');
  // Emitted checksum guard must keep the digit class (template literal
  // would otherwise eat the backslash and emit /^d+$/).
  expect(html).toContain('/^\\d+$/');
  expect(html).not.toContain('/^d+$/');
  const fn = html.match(/const checksumOk = \(format, value\) => \{[\s\S]*?\n        \};/);
  expect(fn).not.toBeNull();
  const checksumOk = new Function(`${fn[0]}; return checksumOk;`)();
  expect(checksumOk('ean_13', '5901234123457')).toBe(true);
  expect(checksumOk('ean_13', '5901234123458')).toBe(false);
  expect(checksumOk('qr_code', 'AG-001')).toBe(true);
  // Multiline/control QR must be rejected: single-line input strips CR/LF
  // on assignment, which would mutate it into a different code.
  const guard = html.match(/const scanValueOk = \(value, limit\) => [^\n]+/);
  expect(guard).not.toBeNull();
  const scanValueOk = new Function(`${guard[0]}; return scanValueOk;`)();
  expect(scanValueOk('AG-001', 64)).toBe(true);
  expect(scanValueOk('AG-\n001', 64)).toBe(false);
  expect(scanValueOk('AG-\r001', 64)).toBe(false);
  expect(scanValueOk('AG-\t001', 64)).toBe(false);
  expect(scanValueOk('A'.repeat(65), 64)).toBe(false);
  // Mixed frame: only shapes the active field resolves may compete, so a
  // publisher URL QR cannot outrank the ISBN beside it.
  const shape = html.match(/const scanShapeOk = \(value, field\) =>[\s\S]*?;\n/);
  expect(shape).not.toBeNull();
  const scanShapeOk = new Function(`${shape[0]}; return scanShapeOk;`)();
  expect(scanShapeOk('AG-001', 'member')).toBe(true);
  expect(scanShapeOk('https://publisher.example/book', 'member')).toBe(false);
  expect(scanShapeOk('9786021234564', 'member')).toBe(true);
  expect(scanShapeOk('123e4567-e89b-12d3-a456-426614174000:2', 'book')).toBe(true);
  expect(scanShapeOk('9786021234564', 'book')).toBe(true);
  expect(scanShapeOk('978-602-123-456-4', 'book')).toBe(true);
  expect(scanShapeOk('https://publisher.example/book', 'book')).toBe(false);
  expect(scanShapeOk('https://publisher.example:8080', 'book')).toBe(false);
  expect(scanShapeOk('AG-001', 'book')).toBe(false);
}));
