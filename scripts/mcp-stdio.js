#!/usr/bin/env bun
// MCP slice 4 stdio entry: theme redesign tools, propose-only.
// Usage (MCP client config):
//   command: bun, args: [scripts/mcp-stdio.js]
//   env: PERPUSKU_MCP_TOKEN=<pairing token from Pengaturan>
//        DATA_DIR=<installation data dir>   (or DATABASE_URL for MariaDB)
// The token is bound to that one installation and checked on every call;
// stdout carries JSON-RPC only, diagnostics go to stderr.
import { createInterface } from 'node:readline';
import { makeStore } from '../src/store.js';
import { createMcpHandler } from '../src/mcp/server.js';

const token = process.env.PERPUSKU_MCP_TOKEN;
if (!token) {
  console.error('PERPUSKU_MCP_TOKEN is required: create a pairing token in Pengaturan > Token MCP');
  process.exit(1);
}
const store = makeStore();
await store.ready().catch(error => {
  console.error(`startup refused: ${error.message}`);
  process.exit(1);
});
const handle = createMcpHandler({ store, token });
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of lines) {
  if (!line.trim()) continue;
  let message;
  try { message = JSON.parse(line); } catch {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } })}\n`);
    continue;
  }
  const response = await handle(message);
  if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
}
