import { code128Svg } from './code128.js';
import { CirculationError, copiesOf, labelCode, isbnCode, resolveCopy } from './circulation.js';
import { esc } from './ui.js';
import { isDemoRecord } from './demo-record.js';
import { pageLinks, pageWindow } from './pagination.js';

// Inline barcodes can contain hundreds of rectangles. Bound the current
// batch without limiting which copies or members can be printed.
export const PRINT_CAP = 60;

const printStyle = `<style>
  .print-sheet{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(240px,100%),1fr));gap:12px}
  .print-label{min-width:0;overflow-wrap:anywhere;border:1px dashed #999;border-radius:8px;padding:10px 12px;background:#fff;color:#111}
  .print-label .lib{font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#444}
  .print-label .ttl{font-weight:700;line-height:1.25;margin:2px 0}
  .print-label .sub{font-size:12px;color:#333}
  .print-label .barcode{width:100%;height:48px;display:block;margin:6px 0 2px}
  .print-label .code{font-family:ui-monospace,monospace;font-size:11px;text-align:center;word-break:break-all}
  .print-label .single{display:block;margin-top:.6rem;font-size:.85rem;text-align:center;text-decoration:underline;color:#224789}
  .member-card{border:1.5px solid #333}
  .member-card .ttl{font-size:18px}
  @media print{
    header,nav,.topbar,.staff-header,.site-header,.print-actions,.page-intro,.print-label .single{display:none!important}
    body{background:#fff!important}
    .print-sheet{grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
    .print-label{break-inside:avoid;border-color:#bbb}
  }
</style>`;

const safeBarcode = (code, label) => {
  try { return code128Svg(code, { label }); }
  catch { return '<p class="sub">Barcode tidak dapat dibuat untuk kode ini. Ketik kodenya manual.</p>'; }
};

function toolbar(path, noun, placeholder, q, page, total, empty) {
  const count = page.end - page.start;
  const search = `<form class="toolbar print-actions" method="get" action="${path}">
    <div style="flex:1 1 16rem"><label for="print-search">${placeholder}</label><input id="print-search" type="search" name="q" maxlength="255" value="${esc(q)}"></div>
    <button class="ghost">Cari</button>${q ? `<a class="btn ghost" href="${path}">Atur ulang</a>` : ''}
  </form>`;
  if (!count) return `${search}<div class="card empty-state"><h3>${q ? 'Tidak ada hasil yang cocok.' : empty}</h3></div>`;
  return `${search}<div class="toolbar print-actions">
    <button class="btn primary" onclick="window.print()">Cetak ${count} ${noun}</button>
    ${total > count ? `<span>Ditampilkan ${count} dari ${total} · Urutan ${page.start + 1}–${page.end}</span>` : ''}
  </div>${pageLinks(path, q ? { q } : {}, page, 'Halaman cetak')}`;
}

const reprint = (path, code) => `<a class="single" href="${path}?q=${encodeURIComponent(code)}">Pilih untuk cetak satu</a>`;

function selectedCopy(books, q) {
  if (!q) return null;
  try { return resolveCopy(books, q); }
  catch (error) {
    // When a search is text or a multi-copy ISBN, show all matching books.
    if (error instanceof CirculationError) return null;
    throw error;
  }
}

export function copyLabelsView(cfg, records, query = {}) {
  const path = '/cetak/label';
  const q = (query.q || '').trim().slice(0, 255);
  const term = q.toLocaleLowerCase('id');
  const isbn = isbnCode(q);
  const books = records.filter(record => record.kind === 'book' && !isDemoRecord(record));
  // A scanned copy code should select exactly one label, even if the
  // title also matches part of another book's metadata.
  const exact = selectedCopy(books, q);
  const matches = exact ? [exact.record] : books.filter(r => !q || [r.title, r.author].some(v => v.toLocaleLowerCase('id').includes(term))
      || (isbn && isbnCode(r.isbn) === isbn))
    .sort((a, b) => a.title.localeCompare(b.title, 'id') || a.id.localeCompare(b.id));
  const total = exact ? 1 : matches.reduce((sum, record) => sum + copiesOf(record), 0);
  const page = pageWindow(total, PRINT_CAP, query.page);
  const labels = [];
  // Skip whole titles when seeking. A single title may have 100,000 copies.
  let skip = page.start;
  for (const record of matches) {
    if (skip >= copiesOf(record)) { skip -= copiesOf(record); continue; }
    const last = exact?.copyNumber ?? copiesOf(record);
    for (let copy = exact?.copyNumber ?? skip + 1; copy <= last && labels.length < PRINT_CAP; copy++) {
      labels.push({ record, code: labelCode(record, copy) });
    }
    if (labels.length === PRINT_CAP) break;
    skip = 0;
  }
  const controls = toolbar(path, 'label', 'Judul, pengarang, ISBN, atau kode eksemplar', q, page, total, 'Belum ada eksemplar buku.');
  return `${printStyle}${controls}
  <div class="print-sheet">${labels.map(({ record, code }) => `<article class="print-label">
    <div class="lib">${esc(cfg.libraryName)}</div>
    <div class="ttl">${esc(record.title)}</div>
    <div class="sub">${[record.author, record.classification, record.shelf].filter(Boolean).map(esc).join(' · ')}</div>
    ${safeBarcode(code, `Barcode eksemplar ${code}`)}
    <div class="code">${esc(code)}</div>
    ${total > 1 ? reprint(path, code) : ''}
  </article>`).join('')}</div>`;
}

export function memberCardsView(cfg, members, query = {}) {
  const path = '/cetak/kartu-anggota';
  const q = (query.q || '').trim().slice(0, 255);
  const term = q.toLocaleLowerCase('id');
  const exact = q && members.find(m => m.code === q.toUpperCase());
  const sorted = exact ? [exact] : members.filter(m => !q || m.name.toLocaleLowerCase('id').includes(term) || m.code.toLowerCase().includes(term))
    .sort((a, b) => a.name.localeCompare(b.name, 'id') || a.code.localeCompare(b.code));
  const page = pageWindow(sorted.length, PRINT_CAP, query.page);
  const cards = sorted.slice(page.start, page.end);
  const controls = toolbar(path, 'kartu', 'Nama atau kode kartu anggota', q, page, sorted.length, 'Belum ada anggota.');
  return `${printStyle}${controls}
  <div class="print-sheet">${cards.map(member => `<article class="print-label member-card">
    <div class="lib">Kartu Anggota · ${esc(cfg.libraryName)}</div>
    <div class="ttl">${esc(member.name)}</div>
    ${safeBarcode(member.code, `Barcode kartu anggota ${member.code}`)}
    <div class="code">${esc(member.code)}</div>
    ${sorted.length > 1 ? reprint(path, member.code) : ''}
  </article>`).join('')}</div>`;
}
