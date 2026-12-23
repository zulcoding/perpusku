import { afterEach, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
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
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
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
  headers: { cookie, 'content-type': 'application/json' },
  body: JSON.stringify(body)
});
const workflowJobs = source => {
  try {
    const document = Bun.YAML.parse(String(source));
    if (Array.isArray(document?.steps)) return [{ job: {}, steps: document.steps }];
    return Object.values(document?.jobs || {}).map(job => ({ job, steps: Array.isArray(job?.steps) ? job.steps : [] }));
  } catch {
    return [];
  }
};
const workflowSteps = source => workflowJobs(source).flatMap(({ steps }) => steps);
const expressionBoolean = (value, expected) => {
  if (value === expected) return true;
  const normalized = String(value ?? '').trim().toLowerCase();
  return normalized === String(expected) || normalized.match(/^\$\{\{\s*(true|false)\s*\}\}$/)?.[1] === String(expected);
};
const workflowGuardPasses = source => {
  const entries = workflowJobs(source).flatMap(({ job, steps }) => steps.map(step => ({ job, step })));
  const disabled = ({ job, step }) => ['if', 'shell', 'continue-on-error'].some(key => key in (job || {}) || key in (step || {}));
  const requiredCommands = ['bun test', 'for file in src/*.js; do node --check "$file"; done'];
  return requiredCommands.every(required => {
    const matches = entries.filter(({ step }) => typeof step?.run === 'string' && step.run.trim() === required);
    return matches.length === 1 && !disabled(matches[0]);
  }) && !entries.some(({ step }) => {
    const command = typeof step?.run === 'string' ? step.run.trim() : '';
    return /\bbun\s+test\s*\|\|\s*true\b/.test(command) || /\bnode\s+--check\s+src\/\*\.js\b/.test(command);
  });
};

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

  const target = await authenticatedApp({ libraryName: 'Target Sementara', profile: 'school', username: 'temporary-admin' });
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
      PORT: '0',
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
      const health = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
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

  const [emptyPort, installedPort] = await Promise.all([
    runSmoke(emptyDir, false),
    runSmoke(installedDir, true)
  ]);
  expect(emptyPort).not.toBe(installedPort);
  expect(process.env.PORT).toBe(parentPort);
});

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

test('CI guard parses YAML steps and rejects disabled or bypassed required checks', async () => {
  const bunCommand = 'bun test';
  const nodeCommand = 'for file in src/*.js; do node --check "$file"; done';
  const positiveInline = `steps:\n  - run: ${bunCommand}\n  - run: ${nodeCommand}`;
  const positiveBlockWithSibling = `steps:\n  - run: |\n      ${bunCommand}\n    name: Bun\n  - run: |-\n      ${nodeCommand}\n    name: Node`;
  const negativeIfFailure = `steps:\n  - run: ${bunCommand}\n  - run: ${nodeCommand}\n    if: failure()`;
  const negativeShell = `steps:\n  - run: ${bunCommand}\n  - run: ${nodeCommand}\n    shell: bash {0}`;
  const negativeBunBypass = `steps:\n  - run: ${bunCommand} || true\n  - run: ${nodeCommand}`;
  const negativeNodeGlob = `steps:\n  - run: ${bunCommand}\n  - run: node --check src/*.js`;
  const negativeContinueOnError = `steps:\n  - run: ${bunCommand}\n    continue-on-error: true\n  - run: ${nodeCommand}`;
  const negativeIfBooleanFalse = `steps:\n  - run: ${bunCommand}\n  - run: ${nodeCommand}\n    if: false`;
  const negativeIfStringFalse = `steps:\n  - run: ${bunCommand}\n    if: 'false'\n  - run: ${nodeCommand}`;
  const negativeNodeContinueOnError = `steps:\n  - run: ${bunCommand}\n  - run: ${nodeCommand}\n    continue-on-error: true`;
  const negativeBunIfBooleanFalse = `steps:\n  - run: ${bunCommand}\n    if: false\n  - run: ${nodeCommand}`;
  const negativeStepIfExpression = `steps:\n  - run: ${bunCommand}\n    if: \${{ false }}\n  - run: ${nodeCommand}`;
  const negativeStepContinueExpression = `steps:\n  - run: ${bunCommand}\n  - run: ${nodeCommand}\n    continue-on-error: \${{ true }}`;
  const negativeJobIfExpression = `jobs:\n  test:\n    if: \${{ false }}\n    steps:\n      - run: ${bunCommand}\n      - run: ${nodeCommand}`;
  const negativeJobContinueExpression = `jobs:\n  test:\n    continue-on-error: \${{ true }}\n    steps:\n      - run: ${bunCommand}\n      - run: ${nodeCommand}`;
  const negativeJobIfBoolean = `jobs:\n  test:\n    if: false\n    steps:\n      - run: ${bunCommand}\n      - run: ${nodeCommand}`;
  const negativeJobContinueBoolean = `jobs:\n  test:\n    continue-on-error: true\n    steps:\n      - run: ${bunCommand}\n      - run: ${nodeCommand}`;
  const negativeDenylistAlongsideValid = `steps:\n  - run: ${bunCommand}\n  - run: ${nodeCommand}\n  - run: node --check src/*.js`;
  const denylistResult = workflowGuardPasses(negativeDenylistAlongsideValid);
  expect(workflowGuardPasses(positiveInline)).toBe(true);
  expect(workflowGuardPasses(positiveBlockWithSibling)).toBe(true);
  expect(workflowSteps(positiveBlockWithSibling)).toEqual([
    { run: `${bunCommand}\n`, name: 'Bun' },
    { run: nodeCommand, name: 'Node' }
  ]);
  expect(workflowGuardPasses(negativeIfFailure)).toBe(false);
  expect(workflowGuardPasses(negativeShell)).toBe(false);
  expect(workflowGuardPasses(negativeBunBypass)).toBe(false);
  expect(workflowGuardPasses(negativeNodeGlob)).toBe(false);
  expect(workflowGuardPasses(negativeContinueOnError)).toBe(false);
  expect(workflowGuardPasses(negativeIfBooleanFalse)).toBe(false);
  expect(workflowGuardPasses(negativeIfStringFalse)).toBe(false);
  expect(workflowGuardPasses(negativeNodeContinueOnError)).toBe(false);
  expect(workflowGuardPasses(negativeBunIfBooleanFalse)).toBe(false);
  expect(workflowGuardPasses(negativeStepIfExpression)).toBe(false);
  expect(workflowGuardPasses(negativeStepContinueExpression)).toBe(false);
  expect(workflowGuardPasses(negativeJobIfExpression)).toBe(false);
  expect(workflowGuardPasses(negativeJobContinueExpression)).toBe(false);
  expect(workflowGuardPasses(negativeJobIfBoolean)).toBe(false);
  expect(workflowGuardPasses(negativeJobContinueBoolean)).toBe(false);
  expect(denylistResult).toBe(false);

  const adrDir = join(repoRoot, 'docs/adr');
  const adrFiles = (await readdir(adrDir)).filter(name => /^\d{4}-.+\.md$/.test(name));
  const [workflow, contributing, ...adrs] = await Promise.all([
    readFile(join(repoRoot, '.github/workflows/ci.yml'), 'utf8'),
    readFile(join(repoRoot, 'CONTRIBUTING.md'), 'utf8'),
    ...adrFiles.map(name => readFile(join(adrDir, name), 'utf8'))
  ]);

  expect(workflowGuardPasses(workflow)).toBe(true);
  expect(workflowSteps(workflow).filter(step => String(step?.run || '').trim() === bunCommand)).toHaveLength(1);
  expect(workflowSteps(workflow).filter(step => String(step?.run || '').trim() === nodeCommand)).toHaveLength(1);
  expect(contributing).toContain(nodeCommand);
  expect(contributing).not.toContain('node --check src/*.js');
  const nodeCheckAdrs = adrs.map((contents, index) => [adrFiles[index], contents]).filter(([, contents]) => contents.includes('node --check'));
  expect(nodeCheckAdrs.length).toBeGreaterThan(0);
  for (const [name, contents] of nodeCheckAdrs) {
    expect(contents, name).toContain(nodeCommand);
    expect(contents, `${name} must not use Node's non-portable glob argument`).not.toContain('node --check src/*.js');
  }
});
