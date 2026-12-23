# Library spike — Hono + Bun (Hostinger-first)
Local prototype only; real-host proof pending Rizky Hostinger Free account.
Primary lane per Rizky 2026-12-23 00:01 WIB; Laravel lane is fallback reference.
Run: `bun install && bun src/server.js` or Node exit `node src/server.js`.
Env: `PORT`, optional `HOST` bind address, `DATABASE_URL` (MySQL; absent = file-store simulation in `DATA_DIR`), `BOOTSTRAP_SECRET` (one-time installer code).
Features: 3-step installer wizard (library name, address, opening hours, phone, email,
profile pemda/school/small, and admin), install lock, login, demo record, JSON backup/restore.
“Isi data contoh” only prefills the form; it never bypasses account validation, bootstrap secret,
or the atomic install lock. After installation, `/` shows the public library landing page;
login returns to `/` as the admin dashboard.

The installed library type is read-only in the top bar and ordinary settings. Sending a
different type to ordinary settings returns HTTP 409 without saving any fields. To change
it, use **Pengaturan → Reset Jenis Perpustakaan**, choose a new type, enter the signed-in
admin’s current password, and confirm. Reset changes only the type; records, admin accounts,
and other settings are preserved. JSON backups include the type and can only be restored
into an installation with the same type. A different type returns HTTP 409 without changing
any data. A successful restore or reset rejects settings saves that began earlier but have
not yet written.

Authenticated admins can import up to 5,000 books (2 MB) from CSV or JSON using fields
`judul,pengarang,penerbit,tahun,isbn,klasifikasi,eksemplar`. Imports run in 100-row chunks,
validate each row, skip duplicates, and report inserted/skipped/error totals. A 20-title Indonesian
sample set is available from Katalog. Imported metadata is searchable and included in backups.
No Bun-only APIs in core.
Test: `bun test`. Distribution: `scripts/make-dist.sh` (source+lockfile zip for hPanel; deps installed by host build).
Architecture decisions are documented in [`docs/adr/`](docs/adr/). Every PR that makes or changes an architecture decision must add or update the relevant ADR in the same PR; see [`CONTRIBUTING.md`](CONTRIBUTING.md).
UI: PustakaKu design (Arena Option A, muse-ember-max, voted by Rizky 2026-12-23) — sidebar Dashboard/Sirkulasi/Katalog & OPAC/Anggota/Laporan/Pengaturan, dark black/grey + light muted cream/brown, mobile bottom-nav, 3-step installer wizard. Circulation/member/report data is labeled demo until backend lands; catalog records + backup are real.
