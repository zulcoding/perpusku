import { createApp } from './app.js';
import { prepareServer, runtimeConfig, startupMessage } from './runtime.js';

// No top-level await. The Bun web-app runner needs the entry module to
// finish evaluation while the database connects and migrates.
async function start() {
  const runtime = runtimeConfig(process.env);
  const { store, port, hostname, appEnv } = runtime;
  await prepareServer(runtime);
  const app = createApp(store, appEnv);
  if (typeof Bun !== 'undefined') {
    const server = Bun.serve({ port, hostname, fetch: app.fetch });
    console.log(`bun listening ${hostname}:${server.port}`);
    return;
  }
  const { serve } = await import('@hono/node-server');
  const server = serve({ fetch: app.fetch, port, hostname }, info => console.log(`node listening ${info.address}:${info.port}`));
  server.on('error', refuse);
}
function refuse(error) {
  console.error(`startup refused: ${startupMessage(error)}`);
  process.exit(1);
}
start().catch(refuse);
