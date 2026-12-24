# ADR-0009: Hybrid multi-theme presentation

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

Rizky chose the first PustakaKu design as the default and the first Arena design as the alternative. They offer distinct layouts without requiring separate applications. The later Arena B design ([ADR-0008](0008-arena-b-ui.md)) is historical and is not selectable. Library profiles remain presets, not themes ([ADR-0002](0002-library-profiles-as-presets.md)).

## Decision

`src/themes/index.js` is a closed, code-owned registry with exactly two themes:

- **Lontar** (`lontar`, default), inspired by the original UI at `fd5ddea`: desktop sidebar, warm brown and cream palette, serif headings, left-bordered book rows. Its landing page puts the bookshelf hero and classic search first, featured collection second, and a double-bordered statistics strip before visit information.
- **Arunika** (`arunika`), inspired by Arena round 1 A, with `357b0f3` as a reference: desktop topbar, modern sans-serif type, floating books in a dark split hero, pill search, overlapping statistics and a rounded book grid. Both layouts collapse to a mobile hamburger while keeping staff sign-out visible.

The installer writes `config.theme = 'lontar'`. The staff-only **Pengaturan → Tema Tampilan** form (`POST /pengaturan/tema`) accepts exactly one registered ID and updates only `config.theme`. Missing, obsolete (including Rindang), or malformed IDs resolve to Lontar without rewriting config. Old installs and backups need no migration. Theme selection is independent of the existing browser-local `pk-theme` light/dark preference.

Each theme has its own landing partial. Catalog data, filters and ordering, statistic calculations, access rules, routes and primitives (forms, book cards, navigation) are shared. Only registered metadata reaches `data-theme` and `theme-color`; no template, class name or CSS is read from config. Inline CSS contains only the active token/layout/override bundle and shared styles (at most 25 KB); there are no external theme assets. Print always uses the light palette.

## Staff sign-out

Staff headers include a POST-only **Keluar dari semua perangkat** form. A valid `POST /logout` rotates a random installation-wide `config.sessionEpoch` in the existing config transaction, expires the session cookie and redirects to `/login?keluar=1`. GET does not mutate state; missing or stale cookies do not rotate the epoch. Existing installs retain legacy cookies until their first rotation. The generation fence makes concurrent logout requests revalidate their sessions before retrying. The epoch is internal, omitted from backups, and never rolled back by restore; a restore that changes the installation signing secret also rotates the epoch. No schema or backup migration is required.

Authenticated mutations capture the config generation and the epoch from the same snapshot used to check the session, before reading the body. The store checks them within the serialized write; MySQL uses the same config row lock as logout across workers. A write that commits ahead of logout stands, but a pending write with the old fence returns 409. Circulation previews are also bound to the session epoch, so signing in again requires a fresh preview.

## Alternatives rejected

- Palette-only switching cannot express distinct compositions, navigation, and catalogue treatments.
- Full per-theme applications would duplicate access checks, data handling and routes. Full stylesheet copies would make accessibility and responsive behavior harder to maintain.
- Clearing only the browser cookie would leave a saved session valid. Per-device revocation would require server-side session records, beyond this change.

## Verification

Contract tests cover exactly two themes, CSS size and isolation, fallbacks, landing markers and order, catalog filters/sort/availability, real stats and demo exclusion, and staff/public separation. Exercise settings persistence and sign-out (including old cookie reuse) in both themes and check desktop/mobile landing, login and dashboard against the layout references.
