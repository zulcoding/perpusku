import { copiesOf, isActive, isbnCode } from './circulation.js';
import { copiesView } from './circulation-ui.js';
import { INSTALL_DEMO, isDemoRecord } from './demo-record.js';
import { esc, icon, initials, numberLabel, publicFooter, publicHeader, shell, statCards } from './ui.js';

const titleOrder = (a, b) => a.title.localeCompare(b.title, 'id') || a.author.localeCompare(b.author, 'id') || a.id.localeCompare(b.id);
// Records have no acquisition timestamp across stores. "Terbaru" uses known publication years.
const yearOrder = (a, b) => (b.year ?? 0) - (a.year ?? 0) || titleOrder(a, b);
const demoKind = INSTALL_DEMO.kind;
const kindLabel = kind => kind === 'book' ? 'Buku' : kind === demoKind ? 'Data contoh' : kind;
const publicItems = items => items.filter(({ record }) => record.kind !== demoKind);

export function catalogSnapshot({ records, loans }) {
  const activeByRecord = new Map();
  for (const loan of loans) if (isActive(loan)) {
    if (!activeByRecord.has(loan.recordId)) activeByRecord.set(loan.recordId, []);
    activeByRecord.get(loan.recordId).push(loan);
  }
  return records.map(stored => {
    const record = isDemoRecord(stored) ? { ...stored, kind: demoKind } : stored;
    const active = activeByRecord.get(record.id) || [];
    const copies = copiesOf(record);
    return { record, active, copies, available: record.kind === 'book' ? copies - active.length : 0 };
  });
}

function bookCard({ record: b, active, copies, available }, staff) {
  const tone = (b.title.codePointAt(0) || 0) % 4;
  return `<article class="card book-card"><div class="book-top"><span class="cover tone-${tone}" aria-hidden="true">${esc(initials(b.title))}</span><div class="book-title"><h3>${esc(b.title)}</h3><p>${esc(b.author)}</p></div></div>
    <div class="book-meta"><span class="badge">${esc(b.kind === demoKind ? kindLabel(b.kind) : b.classification || kindLabel(b.kind))}</span>${b.kind === 'book' ? `<span class="badge ${available ? 'accent' : 'warn'}">${available ? 'Tersedia' : 'Dipinjam'}</span>${staff ? `<small>${numberLabel(available)} dari ${numberLabel(copies)} tersedia</small>` : ''}` : '<span class="badge">Tidak dipinjamkan</span>'}</div>
    ${b.publisher || b.year || b.isbn ? `<p class="book-extra">${[b.publisher, b.year, b.isbn && `ISBN ${b.isbn}`].filter(Boolean).map(esc).join(' · ')}</p>` : ''}${staff && b.kind === 'book' ? copiesView(b, active) : ''}</article>`;
}
const bookGrid = (items, staff = false) => `<div class="bookgrid">${items.map(item => bookCard(item, staff)).join('')}</div>`;
const searchBox = (q, placeholder, id) => `<div class="search">${icon('search')}<input type="search" name="q" maxlength="255" ${id ? `id="${id}"` : 'aria-label="Cari koleksi"'} value="${esc(q)}" placeholder="${placeholder}"></div>`;

export function catalogView(items, query, staff) {
  if (!staff) items = publicItems(items);
  const q = (query.q || '').slice(0, 255);
  const needle = q.trim().toLocaleLowerCase('id');
  const isbnNeedle = isbnCode(needle);
  const isbnSearch = /^\d+X?$/.test(isbnNeedle);
  const matchesText = b => !needle || [b.title, b.author, b.publisher, b.isbn, b.classification].join(' ').toLocaleLowerCase('id').includes(needle)
    || (isbnSearch && isbnCode(b.isbn).includes(isbnNeedle));
  // A staff-only filter may survive sign-out in a bookmarked URL.
  const kind = !staff && query.kind === demoKind ? '' : query.kind || '';
  const category = query.kategori || '';
  const newest = query.sort === 'terbaru';
  const inStock = query.tersedia === '1';
  const valuesFor = key => [...new Set(items.map(({ record }) => record[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
  const options = (values, selected, label = v => v) => values.map(value => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label(value))}</option>`).join('');
  const matches = items.filter(({ record: b, available }) => (!kind || b.kind === kind) && (!category || b.classification === category) && (!inStock || available > 0) && matchesText(b))
    .sort((a, b) => (newest ? yearOrder : titleOrder)(a.record, b.record));
  return `<form class="card catalog-form" method="get" action="/katalog">
    <div class="catalog-query"><label for="catalog-search">Cari koleksi</label>${searchBox(q, 'Judul, pengarang, penerbit, atau ISBN…', 'catalog-search')}</div>
    <div><label for="catalog-kind">Jenis</label><select id="catalog-kind" name="kind"><option value="">Semua jenis</option>${options(valuesFor('kind'), kind, kindLabel)}</select></div>
    <div><label for="catalog-category">Kategori</label><select id="catalog-category" name="kategori"><option value="">Semua kategori</option>${options(valuesFor('classification'), category)}</select></div>
    <div><label for="catalog-sort">Urutkan</label><select id="catalog-sort" name="sort"><option value="judul">Judul (A–Z)</option><option value="terbaru"${newest ? ' selected' : ''}>Terbaru (tahun terbit)</option></select></div>
    <label class="stock-toggle"><input name="tersedia" type="checkbox" value="1"${inStock ? ' checked' : ''}> Hanya tersedia</label><div class="action-row filter-actions"><button class="primary">Terapkan</button>${q || kind || category || newest || inStock ? '<a class="btn ghost" href="/katalog">Atur ulang</a>' : ''}</div></form>
    <p class="results-count">${numberLabel(matches.length)} dari ${numberLabel(items.length)} judul</p>
    ${matches.length ? bookGrid(matches, staff) : `<div class="card empty-state"><h3>${items.length ? 'Tidak ada buku yang cocok.' : 'Belum ada koleksi.'}</h3><p>${items.length ? 'Coba kata kunci lain atau atur ulang filter.' : 'Koleksi akan tampil di sini setelah ditambahkan.'}</p></div>`}`;
}

export function landingPage(cfg, profileLabel, items, memberCount) {
  items = publicItems(items);
  const stats = [['book', items.length, 'Total Judul'], ['library', items.reduce((n, item) => n + item.copies, 0), 'Total Eksemplar'], ['users', memberCount, 'Anggota'], ['check', items.reduce((n, item) => n + item.available, 0), 'Eksemplar Tersedia']];
  const featured = [...items].sort((a, b) => yearOrder(a.record, b.record)).slice(0, 6);
  const facts = [['Jam layanan', cfg.hours, 'clock'], ['Alamat', cfg.address, 'pin'], ['Telepon', cfg.phone, 'phone'], ['Email', cfg.email, 'mail']].filter(([, value]) => value);
  return shell(cfg.libraryName, `${publicHeader(cfg, '/')}<main class="wrap content" id="content">
    <section class="hero"><div class="hero-copy"><p class="eyebrow">Perpustakaan · ${esc(profileLabel)}</p><h1>${esc(cfg.libraryName)}</h1><p>Temukan bacaan baru. Telusuri koleksi dan cek ketersediaan buku sebelum berkunjung.</p><form class="hero-search" method="get" action="/katalog">${searchBox('', 'Cari judul atau pengarang…')}<button class="primary">Cari Katalog ${icon('arrow')}</button></form></div>
    <div class="hero-art" aria-hidden="true"><svg viewBox="0 0 320 248" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="166" cy="112" r="88" fill="#287048"/><path d="M66 192h199M86 204h158M74 51h14m-7-7v14m163 22h16m-8-8v16m-21-55h9m-4.5-4.5v9" stroke="#f5d28b" stroke-width="2.2" stroke-linecap="round"/><rect x="95" y="72" width="36" height="115" rx="7" fill="#dcece1"/><path d="M106 90h14m-14 8h14m-14 72h14" stroke="#417254" stroke-width="2" stroke-linecap="round"/><rect x="138" y="55" width="40" height="132" rx="7" fill="#f5d28b"/><path d="M149 75h18m-18 8h18m-18 83h18" stroke="#8c6031" stroke-width="2" stroke-linecap="round"/><g transform="rotate(-16 198 187)"><rect x="193" y="78" width="34" height="108" rx="7" fill="#8cbda1"/><path d="M203 97h14m-14 8h14m-14 61h14" stroke="#27543b" stroke-width="2" stroke-linecap="round"/></g><circle cx="70" cy="131" r="3" fill="#a9c8b0"/><circle cx="257" cy="131" r="3" fill="#a9c8b0"/></svg></div></section>
    <section class="landing-stats" aria-label="Statistik perpustakaan">${statCards(stats)}</section>
    <section class="public-section" aria-labelledby="featured-title"><div class="section-head"><div><p class="eyebrow">Jelajahi bacaan</p><h2 id="featured-title">Koleksi Pilihan</h2></div><a class="section-link" href="/katalog">Lihat semua koleksi ${icon('arrow')}</a></div>${featured.length ? bookGrid(featured) : '<p class="card empty-state">Belum ada koleksi untuk ditampilkan.</p>'}</section>
    <section aria-labelledby="visit-title"><div class="section-head"><div><p class="eyebrow">Informasi Pengunjung</p><h2 id="visit-title">Rencanakan kunjungan Anda</h2></div></div>${facts.length ? `<div class="landing-facts">${facts.map(([label, value, symbol]) => `<article class="card"><span class="stat-icon">${icon(symbol)}</span><h3>${label}</h3><p>${esc(value)}</p></article>`).join('')}</div>` : '<p class="text2">Informasi kunjungan belum tersedia.</p>'}</section></main>${publicFooter(cfg)}`, cfg.theme);
}

export function publicCatalog(cfg, content) {
  return shell('Katalog', `${publicHeader(cfg, '/katalog')}<main class="wrap content" id="content"><p class="eyebrow">Katalog Publik</p><h1>Jelajahi Koleksi</h1><p class="text2">Cari bacaan dan lihat ketersediaannya di perpustakaan.</p>${content}</main>${publicFooter(cfg)}`, cfg.theme);
}

export const addBookPanel = `<details class="card member-add"><summary>+ Tambah Koleksi</summary><form method="post" action="/api/records" id="add-record" hidden>
  <div class="form-grid"><div class="field"><label for="record-title">Judul</label><input id="record-title" name="title" required></div><div class="field"><label for="record-author">Pengarang</label><input id="record-author" name="author" required></div></div><button class="primary">Simpan Koleksi</button> <span class="danger" role="alert"></span></form><noscript><p class="hint">Aktifkan JavaScript untuk menambah satu judul, atau gunakan impor CSV / JSON.</p></noscript></details>
  <script>{const form=document.getElementById('add-record');form.hidden=false;form.addEventListener('submit',async event=>{event.preventDefault();const button=form.querySelector('button'),message=form.querySelector('[role=alert]');if(button.disabled)return;button.disabled=true;message.textContent='';try{const response=await fetch(form.action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});if(!response.ok)throw new Error();location.assign('/katalog');}catch{message.textContent='Penyimpanan tidak terkonfirmasi. Periksa katalog sebelum mencoba lagi.';button.disabled=false;}});}</script>`;
