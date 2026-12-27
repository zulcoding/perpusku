// CI uses an empty, disposable database after the adapter tests. This
// script leaves its synthetic data in that database for inspection.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import mysql from 'mysql2/promise';

const url = process.env.TEST_MARIADB_URL;
if (!url) throw Error('Provide a dedicated empty disposable database in TEST_MARIADB_URL');
const db = await mysql.createConnection(url);
try {
  const [tables] = await db.query('SHOW TABLES');
  assert.equal(tables.length, 0, 'Refusing to test a non-empty database.');
} finally { await db.end(); }

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const zip = resolve('dist/perpusku-' + version + '-node.zip');
const origin = 'https://library.example.test';
const bootstrap = randomUUID();
const credentials = { username: 'petugas', password: randomUUID() };
const itemCsv = 'judul,pengarang,isbn,rak,kode_eksemplar\n' +
  'Cerita Desa,Penulis,9786021234563,A1,E001\nCerita Desa,Penulis,9786021234563,A1,E002';
const field = (html, name) => html.match(new RegExp('name="' + name + '" value="([^"]+)"'))[1];

async function runRelease(first, run) {
  const cwd = await mkdtemp(join(tmpdir(), 'perpusku-release-'));
  let child, done;
  try {
    execFileSync('unzip', ['-q', zip, '-d', cwd]);
    const manifest = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
    assert.equal(manifest.scripts.start, 'node server.cjs');
    child = spawn(process.execPath, [manifest.main], {
      cwd, env: { HOST: '127.0.0.1', PORT: '0', PUBLIC_ORIGIN: origin,
        DATABASE_URL: url, ...(first ? { BOOTSTRAP_SECRET: bootstrap } : {}) },
      stdio: ['ignore', 'pipe', 'inherit']
    });
    done = once(child, 'exit');
    let output = '';
    child.stdout.on('data', data => { output += data; });
    const end = Date.now() + 15000;
    while (!output.includes('listening') && child.exitCode === null && Date.now() < end) await wait(30);
    const port = output.match(/node listening 127\.0\.0\.1:(\d+)/)?.[1];
    assert.ok(port, 'Release did not start');
    const base = 'http://127.0.0.1:' + port;
    const cookies = new Map();
    async function request(path, status = 200, values) {
      const headers = { origin, cookie: [...cookies.values()].join('; ') };
      if (typeof values === 'string') headers['content-type'] = 'text/csv';
      const body = values && (typeof values === 'string' || values instanceof FormData ? values : new URLSearchParams(values));
      const res = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body,
        redirect: 'manual', signal: AbortSignal.timeout(10000) });
      assert.equal(res.status, status, path + ' returned HTTP ' + res.status);
      for (const header of res.headers.getSetCookie()) {
        const pair = header.split(';')[0];
        cookies.set(pair.split('=')[0], pair);
      }
      return res;
    }
    const health = await (await request('/health')).json();
    assert.equal(health.installed, !first);
    if (first) {
      await request('/install', 302, { libraryName: 'Taman Baca Uji', profile: 'small', adminName: 'Petugas',
        ...credentials, password2: credentials.password, bootstrap });
    }
    await request('/install', 403);
    const login = await request('/login', 302, credentials);
    assert.match(login.headers.get('set-cookie'), /; Secure/i);
    await run(request);
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGTERM');
      const timer = setTimeout(() => child.kill('SIGKILL'), 3000);
      try { await done; } finally { clearTimeout(timer); }
    }
    await rm(cwd, { recursive: true, force: true });
  }
}
async function scan(request, mode) {
  const csrf = field(await (await request('/sirkulasi')).text(), 'csrf');
  const page = await request('/sirkulasi/pindai', 200, { csrf, member: 'AG-001', book: 'E002', mode });
  const html = await page.text();
  assert.match(html, /scan-code">E002</);
  await request('/sirkulasi', 303, { preview: field(html, 'preview') });
}

await runRelease(true, async request => {
  await request('/api/books/seed', 403, {});
  const csrf = field(await (await request('/anggota')).text(), 'csrf');
  await request('/anggota', 303, { name: 'Anggota Uji', code: 'AG-001', csrf });
  const result = await (await request('/api/books/import', 200, itemCsv)).json();
  assert.equal(result.inserted, 1);
  assert.equal(result.copies, 2);
  await scan(request, 'pinjam');
});
await runRelease(false, async request => {
  const download = await request('/api/backup');
  assert.match(download.headers.get('content-disposition'), /attachment/);
  const contents = await download.text();
  const { data } = JSON.parse(contents);
  assert.equal(data.loans[0].copyNumber, 2);
  assert.equal(data.loans[0].returnedAt, null);
  assert.deepEqual(data.records.find(r => r.kind === 'book').copyCodes, ['E001', 'E002']);
  await scan(request, 'kembali');
  const after = await (await request('/api/backup')).json();
  assert.ok(after.data.loans[0].returnedAt);
  const body = new FormData();
  body.set('file', new Blob([contents], { type: 'application/json' }), 'backup.json');
  const preview = await request('/cadangan/pratinjau', 200, body);
  body.set('preview', field(await preview.text(), 'preview'));
  body.set('saved', 'yes');
  body.set('confirm', 'yes');
  body.set('password', credentials.password);
  const restored = await request('/cadangan/pulihkan', 200, body);
  assert.match(await restored.text(), /Pemulihan berhasil/);
  await request('/login', 302, credentials);
  const check = await (await request('/api/backup')).json();
  assert.deepEqual(check.data.loans, data.loans);
  assert.deepEqual(check.data.members, data.members);
  await scan(request, 'kembali');
});
console.log('Release OK: install, item labels, checkout, redeploy, return, staff restore and return again.');
