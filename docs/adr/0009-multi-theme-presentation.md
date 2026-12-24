# ADR-0009: Hybrid multi-theme presentation

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

[Arena B (ADR-0008)](0008-arena-b-ui.md) is the visual baseline. Other library communities want different looks and navigation arrangements without maintaining different products or compromising the public/staff boundary. Library profiles remain presets, not themes ([ADR-0002](0002-library-profiles-as-presets.md)).

## Decision

Use one server-side rendering path with shared components, semantic CSS tokens, theme-specific CSS overrides, and a closed set of layout variants. `src/themes/index.js` is a static allowlist of code-owned entries: stable ID, display name, description, layout variant, browser chrome color, tokens and overrides. Only **Rindang** (`rindang`, `topbar`) is registered today. **Lontar** (classic sidebar), **Teduh** (compact catalog) and **Senja** (editorial) are planned names, not available themes.

- Read the optional `config.theme` ID per installation from the existing config object, not from the library profile, account, URL or browser storage. Missing, empty, unknown or non-string values resolve to Rindang without rewriting config. Old backups without `theme` keep working. The installer uses the default; login, public and staff views use the installation setting. PR1 does not add a picker, config write path or migration. A future settings write must reject unregistered IDs and resetting the library profile must not change the theme.
- Resolve before rendering. Only registered metadata may set `data-theme` or `meta[name=theme-color]`, and only trusted module CSS goes into the inline stylesheet. Compose base → theme tokens → shared components → shared and selected layout → responsive → active theme overrides → print/accessibility. Do not send other themes' CSS or introduce external assets; budget at most 25 KB of uncompressed inline CSS per page.
- Keep browser dark mode independent: the existing browser-local `pk-theme` light/dark preference drives `data-color-mode`. Use a complete light token set and dark overrides for screen; printing uses the light palette regardless of browser preference.
- Themes change presentation only. Do not change routes, auth/session/CSRF, store/schema/backup contracts, profile or circulation behavior, permissions, or the data exposed to the public. Layout variants may rearrange the existing controls; they cannot select data or bypass escaping. Do not accept CSS/HTML/template overrides from config or backups.

## Alternatives rejected

- **Tokens only:** suitable for palette and typography, insufficient for substantive layout and component differences.
- **Full stylesheet per theme:** duplicates shared rules and increases responsive/accessibility drift.
- **Per-theme templates or app forks:** duplicate features and risk divergence of forms, escaping, auth and public data exposure.

## Verification and follow-up

Check unique IDs, required tokens, registered layouts, light/dark CSS, absence of external assets and unknown-ID fallback. Render public and staff fixtures for each registered theme; cover old config/backup, escaping, no public member identities/copy codes/loans, staff auth, actual stock totals and demo exclusion. Keep circulation and storage regression tests green. Compare Rindang against PR23 at desktop and mobile; for new themes verify 1440/768/375 px in light/dark and print contrast. Lontar and a sidebar variant are the next PR; the picker is a separate slice.
