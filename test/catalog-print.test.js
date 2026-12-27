import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { CATALOG_PAGE_SIZE, catalogSnapshot, catalogView } from '../src/catalog-ui.js';
import { copyLabelsView, memberCardsView, PRINT_CAP } from '../src/print-ui.js';
import { FileStore } from '../src/store.js';

const cfg = { libraryName: 'Pustaka Desa' };
const book = { author: 'Ayu & Budi', kind: 'book', classification: '813', shelf: 'Rak <A1>', copies: 1 };
const form = fields => ({ method: 'POST', headers: { 'x-pustakaku-client': '1' }, body: new URLSearchParams(fields) });
const link = (html, rel) => html.match(new RegExp(`rel="${rel}" href="([^"]+)"`))?.[1].replaceAll('&amp;', '&');
const printedCodes = html => [...html.matchAll(/<div class="code">([^<]+)<\/div>/g)].map(match => match[1]);

test('a 5,000-title live catalog bounds both public and staff HTML and keeps stable ordering', () => {
  const records = Array.from({ length: 5000 }, (_, i) => ({
    ...book, title: 'Judul sama', id: String(i).padStart(6, '0'),
  })).reverse();
  const items = catalogSnapshot({ records, loans: [] });
  for (const staff of [false, true]) {
    const first = catalogView(items, { page: '-1' }, staff);
    const second = catalogView(items, { page: '2' }, staff);
    expect(first).toContain('5.000 dari 5.000 judul');
    expect(first.match(/class="card book-card"/g)).toHaveLength(CATALOG_PAGE_SIZE);
    expect(Buffer.byteLength(first)).toBeLessThan(100_000);
    const ids = html => Array.from(html.matchAll(/href="\/katalog\/([^"]+)" aria-label="Detail/g), m => m[1]);
    expect(new Set([...ids(first), ...ids(second)]).size).toBe(2 * CATALOG_PAGE_SIZE);
    expect(catalogView([...items].reverse(), {}, staff)).toBe(first);
  }
});

test('catalog navigation preserves filters and shelf location, plus staff-only label selection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pk-catalog-page-'));
  try {
    const store = new FileStore(dir);
    const app = createApp(store, {});
    const credentials = { username: 'petugas', password: 'test-password' };
    await app.request('/install', form({ ...cfg, ...credentials, password2: credentials.password, profile: 'small' }));
    const login = await app.request('/login', form(credentials));
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const rows = Array.from({ length: CATALOG_PAGE_SIZE }, (_, i) => ({
      ...book, title: `Buku ${i}`, year: 2001 + i % 4, _row: i + 1,
    }));
    await store.importRecords(rows);
    const last = await store.addRecord({ ...book, title: 'Awal', year: 1999, copies: 601, copyCodes: ['E001', 'E002'] });
    await store.addRecord({ ...book, title: 'Referensi', year: 1998, copyStatus: { 1: 'referensi' } });
    const filters = { q: book.author, kind: 'book', kategori: '813', kelas: '8', sort: 'terbaru', tersedia: '1' };
    const first = await (await app.request('/katalog?' + new URLSearchParams({ ...filters, imported: '2' }))).text();
    const next = link(first, 'next');
    expect(Object.fromEntries(new URL(next, 'https://example.org').searchParams)).toEqual({ ...filters, page: '2' });
    const second = await (await app.request(next)).text();
    expect(second).toContain('Detail Awal');
    expect(second).not.toContain('Detail Referensi');
    expect(second).toContain('Rak &lt;A1&gt;');
    expect(second).not.toContain(last.id);
    expect(second).not.toContain('E001');
    expect(link(second, 'prev')).toContain('page=1');
    const detailUrl = second.match(/href="([^"]+)" aria-label="Detail Awal"/)[1];
    const detail = await (await app.request(detailUrl)).text();
    expect(detail).toContain('Rak &lt;A1&gt;');
    expect(detail).not.toContain('E001');
    const print = path => app.request(path, { headers: { cookie } }).then(response => response.text());
    const path = '/cetak/label?q=Awal';
    const end = await print(path + '&page=999999');
    expect(printedCodes(end)).toEqual([`${last.id}:601`]);
    expect(link(end, 'prev')).toContain('q=Awal&');
    expect(printedCodes(await print('/cetak/label?q=e002'))).toEqual(['E002']);
    expect(printedCodes(await print(`/cetak/label?q=${last.id}:2`))).toEqual(['E002']);
    expect(printedCodes(await print(`/cetak/label?q=${last.id}:601`))).toEqual([`${last.id}:601`]);
    expect((await app.request('/cetak/label?q=e002')).status).toBe(302);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('print batches span titles, resume within a title and reach the last of 601 cards', () => {
  const records = [
    { ...book, title: 'Buku B', id: 'b', copies: 2 },
    { ...book, title: 'Buku A', id: 'a', copies: PRINT_CAP - 1 },
  ];
  const first = printedCodes(copyLabelsView(cfg, records));
  expect(first).toHaveLength(PRINT_CAP);
  expect(first.at(-1)).toBe('b:1');
  expect(printedCodes(copyLabelsView(cfg, records, { page: '2' }))).toEqual(['b:2']);
  const members = Array.from({ length: 601 }, (_, i) => ({ name: 'Sari', code: `AG-${String(i + 1).padStart(3, '0')}` })).reverse();
  const end = memberCardsView(cfg, members, { page: '11', q: 'sari' });
  expect(printedCodes(end)).toEqual(['AG-601']);
  expect(link(end, 'prev')).toContain('q=sari&page=10');
  expect(printedCodes(memberCardsView(cfg, members, { q: 'ag-601' }))).toEqual(['AG-601']);
  expect(memberCardsView(cfg, members, { q: 'Nisa' })).toContain('Tidak ada hasil');
});
