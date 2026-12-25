import { arunika } from './arunika.js';
import { editorial } from './editorial.js';
import { lontar } from './lontar.js';
import { validateThemePackage } from './package.js';
import { activeCustomPackage } from './drafts.js';

export const DEFAULT_THEME = editorial;
export const THEMES = Object.freeze([editorial, lontar, arunika]);

// Built-ins go through the same validator as model-proposed packages
// (ADR-0012 dogfood). A broken built-in fails at startup, never half-renders.
for (const theme of THEMES) {
  const { ok, errors } = validateThemePackage(theme.package, { builtin: true });
  if (!ok) throw new Error(`built-in theme ${theme.id} invalid: ${JSON.stringify(errors)}`);
  if (theme.package.id !== theme.id || theme.package.blocks.nav.variant !== theme.layout) {
    throw new Error(`built-in theme ${theme.id} package/registry mismatch`);
  }
}

// Installation config (including restored backups) is data, never a CSS/HTML source.
// Only objects minted by ephemeralTheme() below are trusted as themes. A
// plain object from restored config/backup JSON is never in this set, so it
// can never reach shell/CSS interpolation (Mia PR#34 P1 stored XSS).
const ephemeralThemes = new WeakSet();

export function resolveTheme(id) {
  if (id && typeof id === 'object' && ephemeralThemes.has(id)) return id;
  return THEMES.find(theme => theme.id === id) ?? DEFAULT_THEME;
}

// Ephemeral registry entry for a validated package that is not installed.
// Callers must validate first (preview.js does); overrides stay empty because
// a package can never carry raw CSS (ADR-0012).
export function ephemeralTheme(pkg) {
  const theme = Object.freeze({
    id: pkg.id, name: pkg.name, description: pkg.description,
    layout: pkg.blocks.nav.variant, themeColor: pkg.tokens.light.hero,
    overrides: '', package: pkg,
  });
  ephemeralThemes.add(theme);
  return theme;
}

// Rendering decisions read the package, not the theme identity: a user theme
// with the same block variants renders through the same paths as a built-in.
export const heroVariant = theme => theme.package.blocks.hero.variant;

// Slice 3: the theme an installation config actually renders. A custom
// package only counts when it re-validates and digest-matches right now
// (activeCustomPackage); a tampered/restored config falls back to the
// built-in named by cfg.theme, never to raw stored data.
export function themeForConfig(cfg) {
  const pkg = activeCustomPackage(cfg ?? {});
  return pkg ? ephemeralTheme(pkg) : resolveTheme(cfg?.theme);
}

// Mint a validated custom theme into a cfg copy so every existing
// cfg.theme render path (shell/landing/katalog/login/layout) uses it
// unchanged. Built-ins stay as their id string: resolveTheme deliberately
// distrusts plain theme objects, and built-in overrides must not be lost
// through the ephemeral (override-free) wrapper.
export function withConfigTheme(cfg) {
  const pkg = activeCustomPackage(cfg ?? {});
  return pkg ? { ...cfg, theme: ephemeralTheme(pkg) } : cfg;
}
