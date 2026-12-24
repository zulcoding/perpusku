const BRAND = '#7c5e43';
const HERO = '#2e2a26';

const tokens = `
html[data-theme=arunika]{color-scheme:light;--bg:#f5f2ed;--surface:#fffdf8;--surface2:#ede8e0;--text:#1c1917;--text2:#57534e;--muted:#6b6257;--border:#e3dacd;--control-border:#8b7f72;--accent:#8b653f;--accent-soft:#f1e6cf;--accent-text:#5c4630;--brand:${BRAND};--on-brand:#fff8ee;--brand-muted:#eee1d4;--danger:#96382c;--danger-soft:#fbeeea;--warn:#795016;--warn-soft:#fbefd7;--shadow:0 4px 18px #3c2d1914;--radius:20px;
  --font-body:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;--font-mono:ui-monospace,monospace;--text-base:16px;--line-base:1.55;
  --space-xs:.5rem;--space-sm:.75rem;--space-md:1rem;--radius-sm:12px;--radius-lg:25px;--gold:#e8c87a;--hero-bg:${HERO}
}
@media screen{html[data-theme=arunika][data-color-mode=dark]{color-scheme:dark;--bg:#191715;--surface:#24211e;--surface2:#302a24;--text:#f8f1e7;--text2:#e0d6c9;--muted:#c8b9a7;--border:#51463a;--control-border:#9e8d7a;--accent:#e8c87a;--accent-soft:#423529;--accent-text:#f0d9ad;--danger:#ffbcb1;--danger-soft:#492d2a;--warn:#f3d196;--warn-soft:#483b2a;--shadow:0 8px 26px #0004}}
`;

const overrides = `
.site-nav a:not(.btn),.site-nav>.btn,.staff-logout .ghost{border-radius:999px}.site-nav .btn.primary[aria-current]{outline:2px solid var(--accent);outline-offset:2px}.staff-tabs a:not(.btn){border:1px solid var(--border)}.staff-tabs a:not(.btn)[aria-current]{background:var(--brand);border-color:var(--brand);color:var(--on-brand)}.staff-tabs a[aria-current] .icon{color:inherit}
.arunika-hero{display:grid;gap:.8rem;align-items:center;overflow:hidden;background:var(--hero-bg);color:var(--on-brand);border-bottom:5px solid var(--gold);border-radius:var(--radius-lg);padding:clamp(1.15rem,4.5vw,3.2rem) clamp(1rem,4vw,3rem) clamp(2.55rem,5vw,4.4rem)}.arunika-intro{min-width:0}.arunika-hero h1{max-width:17ch;font-size:clamp(2.1rem,5vw,3.7rem);line-height:1.03;margin:.6rem 0 .8rem}.arunika-hero .eyebrow{color:var(--gold)}.hero-lead{max-width:48ch;color:var(--brand-muted);margin-bottom:1rem}.floating-books svg{display:block;width:min(100%,21rem);height:auto;margin-inline:auto}.arunika-hero .hero-search{background:var(--surface);border-radius:var(--radius);padding:.3rem;box-shadow:0 8px 24px #0004}.arunika-hero .hero-search input{border-color:transparent}.arunika-hero .hero-search button.primary{background:var(--gold);color:#2a2118;border-radius:999px}.quick-banner :focus-visible{outline-color:var(--gold)}
.overlap-stats{position:relative;margin:-1.6rem .45rem 2rem}.overlap-stats .num{color:var(--accent-text)}.arunika-featured{margin-bottom:2.3rem}.cover{background:linear-gradient(160deg,#f4e6ca,#e8c87a);color:#503818}.cover.tone-1{background:linear-gradient(160deg,#f1dac9,#dcad81);color:#58371e}.cover.tone-2{background:linear-gradient(160deg,#efe8dd,#d1c2b1);color:#513f2e}.cover.tone-3{background:linear-gradient(160deg,#ecd8d3,#dea99e);color:#592c24}
.login-art{background:var(--hero-bg);border-bottom:4px solid var(--gold)}.login-wrap{max-width:58rem}.bookgrid{align-items:stretch}
@media(min-width:35rem){.arunika-hero .hero-search,.arunika-hero .hero-search input{border-radius:999px}.overlap-stats{margin-inline:1.2rem}}
@media(min-width:48rem){.arunika-hero{grid-template-columns:minmax(0,1.65fr) minmax(0,1fr)}.overlap-stats{margin:-2rem 1.6rem 2.35rem}}
`;

export const arunika = Object.freeze({
  id: 'arunika',
  name: 'Arunika',
  description: 'Arena Pertama · navigasi atas, kartu membulat, dan ilustrasi buku melayang.',
  layout: 'topbar',
  themeColor: HERO,
  tokens,
  overrides,
});
