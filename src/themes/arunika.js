const BRAND = '#7c5e43';
const HERO = '#2e2a26';

const themePackage = {
  schema: 'perpusku-theme/1', id: 'arunika', name: 'Arunika', version: '1.0.0',
  author: 'PustakaKu', description: 'Arena Pertama · navigasi atas, kartu membulat, dan ilustrasi buku melayang.',
  tokens: {
    light: { bg: '#f5f2ed', surface: '#fffdf8', ink: '#1c1917', muted: '#6b6257', border: '#e3dacd', brand: '#7c5e43', onBrand: '#fff8ee', brandSoft: '#eee1d4', accent: '#8b653f', hero: '#2e2a26', onHero: '#fff8ee' },
    dark: { bg: '#191715', surface: '#24211e', ink: '#f8f1e7', muted: '#c8b9a7', border: '#51463a', brand: '#e8c87a', onBrand: '#2a2118', brandSoft: '#423529', accent: '#e8c87a', hero: '#24211e', onHero: '#f8f1e7' },
    typography: { display: 'sans', body: 'sans', scale: 'regular', headingWeight: 700 },
    shape: { radius: 20, cardRadius: 25, button: 'pill', shadow: 'soft', density: 'regular' },
  },
  blocks: {
    nav: { variant: 'topbar' },
    hero: { variant: 'floating-books', art: 'books-floating', align: 'left', search: 'pill' },
    stats: { variant: 'overlap' }, featured: { variant: 'grid', count: 6 }, visit: { variant: 'card' },
  },
  order: ['hero', 'stats', 'featured', 'visit'],
  components: { bookCard: 'card', badge: 'soft', tabs: 'pill' },
};

const overrides = `
.site-nav a:not(.btn),.site-nav>.btn,.staff-logout .ghost{border-radius:999px}.site-nav .btn.primary[aria-current]{outline:2px solid var(--accent);outline-offset:2px}.staff-tabs a:not(.btn){border:1px solid var(--border)}.staff-tabs a:not(.btn)[aria-current]{background:var(--brand);border-color:var(--brand);color:var(--on-brand)}.staff-tabs a[aria-current] .icon{color:inherit}
.arunika-hero{display:grid;gap:.8rem;align-items:center;overflow:hidden;background:var(--hero-bg);color:var(--on-hero);border-bottom:5px solid var(--gold);border-radius:var(--radius-lg);padding:clamp(1.15rem,4.5vw,3.2rem) clamp(1rem,4vw,3rem) clamp(2.55rem,5vw,4.4rem)}.arunika-intro{min-width:0}.arunika-hero h1{max-width:17ch;font-size:clamp(2.1rem,5vw,3.7rem);line-height:1.03;margin:.6rem 0 .8rem}.arunika-hero .eyebrow{color:var(--gold)}.hero-lead{max-width:48ch;color:var(--on-hero);margin-bottom:1rem}.floating-books svg{display:block;width:min(100%,21rem);height:auto;margin-inline:auto}.arunika-hero .hero-search{background:var(--surface);border-radius:var(--radius);padding:.3rem;box-shadow:0 8px 24px #0004}.arunika-hero .hero-search input{border-color:transparent}.arunika-hero .hero-search button.primary{background:var(--brand);color:var(--on-brand);border-radius:999px}.quick-banner :focus-visible{outline-color:var(--gold)}
.overlap-stats{position:relative;margin:-1.6rem .45rem 2rem}.overlap-stats .num{color:var(--accent-text)}.arunika-featured{margin-bottom:2.3rem}.cover{background:linear-gradient(160deg,#f4e6ca,#e8c87a);color:#503818}.cover.tone-1{background:linear-gradient(160deg,#f1dac9,#dcad81);color:#58371e}.cover.tone-2{background:linear-gradient(160deg,#efe8dd,#d1c2b1);color:#513f2e}.cover.tone-3{background:linear-gradient(160deg,#ecd8d3,#dea99e);color:#592c24}
.login-art{background:var(--hero-bg);color:var(--on-hero)}.login-art p,.login-art .brand small{color:var(--on-hero)}.login-art .logo-mark{background:var(--on-hero);color:var(--hero-bg)}.login-art{border-bottom:4px solid var(--gold)}.login-wrap{max-width:58rem}.bookgrid{align-items:stretch}
@media(min-width:35rem){.arunika-hero .hero-search,.arunika-hero .hero-search input{border-radius:999px}.overlap-stats{margin-inline:1.2rem}}
@media(min-width:48rem){.arunika-hero{grid-template-columns:minmax(0,1.65fr) minmax(0,1fr)}.overlap-stats{margin:-2rem 1.6rem 2.35rem}}
`;

export const arunika = Object.freeze({
  id: 'arunika',
  name: 'Arunika',
  description: 'Arena Pertama · navigasi atas, kartu membulat, dan ilustrasi buku melayang.',
  layout: 'topbar',
  themeColor: HERO,
  package: themePackage,
  overrides,
});
