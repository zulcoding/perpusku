# Perpusku 0.2 · Panduan pemasangan

Paket ZIP ini berisi aplikasi Node.js yang sudah dibangun. Nama yang tampil di layar adalah **PustakaKu**. Siapkan hosting yang mendukung aplikasi Node.js, HTTPS, dan satu database MySQL atau MariaDB khusus. Gunakan Node.js 24. Paket ini tidak memerlukan Bun, SSH, atau instalasi dependensi di server.

## Sebelum mulai

- Pastikan panel hosting dapat menjalankan aplikasi Node.js dan mengatur variabel lingkungan. File Manager pada paket khusus PHP saja tidak cukup.
- Gunakan database khusus aplikasi ini. Pengguna database harus dapat membuat dan mengubah tabel, memakai transaksi InnoDB dan menjalankan migrasi. MariaDB 10.11 adalah pilihan yang diuji secara rutin.
- Paket gratis Hostinger yang hanya menyediakan PocketBase belum cocok untuk penggunaan dengan data asli. Jangan menyimpan data perpustakaan di folder rilis. File di sana dapat diganti saat deploy ulang.

## Langkah di Hostinger

1. Di hPanel, pilih **Websites → Add website → Web app**. Pilih domain yang sudah memiliki HTTPS, atau gunakan domain sementara yang disediakan.
2. Pilih unggah berkas dan kirim ZIP versi Node. Pastikan `package.json` dan `server.cjs` berada langsung di dalam ZIP.
3. Gunakan preset **Other** bila panel tidak mendeteksi aplikasi. Pilih **Node.js 24** sebagai runtime, **npm** sebagai pengelola paket. Gunakan `server.cjs` sebagai entry file atau `npm start` sebagai perintah mulai. Kosongkan perintah build bila tidak wajib. Biarkan panel menentukan `PORT`.
4. Hubungkan **Databases → Hostinger MySQL**. Pastikan variabel `DATABASE_URL` tercantum untuk aplikasi ini. Jika database baru tersedia setelah deploy pertama, aplikasi akan menolak berjalan hingga langkah berikutnya selesai.
5. Isi variabel lewat panel, lalu lakukan restart atau deploy ulang.

| Nama | Isi |
|---|---|
| `DATABASE_URL` | Gunakan nilai dari panel, dengan format `mysql://pengguna:sandi@host:3306/nama_database`. Jika menyusun sendiri, gunakan pengodean URL untuk karakter khusus. Ikuti pengaturan TLS penyedia untuk koneksi jarak jauh. |
| `PUBLIC_ORIGIN` | Alamat publik persis, misalnya `https://perpus.sekolah.sch.id`. Tanpa garis miring di akhir atau subfolder. Perbarui jika domain berubah. |
| `BOOTSTRAP_SECRET` | Kode pemasangan acak minimal 16 karakter. Buat dengan pengelola kata sandi. Gunakan kode yang berbeda dari sandi admin. Hapus variabel ini setelah pemasangan, lalu restart. |

6. Buka `/health` di domain tersebut. Pastikan `ok` bernilai benar. Untuk pemasangan baru, buka `/install`, isi profil perpustakaan, pilih jenis, lalu buat akun admin dan masukkan kode pemasangan. Setelah masuk, periksa **Pengaturan → Penyimpanan data**.
7. Coba satu anggota fiktif, satu judul, dan dua eksemplar. Pinjam eksemplar kedua. Periksa bahwa satu buku tersedia di katalog publik. Unduh cadangan. Lakukan deploy ulang ke database yang sama dan pastikan pinjaman tetap tercatat. Kembalikan buku itu. Uji juga kartu dan barcode dengan printer dan pemindai di tempat Anda.

## Impor dan kegiatan harian

- Di **Koleksi → Impor Buku CSV / JSON**, unduh salah satu contoh. Gunakan CSV UTF-8 dengan pemisah koma atau titik koma. Batas per berkas 2 MiB dan 5.000 baris. Simpan kode dan ISBN sebagai teks agar angka nol di depan tidak hilang.
- **Per judul** memakai satu baris per judul dan jumlah eksemplar. Baris yang valid disimpan dalam kelompok 100. Baca rincian baris yang gagal atau dilewati sebelum mengunggah ulang.
- **Per eksemplar** memakai satu baris per salinan fisik dengan `kode_eksemplar` unik dan jumlah 1. Masukkan seluruh salinan judul baru dalam satu berkas, dengan data judul dan rak yang sama. Huruf besar dan kecil pada kode dianggap sama. Hindari kode berbentuk ISBN. Konflik membatalkan seluruh impor eksemplar. Berkas asli dari sistem lain perlu dipetakan ke format contoh.
- Pindai kartu anggota lalu label buku, periksa nama dan judul, lalu konfirmasi. Untuk pengembalian cukup pindai bukunya. Masa pinjam 14 hari, waktu WIB. Label dan kartu dapat dicari dan dicetak per halaman.

## Cadangan, pembaruan, dan pemulihan

Simpan cadangan rutin lewat **Pengaturan → Cadangkan dan Pulihkan**. Simpan di media pribadi yang terlindungi di luar hosting. Berkas JSON berisi identitas anggota dan data akun. Jangan letakkan di folder publik atau kirim lewat grup percakapan. Aktifkan juga pencadangan database dari penyedia.

Sebelum pembaruan, hentikan sementara transaksi, simpan cadangan JSON dan salinan database dari panel. Simpan pula ZIP lama. Gunakan database yang sama, unggah ZIP baru, lalu periksa data dan transaksi. Migrasi tabel berjalan otomatis saat mulai. Bila migrasi gagal, hentikan penulisan, pulihkan salinan database sebelum migrasi bersama ZIP yang cocok, lalu verifikasi ulang. Hindari menjalankan dua versi berbeda bersamaan.

Untuk pemulihan, coba dahulu pada instalasi terpisah dengan jenis perpustakaan yang sama. Unduh data saat ini, pilih berkas JSON maksimal 10 MiB, bandingkan jumlah koleksi, anggota dan pinjaman pada pratinjau. Setujui penggantian dan masukkan sandi admin saat ini dalam 15 menit. Cadangan lama tanpa anggota dan pinjaman akan mengosongkan keduanya. Setelah berhasil, masuk dengan akun dari cadangan. Jika data berubah saat meninjau, ulangi dari unduhan baru. Gunakan pemulihan database dari panel untuk cadangan yang melebihi batas.

## Jika pemasangan terhenti

- **Startup refused** — baca log aplikasi. Periksa tiga variabel di atas, akses database dan versi runtime. Jika konfigurasi hilang atau migrasi tidak cocok, periksa database dan cadangan sebelum meneruskan.
- **403 saat mengirim formulir** — pastikan domain di browser sama persis dengan `PUBLIC_ORIGIN`. Periksa kode pemasangan bila ini instalasi pertama.
- **Installer muncul lagi setelah deploy** — jangan lanjutkan instalasi. Periksa nama database, pengguna dan variabel aplikasi. Hubungkan kembali database asli.
- **Ganti penyedia hosting** — ikuti langkah yang sama pada panel lain yang mendukung aplikasi Node.js. Uji pemulihan di lokasi baru sebelum mengalihkan domain.

Dokumentasi penyedia tersedia di [panduan web app Hostinger](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/) dan [panduan MySQL](https://www.hostinger.com/support/connecting-a-hostinger-mysql-database-to-a-node-js-application/).
