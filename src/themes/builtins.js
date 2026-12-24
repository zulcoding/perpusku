// Built-in themes expressed in the same package schema user themes use
// (ADR-0012 dogfood). Token values mirror the palettes in editorial.js,
// lontar.js and arunika.js; where a dark palette inherits a light value in
// CSS today (brand/onBrand/brandSoft/hero), the inherited value is written
// explicitly because the schema requires every key in both modes.

export const editorialPackage = Object.freeze({
  schema: 'perpusku-theme/1',
  id: 'editorial',
  name: 'Editorial Klasik',
  version: '1.0.0',
  author: 'PerpusKu',
  description: 'Krem kertas, tipografi serif, dan rak buku yang menampilkan koleksi perpustakaan.',
  tokens: {
    light: {
      bg: '#f7f1e5', surface: '#fffdf7', ink: '#241a12', muted: '#74614e', border: '#e4d6bf',
      brand: '#92541e', onBrand: '#fff7ea', brandSoft: '#f7e6d2', accent: '#92541e',
      hero: '#4a2f18', onHero: '#fff7ea',
    },
    dark: {
      bg: '#221a14', surface: '#2d221a', ink: '#fbf0df', muted: '#cfb79e', border: '#5f4936',
      brand: '#f2bf89', onBrand: '#2b1a0f', brandSoft: '#4c2d1a', accent: '#edb579',
      hero: '#4a2f18', onHero: '#fff7ea',
    },
    typography: { display: 'serif', body: 'sans', scale: 'regular', headingWeight: 800 },
    shape: { radius: 10, cardRadius: 14, button: 'rounded', shadow: 'soft', density: 'regular' },
  },
  blocks: {
    nav: { variant: 'topbar' },
    hero: { variant: 'editorial', art: 'books-shelf', align: 'left', search: 'box' },
    stats: { variant: 'cards' },
    featured: { variant: 'grid', count: 6 },
    visit: { variant: 'card' },
  },
  order: ['hero', 'stats', 'featured', 'visit'],
  components: { bookCard: 'row', badge: 'soft', tabs: 'pill' },
});

export const lontarPackage = Object.freeze({
  schema: 'perpusku-theme/1',
  id: 'lontar',
  name: 'Lontar',
  version: '1.0.0',
  author: 'PerpusKu',
  description: 'Versi Pertama · sidebar klasik, judul serif, dan koleksi berbentuk daftar.',
  tokens: {
    light: {
      bg: '#f5f2ed', surface: '#fffbf3', ink: '#1c1917', muted: '#6e5b49', border: '#ded0bc',
      brand: '#7c5e43', onBrand: '#fff8ee', brandSoft: '#f3e1cb', accent: '#8b5e31',
      hero: '#5d3a26', onHero: '#fff8ee',
    },
    dark: {
      bg: '#211b16', surface: '#2e251d', ink: '#f8eee1', muted: '#c7b39e', border: '#624e39',
      brand: '#7c5e43', onBrand: '#fff8ee', brandSoft: '#f3e1cb', accent: '#e8c87a',
      hero: '#5d3a26', onHero: '#fff8ee',
    },
    typography: { display: 'serif', body: 'sans', scale: 'regular', headingWeight: 700 },
    shape: { radius: 5, cardRadius: 8, button: 'square', shadow: 'none', density: 'compact' },
  },
  blocks: {
    nav: { variant: 'sidebar' },
    hero: { variant: 'shelf', art: 'books-shelf', align: 'left', search: 'box' },
    stats: { variant: 'strip' },
    featured: { variant: 'list', count: 6 },
    visit: { variant: 'strip' },
  },
  // Lontar landing renders featured before the stats strip today.
  order: ['hero', 'featured', 'stats', 'visit'],
  components: { bookCard: 'row', badge: 'outline', tabs: 'underline' },
});

export const arunikaPackage = Object.freeze({
  schema: 'perpusku-theme/1',
  id: 'arunika',
  name: 'Arunika',
  version: '1.0.0',
  author: 'PerpusKu',
  description: 'Arena Pertama · navigasi atas, kartu membulat, dan ilustrasi buku melayang.',
  tokens: {
    light: {
      bg: '#f5f2ed', surface: '#fffdf8', ink: '#1c1917', muted: '#6b6257', border: '#e3dacd',
      brand: '#7c5e43', onBrand: '#fff8ee', brandSoft: '#eee1d4', accent: '#8b653f',
      hero: '#2e2a26', onHero: '#fff8ee',
    },
    dark: {
      bg: '#191715', surface: '#24211e', ink: '#f8f1e7', muted: '#c8b9a7', border: '#51463a',
      brand: '#7c5e43', onBrand: '#fff8ee', brandSoft: '#eee1d4', accent: '#e8c87a',
      hero: '#2e2a26', onHero: '#fff8ee',
    },
    typography: { display: 'sans', body: 'sans', scale: 'regular', headingWeight: 800 },
    shape: { radius: 20, cardRadius: 25, button: 'pill', shadow: 'soft', density: 'regular' },
  },
  blocks: {
    nav: { variant: 'topbar' },
    hero: { variant: 'floating-books', art: 'books-floating', align: 'left', search: 'pill' },
    stats: { variant: 'overlap' },
    featured: { variant: 'grid', count: 6 },
    visit: { variant: 'card' },
  },
  order: ['hero', 'stats', 'featured', 'visit'],
  components: { bookCard: 'card', badge: 'soft', tabs: 'pill' },
});

export const BUILTIN_PACKAGES = Object.freeze([editorialPackage, lontarPackage, arunikaPackage]);

export function resolveThemePackage(id) {
  return BUILTIN_PACKAGES.find(pkg => pkg.id === id) ?? editorialPackage;
}
