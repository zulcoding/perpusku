import { makeStore } from './store.js';

// Hosting panels don't consistently set NODE_ENV. Only an explicit local
// demo can choose JSON. A missing database must never open a new library.
export function runtimeConfig(env) {
  const demo = env.PERPUSKU_DEMO === '1';
  if (demo && (env.NODE_ENV === 'production' || env.DATABASE_URL)) {
    throw new Error('PERPUSKU_DEMO hanya untuk pengujian lokal tanpa DATABASE_URL.');
  }
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT tidak valid.');
  const store = makeStore(env);
  if (!demo) {
    let origin;
    try { origin = new URL(env.PUBLIC_ORIGIN); } catch { /* handled below */ }
    if (origin?.protocol !== 'https:' || origin.origin !== env.PUBLIC_ORIGIN) {
      throw new Error('Atur PUBLIC_ORIGIN ke alamat HTTPS situs tanpa path atau garis miring akhir.');
    }
  }
  return {
    store, port, hostname: demo ? '127.0.0.1' : env.HOST || '0.0.0.0',
    appEnv: { NODE_ENV: demo ? 'development' : 'production', PUBLIC_ORIGIN: env.PUBLIC_ORIGIN, BOOTSTRAP_SECRET: env.BOOTSTRAP_SECRET }
  };
}

export async function prepareServer({ store, appEnv }) {
  await store.ready();
  if (appEnv.NODE_ENV !== 'production') return;
  const installed = await store.installationStatus();
  if (installed) {
    // Do not authorize a new install if configuration disappears at runtime.
    delete appEnv.BOOTSTRAP_SECRET;
  } else if ((appEnv.BOOTSTRAP_SECRET?.trim().length || 0) < 16) {
    throw new Error('Instalasi baru memerlukan BOOTSTRAP_SECRET acak minimal 16 karakter.');
  }
}

// Only surface our setup instructions and safe driver codes. Provider errors
// can otherwise contain the connection URI, usernames or record contents.
export function startupMessage(err) {
  const message = String(err?.message || '');
  if (/^(PERPUSKU_DEMO |PORT tidak valid|Atur (DATABASE_URL|PUBLIC_ORIGIN)|Instalasi baru |Data instalasi |db\.json contains invalid JSON|schema_migrations checksum mismatch|schema migration lock unavailable|migration refused: \d+ loan)/.test(message)) return message;
  const code = /^[A-Z][A-Z0-9_]{1,50}$/.test(err?.code || '') ? ' (' + err.code + ')' : '';
  return 'Gagal memulai layanan' + code + '. Periksa PORT, koneksi database, TLS, dan izin migrasi.';
}
