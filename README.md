# Library spike — Hono + Bun (Hostinger-first)
Local prototype only; real-host proof pending Rizky Hostinger Free account.
Primary lane per Rizky 2026-12-23 00:01 WIB; Laravel lane is fallback reference.
Run: `bun install && bun src/server.js` or Node exit `node src/server.js`.
Env: `PORT`, `DATABASE_URL` (MySQL; absent = file-store simulation in `DATA_DIR`), `BOOTSTRAP_SECRET` (one-time installer code).
Features: installer wizard (library name, profile pemda/school/small, admin), install lock,
login, demo record, JSON backup/restore. No Bun-only APIs in core.
Test: `bun test`. Distribution: `scripts/make-dist.sh` (source+lockfile zip for hPanel; deps installed by host build).
UI: PustakaKu design (Arena Option A, muse-ember-max, voted by Rizky 2026-12-23) — sidebar Dashboard/Sirkulasi/Katalog & OPAC/Anggota/Laporan/Pengaturan, profile switcher Pemda/Sekolah/Kecil, dark black/grey + light muted cream/brown, mobile bottom-nav, 3-step installer wizard. Circulation/member/report data is labeled demo until backend lands; catalog records + backup are real.
