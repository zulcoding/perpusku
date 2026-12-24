const BRAND = '#7c5e43';

const themePackage = {
  schema: 'perpusku-theme/1', id: 'lontar', name: 'Lontar', version: '1.0.0',
  author: 'PustakaKu', description: 'Versi Pertama · sidebar klasik, judul serif, dan koleksi berbentuk daftar.',
  tokens: {
    light: { bg: '#f5f2ed', surface: '#fffbf3', ink: '#1c1917', muted: '#6e5b49', border: '#ded0bc', brand: '#7c5e43', onBrand: '#fff8ee', brandSoft: '#f3e1cb', accent: '#8b5e31', hero: '#5d3a26', onHero: '#fff8ee' },
    dark: { bg: '#211b16', surface: '#2e251d', ink: '#f8eee1', muted: '#c7b39e', border: '#624e39', brand: '#c9a06c', onBrand: '#2a1a0c', brandSoft: '#473425', accent: '#e8c87a', hero: '#382d24', onHero: '#f8eee1' },
    typography: { display: 'serif', body: 'sans', scale: 'regular', headingWeight: 700 },
    shape: { radius: 5, cardRadius: 8, button: 'rounded', shadow: 'none', density: 'regular' },
  },
  blocks: {
    nav: { variant: 'sidebar' },
    hero: { variant: 'shelf', art: 'books-shelf', align: 'left', search: 'box' },
    stats: { variant: 'strip' }, featured: { variant: 'list', count: 6 }, visit: { variant: 'card' },
  },
  order: ['hero', 'featured', 'stats', 'visit'],
  components: { bookCard: 'row', badge: 'soft', tabs: 'boxed' },
};

const overrides = `
h1,h2,h3,.brand,.stat .num,.theme-picker legend{font-family:var(--font-display);letter-spacing:normal}.brand{font-size:1.08rem}.brand small{font-family:var(--font-body)}.btn,button.primary,button.ghost,.logo-mark,.profile-option,.site-nav a:not(.btn){border-radius:var(--radius-sm)}.badge{border-radius:4px}
.site-nav a:not(.btn){border:1px solid var(--border)}.site-nav a:not(.btn)[aria-current]{border-left:3px solid var(--brand)}.site-nav .btn.primary[aria-current]{outline:2px solid var(--accent);outline-offset:2px}.topbar,.section-head{border-bottom:2px solid var(--rule);padding-bottom:.6rem}.section-head{align-items:baseline}
.lontar-hero{padding:clamp(1.05rem,4.3vw,2.75rem);background:var(--hero-bg);color:var(--on-hero);border:4px double var(--rule);border-radius:8px;margin-bottom:2rem}.lontar-hero h1{font-size:clamp(2.02rem,5vw,3.5rem);line-height:1.04;max-width:23ch;margin:.55rem 0 .8rem}.lontar-hero .eyebrow{color:var(--gold)}.hero-lead{max-width:49ch;color:var(--on-hero)}.shelf-art{margin-block:.85rem 1.05rem}.shelf-art svg{display:block;width:min(100%,32rem);height:auto}.hero-search button.primary{background:var(--brand);color:var(--on-brand)}.lontar-hero :focus-visible,.quick-banner :focus-visible{outline-color:var(--gold)}
.bookgrid{grid-template-columns:minmax(0,1fr);gap:.55rem}.book-card{border-left:5px solid var(--brand);box-shadow:none}.cover{height:50px;width:40px;border-radius:3px;background:#ede0cd;color:#593a1e}.cover.tone-1{background:#f0dca7;color:#634617}.cover.tone-2{background:#e5d6ca;color:#5e4737}.cover.tone-3{background:#f0d9d1;color:#713e2d}.book-title h3{font-size:1.13rem}.book-meta{padding-top:.45rem;margin-top:.4rem}
.stats-strip{border-block:4px double var(--rule);margin-block:1.8rem 2.1rem}.stats-strip .cards{margin:0;gap:0}.stats-strip .stat{align-items:center;justify-content:center;text-align:center;background:none;border:0;border-radius:0;box-shadow:none;flex-direction:column;gap:0}.stats-strip .stat-icon{display:none}.stats-strip .num{color:var(--accent-text)}.lontar-visit h3 .icon{color:var(--accent-text);margin-right:.25rem}
.login-wrap{max-width:52rem}.login-art{background:var(--hero-bg);color:var(--on-hero)}.login-art p,.login-art .brand small{color:var(--on-hero)}.login-art .logo-mark{background:var(--on-hero);color:var(--hero-bg)}.login-art{border-left:5px solid var(--rule)}
@media(min-width:35rem){.book-top{grid-area:title}.book-meta{grid-area:meta;padding-top:0;margin:0;border:0;justify-content:flex-end}.book-extra{grid-area:extra;margin:0}.copy-list{grid-area:copies}.book-card{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);grid-template-areas:'title meta' 'extra extra' 'copies copies';gap:.25rem .8rem;align-items:center;padding:.65rem .95rem}}
`;

export const lontar = Object.freeze({
  id: 'lontar',
  name: 'Lontar',
  description: 'Versi Pertama · sidebar klasik, judul serif, dan koleksi berbentuk daftar.',
  layout: 'sidebar',
  themeColor: BRAND,
  package: themePackage,
  overrides,
});
