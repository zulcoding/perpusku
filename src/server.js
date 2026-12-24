import { createApp } from './app.js';
import { makeStore } from './store.js';

const store = makeStore();
try {
  // Fail closed before listening: a checksum mismatch, refused migration,
  // or unreadable data file must stop startup with an actionable message,
  // not serve generic 500s from a half-open process.
  await store.ready();
} catch (e) {
  console.error(`startup refused: ${e.message}`);
  process.exit(1);
}
const app = createApp(store); const port = Number(process.env.PORT || 3000); const hostname = process.env.HOST;
if (typeof Bun !== 'undefined') { Bun.serve({ port, hostname, fetch: app.fetch }); console.log(`bun listening ${port}`); }
else { const { serve } = await import('@hono/node-server'); serve({ fetch: app.fetch, port, hostname }, info => console.log(`node listening ${info.address}:${info.port}`)); }
