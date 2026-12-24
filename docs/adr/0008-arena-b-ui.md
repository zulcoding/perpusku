# ADR-0008: Arena B and a server-rendered public catalog

- **Status:** Accepted
- **Date:** 2026-12-24
- **Deciders:** Rizky and project maintainers
- **Amends:** [ADR-0006](0006-copy-specific-scan-circulation.md) for public catalog visibility, installer demo checkout eligibility, and reporting

Rizky chose Arena round 4 option B. Implement its cream/deep-green direction in Hono templates with system fonts and inline icons, not the prototype’s demo auth, fake stats, or external assets. Keep the app usable without third-party requests and avoid a frontend build or hosting dependency.

Expose bibliographic metadata, aggregate stock/member counts, and title-level availability on the signed-out landing and `/katalog`. Search and filters use server-rendered GET requests. Keep copy codes, individual member and loan details, write actions, and reports staff-only. Compute public availability from the same storage snapshot as catalog records. The data model has no acquisition timestamps, so the latest sort uses publication year, with unknown years last. There is no fine data or policy: reports show recorded transactions, not estimated fines or invented metrics.

The installer stores its example as `kind: demo`. The exact legacy `book` title/author pair (`Contoh Buku Demo` / `Tim Perpustakaan`) gets the same treatment: it is labeled as an example in staff Koleksi, not shown or counted in the public catalog or landing, not counted in staff Total Koleksi, and not eligible for new loans. Existing legacy loans remain returnable and stay in circulation history. Catalog search ignores hyphens and spaces when matching an ISBN, without changing title or author matching. Printed circulation reports include the configured library name.

Keep the existing session, installer locking, profile/reset rules and scan-preview-confirm writes. This decision adds no dependencies, schema changes or write routes. Verify with route tests covering visibility, filtering, real totals, and the existing circulation flow, plus a local desktop/mobile render check.
