// Replace CRXJS dynamic-import content loaders with self-contained classic scripts.
// Only manifest-declared content scripts are rewritten; background and extension pages stay ESM.
import { readFile, writeFile, stat } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { build } from 'esbuild';
const dist = resolve('dist');
const manifestPath = resolve(dist, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
for (const script of manifest.content_scripts || []) {
  for (let i = 0; i < script.js.length; i++) {
    const old = script.js[i];
    const source = await readFile(resolve(dist, old), 'utf8');
    const target = source.match(/chrome\.runtime\.getURL\(\s*["']([^"']+\.js)["']\s*\)/);
    if (!target || !old.includes('-loader-')) continue;
    const entry = resolve(dist, target[1]);
    await stat(entry);
    const outfile = resolve(dist, dirname(old), 'zyoutube-content-' + i + '-' + script.matches[0].replace(/[^a-z0-9]/gi, '') + '.js');
    await build({ entryPoints: [entry], outfile, bundle: true, format: 'iife', platform: 'browser', target: 'chrome116', minify: true, legalComments: 'eof' });
    script.js[i] = relative(dist, outfile).replaceAll('\\', '/');
    console.log('Classic content script:', script.js[i]);
  }
}
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
