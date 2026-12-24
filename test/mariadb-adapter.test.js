import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { hashPw, MySqlStore } from '../src/store.js';

// MariaDB-only adapter guarantees (ADR-0007 PR2): migration record +
// checksum refusal, generated active_copy, FK RESTRICT, one active loan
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
  try {
    const [tables] = await conn.query('SHOW TABLES');
    expect(tables, 'TEST_MARIADB_URL must point to a dedicated, empty, disposable database').toEqual([]);

    const store = open();
    const config = { installed: true, profile: 'small', libraryName: 'Uji Adapter', appSecret: randomUUID() };
    expect(await store.install(config, 'admin', hashPw('test-password'), { title: 'Contoh', author: 'Tim', kind: 'book' })).toBe(true);

    const [migrations] = await conn.query('SELECT version, checksum FROM schema_migrations');
    expect(migrations).toHaveLength(1);
    expect(migrations[0].version).toBe(1);
    expect(migrations[0].checksum).toMatch(/^[0-9a-f]{64}$/);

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
    const returned = await store.checkin(loan.id, revision);
    expect(typeof returned.returnedAt).toBe('string');
    const [[returnedRow]] = await conn.query('SELECT active_copy AS activeCopy FROM loans WHERE id=?', [loan.id]);
    expect(returnedRow.activeCopy).toBeNull();
    await expect(store.checkin(loan.id, revision)).rejects.toMatchObject({ status: 409 });

    // Tampered migration checksum refuses startup instead of guessing.
    await conn.query("UPDATE schema_migrations SET checksum=REPEAT('0',64) WHERE version=1");
    await expect(open().getConfig()).rejects.toThrow(/checksum mismatch/);
  } finally {
    await Promise.allSettled(stores.map(store => store.pool?.end()));
    await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config, schema_migrations').catch(() => {});
    await conn.end().catch(() => {});
  }
}, 20000);
