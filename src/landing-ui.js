import { bookGrid, publicItems, searchBox, yearOrder } from './catalog-ui.js';
import { ddcClassLabel, ddcClassOf, shortDdc } from './ddc-ui.js';
import { heroVariant, resolveTheme } from './themes/index.js';
import { esc, icon, numberLabel, publicFooter, publicHeader, shell, siteFrame, statCards } from './ui.js';

const search = () => `<form class="hero-search" method="get" action="/katalog">${searchBox('', 'Cari judul atau pengarang…')}<button class="primary">Cari Katalog ${icon('arrow')}</button></form>`;
const books = (featured, secret) => featured.length ? bookGrid(featured, { secret }) : '<p class="card empty-state">Belum ada koleksi untuk ditampilkan.</p>';
const visitFallback = '<p class="text2">Informasi kunjungan belum tersedia.</p>';

const shelf = `<svg viewBox="0 0 480 144" aria-hidden="true" focusable="false">
  <rect x="3" y="131" width="474" height="12" rx="2" fill="#382518"/><path d="M3 132h474" stroke="#b58c62" stroke-width="2"/>
  <rect x="15" y="34" width="43" height="96" rx="3" fill="#9b7754"/><rect x="63" y="5" width="46" height="125" rx="4" fill="#e8c87a"/><rect x="114" y="44" width="44" height="86" rx="3" fill="#aaa29b"/><rect x="163" y="17" width="43" height="113" rx="4" fill="#ab542e"/><rect x="211" y="39" width="42" height="91" rx="4" fill="#714c37"/>
  <path d="M20 37v91m48-119v119m51-81v81m49-107v107m48-85v85" fill="none" stroke="#fff8e3" stroke-opacity=".36" stroke-width="4"/>
  <path d="M28 51h19m-19 63h19m48-93H75m0 7h20m-20 84h20m33-55h16m-16 57h16m30-82h21m-21 7h21m-21 78h21m26-65h16m-16 63h16" fill="none" stroke="#372719" stroke-opacity=".58" stroke-width="2"/>
</svg>`;

const floatingBooks = `<svg viewBox="0 0 320 205" aria-hidden="true" focusable="false">
  <ellipse cx="164" cy="183" rx="132" ry="12" fill="#100b08" opacity=".38"/><path d="M24 66h14m-7-7v14m239-43h14m-7-7v14m22 70h10m-5-5v10" stroke="#e8c87a" stroke-width="2" stroke-linecap="round"/>
  <g transform="translate(43 47) rotate(-10 27 62)"><rect x="5" y="4" width="54" height="127" rx="9" fill="#1d1511"/><rect width="54" height="125" rx="9" fill="#967452"/><path d="M8 11v104" stroke="#b6916c" stroke-width="5"/><path d="M19 23h24m-24 79h24" stroke="#ecd3a8" stroke-width="2"/></g>
  <g transform="translate(99 15) rotate(6 30 73)"><rect x="5" y="4" width="59" height="149" rx="10" fill="#221b16"/><rect width="59" height="146" rx="10" fill="#e8c87a"/><path d="M9 11v123" stroke="#f9e2a8" stroke-width="6"/><path d="M20 30h26m-26 8h20m-20 81h26" stroke="#715534" stroke-width="2"/></g>
  <g transform="translate(163 65) rotate(-8 27 51)"><rect x="5" y="4" width="54" height="107" rx="10" fill="#1d1511"/><rect width="54" height="104" rx="10" fill="#ada49a"/><path d="M8 11v82" stroke="#ddd4c7" stroke-width="5"/><path d="M19 23h23m-23 60h23" stroke="#5a4b40" stroke-width="2"/></g>
  <g transform="translate(225 32) rotate(12 29 69)"><rect x="5" y="4" width="56" height="142" rx="10" fill="#221813"/><rect width="56" height="138" rx="10" fill="#a95836"/><path d="M9 11v115" stroke="#cf8662" stroke-width="5"/><path d="M20 26h24m-24 8h19m-19 85h24" stroke="#f2c9a2" stroke-width="2"/></g>
</svg>`;

function lontarSections({ title, profileLabel, featured, stats, facts, secret }) {
  return {
    hero: `<section class="lontar-hero"><p class="eyebrow">Perpustakaan · ${esc(profileLabel)}</p><h1>${esc(title)}</h1><p class="hero-lead">Temukan bacaan baru. Telusuri koleksi dan cek ketersediaan buku sebelum berkunjung.</p><div class="shelf-art">${shelf}</div>${search()}</section>`,
    featured: `<section class="lontar-featured" aria-labelledby="featured-title"><p class="eyebrow">Jelajahi bacaan</p><div class="section-head"><h2 id="featured-title">Koleksi Pilihan</h2><a class="section-link" href="/katalog">Lihat semua koleksi ${icon('arrow')}</a></div>${books(featured, secret)}</section>`,
    stats: `<section class="stats-strip" aria-label="Statistik perpustakaan">${statCards(stats)}</section>`,
    visit: `<section class="lontar-visit" aria-labelledby="visit-title"><p class="eyebrow">Informasi Pengunjung</p><div class="section-head"><h2 id="visit-title">Rencanakan kunjungan Anda</h2></div>${facts.length ? `<div class="landing-facts">${facts.map(([label, value, symbol]) => `<article class="card"><h3>${icon(symbol)} ${label}</h3><p>${esc(value)}</p></article>`).join('')}</div>` : visitFallback}</section>`,
  };
}

function arunikaSections({ title, profileLabel, featured, stats, facts, secret }) {
  return {
    hero: `<section class="arunika-hero"><div class="arunika-intro"><p class="eyebrow">Perpustakaan · ${esc(profileLabel)}</p><h1>${esc(title)}</h1><p class="hero-lead">Temukan bacaan baru. Telusuri koleksi dan cek ketersediaan buku sebelum berkunjung.</p>${search()}</div><div class="floating-books">${floatingBooks}</div></section>`,
    stats: `<section class="overlap-stats" aria-label="Statistik perpustakaan">${statCards(stats)}</section>`,
    featured: `<section class="arunika-featured" aria-labelledby="featured-title"><div class="section-head"><div><p class="eyebrow">Jelajahi bacaan</p><h2 id="featured-title">Koleksi Pilihan</h2></div><a class="section-link" href="/katalog">Lihat semua koleksi ${icon('arrow')}</a></div>${books(featured, secret)}</section>`,
    visit: `<section class="arunika-visit" aria-labelledby="visit-title"><div class="section-head"><div><p class="eyebrow">Informasi Pengunjung</p><h2 id="visit-title">Rencanakan kunjungan Anda</h2></div></div>${facts.length ? `<div class="landing-facts">${facts.map(([label, value, symbol]) => `<article class="card"><span class="stat-icon">${icon(symbol)}</span><h3>${label}</h3><p>${esc(value)}</p></article>`).join('')}</div>` : visitFallback}</section>`,
  };
}

const titleSegments = new Intl.Segmenter('id', { granularity: 'grapheme' });
function spineTitle(title) {
  let shortened = '';
  let count = 0;
  for (const { segment } of titleSegments.segment(title.trim())) {
    if (count++ === 24) return `${shortened.trimEnd()}…`;
    shortened += segment;
  }
  return shortened;
}

function editorialShelf(featured, available, hours) {
  const spines = featured.map(({ record: { title } }) => `<div class="spine"><span>${esc(spineTitle(title))}</span></div>`);
  while (spines.length < 6) spines.push('<div class="spine blank"></div>');
  return `<div class="editorial-art">
    <div class="editorial-floats"><div class="shelf-note"><b>${numberLabel(available)}</b><span>eksemplar tersedia</span></div>${hours ? `<div class="shelf-note shelf-hours"><b>${esc(hours)}</b><span>Jam layanan</span></div>` : ''}</div>
    <div class="editorial-shelf" aria-hidden="true">${spines.join('')}</div>
  </div>`;
}

function categoryChips(items) {
  const counts = new Map();
  for (const { record: { classification } } of items) {
    if (classification?.trim()) counts.set(classification, (counts.get(classification) ?? 0) + 1);
  }
  // Keep the existing chip order: each class takes the slot of its highest-ranked code.
  const ranked = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b, 'id'));
  const chips = new Map();
  for (const category of ranked) {
    const ddcClass = ddcClassOf(category);
    const params = new URLSearchParams(ddcClass ? { kelas: ddcClass } : { kategori: category }).toString();
    if (chips.has(params)) continue;
    const label = ddcClass ? ddcClassLabel(ddcClass) : category;
    chips.set(params, `<a href="/katalog?${esc(params)}">${esc(label)}</a>`);
    if (chips.size === 5) break;
  }
  return chips.size ? `<div class="chips editorial-chips" aria-label="Kategori koleksi">${[...chips.values()].join('')}</div>` : '';
}

function editorialSections({ title, items, featured, stats, facts, hours, secret }) {
  return {
    hero: `<section class="editorial-hero"><div class="editorial-intro"><p class="eyebrow">${esc(title)}</p><h1>Buku yang kamu cari, <em>ada di rak kami.</em></h1>
      <p class="hero-lead">${items.length ? `Telusuri <strong>${numberLabel(items.length)} judul</strong> koleksi dan cek ketersediaan eksemplar sebelum berkunjung.` : 'Saat ini ada <strong>0 judul</strong> di katalog. Koleksi akan tampil setelah ditambahkan oleh petugas.'}</p>
      <form class="hero-search" method="get" action="/katalog">${searchBox('', 'Cari judul, pengarang, atau ISBN…')}<button class="primary">Cari Katalog ${icon('arrow')}</button></form>${categoryChips(items)}</div>
      ${editorialShelf(featured, stats[3][1], hours)}
    </section>`,
    stats: `<section class="editorial-stats" aria-label="Statistik perpustakaan">${stats.map(([, value, label]) => `<div class="stat"><div class="num">${numberLabel(value)}</div><div class="lbl">${label}</div></div>`).join('')}</section>`,
    featured: `<section class="editorial-featured" aria-labelledby="featured-title"><div class="section-head"><div><p class="eyebrow">Dari rak kami</p><h2 id="featured-title">Koleksi Pilihan</h2></div><a class="section-link" href="/katalog">Lihat semua koleksi ${icon('arrow')}</a></div>
      ${featured.length ? bookGrid(featured, { classificationLabel: shortDdc, secret }) : `<div class="card empty-state">${icon('book')}<h3>Belum ada koleksi untuk ditampilkan.</h3><p>Judul pilihan akan muncul di sini saat katalog mulai terisi.</p></div>`}
    </section>`,
    visit: facts.length ? `<section class="editorial-visit" aria-labelledby="visit-title"><div class="section-head"><h2 id="visit-title">Rencanakan kunjungan Anda</h2></div><div class="landing-facts">${facts.map(([label, value, symbol]) => `<article class="card"><h3>${icon(symbol)} ${label}</h3><p>${esc(value)}</p></article>`).join('')}</div></section>` : '',
  };
}

// Section renderers keyed by hero variant from the theme package, never by
// theme id: a user package with variant "editorial" renders editorial sections.
// Every validator-accepted hero variant must render (Astra 2026-12-26
// P1: minimal/split packages passed proposal+approval then 500'd the
// public homepage). minimal/split reuse editorial/arunika section
// builders until dedicated renderers land; unknown variants fall back
// to editorial instead of throwing.
const sectionRenderers = new Map([
  ['editorial', editorialSections], ['shelf', lontarSections],
  ['floating-books', arunikaSections], ['minimal', editorialSections],
  ['split', arunikaSections],
]);

export function landingPage(cfg, profileLabel, items, memberCount) {
  items = publicItems(items);
  const stats = [['book', items.length, 'Total Judul'], ['library', items.reduce((n, item) => n + item.copies, 0), 'Total Eksemplar'], ['users', memberCount, 'Anggota'], ['check', items.reduce((n, item) => n + item.available, 0), 'Eksemplar Tersedia']];
  const theme = resolveTheme(cfg.theme);
  const featured = [...items].sort((a, b) => yearOrder(a.record, b.record)).slice(0, theme.package.blocks.featured.count);
  const facts = [['Jam layanan', cfg.hours, 'clock'], ['Alamat', cfg.address, 'pin'], ['Telepon', cfg.phone, 'phone'], ['Email', cfg.email, 'mail']].filter(([, value]) => value);
  const variant = heroVariant(theme);
  const sections = (sectionRenderers.get(variant) ?? editorialSections)({ title: cfg.libraryName, profileLabel, items, featured, stats, facts, hours: String(cfg.hours ?? '').trim(), secret: cfg.appSecret });
  const body = theme.package.order.map(block => sections[block] ?? '').join('');
  const landing = `<main class="wrap content${variant === 'editorial' ? ' editorial-home' : ''}" id="content" data-landing="${theme.id}">${body}</main>`;
  return shell(cfg.libraryName, siteFrame(publicHeader(cfg, '/'), `${landing}${publicFooter(cfg, variant === 'editorial' ? profileLabel : undefined)}`), cfg.theme);
}
