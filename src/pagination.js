import { esc, numberLabel } from './ui.js';

// One-based URLs and zero-based, half-open ranges for Array.slice.
export function pageWindow(total, size, requested) {
  const pages = Math.max(1, Math.ceil(total / size));
  const value = Number(requested);
  const page = Number.isSafeInteger(value) && value > 0 ? Math.min(value, pages) : 1;
  const start = (page - 1) * size;
  return { page, pages, start, end: Math.min(start + size, total) };
}

export function pageLinks(path, filters, { page, pages }, label) {
  if (pages === 1) return '';
  const link = (target, text, rel = '') => {
    const params = new URLSearchParams(filters);
    params.set('page', target);
    return `<a class="btn ghost"${rel ? ` rel="${rel}"` : ''} href="${path}?${esc(params.toString())}">${text}</a>`;
  };
  return `<nav class="toolbar print-actions" aria-label="${esc(label)}" style="margin-top:1rem">
    ${page > 2 ? link(1, 'Pertama') : ''}
    ${page > 1 ? link(page - 1, 'Sebelumnya', 'prev') : ''}
    <span aria-current="page">Halaman ${numberLabel(page)} dari ${numberLabel(pages)}</span>
    ${page < pages ? link(page + 1, 'Berikutnya', 'next') : ''}
    ${page < pages - 1 ? link(pages, 'Terakhir') : ''}
  </nav>`;
}
