import { copiesOf, isActive } from './circulation.js';
import { isDemoRecord } from './demo-record.js';
import { esc, icon, numberLabel } from './ui.js';

const download = `<a class="btn primary" href="/api/backup" download>${icon('download')} Unduh cadangan JSON</a>`;
const upload = label => `<div class="field"><label for="backup-file">${label}</label>
  <input id="backup-file" type="file" name="file" accept=".json,application/json" required aria-describedby="file-help">
  <p class="hint" id="file-help">Berkas JSON PustakaKu, maksimal 10 MiB. Gunakan hanya cadangan dari sumber tepercaya.</p></div>`;

// Keep the selected file in the browser for confirmation. Without JavaScript
// the regular POST renders the same preview and asks for the same file again.
const retainFile = `<script>{
  const form = document.querySelector('#preview-form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const file = document.querySelector('#backup-file');
    const button = form.querySelector('button');
    button.disabled = true;
    button.textContent = 'Memeriksa…';
    try {
      const response = await fetch(form.action, {method:'POST', body:new FormData(form)});
      if (response.redirected) { location.assign(response.url); return; }
      const page = new DOMParser().parseFromString(await response.text(), 'text/html');
      const section = page.querySelector('#recovery');
      if (!section) throw new Error();
      const next = section.querySelector('#backup-file');
      if (next) {
        const name = document.createElement('p');
        name.textContent = file.files[0].name;
        file.hidden = true;
        next.closest('.field').replaceWith(file, name);
      }
      document.querySelector('#recovery').replaceWith(section);
      section.focus();
    } catch { form.submit(); }
  });
}</script>`;

export function backupHome() {
  return `<div class="grid2">
    <section class="card">
      <div class="section-head"><h2>Cadangkan data</h2></div>
      <p>Unduh koleksi, anggota, riwayat peminjaman, akun admin, dan pengaturan dalam satu berkas.</p>
      <p class="notice">${icon('alert')} Berkas ini berisi data pribadi dan kunci aplikasi. Simpan di tempat aman di luar hosting. Jangan bagikan lewat tautan publik.</p>
      ${download}
    </section>
    <form id="preview-form" class="card" action="/cadangan/pratinjau" method="post" enctype="multipart/form-data">
      <div class="section-head"><h2>Pulihkan data</h2></div>
      <p>Bandingkan isinya dengan data saat ini sebelum memulihkan. Pratinjau tidak mengubah data.</p>
      ${upload('Pilih berkas cadangan')}
      <button class="ghost">Lihat pratinjau ${icon('arrow')}</button>
    </form>
  </div>${retainFile}`;
}

function totals({ records, members = [], loans = [], admins }) {
  const titles = records.filter(record => !isDemoRecord(record));
  return [
    ['Judul koleksi', titles.length],
    ['Eksemplar', titles.reduce((sum, record) => sum + copiesOf(record), 0)],
    ['Anggota', members.length],
    ['Total peminjaman', loans.length],
    ['Pinjaman aktif', loans.filter(isActive).length],
    ['Akun admin', admins.length],
  ];
}

export function backupPreview({ current, incoming, exportedAt, preview, legacy, downloaded }) {
  const after = totals(incoming);
  const rows = totals(current).map(([label, before], i) => {
    const count = after[i][1];
    const reduction = count < before ? ` <small>(−${numberLabel(before - count)})</small>` : '';
    return `<tr><th scope="row">${label}</th><td>${numberLabel(before)}</td><td${count < before ? ' class="danger"' : ''}>${numberLabel(count)}${reduction}</td></tr>`;
  }).join('');
  const date = typeof exportedAt === 'string' && Number.isFinite(Date.parse(exportedAt))
    ? new Date(exportedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' }) + ' WIB'
    : 'Tidak tercatat';
  return `<div class="grid2">
    <section class="card">
      <div class="section-head"><h2>Pratinjau pemulihan</h2></div>
      <p>Cadangan dari <strong>${esc(incoming.config.libraryName)}</strong><br>Waktu pencadangan · ${esc(date)}</p>
      <div class="table-wrap"><table><thead><tr><th scope="col">Data</th><th scope="col">Saat ini</th><th scope="col">Setelah dipulihkan</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">Buku demo tidak dihitung. Angka dalam kurung menunjukkan jumlah yang berkurang.</p>
      ${legacy ? '<p class="notice danger" role="alert"><strong>Cadangan lama tanpa data sirkulasi.</strong> Pemulihan akan menghapus semua anggota dan riwayat peminjaman, termasuk pinjaman aktif.</p>' : ''}
    </section>
    <form class="card" action="/cadangan/pulihkan" method="post" enctype="multipart/form-data">
      <div class="section-head"><h2>Konfirmasi pemulihan</h2></div>
      <p class="notice danger">Semua data akan diganti, termasuk akun admin dan pengaturan. Semua sesi dan token MCP akan dicabut. Pastikan Anda tahu kata sandi admin dalam cadangan.</p>
      <input type="hidden" name="preview" value="${esc(preview)}">
      ${upload('Pilih kembali berkas yang sama')}
      <p>${downloaded ? 'Periksa bahwa unduhan terakhir sudah tersimpan.' : 'Unduh data saat ini dahulu agar Anda bisa mengembalikannya bila perlu.'} Selesaikan dalam 15 menit.</p>
      <div class="field">${download}</div>
      <div class="field"><label class="confirm-reset"><input type="checkbox" name="saved" value="yes" required> Saya sudah menyimpan cadangan data saat ini.</label></div>
      ${legacy ? '<div class="field"><label class="confirm-reset"><input type="checkbox" name="confirmLegacy" value="yes" required> Saya setuju menghapus semua anggota dan riwayat peminjaman.</label></div>' : ''}
      <div class="field"><label class="confirm-reset"><input type="checkbox" name="confirm" value="yes" required> Saya setuju mengganti seluruh data dengan isi berkas ini.</label></div>
      <div class="field"><label for="restore-password">Kata sandi admin saat ini</label><input type="password" id="restore-password" name="password" autocomplete="current-password" required></div>
      <div class="action-row"><button class="primary">Pulihkan dan keluar</button><a href="/cadangan" class="btn ghost">Batal</a></div>
    </form>
  </div>`;
}
