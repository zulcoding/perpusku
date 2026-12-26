import { expect, test } from 'bun:test';
import { createMcpHandler } from '../src/mcp/server.js';
import { authenticateToken, createToken, hashToken, revokeToken, sanitizeTokens } from '../src/mcp/tokens.js';
import { sanitizeDrafts } from '../src/themes/drafts.js';
import { publicIdFor } from '../src/catalog-ui.js';

const senja = () => ({
  schema: 'perpusku-theme/1', id: 'senja-pustaka', name: 'Senja Pustaka', version: '1.0.0',
  author: 'model/user label', description: 'Contoh dari dokumen desain.',
  tokens: {
    light: { bg: '#fbf1e7', surface: '#fffaf4', ink: '#3a2118', muted: '#7a5741', border: '#efd9c4', brand: '#a3441f', onBrand: '#fff6ec', brandSoft: '#f7e0cd', accent: '#e9a13b', hero: '#8f3c1e', onHero: '#fff3e4' },
    dark: { bg: '#241611', surface: '#312016', ink: '#f7e8da', muted: '#d8bda6', border: '#5a3d2c', brand: '#f0a878', onBrand: '#33190c', brandSoft: '#4a2c1c', accent: '#e9a13b', hero: '#3a2013', onHero: '#f7e8da' },
    typography: { display: 'serif', body: 'sans', scale: 'regular', headingWeight: 700 },
    shape: { radius: 14, cardRadius: 18, button: 'pill', shadow: 'soft', density: 'regular' },
  },
  blocks: {
    nav: { variant: 'topbar' },
    hero: { variant: 'editorial', art: 'pattern', align: 'left', search: 'pill' },
    stats: { variant: 'cards' }, featured: { variant: 'grid', count: 8 }, visit: { variant: 'strip' },
  },
  order: ['hero', 'stats', 'featured', 'visit'],
  components: { bookCard: 'card', badge: 'soft', tabs: 'pill' },
});

async function fixture() {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { FileStore } = await import('../src/store.js');
  const dir = await mkdtemp(join(tmpdir(), 'pk-mcp-'));
  const store = new FileStore(dir);
  await store.install(
    { installed: true, theme: 'editorial', libraryName: 'Perpus MCP', profile: 'school', appSecret: 'x'.repeat(32), sessionEpoch: 'epoch-1' },
    'admin', `scrypt:${'a'.repeat(32)}:${'b'.repeat(128)}`, { title: 'Demo', author: 'Demo', kind: 'demo' },
  );
  const fence = { gen: 0, sessionEpoch: 'epoch-1' };
  const created = await store.transitionConfig(cfg => createToken(cfg, { label: 'Model uji' }), fence, 'school');
  return { dir, store, fence, token: created.plaintext, entry: created.entry };
}

const call = (handle, name, args = {}, id = 1) =>
  handle({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
const payload = response => JSON.parse(response.result.content[0].text);

test('protocol handshake, tool list has no apply/delete/export tools', async () => {
  const { dir, store, token } = await fixture();
  try {
    const handle = createMcpHandler({ store, token });
    const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    expect(init.result.serverInfo.name).toBe('perpusku-theme');
    expect(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = list.result.tools.map(t => t.name);
    expect(names).toEqual(['get_design_context', 'list_themes', 'get_theme', 'validate_theme', 'preview_theme', 'search_catalog', 'get_record', 'library_stats', 'lookup_member', 'checkout', 'lookup_copy', 'checkin', 'propose_theme']);
    expect(names.some(n => /apply|rollback|delete|export|catalog_write|member_write/.test(n))).toBe(false);
    expect((await handle({ jsonrpc: '2.0', id: 3, method: 'nope' })).error.code).toBe(-32601);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('propose-only flow: context, validate, preview, propose, own-draft visibility', async () => {
  const { dir, store, token, entry } = await fixture();
  try {
    const handle = createMcpHandler({ store, token });
    const context = payload(await call(handle, 'get_design_context'));
    expect(context.activeTheme.id).toBe('editorial');
    expect(context.library.name).toBe('Perpus MCP');
    expect(JSON.stringify(context)).not.toContain('appSecret');
    const invalid = senja(); invalid.css = 'body{}';
    expect(payload(await call(handle, 'validate_theme', { package: invalid })).ok).toBe(false);
    const preview = payload(await call(handle, 'preview_theme', { package: senja(), surface: 'landing' }));
    expect(preview.ok).toBe(true);
    expect(preview.html).toContain('data-theme="senja-pustaka"');
    expect(preview.html).not.toContain('Perpus MCP'); // fixture data only
    const proposed = payload(await call(handle, 'propose_theme', { package: senja() }));
    expect(proposed.ok).toBe(true);
    expect(proposed.note).toContain('not applied');
    const config = await store.getConfig();
    expect(config.theme).toBe('editorial'); // propose never applies
    const drafts = sanitizeDrafts(config);
    expect(drafts).toHaveLength(1);
    expect(drafts[0].by).toBe(`mcp:${entry.id}`);
    const listed = payload(await call(handle, 'list_themes'));
    expect(listed.ownDrafts).toHaveLength(1);
    expect(payload(await call(handle, 'get_theme', { id: proposed.draftId })).id).toBe('senja-pustaka');
    expect(payload(await call(handle, 'get_theme', { id: 'editorial' })).id).toBe('editorial');
    // A second token cannot see the first token's draft.
    const other = await store.transitionConfig(cfg => createToken(cfg, { label: 'Model lain' }), { gen: 0, sessionEpoch: 'epoch-1' }, 'school');
    const otherHandle = createMcpHandler({ store, token: other.plaintext });
    expect(payload(await call(otherHandle, 'list_themes')).ownDrafts).toEqual([]);
    expect((await call(otherHandle, 'get_theme', { id: proposed.draftId })).result.isError).toBe(true);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('auth: wrong, expired, revoked, and read-only tokens are rejected per scope', async () => {
  const { dir, store, token, entry, fence } = await fixture();
  try {
    const wrong = createMcpHandler({ store, token: 'pk_mcp_wrong' });
    expect((await call(wrong, 'list_themes')).result.isError).toBe(true);
    const readOnly = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Baca saja', scopes: ['theme:read'] }), fence, 'school');
    const readHandle = createMcpHandler({ store, token: readOnly.plaintext });
    expect(payload(await call(readHandle, 'list_themes')).builtins).toHaveLength(3);
    const denied = await call(readHandle, 'propose_theme', { package: senja() });
    expect(denied.result.isError).toBe(true);
    expect(denied.result.content[0].text).toContain('theme:propose');
    // Revocation takes effect immediately, mid-session.
    const handle = createMcpHandler({ store, token });
    expect(payload(await call(handle, 'list_themes')).builtins).toHaveLength(3);
    await store.transitionConfig(cfg => revokeToken(cfg, entry.id), fence, 'school');
    expect((await call(handle, 'list_themes')).result.isError).toBe(true);
    // Expiry.
    const cfg = await store.getConfig();
    expect(authenticateToken(cfg, readOnly.plaintext, { now: new Date(Date.now() + 31 * 86_400_000) })).toBeNull();
    // Plaintext never stored; only its hash.
    expect(JSON.stringify(cfg)).not.toContain(token);
    expect(JSON.stringify(cfg)).toContain(hashToken(token));
    // Tampered scope in stored config is dropped by the whitelist.
    const tampered = { mcpTokens: [{ ...sanitizeTokens(cfg)[0], scopes: ['theme:apply'] }] };
    expect(sanitizeTokens(tampered)).toEqual([]);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('admin token routes: create shows plaintext once, revoke works, anon blocked', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createApp } = await import('../src/app.js');
  const { FileStore } = await import('../src/store.js');
  const dir = await mkdtemp(join(tmpdir(), 'pk-mcp-admin-'));
  try {
    const store = new FileStore(dir);
    const app = createApp(store, {});
    const form = (values, cookie) => ({
      method: 'POST',
      headers: { 'x-pustakaku-client': '1', 'content-type': 'application/x-www-form-urlencoded', ...(cookie ? { cookie } : {}) },
      body: new URLSearchParams(values),
    });
    await app.request('/install', form({
      libraryName: 'Perpus Token', profile: 'school', adminName: 'Admin',
      username: 'admin', password: 'password123', password2: 'password123',
    }));
    expect((await app.request('/pengaturan/mcp/token', form({ label: 'x' }))).headers.get('location')).toBe('/login');
    const login = await app.request('/login', form({ username: 'admin', password: 'password123' }));
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    const created = await app.request('/pengaturan/mcp/token', form({ label: 'Claude laptop', scope: 'propose', ttlDays: '7' }, cookie));
    expect(created.status).toBe(200);
    expect(created.headers.get('cache-control')).toContain('no-store');
    const html = await created.text();
    const plaintext = html.match(/value="(pk_mcp_[^"]+)"/)[1];
    const config = await store.getConfig();
    expect(JSON.stringify(config)).not.toContain(plaintext);
    expect(sanitizeTokens(config)).toHaveLength(1);
    const pengaturan = await (await app.request('/pengaturan', { headers: { cookie } })).text();
    expect(pengaturan).toContain('Token MCP');
    expect(pengaturan).toContain('Claude laptop');
    expect(pengaturan).not.toContain(plaintext);
    const tokenId = sanitizeTokens(config)[0].id;
    expect((await app.request('/pengaturan/mcp/token/cabut', form({ tokenId }, cookie))).status).toBe(302);
    expect(authenticateToken(await store.getConfig(), plaintext)).toBeNull();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('stdio subprocess refuses FileStore/DATA_DIR before opening store (Dot PR#36 R2 P1)', async () => {
  const { dir, token } = await fixture();
  try {
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const before = await readFile(join(dir, 'db.json'), 'utf8');
    const env = { ...process.env, PERPUSKU_MCP_TOKEN: token, DATA_DIR: dir };
    delete env.DATABASE_URL;
    const proc = Bun.spawn(['bun', 'scripts/mcp-stdio.js'], {
      cwd: new URL('..', import.meta.url).pathname,
      env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
    });
    proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`);
    await proc.stdin.end();
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    expect(await proc.exited).toBe(1);
    expect(out).toBe(''); // protocol channel stays clean on refusal
    expect(err).toContain('requires DATABASE_URL (MariaDB)');
    expect(err).toContain('FileStore/DATA_DIR');
    // Refused before opening the store: db.json byte-identical, no lock debris.
    expect(await readFile(join(dir, 'db.json'), 'utf8')).toBe(before);
    const { readdir } = await import('node:fs/promises');
    expect((await readdir(dir)).sort()).toEqual(['db.json']);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

const sqlTestUrl = process.env.CIRCULATION_TEST_MYSQL_URL || process.env.TEST_MARIADB_URL;
// MariaDB is the only concurrent MCP backend: two pools (web + MCP) on one
// DB must see revoke/propose/unrelated writes without stale overwrite.
// Opt-in like circulation: disposable empty DB, tables dropped after.
test.skipIf(!sqlTestUrl)('MariaDB two pools: propose, revoke, unrelated data preserved (Dot PR#36 R2 P1)', async () => {
  const { makeStore } = await import('../src/store.js');
  const mysql = (await import('mysql2/promise')).default;
  const conn = await mysql.createConnection(sqlTestUrl);
  const stores = [];
  const open = () => { const store = makeStore({ DATABASE_URL: sqlTestUrl }); stores.push(store); return store; };
  try {
    const [tables] = await conn.query('SHOW TABLES');
    if (tables.length) throw new Error('use a dedicated empty DB');
    const web = open();
    const mcp = open();
    await web.install(
      { installed: true, theme: 'editorial', libraryName: 'Perpus MCP SQL', profile: 'school', appSecret: 'x'.repeat(32), sessionEpoch: 'epoch-1' },
      'admin', `scrypt:${'a'.repeat(32)}:${'b'.repeat(128)}`, { title: 'Demo', author: 'Demo', kind: 'demo' },
    );
    const fence = { gen: 0, sessionEpoch: 'epoch-1' };
    const created = await web.transitionConfig(cfg => createToken(cfg, { label: 'Model SQL' }), fence, 'school');
    const handle = createMcpHandler({ store: mcp, token: created.plaintext });
    expect(payload(await call(handle, 'propose_theme', { package: senja() })).ok).toBe(true);
    // Unrelated web write after the MCP propose must not drop the draft,
    // and the MCP draft must not drop the web record.
    await web.addRecord({ title: 'Buku SQL', author: 'Penulis', kind: 'book', copies: 1 }, fence);
    await web.updateConfigFields({ address: 'Jl. SQL' }, fence, 'school');
    const fresh = await open().getConfig();
    expect(fresh.address).toBe('Jl. SQL');
    expect(sanitizeDrafts(fresh)).toHaveLength(1);
    expect((await open().listRecords()).some(r => r.title === 'Buku SQL')).toBe(true);
    // Revoke on the web pool takes effect on the MCP pool immediately.
    await web.transitionConfig(cfg => revokeToken(cfg, created.entry.id), fence, 'school');
    expect((await call(handle, 'list_themes')).result.isError).toBe(true);
    expect((await call(handle, 'propose_theme', { package: senja() })).result.isError).toBe(true);
    expect(sanitizeDrafts(await open().getConfig())).toHaveLength(1); // draft survives revoke
  } finally {
    await Promise.allSettled(stores.map(store => store.pool?.end()));
    await conn.query('DROP TABLE IF EXISTS loans, members, records, admins, app_config, schema_migrations').catch(() => {});
    await conn.end().catch(() => {});
  }
}, 15000);

test('backup export omits token hashes and restore invalidates tokens (Dot PR#36 P1)', async () => {
  const { dir, store, token, entry, fence } = await fixture();
  try {
    const backup = await store.exportAll();
    expect(JSON.stringify(backup)).not.toContain(hashToken(token));
    expect(backup.config.mcpTokens).toBeUndefined();
    // Old backup taken before revoke, with tokens smuggled back in:
    const poisoned = structuredClone(backup);
    poisoned.config.mcpTokens = (await store.getConfig()).mcpTokens;
    await store.transitionConfig(cfg => revokeToken(cfg, entry.id), fence, 'school');
    await store.importAll(poisoned, fence);
    const config = await store.getConfig();
    expect(config.mcpTokens).toEqual([]);
    expect(authenticateToken(config, token)).toBeNull();
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('token cap: replacement after revoke authenticates, actives retained (Dot PR#36 P2)', async () => {
  const { dir, store, fence } = await fixture();
  try {
    const made = [];
    for (let i = 0; i < 9; i++) {
      made.push(await store.transitionConfig(cfg => createToken(cfg, { label: `T${i}` }), fence, 'school'));
    }
    const full = await store.transitionConfig(cfg => createToken(cfg, { label: 'overflow' }), fence, 'school');
    expect(full.ok).toBe(false); // 10 active already (fixture + 9)
    await store.transitionConfig(cfg => revokeToken(cfg, made[0].entry.id), fence, 'school');
    const replacement = await store.transitionConfig(cfg => createToken(cfg, { label: 'pengganti' }), fence, 'school');
    expect(replacement.ok).toBe(true);
    const config = await store.getConfig();
    expect(authenticateToken(config, replacement.plaintext)?.label).toBe('pengganti');
    expect(sanitizeTokens(config).filter(t => !t.revokedAt)).toHaveLength(10);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('token cap: 11th token after 10 revocations authenticates (Gemini PR#36 P2)', () => {
  let cfg = { mcpTokens: [] };
  for (let i = 0; i < 10; i++) {
    const made = createToken(cfg, { label: `T${i}` });
    expect(made.ok).toBe(true);
    cfg = { mcpTokens: made.fields.mcpTokens };
    cfg = { mcpTokens: revokeToken(cfg, made.entry.id).fields.mcpTokens };
  }
  expect(sanitizeTokens(cfg).filter(t => !t.revokedAt)).toHaveLength(0);
  const eleventh = createToken(cfg, { label: 'kesebelas' });
  expect(eleventh.ok).toBe(true);
  cfg = { mcpTokens: eleventh.fields.mcpTokens };
  expect(authenticateToken(cfg, eleventh.plaintext)?.label).toBe('kesebelas');
  expect(sanitizeTokens(cfg).filter(t => !t.revokedAt)).toHaveLength(1);
});

test('identical proposal from two tokens yields separate own drafts (Dot PR#36 P2)', async () => {
  const { dir, store, token, fence } = await fixture();
  try {
    const other = await store.transitionConfig(cfg => createToken(cfg, { label: 'Model lain' }), fence, 'school');
    const first = payload(await call(createMcpHandler({ store, token }), 'propose_theme', { package: senja() }));
    const second = payload(await call(createMcpHandler({ store, token: other.plaintext }), 'propose_theme', { package: senja() }));
    expect(second.ok).toBe(true);
    expect(second.duplicate).toBe(false);
    expect(second.draftId).not.toBe(first.draftId);
    expect(payload(await call(createMcpHandler({ store, token: other.plaintext }), 'list_themes')).ownDrafts).toHaveLength(1);
    // Same token re-proposing still dedupes to its own draft.
    const again = payload(await call(createMcpHandler({ store, token }), 'propose_theme', { package: senja() }));
    expect(again.duplicate).toBe(true);
    expect(again.draftId).toBe(first.draftId);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('bounded stdin lines: oversize discarded, next line intact (Mia PR#36 P3)', async () => {
  const { boundedLines } = await import('../src/mcp/stdio-lines.js');
  async function* chunks(parts) { for (const part of parts) yield Buffer.from(part); }
  const collect = async parts => {
    const frames = [];
    for await (const frame of boundedLines(chunks(parts), 16)) frames.push(frame);
    return frames;
  };
  // Oversize line split across chunks, then a valid line, CRLF, EOF partial.
  expect(await collect(['{"big":"', 'x'.repeat(64), '"}\n', '{"ok":1}\r\n', '{"tail":2}']))
    .toEqual([{ tooLarge: true }, { line: '{"ok":1}' }, { line: '{"tail":2}' }]);
  // Exactly at cap passes; cap+1 in one chunk is discarded, stream resyncs.
  expect(await collect([`${'a'.repeat(16)}\n${'b'.repeat(17)}\nc\n`]))
    .toEqual([{ line: 'a'.repeat(16) }, { tooLarge: true }, { line: 'c' }]);
  // Oversize at EOF without newline still reports once.
  expect(await collect(['x'.repeat(100)])).toEqual([{ tooLarge: true }]);
});

test('slice5 read tools: opt-in scopes, public projection, aggregate stats, no PII', async () => {
  const { dir, store, token, fence } = await fixture();
  try {
    const book = await store.addRecord(
      { title: 'Laskar Pelangi', author: 'Andrea Hirata', publisher: 'Bentang Pustaka', classification: '813', year: 2005, isbn: '9793062797', category: 'Fiksi', copies: 2, documentUrl: 'https://example.org/lp.pdf', kind: 'book' },
      fence,
    );
    const bumi = await store.addRecord({ title: 'Bumi Manusia', author: 'Pramoedya', copies: 1, kind: 'book', documentUrl: 'https://user:pass@example.org/bumi.pdf' }, fence);
    const magazine = await store.addRecord(
      { title: 'Majalah Tempo', author: 'Redaksi', publisher: 'Tempo Media', classification: '050', copies: 5, kind: 'majalah', documentUrl: 'javascript:alert(1)' },
      fence,
    );
    const { revision } = await store.circulationSnapshot();
    const member = await store.createMember({ code: 'AG-001', name: 'Nama Rahasia Anggota' }, revision);
    const afterMember = await store.circulationSnapshot();
    const { randomUUID } = await import('node:crypto');
    await store.checkout({ loanId: randomUUID(), memberId: member.id, recordId: book.id, copyNumber: 1, copyVersion: 0 }, afterMember.revision, fence);
    // Default theme token cannot read catalog/stats.
    const themeHandle = createMcpHandler({ store, token });
    expect((await call(themeHandle, 'search_catalog', {})).result.isError).toBe(true);
    expect((await call(themeHandle, 'library_stats')).result.isError).toBe(true);
    const catalogToken = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Katalog', scopes: ['catalog:read', 'reports:read'] }), fence, 'school');
    const handle = createMcpHandler({ store, token: catalogToken.plaintext });
    const search = payload(await call(handle, 'search_catalog', { query: 'pelangi' }));
    expect(search.total).toBe(1);
    // Opaque OPAC public id only (Mia PR#37 P2): never the raw record id,
    // from which staff copy codes `<recordId>:<n>` are derivable.
    const publicId = publicIdFor('x'.repeat(32), book.id);
    expect(search.records[0]).toMatchObject({ id: publicId, title: 'Laskar Pelangi', kind: 'book', copies: 2, availableCopies: 1 });
    expect(search.records[0].id).not.toBe(book.id);
    // Search covers publisher/classification/category like OPAC.
    for (const query of ['bentang', '813', 'fiksi']) {
      expect(payload(await call(handle, 'search_catalog', { query })).total).toBe(1);
    }
    const all = payload(await call(handle, 'search_catalog', { limit: 500 }));
    expect(all.limit).toBe(50);
    expect(all.total).toBe(3); // demo record excluded
    expect(JSON.stringify(all)).not.toContain('Nama Rahasia');
    expect(JSON.stringify(all)).not.toContain('AG-001');
    for (const raw of [book, bumi, magazine]) {
      expect(JSON.stringify(all)).not.toContain(raw.id);
      expect(JSON.stringify(all)).not.toContain(`${raw.id}:1`);
    }
    // Non-book: kind projected, not loanable, invalid documentUrl -> null.
    const mag = all.records.find(r => r.title === 'Majalah Tempo');
    expect(mag).toMatchObject({ kind: 'majalah', copies: 5, availableCopies: 0, documentUrl: null });
    // Credential-bearing documentUrl is also nulled, valid https kept.
    expect(all.records.find(r => r.title === 'Bumi Manusia').documentUrl).toBeNull();
    const record = payload(await call(handle, 'get_record', { id: publicId }));
    expect(record.documentUrl).toBe('https://example.org/lp.pdf');
    expect(JSON.stringify(record)).not.toContain(book.id);
    // No enumeration oracle: raw staff id, demo public id, and a missing
    // id are indistinguishable.
    const demo = (await store.circulationSnapshot()).records.find(r => r.kind === 'demo');
    const errors = [];
    for (const id of [book.id, `${book.id}:1`, publicIdFor('x'.repeat(32), demo.id), 'nope']) {
      const res = await call(handle, 'get_record', { id });
      expect(res.result.isError).toBe(true);
      errors.push(res.result.content[0].text);
    }
    expect(new Set(errors).size).toBe(1);
    const stats = payload(await call(handle, 'library_stats'));
    expect(stats).toMatchObject({ totalTitles: 3, totalCopies: 8, availableCopies: 2, activeLoans: 1, overdueLoans: 0, memberCount: 1, totalLoans: 1, loansThisMonth: 1 });
    expect(JSON.stringify(stats)).not.toContain('Nama Rahasia');
    // Catalog token cannot propose themes.
    expect((await call(handle, 'propose_theme', { package: senja() })).result.isError).toBe(true);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('slice5 fix: WIB month boundary, stable sort tiebreak, raw ids absent', async () => {
  const { dir, store, fence } = await fixture();
  try {
    const catalogToken = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Katalog', scopes: ['catalog:read', 'reports:read'] }), fence, 'school');
    const rawA = '11111111-1111-4111-8111-111111111111';
    const rawB = '22222222-2222-4222-8222-222222222222';
    const snapshot = {
      records: [
        { id: rawB, title: 'Judul Sama', author: 'Penulis Sama', kind: 'book', copies: 1 },
        { id: rawA, title: 'Judul Sama', author: 'Penulis Sama', kind: 'book', copies: 1 },
      ],
      members: [],
      loans: [
        // 2026-12-31 23:30 WIB (previous WIB month) and 2027-01-01 00:00 WIB.
        { id: 'loan-a', recordId: rawA, memberId: 'm1', copyNumber: 1, loanedAt: '2026-12-31T16:30:00.000Z', dueAt: '2027-01-14T16:30:00.000Z', returnedAt: '2027-01-02T00:00:00.000Z' },
        { id: 'loan-b', recordId: rawB, memberId: 'm1', copyNumber: 1, loanedAt: '2026-12-31T17:00:00.000Z', dueAt: '2027-01-14T17:00:00.000Z', returnedAt: null },
      ],
    };
    const fakeStore = {
      getConfig: () => store.getConfig(),
      transitionConfig: (...args) => store.transitionConfig(...args),
      circulationSnapshot: async () => snapshot,
    };
    // 2027-01-01 00:30 WIB: only the second loan is this (WIB) month;
    // UTC month math would count both as December.
    const handle = createMcpHandler({ store: fakeStore, token: catalogToken.plaintext, now: () => new Date('2026-12-31T17:30:00.000Z') });
    const stats = payload(await call(handle, 'library_stats'));
    expect(stats).toMatchObject({ totalLoans: 2, loansThisMonth: 1, activeLoans: 1 });
    // Equal title+author: deterministic public-id tiebreak across pages.
    const expected = [rawA, rawB].map(id => publicIdFor('x'.repeat(32), id)).sort();
    const page1 = payload(await call(handle, 'search_catalog', { limit: 1, offset: 0 }));
    const page2 = payload(await call(handle, 'search_catalog', { limit: 1, offset: 1 }));
    expect([page1.records[0].id, page2.records[0].id]).toEqual(expected);
    expect(JSON.stringify([page1, page2])).not.toContain(rawA);
    expect(JSON.stringify([page1, page2])).not.toContain(rawB);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('slice6 circulation write: scope, dry-run, idempotent checkout/checkin, desk lookup', async () => {
  const { dir, store, token, fence } = await fixture();
  try {
    const book = await store.addRecord({ title: 'Laskar Pelangi', author: 'Andrea Hirata', copies: 2, kind: 'book' }, fence);
    const { revision } = await store.circulationSnapshot();
    await store.createMember({ code: 'AG-001', name: 'Dewi Lestari' }, revision);
    // Theme token has no circulation access.
    const themeHandle = createMcpHandler({ store, token });
    expect((await call(themeHandle, 'lookup_member', { code: 'AG-001' })).result.isError).toBe(true);
    expect((await call(themeHandle, 'checkout', { memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'key-12345678' })).result.isError).toBe(true);
    const circ = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Meja sirkulasi', scopes: ['catalog:read', 'circulation:write'] }), fence, 'school');
    const handle = createMcpHandler({ store, token: circ.plaintext });
    expect(payload(await call(handle, 'lookup_member', { code: 'ag-001' })))
      .toEqual({ code: 'AG-001', name: 'Dewi Lestari', activeLoans: 0, overdueLoans: 0, loans: [] });
    // Dry-run validates, writes nothing, does not consume the key.
    const dry = payload(await call(handle, 'checkout', { memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'checkout-0001', dryRun: true }));
    expect(dry).toMatchObject({ ok: true, dryRun: true, title: 'Laskar Pelangi', copyNumber: 1 });
    expect((await store.circulationSnapshot()).loans).toHaveLength(0);
    // Missing key rejected.
    expect((await call(handle, 'checkout', { memberCode: 'AG-001', copyCode: `${book.id}:1` })).result.isError).toBe(true);
    const loan = payload(await call(handle, 'checkout', { memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'checkout-0001' }));
    expect(loan).toMatchObject({ ok: true, duplicate: false, memberCode: 'AG-001', title: 'Laskar Pelangi', copyNumber: 1, returnedAt: null });
    expect(JSON.stringify(loan)).not.toContain('Dewi');
    // Replay same key+payload: same loan, no second loan.
    const replay = payload(await call(handle, 'checkout', { memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'checkout-0001' }));
    expect(replay).toMatchObject({ duplicate: true, loanId: loan.loanId });
    expect((await store.circulationSnapshot()).loans).toHaveLength(1);
    // Same key, different payload: 409 conflict.
    const conflict = await call(handle, 'checkout', { memberCode: 'AG-001', copyCode: `${book.id}:2`, idempotencyKey: 'checkout-0001' });
    expect(conflict.result.isError).toBe(true);
    expect(conflict.result.content[0].text).toContain('409');
    // Busy copy with fresh key rejected; second copy via public id works.
    expect((await call(handle, 'checkout', { memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'checkout-0002' })).result.isError).toBe(true);
    const search = payload(await call(handle, 'search_catalog', { query: 'pelangi' }));
    const loan2 = payload(await call(handle, 'checkout', { memberCode: 'AG-001', recordId: search.records[0].id, idempotencyKey: 'checkout-0003' }));
    expect(loan2).toMatchObject({ ok: true, copyNumber: 2 });
    expect(payload(await call(handle, 'lookup_member', { code: 'AG-001' })).activeLoans).toBe(2);
    // Checkin is bound to loanId (via lookup_copy scan), dry-run then real,
    // replay duplicate, second fresh checkin errors already-returned.
    const desk = payload(await call(handle, 'lookup_copy', { copyCode: `${book.id}:1` }));
    expect(desk).toMatchObject({ title: 'Laskar Pelangi', copyNumber: 1, available: false, loan: { loanId: loan.loanId, memberCode: 'AG-001' } });
    expect(payload(await call(handle, 'checkin', { loanId: loan.loanId, dryRun: true })).dryRun).toBe(true);
    const returned = payload(await call(handle, 'checkin', { loanId: loan.loanId, idempotencyKey: 'checkin-0001' }));
    expect(returned.ok).toBe(true);
    expect(returned.returnedAt).not.toBeNull();
    const returnedReplay = payload(await call(handle, 'checkin', { loanId: loan.loanId, idempotencyKey: 'checkin-0001' }));
    expect(returnedReplay).toMatchObject({ duplicate: true, loanId: loan.loanId });
    expect((await call(handle, 'checkin', { loanId: loan.loanId, idempotencyKey: 'checkin-0002' })).result.isError).toBe(true);
    expect(payload(await call(handle, 'lookup_copy', { copyCode: `${book.id}:1` })).available).toBe(true);
    // Unknown member/copy errors do not leak.
    expect((await call(handle, 'checkout', { memberCode: 'XX-9', copyCode: `${book.id}:1`, idempotencyKey: 'checkout-0009' })).result.isError).toBe(true);
    expect((await call(handle, 'checkout', { memberCode: 'AG-001', copyCode: 'tidak-ada:1', idempotencyKey: 'checkout-0010' })).result.isError).toBe(true);
    // Ledger never leaves in backup.
    const backup = await store.exportAll();
    expect(backup.config.mcpLedger).toBeUndefined();
    expect(JSON.stringify(backup.config)).not.toContain('checkout-0001');
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('slice6 Dot fixes: selector conflict, checkin inference, atomic receipt replay', async () => {
  const { dir, store, fence } = await fixture();
  try {
    const bookA = await store.addRecord({ title: 'Buku A', author: 'X', copies: 2, kind: 'book' }, fence);
    const bookB = await store.addRecord({ title: 'Buku B', author: 'Y', copies: 1, kind: 'book' }, fence);
    const { revision } = await store.circulationSnapshot();
    await store.createMember({ code: 'AG-001', name: 'Dewi' }, revision);
    const circ = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Meja', scopes: ['catalog:read', 'circulation:write'] }), fence, 'school');
    const handle = createMcpHandler({ store, token: circ.plaintext });
    const search = payload(await call(handle, 'search_catalog', { query: 'Buku B' }));
    // Contradictory selectors: no write.
    const conflict = await call(handle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${bookA.id}:1`, recordId: search.records[0].id, idempotencyKey: 'conflict-001',
    });
    expect(conflict.result.isError).toBe(true);
    expect(conflict.result.content[0].text).toContain('conflicting');
    const conflict2 = await call(handle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${bookA.id}:1`, copyNumber: 2, idempotencyKey: 'conflict-002',
    });
    expect(conflict2.result.isError).toBe(true);
    expect((await store.circulationSnapshot()).loans).toHaveLength(0);
    // Concurrent same key, different payload: exactly one loan.
    const outcomes = await Promise.all([
      call(handle, 'checkout', { memberCode: 'AG-001', copyCode: `${bookA.id}:1`, idempotencyKey: 'race-key-001' }),
      call(handle, 'checkout', { memberCode: 'AG-001', copyCode: `${bookA.id}:2`, idempotencyKey: 'race-key-001' }),
    ]);
    expect(outcomes.filter(o => !o.result.isError)).toHaveLength(1);
    expect((await store.circulationSnapshot()).loans).toHaveLength(1);
    const firstLoan = (await store.circulationSnapshot()).loans[0];
    // Receipt recorded atomically with the loan.
    expect((await store.getConfig()).mcpLedger).toHaveLength(1);
    // lookup_copy by recordId only: uniquely active copy inferred.
    const searchA = payload(await call(handle, 'search_catalog', { query: 'Buku A' }));
    const deskA = payload(await call(handle, 'lookup_copy', { recordId: searchA.records[0].id }));
    expect(deskA.loan.loanId).toBe(firstLoan.id);
    const returned = payload(await call(handle, 'checkin', { loanId: firstLoan.id, idempotencyKey: 'return-0001' }));
    expect(returned).toMatchObject({ ok: true, loanId: firstLoan.id, copyNumber: firstLoan.copyNumber });
    // Re-checkout same copy to same member, then replay old checkin key:
    // returns the original receipt, never touches the new active loan.
    const again = payload(await call(handle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${bookA.id}:${firstLoan.copyNumber}`, idempotencyKey: 'checkout-again1',
    }));
    expect(again.ok).toBe(true);
    const replay = payload(await call(handle, 'checkin', { loanId: firstLoan.id, idempotencyKey: 'return-0001' }));
    expect(replay).toMatchObject({ duplicate: true, loanId: firstLoan.id });
    const loans = (await store.circulationSnapshot()).loans;
    expect(loans.find(l => l.id === again.loanId).returnedAt).toBeNull();
    // Two active copies: recordId-only lookup_copy is ambiguous, no write.
    await call(handle, 'checkout', { memberCode: 'AG-001', copyCode: `${bookA.id}:${firstLoan.copyNumber === 1 ? 2 : 1}`, idempotencyKey: 'checkout-again2' });
    const ambiguous = await call(handle, 'lookup_copy', { recordId: searchA.records[0].id });
    expect(ambiguous.result.isError).toBe(true);
    expect(ambiguous.result.content[0].text).toContain('several copies');
    expect((await store.circulationSnapshot()).loans.filter(l => l.returnedAt === null)).toHaveLength(2);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('slice6 ledger eviction is FIFO, newest receipt survives (Astra P1)', async () => {
  const { dir, store, fence } = await fixture();
  try {
    const book = await store.addRecord({ title: 'Buku Evict', author: 'X', copies: 1, kind: 'book' }, fence);
    const { revision } = await store.circulationSnapshot();
    await store.createMember({ code: 'AG-001', name: 'Dewi' }, revision);
    const hex = n => n.toString(16).padStart(64, '0');
    const seeded = [
      { id: hex(1), digest: hex(2), kind: 'checkin', result: { loanId: 'old-return' }, at: '2026-01-01T00:00:00.000Z' },
      ...Array.from({ length: 999 }, (_, i) => ({
        id: hex(100 + i), digest: hex(200 + i), kind: 'checkout', result: {}, at: '2026-01-01T00:00:00.000Z',
      })),
    ];
    await store.transitionConfig(() => ({ fields: { mcpLedger: seeded } }), fence, 'school');
    const circ = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Meja', scopes: ['circulation:write'] }), fence, 'school');
    const handle = createMcpHandler({ store, token: circ.plaintext });
    const loan = payload(await call(handle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'evict-check-01',
    }));
    expect(loan.ok).toBe(true);
    const ledger = (await store.getConfig()).mcpLedger;
    expect(ledger).toHaveLength(1000);
    // FIFO: oldest entry evicted regardless of kind, fresh receipt kept.
    expect(ledger.some(e => e.result.loanId === 'old-return')).toBe(false);
    expect(ledger.at(-1).result.loanId).toBe(loan.loanId);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('slice6 checkin replay after ledger eviction cannot return re-loaned copy (Dot R2 P1)', async () => {
  const { dir, store, fence } = await fixture();
  try {
    const book = await store.addRecord({ title: 'Buku Replay', author: 'X', copies: 1, kind: 'book' }, fence);
    const { revision } = await store.circulationSnapshot();
    await store.createMember({ code: 'AG-001', name: 'Dewi' }, revision);
    await store.createMember({ code: 'AG-002', name: 'Budi' }, (await store.circulationSnapshot()).revision);
    const circ = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Meja', scopes: ['circulation:write'] }), fence, 'school');
    const handle = createMcpHandler({ store, token: circ.plaintext });
    const loan1 = payload(await call(handle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'replay-out-01',
    }));
    const back = payload(await call(handle, 'checkin', { loanId: loan1.loanId, idempotencyKey: 'replay-in-001' }));
    expect(back.ok).toBe(true);
    // Evict the receipt: 1000 intervening checkin receipts replace ledger.
    const hex = n => n.toString(16).padStart(64, '0');
    await store.transitionConfig(() => ({
      fields: {
        mcpLedger: Array.from({ length: 1000 }, (_, i) => ({
          id: hex(5000 + i), digest: hex(9000 + i), kind: 'checkin', result: {}, at: '2026-01-01T00:00:00.000Z',
        })),
      },
    }), fence, 'school');
    const loan2 = payload(await call(handle, 'checkout', {
      memberCode: 'AG-002', copyCode: `${book.id}:1`, idempotencyKey: 'replay-out-02',
    }));
    expect(loan2.ok).toBe(true);
    // Old key + old loanId replay: already-returned error, loan2 untouched.
    const replay = await call(handle, 'checkin', { loanId: loan1.loanId, idempotencyKey: 'replay-in-001' });
    expect(replay.result.isError).toBe(true);
    const loans = (await store.circulationSnapshot()).loans;
    expect(loans.find(l => l.id === loan2.loanId).returnedAt).toBeNull();
    expect(loans.filter(l => l.returnedAt === null)).toHaveLength(1);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('slice6 token revoked mid-call stops checkout and checkin writes (Mia delta3 P2)', async () => {
  const { dir, store, fence } = await fixture();
  try {
    const book = await store.addRecord({ title: 'Buku Cabut', author: 'X', copies: 1, kind: 'book' }, fence);
    const { revision } = await store.circulationSnapshot();
    await store.createMember({ code: 'AG-001', name: 'Dewi' }, revision);
    const circ = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Meja', scopes: ['circulation:write'] }), fence, 'school');
    // Revoke after handler auth/snapshot, immediately before store write.
    const racing = Object.create(store);
    racing.checkout = async (...args) => {
      await store.transitionConfig(cfg => revokeToken(cfg, circ.entry.id), fence, 'school');
      return store.checkout(...args);
    };
    const handle = createMcpHandler({ store: racing, token: circ.plaintext });
    const blocked = await call(handle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'revoke-out-01',
    });
    expect(blocked.result.isError).toBe(true);
    expect(blocked.result.content[0].text).toContain('unauthorized');
    expect((await store.circulationSnapshot()).loans).toHaveLength(0);
    expect((await store.getConfig()).mcpLedger ?? []).toHaveLength(0);
    // Fresh token checks out; revoke mid-checkin likewise stops the return.
    const circ2 = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Meja 2', scopes: ['circulation:write'] }), fence, 'school');
    const handle2 = createMcpHandler({ store, token: circ2.plaintext });
    const loan = payload(await call(handle2, 'checkout', {
      memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'revoke-out-02',
    }));
    expect(loan.ok).toBe(true);
    const racing2 = Object.create(store);
    racing2.checkin = async (...args) => {
      await store.transitionConfig(cfg => revokeToken(cfg, circ2.entry.id), fence, 'school');
      return store.checkin(...args);
    };
    const handle3 = createMcpHandler({ store: racing2, token: circ2.plaintext });
    const blockedIn = await call(handle3, 'checkin', { loanId: loan.loanId, idempotencyKey: 'revoke-in-001' });
    expect(blockedIn.result.isError).toBe(true);
    expect((await store.circulationSnapshot()).loans[0].returnedAt).toBeNull();
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('slice6 Astra fixes: malformed args rejected, saturated ledger, restore-race read', async () => {
  const { dir, store, fence } = await fixture();
  try {
    const book = await store.addRecord({ title: 'Buku Astra', author: 'X', copies: 2, kind: 'book' }, fence);
    const { revision } = await store.circulationSnapshot();
    await store.createMember({ code: 'AG-001', name: 'Dewi' }, revision);
    const circ = await store.transitionConfig(
      cfg => createToken(cfg, { label: 'Meja', scopes: ['catalog:read', 'circulation:write'] }), fence, 'school');
    const handle = createMcpHandler({ store, token: circ.plaintext });
    // Malformed dryRun string must not become a real checkout.
    for (const bad of [
      { memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'astra-bad-001', dryRun: 'true' },
      { memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'astra-bad-002', copyNumber: '2' },
      { memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'astra-bad-003', surprise: true },
      { memberCode: 42, copyCode: `${book.id}:1`, idempotencyKey: 'astra-bad-004' },
    ]) {
      expect((await call(handle, 'checkout', bad)).result.isError).toBe(true);
    }
    expect((await store.circulationSnapshot()).loans).toHaveLength(0);
    expect((await store.getConfig()).mcpLedger ?? []).toHaveLength(0);
    // Saturated all-checkin ledger: fresh checkout receipt survives,
    // same-key different-payload still conflicts.
    const hex = n => n.toString(16).padStart(64, '0');
    await store.transitionConfig(() => ({
      fields: {
        mcpLedger: Array.from({ length: 1000 }, (_, i) => ({
          id: hex(20000 + i), digest: hex(30000 + i), kind: 'checkin', result: {}, at: '2026-01-01T00:00:00.000Z',
        })),
      },
    }), fence, 'school');
    const loan = payload(await call(handle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'astra-sat-001',
    }));
    expect(loan.ok).toBe(true);
    const conflict = await call(handle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${book.id}:2`, idempotencyKey: 'astra-sat-001',
    });
    expect(conflict.result.isError).toBe(true);
    expect(conflict.result.content[0].text).toContain('409');
    expect((await store.circulationSnapshot()).loans).toHaveLength(1);
    // Restore/revoke landing mid-lookup: sensitive read must not leak.
    const racing = Object.create(store);
    racing.circulationSnapshot = async (...args) => {
      const snap = await store.circulationSnapshot(...args);
      await store.transitionConfig(cfg => revokeToken(cfg, circ.entry.id), fence, 'school');
      return snap;
    };
    const racingHandle = createMcpHandler({ store: racing, token: circ.plaintext });
    const leaked = await call(racingHandle, 'lookup_member', { code: 'AG-001' });
    expect(leaked.result.isError).toBe(true);
    expect(leaked.result.content[0].text).not.toContain('Dewi');
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('slice6 Dot delta5: auth fence on dry/negative exits, inferred-copy retry receipt', async () => {
  const { dir, store, fence } = await fixture();
  try {
    const book = await store.addRecord({ title: 'Buku Fence', author: 'X', copies: 2, kind: 'book' }, fence);
    const solo = await store.addRecord({ title: 'Buku Solo', author: 'Y', copies: 1, kind: 'book' }, fence);
    await store.addRecord({ title: 'Buku Idle', author: 'Z', copies: 1, kind: 'book' }, fence);
    const { revision } = await store.circulationSnapshot();
    await store.createMember({ code: 'AG-001', name: 'Dewi' }, revision);
    const mkToken = async label => store.transitionConfig(
      cfg => createToken(cfg, { label, scopes: ['catalog:read', 'circulation:write'] }), fence, 'school');
    // Baseline loans: both copies of `book` out (ambiguous lookup_copy),
    // solo's only copy out via inferred recordId checkout (last copy).
    const base = await mkToken('Meja dasar');
    const baseHandle = createMcpHandler({ store, token: base.plaintext });
    const loan1 = payload(await call(baseHandle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${book.id}:1`, idempotencyKey: 'fence-out-001',
    }));
    await call(baseHandle, 'checkout', {
      memberCode: 'AG-001', copyCode: `${book.id}:2`, idempotencyKey: 'fence-out-002',
    });
    const soloSearch = payload(await call(baseHandle, 'search_catalog', { query: 'Buku Solo' }));
    const soloLoan = payload(await call(baseHandle, 'checkout', {
      memberCode: 'AG-001', recordId: soloSearch.records[0].id, idempotencyKey: 'fence-solo-01',
    }));
    expect(soloLoan).toMatchObject({ ok: true, copyNumber: 1 });
    const bookSearch = payload(await call(baseHandle, 'search_catalog', { query: 'Buku Fence' }));
    const idleSearch = payload(await call(baseHandle, 'search_catalog', { query: 'Buku Idle' }));

    // Revoke landing inside circulationSnapshot: every dry-run and
    // negative/early exit must answer unauthorized with no data, never
    // a preview, title, or existence oracle. Fresh token per case.
    const racingHandle = async label => {
      const circ = await mkToken(label);
      const racing = Object.create(store);
      // Delegate config reads/writes to the real store: Object.create
      // alone would freeze FileStore's in-memory cache on first write.
      racing.getConfig = () => store.getConfig();
      racing.transitionConfig = (...args) => store.transitionConfig(...args);
      racing.circulationSnapshot = async (...args) => {
        const snap = await store.circulationSnapshot(...args);
        await store.transitionConfig(cfg => revokeToken(cfg, circ.entry.id), fence, 'school');
        return snap;
      };
      return createMcpHandler({ store: racing, token: circ.plaintext });
    };
    const cases = [
      ['dry checkout', 'checkout', { memberCode: 'AG-001', copyCode: `${solo.id}:1`, dryRun: true }],
      ['dry checkin', 'checkin', { loanId: loan1.loanId, dryRun: true }],
      ['lookup missing member', 'lookup_member', { code: 'XX-404' }],
      ['lookup ambiguous copy', 'lookup_copy', { recordId: bookSearch.records[0].id }],
      ['lookup no-active copy', 'lookup_copy', { recordId: idleSearch.records[0].id }],
      ['checkout unknown member', 'checkout', { memberCode: 'XX-404', copyCode: `${solo.id}:1`, idempotencyKey: 'fence-neg-001' }],
    ];
    for (const [label, tool, args] of cases) {
      const res = await call(await racingHandle(label), tool, args);
      expect(res.result.isError).toBe(true);
      expect(res.result.content[0].text).toContain('unauthorized');
      expect(res.result.content[0].text).not.toContain('Buku');
      expect(res.result.content[0].text).not.toContain('Dewi');
      expect(res.result.content[0].text).not.toContain(loan1.loanId);
    }
    // No writes from any fenced case.
    expect((await store.circulationSnapshot()).loans.filter(l => l.returnedAt === null)).toHaveLength(3);

    // Inferred-copy retry (P2): identical recordId-only checkout whose
    // first config reads miss the receipt (committed after them) and
    // whose snapshot therefore infers no copy — the authenticated
    // fresh-ledger recheck must return the original receipt, not
    // 'no copy available', and must not create a second loan.
    const stripLedger = (onSnapshot) => {
      const fake = Object.create(store);
      fake.transitionConfig = (...args) => store.transitionConfig(...args);
      let configReads = 0;
      fake.getConfig = async () => {
        configReads += 1;
        const cfg = await store.getConfig();
        return configReads <= 2 ? { ...cfg, mcpLedger: [] } : cfg;
      };
      if (onSnapshot) {
        fake.circulationSnapshot = async (...args) => {
          const snap = await store.circulationSnapshot(...args);
          await onSnapshot();
          return snap;
        };
      }
      return fake;
    };
    const retry = payload(await call(
      createMcpHandler({ store: stripLedger(), token: base.plaintext }),
      'checkout',
      { memberCode: 'AG-001', recordId: soloSearch.records[0].id, idempotencyKey: 'fence-solo-01' },
    ));
    expect(retry).toMatchObject({ ok: true, duplicate: true, loanId: soloLoan.loanId });
    expect((await store.circulationSnapshot()).loans).toHaveLength(3);

    // Same controlled ordering, but the token is revoked during the
    // snapshot: the fresh-duplicate recheck must authenticate its
    // config and refuse to disclose the receipt.
    const fencedRetry = await call(
      createMcpHandler({
        store: stripLedger(() => store.transitionConfig(
          cfg => revokeToken(cfg, base.entry.id), fence, 'school')),
        token: base.plaintext,
      }),
      'checkout',
      { memberCode: 'AG-001', recordId: soloSearch.records[0].id, idempotencyKey: 'fence-solo-01' },
    );
    expect(fencedRetry.result.isError).toBe(true);
    expect(fencedRetry.result.content[0].text).toContain('unauthorized');
    expect(fencedRetry.result.content[0].text).not.toContain(soloLoan.loanId);
    expect((await store.circulationSnapshot()).loans).toHaveLength(3);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});
