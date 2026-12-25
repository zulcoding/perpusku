# ADR-0017: MCP circulation write, idempotent desk tools (MCP slice 6)

- **Status:** Accepted
- **Date:** 2026-12-26
- **Deciders:** Rizky, B-bot

## Context

Design v2.3 §6 slice 6: circulation write. This is the first MCP surface
that mutates patron-facing state, so the write-safety rules of §5 apply
in full: least-privilege scope, dry-run, idempotency bound to payload,
desk lookup allowlist, no member export/delete/fine-waive tools.

## Decision

- New opt-in scope `circulation:write`, offered as a Pengaturan preset
  "Sirkulasi" (`catalog:read + circulation:write`). Existing tokens gain
  nothing; default pairing stays theme-only.
- Tools: `lookup_member` (code → code, name, active/overdue counts;
  nothing else), `checkout`, `checkin`. Copy identification accepts the
  scanned staff label code `<recordId>:<copyNumber>` as input, or the
  opaque public id from `search_catalog` plus optional copyNumber
  (first available copy inferred). Raw ids are accepted as desk input
  only; no tool output contains raw record ids or member names in
  loan projections (memberCode + title + copy + dates).
- Every non-dry-run write requires `idempotencyKey` (8–128 chars),
  scoped to the token actor and bound to a canonical payload digest:
  same key + same payload replays the stored result, same key +
  different payload is a 409 conflict. Results live in a bounded
  (100-entry) config ledger, omitted from backups and cleared on
  restore like tokens.
- Checkout loanId is deterministic from actor+key+digest, so replay or
  concurrent duplicate hits checkoutCopy's duplicate-loanId guard and
  returns the existing loan instead of creating a second one. Checkin
  replay resolves through the ledger; a fresh key on a returned copy
  errors. Circulation itself goes through the existing store
  checkout/checkin ports — same validation, revision fence, and
  MariaDB/FileStore behavior as the dashboard; no logic fork.
- `dryRun: true` validates member/copy/availability and previews the
  due date (LOAN_DAYS) without writing or consuming the key.
- Still never via MCP: delete member/book, waive fine, member bulk
  export, settings/type/DB/backup operations, theme apply.

## Consequences

- A desk model can run pinjam/kembali end-to-end with a circulation
  token; a stolen theme/catalog token cannot touch circulation.
- Ledger is replay protection, not an audit log; the loan rows
  themselves remain the record. Cap 1000 (checkin receipts retained longest) means very old keys can be
  reused after eviction — deterministic loanId still prevents a
  duplicate checkout loan for the same actor+key+payload.

## Amendment (Dot R1)

- The idempotency receipt is checked and recorded **inside the store
  transaction** with the loan mutation (FileStore mutate, MariaDB
  fencedWrite config-row lock), never as a separate swallowed write.
  Concurrent same-key/different-payload requests: exactly one mutates.
  Checkin replay resolves the original receipt even after the copy is
  re-loaned; it never returns or touches the new patron's loan. Ledger
  cap raised to 1000.
- Copy selectors are exclusive: scanned copyCode XOR public recordId,
  embedded copy number must agree with an explicit one; contradictions
  are rejected with no write.
- Checkin by recordId infers only a uniquely active copy; several
  active copies require copyNumber/scanned code.

## Amendment 2 (Dot R2)

- Checkin is bound to **loan identity**: `checkin {loanId}` only, no
  copy selectors. The desk obtains loanId from checkout, `lookup_member`
  (active loan list), or the new `lookup_copy` scan lookup. A replayed
  key whose receipt was evicted now hits "loan already returned" for
  that exact loan and can never return a later patron's loan of the
  same copy. Ledger retention (checkin longest, cap 1000) is only a
  replay-result convenience, not the safety mechanism.

## Amendment 3 (Mia delta3)

- Circulation writes re-authenticate **inside the store transaction**
  against locked config (same pattern as propose_theme): revoking a
  desk token mid-call stops its checkout/checkin, no loan mutation and
  no receipt. Contracts typedefs carry the receipt/outcome shape.
