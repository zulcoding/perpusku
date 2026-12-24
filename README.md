# Library spike — Hono + Bun (Hostinger-first)
Local prototype only; real-host proof pending Rizky Hostinger Free account.
Primary lane per Rizky 2026-12-23 00:01 WIB; Laravel lane is fallback reference.
Run: `bun install && bun src/server.js` or Node exit `node src/server.js`.
Env: `PORT`, optional `HOST` bind address, `DATABASE_URL` (MySQL; absent = file-store simulation in `DATA_DIR`), `BOOTSTRAP_SECRET` (one-time installer code), `PUBLIC_ORIGIN` (exact public origin for POST validation when it differs from the app's request URL).
Features: 3-step installer wizard (library name, address, opening hours, phone, email,
profile pemda/school/small, and admin), install lock, login, demo record, JSON backup/restore.
“Isi data contoh” only prefills the form; it never bypasses account validation, bootstrap secret,
or the atomic install lock. After installation, `/` shows the public library landing page;
login returns to `/` as the admin dashboard.

The installed library type is read-only in the top bar and ordinary settings. Sending a
different type to ordinary settings returns HTTP 409 without saving any fields. To change
it, use **Pengaturan → Reset Jenis Perpustakaan**, choose a new type, enter the signed-in
admin’s current password, and confirm. Reset changes only the type; catalog records, members,
loan history, admin accounts, and other settings are preserved. JSON backups include the type
and can only be restored into an installation with the same type. A different type returns
HTTP 409 without changing any data. A successful restore or reset rejects settings saves that
began earlier but have not yet written.

Authenticated admins can import up to 5,000 books (2 MB) from CSV or JSON using fields
`judul,pengarang,penerbit,tahun,isbn,klasifikasi,eksemplar`. Imports run in 100-row chunks,
validate each row, skip duplicates, and report inserted/skipped/error totals. **Keluar dari semua perangkat**
revokes every staff session and stops pending writes. If it interrupts an import, HTTP 409 reports
how many rows were already saved and how many valid rows were not processed. A 20-title Indonesian
sample set is available from **Koleksi**. Imported metadata is searchable and included in backups.
No Bun-only APIs in core.
Test: `bun test`. Distribution: `scripts/make-dist.sh` (source+lockfile zip for hPanel; deps installed by host build).
Architecture decisions are documented in [`docs/adr/`](docs/adr/). Every PR that makes or changes an architecture decision must add or update the relevant ADR in the same PR; see [`CONTRIBUTING.md`](CONTRIBUTING.md).
UI: [Editorial Klasik by default; Lontar and Arunika remain selectable](docs/adr/0009-multi-theme-presentation.md) — server-rendered, with no external assets. The landing shows real collection totals and visiting information. Guests can search `/katalog` by keyword, kind, category (classification), and availability, and sort by title or publication year. Copy codes, member identities, circulation, catalog editing, reports, and settings require staff login. Reports summarize recorded circulation; no fines are tracked.

## POST requests from browsers and API clients

All POSTs, including login and installation, are checked before the route runs. If `Sec-Fetch-Site`
is present it must be `same-origin`; if `Origin` is present it must exactly match the app's origin
(scheme, host and port). Sibling subdomains are not trusted. A proxy that changes the request scheme
or host must set `PUBLIC_ORIGIN` to the browser-facing origin, e.g. `https://library.example.org`
(no path or trailing slash), and pass `Origin` and `Sec-Fetch-Site` through unchanged.

With neither browser header, a POST must explicitly send `X-Pustakaku-Client: 1`
(e.g. `curl -H 'X-Pustakaku-Client: 1'`). A session cookie alone is not enough. This header is not a
credential and never overrides a conflicting browser header; existing session, bootstrap, password,
and circulation-token checks still apply where required. Do not enable credentialed cross-origin
CORS for this header. See [ADR-0010](docs/adr/0010-post-csrf-guard.md).

## Try circulation

1. In **Anggota**, add a real name and a unique card code, e.g. `AG-001`.
2. In **Koleksi**, use an imported book (or explicitly seed sample books), open **Kode eksemplar**, and copy the code for the physical copy. ISBN works only for an unambiguous one-copy title.
3. In **Peminjaman → Peminjaman Baru**, type or scan the member card, then the copy code. Check the preview before confirming. For **Pengembalian**, scan the book or choose **Kembalikan** on the active loan, then check and confirm the displayed loan. A keyboard-wedge scanner can send Enter; no camera or special driver is required.

Loans are due after 14 days; dates are shown in WIB. Returns release the copy and keep its history. Back up before changing stores: the JSON backup now includes members and loans, and restoring a legacy backup replaces circulation data with empty lists. Use one process with FileStore; use the MySQL-backed store for concurrent server instances.

For the optional SQL integration test, set `CIRCULATION_TEST_MYSQL_URL` to a dedicated, empty, disposable MySQL/MariaDB database before `bun test`. The test creates and removes app tables there.

## Screenshots

Landing, dashboard, and circulation screenshots are pending deployment.

## Logo and GitHub Pages

![PustakaKu logo](docs/assets/logo.svg)

GitHub Pages source is prepared in [`docs/index.html`](docs/index.html), but Pages has not been activated. The file is a static project introduction, not a hosted app demo. Activation is up to Rizky.
