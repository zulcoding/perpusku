import { afterEach, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { FileStore } from '../src/store.js';

const repoRoot = join(import.meta.dir, '..');
const tempDirs = [];
const makeTempDir = async prefix => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

const form = values => ({
  method: 'POST',
  headers: { origin: 'http://localhost', 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(values)
});
const sparseInstall = (overrides = {}) => ({
  libraryName: 'Perpustakaan Regresi',
  profile: 'small',
  username: 'regression-admin',
  password: 'password123',
  password2: 'password123',
  ...overrides
});
const cookieFrom = response => response.headers.get('set-cookie')?.split(';')[0];
const authenticatedApp = async (overrides = {}) => {
  const dir = await makeTempDir('pk-regression-');
  const store = new FileStore(dir);
  const app = createApp(store, {});
  const values = sparseInstall(overrides);
  expect((await app.request('/install', form(values))).status).toBe(302);
  const login = await app.request('/login', form({ username: values.username, password: values.password }));
  expect(login.status).toBe(302);
  return { app, cookie: cookieFrom(login), dir, store };
};
const authenticatedJson = (cookie, body) => ({
  method: 'POST',
  headers: { origin: 'http://localhost', cookie, 'content-type': 'application/json' },
  body: JSON.stringify(body)
});
// These focused tests preserve fixes for bugs that have previously regressed.
test('installer accepts sparse optional fields and persists safe defaults', async () => {
  const dir = await makeTempDir('pk-regression-install-');
  const store = new FileStore(dir);
  const app = createApp(store, {});

  const response = await app.request('/install', form(sparseInstall()));
  expect(response.status).toBe(302);
  const config = await store.getConfig();
  expect(config).toMatchObject({
    installed: true,
    libraryName: 'Perpustakaan Regresi',
    profile: 'small',
    address: '',
    hours: '',
    phone: '',
    email: '',
    adminName: 'regression-admin',
    adminRole: 'Admin Perpustakaan',
    adminEmail: ''
  });
  expect(config.appSecret).toHaveLength(64);
  expect((await store.exportAll()).admins).toHaveLength(1);
});

test('book import deduplicates normalized ISBN and title-author keys', async () => {
  const { app, cookie, store } = await authenticatedApp();
  const books = [
    { judul: 'Edisi Pertama', pengarang: 'Penulis A', isbn: '9786021234563' },
    { judul: 'Judul Berbeda', pengarang: 'Penulis B', isbn: '978-602-123456-3' },
    { judul: '  Tanpa   ISBN ', pengarang: ' Penulis   Sama ' },
    { judul: 'tanpa isbn', pengarang: 'PENULIS SAMA' },
    { judul: 'Kunci Duplikat Tanpa Pengarang' },
    { judul: 'Kunci Duplikat Tanpa Pengarang' },
    { judul: 'Judul Sama Penulis Berbeda', pengarang: 'Penulis Pertama' },
    { judul: 'Judul Sama Penulis Berbeda', pengarang: 'Penulis Kedua' }
  ];

  const response = await app.request('/api/books/import', authenticatedJson(cookie, books));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    total: 8,
    valid: 6,
    inserted: 4,
    skipped: 2,
    errors: 2,
    details: {
      skipped: [{ row: 2 }, { row: 4 }],
      errors: [
        { row: 5, reason: 'pengarang wajib diisi' },
        { row: 6, reason: 'pengarang wajib diisi' }
      ]
    }
  });
  const records = await store.listRecords();
  expect(records).toHaveLength(5); // installer demo + four unique imports
  expect(records.find(record => record.isbn === '9786021234563')).toMatchObject({ title: books[0].judul, author: books[0].pengarang });
  expect(records.filter(record => record.isbn === '9786021234563')).toHaveLength(1);
  expect(records.filter(record => record.title.toLowerCase() === 'tanpa isbn')).toHaveLength(1);
  expect(records.filter(record => record.title === 'Judul Sama Penulis Berbeda').map(record => record.author).sort()).toEqual(['Penulis Kedua', 'Penulis Pertama']);
});

test('backup restore preserves full book metadata and profile after reopening', async () => {
  const source = await authenticatedApp({ libraryName: 'Sumber Regresi', profile: 'pemda' });
  const importedBook = {
    judul: 'Metadata Lengkap Nusantara',
    pengarang: 'Nadia Pustaka',
    penerbit: 'Penerbit Regresi',
    tahun: 2024,
    isbn: '9786021234563',
    klasifikasi: '025.04',
    eksemplar: 7
  };
  expect((await source.app.request('/api/books/import', authenticatedJson(source.cookie, [importedBook]))).status).toBe(200);
  const backup = await (await source.app.request('/api/backup', { headers: { cookie: source.cookie } })).json();

  const different = await authenticatedApp({ libraryName: 'Target Berbeda', profile: 'school', username: 'other-admin' });
  await different.store.addRecord({ title: 'Koleksi yang Dipertahankan', author: 'Penulis', kind: 'book' });
  const before = await different.store.exportAll();
  const rejected = await different.app.request('/api/restore', authenticatedJson(different.cookie, backup));
  expect(rejected.status).toBe(409);
  expect(await rejected.text()).toContain('Pemulihan hanya menerima cadangan dengan jenis yang sama');
  expect(await new FileStore(different.dir).exportAll()).toEqual(before);
  expect(await different.store.exportAll()).toEqual(before);
  expect(different.store.generation).toBe(0);

  const target = await authenticatedApp({ libraryName: 'Target Sementara', profile: 'pemda', username: 'temporary-admin' });
  const restored = await target.app.request('/api/restore', authenticatedJson(target.cookie, backup));
  expect(restored.status).toBe(200);

  const reopened = new FileStore(target.dir);
  const reopenedData = await reopened.exportAll();
  expect(reopenedData.config).toEqual(backup.data.config);
  expect(reopenedData.config).toMatchObject({ libraryName: 'Sumber Regresi', profile: 'pemda' });
  expect(reopenedData.admins).toEqual(backup.data.admins);
  expect(reopenedData.records).toEqual(backup.data.records);
  expect(reopenedData.records.find(record => record.title === importedBook.judul)).toMatchObject({
    author: importedBook.pengarang,
    publisher: importedBook.penerbit,
    year: importedBook.tahun,
    isbn: importedBook.isbn,
    classification: importedBook.klasifikasi,
    copies: importedBook.eksemplar,
    kind: 'book'
  });
});

test('Node smoke concurrently isolates two DATA_DIR states and ephemeral ports on loopback', async () => {
  const parentPort = process.env.PORT;
  const emptyDir = await makeTempDir('pk-regression-node-empty-');
  const installedDir = await makeTempDir('pk-regression-node-installed-');
  const installedApp = createApp(new FileStore(installedDir), {});
  expect((await installedApp.request('/install', form(sparseInstall()))).status).toBe(302);

  const runSmoke = async (dataDir, expectedInstalled) => {
    const inheritedEnv = { ...process.env, DATABASE_URL: 'mysql://must-not-be-inherited.invalid/regression' };
    const childEnv = {
      ...inheritedEnv,
      PERPUSKU_DEMO: '1', NODE_ENV: 'test', PORT: '0',
      HOST: '127.0.0.1',
      DATA_DIR: dataDir,
      REGRESSION_EXPECTED_DATA_DIR: dataDir
    };
    delete childEnv.DATABASE_URL;
    expect(inheritedEnv.DATABASE_URL).toContain('must-not-be-inherited.invalid');
    expect(childEnv.DATABASE_URL).toBeUndefined();

    const environmentProbe = `
      if (Object.hasOwn(process.env, 'DATABASE_URL')) throw new Error('DATABASE_URL leaked to smoke child');
      if (process.env.HOST !== '127.0.0.1' || process.env.PORT !== '0') throw new Error('smoke child is not loopback/ephemeral');
      if (process.env.DATA_DIR !== process.env.REGRESSION_EXPECTED_DATA_DIR) throw new Error('smoke child DATA_DIR mismatch');
      await import('./src/server.js');
    `;
    const child = spawn('node', ['--input-type=module', '--eval', environmentProbe], {
      cwd: repoRoot,
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = ''; let stderr = ''; let exitResult; let port;
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));

    try {
      const deadline = Date.now() + 4000;
      while (!port && Date.now() < deadline) {
        const listening = stdout.match(/node listening ([^:\s]+):(\d+)/);
        if (listening) {
          expect(listening[1]).toBe('127.0.0.1');
          port = Number(listening[2]);
        }
        if (port) break;
        const earlyExit = await Promise.race([exited.then(value => ({ value })), Bun.sleep(20).then(() => null)]);
        if (earlyExit) throw new Error(`isolated Node child exited early: ${JSON.stringify(earlyExit.value)} ${stderr}`);
      }
      expect(port).toBeGreaterThan(0);
      const health = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000), proxy: false });
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true, installed: expectedInstalled, runtime: 'node' });
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      exitResult = await Promise.race([exited, Bun.sleep(2000).then(() => null)]);
      if (!exitResult) {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
        exitResult = await exited;
      }
    }
    expect(exitResult.signal).toBe('SIGTERM');
    return port;
  };

  const [empty, installed] = await Promise.allSettled([
    runSmoke(emptyDir, false),
    runSmoke(installedDir, true)
  ]);
  if (empty.status === 'rejected') throw empty.reason;
  if (installed.status === 'rejected') throw installed.reason;
  expect(empty.value).not.toBe(installed.value);
  expect(process.env.PORT).toBe(parentPort);
}, 12000);

test('records API rejects malformed titles with 400 and does not mutate storage', async () => {
  const { app, cookie, store } = await authenticatedApp();
  const before = await store.exportAll();
  for (const title of [[], {}, 42, null, '', '   ']) {
    const response = await app.request('/api/records', authenticatedJson(cookie, { title, author: 'Penulis Valid' }));
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('invalid');
  }
  expect(await store.exportAll()).toEqual(before);
});


test('CI commands pinned in workflow docs', async () => {
  const cmd = "find src scripts -name '*.js' -print0 | xargs -0 -n1 node --check";
  const [wf, contrib, adr] = await Promise.all([
    readFile(join(repoRoot, '.github/workflows/ci.yml'), 'utf8'),
    readFile(join(repoRoot, 'CONTRIBUTING.md'), 'utf8'),
    readFile(join(repoRoot, 'docs/adr/0001-hono-bun-hostinger-first.md'), 'utf8')
  ]);
  const runCommands = wf.split('\n')
    .map(line => line.trim())
    .filter(line => line.startsWith('run:'))
    .map(line => line.slice('run:'.length).trim());
  expect(runCommands).toContain('bun test');
  expect(runCommands).toContain(cmd);
  expect(wf).toContain('bun run release');
  expect(wf).toContain('node scripts/check-release.js');
  expect(contrib).toContain(cmd);
  expect(adr).toContain(cmd);
});
