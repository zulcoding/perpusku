# ADR-0016: MCP read tools, opt-in scopes (MCP slice 5)

- **Status:** Accepted
- **Date:** 2026-12-25
- **Deciders:** Rizky, B-bot

## Context

Design v2.3 §6 slice 5: read tools with scopes UI. Slice 4 shipped theme
tools with `theme:read` + `theme:propose` pairing tokens. Dashboard MCP
must mirror dashboard data without widening default access: a theme token
must not silently gain catalog or report access when new tools land.

## Decision

- Two new scopes, opt-in per token at creation in Pengaturan:
  `catalog:read` and `reports:read`. Default pairing remains theme-only
  (`DEFAULT_MCP_SCOPES`); the create form offers theme, catalog+reports,
  or full presets. Stored-scope whitelist includes the new scopes; a
  tampered scope is still dropped.
- `search_catalog` (query/limit≤50/offset, deterministic title order,
  total reported) and `get_record` return an allowlist projection —
  exactly the OPAC-public fields (title, author, year, publisher, ISBN,
  category, classification, documentUrl) plus copies/availableCopies
  counts. Demo records are excluded. Member and loan rows never leave
  the handler; availability is a count, not a borrower.
- `library_stats` returns aggregates only: titles, copies, available,
  active/overdue loan counts, member count, loans this month. No names,
  codes, or per-member data at any scope in this slice.
- No write tools added. Circulation/catalog/members writes remain slices
  6–7 with their own scopes, dry-run, and idempotency design.

## Consequences

- A model can answer "do we have X, is it available, how busy is the
  library" with a catalog token, while theme-only tokens are unchanged.
- Member-level read (`members:read-sensitive`) is deliberately not in
  this slice and needs its own Rizky decision before any tool exposes it.

## Amendment 2026-12-25 (Mia PR#37 review, 88/100 HOLD, P2)

- The projection `id` is the opaque OPAC public id
  (`publicIdFor(appSecret, record.id)`), never the raw record id: staff
  copy codes are `<recordId>:<n>`, so a raw id would let a catalog token
  enumerate every copy code. `get_record` resolves public ids only, over
  the OPAC-public catalog (demo excluded); raw staff ids, non-public ids,
  and missing ids return the identical `record not found` error (no
  enumeration oracle). Regression tests assert raw ids/copy codes never
  appear in `search_catalog`/`get_record` output.
- `kind` is projected; non-books report `availableCopies: 0` (not
  loanable, matching OPAC) and do not inflate available totals.
- `documentUrl` is re-validated with `validDocumentUrl` at projection
  time (legacy/restored rows bypass write validation); invalid values
  become `null`.
- Search matches title/author/publisher/ISBN/classification/category;
  ordering is title, author, then public id (stable across pages).
- `library_stats` adds `totalLoans`; `loansThisMonth` uses the
  Asia/Jakarta (WIB) calendar month, not UTC.
