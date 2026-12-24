import { arunika } from './arunika.js';
import { editorial } from './editorial.js';
import { lontar } from './lontar.js';

export const DEFAULT_THEME = editorial;
export const THEMES = Object.freeze([editorial, lontar, arunika]);

// Installation config (including restored backups) is data, never a CSS/HTML source.
export function resolveTheme(id) {
  return THEMES.find(theme => theme.id === id) ?? DEFAULT_THEME;
}
