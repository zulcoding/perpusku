import { code128Svg } from './code128.js';
import { copiesOf, copyCode } from './circulation.js';
import { esc } from './ui.js';
import { isDemoRecord } from './demo-record.js';

// Printable Code 128 labels (copy labels + member cards). Staff-only pages;
// the codes printed here are exactly what the camera/USB scanner resolves.
export const PRINT_CAP = 600;

const printStyle = `<style>
  .print-sheet{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
  .print-label{border:1px dashed #999;border-radius:8px;padding:10px 12px;background:#fff;color:#111}
  .print-label .lib{font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#444}
  .print-label .ttl{font-weight:700;line-height:1.25;margin:2px 0}
  .print-label .sub{font-size:12px;color:#333}
  .print-label .barcode{width:100%;height:48px;display:block;margin:6px 0 2px}
  .print-label .code{font-family:ui-monospace,monospace;font-size:11px;text-align:center;word-break:break-all}
  .member-card{border:1.5px solid #333}
  .member-card .ttl{font-size:18px}
  @media print{
    header,nav,.staff-header,.site-header,.print-actions,.page-intro{display:none!important}
    body{background:#fff!important}
    .print-sheet{grid-template-columns:repeat(3,1fr);gap:8px}
    .print-label{break-inside:avoid;border-color:#bbb}
  }
</style>`;

const safeBarcode = (code, label) => {
  try { return code128Svg(code, { label }); }
  catch { return '<p class="sub">Barcode tidak dapat dibuat untuk kode ini; ketik kodenya manual.</p>'; }
};

const toolbar = (count, total, noun) => `<div class="action-row print-actions" style="margin-bottom:14px">
  <button class="btn primary" onclick="window.print()">Cetak ${count} ${noun}</button>
  ${total > count ? `<span class="badge warn">Ditampilkan ${count} dari ${total}; persempit koleksi/anggota untuk mencetak sisanya.</span>` : ''}
</div>`;

export function copyLabelsView(cfg, records) {
  const books = records.filter(record => record.kind === 'book' && !isDemoRecord(record));
  const labels = [];
  for (const record of books) {
    for (let copy = 1; copy <= copiesOf(record) && labels.length < PRINT_CAP; copy++) {
      labels.push({ record, code: copyCode(record.id, copy) });
    }
  }
  const total = books.reduce((sum, record) => sum + copiesOf(record), 0);
  if (!labels.length) return `${printStyle}<div class="card empty-state"><h3>Belum ada eksemplar buku.</h3><p>Tambahkan koleksi dulu, lalu cetak labelnya di sini.</p></div>`;
  return `${printStyle}${toolbar(labels.length, total, 'label')}
  <div class="print-sheet">${labels.map(({ record, code }) => `<article class="print-label">
    <div class="lib">${esc(cfg.libraryName)}</div>
    <div class="ttl">${esc(record.title)}</div>
    <div class="sub">${esc(record.author)}${record.classification ? ` · ${esc(record.classification)}` : ''}</div>
    ${safeBarcode(code, `Barcode eksemplar ${code}`)}
    <div class="code">${esc(code)}</div>
  </article>`).join('')}</div>`;
}

export function memberCardsView(cfg, members) {
  const sorted = [...members].sort((a, b) => a.name.localeCompare(b.name, 'id'));
  const cards = sorted.slice(0, PRINT_CAP);
  if (!cards.length) return `${printStyle}<div class="card empty-state"><h3>Belum ada anggota.</h3><p>Daftarkan anggota dulu, lalu cetak kartunya di sini.</p></div>`;
  return `${printStyle}${toolbar(cards.length, sorted.length, 'kartu')}
  <div class="print-sheet">${cards.map(member => `<article class="print-label member-card">
    <div class="lib">Kartu Anggota · ${esc(cfg.libraryName)}</div>
    <div class="ttl">${esc(member.name)}</div>
    ${safeBarcode(member.code, `Barcode kartu anggota ${member.code}`)}
    <div class="code">${esc(member.code)}</div>
  </article>`).join('')}</div>`;
}
