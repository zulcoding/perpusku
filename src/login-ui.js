import { heroVariant, resolveTheme } from './themes/index.js';
import { esc, icon, publicHeader, shell, siteFrame } from './ui.js';

const signedOutNotice = '<p class="notice" role="status">Anda sudah keluar.</p>';
const loginFields = `<div class="field"><label for="login-username">Nama Pengguna</label><input id="login-username" name="username" required autocomplete="username"></div><div class="field"><label for="login-password">Kata Sandi</label><input id="login-password" name="password" type="password" required autocomplete="current-password"></div>`;

export function loginPage(cfg, { signedOut, invalid } = {}) {
  const content = heroVariant(resolveTheme(cfg.theme)) === 'editorial'
    ? `<main class="card editorial-login" id="content"><p class="eyebrow">Ruang Petugas</p><h1>Masuk Petugas</h1><p class="text2">Gunakan akun petugas ${esc(cfg.libraryName)}.</p>${invalid ? '<p class="notice danger" role="alert">Nama pengguna atau kata sandi salah.</p>' : signedOut ? signedOutNotice : ''}<form method="post" action="/login">${loginFields}<button class="primary">Masuk ${icon('arrow')}</button></form></main>`
    : `<main class="wrap login-wrap" id="content"><section class="login-art"><span class="logo-mark">${icon('library')}</span><h1>Ruang Petugas</h1><p>Kelola koleksi, anggota, dan peminjaman ${esc(cfg.libraryName)}.</p></section><section class="login-form"><form method="post" action="/login"><h2>Masuk Petugas</h2>${signedOut ? signedOutNotice : ''}<p class="text2">Gunakan akun perpustakaan yang sudah terdaftar.</p>${loginFields}<button class="primary" style="width:100%">Masuk ${icon('arrow')}</button></form></section></main>`;
  return shell('Masuk Petugas', siteFrame(publicHeader(cfg, '/login'), content), cfg.theme);
}

// Only the installed editorial theme changes the representation of the existing 401.
export function loginError(c, cfg) {
  if (cfg.installed && heroVariant(resolveTheme(cfg.theme)) === 'editorial') {
    c.header('Cache-Control', 'no-store');
    return c.html(loginPage(cfg, { invalid: true }), 401);
  }
  return c.text('login gagal', 401);
}
