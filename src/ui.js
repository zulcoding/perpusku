import { cssForResolvedTheme } from './ui-css.js';
import { heroVariant, resolveTheme } from './themes/index.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dayFormat = new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeZone: 'Asia/Jakarta' });
export const dateLabel = iso => dayFormat.format(new Date(iso));
const numbers = new Intl.NumberFormat('id-ID');
export const numberLabel = n => numbers.format(n);
export const initials = name => String(name ?? '').trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0] || '').join('').toLocaleUpperCase('id');

const ICONS = {
  library: '<path d="M4 5h4v14H4zM8 5h4v14H8zM14 6l4-1 4 13-4 1z"/>',
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M8 7v10M12 7v10M17 7v10"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5zM8 7h6"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3.1a4 4 0 0 1 0 7.8M22 21v-2a4 4 0 0 0-3-3.9"/><circle cx="9" cy="7" r="4"/>',
  report: '<path d="M3 3v16a2 2 0 0 0 2 2h16M18 17V9M13 17V5M8 17v-3"/>',
  settings: '<path d="M4 7h16M4 17h16M8 4v6m8 4v6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-5-5"/>',
  logout: '<path d="M10 17l5-5-5-5m5 5H3m9-8h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7"/>',
  arrow: '<path d="M5 12h14m-7-7 7 7-7 7"/>',
  alert: '<path d="M10.3 2.9 1.8 17a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 2.9a2 2 0 0 0-3.4 0zM12 9v4m0 4h.01"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4m4-5 5 5 5-5M12 15V3"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  check: '<path d="m20 6-11 11-5-5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  pin: '<path d="M20 10c0 6-8 11-8 11S4 16 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.5 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 2 .8 2.8a2 2 0 0 1-.5 2.1l-1.3 1.3a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'
};
export const icon = name => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;

// Keep the existing browser preference key separate from the installation theme.
const COLOR_MODE_JS = `<script>try{if(localStorage.getItem('pk-theme')==='dark')document.documentElement.dataset.colorMode='dark'}catch{}function pkTheme(){const root=document.documentElement;const t=root.dataset.colorMode==='dark'?'light':'dark';root.dataset.colorMode=t;try{localStorage.setItem('pk-theme',t)}catch{}}</script>`;
export const themeButton = `<button type="button" class="ghost theme-button" onclick="pkTheme()" aria-label="Ganti mode terang atau gelap">${icon('sun')}</button>`;
export function shell(title, body, themeId) {
  const theme = resolveTheme(themeId);
  return `<!doctype html><html lang="id" data-theme="${esc(theme.id)}" data-color-mode="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="${esc(theme.themeColor)}"><title>${esc(title)} — PustakaKu</title><style>${cssForResolvedTheme(theme)}</style>${COLOR_MODE_JS}</head><body>${body}</body></html>`;
}

const STAFF_NAV = [
  ['/', 'Ringkasan', 'dashboard'], ['/katalog', 'Koleksi', 'book'], ['/anggota', 'Anggota', 'users'],
  ['/sirkulasi', 'Peminjaman', 'scan'], ['/laporan', 'Laporan', 'report'], ['/pengaturan', 'Pengaturan', 'settings']
];
const navLink = ([href, label, symbol], active) => `<a href="${href}"${active === href ? ' aria-current="page"' : ''}>${symbol ? icon(symbol) : ''}${label}</a>`;
const menuToggle = `<button type="button" class="ghost menu-toggle" aria-expanded="false" aria-controls="site-nav" hidden>${icon('menu')} Menu</button>`;
// The navigation remains visible if JavaScript is disabled.
const MENU_JS = `<script>{const button=document.querySelector('.menu-toggle');if(button){button.hidden=false;button.addEventListener('click',()=>button.setAttribute('aria-expanded',String(button.getAttribute('aria-expanded')!=='true')));}}</script>`;
const brand = name => `<a class="logo" href="/"><span class="logo-mark">${icon('library')}</span><span class="brand">${esc(name)}<small>PustakaKu</small></span></a>`;
const skipLink = '<a class="skip-link" href="#content">Lewati ke konten</a>';
const logoutLabel = 'Keluar dari semua perangkat';
const logoutForm = `<form class="staff-logout" method="post" action="/logout"><button class="ghost" type="submit" title="${logoutLabel}" aria-label="${logoutLabel}">${icon('logout')} <span>${logoutLabel}</span></button></form>`;
export const siteFrame = (header, content) => `${skipLink}<div class="site-frame">${header}<div class="site-body">${content}</div></div>${MENU_JS}`;

export function publicHeader(cfg, active) {
  if (heroVariant(resolveTheme(cfg.theme)) === 'editorial') {
    return `<header class="site-header editorial-header"><div class="wrap header-row"><a class="logo editorial-wordmark" href="/">Pustaka<span>Ku</span></a><nav id="site-nav" class="site-nav" aria-label="Navigasi publik">${navLink(['/', 'Beranda'], active)}${navLink(['/katalog', 'Katalog'], active)}<a class="btn primary" href="/login"${active === '/login' ? ' aria-current="page"' : ''}>Masuk Petugas</a></nav>${themeButton}</div></header>`;
  }
  return `<header class="site-header"><div class="wrap header-row">${brand(cfg.libraryName)}${menuToggle}<nav id="site-nav" class="site-nav" aria-label="Navigasi publik">${navLink(['/', 'Beranda'], active)}${navLink(['/katalog', 'Katalog'], active)}<a class="btn primary" href="/login"${active === '/login' ? ' aria-current="page"' : ''}>Masuk Petugas</a>${themeButton}</nav></div></header>`;
}

export function staffLayout(cfg, user, active, title, subtitle, content, profileLabel, profileLocked) {
  const display = cfg.adminName || user;
  const header = `<header class="site-header staff-header"><div class="wrap header-row">${brand(cfg.libraryName)}<div class="staff-account"><span class="avatar" aria-hidden="true">${esc(initials(display))}</span><span><strong>${esc(display)}</strong><small>${esc(cfg.adminRole || 'Admin Perpustakaan')}</small></span>${themeButton}</div>${logoutForm}${menuToggle}<nav id="site-nav" class="site-nav staff-tabs" aria-label="Navigasi petugas">${STAFF_NAV.map(link => navLink(link, active)).join('')}</nav></div></header>`;
  return shell(title, siteFrame(header, `<main class="wrap content" id="content"><div class="topbar"><div><p class="eyebrow">Ruang Petugas</p><h1>${esc(title)}</h1><p class="page-subtitle">${esc(subtitle)}</p></div><span class="badge" title="${esc(profileLocked)}">${esc(profileLabel)} · terkunci</span></div>${content}</main>`), cfg.theme);
}

export const publicFooter = (cfg, profileLabel) => `<footer class="wrap public-footer"><strong>${esc(cfg.libraryName)}</strong>${profileLabel ? `<span>Perpustakaan · ${esc(profileLabel)}</span>` : ''}<span>Didukung oleh PustakaKu · Sistem informasi perpustakaan</span></footer>`;
export const statCards = stats => `<div class="cards">${stats.map(([symbol, n, label]) => `<div class="card stat"><span class="stat-icon${symbol === 'alert' ? ' stat-warn' : ''}">${icon(symbol)}</span><div><div class="num">${numberLabel(n)}</div><div class="lbl">${label}</div></div></div>`).join('')}</div>`;
