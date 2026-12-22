# Library spike — Hono + Bun (Hostinger-first)
Local prototype only; real-host proof pending Rizky Hostinger Free account.
Primary lane per Rizky 2026-12-23 00:01 WIB; Laravel lane is fallback reference.
Run: `bun install && bun src/server.js` or Node exit `node src/server.js`.
Env: `PORT`, `DATABASE_URL` (MySQL; absent = file-store simulation in `DATA_DIR`), `BOOTSTRAP_SECRET` (one-time installer code).
Features: installer wizard (library name, profile pemda/school/small, admin), install lock,
login, demo record, JSON backup/restore. No Bun-only APIs in core.
Test: `bun test`. Distribution: `scripts/make-dist.sh` (source+lockfile zip for hPanel; deps installed by host build).
