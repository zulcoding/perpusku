// Emit a dependency-free runtime manifest for hosts that run npm start,
// and carry the notices from the exact packages used by the bundler.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const out = process.argv[2];
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const { name, version, engines } = json('package.json');
const manifest = { name, version, private: true, engines, main: 'server.cjs', scripts: { start: 'node server.cjs' } };
writeFileSync(join(out, 'package.json'), JSON.stringify(manifest, null, 2) + '\n');

const modules = readdirSync('node_modules').filter(name => !name.startsWith('.'))
  .flatMap(name => name.startsWith('@') ? readdirSync(join('node_modules', name)).map(child => name + '/' + child) : [name]);
const notices = modules.sort().map(name => {
  const path = join('node_modules', name);
  const license = readdirSync(path).find(file => /^licen[cs]e(\.txt|\.md)?$/i.test(file));
  if (!license) throw new Error('Missing license for ' + name);
  return name + '@' + json(join(path, 'package.json')).version + '\n\n' + readFileSync(join(path, license), 'utf8');
});
writeFileSync(join(out, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n----------------\n\n'));
