import { expect, test } from 'bun:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/app.js';
import { FileStore } from '../src/store.js';

const credentials = { username: 'petugas', password: 'test-password' };
const form = fields => ({ method: 'POST', headers: { 'x-pustakaku-client': '1' }, body: new URLSearchParams(fields) });

async function fixture(run) {
  const dir = await mkdtemp(join(tmpdir(), 'pk-editorial-'));
  const store = new FileStore(dir);
  const app = createApp(store, {});
  try {
    const install = await app.request('/install', form({ ...credentials, password2: credentials.password, profile: 'small', libraryName: 'Perpustakaan <Klasik>' }));
    expect(install.status).toBe(302);
    await run(app, store);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function htmlAt(app, path, options) {
  const response = await app.request(path, options);
  expect(response.status).toBe(200);
  return response.text();
}

test('editorial empty landing keeps search, a blank shelf and honest counts', () => fixture(async app => {
  const landing = await htmlAt(app, '/');
  expect(landing).toContain('data-landing="editorial"');
  expect(landing).toContain('class="logo editorial-wordmark" href="/">Pustaka<span>Ku</span></a>');
  expect(landing).toContain('<p class="eyebrow">Perpustakaan &lt;Klasik&gt;</p>');
  expect(landing).toContain('<strong>0 judul</strong>');
  expect(landing).toContain('<b>0</b><span>eksemplar tersedia</span>');
  expect(landing.match(/class="spine blank"/g)).toHaveLength(6);
  expect(landing).not.toContain('class="spine"');
  expect(landing).not.toContain('class="shelf-note shelf-hours"');
  expect(landing).not.toContain('class="chips editorial-chips"');
  expect(landing).toContain('Belum ada koleksi untuk ditampilkan.');
  expect(landing).toContain('<form class="hero-search" method="get" action="/katalog">');
  expect(landing).toContain('type="search" name="q"');
  expect(await htmlAt(app, '/katalog?q=Bahasa')).toContain('0 dari 0 judul');
}));

test('editorial shelf escapes and shortens featured titles and chips use real catalog filters', () => fixture(async (app, store) => {
  const classification = '398.2 / Cerita & <Daerah>';
  // The whole payload fits on the raw spine; truncation alone cannot defang it.
  const title = `A<svg/onload=alert(7)> ${'📖'.repeat(20)} akhir`;
  const record = await store.addRecord({ title, author: 'A & B', classification, copies: 3, kind: 'book' });
  await store.addRecord({ title: 'Cerita Rakyat', author: 'Penulis', kind: 'book' });
  const { revision } = await store.circulationSnapshot();
  const member = await store.createMember({ code: 'AG-001', name: 'Anggota Uji' }, revision);
  await store.checkout({ loanId: randomUUID(), memberId: member.id, recordId: record.id, copyNumber: 1, copyVersion: 0 }, revision);
  const noHours = await htmlAt(app, '/');
  expect(noHours).not.toContain('class="shelf-note shelf-hours"');
  await store.updateConfigFields({ hours: '08.00–16.00 & <libur>' });
  const landing = await htmlAt(app, '/');
  expect(landing).toContain('<b>08.00–16.00 &amp; &lt;libur&gt;</b><span>Jam layanan</span>');
  expect(landing).toContain('<div class="spine"><span>A&lt;svg/onload=alert(7)&gt; 📖…</span></div>');
  expect(landing).not.toContain('<svg/onload=');
  expect(landing).toContain(`>A&lt;svg/onload=alert(7)&gt; ${'📖'.repeat(20)} akhir</a></h3>`);
  expect(landing).toContain('<div class="num">4</div><div class="lbl">Total Eksemplar</div>');
  expect(landing).toContain('<div class="shelf-note"><b>3</b><span>eksemplar tersedia</span></div>');
  expect(landing).toContain('<strong>2 judul</strong>');
  expect(landing).toContain('>Tersedia</span>');
  const chip = `/katalog?${new URLSearchParams({ kategori: classification })}`;
  expect(landing).toContain(`<a href="${chip}">398.2 / Cerita &amp; &lt;Daerah&gt;</a>`);
  const filtered = await htmlAt(app, chip);
  expect(filtered).toContain('1 dari 2 judul');
  expect(filtered).toContain('value="398.2 / Cerita &amp; &lt;Daerah&gt;" selected');
  expect(await htmlAt(app, '/katalog?q=TidakAda')).toContain('Tidak ada buku yang cocok.');
}));

test('editorial class chips link to DDC classes while book badges retain their display rules', () => fixture(async (app, store) => {
  const records = [
    ['Dongeng Daerah', '398.209598', 'Sosial', '398.2'],
    ['Sejarah Indonesia', '959.8', 'Sejarah', '959.8'],
    ['Dasar Pemrograman', '005.133', 'Umum', '005.1'],
    ['Ilmu Alam', '500', 'Sains', '500'],
    ['Novel Indonesia', '899.221', 'Sastra', '899.2'],
  ];
  for (const [title, classification] of [...records, ['Novel Lain', '899.221'], ['Fiksi Amerika', '813']]) {
    await store.addRecord({ title, author: 'Penulis', classification, kind: 'book', year: classification === '813' ? 1999 : 2020 });
  }
  const landing = await htmlAt(app, '/');
  for (const [title, code, label, badge] of records) {
    const path = `/katalog?kategori=${code}`;
    expect(landing).toContain(`<a href="/katalog?kelas=${code[0]}">${label} (${code[0]}00)</a>`);
    expect(landing).toContain(`<span class="badge">${badge}</span>`);
    const catalog = await htmlAt(app, path);
    expect(catalog).toContain(`value="${code}" selected`);
    expect(catalog).toContain(`>${title}</a></h3>`);
    expect(catalog).toContain(`<span class="badge">${code}</span>`);
    expect(catalog).toContain(code === '899.221' ? '2 dari 7 judul' : '1 dari 7 judul');
  }
  expect(landing.match(/>Sastra \(800\)<\/a>/g)).toHaveLength(1);
  expect(landing).not.toMatch(/\/katalog\?kategori=(?:813|899\.221)/);
  expect(landing).not.toMatch(/<span class="badge">(?:398\.209598|005\.133|899\.221)<\/span>/);
  expect(await htmlAt(app, '/katalog?kategori=398.209598&q=398.209598')).toContain('1 dari 7 judul');
}));

test('catalog separates DDC class filters from literal categories and ignores invalid classes', () => fixture(async (app, store) => {
  const add = (title, classification) => store.addRecord({ title, author: 'Penulis', classification, kind: 'book' });
  const titles = html => [...html.matchAll(/<h3>(?:<a[^>]*>)?(.*?)<\/(?:a><\/)?h3>/g)].map(([, title]) => title);
  await add('Fiksi Amerika', '813');
  await add('Novel Indonesia', '899.221');
  await add('Kategori Teks', 'Sastra');
  await add('Kategori Angka', '8');
  await add('Panduan Usia', '8-12 tahun');

  const landing = await htmlAt(app, '/');
  expect(landing).toContain('<a href="/katalog?kelas=8">Sastra (800)</a>');
  expect(landing).toContain('<a href="/katalog?kategori=Sastra">Sastra</a>');
  expect(landing).toContain('<a href="/katalog?kategori=8">8</a>');
  expect(landing).toContain('<a href="/katalog?kategori=8-12+tahun">8-12 tahun</a>');
  expect(titles(await htmlAt(app, '/katalog?kategori=Sastra'))).toEqual(['Kategori Teks']);

  await add('Label Campuran', '8foo');
  await add('Dua Digit', '80');
  await add('Tanpa Kategori');
  await add('Sains Dasar', '500');

  const byClass = await htmlAt(app, '/katalog?kelas=8');
  expect(titles(byClass)).toEqual(['Fiksi Amerika', 'Novel Indonesia']);
  // Kelas stays active on resubmission; the dropdown remains an exact-category filter.
  expect(byClass).toContain('<input type="hidden" name="kelas" value="8">');
  expect(byClass).toContain('name="kategori"><option value="" selected>Semua kategori</option>');
  expect(byClass).toContain('<option value="8">8</option>');
  expect(byClass).toContain('<option value="813">813</option>');
  expect(byClass).toContain('<a class="btn ghost" href="/katalog" aria-label="Hapus filter kelas: Sastra (800)">Kelas: Sastra (800) ×</a>');
  expect(byClass).toContain('<a class="btn ghost" href="/katalog">Atur ulang</a>');
  const combined = await htmlAt(app, '/katalog?kelas=8&kategori=813&q=Fiksi');
  expect(titles(combined)).toEqual(['Fiksi Amerika']);
  expect(combined).toContain('href="/katalog?q=Fiksi&amp;kategori=813" aria-label="Hapus filter kelas: Sastra (800)"');

  for (const [category, title] of [['8', 'Kategori Angka'], ['813', 'Fiksi Amerika']]) {
    const exact = await htmlAt(app, `/katalog?kategori=${category}`);
    expect(exact).toContain(`<option value="${category}" selected>${category}</option>`);
    expect(exact).not.toContain('name="kelas"');
    expect(titles(exact)).toEqual([title]);
  }
  for (const invalid of ['80', '8foo', '8%0A']) {
    const page = await htmlAt(app, `/katalog?kelas=${invalid}`);
    expect(page).toContain('9 dari 9 judul');
    expect(page).not.toContain('name="kelas"');
    expect(page).not.toContain('Hapus filter kelas');
  }
  expect(titles(await htmlAt(app, '/katalog?kelas=invalid&kategori=8'))).toEqual(['Kategori Angka']);
}));

test('editorial login renders an accessible 401 without echoing credentials, then successful login still opens staff', () => fixture(async app => {
  const failed = await app.request('/login', form({ username: '<wrong>', password: '<also-wrong>' }));
  expect(failed.status).toBe(401);
  expect(failed.headers.get('set-cookie')).toBeNull();
  expect(failed.headers.get('cache-control')).toBe('no-store');
  const error = await failed.text();
  expect(error).toContain('class="card editorial-login"');
  expect(error).toContain('<h1>Masuk Petugas</h1>');
  expect(error).toContain('role="alert">Nama pengguna atau kata sandi salah.');
  expect(error).toContain('<label for="login-password">Kata Sandi</label>');
  expect(error).not.toMatch(/(?:also-wrong|&lt;wrong&gt;|<wrong>)/);
  const success = await app.request('/login', form(credentials));
  expect(success.status).toBe(302);
  expect(success.headers.get('location')).toBe('/');
  const cookie = success.headers.get('set-cookie').split(';')[0];
  const staff = await htmlAt(app, '/', { headers: { cookie } });
  expect(staff).toContain('<h1>Ringkasan</h1>');
  expect(staff).toContain('aria-label="Navigasi petugas"');
  expect(staff).toContain('method="post" action="/logout"');
}));
