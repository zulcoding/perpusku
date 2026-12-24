import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { FileStore } from '../src/store.js';
import { code128Bars, code128Svg, code128Values } from '../src/code128.js';
import { copyLabelsView, memberCardsView, PRINT_CAP } from '../src/print-ui.js';

const credentials = { username: 'petugas', password: 'test-password' };
const form = fields => ({ method: 'POST', headers: { 'x-pustakaku-client': '1' }, body: new URLSearchParams(fields) });

async function fixture(run) {
  const dir = await mkdtemp(join(tmpdir(), 'pk-label-'));
  const store = new FileStore(dir);
  const app = createApp(store, {});
  try {
    expect((await app.request('/install', form({ ...credentials, password2: credentials.password, profile: 'small', libraryName: 'Perpustakaan Uji' }))).status).toBe(302);
    const login = await app.request('/login', form(credentials));
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    await run(app, store, cookie);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('code128 values carry start B, data, mod-103 checksum, stop', () => {
  expect(code128Values('A')).toEqual([104, 33, 34, 106]);
  expect(code128Values('AG-001')).toEqual([104, 33, 39, 13, 16, 16, 17, 88, 106]);
  const copy = '123e4567-e89b-12d3-a456-426614174000:2';
  const values = code128Values(copy);
  expect(values[0]).toBe(104);
  expect(values.at(-1)).toBe(106);
  const data = values.slice(1, -2);
  expect(values.at(-2)).toBe((104 + data.reduce((s, v, i) => s + v * (i + 1), 0)) % 103);
  expect(() => code128Values('')).toThrow();
  expect(() => code128Values('kode-é')).toThrow();
  expect(() => code128Values('a\nb')).toThrow();
});

test('code128 bars have quiet zones and module count matches symbols', () => {
  const { bars, modules } = code128Bars('AG-001');
  // 10 quiet + 8 symbols * 11 + stop 13 + 10 quiet
  expect(modules).toBe(10 + 8 * 11 + 13 + 10);
  expect(bars[0].x).toBe(10);
  expect(bars.every(bar => bar.width >= 1 && bar.width <= 4)).toBe(true);
  const evil = code128Svg('AG-001', { label: 'x" onload="alert(1)' });
  expect(evil).not.toContain('onload="alert');
  expect(evil).toContain('&quot;');
  const svg = code128Svg('AG-001', { label: 'Barcode AG-001' });
  expect(svg).toContain('<svg class="barcode"');
  expect(svg).toContain('aria-label="Barcode AG-001"');
  expect(svg).toContain('fill="#fff"');
});

test('print views cap the sheet and say so', () => {
  const records = [{ id: 'r1', title: 'Banyak', author: 'A', kind: 'book', copies: PRINT_CAP + 5 }];
  const html = copyLabelsView({ libraryName: 'Perpus Uji' }, records);
  expect(html).toContain(`Ditampilkan ${PRINT_CAP} dari ${PRINT_CAP + 5}`);
  expect((html.match(/print-label/g) || []).length).toBeGreaterThanOrEqual(PRINT_CAP);
  const members = Array.from({ length: PRINT_CAP + 1 }, (_, i) => ({ name: `Anggota ${i}`, code: `AG-${i}` }));
  expect(memberCardsView({ libraryName: 'Perpus Uji' }, members)).toContain(`Ditampilkan ${PRINT_CAP} dari ${PRINT_CAP + 1}`);
  expect(copyLabelsView({ libraryName: 'X' }, [])).toContain('Belum ada eksemplar');
  const legacyDemo = [{ id: 'd1', title: 'Contoh Buku Demo', author: 'Tim Perpustakaan', kind: 'book', copies: 3 }];
  expect(copyLabelsView({ libraryName: 'X' }, legacyDemo)).toContain('Belum ada eksemplar');
  const weird = memberCardsView({ libraryName: 'X' }, [{ name: 'Éclair', code: 'AG-é' }]);
  expect(weird).toContain('Barcode tidak dapat dibuat');
  expect(weird).toContain('AG-é');
  expect(memberCardsView({ libraryName: 'X' }, [])).toContain('Belum ada anggota');
});

test('staff print pages render labels and cards; public gets redirected', () => fixture(async (app, store, cookie) => {
  const book = await store.addRecord({ title: 'Bumi <Manusia>', author: 'Pramoedya', classification: '813', copies: 2, kind: 'book' });
  await store.addRecord({ title: 'Majalah Uji', author: 'Redaksi', copies: 1, kind: 'Majalah' });
  const snapshot = await store.circulationSnapshot();
  await store.createMember({ code: 'AG-001', name: 'Dewi <Lestari>' }, snapshot.revision);

  for (const path of ['/cetak/label', '/cetak/kartu-anggota']) {
    const anon = await app.request(path);
    expect(anon.status).toBe(302);
    expect(anon.headers.get('location')).toContain('/login');
  }

  const labels = await (await app.request('/cetak/label', { headers: { cookie } })).text();
  expect(labels).toContain('Bumi &lt;Manusia&gt;');
  expect(labels).toContain(`${book.id}:1`);
  expect(labels).toContain(`${book.id}:2`);
  expect(labels).not.toContain('Majalah Uji');
  expect(labels).toContain('class="barcode"');
  expect(labels).toContain('@media print');

  const cards = await (await app.request('/cetak/kartu-anggota', { headers: { cookie } })).text();
  expect(cards).toContain('Dewi &lt;Lestari&gt;');
  expect(cards).toContain('AG-001');
  expect(cards).toContain('Kartu Anggota');

  const katalogStaff = await (await app.request('/katalog', { headers: { cookie } })).text();
  expect(katalogStaff).toContain('href="/cetak/label"');
  const anggota = await (await app.request('/anggota', { headers: { cookie } })).text();
  expect(anggota).toContain('href="/cetak/kartu-anggota"');
  const katalogPublic = await (await app.request('/katalog')).text();
  expect(katalogPublic).not.toContain('/cetak/');
  expect(katalogPublic).not.toContain(`${book.id}:1`);
}));
