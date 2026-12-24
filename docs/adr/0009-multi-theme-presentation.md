# ADR-0009: Hybrid multi-theme presentation

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

Lontar and Arunika started as distinct layouts inspired by the first PustakaKu and Arena designs. Rizky approved Direction A (Editorial Klasik) as the new default on 2026-12-24. Arena B ([ADR-0008](0008-arena-b-ui.md)) is historical and is not selectable. Library profiles remain presets, not themes ([ADR-0002](0002-library-profiles-as-presets.md)).

## Decision

`src/themes/index.js` is a closed, code-owned registry with three themes:

- **Editorial Klasik** (`editorial`, default): cream-paper palette, Georgia display type, public masthead, and a split hero with featured-title spines, real availability and optional opening hours. A ruled statistics row precedes the featured cards; empty collections keep the search and show unlettered spines. The staff layout uses the existing topbar variant.
- **Lontar** (`lontar`), inspired by the original UI at `fd5ddea`: desktop sidebar, warm brown and cream palette, serif headings, left-bordered book rows. Its landing page puts the bookshelf hero and classic search first, featured collection second, and a double-bordered statistics strip before visit information.
- **Arunika** (`arunika`), inspired by Arena round 1 A, with `357b0f3` as a reference: desktop topbar, modern sans-serif type, floating books in a dark split hero, pill search, overlapping statistics and a rounded book grid.

On mobile, Editorial Klasik keeps its public navigation visible; Lontar and Arunika put theirs behind a hamburger. All three themes use a hamburger for staff navigation and keep staff sign-out visible.

Theme resolution order on install, upgrade, and restore:

1. The installer writes `config.theme = 'editorial'` for a new installation.
2. An existing installation or restored backup with a registered ID uses that exact ID. In particular, `lontar` and `arunika` take precedence over the new default and are not migrated.
3. A missing, obsolete (including Rindang), or malformed ID displays Editorial Klasik as a read-only fallback; rendering never rewrites `config.theme`.

The staff-only **Pengaturan → Tema Tampilan** picker lists Editorial Klasik, Lontar, and Arunika, with only the resolved theme selected. Its explicit save (`POST /pengaturan/tema`) accepts exactly one registered ID and updates only `config.theme`. Old installs and backups need no migration. Theme selection is independent of the existing browser-local `pk-theme` light/dark preference.

Each theme has its own landing partial. Catalog data, filters and ordering, statistic calculations, access rules, routes and primitives (forms, book cards, navigation) are shared. Only registered metadata reaches `data-theme` and `theme-color`; no template, class name or CSS is read from config. Inline CSS contains only the active token/layout/override bundle and shared styles (at most 25 KB); there are no external theme assets. Print always uses the light palette.

## Staff sign-out

Staff headers include a POST-only **Keluar dari semua perangkat** form. A valid `POST /logout` rotates a random installation-wide `config.sessionEpoch` in the existing config transaction, expires the session cookie and redirects to `/login?keluar=1`. GET does not mutate state; missing or stale cookies do not rotate the epoch. Existing installs retain legacy cookies until their first rotation. The generation fence makes concurrent logout requests revalidate their sessions before retrying. The epoch is internal, omitted from backups, and never rolled back by restore; a restore that changes the installation signing secret also rotates the epoch. No schema or backup migration is required.

Authenticated mutations capture the config generation and the epoch from the same snapshot used to check the session, before reading the body. The store checks them within the serialized write; MySQL uses the same config row lock as logout across workers. A write that commits ahead of logout stands, but a pending write with the old fence returns 409. Circulation previews are also bound to the session epoch, so signing in again requires a fresh preview.

## Alternatives rejected

- Palette-only switching cannot express distinct compositions, navigation, and catalogue treatments.
- Full per-theme applications would duplicate access checks, data handling and routes. Full stylesheet copies would make accessibility and responsive behavior harder to maintain.
- Clearing only the browser cookie would leave a saved session valid. Per-device revocation would require server-side session records, beyond this change.

## Verification

Contract tests cover all three themes, CSS size and isolation, installer default and fallbacks, landing markers and order, catalog filters/sort/availability, real stats and demo exclusion, and staff/public separation. Exercise settings persistence and sign-out across themes. Check Editorial Klasik landing, catalog, login, and dashboard on desktop and mobile with populated and empty fixtures, plus dark mode and report printing.
