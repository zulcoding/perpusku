const BRAND = '#92541e';

const themePackage = {
  schema: 'perpusku-theme/1', id: 'editorial', name: 'Editorial Klasik', version: '1.0.0',
  author: 'PustakaKu', description: 'Krem kertas, tipografi serif, dan rak buku yang menampilkan koleksi perpustakaan.',
  tokens: {
    light: { bg: '#f7f1e5', surface: '#fffdf7', ink: '#241a12', muted: '#74614e', border: '#e4d6bf', brand: '#92541e', onBrand: '#fff7ea', brandSoft: '#f7e6d2', accent: '#92541e', hero: '#4a2f18', onHero: '#fff7ea' },
    dark: { bg: '#221a14', surface: '#2d221a', ink: '#fbf0df', muted: '#cfb79e', border: '#5f4936', brand: '#f2bf89', onBrand: '#2b1a0f', brandSoft: '#4c2d1a', accent: '#edb579', hero: '#382a20', onHero: '#fbf0df' },
    typography: { display: 'serif', body: 'sans', scale: 'regular', headingWeight: 700 },
    shape: { radius: 10, cardRadius: 14, button: 'rounded', shadow: 'soft', density: 'regular' },
  },
  blocks: {
    nav: { variant: 'topbar' },
    hero: { variant: 'editorial', art: 'books-shelf', align: 'left', search: 'box' },
    stats: { variant: 'strip' }, featured: { variant: 'grid-cover', count: 6 }, visit: { variant: 'card' },
  },
  order: ['hero', 'stats', 'featured', 'visit'],
  components: { bookCard: 'cover-first', badge: 'soft', tabs: 'underline' },
};

const overrides = `
h1,h2,h3,.brand,.stat .num,.theme-picker legend{font-family:var(--font-display);letter-spacing:-.025em}
.btn,button.primary,button.ghost{border-radius:var(--radius-sm)}.badge{font-weight:700}
.editorial-header{background:var(--bg);border:0}.editorial-header .header-row{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:.45rem .85rem;padding-block:.9rem}
.editorial-header .site-nav{justify-content:flex-end;width:auto}.editorial-header .site-nav a:not(.btn){color:var(--text);background:none}.editorial-header .site-nav a:not(.btn)[aria-current],.editorial-header .site-nav a:not(.btn):hover{text-decoration:underline;text-decoration-color:var(--rule);text-decoration-thickness:2px;color:var(--accent-text)}
.editorial-wordmark{display:block;font:800 1.35rem/1 var(--font-body);letter-spacing:-.06em;width:fit-content}.editorial-wordmark span{color:var(--accent-text)}
.editorial-hero{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,.85fr);align-items:center;gap:clamp(1.5rem,4vw,3rem);padding-block:clamp(2rem,4.4vw,3.5rem) clamp(2rem,5vw,4rem);border-block:3px double var(--rule)}
.editorial-hero h1{font-size:clamp(2.65rem,5.65vw,4.5rem);line-height:1.02;margin:.75rem 0 1.15rem}.editorial-hero h1 em{color:var(--accent-text)}.editorial-hero .eyebrow{letter-spacing:.18em}.editorial-intro .hero-lead{font-size:clamp(1rem,1.6vw,1.125rem);color:var(--text2);max-width:49ch;margin-bottom:1.55rem}
.editorial-hero .hero-search{grid-template-columns:minmax(0,1fr) auto;background:var(--surface);border:1px solid var(--control-border);border-radius:var(--radius);padding:.32rem;box-shadow:var(--shadow)}.editorial-hero .hero-search input{border:0;background:transparent}.editorial-hero .hero-search button .icon{width:16px;height:16px}
.editorial-chips{margin-top:.9rem}.editorial-chips a{display:inline-flex;align-items:center;min-height:36px;padding:.25rem .8rem;border:1px solid var(--border);border-radius:99px;background:var(--surface);color:var(--text2);text-decoration:none;font-size:.8rem;font-weight:650}.editorial-chips a:hover{border-color:var(--rule);color:var(--accent-text)}
.editorial-art{display:grid;align-content:end;gap:1rem;min-width:0}.editorial-floats{display:flex;gap:.5rem}.shelf-note{display:flex;flex:0 0 auto;flex-direction:column;padding:.65rem .7rem;box-shadow:var(--shadow);background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg)}.shelf-note b{display:grid;align-content:center;flex:1 0 auto;min-height:1.82rem;font:700 1.65rem/1.1 var(--font-display)}.shelf-note span{font-size:.79rem;color:var(--text2)}.shelf-hours{flex:0 1 auto;min-width:0}.shelf-hours b{font:700 .8rem/1.25 var(--font-body);overflow-wrap:anywhere}
.editorial-shelf{display:flex;align-items:flex-end;gap:clamp(.25rem,.8vw,.6rem);padding-inline:clamp(.6rem,1.85vw,1.5rem);border-bottom:13px solid var(--shelf);border-radius:0 0 3px 3px;box-shadow:0 16px 14px -19px var(--text)}
.spine,.cover{--book-ink:#fff7ea;--book-tone:#925322}.cover.tone-1,.spine:nth-child(2){--book-tone:#285b4a}.cover.tone-2,.spine:nth-child(3){--book-tone:#893f32}.cover.tone-3,.spine:nth-child(4){--book-tone:#3d556f}.spine:nth-child(5){--book-tone:#a54b27}.spine:nth-child(6){--book-tone:#406460}
.spine{flex:0 1 3.25rem;min-width:0;height:var(--spine-height);display:grid;place-items:center;padding:.65rem .1rem;border-radius:6px 6px 1px 1px;background:var(--book-tone);color:var(--book-ink);box-shadow:inset 4px 0 #fff3,inset -4px 0 #0002}
.spine:nth-child(1){--spine-height:clamp(8.5rem,17.5vw,15.6rem)}.spine:nth-child(2){--spine-height:clamp(10rem,22vw,19.4rem)}.spine:nth-child(3){--spine-height:clamp(7rem,16vw,14rem)}.spine:nth-child(4){--spine-height:clamp(9.5rem,20vw,17.8rem)}.spine:nth-child(5){--spine-height:clamp(8rem,17vw,15rem)}.spine:nth-child(6){--spine-height:clamp(9rem,21vw,18.4rem)}
.spine span{writing-mode:vertical-rl;max-height:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.73rem;font-weight:750;letter-spacing:.085em;text-transform:uppercase}.spine.blank::after{content:"";width:55%;height:76%;border-block:3px double #fff7}
.editorial-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:1rem;margin:1.1rem 0 clamp(2rem,4vw,3rem)}.editorial-stats .stat{display:block;border-top:2px solid var(--rule);padding:.8rem .2rem .2rem}.editorial-stats .num{font-size:clamp(1.9rem,3vw,2.45rem)}.editorial-stats .lbl{font-size:.85rem;font-weight:550}
.editorial-featured h2,.editorial-visit h2{font-size:clamp(1.85rem,3.5vw,2.5rem)}.editorial-featured .section-head,.editorial-visit .section-head{align-items:baseline}.editorial-visit{margin-top:clamp(2rem,4vw,3rem)}.editorial-visit .icon{color:var(--accent-text)}
.bookgrid{align-items:stretch}.book-card{padding:1rem}.book-title h3{font-size:1.12rem}.cover{width:50px;height:68px;background:var(--book-tone);color:var(--book-ink);font-family:var(--font-display);font-size:1.16rem}.book-meta .accent{background:var(--available-soft);color:var(--available)}
.editorial-featured .book-card,.editorial-catalog .book-card{display:grid;grid-template-columns:auto minmax(0,1fr);grid-template-rows:auto auto 1fr;gap:.35rem .85rem;align-items:start}.editorial-featured .book-top,.editorial-catalog .book-top{display:contents}.editorial-featured :is(.cover,.book-title,.book-meta,.book-extra),.editorial-catalog :is(.cover,.book-title,.book-meta,.book-extra){grid-column:2}.editorial-featured .cover,.editorial-catalog .cover{grid-column:1;grid-row:1/span 3}.editorial-featured .book-meta,.editorial-catalog .book-meta{padding-top:0;margin:0;border:0}.editorial-featured .book-extra,.editorial-catalog .book-extra{margin:0}
.editorial-catalog{padding-top:0}.editorial-catalog-intro{border-top:3px double var(--rule);padding-block:clamp(1.5rem,4vw,3rem) 1.45rem}.editorial-catalog-intro h1{font-size:clamp(2.4rem,5vw,4rem);margin:.25rem 0 .45rem}.catalog-form{border-top:2px solid var(--rule)}.empty-state{border-style:dashed;padding:clamp(1.2rem,4vw,2.4rem);background:var(--surface);box-shadow:none}.empty-state .icon{color:var(--accent-text);margin-bottom:.5rem}.empty-state h3{font-size:1.35rem}
.editorial-login{width:min(100% - 2rem,29rem);margin:clamp(1.5rem,7vw,5rem) auto;padding:clamp(1.25rem,5vw,2.5rem);border-top:3px double var(--rule);box-shadow:var(--shadow)}.editorial-login h1{font-size:clamp(2.15rem,5vw,3rem);margin:.4rem 0 .65rem}.editorial-login .text2{margin-bottom:1.45rem}.editorial-login form .primary{width:100%}
.staff-header .brand{font-size:1.12rem}.staff-header .brand small{font-family:var(--font-body)}.staff-header .logo-mark{border-radius:var(--radius-sm)}.staff-tabs a:not(.btn)[aria-current]{box-shadow:inset 0 -2px var(--rule)}.staff-header .staff-logout button{border-color:var(--control-border)}
.staff-header+.site-body .topbar{border-bottom:3px double var(--rule);padding-bottom:.8rem}.page-intro h2{font-size:clamp(1.45rem,3vw,2rem)}.page-intro+.cards .stat{border-top:2px solid var(--rule)}.cards .num{font-size:clamp(1.65rem,3vw,2.15rem)}.section-head h3{font-size:1.2rem}.quick-banner strong{font:700 1.3rem/1.2 var(--font-display)}.quick-banner .btn:focus-visible{outline-color:var(--on-brand)}th{background:var(--surface2)}
@media(max-width:47rem){.editorial-hero{grid-template-columns:minmax(0,1fr)}.editorial-art{max-width:30rem;width:100%}.editorial-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:34rem){.editorial-header .header-row{grid-template-columns:minmax(0,1fr) auto}.editorial-header .theme-button{grid-column:2;grid-row:1}.editorial-header .site-nav{grid-column:1/-1;justify-content:flex-start}.editorial-header .site-nav>a:not(.btn){flex:none;padding-inline:.45rem}.editorial-header .site-nav .primary{margin-inline-start:auto}.editorial-hero .hero-search button .icon{display:none}.editorial-hero .hero-search button{padding-inline:.55rem}.spine span{letter-spacing:.04em}}
`;

export const editorial = Object.freeze({
  id: 'editorial',
  name: 'Editorial Klasik',
  description: 'Krem kertas, tipografi serif, dan rak buku yang menampilkan koleksi perpustakaan.',
  layout: 'topbar',
  themeColor: BRAND,
  package: themePackage,
  overrides,
});
