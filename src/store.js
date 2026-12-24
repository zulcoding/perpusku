import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { CirculationError, checkoutCopy, isActive, registerMember, returnLoan, validateCirculation } from './circulation.js';
import { assertStoreContract } from './storage/contracts.js';

export const hashPw = (pw) => { const s = randomBytes(16).toString('hex'); return `scrypt:${s}:${scryptSync(pw, s, 64).toString('hex')}`; };
export const verifyPw = (pw, stored) => { try { const [, s, h] = stored.split(':'); const a = Buffer.from(h, 'hex'), b = scryptSync(pw, s, 64); return a.length === b.length && timingSafeEqual(a, b); } catch { return false; } };

export const PROFILES = ['pemda', 'school', 'small'];
const storeError = (code, message) => Object.assign(new Error(message), { code });
function checkGeneration(expected, current) {
  if (expected !== undefined && expected !== current) throw storeError('STALE', 'stale generation');
}
function checkProfile(config, expected) {
  if (expected !== undefined && config.profile !== expected) throw storeError('PROFILE_LOCKED', 'profile locked');
}
function mergeConfig(config, fields, expectedProfile) {
  checkProfile(config, expectedProfile);
  if (Object.hasOwn(fields, 'profile') && !PROFILES.includes(fields.profile)) throw new Error('invalid profile');
  return { ...config, ...fields };
}

const fencesConfigWrites = fields => Object.hasOwn(fields, 'profile') || Object.hasOwn(fields, 'sessionEpoch');
const backupConfig = ({ circulationRevision, sessionEpoch, ...config }) => config;
function restoredConfig(incoming, current) {
  // Restore data, not session state. In particular an old backup must never undo a logout.
  const config = { ...backupConfig(incoming), circulationRevision: randomUUID() };
  const epoch = incoming.appSecret === current.appSecret ? current.sessionEpoch : randomUUID();
  if (epoch !== undefined) config.sessionEpoch = epoch;
  return config;
}

// Internal revision, backed by the config row and replaced on every restore.
export const circulationRevision = cfg => cfg.circulationRevision || createHash('sha256').update(cfg.appSecret).digest('hex');
const checkRevision = (cfg, revision) => {
  if (!cfg.installed || circulationRevision(cfg) !== revision) throw storeError('STALE', 'stale circulation revision');
};

export function validateBackup(d) {
  const str = v => typeof v === 'string' && v.trim().length > 0;
  if (!d || typeof d !== 'object' || !d.config || typeof d.config !== 'object') throw new Error('invalid backup');
  if (!Array.isArray(d.admins) || !Array.isArray(d.records)) throw new Error('invalid backup');
  for (const a of d.admins) if (!a || !str(a.id) || !str(a.username) || typeof a.passwordHash !== 'string' || !/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/.test(a.passwordHash)) throw new Error('invalid backup admin');
  for (const r of d.records) {
    if (!r || !str(r.id) || !str(r.title) || !str(r.author) || !str(r.kind)) throw new Error('invalid backup record');
    for (const key of ['publisher', 'isbn', 'classification'])
      if (r[key] !== undefined && r[key] !== null && typeof r[key] !== 'string') throw new Error('invalid backup record field');
    if (r.year !== undefined && r.year !== null && (!Number.isInteger(r.year) || r.year < 1000 || r.year > 9999)) throw new Error('invalid backup year');
    if (r.copies !== undefined && (!Number.isInteger(r.copies) || r.copies < 1 || r.copies > 100000)) throw new Error('invalid backup copies');
  }
  const c = d.config;
  if (c.installed !== true || !str(c.libraryName) || !PROFILES.includes(c.profile) || !str(c.appSecret) || c.appSecret.length < 32) throw new Error('invalid backup config');
  for (const key of ['address', 'hours', 'phone', 'email', 'adminName', 'adminRole', 'adminEmail', 'circulationRevision'])
    if (c[key] !== undefined && typeof c[key] !== 'string') throw new Error('invalid backup config field');
  if (d.admins.length < 1) throw new Error('invalid backup: no admin');
  const uniq = (arr, k) => new Set(arr.map(x => x[k])).size === arr.length;
  if (!uniq(d.admins, 'id') || !uniq(d.admins, 'username') || !uniq(d.records, 'id')) throw new Error('invalid backup: duplicate ids');
  validateCirculation(d);
  return d;
}

export class FileStore {
  constructor(dir) { this.dir = dir; this.file = join(dir, 'db.json'); this.data = null; this.queue = Promise.resolve(); this.loading = null; this.generation = 0; }
  serialize(fn) { const run = this.queue.then(fn, fn); this.queue = run.catch(() => {}); return run; }
  async load() { if (this.data) return this.data;
    if (!this.loading) this.loading = (async () => { await mkdir(this.dir, { recursive: true });
      let data;
      try { data = JSON.parse(await readFile(this.file, 'utf8')); }
      catch (e) { if (e.code !== 'ENOENT') throw e; data = { config: {}, admins: [], records: [] }; }
      const empty = data && JSON.stringify(data.config) === '{}' && ['admins', 'records'].every(k => Array.isArray(data[k]) && data[k].length === 0) && ['members', 'loans'].every(k => data[k] === undefined || (Array.isArray(data[k]) && data[k].length === 0));
      if (!empty) validateBackup(data);
      this.data = { members: [], loans: [], ...data }; return this.data; })().finally(() => { this.loading = null; });
    return this.loading; }
  async persist(data) { const tmp = `${this.file}.${randomUUID()}.tmp`; await writeFile(tmp, JSON.stringify(data, null, 2)); await rename(tmp, this.file); }
  async mutate(fn, expectedGen, invalidate = false) { return this.serialize(async () => {
    checkGeneration(expectedGen, this.generation);
    const cur = await this.load(); const next = structuredClone(cur);
    const out = fn(next); await this.persist(next); this.data = next;
    if (invalidate) this.generation++;
    return out; }); }
  async getConfigSnapshot() { await this.load(); return { config: structuredClone(this.data.config), gen: this.generation }; }
  async getConfig() { return (await this.getConfigSnapshot()).config; }
  async updateConfigFields(fields, gen, expectedProfile) {
    await this.mutate(d => { d.config = mergeConfig(d.config, fields, expectedProfile); }, gen, fencesConfigWrites(fields));
  }
  async createAdmin(username, passwordHash) { await this.mutate(d => { d.admins = [{ id: randomUUID(), username, passwordHash }]; }); }
  async findAdmin(u) { return (await this.load()).admins.find(a => a.username === u) || null; }
  async listRecords() { return structuredClone((await this.load()).records); }
  async addRecord(r, gen) { return this.mutate(d => { const rec = { id: randomUUID(), ...r }; d.records.push(rec); return rec; }, gen); }
  async importRecords(rows, gen) { return this.mutate(d => {
    const keys = new Set(d.records.map(recordKey)); let inserted = 0; const skipped = [];
    for (const input of rows) {
      const { _row, ...record } = input; const key = recordKey(record);
      if (keys.has(key)) { skipped.push({ row: _row, reason: 'duplikat ISBN atau judul/pengarang' }); continue; }
      d.records.push({ id: randomUUID(), ...record }); keys.add(key); inserted++;
    }
    return { inserted, skipped };
  }, gen); }
  async install(config, username, passwordHash, demo) { return this.mutate(d => {
    if (d.config.installed) return false;
    d.admins = [{ id: randomUUID(), username, passwordHash }];
    d.records = [{ id: randomUUID(), ...demo }]; d.config = config; return true; }); }
  async circulationSnapshot() {
    const { config, records, members, loans } = await this.load();
    return structuredClone({ records, members, loans, revision: config.installed ? circulationRevision(config) : null });
  }
  async createMember(input, revision) { return this.mutate(d => {
    checkRevision(d.config, revision);
    const member = registerMember(d.members, input); d.members.push(member); return member;
  }); }
  async checkout(input, revision) { return this.mutate(d => {
    checkRevision(d.config, revision);
    const loan = checkoutCopy(d, input); d.loans.push(loan); return loan;
  }); }
  async checkin(id, revision) { return this.mutate(d => {
    checkRevision(d.config, revision);
    const loan = returnLoan(d.loans, id); d.loans[d.loans.findIndex(l => l.id === id)] = loan; return loan;
  }); }
  async exportAll() { const data = structuredClone(await this.load()); return { ...data, config: backupConfig(data.config) }; }
  async importAll(d, gen) { validateBackup(d); const next = structuredClone({ members: [], loans: [], ...d });
    await this.serialize(async () => {
      checkGeneration(gen, this.generation);
      const { config } = await this.load();
      checkProfile(config, next.config.profile);
      next.config = restoredConfig(next.config, config);
      await this.persist(next); this.data = next; this.generation++;
    });
  }
}

const cleanKey = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
const recordKey = record => {
  const isbn = String(record.isbn || '').replace(/[^0-9X]/gi, '').toUpperCase();
  return isbn ? `isbn:${isbn}` : `book:${cleanKey(record.title)}|${cleanKey(record.author)}`;
};

const configSnapshotQuery = "SELECT k, v FROM app_config WHERE k IN ('main', 'generation')";
const decodeConfigSnapshot = rows => {
  const values = new Map(rows.map(({ k, v }) => [k, typeof v === 'string' ? JSON.parse(v) : v]));
  return { config: values.get('main') ?? {}, gen: values.get('generation') ?? 0 };
};
const writeMysqlConfig = (conn, key, value) => conn.query('INSERT INTO app_config(k,v) VALUES(?,?) ON DUPLICATE KEY UPDATE v=VALUES(v)', [key, JSON.stringify(value)]);

const SELECT_RECORDS = 'SELECT id,title,author,kind,publisher,publication_year AS year,isbn,classification,copies FROM records';
const SELECT_MEMBERS = 'SELECT id,code,name,created_at AS createdAt FROM members';
const SELECT_LOANS = 'SELECT id,member_id AS memberId,record_id AS recordId,copy_number AS copyNumber,loaned_at AS loanedAt,due_at AS dueAt,returned_at AS returnedAt FROM loans';
const insertMember = (conn, m) => conn.query('INSERT INTO members (id,code,name,created_at) VALUES(?,?,?,?)', [m.id, m.code, m.name, m.createdAt]);
const insertLoan = (conn, l) => conn.query('INSERT INTO loans (id,member_id,record_id,copy_number,loaned_at,due_at,returned_at,active_copy) VALUES(?,?,?,?,?,?,?,?)', [l.id, l.memberId, l.recordId, l.copyNumber, l.loanedAt, l.dueAt, l.returnedAt, isActive(l) ? l.copyNumber : null]);
const configValue = rows => rows[0] ? (typeof rows[0].v === 'string' ? JSON.parse(rows[0].v) : rows[0].v) : {};

export class MySqlStore {
  constructor(url) { this.url = url; this.pool = null; this.ready = null; this.generation = 0; this.queue = Promise.resolve(); }
  serialize(fn) { const run = this.queue.then(fn, fn); this.queue = run.catch(() => {}); return run; }
  async db() {
    if (!this.ready) this.ready = (async () => {
      if (!this.pool) { const mysql = (await import('mysql2/promise')).default; this.pool = mysql.createPool(this.url); }
      await this.pool.query('CREATE TABLE IF NOT EXISTS app_config (k VARCHAR(64) PRIMARY KEY, v JSON NOT NULL)');
      await this.pool.query('CREATE TABLE IF NOT EXISTS admins (id VARCHAR(36) PRIMARY KEY, username VARCHAR(128) UNIQUE NOT NULL, password_hash VARCHAR(255) NOT NULL)');
      await this.pool.query('CREATE TABLE IF NOT EXISTS records (id VARCHAR(36) PRIMARY KEY, title VARCHAR(255) NOT NULL, author VARCHAR(255) NOT NULL, kind VARCHAR(64) NOT NULL)');
      const [columns] = await this.pool.query('SHOW COLUMNS FROM records'); const present = new Set(columns.map(c => c.Field));
      const additions = { publisher: 'VARCHAR(255) NULL', publication_year: 'SMALLINT UNSIGNED NULL', isbn: 'VARCHAR(32) NULL', classification: 'VARCHAR(128) NULL', copies: 'INT UNSIGNED NOT NULL DEFAULT 1' };
      for (const [name, definition] of Object.entries(additions)) if (!present.has(name)) {
        try { await this.pool.query(`ALTER TABLE records ADD COLUMN ${name} ${definition}`); }
        catch (e) { if (e.code !== 'ER_DUP_FIELDNAME') throw e; }
      }
      await this.pool.query(`CREATE TABLE IF NOT EXISTS members (
        id VARCHAR(36) PRIMARY KEY, code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin UNIQUE NOT NULL,
        name VARCHAR(120) NOT NULL, created_at CHAR(24) NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
      await this.pool.query(`CREATE TABLE IF NOT EXISTS loans (
        id VARCHAR(36) PRIMARY KEY, member_id VARCHAR(36) NOT NULL, record_id VARCHAR(36) NOT NULL,
        copy_number INT UNSIGNED NOT NULL, loaned_at CHAR(24) NOT NULL, due_at CHAR(24) NOT NULL, returned_at CHAR(24) NULL,
        active_copy INT UNSIGNED NULL,
        CHECK ((returned_at IS NULL AND active_copy IS NOT NULL AND active_copy = copy_number) OR (returned_at IS NOT NULL AND active_copy IS NULL)),
        UNIQUE KEY one_active_loan_per_copy (record_id, active_copy),
        KEY copy_history (record_id, copy_number)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    })().catch(e => { this.ready = null; throw e; });
    await this.ready; return this.pool;
  }
  async getConfig() { const [r] = await (await this.db()).query("SELECT v FROM app_config WHERE k='main'"); return r[0] ? (typeof r[0].v === 'string' ? JSON.parse(r[0].v) : r[0].v) : {}; }
  async getConfigSnapshot() {
    const [rows] = await (await this.db()).query(configSnapshotQuery);
    return decodeConfigSnapshot(rows);
  }
  async writeConfigTransaction(gen, invalidate, write) { return this.serialize(async () => {
    const conn = await (await this.db()).getConnection();
    try {
      await conn.beginTransaction();
      // Lock the installed config first; all config writes take this same lock.
      const [main] = await conn.query("SELECT k, v FROM app_config WHERE k='main' FOR UPDATE");
      // Persist the generation separately from backups so other workers see it too.
      const [generation] = await conn.query("SELECT k, v FROM app_config WHERE k='generation' FOR UPDATE");
      const current = decodeConfigSnapshot([...main, ...generation]);
      checkGeneration(gen, current.gen);
      await write(conn, current.config);
      if (invalidate) await writeMysqlConfig(conn, 'generation', current.gen + 1);
      await conn.commit();
      if (invalidate) this.generation++; // Local fence for existing record operations.
    } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  }); }
  async updateConfigFields(fields, gen, expectedProfile) {
    await this.writeConfigTransaction(gen, fencesConfigWrites(fields), (conn, config) =>
      writeMysqlConfig(conn, 'main', mergeConfig(config, fields, expectedProfile)));
  }
  async createAdmin(u, h) { const db = await this.db(); await db.query('DELETE FROM admins'); await db.query('INSERT INTO admins VALUES(?,?,?)', [randomUUID(), u, h]); }
  async findAdmin(u) { const [r] = await (await this.db()).query('SELECT username, password_hash AS passwordHash FROM admins WHERE username=?', [u]); return r[0] || null; }
  async listRecords() { const [r] = await (await this.db()).query(`${SELECT_RECORDS} ORDER BY title`); return r; }
  async addRecord(r, gen) { if (gen !== undefined && gen !== this.generation) throw Object.assign(new Error('stale generation'), { code: 'STALE' }); const rec = { id: randomUUID(), copies: 1, ...r }; await (await this.db()).query('INSERT INTO records (id,title,author,kind,publisher,publication_year,isbn,classification,copies) VALUES(?,?,?,?,?,?,?,?,?)', [rec.id, rec.title, rec.author, rec.kind, rec.publisher || null, rec.year || null, rec.isbn || null, rec.classification || null, rec.copies]); return rec; }
  async importRecords(rows, gen) { return this.serialize(async () => {
    if (gen !== undefined && gen !== this.generation) throw Object.assign(new Error('stale generation'), { code: 'STALE' });
    const db = await this.db(); const conn = await db.getConnection();
    try { await conn.beginTransaction(); const [current] = await conn.query('SELECT title,author,isbn FROM records'); const keys = new Set(current.map(recordKey)); let inserted = 0; const skipped = [];
      for (const input of rows) { const { _row, ...record } = input; const key = recordKey(record);
        if (keys.has(key)) { skipped.push({ row: _row, reason: 'duplikat ISBN atau judul/pengarang' }); continue; }
        await conn.query('INSERT INTO records (id,title,author,kind,publisher,publication_year,isbn,classification,copies) VALUES(?,?,?,?,?,?,?,?,?)', [randomUUID(), record.title, record.author, record.kind, record.publisher || null, record.year || null, record.isbn || null, record.classification || null, record.copies]);
        keys.add(key); inserted++;
      }
      await conn.commit(); return { inserted, skipped };
    } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  }); }
  async install(config, username, passwordHash, demo) { const db = await this.db(); const conn = await db.getConnection();
    try { await conn.beginTransaction();
      const [r] = await conn.query("SELECT v FROM app_config WHERE k='main' FOR UPDATE");
      const cur = r[0] ? (typeof r[0].v === 'string' ? JSON.parse(r[0].v) : r[0].v) : {};
      if (cur.installed) { await conn.rollback(); return false; }
      await conn.query('DELETE FROM loans'); await conn.query('DELETE FROM members');
      await conn.query('DELETE FROM admins'); await conn.query('DELETE FROM records');
      await conn.query('INSERT INTO admins VALUES(?,?,?)', [randomUUID(), username, passwordHash]);
      await conn.query('INSERT INTO records (id,title,author,kind,copies) VALUES(?,?,?,?,?)', [randomUUID(), demo.title, demo.author, demo.kind, 1]);
      await conn.query("INSERT INTO app_config(k,v) VALUES('main',?) ON DUPLICATE KEY UPDATE v=VALUES(v)", [JSON.stringify(config)]);
      await conn.commit(); return true; } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); } }
  // The main config row serializes circulation and restore even across pool/process boundaries.
  async circulate(revision, fn) { return this.serialize(async () => {
    const conn = await (await this.db()).getConnection();
    try {
      await conn.beginTransaction();
      const [rows] = await conn.query("SELECT v FROM app_config WHERE k='main' FOR UPDATE");
      checkRevision(configValue(rows), revision);
      const result = await fn(conn);
      await conn.commit(); return result;
    } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  }); }
  async createMember(input, revision) { return this.circulate(revision, async conn => {
    const member = registerMember([], input);
    try { await insertMember(conn, member); }
    catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new CirculationError(409, 'Kode kartu sudah digunakan.'); throw e; }
    return member;
  }); }
  async checkout(input, revision) { return this.circulate(revision, async conn => {
    const [members] = await conn.query(`${SELECT_MEMBERS} WHERE id=?`, [input.memberId]);
    const [records] = await conn.query(`${SELECT_RECORDS} WHERE id=?`, [input.recordId]);
    const [loans] = await conn.query(`${SELECT_LOANS} WHERE id=? OR (record_id=? AND copy_number=?)`, [input.loanId, input.recordId, input.copyNumber]);
    const loan = checkoutCopy({ members, records, loans }, input);
    await insertLoan(conn, loan); return loan;
  }); }
  async checkin(id, revision) { return this.circulate(revision, async conn => {
    const [loans] = await conn.query(`${SELECT_LOANS} WHERE id=?`, [id]);
    const loan = returnLoan(loans, id);
    await conn.query('UPDATE loans SET returned_at=?,active_copy=NULL WHERE id=?', [loan.returnedAt, loan.id]); return loan;
  }); }
  async snapshot(includeAdmin = false) {
    const conn = await (await this.db()).getConnection();
    try {
      await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await conn.beginTransaction();
      const [records] = await conn.query(`${SELECT_RECORDS} ORDER BY title`);
      const [members] = await conn.query(SELECT_MEMBERS);
      const [loans] = await conn.query(SELECT_LOANS);
      const [rows] = await conn.query("SELECT v FROM app_config WHERE k='main'");
      const config = configValue(rows);
      const result = { records, members, loans };
      if (includeAdmin) {
        const [admins] = await conn.query('SELECT id,username,password_hash AS passwordHash FROM admins');
        Object.assign(result, { config: backupConfig(config), admins });
      } else result.revision = config.installed ? circulationRevision(config) : null;
      await conn.commit(); return result;
    } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
  }
  async circulationSnapshot() { return this.snapshot(); }
  async exportAll() { return this.snapshot(true); }
  async importAll(d, gen) {
    validateBackup(d); const next = structuredClone(d);
    await this.writeConfigTransaction(gen, true, async (conn, config) => {
      checkProfile(config, next.config.profile);
      await writeMysqlConfig(conn, 'main', restoredConfig(next.config, config));
      await conn.query('DELETE FROM loans'); await conn.query('DELETE FROM members');
      await conn.query('DELETE FROM admins'); await conn.query('DELETE FROM records');
      for (const a of next.admins) await conn.query('INSERT INTO admins VALUES(?,?,?)', [a.id, a.username, a.passwordHash]);
      for (const r of next.records) await conn.query('INSERT INTO records (id,title,author,kind,publisher,publication_year,isbn,classification,copies) VALUES(?,?,?,?,?,?,?,?,?)', [r.id, r.title, r.author, r.kind, r.publisher || null, r.year || null, r.isbn || null, r.classification || null, r.copies || 1]);
      for (const member of next.members ?? []) await insertMember(conn, member);
      for (const loan of next.loans ?? []) await insertLoan(conn, loan);
    });
  }
}
export const makeStore = (env = process.env) => assertStoreContract(
  env.DATABASE_URL ? new MySqlStore(env.DATABASE_URL) : new FileStore(env.DATA_DIR || './data')
);
