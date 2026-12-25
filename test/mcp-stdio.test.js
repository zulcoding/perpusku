import { expect, test } from 'bun:test';
import { createMcpHandler } from '../src/mcp/server.js';
import { authenticateToken, createToken, hashToken, revokeToken, sanitizeTokens } from '../src/mcp/tokens.js';
import { sanitizeDrafts } from '../src/themes/drafts.js';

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

test('protocol handshake, tool list has no apply/patron tools', async () => {
  const { dir, store, token } = await fixture();
  try {
    const handle = createMcpHandler({ store, token });
    const init = await handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    expect(init.result.serverInfo.name).toBe('perpusku-theme');
    expect(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    const list = await handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    const names = list.result.tools.map(t => t.name);
    expect(names).toEqual(['get_design_context', 'list_themes', 'get_theme', 'validate_theme', 'preview_theme', 'propose_theme']);
    expect(names.some(n => /apply|rollback|delete|member|loan|catalog_write/.test(n))).toBe(false);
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

test('stdio subprocess speaks newline JSON-RPC with env token', async () => {
  const { dir, store, token } = await fixture();
  try {
    const proc = Bun.spawn(['bun', 'scripts/mcp-stdio.js'], {
      cwd: new URL('..', import.meta.url).pathname,
      env: { ...process.env, PERPUSKU_MCP_TOKEN: token, DATA_DIR: dir },
      stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
    });
    const lines = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'propose_theme', arguments: { package: senja() } } },
    ];
    proc.stdin.write(lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    await proc.stdin.end();
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    expect(await proc.exited, err).toBe(0);
    const responses = out.trim().split('\n').map(l => JSON.parse(l));
    expect(responses).toHaveLength(2);
    expect(payload(responses[1]).ok).toBe(true);
    const { FileStore } = await import('../src/store.js');
    expect(sanitizeDrafts(await new FileStore(dir).getConfig())).toHaveLength(1);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

test('two FileStore processes/instances share DATA_DIR without stale overwrite (Dot PR#36 P1)', async () => {
  const { dir, store: app, token, entry, fence } = await fixture();
  try {
    const { FileStore } = await import('../src/store.js');
    const mcpStore = new FileStore(dir);
    const handle = createMcpHandler({ store: mcpStore, token });
    expect(payload(await call(handle, 'list_themes')).builtins).toHaveLength(3); // MCP loaded
    // App writes after MCP loaded: revoke + add a book.
    await app.transitionConfig(cfg => revokeToken(cfg, entry.id), fence, 'school');
    await app.addRecord({ title: 'Buku Baru', author: 'Penulis', kind: 'book', copies: 1 }, fence);
    // MCP sees revocation immediately (refresh-on-read), cannot propose.
    expect((await call(handle, 'propose_theme', { package: senja() })).result.isError).toBe(true);
    // New token via app; MCP proposes; app then writes unrelated config.
    const created = await app.transitionConfig(cfg => createToken(cfg, { label: 'Model 2' }), fence, 'school');
    const handle2 = createMcpHandler({ store: mcpStore, token: created.plaintext });
    expect(payload(await call(handle2, 'propose_theme', { package: senja() })).ok).toBe(true);
    await app.updateConfigFields({ address: 'Jl. Baru' }, fence, 'school');
    const fresh = await new FileStore(dir).getConfig();
    expect(fresh.address).toBe('Jl. Baru');
    expect(sanitizeDrafts(fresh)).toHaveLength(1); // MCP draft retained
    expect(sanitizeTokens(fresh).filter(t => !t.revokedAt)).toHaveLength(1);
    const records = await new FileStore(dir).listRecords();
    expect(records.some(r => r.title === 'Buku Baru')).toBe(true); // app write retained
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(dir, { recursive: true, force: true });
  }
});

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
