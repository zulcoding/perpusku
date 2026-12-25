#!/usr/bin/env bun
// MCP slice 4 stdio entry: theme redesign tools, propose-only.
// Usage (MCP client config):
//   command: bun, args: [scripts/mcp-stdio.js]
//   env: PERPUSKU_MCP_TOKEN=<pairing token from Pengaturan>
//        DATABASE_URL=<MariaDB URL of the installation>
// MariaDB is the only supported MCP backend: FileStore (DATA_DIR) is
// single-process, so a second MCP process could clone stale state over
// web writes/revocations. Startup refuses without DATABASE_URL, before
// opening any store (Dot PR#36 R2 P1).
// The token is bound to that one installation and checked on every call;
// stdout carries JSON-RPC only, diagnostics go to stderr.
import { makeStore } from '../src/store.js';
import { createMcpHandler } from '../src/mcp/server.js';
import { boundedLines, MAX_STDIO_LINE_BYTES } from '../src/mcp/stdio-lines.js';

const token = process.env.PERPUSKU_MCP_TOKEN;
if (!token) {
  console.error('PERPUSKU_MCP_TOKEN is required: create a pairing token in Pengaturan > Token MCP');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('startup refused: MCP stdio requires DATABASE_URL (MariaDB); FileStore/DATA_DIR installations are single-process and not supported for MCP');
  process.exit(1);
}
const store = makeStore();
await store.ready().catch(error => {
  console.error(`startup refused: ${error.message}`);
  process.exit(1);
});
const handle = createMcpHandler({ store, token });
for await (const frame of boundedLines(process.stdin)) {
  if (frame.tooLarge) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `message too large (max ${MAX_STDIO_LINE_BYTES} bytes per line)` } })}\n`);
    continue;
  }
  const { line } = frame;
  if (!line.trim()) continue;
  let message;
  try { message = JSON.parse(line); } catch {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })}\n`);
    continue;
  }
  const response = await handle(message);
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
}
