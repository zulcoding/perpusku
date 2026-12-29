import { recordKey, checkItemCodes, planItems } from './item-import.js';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID, scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { assertRecordEdit, CirculationError, checkoutCopy, COPY_STATUSES, isActive, registerMember, returnLoan, validateCirculation } from './circulation.js';
import { assertStoreContract } from './storage/contracts.js';

export const hashPw = (pw) => { const s = randomBytes(16).toString('hex'); return `scrypt:${s}:${scryptSync(pw, s, 64).toString('hex')}`; };
export const verifyPw = (pw, stored) => { try { const [, s, h] = stored.split(':'); const a = Buffer.from(h, 'hex'), b = scryptSync(pw, s, 64); return a.length === b.length && timingSafeEqual(a, b); } catch { return false; } };

export const PROFILES = ['pemda', 'school', 'small'];
const storeError = (code, message) => Object.assign(new Error(message), { code });
function checkWriteFence(fence, gen, config) {
  if (fence === undefined) return;
  if (typeof fence === 'number' ? fence !== gen : fence.gen !== gen || fence.sessionEpoch !== config.sessionEpoch) {
    throw storeError('STALE', 'stale generation');
  }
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
// MCP pairing tokens are installation credentials, not portable backup
// data: hashes never leave in an export, and a restore invalidates every
// token instead of resurrecting revoked ones (Dot PR#36 P1).
const backupConfig = ({ circulationRevision, sessionEpoch, mcpTokens, mcpLedger, ...config }) => config;
// Ordinary loans, edits and imports do not rotate the session fence. Include
// their actual content when a restore must match a previously downloaded state.
export function backupVersion({ config, admins, records, members, loans }) {
  const hash = createHash('sha256').update(JSON.stringify(backupConfig(config)));
  for (const rows of [admins, records, members, loans]) {
    hash.update('[');
    for (const row of [...rows].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
      hash.update(JSON.stringify(row));
    }
    hash.update(']');
  }
  return hash.digest('hex');
}
function checkRestoreVersion(data, expected) {
  if (backupVersion(data) !== expected) throw storeError('STALE', 'backup changed');
}
function restoredConfig(incoming, current, signOut) {
  // Restore data, not session state. In particular an old backup must never undo a logout.
  const config = { ...backupConfig(incoming), circulationRevision: randomUUID(), mcpTokens: [], mcpLedger: [] };
  const epoch = !signOut && incoming.appSecret === current.appSecret ? current.sessionEpoch : randomUUID();
  if (epoch !== undefined) config.sessionEpoch = epoch;
  return config;
}

// Internal revision, backed by the config row and replaced on every restore.
export const circulationRevision = cfg => cfg.circulationRevision || createHash('sha256').update(cfg.appSecret).digest('hex');
const checkRevision = (cfg, revision) => {
  if (!cfg.installed || circulationRevision(cfg) !== revision) throw storeError('STALE', 'stale circulation revision');
};

// The same book can have missing optional fields on SQL and empty strings on
// disk. Hash a fixed field order (copy keys are integer indexes) and include
// the restore revision so an old tab cannot write across a restore.
export function recordEditVersion(record, revision) {
  const values = [
    revision, record.id, record.kind, record.title, record.author,
    record.publisher ?? '', record.year ?? null, record.isbn ?? '',
    record.classification ?? '', record.copies ?? 1, record.documentUrl ?? '',
    record.shelf ?? '', record.copyStatus ?? {}, record.copyCodes ?? [],
  ];
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

function checkRecordVersion(record, config, expectedVersion) {
  if (expectedVersion !== undefined && expectedVersion !== recordEditVersion(record, circulationRevision(config))) {
    throw new CirculationError(409, 'Data buku telah berubah. Perubahan Anda belum disimpan. Periksa data terbaru di bawah sebelum menyimpan kembali.');
  }
}

export function validateBackup(d) {
  const str = v => typeof v === 'string' && v.trim().length > 0;
  if (!d || typeof d !== 'object' || !d.config || typeof d.config !== 'object') throw new Error('invalid backup');
  if (!Array.isArray(d.admins) || !Array.isArray(d.records)) throw new Error('invalid backup');
  for (const a of d.admins) if (!a || !str(a.id) || !str(a.username) || typeof a.passwordHash !== 'string' || !/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/.test(a.passwordHash)) throw new Error('invalid backup admin');
  for (const r of d.records) {
    if (!r || !str(r.id) || !str(r.title) || !str(r.author) || !str(r.kind)) throw new Error('invalid backup record');
    for (const key of ['publisher', 'isbn', 'classification', 'documentUrl'])
      if (r[key] !== undefined && r[key] !== null && (typeof r[key] !== 'string' || (key === 'documentUrl' && r[key].length > 2048))) throw new Error('invalid backup record field');
    if (r.year !== undefined && r.year !== null && (!Number.isInteger(r.year) || r.year < 1000 || r.year > 9999)) throw new Error('invalid backup year');
    if (r.copies !== undefined && (!Number.isInteger(r.copies) || r.copies < 1 || r.copies > 100000)) throw new Error('invalid backup copies');
    if (r.shelf !== undefined && r.shelf !== null && (typeof r.shelf !== 'string' || r.shelf.length > 64)) throw new Error('invalid backup shelf');
    if (r.copyStatus !== undefined && r.copyStatus !== null) {
      if (typeof r.copyStatus !== 'object' || Array.isArray(r.copyStatus)) throw new Error('invalid backup copy status');
      for (const [key, value] of Object.entries(r.copyStatus)) {
        const n = Number(key);
        if (String(n) !== key || n < 1 || n > (r.copies ?? 1) || !COPY_STATUSES.includes(value)) throw new Error('invalid backup copy status');
      }
    }
  }
  const c = d.config;
  if (c.installed !== true || !str(c.libraryName) || !PROFILES.includes(c.profile) || !str(c.appSecret) || c.appSecret.length < 32) throw new Error('invalid backup config');
  for (const key of ['address', 'hours', 'phone', 'email', 'adminName', 'adminRole', 'adminEmail', 'circulationRevision', 'theme'])
    if (c[key] !== undefined && typeof c[key] !== 'string') throw new Error('invalid backup config field');
  // Theme draft/revision state (slice 3) is re-validated + digest-checked
  // at render/apply time; backup validation only bounds its shape/size so
  // a hostile backup cannot bloat config. Invalid entries never render.
  for (const [key, cap] of [['themeDrafts', 20], ['themeRevisions', 20], ['mcpTokens', 20], ['mcpLedger', 1000]])
    if (c[key] !== undefined && (!Array.isArray(c[key]) || c[key].length > cap)) throw new Error('invalid backup theme state');
  if (c.activeThemePackage !== undefined && c.activeThemePackage !== null
    && (typeof c.activeThemePackage !== 'object' || Array.isArray(c.activeThemePackage))) throw new Error('invalid backup theme state');
  if (c.activeThemeDigest !== undefined && c.activeThemeDigest !== null && typeof c.activeThemeDigest !== 'string') throw new Error('invalid backup theme state');
  if (c.themeRevision !== undefined && (!Number.isInteger(c.themeRevision) || c.themeRevision < 0)) throw new Error('invalid backup theme state');
  if (d.admins.length < 1) throw new Error('invalid backup: no admin');
  const uniq = (arr, k) => new Set(arr.map(x => x[k])).size === arr.length;
  if (!uniq(d.admins, 'id') || !uniq(d.admins, 'username') || !uniq(d.records, 'id')) throw new Error('invalid backup: duplicate ids');
  checkItemCodes(d.records);
  validateCirculation(d);
  return d;
}

const RECEIPT_CAP = 1000;
function receiptPrior(config, receipt) {
  if (!receipt) return null;
  // Re-authenticate inside the transaction against locked config: a token
  // revoked mid-call must not complete its circulation write (Mia PR#39 P2).
  if (receipt.authorize && !receipt.authorize(config)) {
    throw new CirculationError(401, 'unauthorized: pairing token missing, expired, or revoked');
  }
  const entry = (Array.isArray(config.mcpLedger) ? config.mcpLedger : []).find(e => e?.id === receipt.id);
  if (!entry) return null;
  if (entry.digest !== receipt.digest) throw new CirculationError(409, 'Idempotency key sudah dipakai untuk payload berbeda.');
  return { loan: null, duplicate: true, result: entry.result };
}
function recordReceipt(config, receipt, loan) {
  const result = receipt.resultFor(loan);
  const entries = (Array.isArray(config.mcpLedger) ? config.mcpLedger : []).filter(e => e?.id !== receipt.id);
  entries.push({ id: receipt.id, digest: receipt.digest, kind: receipt.kind || null, result, at: receipt.at });
  // Plain FIFO: the newest receipt always survives insertion. Preferring
  // checkin receipts let a saturated all-checkin ledger evict a brand-new
  // checkout receipt instantly, disabling same-key conflict detection for
  // fresh keys (Astra PR#39 P1). Checkin replay safety no longer depends
  // on retention: checkin is bound to loanId.
  config.mcpLedger = entries.slice(-RECEIPT_CAP);
  return { loan, duplicate: false, result };
}

export class FileStore {
  constructor(dir) { this.dir = dir; this.file = join(dir, 'db.json'); this.data = null; this.queue = Promise.resolve(); this.loading = null; this.generation = 0; }
  serialize(fn) { const run = this.queue.then(fn, fn); this.queue = run.catch(() => {}); return run; }
  // FileStore is single-process only (Dot PR#36 R2 P1): no cross-process
  // lock/refresh protocol. MCP stdio refuses this backend before opening
  // it; MariaDB is the only concurrent (web + MCP) backend.
  async load() { if (this.data) return this.data;
    if (!this.loading) this.loading = (async () => { await mkdir(this.dir, { recursive: true });
      let raw = null;
      try { raw = await readFile(this.file, 'utf8'); }
      catch (e) { if (e.code !== 'ENOENT') throw e; }
      let data;
      if (raw === null) data = { config: {}, admins: [], records: [] };
      else {
        // Never surface the parser error: its snippet can contain patron
        // data from db.json, and startup errors go to operator logs.
        try { data = JSON.parse(raw); }
        catch { throw new Error('db.json contains invalid JSON; fix or restore it from backup, then restart'); }
      }
      const empty = data && JSON.stringify(data.config) === '{}' && ['admins', 'records'].every(k => Array.isArray(data[k]) && data[k].length === 0) && ['members', 'loans'].every(k => data[k] === undefined || (Array.isArray(data[k]) && data[k].length === 0));
      if (!empty) validateBackup(data);
      this.data = { members: [], loans: [], ...data }; return this.data; })().finally(() => { this.loading = null; });
    return this.loading; }
  async ready() { await this.load(); }
  async persist(data) { const tmp = `${this.file}.${randomUUID()}.tmp`; await writeFile(tmp, JSON.stringify(data, null, 2)); await rename(tmp, this.file); }
  async mutate(fn, fence, invalidate = false) { return this.serialize(async () => {
    const cur = await this.load();
    checkWriteFence(fence, this.generation, cur.config);
    const next = structuredClone(cur);
    const out = fn(next); await this.persist(next); this.data = next;
    if (invalidate) this.generation++;
    return out; }); }
  async getConfigSnapshot() { await this.load(); return { config: structuredClone(this.data.config), gen: this.generation }; }
  async getConfig() { return (await this.getConfigSnapshot()).config; }
  async updateConfigFields(fields, fence, expectedProfile) {
    await this.mutate(d => { d.config = mergeConfig(d.config, fields, expectedProfile); }, fence, fencesConfigWrites(fields));
  }
  // Atomic read-modify-write on the current raw config: the transition
  // validates against the locked/serialized config (not a stale snapshot)
  // and its fields merge in the same write. Theme draft apply CAS depends
  // on this (Dot PR#35 P1); profile/sessionEpoch stay on updateConfigFields.
  async transitionConfig(transition, fence, expectedProfile) {
    return this.mutate(d => {
      const result = transition(structuredClone(d.config));
      if (result?.fields) {
        if (Object.hasOwn(result.fields, 'profile') || Object.hasOwn(result.fields, 'sessionEpoch')) throw new Error('transitionConfig cannot change profile or sessionEpoch');
        d.config = mergeConfig(d.config, result.fields, expectedProfile);
      }
      return result;
    }, fence);
  }
  async findAdmin(u) { return (await this.load()).admins.find(a => a.username === u) || null; }
  async listRecords() { return structuredClone((await this.load()).records); }
  async addRecord(r, fence) { return this.mutate(d => { const rec = { id: randomUUID(), ...r }; d.records.push(rec); return rec; }, fence); }
  async updateRecord(id, fields, fence, expectedVersion) { return this.mutate(d => {
    const rec = d.records.find(r => r.id === id);
    if (!rec) return null;
    checkRecordVersion(rec, d.config, expectedVersion);
    assertRecordEdit(rec, fields, d.loans);
    Object.assign(rec, fields, { copies: fields.copies ?? rec.copies ?? 1 });
    if (!fields.shelf) delete rec.shelf;
    if (!fields.copyStatus || !Object.keys(fields.copyStatus).length) delete rec.copyStatus;
    if (!fields.documentUrl) delete rec.documentUrl;
    return structuredClone(rec);
  }, fence); }
  async importItems(groups, fence) { return this.mutate(d => {
    const { add, skipped } = planItems(d.records, groups);
    for (const book of add) d.records.push({ ...book, id: randomUUID() });
    return { inserted: add.length, skipped };
  }, fence); }
  async importRecords(rows, fence) { return this.mutate(d => {
    const keys = new Set(d.records.map(recordKey)); let inserted = 0; const skipped = [];
    for (const input of rows) {
      const { _row, ...record } = input; const key = recordKey(record);
      if (keys.has(key)) { skipped.push({ row: _row, reason: 'duplikat ISBN atau judul/pengarang' }); continue; }
      d.records.push({ id: randomUUID(), ...record }); keys.add(key); inserted++;
    }
    return { inserted, skipped };
  }, fence); }
  async install(config, username, passwordHash, demo) { return this.mutate(d => {
    if (d.config.installed) return false;
    d.admins = [{ id: randomUUID(), username, passwordHash }];
    d.records = [{ id: randomUUID(), ...demo }]; d.config = config; return true; }); }
  async circulationSnapshot() {
    const { config, records, members, loans } = await this.load();
    return structuredClone({ records, members, loans, revision: config.installed ? circulationRevision(config) : null });
  }
  async createMember(input, revision, fence) { return this.mutate(d => {
    checkRevision(d.config, revision);
    const member = registerMember(d.members, input); d.members.push(member); return member;
  }, fence); }
  // Optional idempotency receipt {id, digest, resultFor(loan), at}: checked
  // and recorded inside the same mutation/transaction as the loan change,
  // so a crash or concurrent conflicting key can never split mutation from
  // receipt (Dot PR#39 P1). Returns {loan, duplicate, result} with receipt.
  async checkout(input, revision, fence, receipt) { return this.mutate(d => {
    checkRevision(d.config, revision);
    const prior = receiptPrior(d.config, receipt);
    if (prior) return prior;
    const loan = checkoutCopy(d, input); d.loans.push(loan);
    return receipt ? recordReceipt(d.config, receipt, loan) : loan;
  }, fence); }
  async checkin(id, revision, fence, receipt) { return this.mutate(d => {
    checkRevision(d.config, revision);
    const prior = receiptPrior(d.config, receipt);
    if (prior) return prior;
    const loan = returnLoan(d.loans, id); d.loans[d.loans.findIndex(l => l.id === id)] = loan;
    return receipt ? recordReceipt(d.config, receipt, loan) : loan;
  }, fence); }
  async exportAll() { const data = structuredClone(await this.load()); return { ...data, config: backupConfig(data.config) }; }
  async importAll(d, fence, { expectedVersion, signOut } = {}) { validateBackup(d); const next = structuredClone({ members: [], loans: [], ...d });
    await this.serialize(async () => {
      const current = await this.load();
      const { config } = current;
      checkWriteFence(fence, this.generation, config);
      checkProfile(config, next.config.profile);
      if (expectedVersion !== undefined) checkRestoreVersion(current, expectedVersion);
      next.config = restoredConfig(next.config, config, signOut);
      await this.persist(next); this.data = next; this.generation++;
    });
  }
}

const configSnapshotQuery = "SELECT k, v FROM app_config WHERE k IN ('main', 'generation')";
const decodeConfigSnapshot = rows => {
  const values = new Map(rows.map(({ k, v }) => [k, typeof v === 'string' ? JSON.parse(v) : v]));
  return { config: values.get('main') ?? {}, gen: values.get('generation') ?? 0 };
};
const writeMysqlConfig = (conn, key, value) => conn.query('INSERT INTO app_config(k,v) VALUES(?,?) ON DUPLICATE KEY UPDATE v=VALUES(v)', [key, JSON.stringify(value)]);

const SELECT_RECORDS = 'SELECT id,title,author,kind,publisher,publication_year AS year,isbn,classification,copies,document_url AS documentUrl,shelf,copy_status AS copyStatus,copy_codes AS copyCodes FROM records';
const SELECT_MEMBERS = 'SELECT id,code,name,created_at AS createdAt FROM members';
const SELECT_LOANS = 'SELECT id,member_id AS memberId,record_id AS recordId,copy_number AS copyNumber,loaned_at AS loanedAt,due_at AS dueAt,returned_at AS returnedAt FROM loans';
// Keep the enclosing transaction and FK order, with at most 100 rows per
// round trip. Only fixed table/column lists are passed as the target.
async function insertRows(conn, target, rows, values) {
  for (let start = 0; start < rows.length; start += 100) {
    const batch = rows.slice(start, start + 100).map(values);
    const tuple = '(' + batch[0].map(() => '?').join(',') + ')';
    await conn.query('INSERT INTO ' + target + ' VALUES ' + batch.map(() => tuple).join(','), batch.flat());
  }
}
const insertRecords = (conn, records) => insertRows(conn,
  'records (id,title,author,kind,publisher,publication_year,isbn,classification,copies,document_url,shelf,copy_status,copy_codes)',
  records, r => [r.id, r.title, r.author, r.kind, r.publisher || null, r.year || null, r.isbn || null, r.classification || null,
    r.copies ?? 1, r.documentUrl || null, r.shelf || null, r.copyStatus ? JSON.stringify(r.copyStatus) : null,
    r.copyCodes ? JSON.stringify(r.copyCodes) : null]);
const insertMembers = (conn, members) => insertRows(conn, 'members (id,code,name,created_at)',
  members, m => [m.id, m.code, m.name, m.createdAt]);
const insertLoans = (conn, loans) => insertRows(conn,
  'loans (id,member_id,record_id,copy_number,loaned_at,due_at,returned_at,active_copy)',
  loans, l => [l.id, l.memberId, l.recordId, l.copyNumber, l.loanedAt, l.dueAt, l.returnedAt, isActive(l) ? l.copyNumber : null]);
const recordRow = row => {
  const out = Object.fromEntries(Object.entries(row).filter(([k, v]) => v !== null || !['publisher','year','isbn','classification','documentUrl','shelf','copyStatus','copyCodes'].includes(k)));
  if (typeof out.copyCodes === 'string') out.copyCodes = JSON.parse(out.copyCodes);
  if (typeof out.copyStatus === 'string') out.copyStatus = JSON.parse(out.copyStatus);
  return out;
};
const configValue = rows => rows[0] ? (typeof rows[0].v === 'string' ? JSON.parse(rows[0].v) : rows[0].v) : {};

// Hand-written MariaDB migration v1 (ADR-0007 PR2). Every statement is
// idempotent because MariaDB DDL implicit-commits: a crash mid-migration
// reruns from the top and completes, and pre-PR2 databases (tables without
// schema_migrations) upgrade in place. The version row is written last;
// a stored checksum that differs from the code refuses startup. The
// checksum hashes the exact definitions below that the runner executes —
// there is no separate manifest to drift from them.
const MARIA_V1_CREATE = [
  "CREATE TABLE IF NOT EXISTS app_config (k VARCHAR(64) PRIMARY KEY, v JSON NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
  "CREATE TABLE IF NOT EXISTS admins (id VARCHAR(36) PRIMARY KEY, username VARCHAR(128) UNIQUE NOT NULL, password_hash VARCHAR(255) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
  "CREATE TABLE IF NOT EXISTS records (id VARCHAR(36) PRIMARY KEY, title VARCHAR(255) NOT NULL, author VARCHAR(255) NOT NULL, kind VARCHAR(64) NOT NULL, publisher VARCHAR(255) NULL, publication_year SMALLINT UNSIGNED NULL, isbn VARCHAR(32) NULL, classification VARCHAR(128) NULL, copies INT UNSIGNED NOT NULL DEFAULT 1, document_url VARCHAR(2048) NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
  `CREATE TABLE IF NOT EXISTS members (
    id VARCHAR(36) PRIMARY KEY, code VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin UNIQUE NOT NULL,
    name VARCHAR(120) NOT NULL, created_at CHAR(24) NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  // loans is created WITHOUT foreign keys: a legacy records/members table
  // may carry a different collation, and FK creation would fail (errno 150)
  // before the alignment step below can run. FKs are added after alignment.
  `CREATE TABLE IF NOT EXISTS loans (
    id VARCHAR(36) PRIMARY KEY, member_id VARCHAR(36) NOT NULL, record_id VARCHAR(36) NOT NULL,
    copy_number INT UNSIGNED NOT NULL, loaned_at CHAR(24) NOT NULL, due_at CHAR(24) NOT NULL, returned_at CHAR(24) NULL,
    active_copy INT UNSIGNED NULL,
    CONSTRAINT loans_active_copy_consistent CHECK ((returned_at IS NULL AND active_copy IS NOT NULL AND active_copy = copy_number) OR (returned_at IS NOT NULL AND active_copy IS NULL)),
    UNIQUE KEY one_active_loan_per_copy (record_id, active_copy),
    KEY copy_history (record_id, copy_number)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];
const MARIA_V1_RECORD_ADDITIONS = {
  publisher: 'VARCHAR(255) NULL', publication_year: 'SMALLINT UNSIGNED NULL', isbn: 'VARCHAR(32) NULL',
  classification: 'VARCHAR(128) NULL', copies: 'INT UNSIGNED NOT NULL DEFAULT 1', document_url: 'VARCHAR(2048) NULL',
};
const MARIA_V1_ALTER = {
  addActiveCopy: 'ALTER TABLE loans ADD COLUMN active_copy INT UNSIGNED NULL',
  plainActiveCopy: 'ALTER TABLE loans MODIFY COLUMN active_copy INT UNSIGNED NULL',
  backfillActiveCopy: `UPDATE loans SET active_copy = IF(returned_at IS NULL, copy_number, NULL)
        WHERE NOT (active_copy <=> IF(returned_at IS NULL, copy_number, NULL))`,
  addActiveCheck: `ALTER TABLE loans ADD CONSTRAINT loans_active_copy_consistent
          CHECK ((returned_at IS NULL AND active_copy IS NOT NULL AND active_copy = copy_number) OR (returned_at IS NOT NULL AND active_copy IS NULL))`,
  addUniqueActive: 'ALTER TABLE loans ADD UNIQUE KEY one_active_loan_per_copy (record_id, active_copy)',
  alignFkColumn: (column, charset, collation) =>
    `ALTER TABLE loans MODIFY COLUMN ${column} VARCHAR(36) CHARACTER SET ${charset} COLLATE ${collation} NOT NULL`,
  addFkMember: 'ALTER TABLE loans ADD CONSTRAINT fk_loans_member FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE RESTRICT',
  addFkRecord: 'ALTER TABLE loans ADD CONSTRAINT fk_loans_record FOREIGN KEY (record_id) REFERENCES records(id) ON DELETE RESTRICT',
};
const mariaMigrationChecksum = createHash('sha256').update(JSON.stringify({
  create: MARIA_V1_CREATE,
  recordAdditions: MARIA_V1_RECORD_ADDITIONS,
  alter: { ...MARIA_V1_ALTER, alignFkColumn: MARIA_V1_ALTER.alignFkColumn('<column>', '<charset>', '<collation>') },
})).digest('hex');

// Migration v2: simple per-copy status + shelf for a small library.
const MARIA_V2_ADDITIONS = { shelf: 'VARCHAR(64) NULL', copy_status: 'JSON NULL' };
const mariaV2Checksum = createHash('sha256').update(JSON.stringify(MARIA_V2_ADDITIONS)).digest('hex');
async function migrateMariaV2(conn) {
  const [applied] = await conn.query('SELECT version, checksum FROM schema_migrations WHERE version=2');
  if (applied.length) {
    if (applied[0].checksum !== mariaV2Checksum)
      throw new Error('schema_migrations checksum mismatch for version 2; refusing to start');
    return;
  }
  const [columns] = await conn.query('SHOW COLUMNS FROM records');
  const present = new Set(columns.map(c => c.Field));
  for (const [name, definition] of Object.entries(MARIA_V2_ADDITIONS)) if (!present.has(name)) {
    try { await conn.query(`ALTER TABLE records ADD COLUMN ${name} ${definition}`); }
    catch (e) { if (e.code !== 'ER_DUP_FIELDNAME') throw e; }
  }
  await conn.query('INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (2, ?, ?)',
    [mariaV2Checksum, new Date().toISOString()]);
}

// Keep earlier checksums intact for upgrades. The ordered array holds
// original labels for each imported copy, starting at copy number one.
const mariaV3Definition = 'ALTER TABLE records ADD COLUMN copy_codes JSON NULL';
async function migrateMariaV3(conn) {
  const checksum = createHash('sha256').update(mariaV3Definition).digest('hex');
  const [applied] = await conn.query('SELECT checksum FROM schema_migrations WHERE version=3');
  if (applied.length && applied[0].checksum !== checksum)
    throw new Error('schema_migrations checksum mismatch for version 3; refusing to start');
  const [columns] = await conn.query("SHOW COLUMNS FROM records WHERE Field='copy_codes'");
  if (applied.length && !columns.length) throw new Error('Data instalasi tidak lengkap. Kolom copy_codes tidak ditemukan.');
  if (applied.length) return;
  if (!columns.length) await conn.query(mariaV3Definition);
  await conn.query('INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (3, ?, ?)', [checksum, new Date().toISOString()]);
}

async function migrateMariaDb(pool) {
  const conn = await pool.getConnection();
  try {
    const [[lock]] = await conn.query("SELECT GET_LOCK(CONCAT('perpusku_migrations:', DATABASE()), 10) AS got");
    if (Number(lock.got) !== 1) throw new Error('schema migration lock unavailable; refusing to start');
    try {
      await conn.query('CREATE TABLE IF NOT EXISTS schema_migrations (version INT PRIMARY KEY, checksum CHAR(64) NOT NULL, applied_at CHAR(24) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
      const [applied] = await conn.query('SELECT version, checksum FROM schema_migrations WHERE version=1');
      if (applied.length) {
        if (applied[0].checksum !== mariaMigrationChecksum)
          throw new Error('schema_migrations checksum mismatch for version 1; refusing to start');
        await migrateMariaV2(conn);
        await migrateMariaV3(conn);
        return;
      }
      for (const statement of MARIA_V1_CREATE) await conn.query(statement);
      const [columns] = await conn.query('SHOW COLUMNS FROM records');
      const present = new Set(columns.map(c => c.Field));
      for (const [name, definition] of Object.entries(MARIA_V1_RECORD_ADDITIONS)) if (!present.has(name)) {
        try { await conn.query(`ALTER TABLE records ADD COLUMN ${name} ${definition}`); }
        catch (e) { if (e.code !== 'ER_DUP_FIELDNAME') throw e; }
      }
      const [loanColumns] = await conn.query('SHOW COLUMNS FROM loans');
      const active = loanColumns.find(c => c.Field === 'active_copy');
      if (!active) await conn.query(MARIA_V1_ALTER.addActiveCopy);
      else if (/generated/i.test(active.Extra || '')) await conn.query(MARIA_V1_ALTER.plainActiveCopy);
      // Legacy tables inherit the database collation while loans was created
      // utf8mb4; FK creation and even joins fail when string columns differ
      // in charset/collation, so align each loan column to its parent id.
      const [charsets] = await conn.query(`SELECT TABLE_NAME AS tbl, COLUMN_NAME AS col,
        CHARACTER_SET_NAME AS charset, COLLATION_NAME AS collation FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='members' AND COLUMN_NAME='id')
          OR (TABLE_NAME='records' AND COLUMN_NAME='id')
          OR (TABLE_NAME='loans' AND COLUMN_NAME IN ('member_id','record_id')))`);
      const charsetOf = (tbl, col) => charsets.find(r => r.tbl === tbl && r.col === col);
      for (const [loanColumn, parent] of [['member_id', 'members'], ['record_id', 'records']]) {
        const child = charsetOf('loans', loanColumn), ref = charsetOf(parent, 'id');
        if (child && ref && (child.charset !== ref.charset || child.collation !== ref.collation))
          await conn.query(MARIA_V1_ALTER.alignFkColumn(loanColumn, ref.charset, ref.collation));
      }
      // Validate before writing loan data: refusal leaves loans untouched
      // (schema alignment above may already have applied; it is idempotent).
      const [dupes] = await conn.query(`SELECT record_id, copy_number, COUNT(*) AS n FROM loans
        WHERE returned_at IS NULL GROUP BY record_id, copy_number HAVING n > 1 LIMIT 1`);
      if (dupes.length)
        throw new Error(`migration refused: duplicate active loans for record ${dupes[0].record_id} copy ${dupes[0].copy_number}; resolve manually and restart`);
      const [[orphans]] = await conn.query(`SELECT
        (SELECT COUNT(*) FROM loans l LEFT JOIN members m ON m.id=l.member_id WHERE m.id IS NULL) AS memberOrphans,
        (SELECT COUNT(*) FROM loans l LEFT JOIN records r ON r.id=l.record_id WHERE r.id IS NULL) AS recordOrphans`);
      if (Number(orphans.memberOrphans) || Number(orphans.recordOrphans))
        throw new Error(`migration refused: ${orphans.memberOrphans} loan(s) reference missing members, ${orphans.recordOrphans} reference missing records; resolve manually and restart`);
      // Idempotent backfill on every migration run: a crash after the ADD
      // COLUMN implicit-commits but before backfill must heal on restart,
      // not wedge forever on the CHECK below. No-op once consistent.
      await conn.query(MARIA_V1_ALTER.backfillActiveCopy);
      const [checks] = await conn.query(`SELECT CONSTRAINT_NAME AS name FROM information_schema.TABLE_CONSTRAINTS
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='loans' AND CONSTRAINT_TYPE='CHECK' AND CONSTRAINT_NAME='loans_active_copy_consistent'`);
      if (!checks.length) await conn.query(MARIA_V1_ALTER.addActiveCheck);
      const [indexes] = await conn.query("SHOW INDEX FROM loans WHERE Key_name='one_active_loan_per_copy'");
      if (!indexes.length) await conn.query(MARIA_V1_ALTER.addUniqueActive);
      const [fks] = await conn.query(`SELECT CONSTRAINT_NAME AS name FROM information_schema.REFERENTIAL_CONSTRAINTS
        WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='loans'`);
      const fkNames = new Set(fks.map(r => r.name));
      if (!fkNames.has('fk_loans_member')) await conn.query(MARIA_V1_ALTER.addFkMember);
      if (!fkNames.has('fk_loans_record')) await conn.query(MARIA_V1_ALTER.addFkRecord);
      await conn.query('INSERT INTO schema_migrations (version, checksum, applied_at) VALUES (1, ?, ?)',
        [mariaMigrationChecksum, new Date().toISOString()]);
      await migrateMariaV2(conn);
      await migrateMariaV3(conn);
    } finally {
      await conn.query("SELECT RELEASE_LOCK(CONCAT('perpusku_migrations:', DATABASE()))").catch(() => {});
    }
  } finally { conn.release(); }
}

// Retry only deadlock / lock-wait-timeout, whole transaction, bounded.
// Preconditions (fence, revision, domain rules) recheck on every attempt
// because the write callback runs again from the top.
const DEADLOCK_CODES = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);
async function withDeadlockRetry(run) {
  for (let attempt = 1; ; attempt++) {
    try { return await run(); }
    catch (e) {
      if (!DEADLOCK_CODES.has(e.code) || attempt >= 3) throw e;
      await new Promise(resolve => setTimeout(resolve, attempt * 25));
    }
  }
}

// Inspect setup and data together. A partial SQL restore must never let the
// installer delete existing holdings or silently reset a library.
async function readInstallation(conn) {
  const [[row]] = await conn.query(`SELECT
    (SELECT v FROM app_config WHERE k='main') AS config,
    EXISTS(SELECT 1 FROM app_config) AS hasConfig,
    EXISTS(SELECT 1 FROM admins) AS hasAdmin,
    EXISTS(SELECT 1 FROM records) AS hasBooks,
    EXISTS(SELECT 1 FROM members) AS hasMembers,
    EXISTS(SELECT 1 FROM loans) AS hasLoans`);
  const cfg = typeof row.config === 'string' ? JSON.parse(row.config) : row.config;
  if (cfg?.installed === true && Number(row.hasAdmin) && PROFILES.includes(cfg.profile) &&
      typeof cfg.appSecret === 'string' && cfg.appSecret.length >= 32 && cfg.libraryName?.trim()) return true;
  if ([row.hasConfig, row.hasAdmin, row.hasBooks, row.hasMembers, row.hasLoans].some(Number)) {
    throw new Error('Data instalasi tidak lengkap. Periksa database dan pulihkan cadangan sebelum memulai ulang.');
  }
  return false;
}

export class MySqlStore {
  constructor(url) { this.url = url; this.pool = null; this.readyPromise = null; this.queue = Promise.resolve(); }
  serialize(fn) { const run = this.queue.then(fn, fn); this.queue = run.catch(() => {}); return run; }
  async db() {
    if (!this.readyPromise) this.readyPromise = (async () => {
      if (!this.pool) {
        const mysql = (await import('mysql2/promise')).default;
        this.pool = mysql.createPool({ uri: this.url, connectionLimit: 5, waitForConnections: true, queueLimit: 20 });
      }
      await migrateMariaDb(this.pool);
    })().catch(e => { this.readyPromise = null; throw e; });
    await this.readyPromise; return this.pool;
  }
  async ready() { await this.db(); }
  async installationStatus() { return readInstallation(await this.db()); }
  async getConfig() { const [r] = await (await this.db()).query("SELECT v FROM app_config WHERE k='main'"); return r[0] ? (typeof r[0].v === 'string' ? JSON.parse(r[0].v) : r[0].v) : {}; }
  async getConfigSnapshot() {
    const [rows] = await (await this.db()).query(configSnapshotQuery);
    return decodeConfigSnapshot(rows);
  }
  async fencedWrite(fence, invalidate, write) { return this.serialize(() => withDeadlockRetry(async () => {
    const conn = await (await this.db()).getConnection();
    try {
      await conn.beginTransaction();
      // Hold the same lock as logout/restore until the write commits, even across workers.
      const [main] = await conn.query("SELECT k, v FROM app_config WHERE k='main' FOR UPDATE");
      const [generation] = await conn.query("SELECT k, v FROM app_config WHERE k='generation' FOR UPDATE");
      const current = decodeConfigSnapshot([...main, ...generation]);
      checkWriteFence(fence, current.gen, current.config);
      const result = await write(conn, current.config);
      if (invalidate) await writeMysqlConfig(conn, 'generation', current.gen + 1);
      await conn.commit();
      return result;
    } catch (e) { await conn.rollback().catch(() => {}); throw e; } finally { conn.release(); }
  })); }
  async updateConfigFields(fields, fence, expectedProfile) {
    await this.fencedWrite(fence, fencesConfigWrites(fields), (conn, config) =>
      writeMysqlConfig(conn, 'main', mergeConfig(config, fields, expectedProfile)));
  }
  // Same atomic transition contract as FileStore: fencedWrite holds the
  // config rows FOR UPDATE, so the transition sees the current raw config
  // and commits or rolls back as one transaction (deadlock retry re-runs
  // the transition against the unchanged config).
  async transitionConfig(transition, fence, expectedProfile) {
    return this.fencedWrite(fence, false, async (conn, config) => {
      const result = transition(structuredClone(config));
      if (result?.fields) {
        if (Object.hasOwn(result.fields, 'profile') || Object.hasOwn(result.fields, 'sessionEpoch')) throw new Error('transitionConfig cannot change profile or sessionEpoch');
        await writeMysqlConfig(conn, 'main', mergeConfig(config, result.fields, expectedProfile));
      }
      return result;
    });
  }
  async findAdmin(u) { const [r] = await (await this.db()).query('SELECT username, password_hash AS passwordHash FROM admins WHERE username=?', [u]); return r[0] || null; }
  async listRecords() { const [r] = await (await this.db()).query(`${SELECT_RECORDS} ORDER BY title`); return r.map(recordRow); }
  async addRecord(r, fence) { return this.fencedWrite(fence, false, async conn => {
    const rec = { id: randomUUID(), copies: 1, ...r };
    await insertRecords(conn, [rec]);
    return rec;
  }); }
  async updateRecord(id, fields, fence, expectedVersion) { return this.fencedWrite(fence, false, async (conn, config) => {
    const [rows] = await conn.query(`${SELECT_RECORDS} WHERE id=? FOR UPDATE`, [id]);
    if (!rows.length) return null;
    const current = recordRow(rows[0]);
    checkRecordVersion(current, config, expectedVersion);
    // Same invariant as FileStore, against loans locked in this
    // transaction; checkout serializes on the record row above.
    const [loans] = await conn.query(`${SELECT_LOANS} WHERE record_id=? FOR UPDATE`, [id]);
    assertRecordEdit(current, fields, loans);
    await conn.query('UPDATE records SET title=?,author=?,publisher=?,publication_year=?,isbn=?,classification=?,copies=?,document_url=?,shelf=?,copy_status=? WHERE id=?',
      [fields.title, fields.author, fields.publisher || null, fields.year || null, fields.isbn || null,
       fields.classification || null, fields.copies ?? current.copies ?? 1, fields.documentUrl || null, fields.shelf || null,
       fields.copyStatus && Object.keys(fields.copyStatus).length ? JSON.stringify(fields.copyStatus) : null, id]);
    const [updated] = await conn.query(`${SELECT_RECORDS} WHERE id=?`, [id]);
    return recordRow(updated[0]);
  }); }
  async importItems(groups, fence) { return this.fencedWrite(fence, false, async conn => {
    const [current] = await conn.query(SELECT_RECORDS);
    const { add, skipped } = planItems(current.map(recordRow), groups);
    await insertRecords(conn, add.map(book => ({ ...book, id: randomUUID() })));
    return { inserted: add.length, skipped };
  }); }
  async importRecords(rows, fence) { return this.fencedWrite(fence, false, async conn => {
    const [current] = await conn.query('SELECT title,author,isbn FROM records');
    const keys = new Set(current.map(recordKey)); const pending = [], skipped = [];
    for (const { _row, ...record } of rows) {
      const key = recordKey(record);
      if (keys.has(key)) { skipped.push({ row: _row, reason: 'duplikat ISBN atau judul/pengarang' }); continue; }
      pending.push({ id: randomUUID(), ...record });
      keys.add(key);
    }
    await insertRecords(conn, pending);
    return { inserted: pending.length, skipped };
  }); }
  async install(config, username, passwordHash, demo) { const db = await this.db(); return withDeadlockRetry(async () => { const conn = await db.getConnection();
    try { await conn.beginTransaction();
      const [r] = await conn.query("SELECT v FROM app_config WHERE k='main' FOR UPDATE");
      const cur = r[0] ? (typeof r[0].v === 'string' ? JSON.parse(r[0].v) : r[0].v) : {};
      if (cur.installed) { await conn.rollback(); return false; }
      if (await readInstallation(conn)) { await conn.rollback(); return false; }
      // Claim the installation with a unique insert even on hosts using
      // READ COMMITTED, where locking a missing row may not lock the gap.
      try { await conn.query("INSERT INTO app_config(k,v) VALUES('main',?)", [JSON.stringify(config)]); }
      catch (error) {
        if (error.code !== 'ER_DUP_ENTRY') throw error;
        await conn.rollback(); return false;
      }
      await conn.query('INSERT INTO admins VALUES(?,?,?)', [randomUUID(), username, passwordHash]);
      await conn.query('INSERT INTO records (id,title,author,kind,copies) VALUES(?,?,?,?,?)', [randomUUID(), demo.title, demo.author, demo.kind, 1]);
      await conn.commit(); return true; } catch (e) { await conn.rollback().catch(() => {}); throw e; } finally { conn.release(); } }); }
  async circulate(revision, fence, fn) { return this.fencedWrite(fence, false, (conn, config) => {
    checkRevision(config, revision);
    return fn(conn, config);
  }); }
  async createMember(input, revision, fence) { return this.circulate(revision, fence, async conn => {
    const member = registerMember([], input);
    try { await insertMembers(conn, [member]); }
    catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new CirculationError(409, 'Kode kartu sudah digunakan.'); throw e; }
    return member;
  }); }
  async checkout(input, revision, fence, receipt) { return this.circulate(revision, fence, async (conn, config) => {
    const prior = receiptPrior(config, receipt);
    if (prior) return prior;
    const [members] = await conn.query(`${SELECT_MEMBERS} WHERE id=? FOR UPDATE`, [input.memberId]);
    const [records] = await conn.query(`${SELECT_RECORDS} WHERE id=? FOR UPDATE`, [input.recordId]);
    const [loans] = await conn.query(`${SELECT_LOANS} WHERE id=? OR (record_id=? AND copy_number=?)`, [input.loanId, input.recordId, input.copyNumber]);
    const loan = checkoutCopy({ members, records: records.map(recordRow), loans }, input);
    try { await insertLoans(conn, [loan]); }
    catch (e) { if (e.code === 'ER_DUP_ENTRY') throw new CirculationError(409, 'Eksemplar sedang dipinjam.'); throw e; }
    if (!receipt) return loan;
    const recorded = recordReceipt(config, receipt, loan);
    await writeMysqlConfig(conn, 'main', config);
    return recorded;
  }); }
  async checkin(id, revision, fence, receipt) { return this.circulate(revision, fence, async (conn, config) => {
    const prior = receiptPrior(config, receipt);
    if (prior) return prior;
    const [loans] = await conn.query(`${SELECT_LOANS} WHERE id=? FOR UPDATE`, [id]);
    const loan = returnLoan(loans, id);
    const [result] = await conn.query('UPDATE loans SET returned_at=?,active_copy=NULL WHERE id=? AND returned_at IS NULL', [loan.returnedAt, loan.id]);
    if (result.affectedRows !== 1) throw new CirculationError(409, 'Pinjaman sudah dikembalikan.');
    if (!receipt) return loan;
    const recorded = recordReceipt(config, receipt, loan);
    await writeMysqlConfig(conn, 'main', config);
    return recorded;
  }); }
  // Keep public browsing independent of borrower details and loan history.
  // Read the revision in the same transaction as the projected data so a
  // concurrent restore can never mix records from two installations.
  async catalogRead(view) {
    const conn = await (await this.db()).getConnection();
    try {
      await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await conn.beginTransaction();
      const [rows] = await conn.query("SELECT v FROM app_config WHERE k='main'");
      const config = configValue(rows);
      const result = { revision: config.installed ? circulationRevision(config) : null };
      if (view === 'cards') {
        [result.members] = await conn.query('SELECT code,name FROM members');
      } else {
        const [records] = await conn.query(`${SELECT_RECORDS} ORDER BY title,id`);
        result.records = records.map(recordRow);
        if (view !== 'labels') {
          [result.loans] = await conn.query('SELECT record_id AS recordId,copy_number AS copyNumber,returned_at AS returnedAt FROM loans WHERE returned_at IS NULL');
        }
        if (view === 'landing') {
          const [counts] = await conn.query('SELECT COUNT(*) AS n FROM members');
          result.memberCount = Number(counts[0].n);
        }
      }
      await conn.commit();
      return result;
    } catch (e) { await conn.rollback().catch(() => {}); throw e; } finally { conn.release(); }
  }
  async readSnapshot(conn, includeAdmin) {
    const [records] = await conn.query(`${SELECT_RECORDS} ORDER BY title`);
    const [members] = await conn.query(SELECT_MEMBERS);
    const [loans] = await conn.query(SELECT_LOANS);
    const [rows] = await conn.query("SELECT v FROM app_config WHERE k='main'");
    const config = configValue(rows);
    const result = { records: records.map(recordRow), members, loans };
    if (includeAdmin) {
      const [admins] = await conn.query('SELECT id,username,password_hash AS passwordHash FROM admins');
      Object.assign(result, { config: backupConfig(config), admins });
    } else result.revision = config.installed ? circulationRevision(config) : null;
    return result;
  }
  async snapshot(includeAdmin = false) {
    const conn = await (await this.db()).getConnection();
    try {
      await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await conn.beginTransaction();
      const result = await this.readSnapshot(conn, includeAdmin);
      await conn.commit(); return result;
    } catch (e) { await conn.rollback().catch(() => {}); throw e; } finally { conn.release(); }
  }
  async circulationSnapshot() { return this.snapshot(); }
  async exportAll() { return this.snapshot(true); }
  async importAll(d, fence, { expectedVersion, signOut } = {}) {
    validateBackup(d); const next = structuredClone(d);
    await this.fencedWrite(fence, true, async (conn, config) => {
      checkProfile(config, next.config.profile);
      // All app writers take the main config lock before touching data.
      if (expectedVersion !== undefined) checkRestoreVersion(await this.readSnapshot(conn, true), expectedVersion);
      await writeMysqlConfig(conn, 'main', restoredConfig(next.config, config, signOut));
      await conn.query('DELETE FROM loans'); await conn.query('DELETE FROM members');
      await conn.query('DELETE FROM admins'); await conn.query('DELETE FROM records');
      await insertRows(conn, 'admins (id,username,password_hash)', next.admins, a => [a.id, a.username, a.passwordHash]);
      await insertRecords(conn, next.records);
      await insertMembers(conn, next.members ?? []);
      await insertLoans(conn, next.loans ?? []);
    });
  }
}
export function makeStore(env = process.env) {
  if (env.PERPUSKU_DEMO === '1' && env.NODE_ENV !== 'production' && !env.DATABASE_URL) {
    return assertStoreContract(new FileStore(env.DATA_DIR || './data'));
  }
  let url;
  try { url = new URL(env.DATABASE_URL); } catch { /* report a safe setup message */ }
  if (url?.protocol !== 'mysql:' || !url.hostname || !url.username || !/^\/[^/]+$/.test(url.pathname)) {
    throw new Error('Atur DATABASE_URL ke mysql://user:password@host:3306/database. Gunakan mode demo hanya di komputer lokal.');
  }
  return assertStoreContract(new MySqlStore(env.DATABASE_URL));
}
