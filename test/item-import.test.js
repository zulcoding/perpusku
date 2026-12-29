import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { resolveCopy } from '../src/circulation.js';
import { normalizeMemberCode, resolveCopy as resolveDeskCopy } from '../src/mcp/circulation.js';
import { parseCsv } from '../src/book-import.js';
import { groupItems, planItems } from '../src/item-import.js';
import { templateCsv } from '../src/import-ui.js';
import { FileStore, MySqlStore, hashPw, validateBackup } from '../src/store.js';
import { circulationView } from '../src/circulation-ui.js';

const csv = 'judul,pengarang,isbn,eksemplar,kode_eksemplar,rak\nBuku A,Penulis,9786021234563,1,E001,B2\nBuku A,Penulis,9786021234563,1,E002,B2';
const groups = groupItems(parseCsv(csv));
const demo = { title: 'Contoh', author: 'Tim', kind: 'demo' };
const config = { installed: true, profile: 'school', libraryName: 'Perpus Uji', appSecret: randomUUID() };

test('item format rejects ambiguous, duplicate, unlabeled, or incompatible stock', () => {
  expect(groupItems(parseCsv(templateCsv(true)))[0].copyCodes).toEqual(['E001', 'E002']);
  expect(groups).toHaveLength(1);
  expect(groups[0]).toMatchObject({ shelf: 'B2', copies: 2, copyCodes: ['E001', 'E002'] });
  for (const replacement of ['e001', '', '9786021234563', 'kode:2', 'E 001']) {
    expect(() => groupItems(parseCsv(csv.replace('E002', replacement)))).toThrow();
  }
  for (const bad of [csv.replace('E001,B2','E001,B3'), csv.replace('1,E001', '2,E001'), csv.replace('Buku A','Buku B')]) {
    expect(() => groupItems(parseCsv(bad))).toThrow();
  }
  expect(() => planItems([{ ...groups[0], copyCodes: undefined }], groups)).toThrow('Judul sudah ada');
  expect(() => planItems([{ ...groups[0], isbn: '' }], groups)).toThrow('Kode eksemplar');
});

async function withStaffImport(run) {
  const dir = await mkdtemp(join(tmpdir(), 'perpusku-item-'));
  try {
    const store = new FileStore(dir);
    await store.install(config, 'admin', hashPw('test-password'), demo);
    const app = createApp(store, { NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://library.example' });
    const headers = { origin: 'https://library.example' };
    const login = await app.request('/login', { method: 'POST', headers, body: new URLSearchParams({ username: 'admin', password: 'test-password' }) });
    expect(login.headers.get('set-cookie')).toContain('Secure');
    expect(login.headers.get('set-cookie')).toContain('Max-Age=43200');
    headers.cookie = login.headers.get('set-cookie').split(';')[0];
    const upload = (body, extra = '', type = 'text/csv') => app.request('/api/books/import' + extra, { method: 'POST', headers: { ...headers, 'content-type': type }, body });
    await run({ app, store, headers, upload });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('item CSV rejects extra or missing fields before saving any row, but accepts a quoted comma', () => withStaffImport(async ({ store, upload }) => {
  const before = await store.listRecords();
  const header = 'judul,pengarang,kode_eksemplar\n';
  const extra = await upload(header + 'Cerita, Desa,Penulis,E001');
  expect(extra.status).toBe(400);
  expect((await extra.json()).error).toContain('Baris 1: jumlah kolom CSV tidak sesuai dengan header (4, seharusnya 3)');
  const missing = await upload('\uFEFFTitle;Penulis;Item Code;Lokasi Rak\r\nBuku Baru;Penulis;E002;A1\r\n\r\nBuku Lain;Penulis;E003');
  expect(missing.status).toBe(400);
  expect((await missing.json()).error).toContain('Baris 2: jumlah kolom CSV tidak sesuai dengan header (3, seharusnya 4)');
  expect(await store.listRecords()).toEqual(before);

  const quoted = await upload('judul,pengarang,kode_eksemplar,rak\n\n"Cerita, Desa",Penulis,E001,\n\n');
  expect(quoted.status).toBe(200);
  expect(await quoted.json()).toMatchObject({ inserted: 1, copies: 1 });
  expect(resolveCopy(await store.listRecords(), 'E001').record).toMatchObject({ title: 'Cerita, Desa', author: 'Penulis' });
}));

test('malformed CSV quotes reject the upload before saving any record', () => withStaffImport(async ({ store, upload }) => {
  const before = await store.listRecords();
  const prefix = 'judul,pengarang,barcode,rak\r\nBuku Baru,Penulis,E002,A1\r\n';
  for (const barcode of ['E"009"', '"E009"tail', ' "E009"', '"E009" ', '"E009']) {
    const response = await upload(prefix + `Buku Quote,Penulis,${barcode},B2`);
    expect(response.status).toBe(400);
    expect((await response.json()).error.toLowerCase()).toContain('kutip');
    expect(await store.listRecords()).toEqual(before);
  }
}));

test('strict CSV still accepts escaped quotes, quoted separators and multiline values', () => {
  const records = parseCsv('\uFEFF"Title";"Penulis";"Barcode";"Catatan,,,,"\r\n"Desa; ""Damai""\r\nLestari";Penulis;"E009";"akhir"');
  expect(records).toEqual([{ title: 'Desa; "Damai"\r\nLestari', penulis: 'Penulis', barcode: 'E009', 'catatan,,,,': 'akhir' }]);
  expect(groupItems(records)[0]).toMatchObject({ title: 'Desa; "Damai" Lestari', copyCodes: ['E009'] });
});

test('conflicting shelf aliases cancel a retry batch before saving new titles', () => withStaffImport(async ({ store, upload }) => {
  expect((await upload('judul,pengarang,barcode,rak\nCerita Desa,Penulis,E001,B2')).status).toBe(200);
  const before = await store.listRecords();
  const response = await upload('judul,pengarang,barcode,rak,shelf\nBuku Baru,Penulis,E002,A1,\nCerita Desa,Penulis,E001,B2,C3');
  expect(response.status).toBe(422);
  expect(await response.json()).toMatchObject({ inserted: 0, copies: 0, details: {
    errors: [{ row: 2, reason: expect.stringContaining('rak') }],
  } });
  expect(await store.listRecords()).toEqual(before);
}));

test('duplicate JSON keys cannot hide a conflict or save earlier rows', () => withStaffImport(async ({ store, upload }) => {
  const before = await store.listRecords();
  const first = { judul: 'Buku Baru', pengarang: 'Penulis', barcode: 'E002' };
  const batch = fields => `[${JSON.stringify(first)},{"judul":"Cerita Desa","pengarang":"Penulis","barcode":"E001",${fields}}]`;
  const duplicates = [
    batch('"rak":"C3","rak":"B2","shelf":"B2"'),
    `{"buku":${batch('"rak":"C3","r\\u0061k":"B2"')}}`,
    `{"books":${batch('"barcode":"E003"')}}`,
    `{"books":[],"books":[${JSON.stringify(first)}]}`,
  ];
  for (const body of duplicates) {
    const response = await upload(body, '', 'application/json');
    expect(response.status).toBe(400);
    expect((await response.json()).error).toContain('berulang');
    expect(await store.listRecords()).toEqual(before);
  }
  const title = 'Cerita {"rak":"A1", "rak":"B2"}';
  const valid = [{ judul: title, pengarang: 'Penulis', barcode: 'E001', rak: 'B2', extra: { rak: 'C3' } }, first];
  expect((await upload(JSON.stringify({ books: valid }), '', 'application/json')).status).toBe(200);
  expect(resolveCopy(await store.listRecords(), 'E001').record.title).toBe(title);
}));

test('Unicode scans never fold onto a different ASCII label at the desk or via MCP', () => {
  const records = [{ id: 'book', kind: 'book', copies: 2, copyCodes: ['ASS-1', 'AI-2'] }];
  const snapshot = { records, loans: [] };
  for (const code of ['Aß-1', 'Aı-2']) {
    expect(() => resolveCopy(records, code)).toThrow('tidak ditemukan');
    expect(resolveDeskCopy(snapshot, config, { copyCode: code })).toBeNull();
    expect(normalizeMemberCode(code)).toBe('');
  }
  expect(resolveCopy(records, 'ass-1').copyNumber).toBe(1);
  expect(resolveDeskCopy(snapshot, config, { copyCode: 'ai-2' }).copyNumber).toBe(2);
  expect(normalizeMemberCode('ass-1')).toBe('ASS-1');
});

test('camera book filter accepts imported labels including E019 without accepting URLs or Unicode', () => withStaffImport(async ({ app, headers, upload }) => {
  expect((await upload('judul,pengarang,barcode\nCerita Desa,Penulis,E019\nCerita Desa,Penulis,A.1/B_2-C')).status).toBe(200);
  const html = await (await app.request('/sirkulasi?mode=kembali', { headers })).text();
  const shape = html.match(/const scanShapeOk = \(value, field\) =>[\s\S]*?;\n/);
  expect(shape).not.toBeNull();
  const scanShapeOk = new Function(`${shape[0]}; return scanShapeOk;`)();
  for (const code of ['E019', 'e019', 'A.1/B_2-C', 'A'.repeat(64)]) expect(scanShapeOk(code, 'book')).toBe(true);
  for (const code of ['Aß-1', 'https://example.org', 'A'.repeat(65), '/E019']) expect(scanShapeOk(code, 'book')).toBe(false);
  expect(scanShapeOk('A.1/B_2-C', 'member')).toBe(false);
}));

test('camera competition prefers known library labels over foreign barcodes', () => withStaffImport(async ({ app, headers, upload }) => {
  expect((await upload('judul,pengarang,barcode,isbn\nCerita Desa,Penulis,E019,978-602-123456-3\nCerita Kota,Penulis,E020,978-602-654321-9\nCerita Kota,Penulis,E021,978-602-654321-9\nCerita Ritel,Penulis,96385074,', '', 'text/csv')).status).toBe(200);
  const html = await (await app.request('/sirkulasi?mode=kembali', { headers })).text();
  const block = html.match(/const knownCopyScans = new Set\([\s\S]*?const checksumOk/);
  expect(block).not.toBeNull();
  const { knownScan, preferKnownScans, selectScanValues } = new Function(`${block[0].replace(/const checksumOk$/, '')}; return { knownScan, preferKnownScans, selectScanValues };`)();
  expect(knownScan('e019', 'book')).toBe(true);
  expect(knownScan('9786021234563', 'book')).toBe(true);
  expect(knownScan('E999', 'book')).toBe(false);
  expect(knownScan('E-019', 'book')).toBe(false);
  expect(preferKnownScans(['E-019', 'E019'], 'book')).toEqual(['E019']);
  // Foreign code beside a known label no longer blocks the frame.
  expect(preferKnownScans(['E999', 'E019'], 'book')).toEqual(['E019']);
  // Unknown-only frames keep old behavior (server answers not-found).
  expect(preferKnownScans(['E999'], 'book')).toEqual(['E999']);
  expect(preferKnownScans(['ZZ-9'], 'member')).toEqual(['ZZ-9']);
  // Multi-copy ISBN is title-level: it must not block its own copy
  // label in the same frame (Dot PR#76 P2); two real labels still both
  // compete (ambiguity preserved).
  expect(knownScan('9786026543219', 'book')).toBe(false);
  expect(preferKnownScans(['9786026543219', 'E020'], 'book')).toEqual(['E020']);
  expect(preferKnownScans(['E020', 'E021'], 'book')).toEqual(['E020', 'E021']);
  // Single-copy ISBN + its own label = same copy, dedupes to the label;
  // ISBN of one copy beside another copy's label stays ambiguous.
  expect(preferKnownScans(['9786021234563', 'E019'], 'book')).toEqual(['E019']);
  expect(preferKnownScans(['9786021234563', 'E020'], 'book')).toEqual(['9786021234563', 'E020']);
  // Known retail-shaped label beside another known copy stays ambiguous:
  // rank filtering never discards a known code (Sol PR#76 R4).
  expect(selectScanValues([{ format: 'code_128', value: 'E019' }, { format: 'ean_8', value: '96385074' }], 'book')).toEqual(['E019', '96385074']);
  expect(selectScanValues([{ format: 'ean_13', value: '9786021234563' }, { format: 'code_128', value: 'E019' }], 'book')).toEqual(['E019']);
  expect(selectScanValues([{ format: 'ean_8', value: '96385074' }, { format: 'code_128', value: 'E999' }], 'book')).toEqual(['96385074']);
}));

test('ISBN alias never overwrites an issued numeric label identity', () => {
  const snapshot = { records: [
    { id: 'a', kind: 'book', title: 'A', copies: 1, isbn: '9786021234563', copyCodes: ['E019'] },
    { id: 'b', kind: 'book', title: 'B', copies: 1, copyCodes: ['9786021234563'] },
  ], members: [], loans: [] };
  const html = circulationView({ snapshot, mode: 'kembali', csrf: 'x' });
  const block = html.match(/const knownCopyScans = new Set\([\s\S]*?const checksumOk/);
  const { selectScanValues } = new Function(`${block[0].replace(/const checksumOk$/, '')}; return { selectScanValues };`)();
  expect(selectScanValues([{ format: 'code_128', value: 'E019' }, { format: 'code_128', value: '9786021234563' }], 'book'))
    .toEqual(['E019', '9786021234563']);
  expect(selectScanValues([{ format: 'code_128', value: '9786021234563' }, { format: 'code_128', value: '978-602-123456-3' }], 'book'))
    .toEqual(['9786021234563', '978-602-123456-3']);
  expect(selectScanValues([{ format: 'code_128', value: 'E019' }, { format: 'code_128', value: '978-602-123456-3' }], 'book'))
    .toEqual(['E019']);
});

test('conflicting item metadata aliases and multiple barcode columns reject the same batch', () => withStaffImport(async ({ store, upload }) => {
  const before = await store.listRecords();
  const valid = { judul: 'Buku Baru', pengarang: 'Penulis', barcode: 'E002' };
  const candidate = { judul: 'Cerita Desa', pengarang: 'Penulis', barcode: 'E001' };
  const conflicts = [
    [{ title: 'Judul Lain' }, 'judul'],
    [{ penulis: 'Penulis Lain' }, 'pengarang'],
    [{ penerbit: 'Penerbit A', publisher: 'Penerbit B' }, 'penerbit'],
    [{ tahun: 2022, 'Publication Year': 2023 }, 'tahun'],
    [{ isbn: '9786021234563', ISBN: '0306406152' }, 'isbn'],
    [{ 'Lokasi Rak': 'B2', lokasi_rak: 'C3' }, 'rak'],
    [{ klasifikasi: '813', kelas: '814' }, 'klasifikasi'],
    [{ jumlah: 1, copies: 2 }, 'eksemplar'],
    [{ pdf_url: 'https://example.org/a.pdf', documentUrl: 'https://example.org/b.pdf' }, 'document_url'],
    [{ item_code: 'E003' }, 'kode_eksemplar'],
  ];
  for (const [aliases, field] of conflicts) {
    const response = await upload(JSON.stringify([valid, { ...candidate, ...aliases }]), '', 'application/json');
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ inserted: 0, copies: 0, details: {
      errors: [{ row: 2, reason: expect.stringContaining(field) }],
    } });
    expect(await store.listRecords()).toEqual(before);
  }
  const accepted = await upload(JSON.stringify([{ ...valid, title: ' Buku Baru ', pengarang: ' ', author: 'Penulis', rak: '', shelf: 'A1' }]), '', 'application/json');
  expect(accepted.status).toBe(200);
  expect(resolveCopy(await store.listRecords(), 'E002').record).toMatchObject({ title: 'Buku Baru', author: 'Penulis', shelf: 'A1' });
}));

test('case-only barcode retries skip existing copies without changing their labels or order', () => withStaffImport(async ({ store, upload }) => {
  expect((await upload(csv.replace('E002', 'e002'))).status).toBe(200);
  const changedCase = csv.replace('E001', 'e001');
  const response = await upload(changedCase + '\nBuku Baru,Penulis,,1,E003,A1');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ inserted: 1, copies: 1, skipped: 2 });
  const snapshot = await store.listRecords();
  expect(resolveCopy(snapshot, 'e001').record.copyCodes).toEqual(['E001', 'e002']);
  expect(resolveCopy(snapshot, 'E002').copyNumber).toBe(2);
  expect(resolveCopy(snapshot, 'E003').record.title).toBe('Buku Baru');

  const [header, first, second] = changedCase.split('\n');
  for (const retry of [[header, second, first], [header, first], [header, first, second.replace('E002', 'E009')]]) {
    const rejected = await upload([...retry, 'Buku Lain,Penulis,,1,E004,A1'].join('\n'));
    expect(rejected.status).toBe(422);
    expect(await store.listRecords()).toEqual(snapshot);
  }
}));

test('a shelf conflict cancels the whole upload while identical labeled rows are skipped', () => withStaffImport(async ({ store, upload }) => {
  const header = 'judul,pengarang,kode_eksemplar,rak\n';
  const original = header + 'Cerita Desa,Penulis,E001,B2';
  expect((await upload(original)).status).toBe(200);
  const before = await store.listRecords();
  const conflict = await upload(header + 'Buku Baru,Penulis,E002,A1\nCerita Desa,Penulis,E001,C3');
  expect(conflict.status).toBe(422);
  expect(await conflict.json()).toMatchObject({ inserted: 0, copies: 0, details: {
    errors: [{ row: 2, reason: expect.stringContaining('Judul sudah ada') }],
  } });
  expect(await store.listRecords()).toEqual(before);
  const repeated = await upload(original);
  expect(repeated.status).toBe(200);
  expect(await repeated.json()).toMatchObject({ inserted: 0, copies: 0, skipped: 1 });
  expect(await store.listRecords()).toEqual(before);
}));

test('item reimport checks all import metadata and tolerates absent optional storage fields', () => {
  const [book] = groupItems([{ title: 'Buku', author: 'Penulis', barcode: 'E001' }]);
  const prior = { title: book.title, author: book.author, kind: book.kind, copyCodes: book.copyCodes, copies: 2, copyStatus: { 1: 'rusak' } };
  expect(planItems([prior], [book])).toEqual({ add: [], skipped: 1 });
  for (const override of [{ publisher: 'Penerbit' }, { year: 2024 }, { classification: '813' }, { documentUrl: 'https://example.org/buku.pdf' }]) {
    expect(() => planItems([{ ...prior, ...override }], [book])).toThrow('Judul sudah ada');
  }
});

test('staff can reimport, print and scan existing labels and report the first conflicting CSV row', () => withStaffImport(async ({ app, store, headers, upload }) => {
  expect(await (await upload(csv)).json()).toMatchObject({ inserted: 1, copies: 2 });
  expect(await (await upload(csv)).json()).toMatchObject({ inserted: 0, skipped: 2 });
  const bad = await upload(csv.replace('E002', 'e001'), '?redirect=1');
  expect(bad.status).toBe(422);
  expect(await bad.text()).toContain('Baris 2');
  const mixed = await upload('judul,pengarang,rak\nBuku B,Budi,Rak C\nBuku C,,Rak B', '?redirect=1');
  expect(await mixed.text()).toContain('pengarang wajib diisi');
  const snapshot = await store.circulationSnapshot();
  expect(snapshot.records.find(r => r.title === 'Buku B').shelf).toBe('Rak C');
  expect(resolveCopy(snapshot.records, 'e002').copyNumber).toBe(2);
  expect(resolveDeskCopy(snapshot, config, { copyCode: 'e002' }).copyNumber).toBe(2);
  const labels = await (await app.request('/cetak/label?q=e002', { headers })).text();
  expect(labels).toContain('E002');
  expect(labels).not.toContain('E001');
  const publicPage = await (await app.request('/katalog')).text();
  expect(publicPage).not.toContain('E002');
  const staffPage = await (await app.request('/katalog', { headers })).text();
  expect(staffPage).not.toContain('/api/books/seed');
  expect(staffPage).toContain('E002');
  const before = await store.exportAll();
  await store.importAll(before);
  expect(resolveCopy(await store.listRecords(), 'E002').copyNumber).toBe(2);
  const malformed = structuredClone(before);
  malformed.records.find(r => r.copyCodes).copyCodes[1] = 'e001';
  expect(() => validateBackup(malformed)).toThrow('duplicate backup item code');
}));

const sqlUrl = process.env.TEST_MARIADB_URL;
test.skipIf(sqlUrl === undefined)('MariaDB rejects incomplete installations and concurrent duplicate labels atomically', async () => {
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection(sqlUrl);
  const [tables] = await conn.query('SHOW TABLES');
  if (tables.length) { await conn.end(); throw Error('Use an empty disposable test database'); }
  const stores = [new MySqlStore(sqlUrl), new MySqlStore(sqlUrl)];
  try {
    const [store] = stores;
    expect(await store.installationStatus()).toBe(false);
    const pw = hashPw('test-password');
    const setup = await Promise.all(stores.map(s => s.install(config, 'admin', pw, demo)));
    expect(setup.sort()).toEqual([false, true]);
    expect(await store.installationStatus()).toBe(true);
    const results = await Promise.all(stores.map(s => s.importItems(groups)));
    expect(results.map(r => r.inserted).sort()).toEqual([0, 1]);
    expect(results.find(r => r.inserted === 0).skipped).toBe(2);
    const before = await store.listRecords();
    const caseRetry = groupItems(parseCsv(csv.replace('E001', 'e001').replace('E002', 'e002')));
    expect(await store.importItems(caseRetry)).toMatchObject({ inserted: 0, skipped: 2 });
    expect(await store.listRecords()).toEqual(before);
    const [header, ...rows] = csv.replaceAll(',B2', ',C3').split('\n');
    const shelfConflict = groupItems(parseCsv([header, 'Buku Baru,Penulis,,1,E003,A1', ...rows].join('\n')));
    await expect(store.importItems(shelfConflict)).rejects.toMatchObject({ code: 'ITEM_IMPORT', row: 2 });
    expect(await store.listRecords()).toEqual(before);
    const extra = Array.from({ length: 101 }, (_, index) => ({ title: 'Test ' + index, author: 'Tim', barcode: 'B' + index }));
    await expect(store.importItems(groupItems([...extra, { title: 'Final', author: 'Tim', barcode: 'e001' }]))).rejects.toThrow('Kode eksemplar');
    expect(await store.listRecords()).toHaveLength(2);
    expect((await store.importItems(groupItems(extra))).inserted).toBe(101);
    const backup = await store.exportAll();
    await store.importAll(backup);
    expect(resolveCopy(await store.listRecords(), 'E002').copyNumber).toBe(2);
    await conn.query("DELETE FROM app_config WHERE k='main'");
    await expect(store.installationStatus()).rejects.toThrow('Data instalasi');
    await expect(store.install(config, 'other', pw, demo)).rejects.toThrow('Data instalasi');
    expect(await store.listRecords()).toHaveLength(103);
    expect(await store.findAdmin('admin')).toBeTruthy();
  } finally {
    await Promise.all(stores.map(s => s.pool?.end()));
    await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config, schema_migrations');
    await conn.end();
  }
}, 15000);
