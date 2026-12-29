import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { runtimeConfig, prepareServer, startupMessage } from '../src/runtime.js';
import { FileStore, MySqlStore } from '../src/store.js';

const hosted = { DATABASE_URL: 'mysql://staff:example@127.0.0.1:3306/library', PUBLIC_ORIGIN: 'https://perpus.example.org' };
test('hosting defaults to SQL and refuses missing or ambiguous settings before opening files', () => {
  for (const env of [{}, { DATA_DIR: 'data' }, { NODE_ENV: 'production' }, { DATABASE_URL: 'sqlite:test' }, { DATABASE_URL: 'mysql://localhost' }]) {
    expect(() => runtimeConfig(env)).toThrow('DATABASE_URL');
  }
  for (const PUBLIC_ORIGIN of [undefined, 'http://perpus.example.org', 'https://perpus.example.org/', 'https://perpus.example.org/test']) {
    expect(() => runtimeConfig({ ...hosted, PUBLIC_ORIGIN })).toThrow('PUBLIC_ORIGIN');
  }
  const { store, appEnv } = runtimeConfig(hosted);
  expect(store).toBeInstanceOf(MySqlStore);
  expect(appEnv.NODE_ENV).toBe('production');
  for (const env of [{ NODE_ENV: 'production' }, hosted]) {
    expect(() => runtimeConfig({ ...env, PERPUSKU_DEMO: '1' })).toThrow('PERPUSKU_DEMO');
  }
  const demo = runtimeConfig({ PERPUSKU_DEMO: '1', HOST: '0.0.0.0' });
  expect(demo.store).toBeInstanceOf(FileStore);
  expect(demo.hostname).toBe('127.0.0.1');
  const launched = spawnSync('node', ['src/server.js'], { env: { PATH: process.env.PATH, PORT: '0' }, encoding: 'utf8', timeout: 4000 });
  expect(launched.status).toBe(1);
  expect(launched.stderr).toContain('DATABASE_URL');
  expect(launched.stdout).not.toContain('listening');
});

test('first setup requires an installation code and an installed library does not retain it in app settings', async () => {
  const runtime = runtimeConfig(hosted);
  runtime.store.ready = async () => {};
  runtime.store.installationStatus = async () => false;
  await expect(prepareServer(runtime)).rejects.toThrow('BOOTSTRAP_SECRET');
  runtime.appEnv.BOOTSTRAP_SECRET = 'too short';
  await expect(prepareServer(runtime)).rejects.toThrow('BOOTSTRAP_SECRET');
  runtime.appEnv.BOOTSTRAP_SECRET = randomUUID();
  await prepareServer(runtime);
  runtime.store.installationStatus = async () => true;
  await prepareServer(runtime);
  expect(runtime.appEnv.BOOTSTRAP_SECRET).toBeUndefined();
  expect(startupMessage(new Error(hosted.DATABASE_URL))).not.toContain('example@');
});
