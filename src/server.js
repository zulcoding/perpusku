import { createApp } from './app.js';
const app = createApp(); const port = Number(process.env.PORT || 3000); const hostname = process.env.HOST;
if (typeof Bun !== 'undefined') { Bun.serve({ port, hostname, fetch: app.fetch }); console.log(`bun listening ${port}`); }
else { const { serve } = await import('@hono/node-server'); serve({ fetch: app.fetch, port, hostname }, info => console.log(`node listening ${info.address}:${info.port}`)); }
