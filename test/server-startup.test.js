import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('server refuses to listen when storage validation fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pustakaku-startup-'));
  try {
    await writeFile(join(dir, 'db.json'), '{"members":[{"name":"Nama Anggota Rahasia",}]}');
    const env = { ...process.env, DATA_DIR: dir, PERPUSKU_DEMO: '1', NODE_ENV: 'test', PORT: '0' };
    delete env.DATABASE_URL;
    const result = spawnSync('node', ['src/server.js'], { env, encoding: 'utf8', timeout: 15000 });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('startup refused: db.json contains invalid JSON');
    expect(result.stderr).not.toContain('Nama Anggota Rahasia');
    expect(result.stdout).not.toContain('listening');
  } finally { await rm(dir, { force: true, recursive: true }); }
});
