# ADR-0015: MCP stdio transport, propose-only (MCP slice 4)

- **Status:** Accepted
- **Date:** 2026-12-25
- **Deciders:** Rizky, B-bot

## Context

Design v2.3 §6 slice 4: MCP stdio theme tools. Slice 3 (ADR-0014) proved
propose → preview → admin approve with paste-JSON. Dot's sequencing note
on the design: pairing, revocation, and installation binding must ship
with the first transport, before any model client connects — not in a
later hardening slice. Hostinger constraints (no WebSockets/workers/custom
ports) keep HTTP MCP for slice 8; stdio runs beside the installation data
(`DATABASE_URL` MariaDB via `makeStore`; FileStore refused, see R2).

## Decision

- `scripts/mcp-stdio.js` is a dependency-free MCP server over stdio
  (newline JSON-RPC 2.0): `initialize`, `ping`, `tools/list`,
  `tools/call`, `resources/list|read` (`perpusku://design-guidelines`),
  `prompts/list|get` (`redesign_landing`). Stdout is protocol-only;
  diagnostics go to stderr; missing token or unreadable store refuses
  startup.
- Exactly six tools, all theme-scoped: `get_design_context`,
  `list_themes`, `get_theme`, `validate_theme`, `preview_theme`
  (fixture data only), `propose_theme`. There is no apply, rollback,
  delete, catalog, member, or circulation tool — approval remains a
  dashboard admin POST (ADR-0014), and no patron data is reachable.
- Pairing tokens (`src/mcp/tokens.js`): admin creates one in Pengaturan
  (label, scope, TTL 1/7/30/90 days); plaintext `pk_mcp_…` is shown once
  in a no-store response, only its sha256 hash is stored in installation
  config, binding the token to that one installation. Default scopes
  `theme:read + theme:propose`; read-only is offered; no apply scope
  exists. Cap 10 active tokens.
- Every tool call re-authenticates against current config (constant-time
  hash compare, expiry + revocation checked per call), so revocation is
  immediate mid-session. `propose_theme` re-authenticates again inside
  the atomic `transitionConfig` write. Stored token entries are
  whitelist-sanitized on read (hash shape, known scopes, expiry), so a
  restored/tampered config cannot mint privileges.
- Draft visibility is own-token only: `list_themes`/`get_theme` expose
  built-ins plus drafts whose actor is `mcp:<tokenId>`; another token's
  drafts are invisible. Proposals record that actor for audit.
- `lastUsedAt` is stamped at most hourly, best-effort, never blocking.

## Alternatives considered

- Official MCP SDK dependency: rejected for now; the surface is six tools
  and the hand-rolled JSON-RPC is fully covered by protocol tests,
  including a real stdio subprocess. Revisit if HTTP transport (slice 8)
  needs session management.
- Token in a separate file/env only: rejected; config storage gives
  installation binding, admin UI lifecycle, and backup/restore semantics
  consistent with theme state. Hashes in backups are not usable secrets.
- Broad `read` scope: rejected in design v2.2; scopes stay per-domain.

## Consequences

- A model with a pairing token can redesign and propose end-to-end; a
  human still approves every applied theme.
- Slice 5 read tools (catalog/stats aggregates) must add their own scopes
  (`catalog:read`, `reports:read` opt-in) — never widen theme scopes.
- Token creation/revocation is admin-only behind session + CSRF guard;
  deploy of this slice still needs Rizky's approval per instance.

## Amendment (Dot R1, same slice)

- ~~FileStore cross-process lockfile~~ superseded by R2 below.
- Token hashes are installation credentials: omitted from backup exports,
  and any restore invalidates all MCP tokens (`mcpTokens: []`) instead of
  resurrecting revoked ones or importing another installation's tokens.
- Token sanitization prioritizes active entries (cap 10) over a bounded
  revoked/expired tail, so replacements after revoke are never crowded
  out. MCP proposal dedupe is actor-scoped: identical packages from two
  tokens yield separate own drafts; admin paste-JSON dedupe stays global.

## Amendment R2 (Dot R2 84 P1, same slice)

- The R1 FileStore lockfile/signature protocol was not cross-process
  safe: stale-lock unlink could steal a live writer's lock, and a
  read/rename interleave could stamp old data with the new file
  signature, resurrecting revoked tokens. Rather than DIY locking,
  MCP stdio now refuses FileStore before opening any store:
  `scripts/mcp-stdio.js` exits unless `DATABASE_URL` (MariaDB) is set.
  MariaDB is the only concurrent web+MCP backend (config rows
  `FOR UPDATE` in `transitionConfig`); FileStore stays single-process
  web-only, reverted to pre-slice semantics. Pengaturan token panel
  states the MariaDB requirement. Regression: stdio subprocess refusal
  (db.json byte-identical, no lock debris) + MariaDB two-pool
  propose/revoke/unrelated-preservation test in CI.
