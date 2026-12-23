import { createApp } from './app.js';
const app = createApp(); const port = Number(process.env.PORT || 3000);
if (typeof Bun !== 'undefined') { Bun.serve({ port, fetch: app.fetch }); console.log(`bun listening ${port}`); }
else { const { serve } = await import('@hono/node-server'); serve({ fetch: app.fetch, port }, info => console.log(`node listening ${info.port}`)); }
