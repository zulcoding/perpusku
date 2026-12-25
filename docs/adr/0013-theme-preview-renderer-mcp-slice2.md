# ADR-0013: Theme preview renderer (MCP slice 2)

- **Status:** Accepted
- **Date:** 2026-12-25
- **Deciders:** Rizky, B-bot

## Context

Design v2.3 §6 slice 2: fixture render + headless screenshots
desktop/mobile/dark, and an admin side-by-side preview on real data. Slice 1
(ADR-0012) made rendering package-driven, but only for the three registered
built-ins: `resolveTheme` resolved config ids against the registry and the
CSS bundle cache was keyed by registered theme object. A not-yet-installed
package could not render at all, which is exactly what preview needs.

## Decision

- `src/themes/preview.js` renders landing/katalog/login for any package that
  passes `validateThemePackage`, through the same surface code as an
  installed theme. Invalid package/surface/mode returns errors and never
  half-renders. Output is capped at 512 KB. Fixture mode uses sample data
  only (no production session, fixture-only id key); the admin preview
  passes the installation's real cfg/items and is the approval surface.
- Ephemeral theme: `ephemeralTheme(pkg)` builds a registry-shaped entry
  (layout from the nav variant enum, empty overrides — a package can never
  carry raw CSS). `resolveTheme` passes an ephemeral object through;
  installation config remains an id string resolved against built-ins, so
  stored config can never inject a package.
- One CSS bundle builder (`cssForTheme`) serves registered and ephemeral
  themes; registered bundles stay cached, ephemeral bundles are built per
  render (bounded package, no unbounded cache).
- Built-in validation in preview is by package object identity, not id: a
  user package claiming a built-in id still fails `reserved_id`.
- Admin UI: `GET /pengaturan/pratinjau-tema` (guarded) shows active vs
  candidate built-in side by side in same-origin iframes;
  `/render` is guarded, `no-store`, `X-Frame-Options: SAMEORIGIN`, and
  renders real data without applying anything. Draft packages replace the
  built-in candidate in slice 3; MCP `preview_theme` wraps this core in
  slice 4.
- `scripts/theme-preview.js` exports fixture HTML per theme/surface/mode and,
  when `CHROME_BIN` is set, headless desktop (1280) + mobile (375)
  screenshots. No browser dependency is added to the app or CI.

## Consequences

- Preview fidelity is honest: fixture screenshots prove layout/contrast on
  sample data; the admin side-by-side proves it on the real collection.
- Deploy/publish/MCP exposure remain separate Rizky gates; this slice adds
  no storage, no migration, and no mutation path.
