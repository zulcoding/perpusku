import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

// MCP slice 4 pairing tokens (design v2.3 §4-5, Dot sequencing note:
// pairing/revocation/installation binding ships with the first transport,
// not after). A token lives hashed in the installation config, so it is
// bound to exactly one installation; plaintext is shown to the admin once
// at creation and never stored or logged. Default scopes are the minimum
// for theme redesign: theme:read + theme:propose. There is no apply scope
// at any level — approval stays a dashboard admin action (ADR-0014).

export const MCP_SCOPES = Object.freeze(['theme:read', 'theme:propose', 'catalog:read', 'reports:read', 'circulation:write']);
// Default pairing stays theme-only; catalog/reports are opt-in per token
// (design v2.3: least privilege, no broad read scope).
export const DEFAULT_MCP_SCOPES = Object.freeze(['theme:read', 'theme:propose']);
export const MAX_MCP_TOKENS = 10;
const TOKEN_PREFIX = 'pk_mcp_';

export const hashToken = token => createHash('sha256').update(String(token)).digest('hex');

const isRecord = v => !!v && typeof v === 'object' && !Array.isArray(v);
const shortStr = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

// Stored token entries are re-whitelisted on every read, like theme state:
// a restored/tampered config cannot mint a token with extra scopes, a
// non-hash credential, or a missing expiry.
const isActiveToken = (t, nowMs) => !t.revokedAt && Date.parse(t.expiresAt) > nowMs;

export function sanitizeTokens(cfg, nowMs = Date.now()) {
  if (!Array.isArray(cfg?.mcpTokens)) return [];
  const valid = cfg.mcpTokens
    .filter(t => isRecord(t) && shortStr(t.id, 64) && shortStr(t.label, 80)
      && typeof t.hash === 'string' && /^[a-f0-9]{64}$/.test(t.hash)
      && Array.isArray(t.scopes) && t.scopes.length > 0
      && t.scopes.every(scope => MCP_SCOPES.includes(scope))
      && shortStr(t.createdAt, 40) && shortStr(t.expiresAt, 40)
      && (t.revokedAt === null || shortStr(t.revokedAt, 40))
      && (t.lastUsedAt === null || shortStr(t.lastUsedAt, 40)));
  // Active tokens are never crowded out by revoked/expired history
  // (Dot PR#36 P2): cap actives at MAX, keep a bounded terminal tail.
  const active = valid.filter(t => isActiveToken(t, nowMs)).slice(0, MAX_MCP_TOKENS);
  const terminal = valid.filter(t => !isActiveToken(t, nowMs)).slice(-MAX_MCP_TOKENS);
  return [...active, ...terminal];
}

// Create: returns the plaintext once; only its hash enters config fields.
export function createToken(cfg, { label, scopes = DEFAULT_MCP_SCOPES, ttlDays = 30, now = new Date() } = {}) {
  const tokens = sanitizeTokens(cfg);
  const active = tokens.filter(t => !t.revokedAt && Date.parse(t.expiresAt) > now.getTime());
  if (active.length >= MAX_MCP_TOKENS) {
    return { ok: false, code: 'TOO_MANY_TOKENS', message: `maksimal ${MAX_MCP_TOKENS} token MCP aktif; cabut token lama dulu` };
  }
  const cleanScopes = [...new Set(scopes)].filter(scope => MCP_SCOPES.includes(scope));
  if (!cleanScopes.length) return { ok: false, code: 'INVALID_SCOPE', message: 'scope token tidak valid' };
  const days = [1, 7, 30, 90].includes(ttlDays) ? ttlDays : 30;
  const plaintext = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  const entry = {
    id: randomUUID(),
    label: String(label || 'Model AI').trim().slice(0, 80) || 'Model AI',
    hash: hashToken(plaintext),
    scopes: cleanScopes,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + days * 86_400_000).toISOString(),
    revokedAt: null,
    lastUsedAt: null,
  };
  const terminal = tokens.filter(t => t.revokedAt || !(Date.parse(t.expiresAt) > now.getTime()));
  return { ok: true, plaintext, entry, fields: { mcpTokens: [...active, ...terminal.slice(-(MAX_MCP_TOKENS - 1)), entry] } };
}

export function revokeToken(cfg, tokenId, { now = new Date() } = {}) {
  const tokens = sanitizeTokens(cfg);
  if (!tokens.some(t => t.id === tokenId)) return { ok: false, code: 'TOKEN_NOT_FOUND' };
  return {
    ok: true,
    fields: {
      mcpTokens: tokens.map(t => (t.id === tokenId && !t.revokedAt
        ? { ...t, revokedAt: now.toISOString() }
        : t)),
    },
  };
}

// Authenticate a presented token against current config. Constant-time
// hash comparison; expiry and revocation checked on every call, so a
// revoked token stops working immediately, mid-session included.
export function authenticateToken(cfg, presented, { now = new Date() } = {}) {
  if (typeof presented !== 'string' || !presented.startsWith(TOKEN_PREFIX) || presented.length > 200) return null;
  const presentedHash = Buffer.from(hashToken(presented), 'hex');
  for (const entry of sanitizeTokens(cfg)) {
    if (!timingSafeEqual(Buffer.from(entry.hash, 'hex'), presentedHash)) continue;
    if (entry.revokedAt) return null;
    if (!(Date.parse(entry.expiresAt) > now.getTime())) return null;
    return entry;
  }
  return null;
}

export const tokenActor = entry => `mcp:${entry.id}`;
