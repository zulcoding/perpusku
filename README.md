# Perpusku

A small, server-rendered library system for Indonesian schools, village libraries and reading rooms. The Indonesian interface uses the name **PustakaKu**. Visitors search the catalog and see availability and shelf locations. Staff manage titles, individual copies, cards, loans, returns, labels, reports and backups.

**[Panduan pemasangan di Hostinger dan hosting Node.js lainnya](docs/PANDUAN-HOSTING.md)** · [Compatibility](docs/COMPATIBILITY.md) · [Architecture](docs/adr/README.md)

## Deploy a Node release

Use the verified `perpusku-0.2.0-node.zip` from the release build. If downloading the GitHub Actions artifact, unpack its outer archive first. Upload the application ZIP to a Node.js web application host and select Node 24. Start with `npm start` or `node server.cjs`. No dependency installation, Bun, frontend build or shell access is needed on the server.

| Setting | Hosted use |
|---|---|
| `DATABASE_URL` | Required. A dedicated `mysql://user:password@host:3306/database` URL. MariaDB 10.11 is the primary tested engine. |
| `PUBLIC_ORIGIN` | Required. Exact external HTTPS origin such as `https://library.example.org`, with no path or trailing slash. |
| `BOOTSTRAP_SECRET` | A random installer code of 16 or more characters on first setup. Remove it from the panel after installation and restart. |
| `HOST`, `PORT` | Set by the host. Defaults are `0.0.0.0` and `3000`. |

Migrations run before the server listens. Visit `/health` and then `/install`. Set up the library, sign in at `/login` and verify storage in **Pengaturan**. Confirm a test checkout survives a fresh deployment before entering real data. Hosted sessions expire after 12 hours. Global logout invalidates pending writes. Keep database and JSON backups outside the release directory.

**Upgrading** · Save an external database snapshot and a full application backup first. Stop writes, deploy the new version against the same database, verify the catalog and a known loan, then reopen circulation. For rollback restore the matching code and database snapshot together. SQL migration 3 adds original copy labels. An old writer cannot preserve these labels. Existing JSON demo installations should export a backup and recover it on a freshly installed database with the same library type.

## Develop and verify

Use Bun 1.5.0, Node 22 or 24, and the ZIP tools. Only the explicit demo command enables local JSON storage in `DATA_DIR` (default `./data`). The demo binds to `127.0.0.1` and refuses a configured database or production NODE_ENV. Use fictional data.

```sh
bun install --frozen-lockfile
bun run demo
```

For the hosted configuration from source, supply the settings above and use `npm start` or `bun run start:bun`. To build the Node release locally, run `bun run release`. The output ZIP and SHA-256 checksum are in `dist/`.

Run `bun test` for local tests. For the full database suite set `TEST_MARIADB_URL` to a **dedicated empty disposable database**. The SQL tests create and remove tables. Run `bun scripts/check-mariadb.js`, `bun test`, then `node scripts/check-release.js` with the built ZIP. The final command leaves synthetic data in the test database and verifies two independent extractions, checkout, return and staff recovery. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Import and print

Download a template in **Koleksi → Impor Buku CSV / JSON**. The limit is 5,000 data rows and 2 MiB per file.

- **One row per title** uses `judul,pengarang,penerbit,tahun,isbn,klasifikasi,rak,eksemplar`. The app commits groups of 100 valid rows, skips duplicates and reports validation errors. An interrupted import reports committed and unprocessed rows.
- **One row per physical copy** uses `kode_eksemplar` in place of the quantity. Use text codes and consistent metadata for all copies of a new title. The app validates the whole file before committing. Conflicting codes or existing titles with different labels cancel that batch. See [item import rules](docs/adr/0023-item-import.md).
- The templates are Perpusku formats. Map existing data to these columns before import. Native SLiMS and INLISLite files have not been certified.
- The catalog shows 36 titles per page. Label and member card sheets show up to 60 items per page, with search and single reprints. A local demo can add 20 Indonesian sample titles.

## Backups and library profile

Use **Pengaturan → Cadangkan dan Pulihkan** for the dated JSON download and the recovery preview. These files include private member and account data. Save them securely. The 10 MiB browser recovery limit also applies to JSON API uploads. Use provider snapshots for larger libraries. The preview and download proofs last 15 minutes. Confirm the saved file, the replacement, and the current administrator password. Restoring a legacy file without members and loans clears both lists and requires an extra confirmation.

The authenticated JSON endpoints remain `GET /api/backup` and `POST /api/restore`. API clients must manage their own snapshot and approval. In production, legacy payloads require an envelope with `data` and `confirmLegacy: true`. Successful production recovery signs staff out. Log back in using the restored credentials.

The installed library type is read-only in the top bar and ordinary settings. Sending a
different type to ordinary settings returns HTTP 409 without saving any fields. To change
it, use **Pengaturan → Reset Jenis Perpustakaan**, choose a new type, enter the signed-in
admin’s current password, and confirm. Reset changes only the type. Catalog records, members,
loan history, admin accounts, and other settings are preserved. JSON backups include the type
and can only be restored into an installation with the same type. A different type returns
HTTP 409 without changing any data. A successful restore or reset rejects settings saves that
began earlier but have not yet written.

## POST requests from browsers and API clients

All POSTs, including login and installation, are checked before the route runs. If `Sec-Fetch-Site`
is present it must be `same-origin`. If `Origin` is present it must exactly match the app's origin
(scheme, host and port). Sibling subdomains are not trusted. A proxy that changes the request scheme
or host must set `PUBLIC_ORIGIN` to the browser-facing origin, e.g. `https://library.example.org`
(no path or trailing slash), and pass `Origin` and `Sec-Fetch-Site` through unchanged.

With neither browser header, a POST must explicitly send `X-Pustakaku-Client: 1`
(e.g. `curl -H 'X-Pustakaku-Client: 1'`). A session cookie alone is not enough. This header is not a
credential and never overrides a conflicting browser header. Existing session, bootstrap, password,
and circulation-token checks still apply where required. Do not enable credentialed cross-origin
CORS for this header. See [ADR-0010](docs/adr/0010-post-csrf-guard.md).

## Try circulation

1. In **Anggota**, add a test name and a unique card code, e.g. `AG-001`.
2. In **Koleksi**, use an imported book (or seed sample books in a local demo), open **Kode eksemplar**, and copy the code for the physical copy. ISBN works only for an unambiguous one-copy title.
3. In **Peminjaman → Peminjaman Baru**, type or scan the member card, then the copy code. Check the preview before confirming. For **Pengembalian**, scan the book or choose **Kembalikan** on the active loan, then check and confirm the displayed loan. A keyboard-wedge scanner can send Enter; no camera or special driver is required.

Loans are due after 14 days. Dates are shown in WIB. Returns release the copy and keep its history.
