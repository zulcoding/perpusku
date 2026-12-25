import { createHash } from 'node:crypto';
import { isDemoRecord } from '../demo-record.js';
import { publicIdFor } from '../catalog-ui.js';

// MCP slice 6 circulation write helpers. Safety shape (design v2.3 §5):
// circulation:write is opt-in per token; every write requires an
// idempotency key scoped to the token actor, bound to a canonical payload
// digest (same key + different payload = 409); checkout loanId is
// deterministic from actor+key+digest so a replay or concurrent duplicate
// can never create a second loan (checkoutCopy rejects duplicate loanId);
// results are recorded in a bounded config ledger for replay. Dry-run
// validates and previews without writing or consuming the key. Desk
// lookup returns code+name+counts only — no contact/NIS/member export.

export const MAX_LEDGER_ENTRIES = 100;
const sha256 = value => createHash('sha256').update(value).digest('hex');

export const ledgerId = (actor, key) => sha256(`${actor}|${key}`);
export const payloadDigest = payload => sha256(JSON.stringify(payload, Object.keys(payload).sort()));

export function deterministicLoanId(actor, key, digest) {
  const hex = sha256(`loan|${actor}|${key}|${digest}`);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${(8 + (parseInt(hex[16], 16) & 3)).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
export function sanitizeLedger(cfg) {
  if (!Array.isArray(cfg?.mcpLedger)) return [];
  return cfg.mcpLedger
    .filter(e => isRecord(e) && /^[a-f0-9]{64}$/.test(e.id || '')
      && /^[a-f0-9]{64}$/.test(e.digest || '') && isRecord(e.result)
      && typeof e.at === 'string' && e.at.length <= 40)
    .slice(-MAX_LEDGER_ENTRIES);
}

export function ledgerLookup(cfg, actor, key, digest) {
  const entry = sanitizeLedger(cfg).find(e => e.id === ledgerId(actor, key));
  if (!entry) return null;
  return entry.digest === digest ? { hit: true, result: entry.result } : { conflict: true };
}

export function ledgerFields(cfg, actor, key, digest, result, at) {
  const entries = sanitizeLedger(cfg).filter(e => e.id !== ledgerId(actor, key));
  entries.push({ id: ledgerId(actor, key), digest, result, at });
  return { mcpLedger: entries.slice(-MAX_LEDGER_ENTRIES) };
}

export const normalizeMemberCode = value =>
  (typeof value === 'string' ? value.trim().toUpperCase().slice(0, 64) : '');

// Staff copy code is `<recordId>:<copyNumber>` (printed label barcode).
// Also accept the opaque public id + explicit copyNumber, so a model that
// found the book via search_catalog can check it out without ever seeing
// raw ids. Returns { record, copyNumber } or null; demo never loanable.
export function resolveCopy(snapshot, cfg, { copyCode, recordId, copyNumber }) {
  let rawId = null;
  let copy = Number.isInteger(copyNumber) ? copyNumber : null;
  if (typeof copyCode === 'string' && copyCode.length <= 200) {
    const at = copyCode.lastIndexOf(':');
    if (at > 0 && /^\d{1,6}$/.test(copyCode.slice(at + 1))) {
      rawId = copyCode.slice(0, at);
      copy = Number(copyCode.slice(at + 1));
    } else rawId = copyCode;
  }
  const catalog = snapshot.records.filter(record => !isDemoRecord(record) && record.kind === 'book');
  const record = catalog.find(r => (rawId && r.id === rawId)
    || (typeof recordId === 'string' && publicIdFor(cfg.appSecret || '', r.id) === recordId));
  if (!record) return null;
  if (copy === null) {
    const active = new Set(snapshot.loans
      .filter(l => l.recordId === record.id && l.returnedAt === null)
      .map(l => l.copyNumber));
    copy = Array.from({ length: record.copies ?? 1 }, (_, i) => i + 1).find(n => !active.has(n)) ?? null;
    if (copy === null) return { record, copyNumber: null };
  }
  if (copy < 1 || copy > (record.copies ?? 1)) return null;
  return { record, copyNumber: copy };
}

export const loanProjection = (loan, snapshot) => {
  const record = snapshot.records.find(r => r.id === loan.recordId);
  const member = snapshot.members.find(m => m.id === loan.memberId);
  return {
    loanId: loan.id,
    memberCode: member?.code ?? null,
    title: record?.title ?? null,
    copyNumber: loan.copyNumber,
    loanedAt: loan.loanedAt,
    dueAt: loan.dueAt,
    returnedAt: loan.returnedAt,
  };
};
