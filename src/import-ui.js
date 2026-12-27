import { esc, icon } from './ui.js';

export function importPanel(open, production) {
  return `<details class="card" style="margin-bottom:18px"${open ? ' open' : ''}>
    <summary style="cursor:pointer;font-weight:800">Impor Buku CSV / JSON</summary>
    <div class="grid2" style="margin-top:18px">
      <form class="upload-zone" method="post" action="/api/books/import?redirect=1" enctype="multipart/form-data">
        <h3>Unggah koleksi</h3>
        <p class="hint">Pilih berkas CSV atau JSON, maksimal 2 MB dan 5.000 baris. Judul dan pengarang wajib diisi.</p>
        <div class="field"><label for="import-file">Berkas koleksi</label>
        <input id="import-file" type="file" name="file" accept=".csv,.json,text/csv,application/json" required></div>
        <button class="primary">${icon('download')} Unggah &amp; Impor</button>
      </form>
      <div>
        <h3>Gunakan satu format per berkas</h3>
        <p class="hint"><strong>Per judul</strong> · Isi jumlah eksemplar di satu baris. Judul duplikat dilewati.</p>
        <a class="section-link" href="/impor/judul.csv" download>Unduh contoh per judul</a>
        <p class="hint" style="margin-top:12px"><strong>Per eksemplar</strong> · Untuk judul baru dengan barcode lama, isi <code>kode_eksemplar</code> unik di setiap baris. Samakan data judul dan rak untuk semua salinan. Jika terjadi konflik, seluruh berkas dibatalkan.</p>
        <a class="section-link" href="/impor/eksemplar.csv" download>Unduh contoh per eksemplar</a>
      </div>
      ${production ? '' : `<form class="upload-zone" method="post" action="/api/books/seed?redirect=1"><h3>Data contoh Indonesia</h3>
        <p class="hint">Khusus demo lokal. Tambahkan 20 judul ke katalog latihan.</p>
        <button class="ghost">+ Tambahkan 20 Buku Contoh</button></form>`}
    </div></details>`;
}

export const templateCsv = items => '\uFEFFjudul,pengarang,penerbit,tahun,isbn,klasifikasi,rak,' +
  (items ? 'kode_eksemplar\r\nCerita Desa,Sari,Pustaka,2024,,813,A1,E001\r\nCerita Desa,Sari,Pustaka,2024,,813,A1,E002\r\n' :
    'eksemplar\r\nCerita Desa,Sari,Pustaka,2024,,813,A1,2\r\n');

export function importReport(heading, text, issues = []) {
  return `<section class="card"><h2>${esc(heading)}</h2><p>${esc(text)}</p>
    ${issues.length ? `<p class="hint">Maksimal 100 baris bermasalah per kategori. Nomor dihitung dari baris data pertama.</p>
    <ul>${issues.map(issue => `<li>Baris ${esc(issue.row)} · ${esc(issue.reason)}</li>`).join('')}</ul>` : ''}
    <a class="btn primary" href="/katalog?import=1">Kembali ke Koleksi</a></section>`;
}
