import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertStoreContract } from '../src/storage/contracts.js';
import { backupVersion, FileStore, hashPw, MySqlStore, recordEditVersion } from '../src/store.js';

/** @param {import('../src/storage/contracts.js').CatalogRecord[]} records */
const recordsById = records => [...records].sort((a, b) => a.id.localeCompare(b.id));

/** @param {() => unknown} open */
async function characterizeStore(open) {
  const store = assertStoreContract(open());
  expect(await store.getConfigSnapshot()).toEqual({ config: {}, gen: 0 });
  expect(await store.circulationSnapshot()).toEqual({ records: [], members: [], loans: [], revision: null });

  /** @type {import('../src/storage/contracts.js').InstalledConfig} */
  const config = { installed: true, profile: 'school', libraryName: 'Perpustakaan Uji', appSecret: randomUUID() };
  const passwordHash = hashPw('test-password');
  const demo = { title: 'Contoh Buku', author: 'Tim', kind: 'book' };
  expect(await store.install(config, 'admin', passwordHash, demo)).toBe(true);
  expect(await store.install({ ...config, libraryName: 'Jangan Timpa' }, 'other', passwordHash, demo)).toBe(false);
  expect(await store.getConfig()).toEqual(config);
  expect(await store.findAdmin('admin')).toMatchObject({ username: 'admin', passwordHash });
  expect(await store.findAdmin('other')).toBeNull();
  const installedRecords = await store.listRecords();
  expect(installedRecords).toMatchObject([demo]);
  expect(typeof installedRecords[0].id).toBe('string');

  const { gen } = await store.getConfigSnapshot();
  await store.updateConfigFields({ address: 'Jl. Uji' }, gen, config.profile);
  // Atomic config transition (theme CAS): transition sees current raw
  // config under the store lock; concurrent increments lose nothing.
  const increments = await Promise.all([1, 2, 3].map(() =>
    store.transitionConfig(cfg => ({ fields: { themeRevision: (cfg.themeRevision || 0) + 1 } }), gen, config.profile)));
  expect(increments).toHaveLength(3);
  expect((await store.getConfig()).themeRevision).toBe(3);
  await expect(store.transitionConfig(() => ({ fields: { profile: 'small' } }), gen, config.profile)).rejects.toThrow('cannot change profile');
  const fence = { gen, sessionEpoch: config.sessionEpoch };
  const fields = { title: 'Dua Eksemplar', author: 'Penulis', kind: 'book', copies: 2, documentUrl: 'https://example.org/dua.pdf' };
  const record = await store.addRecord(fields, fence);
  expect(record).toEqual({ ...fields, id: record.id });
  expect(typeof record.id).toBe('string');
  const importFields = { title: 'Buku Impor', author: 'Tim', kind: 'book', copies: 3, documentUrl: 'https://example.org/impor.pdf' };
  expect(await store.importRecords([{ ...fields, _row: 2 }, { ...importFields, _row: 3 }], fence))
    .toEqual({ inserted: 1, skipped: [{ row: 2, reason: 'duplikat ISBN atau judul/pengarang' }] });

  const { revision } = await store.circulationSnapshot();
  if (typeof revision !== 'string' || !revision) throw new Error('Expected an installed circulation revision');
  const member = await store.createMember({ code: ' ag-001 ', name: ' Dewi ' }, revision);
  expect(member).toMatchObject({ code: 'AG-001', name: 'Dewi' });
  const request = { loanId: randomUUID(), memberId: member.id, recordId: record.id, copyNumber: 2, copyVersion: 0 };
  const loan = await store.checkout(request, revision);
  expect(loan).toMatchObject({ id: request.loanId, memberId: member.id, recordId: record.id, copyNumber: 2, returnedAt: null });
  await expect(store.checkout({ ...request, loanId: randomUUID(), copyVersion: 1 }, revision)).rejects.toMatchObject({ status: 409 });
  expect((await store.circulationSnapshot()).loans).toEqual([loan]);
  const returned = await store.checkin(loan.id, revision);
  expect(typeof returned.returnedAt).toBe('string');
  expect(returned).toEqual({ ...loan, returnedAt: returned.returnedAt });
  // Use a fresh loan ID so this checks the stale copy version, not loan ID replay.
  await expect(store.checkout({ ...request, loanId: randomUUID() }, revision)).rejects.toMatchObject({ status: 409 });

  const reopened = assertStoreContract(open());
  const records = recordsById(await reopened.listRecords());
  expect(records).toHaveLength(3);
  expect(records.find(r => r.id === record.id)).toMatchObject(record);
  expect(records.find(r => r.title === importFields.title)).toMatchObject(importFields);
  const snapshot = await reopened.circulationSnapshot();
  expect({ ...snapshot, records: recordsById(snapshot.records) }).toEqual({ records, members: [member], loans: [returned], revision });
  const backup = await reopened.exportAll();
  expect({ ...backup, records: recordsById(backup.records) }).toEqual({ config: { ...config, address: 'Jl. Uji', themeRevision: 3 }, records, members: [member], loans: [returned],
    admins: [{ id: backup.admins[0]?.id, username: 'admin', passwordHash }] });
  expect(typeof backup.admins[0].id).toBe('string');

  const restored = { ...backup, records: records.filter(r => r.title !== demo.title), config: { ...backup.config, libraryName: 'Perpustakaan Pulih' } };
  expect((await store.getConfigSnapshot()).gen).toBe(gen);
  // Staff restores reject any change to the saved snapshot, not just generation changes.
  const staleVersion = backupVersion({ ...backup, loans: [] });
  await expect(store.importAll(restored, gen, { expectedVersion: staleVersion })).rejects.toMatchObject({ code: 'STALE' });
  expect(backupVersion(await store.exportAll())).toBe(backupVersion(backup));
  await store.importAll(restored, gen, { expectedVersion: backupVersion(backup) });
  const current = await store.getConfigSnapshot();
  expect(current.gen).toBe(gen + 1);
  expect(typeof current.config.circulationRevision).toBe('string');
  expect(current.config.circulationRevision).not.toBe(revision);
  await expect(store.updateConfigFields({ libraryName: 'Usang' }, gen, config.profile)).rejects.toMatchObject({ code: 'STALE' });
  await expect(store.importAll(backup, gen)).rejects.toMatchObject({ code: 'STALE' });
  await expect(store.addRecord(fields, fence)).rejects.toMatchObject({ code: 'STALE' });
  await expect(store.updateConfigFields({ libraryName: 'Salah profil' }, current.gen, 'small')).rejects.toMatchObject({ code: 'PROFILE_LOCKED' });
  const afterRestore = assertStoreContract(open());
  await expect(afterRestore.createMember({ code: 'AG-002', name: 'Usang' }, revision)).rejects.toMatchObject({ code: 'STALE' });
  const restoredBackup = await afterRestore.exportAll();
  expect({ ...restoredBackup, records: recordsById(restoredBackup.records) }).toEqual(restored);

  await store.updateConfigFields({ profile: 'small' }, current.gen, config.profile);
  const afterReset = await store.getConfigSnapshot();
  expect(afterReset.gen).toBe(current.gen + 1);
  const resetBackup = await store.exportAll();
  expect({ ...resetBackup, records: recordsById(resetBackup.records) }).toEqual({ ...restored, config: { ...restored.config, profile: 'small' } });

  // Keep the old circulation revision valid: logout changes only the session fence.
  const oldFence = { gen: afterReset.gen, sessionEpoch: afterReset.config.sessionEpoch };
  // For SQL, commit logout through a different adapter/pool than the pending writes.
  const logoutStore = store instanceof MySqlStore ? assertStoreContract(open()) : store;
  await logoutStore.updateConfigFields({ sessionEpoch: 'revoked' }, oldFence, 'small');
  const live = await store.getConfigSnapshot();
  const liveFence = { gen: live.gen, sessionEpoch: live.config.sessionEpoch };
  const updatedFields = { ...fields, title: 'Judul Setelah Logout' };
  const updatedRows = [{ ...updatedFields, _row: 1 }];
  await expect(store.addRecord(updatedFields, oldFence)).rejects.toMatchObject({ code: 'STALE' });
  await expect(store.importRecords(updatedRows, oldFence)).rejects.toMatchObject({ code: 'STALE' });
  await expect(store.importRecords(updatedRows, { ...oldFence, gen: live.gen })).rejects.toMatchObject({ code: 'STALE' });
  const liveRevision = current.config.circulationRevision;
  const newLoan = { ...request, loanId: randomUUID(), copyVersion: 1 };
  await expect(store.createMember({ code: 'AG-002', name: 'Usang' }, liveRevision, oldFence)).rejects.toMatchObject({ code: 'STALE' });
  await expect(store.checkout(newLoan, liveRevision, oldFence)).rejects.toMatchObject({ code: 'STALE' });
  await expect(store.checkin(loan.id, liveRevision, oldFence)).rejects.toMatchObject({ code: 'STALE' });
  expect(await store.exportAll()).toEqual(resetBackup);
  expect(await store.importRecords(updatedRows, liveFence)).toEqual({ inserted: 1, skipped: [] });
  expect((await store.checkout(newLoan, liveRevision, liveFence)).returnedAt).toBeNull();

  // Same book contents after restore, but the original edit form is stale.
  await expect(store.updateRecord(record.id, { ...fields, shelf: 'Lama' }, liveFence, recordEditVersion(record, revision)))
    .rejects.toMatchObject({ status: 409 });
  // Race two edits against one version. SQL writers use separate pools.
  const version = recordEditVersion(record, liveRevision);
  const results = await Promise.allSettled([store, logoutStore].map((writer, i) =>
    writer.updateRecord(record.id, { ...fields, shelf: `Rak ${i}` }, liveFence, version)));
  expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(results.find(r => r.status === 'rejected').reason).toMatchObject({ status: 409 });
  const winner = results.find(r => r.status === 'fulfilled').value;
  expect((await store.listRecords()).find(r => r.id === record.id).shelf).toBe(winner.shelf);

  const assigned = await store.addRecord({ ...fields, title: 'Buku Berkode', copyCodes: ['E001', 'E002'] });
  const edited = await store.updateRecord(assigned.id, { title: assigned.title, author: assigned.author, shelf: 'Rak C' },
    liveFence, recordEditVersion(assigned, liveRevision));
  expect(edited).toMatchObject({ copies: 2, copyCodes: ['E001', 'E002'], shelf: 'Rak C' });

  // Restore across two INSERT batches, including both active and returned loans.
  const batch = Array.from({ length: 101 }, (_, i) => ({
    ...fields, _row: i + 1, title: 'Batch ' + i, copyCodes: ['OLD-' + i], copyStatus: { 2: 'rusak' },
  }));
  const imported = await store.importRecords([...batch, batch[0]], liveFence);
  expect(imported.inserted).toBe(101);
  expect(imported.skipped).toHaveLength(1);
  const saved = await store.exportAll();
  const versionBeforeRestore = backupVersion(saved);
  for (const book of saved.records.filter(r => r.title.startsWith('Batch '))) {
    const borrower = { ...member, id: randomUUID(), code: 'MEM-' + book.title.slice(6) };
    saved.members.push(borrower);
    saved.loans.push({ ...loan, id: randomUUID(), memberId: borrower.id, recordId: book.id, copyNumber: 1 });
  }
  await store.importAll(saved, liveFence, { expectedVersion: versionBeforeRestore, signOut: true });
  const recovered = await open().exportAll();
  expect(backupVersion(recovered)).toEqual(backupVersion(saved));
  expect(recovered.records.find(r => r.title === 'Batch 100')).toMatchObject({ copyCodes: ['OLD-100'], copyStatus: { 2: 'rusak' } });
  expect((await store.getConfig()).sessionEpoch).not.toBe(liveFence.sessionEpoch);
}

test('record edit version normalizes omitted metadata and covers copy codes and status', () => {
  const base = { id: 'test', kind: 'book', title: 'Buku', author: 'Dewi', copies: 2, copyCodes: ['E001', 'E002'] };
  const version = recordEditVersion(base, 'current');
  expect(recordEditVersion({ ...base, year: null, isbn: '', publisher: '', copyStatus: {} }, 'current')).toBe(version);
  expect(recordEditVersion({ ...base, copyCodes: ['E002', 'E001'] }, 'current')).not.toBe(version);
  expect(recordEditVersion({ ...base, copyStatus: { 1: 'rusak' } }, 'current')).not.toBe(version);
});

test('storage contract checks callable port methods without opening an adapter', () => {
  const file = new FileStore('/unused');
  const sql = new MySqlStore('');
  expect(assertStoreContract(file)).toBe(file);
  expect(assertStoreContract(sql)).toBe(sql);
  expect(() => assertStoreContract({ getConfig() {}, checkout: true })).toThrow(/missing callable methods: .*getConfigSnapshot.*checkout/);
});

test('FileStore: shared storage characterization', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pustakaku-storage-'));
  try { await characterizeStore(() => new FileStore(dir)); }
  finally { await rm(dir, { force: true, recursive: true }); }
});

const sqlUrl = process.env.TEST_MARIADB_URL;
const sqlTestName = 'MySqlStore on MariaDB: shared storage characterization';
test.skipIf(sqlUrl === undefined)(sqlUrl === undefined ? `${sqlTestName} (TEST_MARIADB_URL not set)` : sqlTestName, async () => {
  if (!sqlUrl?.trim()) throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database');
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection(sqlUrl);
  const [tables] = await conn.query('SHOW TABLES');
  if (tables.length) { await conn.end().catch(() => {}); throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database'); }
  try {
    const stores = [];
    try {
      await characterizeStore(() => {
        const store = new MySqlStore(sqlUrl);
        stores.push(store);
        return store;
      });
    } finally {
      try { await Promise.allSettled(stores.map(store => store.pool?.end())); }
      finally { await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config, schema_migrations').catch(() => {}); }
    }
  } finally { await conn.end().catch(() => {}); }
}, 15000);
