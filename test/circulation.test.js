import { expect, jest, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { makeStore, FileStore, MySqlStore } from '../src/store.js';

const installFields = { libraryName: 'Perpus <Sahabat>', profile: 'school', address: 'Jl. Buku', hours: '08.00–16.00 WIB', adminName: 'Admin Pribadi', adminEmail: 'pribadi@example.id', username: 'admin', password: 'password123', password2: 'password123' };
const form = fields => ({ method: 'POST', body: new URLSearchParams(fields) });
const json = data => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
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

test('Arena landing exposes only library information and keeps staff pages protected', () => withFile(async store => {
  const before = createApp(store, {});
  expect((await before.request('/')).headers.get('location')).toBe('/install');
  const { app, request } = await setup(store);
  await addMember(request);
  for (const cookie of ['', 'session=invalid.signature', 'session=%Q1']) {
    const response = await app.request('/', { headers: { cookie } });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const html = await response.text();
    for (const label of ['Perpus &lt;Sahabat&gt;', 'Sekolah', 'Jl. Buku', '08.00–16.00 WIB', 'Ganti tema', 'href="/login"']) expect(html).toContain(label);
    for (const label of ['<h1>Dashboard', 'Admin Pribadi', 'pribadi@example.id', 'Dewi &lt;Pemustaka&gt;']) expect(html).not.toContain(label);
  }
  for (const path of ['/anggota', '/sirkulasi', '/katalog']) expect((await app.request(path)).headers.get('location')).toBe('/login');
  for (const path of ['/anggota', '/sirkulasi/pindai', '/sirkulasi']) {
    expect((await app.request(path, form({}))).headers.get('location')).toBe('/login');
    expect((await request(path, form({}))).status).toBe(403);
  }
  expect(await (await request('/')).text()).toContain('<h1>Dashboard</h1>');
  expect((await store.circulationSnapshot()).members).toHaveLength(1);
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
  const data = await store.exportAll();
  const returned = data.records.find(r => r.title === 'Contoh Buku Demo');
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
    expect(banner).toBe(`<strong>${label}</strong> Buku Bersama • Dewi &lt;Pemustaka&gt; (<code>${card}</code>)`);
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
  const record = (await store.listRecords()).find(r => r.title === 'Contoh Buku Demo');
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
  const copy = `${(await store.listRecords())[0].id}:1`;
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
  const copy = `${(await store.listRecords())[0].id}:1`;
  expect((await commit(request, await loanToken(request, copy))).status).toBe(303);
  const before = (await backup(request)).data;

  const reset = await request('/pengaturan/reset-jenis', form({ newProfile: 'small', password: 'password123', confirm: 'yes' }));
  expect(reset.status).toBe(302);
  expect((await backup(request)).data).toEqual({ ...before, config: { ...before.config, profile: 'small' } });
  expect(await (await app.request('/')).text()).toContain('<span class="badge accent">Kecil / Desa</span>');
  expect((await commit(request, await returnToken(request, copy))).status).toBe(303);
}));

test('FileStore serializes competing confirms and rejects an expired preview', () => withFile(async store => {
  const { request } = await setup(store);
  await addMember(request);
  const copy = `${(await store.listRecords())[0].id}:1`;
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
  const copy = `${(await store.listRecords())[0].id}:1`;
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

const sqlTestUrl = process.env.CIRCULATION_TEST_MYSQL_URL;
// Opt-in: a disposable empty DB is mandatory; the test never drops existing tables.
async function withSql(fn) {
  const stores = [];
  const open = () => { const store = makeStore({ DATABASE_URL: sqlTestUrl }); stores.push(store); return store; };
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection(sqlTestUrl);
  try {
    const [tables] = await conn.query('SHOW TABLES');
    expect(tables, 'use a dedicated empty DB').toEqual([]);
    try { await fn(open(), open); }
    finally {
      await Promise.all(stores.map(store => store.pool?.end()));
      await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config');
    }
  } finally { await conn.end(); }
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
