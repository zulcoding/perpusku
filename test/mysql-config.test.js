import { expect, test } from 'bun:test';
import { circulationRevision, hashPw, MySqlStore } from '../src/store.js';

// Exercise transaction boundaries and generation checks without a network DB in CI.
test('MySqlStore locks config before profile checks and persists the stale-write fence across workers', async () => {
  const config = { installed: true, profile: 'school', libraryName: 'Awal', appSecret: 'old-secret'.repeat(4) };
  const backup = {
    config: { ...config, libraryName: 'Hasil Restore', appSecret: 'new-secret'.repeat(4) },
    admins: [{ id: 'admin-1', username: 'admin', passwordHash: hashPw('password123') }],
    records: [{ id: 'book-1', title: 'Buku Pulih', author: 'Penulis', kind: 'book' }]
  };
  let rows = { main: config };
  const events = [];
  const read = (data, keys) => [keys.filter(k => Object.hasOwn(data, k)).map(k => ({ k, v: JSON.stringify(data[k]) }))];
  const db = {
    query: async sql => {
      expect(sql).toContain("WHERE k IN ('main', 'generation')");
      return read(rows, ['main', 'generation']);
    },
    getConnection: async () => {
      let pending;
      return {
        beginTransaction: async () => { events.push('begin'); pending = { ...rows }; },
        query: async (sql, args) => {
          expect(pending).toBeDefined();
          const lock = sql.match(/WHERE k='(main|generation)' FOR UPDATE$/);
          if (lock) { events.push(`lock ${lock[1]}`); return read(pending, [lock[1]]); }
          events.push(sql.startsWith('INSERT INTO app_config') ? `write ${args[0]}` : sql.split(' ').slice(0, 3).join(' '));
          if (sql.startsWith('INSERT INTO app_config')) pending[args[0]] = JSON.parse(args[1]);
          if (sql === 'SELECT title,author,isbn FROM records') return [[]];
        },
        commit: async () => { rows = pending; events.push('commit'); },
        rollback: async () => { pending = undefined; events.push('rollback'); },
        release: () => events.push('release')
      };
    }
  };
  const restorer = new MySqlStore(''); restorer.db = async () => db;
  const editor = new MySqlStore(''); editor.db = async () => db;
  const snapshot = await editor.getConfigSnapshot();
  expect(snapshot).toEqual({ config, gen: 0 });

  for (const partial of [{ ...backup, members: [] }, { ...backup, loans: [] }]) {
    await expect(restorer.importAll(partial, snapshot.gen)).rejects.toThrow('invalid backup circulation');
    expect(events).toEqual([]);
    expect(await editor.getConfigSnapshot()).toEqual(snapshot);
  }

  const rejectedTransaction = ['begin', 'lock main', 'lock generation', 'rollback', 'release'];
  await expect(restorer.importAll({ ...backup, config: { ...backup.config, profile: 'small' } }, snapshot.gen)).rejects.toMatchObject({ code: 'PROFILE_LOCKED' });
  expect(events.splice(0)).toEqual(rejectedTransaction);
  expect(await editor.getConfigSnapshot()).toEqual(snapshot);

  await restorer.importAll(backup, snapshot.gen);
  expect(events.splice(0)).toEqual(['begin', 'lock main', 'lock generation', 'write main', 'DELETE FROM loans', 'DELETE FROM members', 'DELETE FROM admins', 'DELETE FROM records', 'INSERT INTO admins', 'INSERT INTO records', 'write generation', 'commit', 'release']);
  await expect(editor.updateConfigFields({ libraryName: 'Jangan Timpa' }, snapshot.gen, 'school')).rejects.toMatchObject({ code: 'STALE' });
  expect(events.splice(0)).toEqual(rejectedTransaction);
  const current = await editor.getConfigSnapshot();
  expect(current).toEqual({ config: { ...backup.config, circulationRevision: expect.any(String), sessionEpoch: expect.any(String), mcpTokens: [], mcpLedger: [] }, gen: 1 });
  expect(circulationRevision(current.config)).not.toBe(circulationRevision(snapshot.config));

  await editor.updateConfigFields({ address: 'Alamat Baru' }, current.gen, 'school');
  expect(events.splice(0)).toEqual(['begin', 'lock main', 'lock generation', 'write main', 'commit', 'release']);
  await editor.updateConfigFields({ profile: 'small' }, current.gen, 'school');
  expect(events).toEqual(['begin', 'lock main', 'lock generation', 'write main', 'write generation', 'commit', 'release']);
  const afterProfile = { ...current.config, address: 'Alamat Baru', profile: 'small' };
  expect(await restorer.getConfigSnapshot()).toEqual({ config: afterProfile, gen: 2 });
  events.length = 0;
  const oldFence = { gen: 2, sessionEpoch: afterProfile.sessionEpoch };
  const record = { title: 'Buku Impor', author: 'Penulis', kind: 'book', copies: 1, _row: 1 };
  const revision = circulationRevision(afterProfile);
  await editor.updateConfigFields({ sessionEpoch: 'revoked' }, oldFence, 'small');
  expect(events.splice(0)).toEqual(['begin', 'lock main', 'lock generation', 'write main', 'write generation', 'commit', 'release']);
  for (const write of [
    () => restorer.updateConfigFields({ sessionEpoch: 'stale' }, oldFence, 'small'),
    () => restorer.addRecord(record, oldFence),
    () => restorer.importRecords([record], oldFence),
    () => restorer.importRecords([record], { ...oldFence, gen: 3 }),
    () => restorer.createMember({ code: 'AG-002', name: 'Usang' }, revision, oldFence),
    () => restorer.checkout({}, revision, oldFence),
    () => restorer.checkin('loan-1', revision, oldFence)
  ]) {
    await expect(write()).rejects.toMatchObject({ code: 'STALE' });
    expect(events.splice(0)).toEqual(rejectedTransaction);
  }
  expect(await restorer.importRecords([record], { gen: 3, sessionEpoch: 'revoked' })).toEqual({ inserted: 1, skipped: [] });
  expect(events.splice(0)).toEqual(['begin', 'lock main', 'lock generation', 'SELECT title,author,isbn FROM', 'INSERT INTO records', 'commit', 'release']);
  await restorer.importAll({ ...backup, config: { ...backup.config, profile: 'small', sessionEpoch: 'from-backup' } }, 3);
  expect(await editor.getConfigSnapshot()).toEqual({ config: { ...backup.config, profile: 'small', circulationRevision: expect.any(String), sessionEpoch: 'revoked', mcpTokens: [], mcpLedger: [] }, gen: 4 });
});
