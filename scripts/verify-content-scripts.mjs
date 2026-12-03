import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Script } from 'node:vm';
import assert from 'node:assert/strict';
const dist = resolve('dist');
const manifest = JSON.parse(await readFile(resolve(dist, 'manifest.json'), 'utf8'));
assert.equal(manifest.version, '1.4.0');
const scripts = manifest.content_scripts.flatMap(entry => entry.js);
assert(scripts.some(file => file.includes('zyoutube-content-')));
for (const file of scripts) {
  await stat(resolve(dist, file));
  const code = await readFile(resolve(dist, file), 'utf8');
  assert(!file.includes('-loader-'), 'Dynamic content loader: ' + file);
  assert(!/\bimport\s*\(/.test(code), 'Dynamic import: ' + file);
  new Script(code, { filename: file }); // classic-script parse, no module loader
}
console.log('Validated classic content scripts:', scripts.length);
