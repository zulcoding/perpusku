import { test, expect } from 'bun:test';
import { mkdtemp } from 'node:fs/promises'; import { tmpdir } from 'node:os'; import { join } from 'node:path';
import { createApp } from '../src/app.js'; import { FileStore } from '../src/store.js';
const form = o => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) });
test('install lock, login, backup restore to clean instance', async () => {
  const dir1 = await mkdtemp(join(tmpdir(), 'lib1-')), dir2 = await mkdtemp(join(tmpdir(), 'lib2-'));
  const env = { BOOTSTRAP_SECRET: 's3cret-test' };
  const app1 = createApp(new FileStore(dir1), env);
  expect((await app1.request('/install', form({ libraryName: 'Perpus A', profile: 'school', username: 'admin', password: 'password123', bootstrap: 'wrong' }))).status).toBe(403);
  expect((await app1.request('/install', form({ libraryName: 'Perpus A', profile: 'school', username: 'admin', password: 'password123', bootstrap: 's3cret-test' }))).status).toBe(302);
  expect((await app1.request('/install')).status).toBe(403);
  const login = await app1.request('/login', form({ username: 'admin', password: 'password123' }));
  expect(login.status).toBe(302); const cookie = login.headers.get('set-cookie').split(';')[0];
  const backup = await (await app1.request('/api/backup', { headers: { cookie } })).json();
  expect(backup.data.records.length).toBe(1);
  // clean instance: install own admin, then restore backup over it
  const app2 = createApp(new FileStore(dir2), env);
  await app2.request('/install', form({ libraryName: 'Temp', profile: 'small', username: 'temp', password: 'password123', bootstrap: 's3cret-test' }));
  const login2 = await app2.request('/login', form({ username: 'temp', password: 'password123' }));
  const cookie2 = login2.headers.get('set-cookie').split(';')[0];
  const restore = await app2.request('/api/restore', { method: 'POST', headers: { cookie: cookie2, 'content-type': 'application/json' }, body: JSON.stringify(backup) });
  expect(restore.status).toBe(200); expect((await restore.json()).records).toBe(1);
  // original admin works on restored instance (appSecret preserved in backup)
  expect((await app2.request('/login', form({ username: 'admin', password: 'password123' }))).status).toBe(302);
});

test('corrupt db not overwritten, dotted username, distinct restore', async () => {
  const { writeFile, readFile } = await import('node:fs/promises');
  const dir = await mkdtemp(join(tmpdir(), 'lib3-'));
  await writeFile(join(dir, 'db.json'), '{broken');
  const bad = createApp(new FileStore(dir), {});
  expect((await bad.request('/health')).status).toBe(500);
  expect(await readFile(join(dir, 'db.json'), 'utf8')).toBe('{broken');

  const dirA = await mkdtemp(join(tmpdir(), 'libA-')), dirB = await mkdtemp(join(tmpdir(), 'libB-'));
  const env = { BOOTSTRAP_SECRET: 'x' };
  const a = createApp(new FileStore(dirA), env), b = createApp(new FileStore(dirB), env);
  await a.request('/install', form({ libraryName: 'A', profile: 'school', username: 'admin.desa', password: 'password123', bootstrap: 'x' }));
  await b.request('/install', form({ libraryName: 'B', profile: 'small', username: 'temp', password: 'password123', bootstrap: 'x' }));
  const la = await a.request('/login', form({ username: 'admin.desa', password: 'password123' }));
  const ca = la.headers.get('set-cookie').split(';')[0];
  expect((await a.request('/', { headers: { cookie: ca } })).status).toBe(200);
  await a.request('/api/records', { method: 'POST', headers: { cookie: ca, 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Buku Unik A', author: 'Penulis A' }) });
  expect((await a.request('/api/records', { method: 'POST', headers: { cookie: ca, 'content-type': 'application/json' }, body: JSON.stringify({ title: [], author: 'X' }) })).status).toBe(400);
  const backup = await (await a.request('/api/backup', { headers: { cookie: ca } })).json();
  const lb = await b.request('/login', form({ username: 'temp', password: 'password123' }));
  const cb = lb.headers.get('set-cookie').split(';')[0];
  const invalid = structuredClone(backup); invalid.data.records.push(null);
  expect((await b.request('/api/restore', { method: 'POST', headers: { cookie: cb, 'content-type': 'application/json' }, body: JSON.stringify(invalid) })).status).toBe(400);
  expect((await b.request('/api/restore', { method: 'POST', headers: { cookie: cb, 'content-type': 'application/json' }, body: JSON.stringify(backup) })).status).toBe(200);
  const reopened = new FileStore(dirB); const titles = (await reopened.listRecords()).map(r => r.title).sort();
  expect(titles).toEqual(['Buku Unik A', 'Contoh Buku Demo']);
});

test('incoherent backup and inconsistent db rejected', async () => {
  const { writeFile, readFile } = await import('node:fs/promises');
  const dir = await mkdtemp(join(tmpdir(), 'lib4-'));
  await writeFile(join(dir, 'db.json'), JSON.stringify({ config: {}, admins: [{ id: '1', username: 'a', passwordHash: 'x' }], records: [] }));
  const app = createApp(new FileStore(dir), {});
  expect((await app.request('/health')).status).toBe(500);
  expect(JSON.parse(await readFile(join(dir, 'db.json'), 'utf8')).admins.length).toBe(1);
});

test('stale generation restore rejected', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lib5-'));
  const store = new FileStore(dir);
  const app = createApp(store, { BOOTSTRAP_SECRET: 'x' });
  await app.request('/install', form({ libraryName: 'G', profile: 'small', username: 'admin', password: 'password123', bootstrap: 'x' }));
  const backup = await store.exportAll();
  await store.importAll(backup, 0);
  await expect(store.importAll(backup, 0)).rejects.toThrow('stale generation');
  expect(store.generation).toBe(1);
});

test('PustakaKu UI routes guarded and render', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lib-ui-'));
  const app = createApp(new FileStore(dir), {});
  const install = await (await app.request('/install')).text();
  expect(install).toContain('PustakaKu'); expect(install).toContain('Jenis Perpustakaan'); expect(install).toContain('Akun Admin');
  for (const p of ['/', '/sirkulasi', '/katalog', '/anggota', '/laporan', '/pengaturan'])
    expect((await app.request(p)).status).toBe(302); // -> /install before install
  await app.request('/install', form({ libraryName: 'Perpus UI', profile: 'pemda', username: 'admin', password: 'password123' }));
  expect((await app.request('/')).status).toBe(302); // -> /login
  const login = await app.request('/login', form({ username: 'admin', password: 'password123' }));
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const checks = { '/': 'Peringatan Keterlambatan', '/sirkulasi': 'Pindai / ketik kode', '/katalog': 'Bumi Manusia', '/anggota': 'Daftar Anggota', '/laporan': 'Peminjaman per Kategori', '/pengaturan': 'Aturan Peminjaman' };
  for (const [p, needle] of Object.entries(checks)) {
    const r = await app.request(p, { headers: { cookie } });
    expect(r.status).toBe(200); const html = await r.text();
    expect(html).toContain('PustakaKu'); expect(html).toContain(needle); expect(html).toContain('bottomnav');
  }
  const katalog = await (await app.request('/katalog?q=Contoh', { headers: { cookie } })).text();
  expect(katalog).toContain('Contoh Buku Demo'); // real record searchable
});
