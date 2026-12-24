import { createApp } from './app.js';
import { makeStore } from './store.js';

const store = makeStore();
const port = Number(process.env.PORT || 3000); const hostname = process.env.HOST;
// Fail closed before listening: a checksum mismatch, refused migration, or
// unreadable data file must stop startup with an actionable message, not
// serve generic 500s from a half-open process. No top-level await: some
// Bun hosting runtimes never finish evaluating an entry module that awaits
// before Bun.serve (Hostinger returned 503 after PR #31).
store.ready().then(async () => {
  const app = createApp(store);
  if (typeof Bun !== 'undefined') { Bun.serve({ port, hostname, fetch: app.fetch }); console.log(`bun listening ${port}`); }
  else { const { serve } = await import('@hono/node-server'); serve({ fetch: app.fetch, port, hostname }, info => console.log(`node listening ${info.address}:${info.port}`)); }
}, e => {
  console.error(`startup refused: ${e.message}`);
  process.exit(1);
});
