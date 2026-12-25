# ADR-0014: Theme draft store and admin approval (MCP slice 3)

- **Status:** Accepted
- **Date:** 2026-12-25
- **Deciders:** Rizky, B-bot

## Context

Design v2.3 §6 slice 3: draft/revision store plus a Pengaturan approval UI,
proving the propose → preview → approve → apply/rollback flow with
paste-JSON before any MCP transport exists (slice 4). The boundary from the
design is unchanged: a model may only propose; applying or rolling back a
theme is always an authenticated admin action in the dashboard. Slice 2
(ADR-0013) renders any validated package ephemerally; slice 3 is the first
slice where a user package can become the active theme, so stored config
becomes a trust boundary (restored backups carry config verbatim).

## Decision

- `src/themes/drafts.js` holds the pure state transitions over config
  fields, persisted through the existing fenced `updateConfigFields` write
  (FileStore and MariaDB share the JSON config blob; no schema change):
  `themeDrafts` (≤20), `themeRevisions` (≤20), `themeRevision`,
  `activeThemePackage`, `activeThemeDigest`.
- A draft is immutable and pinned by the sha256 digest of its canonical
  JSON. Proposing validates with the slice-1 validator, dedupes by digest,
  and never changes the active theme.
- Apply is bound to draft id + exact digest + the `themeRevision` the admin
  saw (compare-and-swap). A stale approval page gets 409 instead of
  applying over a newer decision; concurrent approvals resolve to exactly
  one success at the revision check, and the store fence serializes writes.
- Rollback re-applies a previous revision (custom package or built-in)
  under the same CAS and appends a new revision; history is never
  rewritten. The built-in picker also writes through the ledger
  (`apply-builtin`) and clears the custom package, so the audit trail has
  no gaps. Every entry records actor and timestamp.
- Stored state is never trusted: drafts, revisions, and the active package
  are re-validated and digest-checked on every read
  (`sanitizeDrafts`/`sanitizeRevisions`/`activeCustomPackage`). A tampered
  or restored config whose package fails validation or digest falls back
  to the built-in named by `cfg.theme` and can never render or apply —
  the Mia PR#34 P1 stored-XSS class stays closed for the new fields.
  `validateBackup` only bounds the shape/size of the new fields.
- Rendering mints the validated custom package into cfg via
  `withConfigTheme` at the app boundary (session snapshot + public
  landing/katalog/detail/login). Built-ins keep their id string so their
  internal overrides are preserved; only validated custom packages become
  ephemeral theme objects.
- Admin UI in Pengaturan: paste-JSON propose with validator errors,
  draft list with side-by-side preview (slice-2 renderer, `?draft=`),
  apply/delete, and revision history with rollback. All routes are
  admin-guarded POSTs behind the existing CSRF origin guard.

## Alternatives considered

- Separate draft/revision tables per store adapter: rejected for this
  slice; config-blob fields work identically on FileStore/MariaDB and the
  caps (20×≤64KB) bound the size. Revisit if drafts outgrow config.
- Approval code handed to the model: rejected in design v2.3; approval is
  a dashboard POST bound to digest + revision, nothing model-held.
- Applying on propose with undo: rejected; preview-then-approve is the
  product boundary.

## Consequences

- A user theme can now be active in production once an admin applies it;
  deploy of this slice still needs Rizky's approval per instance.
- Slice 4 MCP stdio gets `propose_theme` only, writing through
  `proposeDraft`; it must not gain apply/rollback tools.
- Draft expiry/retention beyond the 20-cap is deferred; delete is manual.
