# Architecture Decision Records

This directory records architectural decisions for PustakaKu. ADRs explain the context and trade-offs behind decisions that should remain understandable after the implementation changes.

## Process

1. Copy [`template.md`](template.md) to the next sequential `NNNN-short-title.md` file.
2. Use a status of **Proposed**, **Accepted**, **Superseded**, or **Deprecated**.
3. Describe the decision, alternatives, consequences, and verification or follow-up work.
4. Link superseding and superseded ADRs in both documents.
5. Commit the ADR in the same pull request as the architecture change.

Minor implementation details do not require an ADR. A decision does when it changes system boundaries, runtime or hosting strategy, storage model, security model, integration strategy, or another durable engineering constraint.

## Index

- [ADR-0001: Hono + Bun with a Hostinger-first deployment lane](0001-hono-bun-hostinger-first.md)
- [ADR-0002: Library profiles are presets, not separate products](0002-library-profiles-as-presets.md)
- [ADR-0003: Use SLiMS and INLISLite as domain references, not runtime dependencies](0003-slims-inlislite-reference.md)
- [ADR-0004: Administrative catalog import and explicit sample data](0004-book-import-and-sample-data.md)
- [ADR-0005: Lightweight GitHub Actions CI for Bun and Node compatibility](0005-github-actions-ci.md)
- [ADR-0006: Copy-specific scan circulation with explicit confirmation](0006-copy-specific-scan-circulation.md)
- [ADR-0007: One storage contract for SQLite and MariaDB](0007-dual-database-sqlite-mariadb.md)
- [ADR-0008: Arena B and a server-rendered public catalog](0008-arena-b-ui.md)
- [ADR-0009: Hybrid multi-theme presentation](0009-multi-theme-presentation.md)
- [ADR-0010: One origin guard for every POST](0010-post-csrf-guard.md)
- [ADR-0011: Code 128 print labels and member cards](0011-code128-print-labels.md)
- [ADR-0012: Theme package schema, validator, and renderer decoupling (MCP slice 1)](0012-theme-package-mcp-slice1.md)
- [ADR-0013: Theme preview renderer (MCP slice 2)](0013-theme-preview-renderer-mcp-slice2.md)
- [ADR-0014: Theme draft store and admin approval (MCP slice 3)](0014-theme-draft-approval-mcp-slice3.md)
- [ADR-0015: MCP stdio transport, propose-only (MCP slice 4)](0015-mcp-stdio-propose-only-slice4.md)
- [ADR-0016: MCP read tools, opt-in scopes (MCP slice 5)](0016-mcp-read-tools-slice5.md)
- [ADR-0017: MCP circulation write, idempotent desk tools (MCP slice 6)](0017-mcp-circulation-write-slice6.md)
- [ADR-0018: Simple copy status and shelf](0018-simple-copy-status.md)
- [ADR-0019: Hosted runtime and a portable Node release](0019-hosted-runtime.md)
- [ADR-0020: Protect concurrent book edits](0020-book-edits.md)
- [ADR-0021: Page the catalog and print searchable batches](0021-catalog-print.md)
- [ADR-0022: Staff backup and recovery](0022-recovery.md)
- [ADR-0023: Import existing physical labels](0023-item-import.md)
