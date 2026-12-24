const BRAND = '#7c5e43';

const tokens = `
html[data-theme=lontar]{color-scheme:light;--bg:#f5f2ed;--surface:#fffbf3;--surface2:#f1e8d9;--text:#1c1917;--text2:#55463a;--muted:#6e5b49;--border:#ded0bc;--control-border:#8e7861;--accent:#8b5e31;--accent-soft:#eddfca;--accent-text:#614325;--brand:${BRAND};--on-brand:#fff8ee;--brand-muted:#f3e1cb;--danger:#952c25;--danger-soft:#f9e8e2;--warn:#754713;--warn-soft:#f6e9ce;--shadow:none;--radius:5px;
  --font-body:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--font-display:Georgia,"Times New Roman",serif;--font-mono:ui-monospace,monospace;--text-base:16px;--line-base:1.55;
  --space-xs:.5rem;--space-sm:.75rem;--space-md:1rem;--radius-sm:4px;--radius-lg:8px;--gold:#e8c87a;--hero-bg:#5d3a26;--rule:#b78d4e
}
@media screen{html[data-theme=lontar][data-color-mode=dark]{color-scheme:dark;--bg:#211b16;--surface:#2e251d;--surface2:#382d24;--text:#f8eee1;--text2:#e0d1bf;--muted:#c7b39e;--border:#624e39;--control-border:#9e856c;--accent:#e8c87a;--accent-soft:#473425;--accent-text:#f3d8a0;--danger:#ffc0b5;--danger-soft:#492d29;--warn:#ffdc9a;--warn-soft:#493924;--rule:#b58b54}}
`;

const overrides = `
h1,h2,h3,.brand,.stat .num,.theme-picker legend{font-family:var(--font-display);letter-spacing:normal}.brand{font-size:1.08rem}.brand small{font-family:var(--font-body)}.btn,button.primary,button.ghost,.logo-mark,.profile-option,.site-nav a:not(.btn){border-radius:var(--radius-sm)}.badge{border-radius:4px}
.site-nav a:not(.btn){border:1px solid var(--border)}.site-nav a:not(.btn)[aria-current]{border-left:3px solid var(--brand)}.site-nav .btn.primary[aria-current]{outline:2px solid var(--accent);outline-offset:2px}.topbar,.section-head{border-bottom:2px solid var(--rule);padding-bottom:.6rem}.section-head{align-items:baseline}
.lontar-hero{padding:clamp(1.05rem,4.3vw,2.75rem);background:var(--hero-bg);color:var(--on-brand);border:4px double var(--rule);border-radius:8px;margin-bottom:2rem}.lontar-hero h1{font-size:clamp(2.02rem,5vw,3.5rem);line-height:1.04;max-width:23ch;margin:.55rem 0 .8rem}.lontar-hero .eyebrow{color:var(--gold)}.hero-lead{max-width:49ch;color:var(--brand-muted)}.shelf-art{margin-block:.85rem 1.05rem}.shelf-art svg{display:block;width:min(100%,32rem);height:auto}.hero-search button.primary{background:var(--gold);color:#2a1a0c}.lontar-hero :focus-visible,.quick-banner :focus-visible{outline-color:var(--gold)}
.bookgrid{grid-template-columns:minmax(0,1fr);gap:.55rem}.book-card{border-left:5px solid var(--brand);box-shadow:none}.cover{height:50px;width:40px;border-radius:3px;background:#ede0cd;color:#593a1e}.cover.tone-1{background:#f0dca7;color:#634617}.cover.tone-2{background:#e5d6ca;color:#5e4737}.cover.tone-3{background:#f0d9d1;color:#713e2d}.book-title h3{font-size:1.13rem}.book-meta{padding-top:.45rem;margin-top:.4rem}
.stats-strip{border-block:4px double var(--rule);margin-block:1.8rem 2.1rem}.stats-strip .cards{margin:0;gap:0}.stats-strip .stat{align-items:center;justify-content:center;text-align:center;background:none;border:0;border-radius:0;box-shadow:none;flex-direction:column;gap:0}.stats-strip .stat-icon{display:none}.stats-strip .num{color:var(--accent-text)}.lontar-visit h3 .icon{color:var(--accent-text);margin-right:.25rem}
.login-wrap{max-width:52rem}.login-art{background:var(--hero-bg);border-left:5px solid var(--rule)}
@media(min-width:35rem){.book-top{grid-area:title}.book-meta{grid-area:meta;padding-top:0;margin:0;border:0;justify-content:flex-end}.book-extra{grid-area:extra;margin:0}.copy-list{grid-area:copies}.book-card{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);grid-template-areas:'title meta' 'extra extra' 'copies copies';gap:.25rem .8rem;align-items:center;padding:.65rem .95rem}}
`;

export const lontar = Object.freeze({
  id: 'lontar',
  name: 'Lontar',
  description: 'Versi Pertama · sidebar klasik, judul serif, dan koleksi berbentuk daftar.',
  layout: 'sidebar',
  themeColor: BRAND,
  tokens,
  overrides,
});
