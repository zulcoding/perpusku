import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac, randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { IMPORT_CHUNK_SIZE } from '../src/book-import.js';
import { INSTALL_DEMO } from '../src/demo-record.js';
import { FileStore, hashPw } from '../src/store.js';

const credentials = { username: 'admin', password: 'test-password' };
const origin = 'http://localhost';
const post = (fields, cookie, headers) => ({ method: 'POST', body: new URLSearchParams(fields), headers: { origin, ...(cookie && { cookie }), ...headers } });
const auth = cookie => ({ headers: { cookie } });
const json = (body, cookie) => ({ method: 'POST', body: JSON.stringify(body), headers: { origin, cookie, 'content-type': 'application/json' } });
const book = (title, year, classification, copies) => ({ id: randomUUID(), title, author: 'Tim Perpustakaan', kind: 'book', year, classification, copies });

async function fixture(fn, legacy = false) {
  const dir = await mkdtemp(join(tmpdir(), 'pk-theme-settings-'));
  const store = new FileStore(dir);
  const app = createApp(store, {});
  try {
    if (legacy) await store.install({ installed: true, libraryName: 'Pustaka Uji', profile: 'school', appSecret: randomUUID() }, credentials.username, hashPw(credentials.password), INSTALL_DEMO);
    else expect((await app.request('/install', post({ ...credentials, password2: credentials.password, profile: 'school', libraryName: 'Pustaka Uji' }))).status).toBe(302);
    await fn({ app, store, reopen: () => createApp(new FileStore(dir), {}) });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

async function login(app) {
  const response = await app.request('/login', post(credentials));
  expect(response.status).toBe(302);
  return response.headers.get('set-cookie').split(';')[0];
}

test('settings picker switches all three presentations without changing data or catalog behavior', () => fixture(async ({ app, store, reopen }) => {
  const data = await store.exportAll();
  const old = book('Alfa Membaca', 2017, 'Fiksi', 2);
  const newer = book('Zebra Membaca', 2025, 'Fiksi', 1);
  const borrowed = book('Beta Membaca', 2026, 'Fiksi', 1);
  const other = book('Gamma Membaca', 2024, 'Sains', 1);
  data.records.push(old, newer, borrowed, other);
  const memberId = randomUUID();
  data.members.push({ id: memberId, name: 'Pengguna Privat', code: 'AG-001', createdAt: '2025-08-01T00:00:00.000Z' });
  data.loans.push({ id: randomUUID(), memberId, recordId: borrowed.id, copyNumber: 1, loanedAt: '2025-10-01T00:00:00.000Z', dueAt: '2025-10-15T00:00:00.000Z', returnedAt: null });
  await store.importAll(data);
  const cookie = await login(app);
  const catalogURL = '/katalog?q=Membaca&kind=book&kategori=Fiksi&sort=terbaru&tersedia=1';
  const get = async (path, theme, options, target = app) => {
    const response = await target.request(path, options);
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain(`data-theme="${theme}"`);
    return html;
  };
  const readCatalog = async theme => {
    const html = await get(catalogURL, theme);
    expect(html).toContain('2 dari 4 judul');
    expect([...html.matchAll(/<div class="book-title"><h3>(?:<a[^>]*>)?([^<]+)<\/(?:a><\/)?h3>/g)].map(match => match[1])).toEqual([newer.title, old.title]);
    return html.match(/<form class="card catalog-form"[\s\S]+?(?=<\/main>)/)[0];
  };
  const readLanding = async theme => {
    const html = await get('/', theme);
    expect(html).toContain(`data-landing="${theme}"`);
    expect(html).not.toContain('Pengguna Privat');
    expect(html).not.toContain(INSTALL_DEMO.title);
    const stats = [...html.matchAll(/<div class="num">(\d+)<\/div><div class="lbl">([^<]+)<\/div>/g)].map(([, n, label]) => [label, n]);
    expect(Object.fromEntries(stats)).toEqual({ 'Total Judul': '4', 'Total Eksemplar': '5', Anggota: '1', 'Eksemplar Tersedia': '4' });
  };
  await readLanding('editorial');
  const originalCatalog = await readCatalog('editorial');
  const initial = await app.request('/pengaturan/tema', post({ theme: 'arunika' }));
  expect(initial.headers.get('location')).toBe('/login');
  for (const params of [{}, { theme: 'Lontar' }, { theme: 'rindang' }, { theme: 'teduh' }, { theme: 'senja' }, { theme: '__proto__' }, [['theme', 'lontar'], ['theme', 'arunika']]]) {
    expect((await app.request('/pengaturan/tema', post(params, cookie))).status).toBe(400);
  }
  expect((await app.request('/pengaturan/tema', post({ theme: 'arunika' }, cookie, { 'sec-fetch-site': 'same-site' }))).status).toBe(403);
  expect((await app.request('/pengaturan/tema?theme=arunika', auth(cookie))).status).toBe(404);
  expect(await store.exportAll()).toEqual(data);

  let expectedRevision = 0;
  for (const theme of ['arunika', 'lontar', 'editorial']) {
    const save = await app.request('/pengaturan/tema', post({ theme, libraryName: 'Tidak boleh berubah', profile: 'pemda' }, cookie, { 'sec-fetch-site': 'same-origin' }));
    expect(save.status).toBe(302);
    expect(save.headers.get('location')).toBe('/pengaturan');
    const settings = await get('/pengaturan', theme, auth(cookie), reopen());
    expect(settings).toContain(`name="theme" value="${theme}" checked`);
    expect([...settings.matchAll(/name="theme" value="([^"]+)"/g)].map(match => match[1])).toEqual(['editorial', 'lontar', 'arunika']);
    // Slice 3: picker also appends a theme revision ledger entry and
    // clears any custom package; library data itself is untouched.
    expectedRevision++;
    const exported = await store.exportAll();
    const { themeRevision, themeRevisions, activeThemePackage, activeThemeDigest, ...restConfig } = exported.config;
    expect({ ...exported, config: restConfig }).toEqual({ ...data, config: { ...data.config, theme } });
    expect(themeRevision).toBe(expectedRevision);
    expect(themeRevisions).toHaveLength(expectedRevision);
    expect(themeRevisions.at(-1)).toMatchObject({ revision: expectedRevision, themeId: theme, package: null, action: 'apply-builtin' });
    expect(activeThemePackage).toBeNull();
    expect(activeThemeDigest).toBeNull();
    expect(await readCatalog(theme)).toBe(originalCatalog);
    await readLanding(theme);
    expect(await get('/login', theme)).toContain(theme === 'editorial' ? '<h1>Masuk Petugas</h1>' : '<h2>Masuk Petugas</h2>');
    expect(await get('/', theme, auth(cookie))).toContain('<h1>Ringkasan</h1>');
  }
}));

for (const theme of ['editorial', 'lontar', 'arunika']) {
  test(`${theme}: POST logout expires cookie and invalidates all sessions across restart and backup restore`, () => fixture(async ({ app, store, reopen }) => {
    if (theme !== 'editorial') await store.updateConfigFields({ theme });
    const cookie = await login(app);
    const otherDevice = await login(app);
    const backup = (await (await app.request('/api/backup', auth(cookie))).json()).data;
    const before = await store.getConfigSnapshot();
    expect(backup.config).not.toHaveProperty('sessionEpoch');
    const requestLogout = (session, headers) => app.request('/logout', post({}, session, headers));
    const get = await app.request('/logout', auth(cookie));
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('POST');
    expect(get.headers.get('set-cookie')).toBeNull();
    expect((await requestLogout(cookie, { origin: 'https://example.invalid' })).status).toBe(403);
    expect((await requestLogout(cookie, { 'sec-fetch-site': 'same-site' })).status).toBe(403);
    expect((await requestLogout()).status).toBe(303);
    expect(await store.getConfigSnapshot()).toEqual(before);

    const staff = await (await app.request('/sirkulasi', auth(cookie))).text();
    expect(staff).toContain(`data-theme="${theme}"`);
    const logout = staff.match(/<form[^>]+method="post" action="\/logout">.*?<\/form>/s)?.[0];
    expect(logout).toContain('title="Keluar dari semua perangkat"');
    expect(logout).toContain('aria-label="Keluar dari semua perangkat"');
    expect(logout).toContain('<span>Keluar dari semua perangkat</span>');
    const loggedOut = await Promise.all([requestLogout(cookie), requestLogout(otherDevice)]);
    for (const response of loggedOut) {
      expect(response.status).toBe(303);
      expect(response.headers.get('location')).toBe('/login?keluar=1');
      expect(response.headers.get('set-cookie')).toMatch(/^session=;.*Max-Age=0.*Path=\/.*HttpOnly.*SameSite=Lax/i);
    }
    const after = await store.getConfigSnapshot();
    expect(after.config.sessionEpoch).not.toBe(before.config.sessionEpoch);
    expect(after.gen).toBe(before.gen + 1);
    expect(await store.exportAll()).toEqual(backup);
    const restarted = reopen();
    for (const oldCookie of [cookie, otherDevice]) {
      const response = await restarted.request('/sirkulasi', auth(oldCookie));
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('/login');
      expect((await restarted.request('/api/records', auth(oldCookie))).status).toBe(401);
      expect((await restarted.request('/pengaturan/tema', post({ theme }, oldCookie))).headers.get('location')).toBe('/login');
    }
    expect((await requestLogout(cookie)).status).toBe(303);
    expect(await store.getConfigSnapshot()).toEqual(after);
    const page = await (await app.request('/login?keluar=1')).text();
    expect(page).toContain(`data-theme="${theme}"`);
    expect(page).toContain('Anda sudah keluar.');
    expect(page).not.toContain('action="/logout"');
    const fresh = await login(app);
    expect(fresh).not.toBe(cookie);
    expect((await app.request('/sirkulasi', auth(fresh))).status).toBe(200);
    const staleNotice = await (await app.request('/login?keluar=1', auth(fresh))).text();
    expect(staleNotice).not.toContain('Anda sudah keluar.');
    expect((await app.request('/api/records', auth(fresh))).status).toBe(200);
    const data = { ...backup, config: { ...backup.config, sessionEpoch: before.config.sessionEpoch } };
    expect((await app.request('/api/restore', json(data, fresh))).status).toBe(200);
    expect((await app.request('/api/records', auth(cookie))).status).toBe(401);
    expect((await app.request('/api/records', auth(fresh))).status).toBe(200);
  }));
}

for (const [path, makePost, reader] of [
  ['/api/books/import', cookie => ({ method: 'POST', headers: { origin, cookie, 'content-type': 'text/csv' }, body: 'judul,pengarang\nBuku Terlambat,Penulis' }), 'text'],
  ['/api/books/import?redirect=1', cookie => {
    const body = new FormData();
    body.set('file', new File(['judul,pengarang\nBuku Terlambat,Penulis'], 'koleksi.csv', { type: 'text/csv' }));
    return { method: 'POST', headers: { origin, cookie }, body };
  }, 'formData'],
  ['/api/records', cookie => json({ title: 'Buku Terlambat', author: 'Penulis' }, cookie), 'text'],
  ['/pengaturan', cookie => post({ libraryName: 'Nama Terlambat' }, cookie), 'arrayBuffer'],
  ['/pengaturan/tema', cookie => post({ theme: 'arunika' }, cookie), 'arrayBuffer']
]) {
  test(`${path}: logout while reading the body rejects the pending write`, () => fixture(async ({ app, store }) => {
    const cookie = await login(app);
    const otherDevice = await login(app);
    const before = await store.exportAll();
    const request = new Request(`http://localhost${path}`, makePost(cookie));
    const read = request[reader].bind(request);
    const { promise: reading, resolve: reachedBody } = Promise.withResolvers();
    const { promise: pending, resolve: resumeBody } = Promise.withResolvers();
    request[reader] = async () => { reachedBody(); await pending; return read(); };
    const write = app.request(request);
    try {
      await Promise.race([reading, write.then(r => { throw new Error(`Write returned ${r.status} without reading body`); })]);
      expect((await app.request('/logout', post({}, otherDevice))).status).toBe(303);
    } finally { resumeBody(); }
    const response = await write;
    expect(response.status).toBe(409);
    if (path === '/api/books/import') expect(await response.json()).toMatchObject({ code: 'STALE', inserted: 0, unprocessed: 1 });
    if (path.includes('?redirect=1')) expect(await response.text()).toContain('0 baris disimpan');
    expect(await store.exportAll()).toEqual(before);
  }));
}

for (const redirect of [false, true]) {
  test(`logout between import chunks reports only committed rows (${redirect ? 'form' : 'API'})`, () => fixture(async ({ app, store }) => {
    const cookie = await login(app);
    const otherDevice = await login(app);
    const before = await store.listRecords();
    const titles = Array.from({ length: IMPORT_CHUNK_SIZE + 1 }, (_, i) => `Buku Impor ${i}`);
    // First chunk: 99 new books and a duplicate; second chunk: 2 new books.
    const csv = ['judul,pengarang', `${before[0].title},${before[0].author}`, 'Tanpa Pengarang,', ...titles.map(title => `${title},Penulis`)].join('\n');
    const importRecords = store.importRecords.bind(store);
    let firstChunk = true;
    let recordsAtLogout;
    store.importRecords = async (...args) => {
      const result = await importRecords(...args);
      if (firstChunk) {
        firstChunk = false;
        expect((await app.request('/logout', post({}, otherDevice))).status).toBe(303);
        recordsAtLogout = await store.listRecords();
      }
      return result;
    };
    const path = '/api/books/import' + (redirect ? '?redirect=1' : '');
    const response = await app.request(path, { method: 'POST', headers: { origin, cookie, 'content-type': 'text/csv' }, body: csv });
    expect(response.status).toBe(409);
    const inserted = IMPORT_CHUNK_SIZE - 1;
    if (redirect) {
      expect(response.headers.get('location')).toBeNull();
      expect(await response.text()).toContain(`${inserted} baris disimpan sebelum impor dihentikan; 2 baris valid belum diproses.`);
    } else {
      expect(await response.json()).toMatchObject({ code: 'STALE', total: IMPORT_CHUNK_SIZE + 3, valid: IMPORT_CHUNK_SIZE + 2, inserted, skipped: 1, errors: 1, unprocessed: 2 });
    }
    const records = await store.listRecords();
    expect(records).toEqual(recordsAtLogout);
    expect(records.slice(before.length).map(r => r.title)).toEqual(titles.slice(0, inserted));
  }));
}

test('legacy cookie works before first logout, and restoring the legacy backup does not revive it', () => fixture(async ({ app, store }) => {
  const backup = await store.exportAll();
  const username = credentials.username;
  const signature = createHmac('sha256', backup.config.appSecret).update(username).digest('hex');
  const legacy = `session=${Buffer.from(username).toString('base64url')}.${signature}`;
  expect((await app.request('/laporan', auth(legacy))).status).toBe(200);
  expect((await app.request('/logout', post({}, legacy))).status).toBe(303);
  const fresh = await login(app);
  expect((await app.request('/api/restore', json(backup, fresh))).status).toBe(200);
  expect((await app.request('/laporan', auth(legacy))).headers.get('location')).toBe('/login');
}, true));
