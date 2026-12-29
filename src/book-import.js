const MAX_ROWS = 5000;
const MAX_TEXT = { title: 255, author: 255, publisher: 255, isbn: 32, classification: 128 };
const aliases = {
  title: ['judul', 'title'], author: ['pengarang', 'author', 'penulis'], publisher: ['penerbit', 'publisher'],
  year: ['tahun', 'year', 'tahun_terbit', 'publication_year'], isbn: ['isbn'],
  shelf: ['rak', 'shelf', 'lokasi_rak'],
  classification: ['klasifikasi', 'classification', 'kelas'], copies: ['eksemplar', 'copies', 'jumlah'],
  documentUrl: ['document_url', 'documenturl', 'pdf_url', 'pdfurl', 'link_pdf', 'tautan_pdf', 'dokumen_url']
};

const keyName = value => String(value ?? '').replace(/^\uFEFF/, '').trim().toLowerCase().replace(/[ -]+/g, '_');
const itemCodeAliases = ['kode_eksemplar', 'item_code', 'barcode', 'nomor_induk', 'copycode'];
export const isItemCodeColumn = key => itemCodeAliases.includes(keyName(key));
const fieldByAlias = new Map(Object.entries(aliases).flatMap(([field, keys]) => keys.map(key => [key, field])));
function resolveBookFields(input, strictAliases) {
  const entries = Object.entries(input).map(([key, value]) => [keyName(key), value]);
  const values = {};
  if (!strictAliases) {
    const normalized = new Map(entries);
    for (const [field, keys] of Object.entries(aliases)) {
      values[field] = normalized.get(keys.find(key => normalized.has(key)));
    }
    return { values };
  }
  // Inspect each original field so normalized JSON keys cannot shadow one another.
  for (const [key, value] of entries) {
    const field = fieldByAlias.get(key);
    if (!field) continue;
    const trimmed = String(value ?? '').trim();
    if (!trimmed) continue;
    if (values[field] !== undefined && values[field] !== trimmed) return { conflict: aliases[field][0] };
    values[field] = trimmed;
  }
  return { values };
}
const text = (value, max) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);

// PDF/document links are external https URLs only (issue #15): never upload,
// never javascript:/data:/http:, never credentials embedded in the URL.
export function validDocumentUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw || raw.length > 2048) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !url.hostname.includes('.') || url.username || url.password || url.href.length > 2048) return '';
    return url.href;
  } catch { return ''; }
}

export function normalizeBook(input, row, { strictAliases = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { error: { row, reason: 'baris harus berupa objek buku' } };
  const { values, conflict } = resolveBookFields(input, strictAliases);
  if (conflict) return { error: { row, reason: `Kolom alias untuk ${conflict} berisi nilai berbeda.` } };
  const title = text(values.title, MAX_TEXT.title);
  const author = text(values.author, MAX_TEXT.author);
  const publisher = text(values.publisher, MAX_TEXT.publisher);
  const isbn = text(values.isbn, MAX_TEXT.isbn).replace(/[\s-]/g, '').toUpperCase();
  const classification = text(values.classification, MAX_TEXT.classification);
  const shelf = String(values.shelf ?? '').trim();
  if (shelf.length > 64) return { error: { row, reason: 'rak terlalu panjang (maks. 64)' } };
  const { year: rawYear, copies: rawCopies, documentUrl: rawDocumentUrl } = values;
  const documentUrl = validDocumentUrl(rawDocumentUrl);
  if (rawDocumentUrl !== undefined && rawDocumentUrl !== null && String(rawDocumentUrl).trim() !== '' && !documentUrl) return { error: { row, reason: 'tautan dokumen harus URL https yang valid' } };
  if (!title) return { error: { row, reason: 'judul wajib diisi' } };
  if (!author) return { error: { row, reason: 'pengarang wajib diisi' } };
  if (String(values.title ?? '').trim().length > MAX_TEXT.title) return { error: { row, reason: 'judul terlalu panjang (maks. 255)' } };
  if (String(values.author ?? '').trim().length > MAX_TEXT.author) return { error: { row, reason: 'pengarang terlalu panjang (maks. 255)' } };
  if (isbn && !/^(?:\d{9}[\dX]|\d{13})$/.test(isbn)) return { error: { row, reason: 'ISBN harus 10 atau 13 digit' } };
  if (isbn && !validIsbn(isbn)) return { error: { row, reason: 'checksum ISBN tidak valid' } };
  let year = null;
  if (rawYear !== undefined && rawYear !== null && String(rawYear).trim() !== '') {
    year = Number(rawYear);
    if (!Number.isInteger(year) || year < 1000 || year > new Date().getFullYear() + 1) return { error: { row, reason: 'tahun tidak valid' } };
  }
  let copies = 1;
  if (rawCopies !== undefined && rawCopies !== null && String(rawCopies).trim() !== '') {
    copies = Number(rawCopies);
    if (!Number.isInteger(copies) || copies < 1 || copies > 100000) return { error: { row, reason: 'eksemplar harus bilangan 1–100000' } };
  }
  return { record: { _row: row, title, author, publisher, year, isbn, classification, copies, ...(shelf ? { shelf } : {}), ...(documentUrl ? { documentUrl } : {}), kind: 'book' } };
}

function validIsbn(isbn) {
  if (isbn.length === 13) return isbn.split('').reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1), 0) % 10 === 0;
  const sum = isbn.split('').reduce((total, digit, index) => total + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0);
  return sum % 11 === 0;
}

function csvSeparator(input) {
  // Count only unquoted separators in the header, not quoted column text.
  let quoted = false, commas = 0, semicolons = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') quoted = !quoted;
    else if (!quoted) {
      if (char === '\r' || char === '\n') break;
      if (char === ',') commas++;
      if (char === ';') semicolons++;
    }
  }
  return semicolons > commas ? ';' : ',';
}

export function parseCsv(source) {
  const input = String(source ?? '').replace(/^\uFEFF/, '');
  const separator = csvSeparator(input);
  const rows = []; let cells = []; let cell = ''; let quoted = false; let closed = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') { quoted = false; closed = true; }
      else cell += char;
    } else if (char === separator || char === '\n' || char === '\r') {
      cells.push(cell); cell = ''; closed = false;
      if (char !== separator) {
        rows.push(cells); cells = [];
        if (char === '\r' && input[i + 1] === '\n') i++;
      }
    } else if (closed) {
      throw new Error('Kutip penutup CSV harus diikuti pemisah atau akhir baris');
    } else if (char === '"') {
      if (cell.length) throw new Error('CSV hanya mengizinkan kutip pembuka di awal kolom');
      quoted = true;
    } else cell += char;
  }
  if (quoted) throw new Error('CSV memiliki kutip yang tidak ditutup');
  if (closed || cell.length || cells.length) { cells.push(cell); rows.push(cells); }
  while (rows.length && rows[rows.length - 1].every(v => !v.trim())) rows.pop();
  if (rows.length < 2) throw new Error('CSV harus memiliki header dan sedikitnya satu baris data');
  const headers = rows[0].map(keyName);
  if (new Set(headers).size !== headers.length) throw new Error('nama kolom CSV tidak boleh berulang');
  if (!headers.includes('judul') && !headers.includes('title')) throw new Error('header judul tidak ditemukan');
  if (!headers.some(h => ['pengarang', 'author', 'penulis'].includes(h))) throw new Error('header pengarang tidak ditemukan');
  const itemCsv = headers.some(isItemCodeColumn);
  return rows.slice(1).filter(row => row.some(v => v.trim())).map((row, index) => {
    // Check the parsed cells before mapping can discard or pad any fields.
    if (itemCsv && row.length !== headers.length) {
      throw new Error(`Baris ${index + 1}: jumlah kolom CSV tidak sesuai dengan header (${row.length}, seharusnya ${headers.length}).`);
    }
    return Object.fromEntries(headers.map((header, column) => [header, row[column] ?? '']));
  });
}

function parseImportJson(source) {
  let parsed;
  try { parsed = JSON.parse(source); } catch { throw new Error('JSON tidak valid'); }
  const objects = [];
  for (const [token] of source.matchAll(/[{}]|"(?:[^"\\]|\\.)*"\s*:?/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      const keys = objects.at(-1);
      if (keys.has(key)) throw new Error('Nama properti JSON tidak boleh berulang dalam satu objek.');
      keys.add(key);
    }
  }
  return parsed;
}

export function parseImport(textContent, format = '') {
  const source = String(textContent ?? ''); const type = String(format).toLowerCase();
  let rows;
  if (type.includes('json') || (!type.includes('csv') && /^[\s\uFEFF]*[\[{]/.test(source))) {
    const parsed = parseImportJson(source.replace(/^\uFEFF/, ''));
    rows = Array.isArray(parsed) ? parsed : parsed?.books || parsed?.buku;
    if (!Array.isArray(rows)) throw new Error('JSON harus berupa array atau objek dengan properti books/buku');
  } else rows = parseCsv(source);
  if (!rows.length) throw new Error('tidak ada baris buku untuk diimpor');
  if (rows.length > MAX_ROWS) throw new Error(`maksimal ${MAX_ROWS} baris per impor`);
  return rows;
}

export const SAMPLE_BOOKS = [
  ['Laskar Pelangi','Andrea Hirata','Bentang Pustaka',2005,'9789793062792','899.221',4],
  ['Bumi Manusia','Pramoedya Ananta Toer','Lentera Dipantara',2005,'9789799731234','899.221',3],
  ['Negeri 5 Menara','Ahmad Fuadi','Gramedia Pustaka Utama',2009,'9789792248616','899.221',5],
  ['Ronggeng Dukuh Paruk','Ahmad Tohari','Gramedia Pustaka Utama',2011,'9789792298413','899.221',2],
  ['Perahu Kertas','Dee Lestari','Bentang Pustaka',2009,'9789791227780','899.221',4],
  ['Pulang','Tere Liye','Republika Penerbit',2015,'9786020822129','899.221',5],
  ['Cantik Itu Luka','Eka Kurniawan','Gramedia Pustaka Utama',2015,'9786020312583','899.221',3],
  ['Laut Bercerita','Leila S. Chudori','Kepustakaan Populer Gramedia',2017,'9786024246945','899.221',4],
  ['Filosofi Teras','Henry Manampiring','Kompas',2018,'9786024125189','158.1',5],
  ['Sebuah Seni untuk Bersikap Bodo Amat','Mark Manson','Grasindo',2018,'9786024526986','158.1',4],
  ['Atomic Habits','James Clear','Gramedia Pustaka Utama',2019,'9786020633176','158.1',6],
  ['Sapiens: Riwayat Singkat Umat Manusia','Yuval Noah Harari','Kepustakaan Populer Gramedia',2017,'9786024244163','909',3],
  ['Madilog','Tan Malaka','Narasi',2014,'9789791683319','181.16',2],
  ['Indonesia Menggugat','Soekarno','Media Pressindo',2017,'9789799116130','959.8',2],
  ['Sejarah Indonesia Modern 1200–2008','M.C. Ricklefs','Serambi',2008,'9789790241152','959.8',3],
  ['Matematika untuk SD/MI Kelas VI','Gunanto dan Dhesy Adhalia','Erlangga',2016,'9786022989868','372.7',8],
  ['Ilmu Pengetahuan Alam SMP Kelas VIII','Siti Zubaidah dkk.','Kemdikbud',2017,'9786022823148','500',8],
  ['Kamus Besar Bahasa Indonesia','Badan Pengembangan dan Pembinaan Bahasa','Balai Pustaka',2018,'9786024371715','499.221',2],
  ['Ensiklopedia Sains untuk Pelajar','Tim Redaksi','Bhuana Ilmu Populer',2019,'9786232160989','503',3],
  ['Dongeng Nusantara Pilihan','Kak Yudi','Bintang Indonesia',2020,'9786022188490','398.209598',5]
].map(([title, author, publisher, year, isbn, classification, copies], index) => ({ _row: index + 1, title, author, publisher, year, isbn, classification, copies, kind: 'book' }));

export const IMPORT_LIMIT_BYTES = 2 * 1024 * 1024;
export const IMPORT_CHUNK_SIZE = 100;
