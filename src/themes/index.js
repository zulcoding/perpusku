import { arunika } from './arunika.js';
import { lontar } from './lontar.js';

export const DEFAULT_THEME = lontar;
export const THEMES = Object.freeze([lontar, arunika]);

// Installation config (including restored backups) is data, never a CSS/HTML source.
export function resolveTheme(id) {
  return THEMES.find(theme => theme.id === id) ?? DEFAULT_THEME;
}
