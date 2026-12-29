// Item CSVs use one row per physical copy. Keep this separate from the
// title importer, which intentionally drops duplicate bibliography rows.
import { isItemCodeColumn, normalizeBook } from './book-import.js';

const clean = value => String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
export function recordKey(record) {
  const isbn = String(record.isbn || '').replace(/[^0-9X]/gi, '').toUpperCase();
  return isbn ? 'isbn:' + isbn : JSON.stringify([clean(record.title), clean(record.author)]);
}

const codeColumns = row => Object.keys(row || {}).filter(isItemCodeColumn);
export const hasItemCodes = rows => rows.some(row => codeColumns(row).length > 0);

const metadataFields = ['kind', 'title', 'author', 'publisher', 'year', 'isbn', 'classification', 'shelf', 'documentUrl'];
// MariaDB omits NULL fields on read; the normalized import may use empty
// strings instead. Copy status and generated copies are not part of the upload.
const sameMetadata = (a, b) => metadataFields.every(key => (a[key] ?? '') === (b[key] ?? ''));
// A code's index identifies a physical copy; only letter case may differ.
const sameCodes = (a, b) => Array.isArray(a) && a.length === b.length
  && a.every((code, index) => code.toUpperCase() === b[index].toUpperCase());

// Reserve the generated record:number syntax and ISBN-shaped scans so
// staff never get a different physical copy when scanning an old label.
export const ITEM_CODE_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_./-]{0,63}$/;
export function validItemCode(value) {
  return typeof value === 'string' && ITEM_CODE_PATTERN.test(value)
    && !/^(?:\d{9}[\dX]|\d{13})$/i.test(value.replace(/-/g, ''));
}
export function checkItemCodes(records) {
  const used = new Set();
  for (const record of records) {
    if (record.copyCodes == null) continue;
    if (!Array.isArray(record.copyCodes) || record.kind !== 'book' || record.copyCodes.length > (record.copies ?? 1)) throw new Error('invalid backup item codes');
    for (const code of record.copyCodes) {
      if (!validItemCode(code) || used.has(code.toUpperCase())) throw new Error('invalid or duplicate backup item code');
      used.add(code.toUpperCase());
    }
  }
  return used;
}

function reject(row, reason) {
  throw Object.assign(new Error(reason), { code: 'ITEM_IMPORT', row });
}

export function groupItems(rows) {
  const groups = new Map(), used = new Set();
  for (const [idx, input] of rows.entries()) {
    const row = idx + 1;
    const { record, error } = normalizeBook(input, row, { strictAliases: true });
    if (error) reject(row, error.reason);
    const keys = codeColumns(input);
    if (keys.length !== 1 || typeof input[keys[0]] !== 'string') reject(row, 'Gunakan satu kolom kode_eksemplar bertipe teks untuk setiap baris.');
    const code = input[keys[0]].trim();
    if (!validItemCode(code)) reject(row, 'Kode eksemplar harus unik, 1–64 karakter huruf/angka atau . / - _, dan tidak boleh menyerupai ISBN.');
    if (used.has(code.toUpperCase())) reject(row, 'Kode eksemplar berulang dalam berkas.');
    used.add(code.toUpperCase());
    if (record.copies !== 1) reject(row, 'Gunakan satu baris untuk setiap kode eksemplar. Kosongkan kolom jumlah atau isi 1.');
    const key = recordKey(record);
    const { _row, ...fields } = record;
    const group = groups.get(key);
    if (group && !sameMetadata(group.fields, fields)) reject(row, 'Data judul atau rak berbeda pada kelompok yang sama. Periksa ISBN dan metadata.');
    if (!group) groups.set(key, { fields, codes: [code], firstRow: row });
    else group.codes.push(code);
  }
  return [...groups.values()].map(({ fields, codes, firstRow }) => ({ ...fields, _row: firstRow, copies: codes.length, copyCodes: codes }));
}

// Called with the write lock held. Ambiguous imports are rejected in full,
// including when another staff member has just imported one of the codes.
export function planItems(current, groups) {
  const used = checkItemCodes(current);
  checkItemCodes(groups);
  const titles = new Map();
  for (const book of current) {
    const key = recordKey(book);
    titles.set(key, titles.has(key) ? null : book);
  }
  const add = [];
  let skipped = 0;
  for (const { _row, ...book } of groups) {
    const key = recordKey(book);
    if (titles.has(key)) {
      const prior = titles.get(key);
      if (!prior || !sameMetadata(prior, book) || !sameCodes(prior.copyCodes, book.copyCodes)) {
        reject(_row, 'Judul sudah ada dengan data atau kode berbeda. Periksa koleksi sebelum mengimpor.');
      }
      skipped += book.copies;
      continue;
    }
    if (book.copyCodes.some(code => used.has(code.toUpperCase()))) reject(_row, 'Kode eksemplar telah dipakai judul lain.');
    add.push(book);
  }
  return { add, skipped };
}
