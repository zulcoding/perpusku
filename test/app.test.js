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
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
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
  const login = await app.request('/login', form({ username: overrides.username || 'admin', password: overrides.password || 'password123' }));
  expect(login.status).toBe(302);
  return { app, store: actualStore, cookie: cookieFrom(login) };
};
const withCookie = (cookie, init = {}) => ({ ...init, headers: { ...(init.headers || {}), cookie } });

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
  expect((await app.request('/')).headers.get('location')).toContain('/login');
  expect((await app.request('/login', form({ username: 'admin', password: 'wrong-password' }))).status).toBe(401);

  const protectedRequests = [
    app.request('/api/records'),
    app.request('/api/records', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
    app.request('/api/backup'),
    app.request('/api/restore', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }),
    app.request('/api/books/import', { method: 'POST', headers: { 'content-type': 'text/csv' }, body: 'judul,pengarang\nA,B' }),
    app.request('/api/books/seed', { method: 'POST' })
  ];
  for (const response of await Promise.all(protectedRequests)) expect(response.status).toBe(401);

  const login = await app.request('/login', form({ username: 'admin', password: 'password123' }));
  const cookie = cookieFrom(login);
  expect(cookie).toStartWith('session=');
  expect(login.headers.get('set-cookie')).toContain('HttpOnly');
  expect(login.headers.get('set-cookie')).toContain('SameSite=Lax');
  expect((await app.request('/', { headers: { cookie } })).status).toBe(200);
  expect((await app.request('/', { headers: { cookie: 'session=forged.invalid' } })).headers.get('location')).toContain('/login');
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

  const target = await installAndLogin({ env: { BOOTSTRAP_SECRET: 'target-secret' }, overrides: { bootstrap: 'target-secret', username: 'temporary', libraryName: 'Target Tidak Boleh Berubah', profile: 'small' } });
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

test('catalog search is authenticated, case-insensitive, escaped, and covers imported metadata', async () => {
  const { app, cookie } = await installAndLogin();
  await app.request('/api/books/import', withCookie(cookie, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify([
      { judul: 'Jejak <Rempah> Nusantara', pengarang: 'Rahma Pratiwi', penerbit: 'Pustaka Bahari', tahun: 2023, isbn: '9786029876543', klasifikasi: '959.8', eksemplar: 4 },
      { judul: 'Arsitektur Tropis Indonesia', pengarang: 'Budi Pranoto', penerbit: 'Nusa Ilmu', tahun: 2022, isbn: '9786231234568', klasifikasi: '720.9598', eksemplar: 2 }
    ])
  }));
  expect((await app.request('/katalog?q=Rempah')).headers.get('location')).toContain('/login');

  for (const [query, title] of [['RAHMA', 'Jejak &lt;Rempah&gt; Nusantara'], ['Bahari', 'Jejak &lt;Rempah&gt; Nusantara'], ['9786231234568', 'Arsitektur Tropis Indonesia'], ['720.9598', 'Arsitektur Tropis Indonesia']]) {
    const response = await app.request(`/katalog?q=${encodeURIComponent(query)}`, { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(title);
  }
  const noMatch = await (await app.request('/katalog?q=tidak-ada-sama-sekali', { headers: { cookie } })).text();
  expect(noMatch).toContain('Tidak ada buku yang cocok');
  expect(noMatch).not.toContain('Jejak &lt;Rempah&gt; Nusantara');
});

test('PustakaKu pages render after login and settings remain protected', async () => {
  const dir = await tempDir('pk-ui-');
  const app = createApp(new FileStore(dir), {});
  const installer = await (await app.request('/install')).text();
  expect(installer).toContain('PustakaKu');
  expect(installer).toContain('Jenis Perpustakaan');
  expect(installer).toContain('Akun Admin');
  expect(installer).toContain('Hanya mengisi formulir');
  await app.request('/install', form(installValues({ libraryName: 'Perpus UI', profile: 'pemda' })));
  const login = await app.request('/login', form({ username: 'admin', password: 'password123' }));
  const cookie = cookieFrom(login);
  const checks = { '/': 'Peringatan Keterlambatan', '/sirkulasi': 'Pindai / ketik kode', '/katalog': 'Contoh Buku Demo', '/anggota': 'Daftar Anggota', '/laporan': 'Peminjaman per Kategori', '/pengaturan': 'Aturan Peminjaman' };
  for (const [path, needle] of Object.entries(checks)) {
    const response = await app.request(path, { headers: { cookie } });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(needle);
    expect(html).toContain('bottomnav');
    expect(html).toContain('Plus Jakarta Sans');
  }

  expect((await app.request('/pengaturan', form({ libraryName: 'Tanpa Auth', profile: 'small' }))).headers.get('location')).toContain('/login');
  const update = await app.request('/pengaturan', withCookie(cookie, form({ libraryName: 'Perpus Baru', address: 'Alamat Baru', hours: '09.00–17.00', phone: '021-999', email: 'baru@example.id', profile: 'small' })));
  expect(update.status).toBe(302);
  const backup = await (await app.request('/api/backup', { headers: { cookie } })).json();
  expect(backup.data.config).toMatchObject({ libraryName: 'Perpus Baru', address: 'Alamat Baru', hours: '09.00–17.00', phone: '021-999', email: 'baru@example.id', profile: 'small' });
});

test('Node server uses an isolated no-network environment, serves health, and exits cleanly', async () => {
  const dataDir = await tempDir('pk-node-smoke-');
  const inheritedEnv = { ...process.env, DATABASE_URL: 'mysql://must-not-be-inherited.invalid/test' };
  const childEnv = { ...inheritedEnv, PORT: '0', HOST: '127.0.0.1', DATA_DIR: dataDir };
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
