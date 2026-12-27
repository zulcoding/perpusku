import { expect, jest, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { assertRecordEdit, availableCopies, unavailableCopies } from '../src/circulation.js';
import { makeStore, FileStore, MySqlStore } from '../src/store.js';

const installFields = { libraryName: 'Perpus <Sahabat>', profile: 'school', address: 'Jl. Buku', hours: '08.00–16.00 WIB', adminName: 'Admin Pribadi', adminEmail: 'pribadi@example.id', username: 'admin', password: 'password123', password2: 'password123' };
const form = fields => ({ method: 'POST', headers: { origin: 'http://localhost' }, body: new URLSearchParams(fields) });
const json = data => ({ method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: JSON.stringify(data) });
const field = (html, name) => {
  const match = html.match(new RegExp(`name="${name}" value="([^"]+)"`));
  expect(match, `missing form field ${name}`).not.toBeNull();
  return match[1];
};
const withFile = async fn => {
  const dir = await mkdtemp(join(tmpdir(), 'pustakaku-circ-'));
  try { await fn(new FileStore(dir)); } finally { await rm(dir, { force: true, recursive: true }); }
};
async function setup(store) {
  const app = createApp(store, {});
  expect((await app.request('/install', form(installFields))).status).toBe(302);
  const login = await app.request('/login', form(installFields));
  expect(login.status).toBe(302);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const request = (path, opts = {}) => app.request(path, { ...opts, headers: { ...opts.headers, cookie } });
  return { app, cookie, request };
}
async function addMember(request, code = 'AG-001', name = 'Dewi <Pemustaka>') {
  const csrf = field(await (await request('/anggota')).text(), 'csrf');
  const response = await request('/anggota', form({ csrf, code, name }));
  expect(response.status).toBe(303);
  return await (await request(response.headers.get('location'))).text();
}
async function scan(request, data) {
  const csrf = field(await (await request(`/sirkulasi?mode=${data.mode}`)).text(), 'csrf');
  return request('/sirkulasi/pindai', form({ ...data, csrf }));
}
async function preview(request, data, text) {
  const response = await scan(request, data);
  expect(response.status).toBe(200);
  const html = await response.text();
  expect(html).toContain(text);
  return field(html, 'preview');
}
const commit = (request, token) => request('/sirkulasi', form({ preview: token }));
const loanToken = (request, book, member = 'AG-001') => preview(request, { mode: 'pinjam', member, book }, 'Konfirmasi Peminjaman');
const returnToken = (request, book) => preview(request, { mode: 'kembali', book }, 'Konfirmasi Pengembalian');
const backup = async request => (await request('/api/backup')).json();
const addLoanBook = store => store.addRecord({ title: 'Buku Sirkulasi', author: 'Penulis', kind: 'book' });

test('checkout rejects unavailable copies at scan and rechecks status at confirmation', () => withFile(async store => {
  const { request } = await setup(store);
  await addMember(request);
  const record = await addLoanBook(store);
  const code = `${record.id}:1`;
  const beforeEdit = await loanToken(request, code);
  for (const status of ['rusak', 'hilang', 'referensi']) {
    await store.updateRecord(record.id, { title: record.title, author: record.author, copies: 1, copyStatus: { 1: status } });
    const response = await scan(request, { mode: 'pinjam', member: 'AG-001', book: code });
    expect(response.status).toBe(409);
    const html = await response.text();
    expect(html).toContain(`berstatus ${status}`);
    expect(html).not.toContain('name="preview"');
  }
  expect((await commit(request, beforeEdit)).status).toBe(409);
  expect((await store.circulationSnapshot()).loans).toHaveLength(0);
}));

test('availability counts each unavailable copy once', () => {
  const record = { copies: 100000, copyStatus: '{"1":"rusak","2":"hilang","100000":"referensi","4":"unknown"}' };
  expect(availableCopies(record, [1, 3, 3, 0, 100001])).toBe(99996);
  expect(unavailableCopies(record)).toBe(3);
  expect(availableCopies({ copies: 100000 })).toBe(100000);
});

test('copy counts may change without dropping or reassigning registered codes', () => {
  const assigned = { copies: 3, copyCodes: ['E001', 'E002'] };
  expect(() => assertRecordEdit(assigned, { copies: 1 }, [])).toThrow('kode eksemplar sudah terdaftar');
  expect(() => assertRecordEdit(assigned, { copyCodes: ['E002', 'E001'] }, [])).toThrow('tidak dapat diubah');
  expect(() => assertRecordEdit(assigned, { copies: 2 }, [])).not.toThrow();
});

test('public pages expose aggregate data but keep staff pages and copy codes protected', () => withFile(async store => {
  const before = createApp(store, {});
  expect((await before.request('/')).headers.get('location')).toBe('/install');
  expect((await before.request('/katalog')).headers.get('location')).toBe('/install');
  const { app, request } = await setup(store);
  await addMember(request);
  const book = await addLoanBook(store);
  for (const cookie of ['', 'session=invalid.signature', 'session=%Q1']) {
    const response = await app.request('/', { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const html = await response.text();
    for (const label of ['Perpus &lt;Sahabat&gt;', 'Sekolah', 'Jl. Buku', '08.00–16.00 WIB', 'Ganti mode terang atau gelap', 'href="/login"']) expect(html).toContain(label);
    for (const label of ['<h1>Ringkasan', 'Admin Pribadi', 'pribadi@example.id', 'Dewi &lt;Pemustaka&gt;', 'AG-001', `${book.id}:1`]) expect(html).not.toContain(label);
    const catalog = await app.request('/katalog?import=1&imported=50', { headers: { cookie } });
    expect(catalog.status).toBe(200);
    expect(catalog.headers.get('cache-control')).toBe('no-store');
    const publicHtml = await catalog.text();
    expect(publicHtml).toContain('>Buku Sirkulasi</a></h3>');
    for (const label of ['Tambah Koleksi', 'Impor selesai', '/api/books/', '/api/records', 'Kode eksemplar', `${book.id}:1`, 'AG-001', 'Dewi &lt;Pemustaka&gt;']) expect(publicHtml).not.toContain(label);
  }
  for (const path of ['/anggota', '/sirkulasi', '/laporan', '/pengaturan']) expect((await app.request(path)).headers.get('location')).toBe('/login');
  for (const path of ['/anggota', '/sirkulasi/pindai', '/sirkulasi']) {
    expect((await app.request(path, form({}))).headers.get('location')).toBe('/login');
    expect((await request(path, form({}))).status).toBe(403);
  }
  expect(await (await request('/')).text()).toContain('<h1>Ringkasan</h1>');
  const staffCatalog = await (await request('/katalog?import=1')).text();
  for (const label of ['Tambah Koleksi', 'action="/api/records"', 'action="/api/books/import?redirect=1"', 'action="/api/books/seed?redirect=1"', `${book.id}:1`]) expect(staffCatalog).toContain(label);
  expect((await store.circulationSnapshot()).members).toHaveLength(1);
}));

const cardsIn = html => [...html.matchAll(/<article class="card book-card">.*?<\/article>/gs)].map(m => m[0]);
const titlesIn = html => cardsIn(html).map(card => card.match(/<h3>(?:<a[^>]*>)?(.*?)<\/(?:a><\/)?h3>/s)[1]);
const statsIn = html => Object.fromEntries([...html.matchAll(/<div class="num">([^<]+)<\/div><div class="lbl">([^<]+)<\/div>/g)].map(([, value, label]) => [label, value]));

test('a fresh install has no public collection and a non-loanable example for staff', () => withFile(async store => {
  const { app, request } = await setup(store);
  const [demo] = await store.listRecords();
  expect(demo).toMatchObject({ title: 'Contoh Buku Demo', author: 'Tim Perpustakaan', kind: 'demo' });
  const landing = await (await app.request('/')).text();
  expect(statsIn(landing)).toEqual({ 'Total Judul': '0', 'Total Eksemplar': '0', Anggota: '0', 'Eksemplar Tersedia': '0' });
  expect(landing).toContain('Belum ada koleksi untuk ditampilkan.');
  const catalog = await (await app.request('/katalog')).text();
  expect(catalog).toContain('0 dari 0 judul');
  expect(catalog).toContain('Belum ada koleksi.');
  expect(catalog).not.toContain('<option value="demo"');
  for (const html of [landing, catalog]) {
    expect(cardsIn(html)).toEqual([]);
    expect(html).not.toContain(demo.title);
    expect(html).not.toContain('>Tersedia</span>');
  }
  expect(statsIn(await (await request('/')).text())['Total Koleksi']).toBe('0');
  const staff = await (await request('/katalog?kind=demo')).text();
  expect(titlesIn(staff)).toEqual([demo.title]);
  expect(cardsIn(staff)[0]).toContain('>Data contoh</span>');
  expect(cardsIn(staff)[0]).toContain('>Tidak dipinjamkan</span>');
  expect(staff).not.toContain(`${demo.id}:1`);
  await addMember(request);
  expect((await scan(request, { mode: 'pinjam', member: 'AG-001', book: `${demo.id}:1` })).status).toBe(404);
}));

test('legacy installer book is private and cannot be checked out, but old loans can be returned', () => withFile(async store => {
  const { app, request } = await setup(store);
  await addMember(request);
  const data = (await backup(request)).data;
  const [demo] = data.records;
  demo.kind = 'book';
  demo.classification = 'Kategori Demo';
  const active = { id: randomUUID(), memberId: data.members[0].id, recordId: demo.id, copyNumber: 1, loanedAt: '2025-12-10T17:30:00.000Z', dueAt: '2025-12-24T17:30:00.000Z', returnedAt: null };
  data.loans.push(active);
  expect((await request('/api/restore', json(data))).status).toBe(200);
  const real = await store.addRecord({ title: 'Buku Nyata', author: demo.author, kind: 'book' });
  const landing = await (await app.request('/')).text();
  expect(statsIn(landing)).toEqual({ 'Total Judul': '1', 'Total Eksemplar': '1', Anggota: '1', 'Eksemplar Tersedia': '1' });
  expect(titlesIn(landing)).toEqual([real.title]);
  const catalog = await (await app.request('/katalog')).text();
  expect(titlesIn(catalog)).toEqual([real.title]);
  expect(catalog).toContain('1 dari 1 judul');
  expect(catalog).not.toContain('Kategori Demo');
  expect(await (await app.request('/katalog?q=Contoh')).text()).toContain('0 dari 1 judul');
  expect(statsIn(await (await request('/')).text())['Total Koleksi']).toBe('1');
  const staff = await (await request('/katalog?kind=demo')).text();
  expect(titlesIn(staff)).toEqual([demo.title]);
  expect(cardsIn(staff)[0]).toContain('>Data contoh</span>');
  expect(cardsIn(staff)[0]).toContain('>Tidak dipinjamkan</span>');
  expect(staff).not.toContain(`${demo.id}:1`);
  expect((await commit(request, await returnToken(request, `${demo.id}:1`))).status).toBe(303);
  expect((await scan(request, { mode: 'pinjam', member: 'AG-001', book: `${demo.id}:1` })).status).toBe(404);
  const { revision } = await store.circulationSnapshot();
  await expect(store.checkout({ loanId: randomUUID(), memberId: active.memberId, recordId: demo.id, copyNumber: 1, copyVersion: 1 }, revision)).rejects.toMatchObject({ status: 404 });
  expect((await store.circulationSnapshot()).loans).toEqual([{ ...active, returnedAt: expect.any(String) }]);
  expect(statsIn(await (await app.request('/')).text())['Eksemplar Tersedia']).toBe('1');
}));

test('public landing totals and catalog filters reflect copies, active loans, and returns', () => withFile(async store => {
  const { app, request } = await setup(store);
  await addMember(request);
  const z = await store.addRecord({ title: 'Zebra Alam', author: 'Rara', kind: 'book', classification: 'Sains', year: 2024, copies: 2 });
  const a = await store.addRecord({ title: 'Atlas Alam', author: 'Rara', kind: 'book', classification: 'Sains', year: 2018 });
  await store.addRecord({ title: 'Buletin Alam', author: 'Redaksi', kind: 'Majalah', classification: 'Berita & <Lokal>', year: 2025 });
  for (const record of [z, a]) expect((await commit(request, await loanToken(request, `${record.id}:1`))).status).toBe(303);
  const publicPage = async path => {
    const response = await app.request(path);
    expect(response.status).toBe(200);
    return response.text();
  };
  const landing = await publicPage('/');
  expect(statsIn(landing)).toEqual({ 'Total Judul': '3', 'Total Eksemplar': '4', Anggota: '1', 'Eksemplar Tersedia': '1' });
  expect(landing).not.toMatch(/1\.240|12\.400/);
  expect(landing).toContain('name="viewport" content="width=device-width,initial-scale=1"');
  expect(landing).toContain('<a href="/katalog">Katalog</a>');
  expect(landing).toContain('<a href="/" aria-current="page">Beranda</a>');
  expect(landing).toMatch(/class="cover tone-\d" href="\/katalog\/[^"]+" aria-label="Detail [^"]*">ZA<\/a>/);
  expect(titlesIn(landing)).toEqual(['Buletin Alam', 'Zebra Alam', 'Atlas Alam']);
  const catalog = await publicPage('/katalog');
  expect(catalog).toContain('3 dari 3 judul');
  expect(titlesIn(catalog)).toEqual(['Atlas Alam', 'Buletin Alam', 'Zebra Alam']);
  expect(cardsIn(catalog)[0]).toContain('>Dipinjam</span>');
  expect(cardsIn(catalog)[1]).toContain('>Tidak dipinjamkan</span>');
  expect(cardsIn(catalog)[2]).toContain('>Tersedia</span>');
  expect(titlesIn(await publicPage('/katalog?sort=terbaru'))).toEqual(titlesIn(landing));
  expect(titlesIn(await publicPage(`/katalog?kind=Majalah&kategori=${encodeURIComponent('Berita & <Lokal>')}`))).toEqual(['Buletin Alam']);
  const combined = '/katalog?q=ALAM&kind=book&kategori=Sains&sort=terbaru&tersedia=1';
  const filtered = await publicPage(combined);
  expect(titlesIn(filtered)).toEqual(['Zebra Alam']);
  expect(filtered).toContain('1 dari 3 judul');
  expect(filtered).toContain('value="Sains" selected');
  expect(filtered).toContain('value="1" checked');
  expect((await publicPage('/katalog?kind=Majalah&tersedia=1'))).toContain('0 dari 3 judul');
  expect((await publicPage(`/katalog?q=${encodeURIComponent('<script>')}`))).toContain('value="&lt;script&gt;"');

  expect((await commit(request, await returnToken(request, `${a.id}:1`))).status).toBe(303);
  expect(statsIn(await publicPage('/'))['Eksemplar Tersedia']).toBe('2');
  expect(titlesIn(await publicPage(combined))).toEqual(['Zebra Alam', 'Atlas Alam']);
}));

test('catalog ISBN search ignores separators without changing text matching', () => withFile(async store => {
  const { app } = await setup(store);
  await store.addRecord({ title: 'Arsitektur Tropis', author: 'Penulis', kind: 'book', isbn: '9786231234568' });
  await store.addRecord({ title: 'Katalog Lama', author: 'Penulis', kind: 'book', isbn: '0-8044-2957-X' });
  await store.addRecord({ title: 'A-123', author: 'Penulis', kind: 'book' });
  await store.addRecord({ title: '9786231234568', author: 'Penulis', kind: 'book' });
  const search = async q => titlesIn(await (await app.request(`/katalog?q=${encodeURIComponent(q)}`)).text());
  expect(await search('978-623-123456-8')).toEqual(['Arsitektur Tropis']);
  expect(await search('080442957x')).toEqual(['Katalog Lama']);
  expect(await search('  arsitektur TROPIS ')).toEqual(['Arsitektur Tropis']);
  expect(await search('a-123')).toEqual(['A-123']);
  expect(await search('a123')).toEqual([]);
}));

test('staff overview and reports use WIB and overdue filter preserves return confirmation', () => withFile(async store => {
  const { request } = await setup(store);
  await addMember(request);
  const data = (await backup(request)).data;
  const memberId = data.members[0].id;
  const overdueBook = { id: randomUUID(), title: 'Tenggat Lama', author: 'A', kind: 'book', copies: 2 };
  const currentBook = { ...overdueBook, id: randomUUID(), title: 'Tenggat Baru' };
  const overdue = { id: randomUUID(), memberId, recordId: overdueBook.id, copyNumber: 2, loanedAt: '2025-12-10T17:30:00.000Z', dueAt: '2025-12-24T17:30:00.000Z', returnedAt: null };
  const current = { id: randomUUID(), memberId, recordId: currentBook.id, copyNumber: 1, loanedAt: '2026-01-02T17:20:00.000Z', dueAt: '2026-01-16T17:20:00.000Z', returnedAt: null };
  const returned = { ...overdue, id: randomUUID(), copyNumber: 1, returnedAt: '2025-12-26T02:00:00.000Z' };
  data.records.push(overdueBook, currentBook);
  data.loans.push(overdue, current, returned);
  expect((await request('/api/restore', json(data))).status).toBe(200);
  jest.useFakeTimers({ now: new Date('2026-01-02T18:15:00.000Z') });
  try {
    const dashboard = await (await request('/')).text();
    expect(statsIn(dashboard)).toEqual({ 'Total Koleksi': '2', 'Anggota Terdaftar': '1', 'Peminjaman Hari Ini': '1', Terlambat: '1' });
    expect(dashboard).toContain('3 Jan 2026 WIB');
    expect(dashboard).toContain('Jatuh tempo 25 Des 2025 WIB');
    expect(dashboard).toContain('Denda belum tersedia');
    expect(dashboard).not.toContain('Rp ');
    const report = await (await request('/laporan')).text();
    expect(statsIn(report)).toEqual({ 'Total Peminjaman': '3', Dikembalikan: '1', 'Pinjaman Aktif': '2', Terlambat: '1' });
    expect(report).toContain('<h2 class="print-only">Perpus &lt;Sahabat&gt;</h2>');
    expect(report).toContain('@media screen{.print-only{display:none}}');
    expect(report).toContain('Tenggat Lama');
    expect(report).not.toContain('Tenggat Baru');

    const filtered = await (await request('/sirkulasi?filter=terlambat')).text();
    expect(filtered).toContain('Pinjaman Terlambat</h3>');
    expect(filtered).toContain(`<strong>Tenggat Lama</strong><small class="row-meta mono">${overdueBook.id}:2</small>`);
    expect(filtered).not.toContain(`${overdueBook.id}:1`);
    expect(filtered).not.toContain('Tenggat Baru');
    const returnPath = `/sirkulasi?mode=kembali&pinjaman=${overdue.id}`;
    expect(filtered).toContain(`href="${returnPath.replace('&', '&amp;')}#konfirmasi">Kembalikan`);
    const previewPage = await request(returnPath);
    expect(previewPage.status).toBe(200);
    const previewHtml = await previewPage.text();
    expect(previewHtml).toContain('Konfirmasi Pengembalian');
    expect(previewHtml).toContain(`<p class="mono scan-code">${overdueBook.id}:2</p>`);
    const token = field(previewHtml, 'preview');
    expect((await store.circulationSnapshot()).loans).toEqual(data.loans);
    expect((await commit(request, token)).status).toBe(303);
    expect(await (await request('/sirkulasi?filter=terlambat')).text()).toContain('Tidak ada pinjaman terlambat.');
    expect((await commit(request, await loanToken(request, `${overdueBook.id}:2`))).status).toBe(303);
    expect((await request(returnPath)).status).toBe(404);
    expect((await commit(request, token)).status).toBe(409);
    expect((await store.circulationSnapshot()).loans.filter(l => l.recordId === overdueBook.id && l.returnedAt === null)).toHaveLength(1);
  } finally { jest.useRealTimers(); }
}));

async function runDeskFlow(store, reopen) {
  const { request, cookie } = await setup(store);
  expect(await (await request('/anggota')).text()).toContain('Belum ada anggota terdaftar.');
  expect(await addMember(request, ' ag-001 ')).toContain('Dewi &lt;Pemustaka&gt;');
  await addMember(request, 'AG-002', 'Budi');
  const csrf = field(await (await request('/anggota')).text(), 'csrf');
  expect((await request('/anggota', form({ csrf, code: 'ag-001', name: 'Orang Lain' }))).status).toBe(409);
  expect((await request('/anggota', form({ csrf, code: 'bad card', name: 'Invalid' }))).status).toBe(400);
  const filtered = await (await request('/anggota?q=pEMUSTAKA')).text();
  expect(filtered).toContain('Dewi &lt;Pemustaka&gt;');
  expect(filtered).not.toContain('Budi');
  expect((await scan(request, { mode: 'pinjam', member: 'AG-00' })).status).toBe(404);
  const selected = await scan(request, { mode: 'pinjam', member: 'ag-001' });
  expect(selected.status).toBe(303);
  expect(selected.headers.get('location')).toBe('/sirkulasi?mode=pinjam&member=AG-001');
  expect(await (await request(selected.headers.get('location'))).text()).toContain('Pindai Barcode Buku');

  const imported = await request('/api/books/import', json([
    { judul: 'Satu <Buku>', pengarang: 'Penulis', isbn: '9786021234563' },
    { judul: 'Dua Buku', pengarang: 'Penulis', isbn: '9786231234568', eksemplar: 2 }
  ]));
  expect(await imported.json()).toMatchObject({ inserted: 2 });
  const { records } = await store.circulationSnapshot();
  const one = records.find(r => r.title === 'Satu <Buku>');
  const two = records.find(r => r.title === 'Dua Buku');
  const secondCode = `${two.id}:2`;
  for (const [book, status] of [['9786231234568', 409], [`${two.id}:3`, 404], [`${two.id}:01`, 404], ['not-found', 404]]) {
    expect((await scan(request, { mode: 'pinjam', member: 'AG-001', book })).status).toBe(status);
  }
  expect((await scan(request, { mode: 'kembali', book: secondCode })).status).toBe(409);
  expect((await scan(request, { mode: 'pinjam', member: 'AG-404', book: secondCode })).status).toBe(404);
  const isbnToken = await loanToken(request, ' 978-602-123456-3 ');
  expect((await store.circulationSnapshot()).loans).toEqual([]);
  const tampered = `${isbnToken[0] === 'A' ? 'B' : 'A'}${isbnToken.slice(1)}`;
  expect((await commit(request, tampered)).status).toBe(403);
  const loaned = await commit(request, isbnToken);
  expect(loaned.status).toBe(303);
  expect(await (await request(loaned.headers.get('location'))).text()).toContain('Peminjaman tercatat.');
  const tokenA = await loanToken(request, secondCode);
  const tokenB = await loanToken(request, secondCode, 'AG-002');
  expect((await commit(request, tokenA)).status).toBe(303);
  expect((await commit(request, tokenB)).status).toBe(409);
  expect((await scan(request, { mode: 'pinjam', member: 'AG-002', book: secondCode })).status).toBe(409);

  const restored = createApp(reopen(), {});
  const reloadedRequest = (path, opts = {}) => restored.request(path, { ...opts, headers: { ...opts.headers, cookie } });
  const history = await (await reloadedRequest('/sirkulasi?member=AG-001')).text();
  expect(history).toContain('Satu &lt;Buku&gt;');
  expect(history).toContain(secondCode);
  const beforeReturn = await backup(reloadedRequest);
  expect(beforeReturn.data.loans).toHaveLength(2);
  const loan = beforeReturn.data.loans.find(l => l.recordId === one.id);
  expect(loan).toMatchObject({ recordId: one.id, copyNumber: 1, returnedAt: null });
  expect(Date.parse(loan.dueAt) - Date.parse(loan.loanedAt)).toBe(14 * 86_400_000);
  expect(await (await reloadedRequest('/katalog?q=Dua')).text()).toContain('1 dari 2 tersedia');
  const oldReturnToken = await returnToken(reloadedRequest, secondCode);
  expect((await backup(reloadedRequest)).data.loans).toEqual(beforeReturn.data.loans);
  const returned = await commit(reloadedRequest, oldReturnToken);
  expect(returned.status).toBe(303);
  expect(await (await reloadedRequest(returned.headers.get('location'))).text()).toContain('Pengembalian tercatat.');
  expect(await (await reloadedRequest('/katalog?q=Dua')).text()).toContain('2 dari 2 tersedia');
  expect((await commit(reloadedRequest, tokenA)).status).toBe(409);
  expect((await commit(reloadedRequest, tokenB)).status).toBe(409);
  expect((await commit(reloadedRequest, await loanToken(reloadedRequest, secondCode, 'AG-002'))).status).toBe(303);
  expect((await commit(reloadedRequest, oldReturnToken)).status).toBe(409);
  const after = await backup(reloadedRequest);
  expect(after.data.loans).toHaveLength(3);
  expect(after.data.loans.filter(l => l.recordId === two.id && l.returnedAt === null)).toEqual([expect.objectContaining({ memberId: after.data.members.find(m => m.code === 'AG-002').id })]);
  return { request: reloadedRequest, cookie };
}

test('scan → preview → confirm persists checkout and return for exact copies and members', () => withFile(async store => {
  await runDeskFlow(store, () => new FileStore(store.dir));
}));

test('active loan title and copy stay visible apart from the 20 most recent returns', () => withFile(async store => {
  const { request } = await setup(store);
  await addMember(request);
  const borrowed = await store.addRecord({ title: 'Buku Masih Dipinjam', author: 'Penulis', kind: 'book', copies: 2 });
  const returned = await addLoanBook(store);
  const data = await store.exportAll();
  const memberId = data.members[0].id;
  const borrowedCopy = `${borrowed.id}:2`;
  data.loans = [
    { id: randomUUID(), memberId, recordId: borrowed.id, copyNumber: 2, loanedAt: '2026-01-01T00:00:00.000Z', dueAt: '2026-01-15T00:00:00.000Z', returnedAt: null },
    ...Array.from({ length: 21 }, (_, i) => ({
      id: randomUUID(), memberId, recordId: returned.id, copyNumber: 1,
      loanedAt: new Date(Date.UTC(2026, 0, i + 2)).toISOString(),
      dueAt: new Date(Date.UTC(2026, 0, i + 16)).toISOString(),
      returnedAt: new Date(Date.UTC(2026, 0, i + 2, 1)).toISOString()
    }))
  ];
  await store.importAll(data, (await store.getConfigSnapshot()).gen);

  for (const path of ['/sirkulasi?mode=pinjam&member=AG-001', '/sirkulasi?mode=kembali']) {
    const response = await request(path);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html.includes('Buku Masih Dipinjam'), 'missing active loan title').toBe(true);
    expect(html.includes(borrowedCopy), 'missing active copy code').toBe(true);
    const active = html.match(/<section[^>]+aria-labelledby="active-loans-title"[^>]*>([\s\S]*?)<\/section>/)?.[1] || '';
    const history = html.match(/<section[^>]+aria-labelledby="returned-loans-title"[^>]*>([\s\S]*?)<\/section>/)?.[1] || '';
    expect(active).toContain(`<strong>Buku Masih Dipinjam</strong><small class="row-meta mono">${borrowedCopy}</small>`);
    expect(active).not.toContain(`${returned.id}:1`);
    expect(history.match(/<span class="badge">Kembali /g)).toHaveLength(20);
    expect(history).not.toContain(borrowedCopy);
  }
}));

test('circulation banners and rows pair same-name members with the correct card for each copy', () => withFile(async store => {
  const { request } = await setup(store);
  const record = await store.addRecord({ title: 'Buku Bersama', author: 'Penulis', kind: 'book', copies: 2 });
  const pairs = [[`${record.id}:1`, 'AG-001'], [`${record.id}:2`, 'AG-002']];
  for (const [, card] of pairs) await addMember(request, card);

  async function expectBanner(token, label, card) {
    const confirmed = await commit(request, token);
    expect(confirmed.status).toBe(303);
    const response = await request(confirmed.headers.get('location'));
    expect(response.status).toBe(200);
    const banner = (await response.text()).match(/<div class="[^"]*" role="status">([\s\S]*?)<\/div>/)?.[1];
    expect(banner).toContain(`<strong>${label}</strong> Buku Bersama`);
    expect(banner).toContain(`Dewi &lt;Pemustaka&gt; (<code>${card}</code>)`);
  }

  for (const [copy, card] of pairs) await expectBanner(await loanToken(request, copy, card), 'Peminjaman tercatat.', card);

  async function expectRows(path, sectionId) {
    const response = await request(path);
    expect(response.status).toBe(200);
    const html = await response.text();
    const section = html.match(new RegExp(`<section[^>]+aria-labelledby="${sectionId}"[^>]*>([\\s\\S]*?)</section>`));
    expect(section).not.toBeNull();
    const rows = section[1].match(/<tr><td>[\s\S]*?<\/tr>/g) || [];
    expect(rows).toHaveLength(pairs.length);
    for (const [copy, card] of pairs) {
      const row = rows.find(tr => tr.includes(`>${copy}</small></td>`));
      expect(row, `wrong member cell for copy ${copy}`).toContain(`<td>Dewi &lt;Pemustaka&gt;<small class="row-meta mono">${card}</small></td>`);
    }
  }

  await expectRows('/sirkulasi?mode=pinjam&member=AG-001', 'active-loans-title');
  await expectRows('/sirkulasi?mode=kembali', 'active-loans-title');
  for (const [copy, card] of pairs) await expectBanner(await returnToken(request, copy), 'Pengembalian tercatat.', card);
  await expectRows('/sirkulasi?mode=kembali', 'returned-loans-title');
}));

async function checkRestore(store, reopen, { request, cookie }) {
  const record = await addLoanBook(store);
  const copy = `${record.id}:1`;
  const checkout = await loanToken(request, copy);
  expect((await commit(request, checkout)).status).toBe(303);
  const pendingReturn = await returnToken(request, copy);
  const data = await backup(request);
  for (const mutate of [
    d => { d.members = null; },
    d => { d.loans = {}; },
    d => { d.members.push({ ...d.members[0], id: randomUUID() }); },
    d => { d.members[0].id = randomUUID(); },
    d => { d.loans.find(l => l.recordId === record.id).copyNumber = 2; },
    d => { d.loans.find(l => l.recordId === record.id).returnedAt = 'not a date'; },
    d => { d.loans.push({ ...d.loans.find(l => l.recordId === record.id), id: randomUUID() }); }
  ]) {
    const invalid = structuredClone(data); mutate(invalid.data);
    expect((await request('/api/restore', json(invalid))).status).toBe(400);
    expect((await backup(request)).data).toEqual(data.data);
  }
  const wrongProfile = structuredClone(data);
  wrongProfile.data.config.profile = 'small';
  wrongProfile.data.members = [];
  wrongProfile.data.loans = [];
  expect((await request('/api/restore', json(wrongProfile))).status).toBe(409);
  expect((await backup(request)).data).toEqual(data.data);

  expect((await request('/api/restore', json(data))).status).toBe(200);
  const freshApp = createApp(reopen(), {});
  const fresh = (path, opts = {}) => freshApp.request(path, { ...opts, headers: { ...opts.headers, cookie } });
  expect((await commit(fresh, pendingReturn)).status).toBe(409);
  expect((await backup(fresh)).data).toEqual(data.data);
  expect((await commit(fresh, await returnToken(fresh, copy))).status).toBe(303);
  const { members, loans, ...legacy } = data.data;
  expect((await fresh('/api/restore', json(legacy))).status).toBe(200);
  expect(await reopen().exportAll()).toEqual({ ...legacy, members: [], loans: [] });
}

test('restore validates references and active copies atomically, supports old backups, and cancels old previews across restarts', () => withFile(async store => {
  const session = await setup(store);
  await addMember(session.request);
  await checkRestore(store, () => new FileStore(store.dir), session);
}));

test('partial circulation restores leave active and returned loans, config, and generation unchanged', () => withFile(async store => {
  const { request } = await setup(store);
  await addMember(request);
  const copy = `${(await addLoanBook(store)).id}:1`;
  expect((await commit(request, await loanToken(request, copy))).status).toBe(303);
  expect((await commit(request, await returnToken(request, copy))).status).toBe(303);
  expect((await commit(request, await loanToken(request, copy))).status).toBe(303);

  const before = await store.exportAll();
  expect(before.loans).toEqual([expect.objectContaining({ returnedAt: expect.any(String) }), expect.objectContaining({ returnedAt: null })]);
  const snapshot = await store.getConfigSnapshot();
  const expectUnchanged = async () => {
    expect(await store.getConfigSnapshot()).toEqual(snapshot);
    const reopened = new FileStore(store.dir);
    expect(await reopened.getConfig()).toEqual(snapshot.config);
    expect(await reopened.exportAll()).toEqual(before);
  };

  // Keep the loans array empty so the missing members case cannot fail just on references.
  const { members, loans, ...legacy } = before;
  const base = { ...legacy, config: { ...legacy.config, libraryName: 'Jangan Timpa' } };
  for (const partial of [{ ...base, members }, { ...base, loans: [] }]) {
    const response = await request('/api/restore', json(partial));
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('backup tidak valid');
    await expectUnchanged();

    await expect(store.importAll(partial, snapshot.gen)).rejects.toThrow('invalid backup circulation');
    await expectUnchanged();
  }
}));

test('confirmed profile reset preserves circulation data and updates the public landing', () => withFile(async store => {
  const { app, request } = await setup(store);
  await addMember(request);
  const copy = `${(await addLoanBook(store)).id}:1`;
  expect((await commit(request, await loanToken(request, copy))).status).toBe(303);
  const before = (await backup(request)).data;

  const reset = await request('/pengaturan/reset-jenis', form({ newProfile: 'small', password: 'password123', confirm: 'yes' }));
  expect(reset.status).toBe(302);
  expect((await backup(request)).data).toEqual({ ...before, config: { ...before.config, profile: 'small' } });
  expect(await (await app.request('/')).text()).toContain('<span>Perpustakaan · Kecil / Desa</span>');
  expect((await commit(request, await returnToken(request, copy))).status).toBe(303);
}));

for (const mode of ['pinjam', 'kembali']) {
  test(`logout before ${mode} commits rejects the write and invalidates the old preview`, () => withFile(async store => {
    const { app, request } = await setup(store);
    await addMember(request);
    const book = await addLoanBook(store);
    const code = `${book.id}:1`;
    if (mode === 'kembali') expect((await commit(request, await loanToken(request, code))).status).toBe(303);
    const token = await (mode === 'pinjam' ? loanToken(request, code) : returnToken(request, code));
    const before = await store.circulationSnapshot();
    const method = mode === 'pinjam' ? 'checkout' : 'checkin';
    const write = store[method].bind(store);
    const { promise: atWrite, resolve: reachedWrite } = Promise.withResolvers();
    const { promise: pending, resolve: resumeWrite } = Promise.withResolvers();
    store[method] = async (...args) => { reachedWrite(); await pending; return write(...args); };
    const confirmation = commit(request, token);
    try {
      await Promise.race([atWrite, confirmation.then(r => { throw new Error(`Confirmation never reached store: ${r.status}`); })]);
      const otherDevice = await app.request('/login', form(installFields));
      expect(otherDevice.status).toBe(302);
      const cookie = otherDevice.headers.get('set-cookie').split(';')[0];
      const logout = form({});
      expect((await app.request('/logout', { ...logout, headers: { ...logout.headers, cookie } })).status).toBe(303);
    } finally { resumeWrite(); }
    expect((await confirmation).status).toBe(409);
    expect(await store.circulationSnapshot()).toEqual(before);
    const response = await app.request('/login', form(installFields));
    expect(response.status).toBe(302);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const fresh = (path, opts) => app.request(path, { ...opts, headers: { ...opts?.headers, cookie } });
    expect((await commit(fresh, token)).status).toBe(403);
    expect(await store.circulationSnapshot()).toEqual(before);
    const refreshed = await (mode === 'pinjam' ? loanToken(fresh, code) : returnToken(fresh, code));
    expect((await commit(fresh, refreshed)).status).toBe(303);
  }));
}

test('FileStore serializes competing confirms and rejects an expired preview', () => withFile(async store => {
  const { request } = await setup(store);
  await addMember(request);
  const copy = `${(await addLoanBook(store)).id}:1`;
  const expires = await loanToken(request, copy);
  jest.useFakeTimers({ now: Date.now() + 5 * 60_000 + 1000 });
  try { expect((await commit(request, expires)).status).toBe(409); }
  finally { jest.useRealTimers(); }
  expect((await store.circulationSnapshot()).loans).toEqual([]);
  const a = await loanToken(request, copy), b = await loanToken(request, copy);
  const confirmations = await Promise.all([commit(request, a), commit(request, b)]);
  expect(confirmations.map(response => response.status).sort()).toEqual([303, 409]);
  expect((await store.circulationSnapshot()).loans).toHaveLength(1);
}));

test('expired return confirmation keeps return scan mode and rescan closes the same loan', () => withFile(async store => {
  const { request } = await setup(store);
  await addMember(request);
  const copy = `${(await addLoanBook(store)).id}:1`;
  expect((await commit(request, await loanToken(request, copy))).status).toBe(303);
  const [loan] = (await store.circulationSnapshot()).loans;
  const pending = await returnToken(request, copy);

  jest.useFakeTimers({ now: Date.now() + 5 * 60_000 + 1000 });
  try {
    const expired = await commit(request, pending);
    expect(expired.status).toBe(409);
    const retryForm = await expired.text();
    expect(retryForm).toContain('Pindai ulang buku.');
    expect(field(retryForm, 'mode')).toBe('kembali');
    expect(retryForm).toContain('Pindai Barcode Buku');
    expect(retryForm).toContain('id="scan" name="book"');
    expect(retryForm).not.toContain('Pindai Kartu Anggota');
    expect((await store.circulationSnapshot()).loans).toEqual([loan]);

    const rescanned = await request('/sirkulasi/pindai', form({ csrf: field(retryForm, 'csrf'), mode: field(retryForm, 'mode'), book: copy }));
    expect(rescanned.status).toBe(200);
    const confirmation = await rescanned.text();
    expect(confirmation).toContain('Konfirmasi Pengembalian');
    const returned = await commit(request, field(confirmation, 'preview'));
    expect(returned.status).toBe(303);
    expect(returned.headers.get('location')).toBe(`/sirkulasi?mode=kembali&transaksi=${loan.id}`);
    expect((await store.circulationSnapshot()).loans).toEqual([{ ...loan, returnedAt: expect.any(String) }]);
  } finally { jest.useRealTimers(); }
}));

test('legacy file data loads without dropping records or creating fixture members', () => withFile(async store => {
  await setup(store);
  const { members, loans, ...legacy } = await store.exportAll();
  await writeFile(join(store.dir, 'db.json'), JSON.stringify(legacy));
  expect(await new FileStore(store.dir).exportAll()).toEqual({ ...legacy, members: [], loans: [] });
}));

const sqlTestUrl = process.env.CIRCULATION_TEST_MYSQL_URL || process.env.TEST_MARIADB_URL;
// Opt-in: a disposable empty DB is mandatory; the test never drops existing tables.
async function withSql(fn) {
  const stores = [];
  const open = () => { const store = makeStore({ DATABASE_URL: sqlTestUrl }); stores.push(store); return store; };
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection(sqlTestUrl);
  const [tables] = await conn.query('SHOW TABLES');
  if (tables.length) { await conn.end().catch(() => {}); throw new Error('use a dedicated empty DB'); }
  try {
    try { await fn(open(), open); }
    finally {
      await Promise.allSettled(stores.map(store => store.pool?.end()));
      await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config, schema_migrations').catch(() => {});
    }
  } finally { await conn.end().catch(() => {}); }
}
test.skipIf(!sqlTestUrl)('MySQL-compatible store: desk, concurrent checkout, and restore across pools', async () => {
  await withSql(async (store, open) => {
    expect(store).toBeInstanceOf(MySqlStore);
    const session = await runDeskFlow(store, open);
    const data = await store.exportAll();
    const record = data.records.find(r => r.title === 'Dua Buku');
    const [m1, m2] = data.members;
    const rev = (await store.circulationSnapshot()).revision;
    const contenders = await Promise.allSettled([store.checkout({ loanId: randomUUID(), memberId: m1.id, recordId: record.id, copyNumber: 1, copyVersion: 0 }, rev), open().checkout({ loanId: randomUUID(), memberId: m2.id, recordId: record.id, copyNumber: 1, copyVersion: 0 }, rev)]);
    expect(contenders.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(contenders.find(result => result.status === 'rejected').reason.status).toBe(409);
    await checkRestore(store, open, session);
  });
}, 15000);

test('desk workspace: steps, member before scan input, success next actions (Astra UIUX)', async () => {
  const { circulationView } = await import('../src/circulation-ui.js');
  const member = { id: '11111111-1111-4111-8111-111111111111', code: 'AG-001', name: 'Dewi Lestari', createdAt: '2026-01-01T00:00:00.000Z' };
  const record = { id: 'buku-1', title: 'Bumi Manusia', author: 'Pramoedya', kind: 'book', copies: 2 };
  const snapshot = { records: [record], members: [member], loans: [] };
  const html = circulationView({ snapshot, mode: 'pinjam', member, csrf: 'x' });
  expect(html).toContain('aria-current="step"');
  expect(html.indexOf('Dewi Lestari')).toBeLessThan(html.indexOf('id="scan"'));
  expect(html).toContain('Ganti Anggota');
  const done = circulationView({
    snapshot, mode: 'pinjam', member, csrf: 'x',
    result: { recordId: 'buku-1', copyNumber: 1, memberId: member.id, dueAt: '2026-01-15T00:00:00.000Z', returnedAt: null },
  });
  expect(done).toContain('Pinjam Buku Berikutnya');
  expect(done).toContain('Selesai / Ganti Anggota');
  expect(done).toContain('Jatuh tempo');
  const confirm = circulationView({
    snapshot, mode: 'pinjam', member, csrf: 'x', token: 'tok',
    preview: { record, copyNumber: 2 },
  });
  expect(confirm).toContain('desk-confirm-grid');
  expect(confirm).toContain('Konfirmasi Peminjaman');
  expect(confirm).toContain('Masa pinjam');
});
