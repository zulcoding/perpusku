import { createHash, randomUUID } from 'node:crypto';
import { validateThemePackage, BUILTIN_THEME_IDS, RENDERER_VERSION } from './package.js';

// MCP slice 3 (design v2.3 §6): immutable theme drafts + admin approval.
// A draft is a validated package pinned by digest; applying it is an
// authenticated admin action bound to draft id + digest + the theme
// revision the admin saw (CAS), so a stale approval page can never apply
// over a newer decision. Every apply/rollback appends a revision entry
// (audit) and revisions are capped. Nothing here trusts stored config:
// drafts/revisions/active package are re-validated and digest-checked on
// every read, so a restored backup can never smuggle an unvalidated theme
// into rendering (Mia PR#34 P1 class). MCP transport is slice 4; slice 3
// proves the flow with paste-JSON propose in Pengaturan.

export const MAX_THEME_DRAFTS = 20;
export const MAX_THEME_REVISIONS = 20;

// Canonical JSON: sorted keys recursively, so digest is stable regardless
// of key order in the pasted/proposed document.
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export const packageDigest = pkg =>
  createHash('sha256').update(canonicalJson(pkg)).digest('hex');

const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const shortStr = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

// A stored draft/revision entry is only usable if its package still
// validates under the current schema/renderer and its digest matches the
// package bytes. Anything else is dropped, never rendered or applied.
function usablePackage(pkg, digest) {
  if (!isRecord(pkg) || typeof digest !== 'string') return false;
  if (packageDigest(pkg) !== digest) return false;
  return validateThemePackage(pkg).ok;
}

const DIGEST_RE = /^[a-f0-9]{64}$/;
const REVISION_ACTIONS = new Set(['apply', 'apply-builtin', 'rollback']);

export function sanitizeDrafts(cfg) {
  if (!Array.isArray(cfg?.themeDrafts)) return [];
  return cfg.themeDrafts
    .filter(d => isRecord(d) && shortStr(d.id, 64) && shortStr(d.by, 128) && shortStr(d.at, 40)
      && typeof d.digest === 'string' && DIGEST_RE.test(d.digest)
      && d.rendererVersion === RENDERER_VERSION && usablePackage(d.package, d.digest))
    .slice(0, MAX_THEME_DRAFTS);
}

// Strict whitelist (Dot PR#35 P2): a restored backup with malformed
// revision metadata (non-string digest, unknown action/theme) must be
// dropped, never reach the settings panel or rollback. Built-in entries
// carry package:null + digest:null + a registered built-in id; custom
// entries must digest-match a valid package whose id is the themeId.
export function sanitizeRevisions(cfg) {
  if (!Array.isArray(cfg?.themeRevisions)) return [];
  return cfg.themeRevisions
    .filter(r => isRecord(r) && Number.isInteger(r.revision) && r.revision >= 1
      && shortStr(r.by, 128) && shortStr(r.at, 40) && REVISION_ACTIONS.has(r.action)
      && (r.package === null
        ? r.digest === null && BUILTIN_THEME_IDS.includes(r.themeId)
        : typeof r.digest === 'string' && DIGEST_RE.test(r.digest)
          && isRecord(r.package) && r.themeId === r.package.id
          && usablePackage(r.package, r.digest)))
    .slice(-MAX_THEME_REVISIONS);
}

export const themeRevisionOf = cfg =>
  Number.isInteger(cfg?.themeRevision) && cfg.themeRevision >= 0 ? cfg.themeRevision : 0;

// The active custom package, only when config points at it and it still
// validates + digest-matches. Otherwise null (built-in cfg.theme applies).
export function activeCustomPackage(cfg) {
  const pkg = cfg?.activeThemePackage;
  if (!isRecord(pkg) || cfg.theme !== pkg.id) return null;
  if (!usablePackage(pkg, cfg.activeThemeDigest)) return null;
  return pkg;
}

// Propose: validate, pin digest, append immutable draft (cap enforced).
// Returns { ok:false, errors } | { ok:true, draft, fields } where fields is
// the config update to persist through the fenced store write.
export function proposeDraft(cfg, pkg, { by, now = new Date().toISOString(), id = randomUUID(), dedupeByActor = false } = {}) {
  const { ok, errors } = validateThemePackage(pkg);
  if (!ok) return { ok: false, errors };
  const drafts = sanitizeDrafts(cfg);
  const digest = packageDigest(pkg);
  // MCP dedupe is actor-scoped: a second token proposing the identical
  // package gets its own draft, never the first token's draft id
  // (Dot PR#36 P2). Admin paste-JSON keeps global dedupe.
  const existing = drafts.find(d => d.digest === digest && (!dedupeByActor || d.by === by));
  if (existing) return { ok: true, draft: existing, fields: null, duplicate: true };
  if (drafts.length >= MAX_THEME_DRAFTS) {
    return { ok: false, errors: [{ path: 'drafts', code: 'too_many', message: `maksimal ${MAX_THEME_DRAFTS} draf; hapus draf lama dulu` }] };
  }
  const draft = { id, digest, package: pkg, by, at: now, rendererVersion: RENDERER_VERSION };
  return { ok: true, draft, fields: { themeDrafts: [...drafts, draft] } };
}

const revisionEntry = (revision, themeId, pkg, digest, by, at, action) =>
  ({ revision, themeId, package: pkg, digest, by, at, action });

// Apply: CAS on expectedRevision + exact draft digest. On success the
// active theme flips atomically in one config write and a revision audit
// entry is appended. The draft stays (immutable history, deletable).
export function applyDraft(cfg, { draftId, digest, expectedRevision, by, now = new Date().toISOString() } = {}) {
  if (expectedRevision !== themeRevisionOf(cfg)) return { ok: false, code: 'STALE_REVISION' };
  const draft = sanitizeDrafts(cfg).find(d => d.id === draftId);
  if (!draft || draft.digest !== digest) return { ok: false, code: 'DRAFT_NOT_FOUND' };
  const revision = themeRevisionOf(cfg) + 1;
  const entry = revisionEntry(revision, draft.package.id, draft.package, draft.digest, by, now, 'apply');
  return {
    ok: true, revision,
    fields: {
      theme: draft.package.id,
      activeThemePackage: draft.package,
      activeThemeDigest: draft.digest,
      themeRevision: revision,
      themeRevisions: [...sanitizeRevisions(cfg), entry].slice(-MAX_THEME_REVISIONS),
    },
  };
}

// Rollback: re-apply a previous revision (custom package or built-in id)
// under the same CAS. Appends a new revision; history is never rewritten.
export function rollbackRevision(cfg, { revision, expectedRevision, by, now = new Date().toISOString() } = {}) {
  if (expectedRevision !== themeRevisionOf(cfg)) return { ok: false, code: 'STALE_REVISION' };
  const target = sanitizeRevisions(cfg).find(r => r.revision === revision);
  if (!target) return { ok: false, code: 'REVISION_NOT_FOUND' };
  const next = themeRevisionOf(cfg) + 1;
  const entry = revisionEntry(next, target.themeId, target.package, target.digest ?? null, by, now, 'rollback');
  return {
    ok: true, revision: next,
    fields: {
      theme: target.themeId,
      activeThemePackage: target.package,
      activeThemeDigest: target.digest ?? null,
      themeRevision: next,
      themeRevisions: [...sanitizeRevisions(cfg), entry].slice(-MAX_THEME_REVISIONS),
    },
  };
}

// Built-in picker selection also goes through the revision ledger so
// rollback can return to it and the audit trail has no gaps.
export function applyBuiltin(cfg, themeId, { by, now = new Date().toISOString() } = {}) {
  const revision = themeRevisionOf(cfg) + 1;
  const entry = revisionEntry(revision, themeId, null, null, by, now, 'apply-builtin');
  return {
    ok: true, revision,
    fields: {
      theme: themeId,
      activeThemePackage: null,
      activeThemeDigest: null,
      themeRevision: revision,
      themeRevisions: [...sanitizeRevisions(cfg), entry].slice(-MAX_THEME_REVISIONS),
    },
  };
}

export function deleteDraft(cfg, draftId) {
  const drafts = sanitizeDrafts(cfg);
  if (!drafts.some(d => d.id === draftId)) return { ok: false, code: 'DRAFT_NOT_FOUND' };
  return { ok: true, fields: { themeDrafts: drafts.filter(d => d.id !== draftId) } };
}
