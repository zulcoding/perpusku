import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { FileStore } from '../src/store.js';

const origin = 'https://library.example.test';
const sibling = 'https://sibling.example.test';
const sameOrigin = { origin, 'sec-fetch-site': 'same-origin' };
const sameSite = { origin: sibling, 'sec-fetch-site': 'same-site' };
const cli = { 'x-pustakaku-client': '1' };
const credentials = { username: 'admin', password: 'password123' };
const installFields = { ...credentials, password2: credentials.password, libraryName: 'Perpus Uji', profile: 'school' };
const form = fields => ({ body: new URLSearchParams(fields) });
const json = data => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
const cookieFrom = response => response.headers.get('set-cookie')?.split(';')[0];
const snapshot = async store => ({ data: await store.exportAll(), live: await store.getConfigSnapshot() });

async function fixture(run, env = {}, requestOrigin = origin) {
  const dir = await mkdtemp(join(tmpdir(), 'pk-csrf-'));
  try {
    const store = new FileStore(dir);
    const app = createApp(store, env);
    const request = (path, init) => app.request(requestOrigin + path, init);
    const post = (path, init, headers = sameOrigin) => request(path, { method: 'POST', ...init, headers: { ...init.headers, ...headers } });
    await run({ store, request, post });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

async function installAndLogin(post) {
  expect((await post('/install', form(installFields))).status).toBe(302);
  const login = await post('/login', form(credentials));
  expect(login.status).toBe(302);
  return cookieFrom(login);
}

function field(html, name) {
  const match = html.match(new RegExp(`name="${name}" value="([^"]+)"`));
  expect(match, `missing form field ${name}`).not.toBeNull();
  return match[1];
}

async function expectBlocked(response, store, before, label) {
  expect(response.status, label).toBe(403);
  expect(await response.text(), label).toBe('Forbidden');
  expect(response.headers.get('set-cookie'), label).toBeNull();
  expect(await snapshot(store), label).toEqual(before);
}

test('installer and login reject sibling-origin forms before creating state or setting a cookie', () => fixture(async ({ store, post }) => {
  const empty = await snapshot(store);
  await expectBlocked(await post('/install', form(installFields), sameSite), store, empty, '/install');
  const installed = await post('/install', form(installFields));
  expect(installed.status).toBe(302);
  expect((await store.getConfig()).installed).toBe(true);
  const before = await snapshot(store);
  await expectBlocked(await post('/login', form(credentials), sameSite), store, before, '/login');
  const login = await post('/login', form(credentials));
  expect(login.status).toBe(302);
  expect(cookieFrom(login)).toStartWith('session=');
}));

test('every staff POST blocks sibling origin before any state change, and accepts the same-origin request', () => fixture(async ({ store, post, request }) => {
  const cookie = await installAndLogin(post);
  const submit = async (path, init, status, label = path) => {
    const before = await snapshot(store);
    await expectBlocked(await post(path, init, { ...sameSite, cookie }), store, before, label);
    const accepted = await post(path, init, { ...sameOrigin, cookie });
    expect(accepted.status, label).toBe(status);
    return accepted;
  };
  const getField = async (path, name) => field(await (await request(path, { headers: { cookie } })).text(), name);

  await submit('/pengaturan', form({ libraryName: 'Perpus Baru' }), 302);
  expect((await store.getConfig()).libraryName).toBe('Perpus Baru');
  await submit('/pengaturan/reset-jenis', form({ newProfile: 'small', password: credentials.password, confirm: 'yes' }), 302);
  expect((await store.getConfig()).profile).toBe('small');
  await submit('/pengaturan/tema', form({ theme: 'arunika' }), 302);
  expect((await store.getConfig()).theme).toBe('arunika');

  const upload = new FormData();
  upload.set('file', new File(['judul,pengarang\nBuku Impor,Penulis'], 'books.csv', { type: 'text/csv' }));
  const imported = await submit('/api/books/import?redirect=1', { body: upload }, 302);
  expect(imported.headers.get('location')).toContain('imported=1');
  const seeded = await submit('/api/books/seed', {}, 200);
  expect(await seeded.json()).toMatchObject({ inserted: 20 });
  const created = await submit('/api/records', json({ title: 'Buku Pinjam', author: 'Penulis' }), 201);
  const { id } = await created.json();

  const code = 'AG-001';
  const member = { code, name: 'Anggota Uji', csrf: await getField('/anggota', 'csrf') };
  await submit('/anggota', form(member), 303);
  expect((await store.circulationSnapshot()).members).toEqual([expect.objectContaining({ code })]);

  for (const [mode, label] of [['pinjam', 'checkout'], ['kembali', 'checkin']]) {
    const csrf = await getField(`/sirkulasi?mode=${mode}`, 'csrf');
    const scan = await submit('/sirkulasi/pindai', form({ csrf, mode, member: code, book: `${id}:1` }), 200, `scan ${label}`);
    const preview = field(await scan.text(), 'preview');
    await submit('/sirkulasi', form({ preview }), 303, label);
    const { loans } = await store.circulationSnapshot();
    expect(loans).toEqual([expect.objectContaining({ recordId: id, returnedAt: mode === 'pinjam' ? null : expect.any(String) })]);
  }

  const backup = await store.exportAll();
  backup.config.libraryName = 'Perpus dari Cadangan';
  backup.config.theme = 'lontar';
  backup.records = [];
  backup.members = [];
  backup.loans = [];
  await submit('/api/restore', json({ data: backup }), 200);
  expect(await store.exportAll()).toEqual(backup);

  const epoch = (await store.getConfig()).sessionEpoch;
  const logout = await submit('/logout', form({}), 303);
  expect(logout.headers.get('set-cookie')).toMatch(/^session=;.*Max-Age=0/i);
  expect((await store.getConfig()).sessionEpoch).not.toBe(epoch);
  expect((await request('/api/records', { headers: { cookie } })).status).toBe(401);
}));

test('POST metadata fails closed and unmarked CLI requests cannot rely on cookies alone', () => fixture(async ({ store, post, request }) => {
  const cookie = await installAndLogin(post);
  const settings = form({ libraryName: 'Perpus Baru' });
  const before = await snapshot(store);
  const denied = [
    {}, { 'x-pustakaku-client': '0' },
    { origin: sibling }, { origin: 'null' }, { origin: '' },
    { origin: 'http://library.example.test' }, { origin: `${origin}:8080` },
    { 'sec-fetch-site': 'same-site' }, { 'sec-fetch-site': 'cross-site' },
    { ...cli, 'sec-fetch-site': 'none' }, { 'sec-fetch-site': 'unknown' },
    { ...cli, origin: sibling }, { ...cli, 'sec-fetch-site': 'same-site' },
    { origin, 'sec-fetch-site': 'same-site' }, { ...sameOrigin, origin: sibling },
    { origin: sibling, forwarded: 'host=sibling.example.test;proto=https', 'x-forwarded-host': 'sibling.example.test', 'x-forwarded-proto': 'https' }
  ];
  for (const headers of denied) {
    await expectBlocked(await post('/pengaturan', settings, { ...headers, cookie }), store, before, JSON.stringify(headers));
  }
  const preflight = await request('/pengaturan', { method: 'OPTIONS', headers: {
    origin: sibling, 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-pustakaku-client'
  } });
  expect(preflight.headers.get('access-control-allow-origin')).toBeNull();
  expect((await post('/api/books/seed', {}, cli)).status).toBe(401);
  for (const headers of [{ origin }, { 'sec-fetch-site': 'same-origin' }, cli]) {
    expect((await post('/pengaturan', settings, { cookie, ...headers })).status, JSON.stringify(headers)).toBe(302);
  }
}));

test('configured public origin matches browser POSTs behind TLS termination, not the internal origin', () => fixture(async ({ store, post }) => {
  expect((await post('/install', form(installFields))).status).toBe(302);
  const before = await snapshot(store);
  const internal = { ...sameOrigin, origin: 'http://127.0.0.1:3000' };
  await expectBlocked(await post('/login', form(credentials), internal), store, before, 'internal origin');
  const login = await post('/login', form(credentials));
  expect(login.status).toBe(302);
  expect(cookieFrom(login)).toStartWith('session=');
}, { PUBLIC_ORIGIN: origin }, 'http://127.0.0.1:3000'));
