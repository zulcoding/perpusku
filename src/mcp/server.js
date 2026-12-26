import { THEMES, themeForConfig } from '../themes/index.js';
import { THEME_SCHEMA, RENDERER_VERSION, validateThemePackage } from '../themes/package.js';
import { renderThemePreview, PREVIEW_SURFACES } from '../themes/preview.js';
import { proposeDraft, sanitizeDrafts, themeRevisionOf } from '../themes/drafts.js';
import { authenticateToken, tokenActor } from './tokens.js';
import {
  deterministicLoanId, ledgerId, ledgerLookup, loanProjection,
  normalizeMemberCode, payloadDigest, resolveCopy,
} from './circulation.js';
import { isDemoRecord } from '../demo-record.js';
import { publicIdFor } from '../catalog-ui.js';
import { validDocumentUrl } from '../book-import.js';
import { availableCopies, copyStatusOf } from '../circulation.js';

// MCP slice 4: stdio transport, theme tools only, propose-only. The model
// can read design context, validate, preview (fixture data), and propose
// an immutable draft; it can never apply, roll back, delete, or read
// patron/member data — those tools do not exist here. Every call
// re-authenticates the pairing token against current config, so expiry
// and revocation take effect immediately. Draft visibility is own-token
// only: list/get never expose another actor's drafts.

export const MCP_PROTOCOL_VERSION = '2025-03-26';

export const DESIGN_GUIDELINES = [
  `Theme packages use schema ${THEME_SCHEMA} (renderer ${RENDERER_VERSION}).`,
  'Declarative only: no css/html/js/url fields anywhere; unknown keys are rejected.',
  'Tokens light+dark are required, hex colors only; text contrast >= 4.5, brand indicator >= 3, both modes.',
  'Blocks: nav (fixed chrome, not orderable), hero, stats, featured, visit. order is canonical presence+sequence, hero first, stats+featured required.',
  'Propose with propose_theme; an admin previews side-by-side and approves in Pengaturan. You cannot apply a theme.',
  'Start from a built-in package via get_theme, change tokens/blocks, validate_theme, preview_theme, then propose_theme.',
].join('\n');

const TOOLS = [
  {
    name: 'get_design_context', scope: 'theme:read',
    description: 'Design constraints, built-in themes, and the active theme/revision for this installation.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'list_themes', scope: 'theme:read',
    description: 'Built-in themes plus drafts proposed by this token.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_theme', scope: 'theme:read',
    description: 'Full package of a built-in theme id or one of this token\'s draft ids.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', maxLength: 64 } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'validate_theme', scope: 'theme:read',
    description: 'Validate a theme package; returns machine-readable errors and the contrast report. Stores nothing.',
    inputSchema: { type: 'object', properties: { package: { type: 'object' } }, required: ['package'], additionalProperties: false },
  },
  {
    name: 'preview_theme', scope: 'theme:read',
    description: 'Render one fixture surface (landing/katalog/login, light/dark) for a valid package. Fixture data only, nothing applied.',
    inputSchema: {
      type: 'object',
      properties: {
        package: { type: 'object' },
        surface: { type: 'string', enum: PREVIEW_SURFACES },
        mode: { type: 'string', enum: ['light', 'dark'] },
      },
      required: ['package'], additionalProperties: false,
    },
  },
  {
    name: 'search_catalog', scope: 'catalog:read',
    description: 'Search catalog titles by title/author/publisher/ISBN/classification/category (public fields + availability counts only, no member/loan data). Ids are opaque public ids. Paginated, max 50 per page.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', maxLength: 200 },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        offset: { type: 'integer', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_record', scope: 'catalog:read',
    description: 'One catalog record by opaque public id (from search_catalog or the OPAC URL), public fields + availability counts only. Raw staff record/copy codes are not accepted.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', maxLength: 64 } }, required: ['id'], additionalProperties: false },
  },
  {
    name: 'library_stats', scope: 'reports:read',
    description: 'Aggregate counts only: titles, copies, availability, active/overdue loans, member count. No names or per-member data.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'lookup_member', scope: 'circulation:write',
    description: 'Desk lookup by member card code: code, name, active/overdue loan counts only.',
    inputSchema: { type: 'object', properties: { code: { type: 'string', maxLength: 64 } }, required: ['code'], additionalProperties: false },
  },
  {
    name: 'checkout', scope: 'circulation:write',
    description: 'Check out one copy to a member. copyCode is the scanned staff label (<recordId>:<copy>), or recordId (public id from search_catalog) + optional copyNumber. idempotencyKey required unless dryRun; replay with same key+payload returns the original loan.',
    inputSchema: {
      type: 'object',
      properties: {
        memberCode: { type: 'string', maxLength: 64 },
        copyCode: { type: 'string', maxLength: 200 },
        recordId: { type: 'string', maxLength: 64 },
        copyNumber: { type: 'integer', minimum: 1 },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
        dryRun: { type: 'boolean' },
      },
      required: ['memberCode'], additionalProperties: false,
    },
  },
  {
    name: 'lookup_copy', scope: 'circulation:write',
    description: 'Desk lookup by scanned copyCode or recordId+copyNumber: title, copy, and the active loan (loanId, memberCode, dueAt) or available.',
    inputSchema: {
      type: 'object',
      properties: {
        copyCode: { type: 'string', maxLength: 200 },
        recordId: { type: 'string', maxLength: 64 },
        copyNumber: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'checkin', scope: 'circulation:write',
    description: 'Return exactly the loan named by loanId (from checkout, lookup_member, or lookup_copy). Binding to loan identity means a replayed or evicted idempotency key can never return a later patron loan of the same copy. idempotencyKey required unless dryRun.',
    inputSchema: {
      type: 'object',
      properties: {
        loanId: { type: 'string', maxLength: 64 },
        idempotencyKey: { type: 'string', minLength: 8, maxLength: 128 },
        dryRun: { type: 'boolean' },
      },
      required: ['loanId'], additionalProperties: false,
    },
  },
  {
    name: 'propose_theme', scope: 'theme:propose',
    description: 'Propose a validated package as an immutable draft for admin approval. Never applies the theme.',
    inputSchema: { type: 'object', properties: { package: { type: 'object' } }, required: ['package'], additionalProperties: false },
  },
];

const text = value => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
const toolError = message => ({ ...text(message), isError: true });
const builtinSummary = theme => ({ id: theme.id, name: theme.name, description: theme.description, layout: theme.layout, builtin: true });

const wibMonthFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit' });
// 'YYYY-MM' in Asia/Jakarta; invalid dates map to '' and never match.
const wibMonth = value => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = Object.fromEntries(wibMonthFormat.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}`;
};

// Server-boundary schema enforcement for circulation tools (Astra PR#39
// P1): model-generated arguments are untrusted; a malformed dryRun or
// copyNumber must be rejected, never coerced into a real transaction or
// an inferred copy. Unknown fields are rejected too.
const CIRCULATION_ARGS = {
  lookup_member: { code: ['string', 64] },
  lookup_copy: { copyCode: ['string', 200], recordId: ['string', 64], copyNumber: ['integer', 1] },
  checkout: {
    memberCode: ['string', 64], copyCode: ['string', 200], recordId: ['string', 64],
    copyNumber: ['integer', 1], idempotencyKey: ['string', 128], dryRun: ['boolean'],
  },
  checkin: { loanId: ['string', 64], idempotencyKey: ['string', 128], dryRun: ['boolean'] },
};
function validateCirculationArgs(name, args) {
  const spec = CIRCULATION_ARGS[name];
  if (!spec) return null;
  for (const [key, value] of Object.entries(args)) {
    const rule = Object.hasOwn(spec, key) ? spec[key] : undefined;
    if (!rule) return `unknown argument: ${key}`;
    const [type, bound] = rule;
    if (type === 'string' && (typeof value !== 'string' || value.length > bound)) return `invalid argument: ${key}`;
    if (type === 'integer' && (!Number.isInteger(value) || value < bound)) return `invalid argument: ${key}`;
    if (type === 'boolean' && typeof value !== 'boolean') return `invalid argument: ${key}`;
  }
  return null;
}

export function createMcpHandler({ store, token, now = () => new Date() }) {
  async function authenticate() {
    const cfg = await store.getConfig();
    if (!cfg.installed) return { cfg, entry: null };
    return { cfg, entry: authenticateToken(cfg, token, { now: now() }) };
  }

  async function touchLastUsed(entry) {
    const at = now();
    if (entry.lastUsedAt && at.getTime() - Date.parse(entry.lastUsedAt) < 3_600_000) return;
    // Best-effort audit stamp, throttled to hourly; never blocks the call.
    await store.transitionConfig(cfg => {
      const tokens = Array.isArray(cfg.mcpTokens) ? cfg.mcpTokens : [];
      if (!tokens.some(t => t?.id === entry.id && !t.revokedAt)) return {};
      return { fields: { mcpTokens: tokens.map(t => (t?.id === entry.id ? { ...t, lastUsedAt: at.toISOString() } : t)) } };
    }).catch(() => {});
  }

  async function callTool(name, args) {
    const tool = TOOLS.find(t => t.name === name);
    if (!tool) return toolError(`unknown tool: ${name}`);
    if (!args || typeof args !== 'object' || Array.isArray(args)) return toolError('arguments must be an object');
    const invalid = validateCirculationArgs(name, args);
    if (invalid) return toolError(invalid);
    const { cfg, entry } = await authenticate();
    if (!entry) return toolError('unauthorized: pairing token missing, expired, or revoked');
    if (!entry.scopes.includes(tool.scope)) return toolError(`forbidden: token lacks scope ${tool.scope}`);
    await touchLastUsed(entry);
    const actor = tokenActor(entry);
    // Bind sensitive desk reads to the snapshot: re-authenticate against
    // fresh config after the snapshot so a restore/revocation landing
    // mid-call cannot leak post-restore member data (Astra PR#39 P1).
    const authorizedIn = (current, scope = tool.scope) => {
      if (!current?.installed) return false;
      const auth = authenticateToken(current, token, { now: now() });
      return auth?.id === entry.id && auth.scopes.includes(scope);
    };
    // Fresh config only when the same token identity is still authorized
    // in it; receipt rechecks must authenticate the config they read
    // receipts from, never disclose from an unauthenticated fresh read
    // (Dot PR#39 delta5 P1).
    const authorizedFreshConfig = async () => {
      const fresh = await store.getConfig();
      return authorizedIn(fresh) ? fresh : null;
    };
    const stillAuthorized = async () => (await authorizedFreshConfig()) !== null;
    const unauthorized = () => toolError('unauthorized: pairing token missing, expired, or revoked');
    const ownDrafts = () => sanitizeDrafts(cfg).filter(d => d.by === actor);

    switch (name) {
      case 'get_design_context': {
        const active = themeForConfig(cfg);
        return text({
          schema: THEME_SCHEMA, rendererVersion: RENDERER_VERSION,
          guidelines: DESIGN_GUIDELINES,
          activeTheme: { id: active.id, name: active.name, revision: themeRevisionOf(cfg) },
          builtins: THEMES.map(builtinSummary),
          library: { name: cfg.libraryName, profile: cfg.profile },
          scopes: entry.scopes,
        });
      }
      case 'list_themes':
        return text({
          builtins: THEMES.map(builtinSummary),
          ownDrafts: ownDrafts().map(d => ({ draftId: d.id, id: d.package.id, name: d.package.name, digest: d.digest, proposedAt: d.at })),
        });
      case 'get_theme': {
        const builtin = THEMES.find(t => t.id === args.id);
        if (builtin) return text(builtin.package);
        const draft = ownDrafts().find(d => d.id === args.id || d.package.id === args.id);
        if (draft) return text(draft.package);
        return toolError('theme not found (built-in id or own draft id only)');
      }
      case 'validate_theme': {
        const result = validateThemePackage(args.package);
        return text({ ok: result.ok, errors: result.errors, contrast: result.contrast });
      }
      case 'preview_theme': {
        const render = renderThemePreview(args.package, {
          surface: args.surface ?? 'landing', mode: args.mode ?? 'light',
        });
        if (!render.ok) return toolError(JSON.stringify({ ok: false, errors: render.errors }));
        return text({ ok: true, surface: render.surface, mode: render.mode, themeId: render.themeId, bytes: render.bytes, html: render.html });
      }
      case 'search_catalog':
      case 'get_record':
      case 'library_stats': {
        const snapshot = await store.circulationSnapshot();
        const activeByRecord = new Map();
        for (const loan of snapshot.loans) {
          if (loan.returnedAt === null) {
            if (!activeByRecord.has(loan.recordId)) activeByRecord.set(loan.recordId, []);
            activeByRecord.get(loan.recordId).push(loan.copyNumber);
          }
        }
        // Allowlist projection: exactly the OPAC-public fields plus copy
        // availability counts. Member/loan rows never leave this handler.
        // The id is the opaque OPAC public id (keyed hash), never the raw
        // record id: staff copy codes are `<recordId>:<n>`, so returning
        // the raw id would let a catalog token enumerate every copy code
        // (Mia PR#37 P2, same hole OPAC closed in PR#29). documentUrl is
        // re-validated like OPAC render; legacy/restored values that are
        // not plain https become null, never handed to the model raw.
        // Non-books are not loanable in OPAC, so availability is 0.
        const project = record => ({
          id: publicIdFor(cfg.appSecret || '', record.id),
          title: record.title, author: record.author,
          kind: record.kind ?? null,
          year: record.year ?? null, publisher: record.publisher ?? null,
          isbn: record.isbn ?? null, category: record.category ?? null,
          classification: record.classification ?? null,
          documentUrl: validDocumentUrl(record.documentUrl) || null,
          copies: record.copies ?? 1,
          availableCopies: record.kind === 'book'
            ? availableCopies(record, activeByRecord.get(record.id) || [])
            : 0,
        });
        const catalog = snapshot.records.filter(record => !isDemoRecord(record));
        if (name === 'library_stats') {
          const at = now().getTime();
          const active = snapshot.loans.filter(loan => loan.returnedAt === null);
          return text({
            totalTitles: catalog.length,
            totalCopies: catalog.reduce((sum, r) => sum + (r.copies ?? 1), 0),
            availableCopies: catalog.reduce((sum, r) => sum + project(r).availableCopies, 0),
            activeLoans: active.length,
            overdueLoans: active.filter(loan => Date.parse(loan.dueAt) < at).length,
            memberCount: snapshot.members.length,
            totalLoans: snapshot.loans.length,
            // Library month is Asia/Jakarta (WIB), not UTC: a loan in the
            // first 7 hours of a WIB month belongs to that month.
            loansThisMonth: snapshot.loans.filter(loan => wibMonth(loan.loanedAt) === wibMonth(now())).length,
          });
        }
        if (name === 'get_record') {
          // Resolve OPAC-public ids only, over the OPAC-public catalog
          // (demo excluded). Raw staff ids, ids of non-public records,
          // and missing ids all return the identical error: no
          // enumeration oracle distinguishing them.
          const record = typeof args.id === 'string'
            ? catalog.find(r => publicIdFor(cfg.appSecret || '', r.id) === args.id)
            : undefined;
          return record ? text(project(record)) : toolError('record not found');
        }
        const query = typeof args.query === 'string' ? args.query.trim().toLowerCase().slice(0, 200) : '';
        const limit = Math.min(50, Math.max(1, Number.isInteger(args.limit) ? args.limit : 20));
        const offset = Math.max(0, Number.isInteger(args.offset) ? args.offset : 0);
        const matches = catalog
          .filter(record => !query || [record.title, record.author, record.publisher, record.isbn, record.classification, record.category]
            .some(field => typeof field === 'string' && field.toLowerCase().includes(query)))
          // Stable total order (title, author, public id) so equal titles
          // cannot repeat or vanish across pages.
          .sort((a, b) => String(a.title).localeCompare(String(b.title), 'id')
            || String(a.author ?? '').localeCompare(String(b.author ?? ''), 'id')
            || publicIdFor(cfg.appSecret || '', a.id).localeCompare(publicIdFor(cfg.appSecret || '', b.id)));
        return text({ total: matches.length, offset, limit, records: matches.slice(offset, offset + limit).map(project) });
      }
      case 'lookup_member': {
        const snapshot = await store.circulationSnapshot();
        // Fence before any return, including negative ones: a revoke or
        // restore landing during the snapshot must not turn into an
        // existence oracle (Dot PR#39 delta5 P1).
        if (!await stillAuthorized()) return unauthorized();
        const member = snapshot.members.find(m => m.code === normalizeMemberCode(args.code));
        if (!member) return toolError('member not found');
        const active = snapshot.loans.filter(l => l.memberId === member.id && l.returnedAt === null);
        return text({
          code: member.code, name: member.name,
          activeLoans: active.length,
          overdueLoans: active.filter(l => Date.parse(l.dueAt) < now().getTime()).length,
          loans: active.map(l => ({
            loanId: l.id,
            title: snapshot.records.find(r => r.id === l.recordId)?.title ?? null,
            copyNumber: l.copyNumber, dueAt: l.dueAt,
            overdue: Date.parse(l.dueAt) < now().getTime(),
          })),
        });
      }
      case 'lookup_copy': {
        const snapshot = await store.circulationSnapshot();
        if (!await stillAuthorized()) return unauthorized();
        const resolved = resolveCopy(snapshot, cfg, args, { forCheckin: true });
        if (resolved?.conflict) return toolError('conflicting copy identifiers: send exactly one of copyCode or recordId, with a consistent copyNumber');
        if (!resolved) return toolError('copy not found');
        if (resolved.ambiguous) return toolError('several copies are on loan: send copyNumber or the scanned copyCode');
        const { record, copyNumber } = resolved;
        if (copyNumber === null) {
          const activeCopies = snapshot.loans.filter(l => l.recordId === record.id && l.returnedAt === null).map(l => l.copyNumber);
          return text({ title: record.title, copyNumber: null, available: availableCopies(record, activeCopies) > 0, status: null, loan: null });
        }
        const loan = snapshot.loans.find(l => l.recordId === record.id && l.copyNumber === copyNumber && l.returnedAt === null);
        const status = copyStatusOf(record, copyNumber);
        return text({
          title: record.title, copyNumber, available: !loan && !status, status,
          loan: loan ? {
            loanId: loan.id,
            memberCode: snapshot.members.find(m => m.id === loan.memberId)?.code ?? null,
            dueAt: loan.dueAt, overdue: Date.parse(loan.dueAt) < now().getTime(),
          } : null,
        });
      }
      case 'checkout':
      case 'checkin': {
        const dryRun = args.dryRun === true;
        const key = typeof args.idempotencyKey === 'string' ? args.idempotencyKey : '';
        if (!dryRun && (key.length < 8 || key.length > 128)) {
          return toolError('idempotencyKey (8-128 chars) is required for circulation writes');
        }
        const payload = name === 'checkout'
          ? { tool: name, memberCode: normalizeMemberCode(args.memberCode), copyCode: args.copyCode ?? null, recordId: args.recordId ?? null, copyNumber: args.copyNumber ?? null }
          : { tool: name, loanId: typeof args.loanId === 'string' ? args.loanId : null };
        const digest = payloadDigest(payload);
        // Shared receipt recheck for every early exit (Dot PR#39 delta5
        // P1+P2): authenticate the fresh config the receipt is read
        // from before disclosing it; an overlapping identical retry may
        // have committed after our first config read, and its receipt
        // is authoritative over snapshot-derived errors — including
        // inferred-copy "no copy available" when the retry's own loan
        // took the last copy.
        const receiptReplay = async () => {
          if (dryRun) return null;
          const fresh = await authorizedFreshConfig();
          if (!fresh) return unauthorized();
          const prior = ledgerLookup(fresh, actor, key, digest);
          if (prior?.hit) return text({ ok: true, duplicate: true, ...prior.result });
          if (prior?.conflict) return toolError('409 idempotency key already used with a different payload');
          return null;
        };
        const initialReplay = await receiptReplay();
        if (initialReplay) return initialReplay;
        const snapshot = await store.circulationSnapshot();
        // Fence after the sensitive snapshot, before dry-run previews
        // and every negative/early return (Dot PR#39 delta5 P1).
        if (!await stillAuthorized()) return unauthorized();
        if (name === 'checkin') {
          const loan = snapshot.loans.find(l => l.id === payload.loanId);
          if (!loan) return (await receiptReplay()) ?? toolError('loan not found');
          if (loan.returnedAt !== null) {
            return (await receiptReplay()) ?? toolError('loan already returned');
          }
          if (dryRun) return text({ ok: true, dryRun: true, ...loanProjection(loan, snapshot) });
          try {
            const outcome = await store.checkin(loan.id, snapshot.revision, undefined, {
              id: ledgerId(actor, key), digest, kind: 'checkin', at: now().toISOString(),
              authorize: current => authorizedIn(current, 'circulation:write'),
              resultFor: returned => loanProjection(returned, snapshot),
            });
            return text({ ok: true, duplicate: outcome.duplicate, ...outcome.result });
          } catch (error) {
            return toolError(error.message);
          }
        }
        const resolved = resolveCopy(snapshot, cfg, args);
        if (resolved?.conflict) return (await receiptReplay()) ?? toolError('conflicting copy identifiers: send exactly one of copyCode or recordId, with a consistent copyNumber');
        if (!resolved) return (await receiptReplay()) ?? toolError('copy not found');
        const { record, copyNumber } = resolved;
        if (name === 'checkout') {
          const member = snapshot.members.find(m => m.code === payload.memberCode);
          if (!member) return (await receiptReplay()) ?? toolError('member not found');
          if (copyNumber === null) return (await receiptReplay()) ?? toolError('no copy available');
          const busy = snapshot.loans.some(l => l.recordId === record.id && l.copyNumber === copyNumber && l.returnedAt === null);
          if (busy) return (await receiptReplay()) ?? toolError('copy is on loan');
          const copyStatus = copyStatusOf(record, copyNumber);
          if (copyStatus) return (await receiptReplay()) ?? toolError(`copy status is ${copyStatus} and cannot be lent`);
          if (dryRun) {
            return text({ ok: true, dryRun: true, memberCode: member.code, title: record.title, copyNumber, dueAt: new Date(now().getTime() + 14 * 86_400_000).toISOString() });
          }
          const loanId = deterministicLoanId(actor, key, digest);
          try {
            // Receipt is checked + recorded inside the store transaction
            // with the loan itself (Dot PR#39 P1): no split write, no
            // swallowed ledger failure, conflicting concurrent keys lose.
            const outcome = await store.checkout({
              loanId, memberId: member.id, recordId: record.id, copyNumber,
              copyVersion: snapshot.loans.filter(l => l.recordId === record.id && l.copyNumber === copyNumber).length,
            }, snapshot.revision, undefined, {
              id: ledgerId(actor, key), digest, kind: 'checkout', at: now().toISOString(),
              authorize: current => authorizedIn(current, 'circulation:write'),
              resultFor: loan => loanProjection(loan, snapshot),
            });
            return text({ ok: true, duplicate: outcome.duplicate, ...outcome.result });
          } catch (error) {
            return toolError(error.message);
          }
        }
      }
      case 'propose_theme': {
        // Transition re-validates against current config under the store
        // lock; concurrent proposes/approvals cannot lose drafts.
        const result = await store.transitionConfig(
          current => {
            const auth = authenticateToken(current, token, { now: now() });
            if (!auth || !auth.scopes.includes('theme:propose')) return { ok: false, code: 'UNAUTHORIZED' };
            return proposeDraft(current, args.package, { by: actor, dedupeByActor: true });
          },
        );
        if (result.code === 'UNAUTHORIZED') return toolError('unauthorized: pairing token missing, expired, or revoked');
        if (!result.ok) return toolError(JSON.stringify({ ok: false, errors: result.errors }));
        return text({
          ok: true, draftId: result.draft.id, digest: result.draft.digest,
          duplicate: !!result.duplicate,
          note: 'Draft stored. An admin must preview and approve it in Pengaturan; the theme is not applied.',
        });
      }
      default:
        return toolError(`unknown tool: ${name}`);
    }
  }

  // One JSON-RPC message in, one response (or null for notifications) out.
  return async function handleMessage(message) {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'invalid request' } };
    }
    const { id, method, params } = message;
    const reply = result => (id === undefined ? null : { jsonrpc: '2.0', id, result });
    const fail = (code, text_) => (id === undefined ? null : { jsonrpc: '2.0', id, error: { code, message: text_ } });
    try {
      switch (method) {
        case 'initialize':
          return reply({
            protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : MCP_PROTOCOL_VERSION,
            capabilities: { tools: {}, resources: {}, prompts: {} },
            serverInfo: { name: 'perpusku-theme', version: '1.0.0' },
            instructions: 'Theme redesign only, propose-only. Admin approval in Pengaturan applies themes.',
          });
        case 'notifications/initialized':
        case 'notifications/cancelled':
          return null;
        case 'ping':
          return reply({});
        case 'tools/list':
          return reply({ tools: TOOLS.map(({ scope, ...tool }) => tool) });
        case 'tools/call':
          return reply(await callTool(params?.name, params?.arguments ?? {}));
        case 'resources/list':
          return reply({ resources: [{ uri: 'perpusku://design-guidelines', name: 'Design guidelines', mimeType: 'text/plain' }] });
        case 'resources/read': {
          if (params?.uri !== 'perpusku://design-guidelines') return fail(-32602, 'unknown resource');
          const { entry } = await authenticate();
          if (!entry) return fail(-32001, 'unauthorized');
          return reply({ contents: [{ uri: params.uri, mimeType: 'text/plain', text: DESIGN_GUIDELINES }] });
        }
        case 'prompts/list':
          return reply({
            prompts: [{
              name: 'redesign_landing', description: 'Redesign the library landing theme and propose it for admin approval.',
              arguments: [{ name: 'direction', description: 'Visual direction, e.g. warm editorial for a school library', required: false }],
            }],
          });
        case 'prompts/get': {
          if (params?.name !== 'redesign_landing') return fail(-32602, 'unknown prompt');
          const direction = typeof params?.arguments?.direction === 'string' ? params.arguments.direction.slice(0, 500) : '';
          return reply({
            messages: [{
              role: 'user',
              content: {
                type: 'text',
                text: `Redesign this library's theme${direction ? ` (${direction})` : ''}. Call get_design_context, start from a built-in via get_theme, iterate with validate_theme and preview_theme until contrast passes, then propose_theme. An admin approves in Pengaturan; do not claim the theme is applied.`,
              },
            }],
          });
        }
        default:
          return fail(-32601, `method not found: ${method}`);
      }
    } catch (error) {
      return fail(-32603, `internal error: ${error.message}`);
    }
  };
}
