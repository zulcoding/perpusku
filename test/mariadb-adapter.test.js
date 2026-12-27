import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { hashPw, MySqlStore } from '../src/store.js';

// MariaDB-only adapter guarantees (ADR-0007 PR2): migration record +
// checksum refusal, active_copy CHECK, FK RESTRICT, one active loan
// per copy enforced by the database itself, returned history coexists.
// Runs only against a dedicated empty disposable database, like the
// storage contract suite; CI provides MariaDB 10.11.
const sqlUrl = process.env.TEST_MARIADB_URL;
const name = 'MySqlStore MariaDB adapter: migration, active_copy check, FK, unique active loan';

test.skipIf(sqlUrl === undefined)(sqlUrl === undefined ? `${name} (TEST_MARIADB_URL not set)` : name, async () => {
  if (!sqlUrl?.trim()) throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database');
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection(sqlUrl);
  const stores = [];
  const open = () => { const store = new MySqlStore(sqlUrl); stores.push(store); return store; };
  // Guard BEFORE any destructive cleanup: a mispointed URL must leave a
  // populated database untouched, so the DROP in finally only runs once
  // this test has proven the database was empty and disposable.
  const [tables] = await conn.query('SHOW TABLES');
  if (tables.length) { await conn.end().catch(() => {}); throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database'); }
  try {

    const store = open();
    const config = { installed: true, profile: 'small', libraryName: 'Uji Adapter', appSecret: randomUUID() };
    expect(await store.install(config, 'admin', hashPw('test-password'), { title: 'Contoh', author: 'Tim', kind: 'book' })).toBe(true);

    const [migrations] = await conn.query('SELECT version, checksum FROM schema_migrations ORDER BY version');
    expect(migrations.map(m => m.version)).toEqual([1, 2, 3]);
    for (const m of migrations) expect(m.checksum).toMatch(/^[0-9a-f]{64}$/);
    const [freshColumns] = await conn.query('SHOW COLUMNS FROM records');
    expect(freshColumns.map(c => c.Field)).toEqual(expect.arrayContaining(['shelf', 'copy_status', 'copy_codes']));

    const [checks] = await conn.query(`SELECT CONSTRAINT_NAME AS name FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='loans' AND CONSTRAINT_TYPE='CHECK'`);
    expect(checks.map(c => c.name)).toContain('loans_active_copy_consistent');
    const [fks] = await conn.query(`SELECT CONSTRAINT_NAME AS name, DELETE_RULE AS rule
      FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='loans' ORDER BY name`);
    expect(fks).toEqual([
      { name: 'fk_loans_member', rule: 'RESTRICT' },
      { name: 'fk_loans_record', rule: 'RESTRICT' },
    ]);

    // A second adapter on the migrated database starts cleanly (idempotent).
    expect(await open().getConfig()).toEqual(config);

    const { revision } = await store.circulationSnapshot();
    const member = await store.createMember({ code: 'AG-001', name: 'Dewi' }, revision);
    const record = await store.addRecord({ title: 'Dua Eksemplar', author: 'Penulis', kind: 'book', copies: 2 });
    const loan = await store.checkout(
      { loanId: randomUUID(), memberId: member.id, recordId: record.id, copyNumber: 1, copyVersion: 0 }, revision);
    const [[activeRow]] = await conn.query('SELECT active_copy AS activeCopy FROM loans WHERE id=?', [loan.id]);
    expect(activeRow.activeCopy).toBe(1);

    // The database itself rejects a second active loan for the same copy,
    // an orphan member, and deleting a referenced record.
    const insertRaw = (id, memberId, recordId, returnedAt, copyNumber = 1) => conn.query(
      'INSERT INTO loans (id,member_id,record_id,copy_number,loaned_at,due_at,returned_at,active_copy) VALUES(?,?,?,?,?,?,?,?)',
      [id, memberId, recordId, copyNumber, loan.loanedAt, loan.dueAt, returnedAt, returnedAt ? null : copyNumber]);
    // CHECK ties active_copy to returned_at for any writer, not just the app.
    await expect(conn.query(
      'INSERT INTO loans (id,member_id,record_id,copy_number,loaned_at,due_at,returned_at,active_copy) VALUES(?,?,?,?,?,?,?,1)',
      [randomUUID(), member.id, record.id, 2, loan.loanedAt, loan.dueAt, loan.loanedAt])).rejects.toThrow();
    await expect(insertRaw(randomUUID(), member.id, record.id, null)).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
    await expect(insertRaw(randomUUID(), randomUUID(), record.id, null, 2))
      .rejects.toMatchObject({ code: 'ER_NO_REFERENCED_ROW_2' });
    await expect(conn.query('DELETE FROM records WHERE id=?', [record.id]))
      .rejects.toMatchObject({ code: 'ER_ROW_IS_REFERENCED_2' });

    // Returned history for the same copy coexists; checkin frees the copy.
    await insertRaw(randomUUID(), member.id, record.id, loan.loanedAt);
    // Catalog requests need the active copy only. The landing page adds
    // the member count, and print pages each receive just their own list.
    const catalog = await store.catalogRead('catalog');
    expect(catalog.revision).toBe(revision);
    expect(catalog.loans).toEqual([{ recordId: record.id, copyNumber: 1, returnedAt: null }]);
    expect(catalog).not.toHaveProperty('members');
    const landing = await store.catalogRead('landing');
    expect(landing.memberCount).toBe(1);
    expect(landing).not.toHaveProperty('members');
    expect(await store.catalogRead('labels')).toEqual({ revision, records: catalog.records });
    expect(await store.catalogRead('cards')).toEqual({ revision, members: [{ code: 'AG-001', name: 'Dewi' }] });
    const returned = await store.checkin(loan.id, revision);
    expect((await store.catalogRead('catalog')).loans).toEqual([]);
    expect(typeof returned.returnedAt).toBe('string');
    const [[returnedRow]] = await conn.query('SELECT active_copy AS activeCopy FROM loans WHERE id=?', [loan.id]);
    expect(returnedRow.activeCopy).toBeNull();
    await expect(store.checkin(loan.id, revision)).rejects.toMatchObject({ status: 409 });

    // Shelf + per-copy status round-trip; shrink below loan history and
    // status-on-active are refused inside the transaction (Dot #72 P1).
    const history2 = await store.checkout(
      { loanId: randomUUID(), memberId: member.id, recordId: record.id, copyNumber: 2, copyVersion: 0 }, revision);
    await store.checkin(history2.id, revision);
    const edited = await store.updateRecord(record.id,
      { title: 'Dua Eksemplar', author: 'Penulis', copies: 2, shelf: 'Rak A1', copyStatus: { 2: 'rusak' } });
    expect(edited.shelf).toBe('Rak A1');
    expect(edited.copyStatus).toEqual({ 2: 'rusak' });
    await expect(store.updateRecord(record.id,
      { title: 'Dua Eksemplar', author: 'Penulis', copies: 1, shelf: '', copyStatus: {} }))
      .rejects.toMatchObject({ status: 409 });
    // copyVersion=1 matches returned history2, so only the rusak status
    // can reject this (Dot R2: version0 passed for the wrong reason).
    const loan2 = await store.checkout(
      { loanId: randomUUID(), memberId: member.id, recordId: record.id, copyNumber: 2, copyVersion: 1 }, revision)
      .catch(e => e);
    expect(loan2.status).toBe(409);
    expect(loan2.message).toContain('berstatus rusak');
    const [[loanCount]] = await conn.query('SELECT COUNT(*) AS n FROM loans WHERE record_id=?', [record.id]);
    expect(Number(loanCount.n)).toBe(3); // raw returned + copy1 + history2; no loan inserted
    // Fresh copy, no history, rusak from the start: also rejected.
    const fresh = await store.addRecord({ title: 'Segar Rusak', author: 'Penulis', kind: 'book', copies: 1 });
    await store.updateRecord(fresh.id,
      { title: 'Segar Rusak', author: 'Penulis', copies: 1, shelf: '', copyStatus: { 1: 'rusak' } });
    const freshLoan = await store.checkout(
      { loanId: randomUUID(), memberId: member.id, recordId: fresh.id, copyNumber: 1, copyVersion: 0 }, revision)
      .catch(e => e);
    expect(freshLoan.message).toContain('berstatus rusak');
    await store.updateRecord(record.id,
      { title: 'Dua Eksemplar', author: 'Penulis', copies: 2, shelf: 'Rak A1', copyStatus: {} });
    const active2 = await store.checkout(
      { loanId: randomUUID(), memberId: member.id, recordId: record.id, copyNumber: 2, copyVersion: 1 }, revision);
    await expect(store.updateRecord(record.id,
      { title: 'Dua Eksemplar', author: 'Penulis', copies: 2, shelf: '', copyStatus: { 2: 'hilang' } }))
      .rejects.toMatchObject({ status: 409 });
    await store.checkin(active2.id, revision);
    const exported = await store.exportAll();
    expect(exported.records.find(r => r.id === record.id).shelf).toBe('Rak A1');

    // v1 -> v2 upgrade: drop the v2 columns + version row, restart heals.
    await conn.query('DELETE FROM schema_migrations WHERE version=2');
    await conn.query('ALTER TABLE records DROP COLUMN shelf, DROP COLUMN copy_status');
    expect(await open().getConfig()).toEqual(config);
    const [upgraded] = await conn.query('SELECT version FROM schema_migrations ORDER BY version');
    expect(upgraded).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
    const [upgradedColumns] = await conn.query('SHOW COLUMNS FROM records');
    expect(upgradedColumns.map(c => c.Field)).toEqual(expect.arrayContaining(['shelf', 'copy_status', 'copy_codes']));

    // Tampered migration checksum refuses startup instead of guessing.
    await conn.query("UPDATE schema_migrations SET checksum=REPEAT('0',64) WHERE version=1");
    await expect(open().getConfig()).rejects.toThrow(/checksum mismatch/);
  } finally {
    await Promise.allSettled(stores.map(store => store.pool?.end()));
    await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config, schema_migrations').catch(() => {});
    await conn.end().catch(() => {});
  }
}, 20000);

const legacyName = 'MySqlStore MariaDB adapter: interrupted legacy schema migrates, data intact';
test.skipIf(sqlUrl === undefined)(sqlUrl === undefined ? `${legacyName} (TEST_MARIADB_URL not set)` : legacyName, async () => {
  if (!sqlUrl?.trim()) throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database');
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection(sqlUrl);
  const [tables] = await conn.query('SHOW TABLES');
  if (tables.length) { await conn.end().catch(() => {}); throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database'); }
  const store = new MySqlStore(sqlUrl);
  try {
    // Pre-PR2 schema interrupted mid-migration: records lacks document_url,
    // loans has a plain active_copy column whose backfill never ran (active
    // loan still NULL), no CHECK, no FKs, no schema_migrations.
    await conn.query('CREATE TABLE app_config (k VARCHAR(64) PRIMARY KEY, v JSON NOT NULL)');
    await conn.query('CREATE TABLE admins (id VARCHAR(36) PRIMARY KEY, username VARCHAR(128) UNIQUE NOT NULL, password_hash VARCHAR(255) NOT NULL)');
    await conn.query('CREATE TABLE records (id VARCHAR(36) PRIMARY KEY, title VARCHAR(255) NOT NULL, author VARCHAR(255) NOT NULL, kind VARCHAR(64) NOT NULL, copies INT UNSIGNED NOT NULL DEFAULT 1) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    await conn.query(`CREATE TABLE members (id VARCHAR(36) PRIMARY KEY,
      code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin UNIQUE NOT NULL,
      name VARCHAR(120) NOT NULL, created_at CHAR(24) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await conn.query(`CREATE TABLE loans (id VARCHAR(36) PRIMARY KEY, member_id VARCHAR(36) NOT NULL,
      record_id VARCHAR(36) NOT NULL, copy_number INT UNSIGNED NOT NULL,
      loaned_at CHAR(24) NOT NULL, due_at CHAR(24) NOT NULL, returned_at CHAR(24) NULL,
      active_copy INT UNSIGNED NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
    const memberId = randomUUID(), recordId = randomUUID(), activeLoan = randomUUID(), returnedLoan = randomUUID();
    const config = { installed: true, profile: 'small', libraryName: 'Legacy', appSecret: randomUUID() };
    await conn.query("INSERT INTO app_config(k,v) VALUES('main',?)", [JSON.stringify(config)]);
    await conn.query('INSERT INTO members VALUES(?,?,?,?)', [memberId, 'AG-001', 'Dewi', '2026-12-01T00:00:00.000Z']);
    await conn.query('INSERT INTO records (id,title,author,kind,copies) VALUES(?,?,?,?,2)', [recordId, 'Buku Legacy', 'Penulis', 'book']);
    await conn.query('INSERT INTO loans VALUES(?,?,?,?,?,?,NULL,NULL)',
      [activeLoan, memberId, recordId, 1, '2026-12-01T00:00:00.000Z', '2026-12-15T00:00:00.000Z']);
    await conn.query('INSERT INTO loans VALUES(?,?,?,?,?,?,?,NULL)',
      [returnedLoan, memberId, recordId, 1, '2026-11-01T00:00:00.000Z', '2026-11-15T00:00:00.000Z', '2026-11-10T00:00:00.000Z']);

    expect(await store.getConfig()).toEqual(config);
    const [loans] = await conn.query('SELECT id, active_copy AS activeCopy FROM loans ORDER BY loaned_at');
    expect(loans).toEqual([{ id: returnedLoan, activeCopy: null }, { id: activeLoan, activeCopy: 1 }]);
    const [recordColumns] = await conn.query('SHOW COLUMNS FROM records');
    expect(recordColumns.map(c => c.Field)).toEqual(expect.arrayContaining(['document_url', 'shelf', 'copy_status']));
    const [fks] = await conn.query(`SELECT CONSTRAINT_NAME AS name FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='loans'`);
    expect(fks.map(f => f.name).sort()).toEqual(['fk_loans_member', 'fk_loans_record']);
    const [migrations] = await conn.query('SELECT version FROM schema_migrations ORDER BY version');
    expect(migrations).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
    const snapshot = await store.circulationSnapshot();
    expect(snapshot.members).toHaveLength(1);
    expect(snapshot.loans).toHaveLength(2);
    expect(snapshot.records[0]).toMatchObject({ title: 'Buku Legacy', copies: 2 });
  } finally {
    await store.pool?.end().catch(() => {});
    await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config, schema_migrations').catch(() => {});
    await conn.end().catch(() => {});
  }
}, 20000);

const preCirculationName = 'MySqlStore MariaDB adapter: legacy schema without circulation tables migrates';
test.skipIf(sqlUrl === undefined)(sqlUrl === undefined ? `${preCirculationName} (TEST_MARIADB_URL not set)` : preCirculationName, async () => {
  if (!sqlUrl?.trim()) throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database');
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection(sqlUrl);
  const [tables] = await conn.query('SHOW TABLES');
  if (tables.length) { await conn.end().catch(() => {}); throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database'); }
  const store = new MySqlStore(sqlUrl);
  try {
    // Historical pre-circulation install on a unicode_ci database: only
    // config/admins/records exist, records.id carries the database
    // collation, and there are no members/loans tables at all. Creating
    // loans with FKs up front would fail errno 150 on collation mismatch.
    await conn.query('CREATE TABLE app_config (k VARCHAR(64) PRIMARY KEY, v JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    await conn.query('CREATE TABLE admins (id VARCHAR(36) PRIMARY KEY, username VARCHAR(128) UNIQUE NOT NULL, password_hash VARCHAR(255) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    await conn.query('CREATE TABLE records (id VARCHAR(36) PRIMARY KEY, title VARCHAR(255) NOT NULL, author VARCHAR(255) NOT NULL, kind VARCHAR(64) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci');
    const config = { installed: true, profile: 'small', libraryName: 'Pra Sirkulasi', appSecret: randomUUID() };
    await conn.query("INSERT INTO app_config(k,v) VALUES('main',?)", [JSON.stringify(config)]);
    await conn.query('INSERT INTO records (id,title,author,kind) VALUES(?,?,?,?)', [randomUUID(), 'Buku Lama', 'Penulis', 'book']);

    expect(await store.getConfig()).toEqual(config);
    const [fks] = await conn.query(`SELECT CONSTRAINT_NAME AS name FROM information_schema.REFERENTIAL_CONSTRAINTS
      WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='loans'`);
    expect(fks.map(f => f.name).sort()).toEqual(['fk_loans_member', 'fk_loans_record']);
    const [migrations] = await conn.query('SELECT version FROM schema_migrations ORDER BY version');
    expect(migrations).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
    const snapshot = await store.circulationSnapshot();
    expect(snapshot.records).toHaveLength(1);
    expect(snapshot.records[0]).toMatchObject({ title: 'Buku Lama', copies: 1 });
    expect(snapshot.members).toEqual([]);
    expect(snapshot.loans).toEqual([]);
  } finally {
    await store.pool?.end().catch(() => {});
    await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config, schema_migrations').catch(() => {});
    await conn.end().catch(() => {});
  }
}, 20000);

const bigNumberName = 'MySqlStore MariaDB adapter: bigNumberStrings lock/counts do not refuse migration';
test.skipIf(sqlUrl === undefined)(sqlUrl === undefined ? `${bigNumberName} (TEST_MARIADB_URL not set)` : bigNumberName, async () => {
  if (!sqlUrl?.trim()) throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database');
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection(sqlUrl);
  const [tables] = await conn.query('SHOW TABLES');
  if (tables.length) { await conn.end().catch(() => {}); throw new Error('TEST_MARIADB_URL must point to a dedicated, empty, disposable database'); }
  const url = sqlUrl + (sqlUrl.includes('?') ? '&' : '?') + 'supportBigNumbers=true&bigNumberStrings=true';
  const store = new MySqlStore(url);
  try {
    // GET_LOCK and COUNT(*) can arrive as strings ("1"/"0") under
    // bigNumberStrings; migration must normalize both before comparing.
    await store.ready();
    const [migrations] = await conn.query('SELECT version FROM schema_migrations ORDER BY version');
    expect(migrations).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
  } finally {
    await store.pool?.end().catch(() => {});
    await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config, schema_migrations').catch(() => {});
    await conn.end().catch(() => {});
  }
}, 20000);
