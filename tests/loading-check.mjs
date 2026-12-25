// What the page asks for up front must match what the game really loads: a missing entry
// costs a round trip, a stale one is a wasted download. Run: node tests/loading-check.mjs
// After adding a module, `node tests/loading-check.mjs --write` refreshes the list in index.html.
import assert from 'node:assert/strict';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { textureFile } from '../public/js/engine/textures.js';

const root = new URL('../public/', import.meta.url), page = new URL('index.html', root);
let html = await readFile(page, 'utf8');
const { imports } = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);

const resolve = (name, from) => {
  if (imports[name]) return imports[name];
  const prefix = Object.keys(imports).find((k) => k.endsWith('/') && name.startsWith(k));
  return prefix ? imports[prefix] + name.slice(prefix.length) : new URL(name, `http://x${from}`).pathname;
};
const graph = new Set(), queue = ['/js/main.js'];
while (queue.length) {
  const file = queue.shift(); if (graph.has(file)) continue;
  graph.add(file);
  const code = await readFile(new URL(`.${file}`, root), 'utf8');
  for (const [, name] of code.matchAll(/^\s*(?:import|export)\b[^'"`;]*?from\s*['"]([^'"]+)['"]/gm)) queue.push(resolve(name, file));
  for (const [, name] of code.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) queue.push(resolve(name, file));
}
const wanted = [...graph];
if (process.argv.includes('--write')) {
  const list = wanted.map((f) => `  <link rel="modulepreload" href="${f}" />\n`).join('');
  html = html.replace(/(<!-- modules[^\n]*-->\n)[\s\S]*?( *<!-- \/modules -->)/, `$1${list}$2`);
  await writeFile(page, html);
}
const listed = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g)].map((m) => m[1]);
assert.deepEqual([...listed].sort(), [...wanted].sort(), 'index.html preloads exactly the modules the game imports (run with --write)');
assert.ok(html.indexOf('type="importmap"') < html.indexOf('rel="modulepreload"'), 'the import map comes before any module is fetched');

// Every texture has the one format the loader asks for.
const onDisk = (await readdir(new URL('assets/textures/', root))).filter((f) => /\.(webp|jpg)$/.test(f)).sort();
const known = new Set(onDisk.map((f) => f.split('_')[0]));
const expected = [...known].flatMap((s) => ['diff', 'nor', 'arm'].map((k) => textureFile(`${s}_${k}`))).sort();
assert.deepEqual(onDisk, expected, 'each texture exists once, in the format engine/textures.js requests');

let bytes = 0; for (const f of onDisk) bytes += (await stat(new URL(`assets/textures/${f}`, root))).size;
assert.ok(bytes < 6.5e6, `textures stay a reasonable download (${(bytes / 1e6).toFixed(1)} MB)`);
console.log(`PASS: ${wanted.length} modules preloaded, ${onDisk.length} textures, ${(bytes / 1e6).toFixed(1)} MB`);
