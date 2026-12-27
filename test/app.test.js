import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createApp } from '../src/app.js';
import { FileStore } from '../src/store.js';
import { IMPORT_LIMIT_BYTES, normalizeBook, parseCsv, parseImport, SAMPLE_BOOKS } from '../src/book-import.js';

const tempDirs = [];
const tempDir = async prefix => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

const form = values => ({
  method: 'POST',
  headers: { 'x-pustakaku-client': '1', 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(values)
});
const installValues = (overrides = {}) => ({
  libraryName: 'Perpustakaan Pengujian',
  address: 'Jl. Uji No. 1',
  hours: 'Senin–Jumat 08.00–16.00',
  phone: '021-555-0101',
  email: 'perpus@example.id',
  profile: 'school',
  adminName: 'Admin Pengujian',
  adminRole: 'Kepala Perpustakaan',
  adminEmail: 'admin@example.id',
  username: 'admin',
  password: 'password123',
  password2: 'password123',
  ...overrides
});
const cookieFrom = response => response.headers.get('set-cookie')?.split(';')[0];
const installAndLogin = async ({ env = {}, overrides = {}, store } = {}) => {
  const actualStore = store || new FileStore(await tempDir('pk-test-'));
  const app = createApp(actualStore, env);
  const install = await app.request('/install', form(installValues(overrides)));
  expect(install.status).toBe(302);
  expect(install.headers.get('location')).toBe('/');
  expect(install.headers.get('set-cookie')).toBeNull();
  const login = await app.request('/login', form({ username: overrides.username || 'admin', password: overrides.password || 'password123' }));
  expect(login.status).toBe(302);
  expect(login.headers.get('location')).toBe('/');
  return { app, store: actualStore, cookie: cookieFrom(login) };
};
const withCookie = (cookie, init = {}) => ({ ...init, headers: { 'x-pustakaku-client': '1', ...init.headers, cookie } });

// Installer, bootstrap and lock behavior are security boundaries, not only UI flows.
test('installer enforces bootstrap, validates credentials, and locks atomically', async () => {
  const store = new FileStore(await tempDir('pk-install-'));
  const app = createApp(store, { BOOTSTRAP_SECRET: 'bootstrap-test' });

  expect((await app.request('/install', form(installValues({ bootstrap: 'wrong' })))).status).toBe(403);
  expect((await store.getConfig()).installed).toBeUndefined();
  expect((await app.request('/install', form(installValues({ bootstrap: 'bootstrap-test', password: 'short', password2: 'short' })))).status).toBe(400);
  expect((await app.request('/install', form(installValues({ bootstrap: 'bootstrap-test', password2: 'different123' })))).status).toBe(400);
  expect((await app.request('/install', form(installValues({ bootstrap: 'bootstrap-test', profile: 'unknown' })))).status).toBe(400);

  const attempts = await Promise.all([
    app.request('/install', form(installValues({ bootstrap: 'bootstrap-test', username: 'first-admin' }))),
    app.request('/install', form(installValues({ bootstrap: 'bootstrap-test', username: 'second-admin' })))
  ]);
  expect(attempts.map(response => response.status).sort()).toEqual([302, 403]);
  expect((await app.request('/install')).status).toBe(403);
  expect((await app.request('/install', form(installValues({ bootstrap: 'bootstrap-test' })))).status).toBe(403);

  const data = await store.exportAll();
  expect(data.admins).toHaveLength(1);
  expect(data.records).toHaveLength(1);
  expect(data.records[0].kind).toBe('demo');
  expect(['first-admin', 'second-admin']).toContain(data.admins[0].username);
  expect(data.config).toMatchObject({ installed: true, profile: 'school', libraryName: 'Perpustakaan Pengujian' });
});

test('health reports installation and auth guards all administrative APIs', async () => {
  const store = new FileStore(await tempDir('pk-auth-'));
  const app = createApp(store, {});
  const before = await app.request('/health');
  expect(before.status).toBe(200);
  expect(await before.json()).toMatchObject({ ok: true, installed: false, runtime: 'bun' });
  expect((await app.request('/')).headers.get('location')).toContain('/install');

  await app.request('/install', form(installValues()));
  const after = await app.request('/health');
  expect(await after.json()).toMatchObject({ ok: true, installed: true, runtime: 'bun' });
  const landing = await app.request('/');
  expect(landing.status).toBe(200);
  expect(await landing.text()).toContain('Masuk Petugas');
  expect((await app.request('/login', form({ username: 'admin', password: 'wrong-password' }))).status).toBe(401);

  const protectedRequests = [
    app.request('/api/records'),
    app.request('/api/records', { method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: '{}' }),
    app.request('/api/backup'),
    app.request('/api/restore', { method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json' }, body: '{}' }),
    app.request('/api/books/import', { method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'text/csv' }, body: 'judul,pengarang\nA,B' }),
    app.request('/api/books/seed', { method: 'POST', headers: { origin: 'http://localhost' } })
  ];
  for (const response of await Promise.all(protectedRequests)) expect(response.status).toBe(401);

  const login = await app.request('/login', form({ username: 'admin', password: 'password123' }));
  const cookie = cookieFrom(login);
  expect(cookie).toStartWith('session=');
  expect(login.headers.get('set-cookie')).toContain('HttpOnly');
  expect(login.headers.get('set-cookie')).toContain('SameSite=Lax');
  expect((await app.request('/sirkulasi', { headers: { cookie: 'session=forged.invalid' } })).headers.get('location')).toBe('/login');
});

test('home is an escaped public landing with catalog previews until real login opens the dashboard', async () => {
  const { app, cookie, store } = await installAndLogin({ overrides: {
    libraryName: 'Perpus <Utama> & "Kota"', address: 'Jl. <Alamat> & \'Nomor\'',
    adminName: 'NamaAdmin Privat', adminEmail: 'privat@example.id'
  } });
  await store.addRecord({ title: 'Buku Pilihan', author: 'Penulis', kind: 'book' });
  const config = await store.getConfig();
  const circulationSnapshot = store.circulationSnapshot.bind(store);
  let circulationReads = 0;
  store.circulationSnapshot = () => { circulationReads++; return circulationSnapshot(); };
  for (const headers of [{}, { cookie: 'session=forged.invalid' }, { cookie: 'session=%bad' }, { cookie: `not${cookie}` }]) {
    const response = await app.request('/', { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const html = await response.text();
    expect(html).toContain('<p class="eyebrow">Perpus &lt;Utama&gt; &amp; &quot;Kota&quot;</p>');
    expect(html).toContain('<h1>Buku yang kamu cari, <em>ada di rak kami.</em></h1>');
    expect(html).toContain('<span>Perpustakaan · Sekolah</span>');
    expect(html).toMatch(/<h3>[^]*?Alamat<\/h3><p>Jl\. &lt;Alamat&gt; &amp; &#39;Nomor&#39;<\/p>/);
    expect(html).toContain('href="/login">Masuk Petugas');
    expect(html).toContain('<form class="hero-search" method="get" action="/katalog">');
    expect(html).toContain('>Buku Pilihan</a></h3>');
    for (const privateContent of ['<Utama>', '<Alamat>', 'Peringatan Keterlambatan', 'Total Koleksi', 'NamaAdmin', 'privat@example.id', '/pengaturan', config.appSecret]) {
      expect(html).not.toContain(privateContent);
    }
  }
  expect(circulationReads).toBe(4);

  const dashboard = await app.request('/', { headers: { cookie } });
  expect(dashboard.status).toBe(200);
  const html = await dashboard.text();
  expect(html).toContain('<h1>Ringkasan</h1>');
  expect(html).toContain('Selamat datang, NamaAdmin');
  expect(html).toContain('Total Koleksi');
  expect(circulationReads).toBe(5);
});

test('backup restore round trip preserves config, admin, records, and rejects malformed backups', async () => {
  const source = await installAndLogin({ env: { BOOTSTRAP_SECRET: 'source-secret' }, overrides: { bootstrap: 'source-secret', username: 'admin.desa' } });
  const created = await source.app.request('/api/records', withCookie(source.cookie, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Buku Unik A', author: 'Penulis A' })
  }));
  expect(created.status).toBe(201);
  const imported = await source.app.request('/api/books/import', withCookie(source.cookie, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ judul: 'Arsitektur Tropis Indonesia', pengarang: 'Budi Pranoto', penerbit: 'Nusa Ilmu', tahun: 2022, isbn: '9786231234568', klasifikasi: '720.9598', eksemplar: 2 }])
  }));
  expect(imported.status).toBe(200);

  const envelope = await (await source.app.request('/api/backup', { headers: { cookie: source.cookie } })).json();
  expect(new Date(envelope.exportedAt).toString()).not.toBe('Invalid Date');
  expect(envelope.data.config).toMatchObject({ address: 'Jl. Uji No. 1', adminName: 'Admin Pengujian', profile: 'school' });
  expect(envelope.data.records.find(record => record.title === 'Arsitektur Tropis Indonesia')).toMatchObject({ publisher: 'Nusa Ilmu', year: 2022, isbn: '9786231234568', classification: '720.9598', copies: 2 });

  const target = await installAndLogin({ env: { BOOTSTRAP_SECRET: 'target-secret' }, overrides: { bootstrap: 'target-secret', username: 'temporary', libraryName: 'Target Tidak Boleh Berubah', profile: 'school' } });
  const targetBeforeInvalidRestore = await target.store.exportAll();
  const invalidMutations = [
    ['null record', backup => backup.data.records.push(null)],
    ['malformed title', backup => { backup.data.records[0].title = []; }],
    ['invalid copies', backup => { backup.data.records[0].copies = 0; }],
    ['malformed config', backup => { backup.data.config.address = { unsafe: true }; }],
    ['duplicate admin', backup => backup.data.admins.push(structuredClone(backup.data.admins[0]))]
  ];
  for (const [caseName, mutate] of invalidMutations) {
    const invalid = structuredClone(envelope); mutate(invalid);
    const response = await target.app.request('/api/restore', withCookie(target.cookie, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(invalid) }));
    expect(response.status, caseName).toBe(400);
    expect(await response.text(), caseName).toBe('backup tidak valid');
    expect(await target.store.exportAll(), `${caseName} must not partially restore`).toEqual(targetBeforeInvalidRestore);
  }

  const restored = await target.app.request('/api/restore', withCookie(target.cookie, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(envelope) }));
  expect(restored.status).toBe(200);
  expect(await restored.json()).toMatchObject({ ok: true, records: 3 });
  expect((await target.app.request('/login', form({ username: 'temporary', password: 'password123' }))).status).toBe(401);
  expect((await target.app.request('/login', form({ username: 'admin.desa', password: 'password123' }))).status).toBe(302);

  const reopened = new FileStore(target.store.dir);
  const reopenedData = await reopened.exportAll();
  expect(reopenedData.config).toEqual(envelope.data.config);
  expect(reopenedData.config.profile).toBe('school');
  expect(reopenedData.admins).toEqual(envelope.data.admins);
  expect(reopenedData.records).toEqual(envelope.data.records);
  expect(reopenedData.records.find(record => record.title === 'Arsitektur Tropis Indonesia')).toEqual(envelope.data.records.find(record => record.title === 'Arsitektur Tropis Indonesia'));
});

test('corrupt or incoherent FileStore data fails health without being overwritten', async () => {
  for (const [name, source] of [
    ['broken', '{broken'],
    ['incoherent', JSON.stringify({ config: {}, admins: [{ id: '1', username: 'a', passwordHash: 'x' }], records: [] })]
  ]) {
    const dir = await tempDir(`pk-${name}-`);
    await writeFile(join(dir, 'db.json'), source);
    const app = createApp(new FileStore(dir), {});
    expect((await app.request('/health')).status).toBe(500);
    expect(await readFile(join(dir, 'db.json'), 'utf8')).toBe(source);
  }
});

test('stale generation restore is rejected without changing data', async () => {
  const store = new FileStore(await tempDir('pk-generation-'));
  const { app } = await installAndLogin({ store });
  const backup = await store.exportAll();
  await store.importAll(backup, 0);
  const before = await store.exportAll();
  await expect(store.importAll({ ...backup, records: [] }, 0)).rejects.toThrow('stale generation');
  expect(store.generation).toBe(1);
  expect(await store.exportAll()).toEqual(before);
  expect((await app.request('/health')).status).toBe(200);
});

test('CSV and JSON parsers cover delimiters, aliases, quoting, malformed data, and row limits', () => {
  const comma = parseCsv('\uFEFFjudul,pengarang,penerbit\r\n"Buku, Koma","Nama ""Penulis""",Penerbit Uji\r\n');
  expect(comma).toEqual([{ judul: 'Buku, Koma', pengarang: 'Nama "Penulis"', penerbit: 'Penerbit Uji' }]);
  expect(parseCsv('title;author;publication year;copies\nBuku Titik Koma;Penulis;2024;2')[0]).toMatchObject({ title: 'Buku Titik Koma', author: 'Penulis', publication_year: '2024', copies: '2' });
  expect(parseImport(JSON.stringify({ buku: [{ title: 'JSON Buku', author: 'JSON Penulis' }] }), 'application/json')).toHaveLength(1);
  expect(parseImport(JSON.stringify([{ judul: 'Array Buku', penulis: 'Array Penulis' }]), 'application/octet-stream')).toHaveLength(1);
  expect(() => parseCsv('judul,pengarang\n"kutip terbuka,Penulis')).toThrow('kutip yang tidak ditutup');
  expect(() => parseCsv('judul\nTanpa pengarang')).toThrow('header pengarang');
  expect(() => parseImport('{rusak', 'application/json')).toThrow('JSON tidak valid');
  expect(() => parseImport(JSON.stringify({ records: [] }), 'application/json')).toThrow('books/buku');
  expect(() => parseImport(JSON.stringify([]), 'application/json')).toThrow('tidak ada baris');
  expect(() => parseImport(JSON.stringify(Array.from({ length: 5001 }, () => ({ judul: 'B', pengarang: 'P' }))), 'application/json')).toThrow('maksimal 5000');
});

test('book validation covers required fields, aliases, ISBN, year, copies, and text bounds', () => {
  expect(normalizeBook({ title: ' Alias  Book ', penulis: ' Alias Author ', publisher: ' Press ', publication_year: '2024', jumlah: '2', isbn: '978-602-123456-3', kelas: '899.221' }, 7).record).toMatchObject({ _row: 7, title: 'Alias Book', author: 'Alias Author', publisher: 'Press', year: 2024, copies: 2, isbn: '9786021234563', classification: '899.221' });
  expect(normalizeBook({ judul: 'ISBN 10', pengarang: 'Penulis', isbn: '0-306-40615-2' }, 1).record.isbn).toBe('0306406152');
  expect(normalizeBook({ judul: 'ISBN X', pengarang: 'Penulis', isbn: '080442957X' }, 1).record.isbn).toBe('080442957X');
  const cases = [
    [{ pengarang: 'X' }, 'judul wajib'],
    [{ judul: 'X' }, 'pengarang wajib'],
    [{ judul: 'X'.repeat(256), pengarang: 'Y' }, 'judul terlalu panjang'],
    [{ judul: 'X', pengarang: 'Y'.repeat(256) }, 'pengarang terlalu panjang'],
    [{ judul: 'X', pengarang: 'Y', isbn: '123' }, 'ISBN harus'],
    [{ judul: 'X', pengarang: 'Y', isbn: '9786021234564' }, 'checksum'],
    [{ judul: 'X', pengarang: 'Y', tahun: '999' }, 'tahun'],
    [{ judul: 'X', pengarang: 'Y', tahun: String(new Date().getFullYear() + 2) }, 'tahun'],
    [{ judul: 'X', pengarang: 'Y', eksemplar: '0' }, 'eksemplar'],
    [{ judul: 'X', pengarang: 'Y', eksemplar: '1.5' }, 'eksemplar'],
    [null, 'objek buku']
  ];
  for (const [input, reason] of cases) expect(normalizeBook(input, 9).error).toMatchObject({ row: 9, reason: expect.stringContaining(reason) });
  expect(SAMPLE_BOOKS).toHaveLength(20);
  expect(SAMPLE_BOOKS.every(book => normalizeBook(book, book._row).record)).toBe(true);
});

test('import API handles mixed validity, duplicate strategies, multipart files, limits, and seed idempotence', async () => {
  const { app, cookie } = await installAndLogin();
  const csv = [
    'judul,pengarang,penerbit,tahun,isbn,klasifikasi,eksemplar',
    'Jejak Rempah Nusantara,Rahma Pratiwi,Pustaka Bahari,2023,9786029876543,959.8,4',
    'Baris Salah,,Penerbit,2020,9786020000000,800,1',
    'Judul Berbeda,Penulis Berbeda,Pustaka Bahari,2023,9786029876543,959.8,1',
    'Tanpa ISBN,Penulis Sama,Penerbit,2020,,800,1',
    '  tanpa isbn  ,  PENULIS SAMA  ,Penerbit,2020,,800,1'
  ].join('\n');
  const imported = await app.request('/api/books/import', withCookie(cookie, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: csv }));
  expect(imported.status).toBe(200);
  expect(await imported.json()).toMatchObject({ total: 5, valid: 4, inserted: 2, skipped: 2, errors: 1, details: { errors: [{ row: 2, reason: 'pengarang wajib diisi' }] } });

  const multipart = new FormData();
  multipart.set('file', new File([JSON.stringify({ books: [{ judul: 'Arsitektur Tropis Indonesia', pengarang: 'Budi Pranoto', penerbit: 'Nusa Ilmu', tahun: 2022, isbn: '9786231234568', klasifikasi: '720.9598', eksemplar: 2 }] })], 'books.json', { type: 'application/json' }));
  const uploaded = await app.request('/api/books/import', withCookie(cookie, { method: 'POST', body: multipart }));
  expect(uploaded.status).toBe(200);
  expect(await uploaded.json()).toMatchObject({ total: 1, inserted: 1, errors: 0 });

  const invalidOnly = await app.request('/api/books/import', withCookie(cookie, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([{ judul: '', pengarang: '' }]) }));
  expect(invalidOnly.status).toBe(422);
  expect(await invalidOnly.json()).toMatchObject({ total: 1, inserted: 0, errors: 1 });
  expect((await app.request('/api/books/import', withCookie(cookie, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' }))).status).toBe(400);
  expect((await app.request('/api/books/import', withCookie(cookie, { method: 'POST', headers: { 'content-type': 'text/csv', 'content-length': String(IMPORT_LIMIT_BYTES + 1) }, body: 'x' }))).status).toBe(413);
  expect((await app.request('/api/books/import', withCookie(cookie, { method: 'POST', headers: { 'content-type': 'text/csv' }, body: 'x'.repeat(IMPORT_LIMIT_BYTES + 1) }))).status).toBe(413);
  expect((await app.request('/api/books/import', withCookie(cookie, { method: 'POST', body: new FormData() }))).status).toBe(400);

  const seeded = await app.request('/api/books/seed', withCookie(cookie, { method: 'POST' }));
  expect(await seeded.json()).toMatchObject({ total: 20, valid: 20, inserted: 20, skipped: 0, errors: 0 });
  const seededAgain = await app.request('/api/books/seed', withCookie(cookie, { method: 'POST' }));
  expect(await seededAgain.json()).toMatchObject({ total: 20, inserted: 0, skipped: 20, errors: 0 });
});

test('large valid import crosses chunk boundaries without losing records', async () => {
  const { app, cookie } = await installAndLogin();
  const books = Array.from({ length: 205 }, (_, index) => ({ judul: `Buku Chunk ${String(index).padStart(3, '0')}`, pengarang: `Penulis ${index}`, eksemplar: 1 }));
  const response = await app.request('/api/books/import', withCookie(cookie, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(books) }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ total: 205, valid: 205, inserted: 205, skipped: 0, errors: 0 });
  expect((await (await app.request('/api/records', { headers: { cookie } })).json())).toHaveLength(206);
});

test('catalog search is public, case-insensitive, escaped, and covers imported metadata', async () => {
  const { app, cookie } = await installAndLogin();
  await app.request('/api/books/import', withCookie(cookie, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([
      { judul: 'Jejak <Rempah> Nusantara', pengarang: 'Rahma Pratiwi', penerbit: 'Pustaka Bahari', tahun: 2023, isbn: '9786029876543', klasifikasi: '959.8', eksemplar: 4 },
      { judul: 'Arsitektur Tropis Indonesia', pengarang: 'Budi Pranoto', penerbit: 'Nusa Ilmu', tahun: 2022, isbn: '9786231234568', klasifikasi: '720.9598', eksemplar: 2 }
    ])
  }));
  for (const headers of [{}, { cookie }]) for (const [query, title] of [['Rempah', 'Jejak &lt;Rempah&gt; Nusantara'], ['RAHMA', 'Jejak &lt;Rempah&gt; Nusantara'], ['Bahari', 'Jejak &lt;Rempah&gt; Nusantara'], ['9786231234568', 'Arsitektur Tropis Indonesia'], ['720.9598', 'Arsitektur Tropis Indonesia']]) {
    const response = await app.request(`/katalog?q=${encodeURIComponent(query)}`, { headers });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(`>${title}</a></h3>`);
    expect(html).toContain(`1 dari ${headers.cookie ? 3 : 2} judul`);
    expect(html).not.toContain('Jejak <Rempah> Nusantara');
  }
  const noMatch = await (await app.request('/katalog?q=tidak-ada-sama-sekali')).text();
  expect(noMatch).toContain('Tidak ada buku yang cocok');
  expect(noMatch).not.toContain('Jejak &lt;Rempah&gt; Nusantara');
});

test('PustakaKu pages render after login and settings remain protected', async () => {
  const store = new FileStore(await tempDir('pk-ui-'));
  const app = createApp(store, {});
  const installer = await (await app.request('/install')).text();
  expect(installer).toContain('PustakaKu');
  expect(installer).toContain('Jenis Perpustakaan');
  expect(installer).toContain('Akun Admin');
  expect(installer).toContain('Hanya mengisi formulir');
  expect(installer).toContain('Jenis ini terkunci setelah pemasangan');
  await app.request('/install', form(installValues({ libraryName: 'Perpus UI', profile: 'pemda' })));
  const login = await app.request('/login', form({ username: 'admin', password: 'password123' }));
  const cookie = cookieFrom(login);
  const checks = { '/': 'Peringatan Keterlambatan', '/sirkulasi': 'Pindai / ketik kode', '/katalog': 'Contoh Buku Demo', '/anggota': 'Daftar Anggota', '/laporan': 'Rekap Sirkulasi', '/pengaturan': 'Aturan Peminjaman' };
  const tabs = { '/': 'Ringkasan', '/katalog': 'Koleksi', '/anggota': 'Anggota', '/sirkulasi': 'Peminjaman', '/laporan': 'Laporan', '/pengaturan': 'Pengaturan' };
  for (const [path, needle] of Object.entries(checks)) {
    const response = await app.request(path, { headers: { cookie } });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(needle);
    const nav = html.match(/<nav [^>]*class="site-nav staff-tabs"[^>]*>.*?<\/nav>/s)?.[0];
    for (const [href, label] of Object.entries(tabs)) {
      expect(nav).toContain(`<a href="${href}"${path === href ? ' aria-current="page"' : ''}>`);
      expect(nav).toContain(`</svg>${label}</a>`);
    }
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain('name="viewport" content="width=device-width,initial-scale=1"');
    expect(html).toContain('class="ghost menu-toggle" aria-expanded="false" aria-controls="site-nav"');
    expect(html).not.toMatch(/@import\b|<link[^>]*rel="stylesheet"|<script[^>]*src=/);
    const topbar = html.match(/<div class="topbar">.*?<\/span><\/div>/s)?.[0];
    expect(topbar).toContain('Pemda / Dinas · terkunci');
    expect(topbar).not.toMatch(/<(select|input)\b/);
    if (path === '/pengaturan') {
      const settingsForm = html.match(/<form [^>]*action="\/pengaturan">.*?<\/form>/s)?.[0];
      expect(settingsForm).toContain('Simpan Perubahan');
      expect(settingsForm).not.toMatch(/name="(?:newProfile|profile)"|<select\b|type="radio"/);
      expect(html).not.toContain('name="profile"');
      const picker = html.match(/<form [^>]*action="\/pengaturan\/tema">.*?<\/form>/s)?.[0];
      expect(picker).toContain('Simpan Tema');
      expect(picker).toContain('type="radio" name="theme" value="editorial" checked');
      expect(html).toContain('Jenis perpustakaan terkunci');
      const resetForm = html.match(/<form [^>]*action="\/pengaturan\/reset-jenis">.*?<\/form>/s)?.[0];
      expect(resetForm).toContain('name="newProfile" required');
      expect(resetForm).toContain('type="password" autocomplete="current-password" required');
      expect(resetForm).toContain('type="checkbox" name="confirm" value="yes" required');
    }
  }

  const save = fields => app.request('/pengaturan', withCookie(cookie, form(fields)));
  const before = await store.exportAll();
  const configBefore = await store.getConfig();
  expect((await app.request('/pengaturan', form({ libraryName: 'Tanpa Auth' }))).headers.get('location')).toBe('/login');
  for (const profile of ['small', 'invalid', '']) {
    const rejected = await save({ libraryName: 'Jangan Disimpan', profile });
    expect(rejected.status).toBe(409);
    expect(await rejected.text()).toContain('Jenis perpustakaan terkunci');
    expect(await store.exportAll()).toEqual(before);
  }
  const update = await save({ libraryName: 'Perpus Baru', address: 'Alamat Baru', hours: '09.00–17.00', phone: '021-999', email: 'baru@example.id' });
  expect(update.status).toBe(302);
  expect(update.headers.get('location')).toBe('/pengaturan');
  expect((await save({ libraryName: 'Perpus Terbaru', profile: 'pemda' })).status).toBe(302);
  expect(await store.getConfig()).toEqual({ ...configBefore, libraryName: 'Perpus Terbaru', address: 'Alamat Baru', hours: '09.00–17.00', phone: '021-999', email: 'baru@example.id' });
});

test('explicit reset requires the signed-in admin password and confirmation and changes only profile', async () => {
  const { app, cookie, store } = await installAndLogin();
  await store.addRecord({ title: 'Buku Setelah Instalasi', author: 'Penulis', kind: 'book' });
  const before = await store.exportAll();
  const { config, gen } = await store.getConfigSnapshot();
  const path = '/pengaturan/reset-jenis';
  const valid = { newProfile: 'small', password: 'password123', confirm: 'yes' };
  const unauthenticated = await app.request(path, form(valid));
  expect(unauthenticated.headers.get('location')).toBe('/login');
  for (const [fields, status, message] of [
    [{ ...valid, password: 'wrong-password' }, 403, 'Kata sandi admin salah'],
    [{ newProfile: 'small', password: 'password123' }, 400, 'Konfirmasi'],
    [{ ...valid, confirm: 'no' }, 400, 'Konfirmasi'],
    [{ ...valid, newProfile: 'unknown' }, 400, 'Pilih jenis'],
    [{ ...valid, newProfile: 'school' }, 400, 'Pilih jenis']
  ]) {
    const rejected = await app.request(path, withCookie(cookie, form(fields)));
    expect(rejected.status).toBe(status);
    expect(await rejected.text()).toContain(message);
    expect(await store.exportAll()).toEqual(before);
    expect((await store.getConfigSnapshot()).gen).toBe(gen);
  }

  const reset = await app.request(path, withCookie(cookie, form({ ...valid, libraryName: 'Jangan Disimpan' })));
  expect(reset.status).toBe(302);
  expect(reset.headers.get('location')).toBe('/pengaturan');
  const expected = { ...before, config: { ...before.config, profile: 'small' } };
  expect(await new FileStore(store.dir).exportAll()).toEqual(expected);
  expect((await store.getConfigSnapshot()).gen).toBe(gen + 1);
  await expect(store.updateConfigFields({ libraryName: 'Pengaturan Lama' }, gen)).rejects.toMatchObject({ code: 'STALE' });
  expect(await store.exportAll()).toEqual(expected);
  const settings = await app.request('/pengaturan', { headers: { cookie } });
  expect(settings.status).toBe(200);
  expect(await settings.text()).toContain('Kecil / Desa · terkunci');
  expect((await app.request('/pengaturan', withCookie(cookie, form({ libraryName: 'Setelah Reset' })))).status).toBe(302);
  expect(await store.getConfig()).toEqual({ ...config, profile: 'small', libraryName: 'Setelah Reset' });
});

test('settings in flight are rejected if a same-profile restore commits first', async () => {
  const { app, cookie, store } = await installAndLogin();
  const backup = await store.exportAll();
  backup.config = { ...backup.config, libraryName: 'Perpustakaan Hasil Restore', appSecret: 'restored-secret'.repeat(3) };
  const update = store.updateConfigFields.bind(store);
  const { promise: atWrite, resolve: reachedWrite } = Promise.withResolvers();
  const { promise: pending, resolve: resume } = Promise.withResolvers();
  store.updateConfigFields = async (...args) => {
    reachedWrite();
    await pending;
    return update(...args);
  };
  const save = app.request('/pengaturan', withCookie(cookie, form({ libraryName: 'Pengaturan Lama' })));
  try {
    await Promise.race([atWrite, save.then(r => { throw new Error(`Settings never reached store: ${r.status}`); })]);
    const restored = await app.request('/api/restore', withCookie(cookie, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(backup)
    }));
    expect(restored.status).toBe(200);
  } finally { resume(); }
  const rejected = await save;
  expect(rejected.status).toBe(409);
  expect(await rejected.text()).toContain('Muat ulang');
  expect(await store.exportAll()).toEqual(backup);
  const login = await app.request('/login', form({ username: 'admin', password: 'password123' }));
  expect((await app.request('/pengaturan', withCookie(cookieFrom(login), form({ libraryName: 'Pengaturan Setelah Restore' })))).status).toBe(302);
  expect((await store.exportAll()).config).toEqual({ ...backup.config, libraryName: 'Pengaturan Setelah Restore' });
});

test('Node server uses an isolated no-network environment, serves health, and exits cleanly', async () => {
  const dataDir = await tempDir('pk-node-smoke-');
  const inheritedEnv = { ...process.env, DATABASE_URL: 'mysql://must-not-be-inherited.invalid/test' };
  const childEnv = { ...inheritedEnv, PERPUSKU_DEMO: '1', NODE_ENV: 'test', PORT: '0', HOST: '127.0.0.1', DATA_DIR: dataDir };
  delete childEnv.DATABASE_URL;
  expect(inheritedEnv.DATABASE_URL).toContain('must-not-be-inherited.invalid');
  expect(childEnv.DATABASE_URL).toBeUndefined();
  expect(childEnv.DATA_DIR).toBe(dataDir);
  expect(childEnv.HOST).toBe('127.0.0.1');
  expect(childEnv.PORT).toBe('0');

  const child = spawn('node', ['src/server.js'], {
    cwd: join(import.meta.dir, '..'),
    env: childEnv,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = ''; let stderr = ''; let result;
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exit = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  try {
    const deadline = Date.now() + 5000; let port;
    while (Date.now() < deadline && !port) {
      const match = stdout.match(/node listening 127\.0\.0\.1:(\d+)/); if (match) { port = Number(match[1]); break; }
      const ended = await Promise.race([exit.then(value => ({ ended: value })), Bun.sleep(20).then(() => null)]);
      if (ended) throw new Error(`Node server exited before listening: ${JSON.stringify(ended.ended)} ${stderr}`);
    }
    expect(port).toBeGreaterThan(0);
    const response = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000), proxy: false });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, installed: false, runtime: 'node' });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    result = await Promise.race([exit, Bun.sleep(3000).then(() => null)]);
    if (!result) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      result = await exit;
    }
  }
  expect(result).not.toBeNull();
  expect(result.signal).toBe('SIGTERM');
}, 12000);

const editVersion = html => {
  const version = html.match(/name="recordVersion" value="([a-f0-9]{64})"/)?.[1];
  expect(version).toBeTruthy();
  return version;
};

test('an older edit tab cannot undo a lost copy, and restore invalidates even unchanged forms', async () => {
  const { app, store, cookie } = await installAndLogin();
  const { publicIdFor } = await import('../src/catalog-ui.js');
  const fields = { title: 'Kumpulan Cerita', author: 'Sari', copies: 1 };
  const record = await store.addRecord({ ...fields, kind: 'book' });
  const path = `/katalog/${publicIdFor((await store.getConfig()).appSecret, record.id)}/edit`;
  const read = async () => editVersion(await (await app.request(path, withCookie(cookie))).text());
  const save = values => app.request(path, withCookie(cookie, form({ ...fields, ...values })));
  const [first, second] = await Promise.all([read(), read()]);
  expect(first).toBe(second);
  expect((await save({ recordVersion: first, status_1: 'hilang' })).status).toBe(302);
  const stale = await save({ recordVersion: second, status_1: '', shelf: 'Rak A1' });
  expect(stale.status).toBe(409);
  const html = await stale.text();
  expect(html).toContain('Perubahan Anda belum disimpan');
  expect(html).toContain('value="hilang" selected');
  const current = editVersion(html);
  expect(current).not.toBe(first);
  expect((await save({ shelf: 'Rak A1', status_1: '' })).status).toBe(409);
  const unchanged = (await store.listRecords()).find(r => r.id === record.id);
  expect(unchanged.copyStatus).toEqual({ 1: 'hilang' });
  expect(unchanged.shelf).toBeUndefined();
  expect((await save({ recordVersion: current, status_1: 'hilang', shelf: 'Rak B2' })).status).toBe(302);
  const beforeRestore = await read();
  const backup = await store.exportAll();
  await store.importAll(backup);
  expect((await save({ recordVersion: beforeRestore, status_1: '' })).status).toBe(409);
  expect(await store.exportAll()).toEqual(backup);
});

test('simple book edit + copy status: rusak cannot be lent, availability drops', async () => {
  const { app, store, cookie } = await installAndLogin();
  const created = await app.request('/api/records', withCookie(cookie, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Buku Uji', author: 'Penulis', copies: 2 }),
  }));
  expect(created.status).toBe(201);
  const record = await created.json();
  const { publicIdFor } = await import('../src/catalog-ui.js');
  const cfg = await store.getConfig();
  const pub = publicIdFor(cfg.appSecret, record.id);
  const editPage = await app.request(`/katalog/${pub}/edit`, withCookie(cookie));
  expect(editPage.status).toBe(200);
  const html = await editPage.text();
  expect(html).toContain('Status Eksemplar');
  const anon = await app.request(`/katalog/${pub}/edit`);
  expect(anon.status).toBe(302);
  const saved = await app.request(`/katalog/${pub}/edit`, withCookie(cookie, form({
    recordVersion: editVersion(html),
    title: 'Buku Uji Revisi', author: 'Penulis', publisher: '', year: '2020', isbn: '',
    classification: '813', shelf: 'Rak A1', copies: '2', documentUrl: '', status_1: 'rusak', status_2: '',
  })));
  expect(saved.status).toBe(302);
  const [stored] = (await store.listRecords()).filter(r => r.id === record.id);
  expect(stored.title).toBe('Buku Uji Revisi');
  expect(stored.shelf).toBe('Rak A1');
  expect(stored.copyStatus).toEqual({ 1: 'rusak' });
  const { catalogSnapshot } = await import('../src/catalog-ui.js');
  const item = catalogSnapshot(await store.circulationSnapshot()).find(i => i.record.id === record.id);
  expect(item.available).toBe(1);
  const { checkoutCopy } = await import('../src/circulation.js');
  const memberId = '11111111-1111-4111-8111-111111111111';
  expect(() => checkoutCopy(
    { records: [stored], members: [{ id: memberId }], loans: [] },
    { loanId: '22222222-2222-4222-8222-222222222222', memberId, recordId: record.id, copyNumber: 1, copyVersion: 0 },
  )).toThrow('berstatus rusak');
});

test('edit invariant: shrink below loan history / status on active refused, no write (Dot #72 P1)', async () => {
  const { app, store, cookie } = await installAndLogin();
  const created = await app.request('/api/records', withCookie(cookie, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Buku Riwayat', author: 'Penulis', copies: 2 }),
  }));
  const record = await created.json();
  const { publicIdFor, catalogSnapshot } = await import('../src/catalog-ui.js');
  const { randomUUID } = await import('node:crypto');
  const cfg = await store.getConfig();
  const pub = publicIdFor(cfg.appSecret, record.id);
  const { revision } = await store.circulationSnapshot();
  const member = await store.createMember({ code: 'AG-72', name: 'Dewi' }, revision);
  // Borrow + return copy 2: history now pins copies >= 2 forever.
  const loan = await store.checkout(
    { loanId: randomUUID(), memberId: member.id, recordId: record.id, copyNumber: 2, copyVersion: 0 }, revision);
  await store.checkin(loan.id, revision);
  const recordVersion = editVersion(await (await app.request(`/katalog/${pub}/edit`, withCookie(cookie))).text());
  const shrink = await app.request(`/katalog/${pub}/edit`, withCookie(cookie, form({
    recordVersion,
    title: 'Buku Riwayat', author: 'Penulis', publisher: '', year: '', isbn: '',
    classification: '', shelf: '', copies: '1', documentUrl: '', status_1: '',
  })));
  expect(shrink.status).toBe(409);
  expect(await shrink.text()).toContain('riwayat pinjaman');
  let [stored] = (await store.listRecords()).filter(r => r.id === record.id);
  expect(stored.copies).toBe(2);
  // Restart + backup round-trip still validate (the P1 corruption path).
  const { validateBackup } = await import('../src/store.js');
  expect(validateBackup(await store.exportAll())).toBeTruthy();
  // Race shape: checkout lands after the edit snapshot; store rechecks.
  const active = await store.checkout(
    { loanId: randomUUID(), memberId: member.id, recordId: record.id, copyNumber: 2, copyVersion: 1 }, revision);
  const conflict = await app.request(`/katalog/${pub}/edit`, withCookie(cookie, form({
    recordVersion, title: 'Diganti', author: 'Penulis', copies: '2', status_1: '', status_2: 'rusak',
  })));
  expect(conflict.status).toBe(409);
  expect(await conflict.text()).toContain('statusnya tidak dapat diubah sampai kembali');
  await expect(store.updateRecord(record.id,
    { title: 'Diganti', author: 'Penulis', copies: 1, shelf: '', copyStatus: {} }))
    .rejects.toMatchObject({ status: 409 });
  await expect(store.updateRecord(record.id,
    { title: 'Diganti', author: 'Penulis', copies: 2, shelf: '', copyStatus: { 2: 'rusak' } }))
    .rejects.toMatchObject({ status: 409 });
  [stored] = (await store.listRecords()).filter(r => r.id === record.id);
  expect(stored.title).toBe('Buku Riwayat');
  expect(stored.copyStatus).toBeUndefined();
  // Availability: active + rusak on the same copy counts once (Mia P3).
  await store.checkin(active.id, revision);
  await store.updateRecord(record.id,
    { title: 'Buku Riwayat', author: 'Penulis', copies: 2, shelf: 'Rak B2', copyStatus: { 1: 'rusak' } });
  const loan1 = await store.checkout(
    { loanId: randomUUID(), memberId: member.id, recordId: record.id, copyNumber: 2, copyVersion: 2 }, revision)
    .catch(e => e);
  expect(loan1.copyNumber).toBe(2);
  const item = catalogSnapshot(await store.circulationSnapshot()).find(i => i.record.id === record.id);
  expect(item.available).toBe(0); // copy1 rusak, copy2 on loan
  const { copiesView } = await import('../src/circulation-ui.js');
  [stored] = (await store.listRecords()).filter(r => r.id === record.id);
  const view = copiesView(stored, (await store.circulationSnapshot()).loans);
  expect(view).toContain('Rusak');
  expect(view).toContain('Dipinjam');
});

test('availability labels, backup shelf/copyStatus validation, demo not editable (#72 P2/P3)', async () => {
  const { app, store, cookie } = await installAndLogin();
  const { publicIdFor, catalogSnapshot, catalogView } = await import('../src/catalog-ui.js');
  const { validateBackup } = await import('../src/store.js');
  const cfg = await store.getConfig();
  const created = await app.request('/api/records', withCookie(cookie, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Satu Rusak', author: 'Penulis', copies: 1 }),
  }));
  const record = await created.json();
  await store.updateRecord(record.id,
    { title: 'Satu Rusak', author: 'Penulis', copies: 1, shelf: 'Rak C1', copyStatus: { 1: 'rusak' } });
  const items = catalogSnapshot(await store.circulationSnapshot());
  const html = catalogView(items, {}, true, cfg.appSecret);
  expect(html).toContain('Tidak tersedia');
  const detail = await app.request(`/katalog/${publicIdFor(cfg.appSecret, record.id)}`);
  expect(await detail.text()).toContain('Tidak tersedia untuk dipinjam');
  // Backup validation bounds shelf + copyStatus shape.
  const backup = await store.exportAll();
  const withRecord = patch => structuredClone({ ...backup, records: backup.records.map(r => r.id === record.id ? { ...r, ...patch } : r) });
  expect(() => validateBackup(withRecord({ shelf: { evil: 1 } }))).toThrow();
  expect(() => validateBackup(withRecord({ shelf: 'x'.repeat(65) }))).toThrow();
  expect(() => validateBackup(withRecord({ copyStatus: { 1: 'junk' } }))).toThrow();
  expect(() => validateBackup(withRecord({ copyStatus: { 99999: 'rusak' } }))).toThrow();
  expect(() => validateBackup(withRecord({ copyStatus: ['rusak'] }))).toThrow();
  expect(() => validateBackup(withRecord({ shelf: 'Rak C1', copyStatus: { 1: 'hilang' } }))).not.toThrow();
  // Demo placeholder cannot be edited into a real book.
  const demo = (await store.listRecords()).find(r => r.kind === 'demo');
  const demoPub = publicIdFor(cfg.appSecret, demo.id);
  expect((await app.request(`/katalog/${demoPub}/edit`, withCookie(cookie))).status).toBe(404);
  const rename = await app.request(`/katalog/${demoPub}/edit`, withCookie(cookie, form({
    title: 'Buku Asli', author: 'Penulis', publisher: '', year: '', isbn: '',
    classification: '', shelf: '', copies: '1', documentUrl: '', status_1: '',
  })));
  expect(rename.status).toBe(404);
  expect((await store.listRecords()).find(r => r.id === demo.id).title).toBe(demo.title);
  expect(html).not.toContain(`/katalog/${demoPub}/edit`);
  // MCP inference ignores junk status values (whitelist via copyStatusOf).
  const { resolveCopy } = await import('../src/mcp/circulation.js');
  const junk = { ...record, copies: 1, copyStatus: { 1: 'junk' } };
  expect(resolveCopy({ records: [junk], loans: [] }, cfg, { recordId: demoPub === 'x' ? '' : publicIdFor(cfg.appSecret, record.id) })?.copyNumber).toBe(1);
});

test('copyStatusOf decodes raw MariaDB JSON string rows (Dot #72 R2 P2)', async () => {
  const { checkoutCopy, copyStatusOf } = await import('../src/circulation.js');
  const memberId = '11111111-1111-4111-8111-111111111111';
  const raw = { id: 'rec-raw', kind: 'book', copies: 2, copyStatus: '{"2":"rusak"}' };
  expect(copyStatusOf(raw, 2)).toBe('rusak');
  expect(copyStatusOf({ ...raw, copyStatus: 'not json' }, 2)).toBeNull();
  const returned = { id: '33333333-3333-4333-8333-333333333333', memberId, recordId: 'rec-raw', copyNumber: 2, returnedAt: '2026-12-01T00:00:00.000Z' };
  expect(() => checkoutCopy(
    { records: [raw], members: [{ id: memberId }], loans: [returned] },
    { loanId: '22222222-2222-4222-8222-222222222222', memberId, recordId: 'rec-raw', copyNumber: 2, copyVersion: 1 },
  )).toThrow('berstatus rusak');
});
