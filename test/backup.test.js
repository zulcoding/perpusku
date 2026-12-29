import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { MAX_BACKUP_BYTES } from '../src/backup-routes.js';
import { FileStore, hashPw } from '../src/store.js';

const credentials = { username: 'admin', password: 'password-test' };
const agree = { password: credentials.password, saved: 'yes', confirm: 'yes' };
const cookie = response => response.headers.get('set-cookie')?.split(';')[0];
const previewToken = html => html.match(/name="preview" value="([^"]+)"/)?.[1];
const json = value => JSON.stringify(value);
const upload = (value, fields = {}) => {
  const form = new FormData();
  form.set('file', new Blob([typeof value === 'string' ? value : json(value)], { type: 'application/json' }), 'backup.json');
  for (const [name, content] of Object.entries(fields)) form.set(name, content);
  return form;
};

async function fixture(run) {
  const dir = await mkdtemp(join(tmpdir(), 'pk-recovery-'));
  try {
    const store = new FileStore(dir);
    const app = createApp(store, { NODE_ENV: 'production' });
    await store.install({ libraryName: 'Perpus Uji', profile: 'school', installed: true, appSecret: randomUUID() },
      credentials.username, hashPw(credentials.password), { title: 'Judul privat', author: 'Penulis', kind: 'book' });
    const { records, revision } = await store.circulationSnapshot();
    const member = await store.createMember({ name: 'Nama peminjam privat', code: 'KARTU-101' }, revision);
    await store.checkout({ loanId: randomUUID(), recordId: records[0].id, memberId: member.id, copyNumber: 1, copyVersion: 0 }, revision);
    const post = (path, body, auth = '', headers = {}) => app.request(path, {
      method: 'POST', headers: { cookie: auth, origin: 'http://localhost', ...headers }, body,
    });
    const session = cookie(await post('/login', new URLSearchParams(credentials)));
    expect(session).toStartWith('session=');
    const get = path => app.request(path, { headers: { cookie: session } });
    const preview = data => post('/cadangan/pratinjau', upload(data), session);
    const download = async () => {
      const response = await get('/api/backup');
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="perpusku-.*\.json"$/);
      expect(cookie(response)).toStartWith('perpusku_backup=');
      return { auth: session + '; ' + cookie(response), backup: await response.json() };
    };
    const restore = (data, token, auth, fields = {}) => post('/cadangan/pulihkan', upload(data, {
      ...agree, preview: token, ...fields,
    }), auth);
    await run({ store, app, get, post, session, download, preview, restore });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('only signed-in staff can preview or restore and requests remain same-origin', () => fixture(async ({ app, post, get, session }) => {
  for (const response of [await app.request('/cadangan'), await post('/cadangan/pratinjau'), await post('/cadangan/pulihkan')]) {
    expect(response.headers.get('location')).toBe('/login');
  }
  expect((await app.request('/api/backup')).status).toBe(401);
  for (const path of ['/cadangan/pratinjau', '/cadangan/pulihkan']) {
    expect((await post(path, '', session, { origin: 'https://elsewhere.example.org' })).status).toBe(403);
  }
  const res = await get('/cadangan');
  expect(res.headers.get('cache-control')).toBe('no-store');
  const html = await res.text();
  expect(html).toContain('href="/api/backup" download');
  expect(html).toContain('action="/cadangan/pratinjau"');
}));

test('staff restore compares counts, requires saved current data, exact preview, consent and current password, then signs everyone out', () => fixture(async ({ store, session, download, preview, restore, get }) => {
  const { backup } = await download();
  const source = structuredClone(backup);
  source.data.config.libraryName = 'Perpus <Pulih>';
  await store.addRecord({ title: 'Tambahan', kind: 'book', author: 'Penulis', copies: 2 });
  const before = await store.exportAll();
  const response = await preview(source);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const html = await response.text();
  expect(html).toContain('Perpus &lt;Pulih&gt;');
  expect(html).toContain('Eksemplar</th><td>3</td><td class="danger">1 <small>(−2)</small></td>');
  expect(html).toContain('Pinjaman aktif</th><td>1</td><td>1</td>');
  for (const value of [before.config.appSecret, before.admins[0].passwordHash, before.members[0].name, before.records[0].title]) {
    expect(html).not.toContain(value);
  }
  const token = previewToken(html);
  expect(token).toBeTruthy();
  expect((await restore(source, token, session)).status).toBe(409);
  const { auth } = await download();
  expect((await restore(source, token, auth, { confirm: '' })).status).toBe(400);
  expect((await restore(source, token, auth, { saved: '' })).status).toBe(409);
  expect((await restore(source, token, auth, { password: 'wrong' })).status).toBe(403);
  expect((await restore(backup, token, auth)).status).toBe(409);
  expect((await restore(source, '', auth)).status).toBe(409);
  expect(await store.exportAll()).toEqual(before);
  const committed = await restore(source, token, auth);
  expect(committed.status).toBe(200);
  expect(await committed.text()).toContain('Pemulihan berhasil');
  expect((await get('/cadangan')).headers.get('location')).toBe('/login');
  expect(await new FileStore(store.dir).exportAll()).toEqual(source.data);
}));

test('recovery rejects invalid, oversized or different-profile data before issuing a preview', () => fixture(async ({ store, preview, post, session }) => {
  const source = await store.exportAll();
  for (const [value, status] of [
    ['{"private-contents"', 400], [{ ...source, members: [] }, 400],
    [{ ...source, config: { ...source.config, profile: 'pemda' } }, 409],
    ['x'.repeat(MAX_BACKUP_BYTES + 1), 413],
  ]) {
    const response = await preview(value);
    expect(response.status).toBe(status);
    const html = await response.text();
    expect(html).not.toContain('private-contents');
    expect(html).not.toContain('name="preview"');
  }
  expect((await post('/api/restore', 'x'.repeat(MAX_BACKUP_BYTES + 1), session)).status).toBe(413);
  expect(await store.exportAll()).toEqual(source);
}));

test('a write during confirmation invalidates the restore even with the same staff session', () => fixture(async ({ store, restore, download, preview }) => {
  const { backup, auth } = await download();
  const token = previewToken(await (await preview(backup)).text());
  const importAll = store.importAll.bind(store);
  store.importAll = async (...args) => {
    await store.updateConfigFields({ libraryName: 'Perubahan bersamaan' });
    return importAll(...args);
  };
  expect((await restore(backup, token, auth)).status).toBe(409);
  expect((await store.getConfig()).libraryName).toBe('Perubahan bersamaan');
}));

test('legacy backups require separate explicit consent in staff UI and production JSON API', () => fixture(async ({ store, restore, download, preview, post, session }) => {
  const { backup, auth } = await download();
  const { members, loans, ...legacy } = backup.data;
  const html = await (await preview(legacy)).text();
  expect(html).toContain('Cadangan lama tanpa data sirkulasi');
  const token = previewToken(html);
  expect((await restore(legacy, token, auth)).status).toBe(400);
  expect((await post('/api/restore', json({ data: legacy }), session)).status).toBe(409);
  expect(await store.exportAll()).toEqual(backup.data);
  expect((await restore(legacy, token, auth, { confirmLegacy: 'yes' })).status).toBe(200);
  expect(await store.exportAll()).toEqual({ ...legacy, loans: [], members: [] });
}));

test('production JSON API still accepts legacy envelopes with confirmLegacy', () => fixture(async ({ store, post, session }) => {
  const { members, loans, ...legacy } = await store.exportAll();
  expect((await post('/api/restore', json({ data: legacy, confirmLegacy: true }), session)).status).toBe(200);
  expect(await store.exportAll()).toEqual({ ...legacy, loans: [], members: [] });
}));
