import { randomUUID } from 'node:crypto';
import { isDemoRecord } from './demo-record.js';
import { ITEM_CODE_PATTERN } from './item-import.js';

export const LOAN_DAYS = 14;
const DAY_MS = 86400000;
const MEMBER_CODE = /^[A-Z0-9][A-Z0-9_-]{0,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const newLoanId = randomUUID;
export const memberCode = value => {
  const code = typeof value === 'string' ? value.trim() : '';
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(code) ? code.toUpperCase() : '';
};
export const copyCode = (recordId, copyNumber) => `${recordId}:${copyNumber}`;
export const labelCode = (record, copyNumber) => record.copyCodes?.[copyNumber - 1] || copyCode(record.id, copyNumber);
export const copiesOf = record => record.copies ?? 1;
// Simple per-copy status for a small library: absent = lendable.
// rusak/hilang/referensi copies exist in the catalog but cannot be lent.
export const COPY_STATUSES = ['rusak', 'hilang', 'referensi'];
function copyStatuses(record) {
  // MariaDB JSON columns can arrive as raw LONGTEXT strings depending on
  // driver config; decode defensively so a rusak copy is never lendable
  // through an undecoded row (Dot #72 R2 P2).
  const status = record?.copyStatus;
  if (typeof status === 'string') { try { return JSON.parse(status); } catch { return null; } }
  return status;
}
export const copyStatusOf = (record, copyNumber) => {
  const status = copyStatuses(record);
  return COPY_STATUSES.includes(status?.[copyNumber]) ? status[copyNumber] : null;
};
// Count only exceptions, even for very large sets of school textbooks.
// An active copy that also has a status must only be subtracted once.
export const availableCopies = (record, activeCopyNumbers = []) => {
  const total = copiesOf(record);
  const statuses = copyStatuses(record);
  if (!statuses && activeCopyNumbers.length === 0) return total;
  const unavailable = new Set();
  const inRange = n => Number.isInteger(n) && n >= 1 && n <= total;
  for (const n of activeCopyNumbers) if (inRange(n)) unavailable.add(n);
  for (const [key, status] of Object.entries(statuses ?? {})) {
    const n = Number(key);
    if (inRange(n) && String(n) === key && COPY_STATUSES.includes(status)) unavailable.add(n);
  }
  return total - unavailable.size;
};
export const unavailableCopies = record => copiesOf(record) - availableCopies(record);
export const isbnCode = value => String(value ?? '').trim().replace(/[\s-]/g, '').toUpperCase();
const isBook = record => record.kind === 'book';
const isUUID = value => typeof value === 'string' && UUID.test(value);
const isTime = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const isMemberName = value => typeof value === 'string' && value === value.trim() && value.length > 0 && value.length <= 120 && !/[\x00-\x1f\x7f]/.test(value);
const validCopy = (record, copyNumber) => record && isBook(record) && Number.isInteger(copyNumber) && copyNumber >= 1 && copyNumber <= copiesOf(record);

export class CirculationError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function importedCopyNumber(record, code) {
  if (!record.copyCodes || !ITEM_CODE_PATTERN.test(code)) return 0;
  const match = code.toUpperCase();
  return record.copyCodes.findIndex(item => item.toUpperCase() === match) + 1;
}

// An ISBN identifies a title, never a specific copy of a multi-copy title.
export function resolveCopy(records, value, { returning = false } = {}) {
  // Legacy demo books may still have an open loan to return.
  const canScan = record => isBook(record) && (returning || !isDemoRecord(record));
  const code = typeof value === 'string' ? value.trim() : '';
  if (!code || code.length > 96) throw new CirculationError(400, 'Pindai atau ketik kode buku yang valid.');
  const separator = code.lastIndexOf(':');
  if (separator > 0) {
    const record = records.find(r => r.id === code.slice(0, separator));
    const ordinal = code.slice(separator + 1);
    const copyNumber = Number(ordinal);
    if (/^[1-9]\d*$/.test(ordinal) && validCopy(record, copyNumber) && canScan(record)) return { record, copyNumber };
  } else {
    for (const record of records) {
      const copyNumber = importedCopyNumber(record, code);
      if (copyNumber > 0 && canScan(record)) return { record, copyNumber };
    }
    const isbn = isbnCode(code);
    if (/^(?:\d{9}[\dX]|\d{13})$/.test(isbn)) {
      const matches = records.filter(r => canScan(r) && isbnCode(r.isbn) === isbn);
      if (matches.length > 1 || (matches.length === 1 && copiesOf(matches[0]) > 1)) {
        throw new CirculationError(409, 'ISBN ini tidak menunjuk satu eksemplar. Gunakan kode eksemplar dari Katalog.');
      }
      if (matches.length === 1) return { record: matches[0], copyNumber: 1 };
    }
  }
  throw new CirculationError(404, 'Kode buku tidak ditemukan di koleksi.');
}

export function registerMember(members, { code: input, name: rawName }) {
  const code = memberCode(input);
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!code || !isMemberName(name)) throw new CirculationError(400, 'Isi nama dan kode kartu yang valid (huruf A–Z, angka, - atau _).');
  if (members.some(m => m.code === code)) throw new CirculationError(409, 'Kode kartu sudah digunakan.');
  return { id: randomUUID(), code, name, createdAt: new Date().toISOString() };
}

export const isActive = loan => loan.returnedAt === null;
export const activeLoan = (loans, recordId, copyNumber) => loans.find(l => isActive(l) && l.recordId === recordId && l.copyNumber === copyNumber);

export function assertCopyLendable(record, copyNumber, active) {
  if (active) throw new CirculationError(409, 'Eksemplar ini sedang dipinjam.');
  const status = copyStatusOf(record, copyNumber);
  if (status) throw new CirculationError(409, `Eksemplar ini berstatus ${status} dan tidak dapat dipinjam.`);
}

export function checkoutCopy(data, { loanId, memberId, recordId, copyNumber, copyVersion }) {
  if (!isUUID(loanId) || !isUUID(memberId) || typeof recordId !== 'string' || !Number.isInteger(copyNumber)) {
    throw new CirculationError(400, 'Konfirmasi peminjaman tidak valid. Pindai ulang buku.');
  }
  if (data.loans.some(l => l.id === loanId)) throw new CirculationError(409, 'Peminjaman ini sudah diproses. Pindai ulang untuk peminjaman baru.');
  if (!data.members.some(m => m.id === memberId)) throw new CirculationError(404, 'Anggota tidak ditemukan.');
  const record = data.records.find(r => r.id === recordId);
  if (!validCopy(record, copyNumber) || isDemoRecord(record)) throw new CirculationError(404, 'Kode buku tidak ditemukan di koleksi.');
  assertCopyLendable(record, copyNumber, activeLoan(data.loans, recordId, copyNumber));
  if (data.loans.filter(l => l.recordId === recordId && l.copyNumber === copyNumber).length !== copyVersion) {
    throw new CirculationError(409, 'Riwayat eksemplar berubah. Pindai ulang buku.');
  }
  const now = Date.now();
  return { id: loanId, memberId, recordId, copyNumber, loanedAt: new Date(now).toISOString(), dueAt: new Date(now + LOAN_DAYS * DAY_MS).toISOString(), returnedAt: null };
}

export function returnLoan(loans, id) {
  if (!isUUID(id)) throw new CirculationError(400, 'Konfirmasi pengembalian tidak valid. Pindai ulang buku.');
  const loan = loans.find(l => l.id === id);
  if (!loan) throw new CirculationError(404, 'Pinjaman tidak ditemukan.');
  if (!isActive(loan)) throw new CirculationError(409, 'Pinjaman ini sudah dikembalikan.');
  // Keep chronology if the server clock has moved backward since checkout.
  return { ...loan, returnedAt: new Date(Math.max(Date.now(), Date.parse(loan.loanedAt))).toISOString() };
}

// Store-level edit invariant, checked against current loans inside the
// mutation/transaction (Dot #72 P1): shrinking below the highest copy
// with any loan history would orphan that history (restart/restore then
// refuse the database), and a checkout landing after the edit form was
// rendered must not be shrunk away or marked rusak while active.
export function assertRecordEdit(current, fields, loans) {
  const copies = fields.copies ?? copiesOf(current);
  if (!Number.isInteger(copies) || copies < 1 || copies > 100000) {
    throw new CirculationError(400, 'Jumlah eksemplar tidak valid.');
  }
  if (Object.hasOwn(fields, 'copyCodes') && JSON.stringify(fields.copyCodes) !== JSON.stringify(current.copyCodes)) {
    throw new CirculationError(409, 'Kode eksemplar yang terdaftar tidak dapat diubah lewat formulir buku.');
  }
  if (copies < (current.copyCodes?.length ?? 0)) {
    throw new CirculationError(409, `Jumlah eksemplar tidak boleh kurang dari ${current.copyCodes.length} karena kode eksemplar sudah terdaftar.`);
  }
  if (fields.shelf !== undefined && fields.shelf !== null
    && (typeof fields.shelf !== 'string' || fields.shelf.length > 64)) {
    throw new CirculationError(400, 'Rak / lokasi tidak valid (maks. 64 karakter).');
  }
  const status = fields.copyStatus ?? {};
  if (!status || typeof status !== 'object' || Array.isArray(status)) {
    throw new CirculationError(400, 'Status eksemplar tidak valid.');
  }
  for (const [key, value] of Object.entries(status)) {
    const n = Number(key);
    if (String(n) !== key || n < 1 || n > copies || !COPY_STATUSES.includes(value)) {
      throw new CirculationError(400, 'Status eksemplar tidak valid.');
    }
  }
  const history = loans.filter(l => l.recordId === current.id);
  const highest = Math.max(0, ...history.map(l => l.copyNumber));
  if (copies < highest) {
    throw new CirculationError(409, `Jumlah eksemplar tidak boleh kurang dari eksemplar ${highest} yang punya riwayat pinjaman.`);
  }
  for (const loan of history) {
    if (isActive(loan) && status[loan.copyNumber]) {
      throw new CirculationError(409, `Eksemplar ${loan.copyNumber} sedang dipinjam; statusnya tidak dapat diubah sampai kembali.`);
    }
  }
}

export function validateCirculation(data) {
  const hasMembers = Object.hasOwn(data, 'members');
  const hasLoans = Object.hasOwn(data, 'loans');
  // Legacy backups omit both fields. A partial backup must never clear circulation data.
  if (!hasMembers && !hasLoans) return;
  const { members, loans, records } = data;
  if (!hasMembers || !hasLoans || !Array.isArray(members) || !Array.isArray(loans)) throw new Error('invalid backup circulation');
  const memberIds = new Set(), memberCodes = new Set(), loanIds = new Set(), activeCopies = new Set();
  const recordsById = new Map(records.map(record => [record.id, record]));
  for (const m of members) {
    if (!m || !isUUID(m.id) || typeof m.code !== 'string' || !MEMBER_CODE.test(m.code) || !isMemberName(m.name) || !isTime(m.createdAt) || memberIds.has(m.id) || memberCodes.has(m.code)) {
      throw new Error('invalid backup member');
    }
    memberIds.add(m.id); memberCodes.add(m.code);
  }
  for (const l of loans) {
    if (!l || !isUUID(l.id) || loanIds.has(l.id) || !memberIds.has(l.memberId) || !validCopy(recordsById.get(l.recordId), l.copyNumber) || !isTime(l.loanedAt) || !isTime(l.dueAt) || l.dueAt <= l.loanedAt || (!isActive(l) && (!isTime(l.returnedAt) || l.returnedAt < l.loanedAt))) {
      throw new Error('invalid backup loan');
    }
    loanIds.add(l.id);
    if (isActive(l)) {
      const key = copyCode(l.recordId, l.copyNumber);
      if (activeCopies.has(key)) throw new Error('invalid backup: duplicate active copy');
      activeCopies.add(key);
    }
  }
}
