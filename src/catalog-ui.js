import { createHash } from 'node:crypto';
import { availableCopies, copiesOf, copyStatusOf, isActive, isbnCode } from './circulation.js';
import { copiesView } from './circulation-ui.js';
import { ddcClassLabel, ddcClassOf, isDdcClass } from './ddc-ui.js';
import { validDocumentUrl } from './book-import.js';
import { INSTALL_DEMO, isDemoRecord } from './demo-record.js';
import { pageLinks, pageWindow } from './pagination.js';
import { heroVariant, resolveTheme } from './themes/index.js';
import { esc, icon, initials, numberLabel, publicFooter, publicHeader, shell, siteFrame } from './ui.js';

const titleOrder = (a, b) => a.title.localeCompare(b.title, 'id') || a.author.localeCompare(b.author, 'id') || a.id.localeCompare(b.id);
// Records have no acquisition timestamp across stores. "Terbaru" uses known publication years.
export const yearOrder = (a, b) => (b.year ?? 0) - (a.year ?? 0) || titleOrder(a, b);
const demoKind = INSTALL_DEMO.kind;
const kindLabel = kind => kind === 'book' ? 'Buku' : kind === demoKind ? 'Data contoh' : kind;
export const publicItems = items => items.filter(({ record }) => record.kind !== demoKind);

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
    return { record, active, copies, available: record.kind === 'book' ? availableCopies(record, active.map(l => l.copyNumber)) : 0 };
  });
}

// Public detail identifier: keyed hash of the record id, so the staff-only
// copy code (<recordId>:<n>) cannot be derived from a public URL.
export const publicIdFor = (secret, id) => createHash('sha256').update(`${secret}:${id}`).digest('base64url').slice(0, 22);

function bookCard({ record: b, active, copies, available }, staff, classificationLabel, secret) {
  const tone = (b.title.codePointAt(0) || 0) % 4;
  const detailHref = `/katalog/${publicIdFor(secret, b.id)}`;
  return `<article class="card book-card"><div class="book-top"><a class="cover tone-${tone}" href="${detailHref}" aria-label="Detail ${esc(b.title)}">${esc(initials(b.title))}</a><div class="book-title"><h3><a class="book-link" href="${detailHref}">${esc(b.title)}</a></h3><p>${esc(b.author)}</p></div></div>
    <div class="book-meta"><span class="badge">${esc(b.kind !== demoKind && b.classification ? classificationLabel(b.classification) : kindLabel(b.kind))}</span>${b.kind === 'book' ? `<span class="badge ${available ? 'accent' : 'warn'}">${available ? 'Tersedia' : active.length ? 'Dipinjam' : 'Tidak tersedia'}</span>${staff ? `<small>${numberLabel(available)} dari ${numberLabel(copies)} tersedia</small>` : ''}` : '<span class="badge">Tidak dipinjamkan</span>'}</div>
    ${b.publisher || b.year || b.isbn ? `<p class="book-extra">${[b.publisher, b.year, b.isbn && `ISBN ${b.isbn}`].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
    ${b.shelf && b.kind !== demoKind ? `<p class="book-extra">Lokasi · ${esc(b.shelf)}</p>` : ''}
    ${staff && b.kind !== demoKind ? `<p class="book-extra"><a href="${detailHref}/edit">Edit buku &amp; status eksemplar</a></p>` : ''}${staff && b.kind === 'book' ? copiesView(b, active) : ''}</article>`;
}
export const bookGrid = (items, { staff = false, classificationLabel = value => value, secret = '' } = {}) => `<div class="bookgrid">${items.map(item => bookCard(item, staff, classificationLabel, secret)).join('')}</div>`;
export const searchBox = (q, placeholder, id) => `<div class="search">${icon('search')}<input type="search" name="q" maxlength="255" ${id ? `id="${id}"` : 'aria-label="Cari koleksi"'} value="${esc(q)}" placeholder="${placeholder}"></div>`;

export const CATALOG_PAGE_SIZE = 36;

// Theme previews use their own fixed first page and bounded filter options.
export function catalogView(items, query, staff, secret = '', { previewLimit = 0 } = {}) {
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
  // Ignore invalid class values. A category is always exact, even when it is one digit.
  const ddcClass = isDdcClass(query.kelas) ? query.kelas : '';
  const matchesCategory = value => (!category || value === category) && (!ddcClass || ddcClassOf(value) === ddcClass);
  const newest = query.sort === 'terbaru';
  const inStock = query.tersedia === '1';
  const valuesFor = key => [...new Set((previewLimit ? matches.slice(0, previewLimit) : items).map(({ record }) => record[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
  const options = (values, selected, label = v => v) => values.map(value => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(label(value))}</option>`).join('');
  const matches = items.filter(({ record: b, available }) => (!kind || b.kind === kind) && matchesCategory(b.classification) && (!inStock || available > 0) && matchesText(b))
    .sort((a, b) => (newest ? yearOrder : titleOrder)(a.record, b.record));
  const page = pageWindow(matches.length, previewLimit || CATALOG_PAGE_SIZE, previewLimit ? 1 : query.page);
  const filters = Object.fromEntries(Object.entries({ q, kind, kategori: category, sort: newest ? 'terbaru' : '', tersedia: inStock ? '1' : '' }).filter(([, value]) => value));
  let classFilter = '';
  if (ddcClass) {
    const otherFilters = new URLSearchParams(filters).toString();
    const href = otherFilters ? `/katalog?${otherFilters}` : '/katalog';
    const label = esc(ddcClassLabel(ddcClass));
    classFilter = `<a class="btn ghost" href="${esc(href)}" aria-label="Hapus filter kelas: ${label}">Kelas: ${label} ×</a>`;
    filters.kelas = ddcClass;
  }
  return `<form class="card catalog-form" method="get" action="/katalog">
    ${ddcClass ? `<input type="hidden" name="kelas" value="${ddcClass}">` : ''}
    <div class="catalog-query"><label for="catalog-search">Cari koleksi</label>${searchBox(q, 'Judul, pengarang, penerbit, atau ISBN…', 'catalog-search')}</div>
    <div><label for="catalog-kind">Jenis</label><select id="catalog-kind" name="kind"><option value="">Semua jenis</option>${options(valuesFor('kind'), kind, kindLabel)}</select></div>
    <div><label for="catalog-category">Kategori</label><select id="catalog-category" name="kategori"><option value=""${category ? '' : ' selected'}>Semua kategori</option>${options(valuesFor('classification'), category)}</select></div>
    <div><label for="catalog-sort">Urutkan</label><select id="catalog-sort" name="sort"><option value="judul">Judul (A–Z)</option><option value="terbaru"${newest ? ' selected' : ''}>Terbaru (tahun terbit)</option></select></div>
    <label class="stock-toggle"><input name="tersedia" type="checkbox" value="1"${inStock ? ' checked' : ''}> Hanya tersedia</label><div class="action-row filter-actions">${classFilter}<button class="primary">Terapkan</button>${q || kind || category || ddcClass || newest || inStock ? '<a class="btn ghost" href="/katalog">Atur ulang</a>' : ''}</div></form>
    <p class="results-count">${previewLimit && matches.length > previewLimit ? `Pratinjau menampilkan ${numberLabel(previewLimit)} dari ${numberLabel(matches.length)} judul (total katalog ${numberLabel(items.length)}); tema yang sama berlaku untuk seluruh katalog.` : `${numberLabel(matches.length)} dari ${numberLabel(items.length)} judul`}</p>
    ${matches.length ? bookGrid(matches.slice(page.start, page.end), { staff, secret }) : `<div class="card empty-state"><h3>${items.length ? 'Tidak ada buku yang cocok.' : 'Belum ada koleksi.'}</h3><p>${items.length ? 'Coba kata kunci lain atau atur ulang filter.' : 'Koleksi akan tampil di sini setelah ditambahkan.'}</p></div>`}
    ${previewLimit ? '' : pageLinks('/katalog', filters, page, 'Halaman katalog')}`;
}

export function publicCatalog(cfg, content) {
  const intro = '<p class="eyebrow">Katalog Publik</p><h1>Jelajahi Koleksi</h1><p class="text2">Cari bacaan dan lihat ketersediaannya di perpustakaan.</p>';
  const editorial = heroVariant(resolveTheme(cfg.theme)) === 'editorial';
  return shell('Katalog', siteFrame(publicHeader(cfg, '/katalog'), `<main class="wrap content${editorial ? ' editorial-catalog' : ''}" id="content">${editorial ? `<div class="editorial-catalog-intro">${intro}</div>` : intro}${content}</main>${publicFooter(cfg)}`), cfg.theme);
}

export const addBookPanel = `<details class="card member-add"><summary>+ Tambah Koleksi</summary><form method="post" action="/api/records" id="add-record" hidden>
  <div class="form-grid"><div class="field"><label for="record-title">Judul</label><input id="record-title" name="title" required></div><div class="field"><label for="record-author">Pengarang</label><input id="record-author" name="author" required></div><div class="field"><label for="record-publisher">Penerbit</label><input id="record-publisher" name="publisher"></div><div class="field"><label for="record-year">Tahun</label><input id="record-year" name="year" inputmode="numeric"></div><div class="field"><label for="record-isbn">ISBN</label><input id="record-isbn" name="isbn"></div><div class="field"><label for="record-classification">Klasifikasi (DDC)</label><input id="record-classification" name="classification" placeholder="813"></div><div class="field"><label for="record-shelf">Rak / lokasi</label><input id="record-shelf" name="shelf" maxlength="64" placeholder="Rak A1"></div><div class="field"><label for="record-copies">Eksemplar</label><input id="record-copies" name="copies" type="number" min="1" value="1"></div><div class="field"><label for="record-document">Tautan dokumen/PDF (https)</label><input id="record-document" name="documentUrl" type="url" placeholder="https://…"></div></div><button class="primary">Simpan Koleksi</button> <span class="danger" role="alert"></span></form><noscript><p class="hint">Aktifkan JavaScript untuk menambah satu judul, atau gunakan impor CSV / JSON.</p></noscript></details>
  <script>{const form=document.getElementById('add-record');form.hidden=false;form.addEventListener('submit',async event=>{event.preventDefault();const button=form.querySelector('button'),message=form.querySelector('[role=alert]');if(button.disabled)return;button.disabled=true;message.textContent='';try{const response=await fetch(form.action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});if(response.status===400){message.textContent=await response.text();button.disabled=false;return;}if(!response.ok)throw new Error();location.assign('/katalog');}catch{message.textContent='Penyimpanan tidak terkonfirmasi. Periksa katalog sebelum mencoba lagi.';button.disabled=false;}});}</script>`;

export function citationFor(b) {
  const parts = [`${b.author} (${b.year || 't.t.'}).`, `${b.title}.`];
  if (b.publisher) parts.push(`${b.publisher}.`);
  if (b.isbn) parts.push(`ISBN ${b.isbn}.`);
  return parts.join(' ');
}

export function bookDetail(cfg, item, related = []) {
  const { record: b, active, copies, available } = item;
  const tone = (b.title.codePointAt(0) || 0) % 4;
  const documentUrl = validDocumentUrl(b.documentUrl);
  const ddcClass = ddcClassOf(b.classification || '');
  const rows = [
    ['Pengarang', b.author], ['Penerbit', b.publisher], ['Tahun terbit', b.year],
    ['ISBN', b.isbn], ['Klasifikasi', b.classification && `${b.classification}${ddcClass ? ` · ${ddcClassLabel(ddcClass)}` : ''}`],
    ['Jenis', kindLabel(b.kind)], ['Rak / lokasi', b.shelf]
  ].filter(([, v]) => v !== undefined && v !== null && v !== '');
  const availability = b.kind === 'book'
    ? `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.75rem;margin:1rem 0"><div class="stat"><div class="num">${numberLabel(copies)}</div><div class="lbl">Total eksemplar</div></div><div class="stat"><div class="num">${numberLabel(available)}</div><div class="lbl">Tersedia</div></div><div class="stat"><div class="num">${numberLabel(active.length)}</div><div class="lbl">Sedang dipinjam</div></div></div><p><span class="badge ${available ? 'accent' : 'warn'}">${available ? 'Tersedia untuk dipinjam' : active.length >= copies ? 'Semua eksemplar sedang dipinjam' : 'Tidak tersedia untuk dipinjam'}</span></p>`
    : '<p><span class="badge">Tidak dipinjamkan</span></p>';
  const content = `<nav style="margin-bottom:1rem;color:var(--muted)" aria-label="Breadcrumb"><a href="/">Beranda</a> / <a href="/katalog">Katalog</a> / <span aria-current="page">${esc(b.title)}</span></nav>
  <article class="card" style="display:grid;grid-template-columns:auto minmax(0,1fr);gap:1.25rem;align-items:start"><span class="cover tone-${tone}" style="width:110px;height:150px;font-size:2rem" aria-hidden="true">${esc(initials(b.title))}</span>
  <div style="min-width:0"><p class="eyebrow">Detail Koleksi</p><h1>${esc(b.title)}</h1><p style="color:var(--muted);font-size:1.05rem">${esc(b.author)}</p>
  ${availability}
  ${documentUrl ? `<p><a class="btn primary" href="${esc(documentUrl)}" target="_blank" rel="noopener noreferrer">Baca dokumen (PDF) ${icon('arrow')}</a></p>` : ''}
  <dl style="display:grid;grid-template-columns:repeat(auto-fit,minmax(10rem,1fr));gap:.6rem 1.5rem;margin:1rem 0">${rows.map(([k, v]) => `<div><dt style="color:var(--muted);font-size:.8rem">${esc(k)}</dt><dd style="margin:0;font-weight:600">${esc(v)}</dd></div>`).join('')}</dl>
  <section><h2>Sitasi</h2><textarea readonly rows="3" style="width:100%;padding:.7rem" aria-label="Sitasi siap salin">${esc(citationFor(b))}</textarea></section>
  </div></article>
  ${related.length ? `<section style="margin-top:1.5rem"><h2>Koleksi Terkait</h2>${bookGrid(related, { secret: cfg.appSecret })}</section>` : ''}`;
  const editorial = heroVariant(resolveTheme(cfg.theme)) === 'editorial';
  return shell(b.title, siteFrame(publicHeader(cfg, '/katalog'), `<main class="wrap content${editorial ? ' editorial-catalog' : ''}" id="content">${content}</main>${publicFooter(cfg)}`), cfg.theme);
}

const STATUS_LABEL = { rusak: 'Rusak', hilang: 'Hilang', referensi: 'Referensi (tidak dipinjamkan)' };
export function bookEditView(record, active, version) {
  const activeCopies = new Set(active.map(l => l.copyNumber));
  const rows = Array.from({ length: copiesOf(record) }, (_, i) => i + 1).map(n => {
    const status = copyStatusOf(record, n);
    const onLoan = activeCopies.has(n);
    const code = record.copyCodes?.[n - 1];
    return `<div class="field"><label for="status-${n}">Eksemplar ${n}${code ? ` · <code>${esc(code)}</code>` : ''}${onLoan ? ' (sedang dipinjam)' : ''}</label><select id="status-${n}" name="status_${n}"${onLoan ? ' disabled' : ''}><option value=""${!status ? ' selected' : ''}>${onLoan ? 'Sedang dipinjam' : 'Tersedia dipinjam'}</option>${Object.entries(STATUS_LABEL).map(([v, label]) => `<option value="${v}"${status === v ? ' selected' : ''}>${label}</option>`).join('')}</select></div>`;
  }).join('');
  const field = (label, name, value = '', attrs = '') => `<div class="field"><label for="edit-${name}">${label}</label><input id="edit-${name}" name="${name}" value="${esc(value ?? '')}" ${attrs}></div>`;
  return `<form class="card" method="post"><input type="hidden" name="recordVersion" value="${esc(version)}"><h3>Edit Buku</h3><div class="form-grid">
    ${field('Judul', 'title', record.title, 'required maxlength="255"')}
    ${field('Pengarang', 'author', record.author, 'required maxlength="255"')}
    ${field('Penerbit', 'publisher', record.publisher)}
    ${field('Tahun', 'year', record.year, 'inputmode="numeric"')}
    ${field('ISBN', 'isbn', record.isbn)}
    ${field('Klasifikasi (DDC)', 'classification', record.classification)}
    ${field('Rak / lokasi', 'shelf', record.shelf, 'maxlength="64" placeholder="Rak A1"')}
    ${field('Jumlah eksemplar', 'copies', copiesOf(record), `type="number" min="${record.copyCodes?.length || 1}" max="100000" required`)}
    ${field('Tautan dokumen/PDF (https)', 'documentUrl', record.documentUrl, 'type="url" placeholder="https://…"')}
    </div><h3>Status Eksemplar</h3><div class="form-grid">${rows}</div>
    <p class="hint">Eksemplar rusak/hilang/referensi tetap tampil di katalog tetapi tidak dapat dipinjam dan tidak dihitung tersedia.</p>
    <button class="primary">Simpan Perubahan</button> <a class="btn ghost" href="/katalog">Kembali</a></form>`;
}
