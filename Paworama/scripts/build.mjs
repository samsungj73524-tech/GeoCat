// Render downloads missing licensed panoramas, then publishes only ./public.
import { cp, mkdir, readFile, readdir, stat, lstat, rm } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensurePanoramas } from './download-panoramas.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(root, 'public');
const runtime = ['index.html', 'style.css', 'icon.svg', 'app.js', 'places.js', 'panorama-engine.js', 'cat-guide.js', 'SOURCES.md'];
const knownFiles = new Set();

async function inventory(directory, prefix = '') {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not part of this static site: ${name}`);
    if (entry.isDirectory()) {
      if (name !== 'public' && name !== 'node_modules' && name !== '.git' && name !== '__pycache__') await inventory(resolve(directory, entry.name), name + '/');
    } else if (entry.isFile()) knownFiles.add(name);
  }
}

function localPath(relative) {
  const absolute = resolve(root, relative);
  if (relative.includes('\\') || absolute === root || !absolute.startsWith(root + sep)) throw new Error(`Invalid project path: ${relative}`);
  // Explicit comparison also catches Linux case errors when this runs on Windows.
  if (!knownFiles.has(relative)) throw new Error(`File missing or wrong letter case: ${relative}`);
  return absolute;
}

const catalog = await readFile(resolve(root, 'places.js'), 'utf8');
const match = catalog.match(/export\s+const\s+places\s*=\s*([\s\S]*);\s*$/);
if (!match) throw new Error('Cannot read the destination catalog.');
const places = JSON.parse(match[1]);
if (!Array.isArray(places) || !places.length) throw new Error('The destination catalog is empty.');
const prepared = await ensurePanoramas(root, places);
await inventory(root);
for (const name of runtime) localPath(name);
const ids = new Set();
for (const place of places) {
  if (!place.id || ids.has(place.id)) throw new Error(`Duplicate or empty place id: ${place.id}`);
  ids.add(place.id);
  for (const key of ['image', 'thumbnail']) {
    const relative = place[key];
    if (typeof relative !== 'string' || !relative.startsWith('assets/')) throw new Error(`Panorama must be bundled locally: ${place.id}.${key}`);
    const path = localPath(relative);
    const info = await stat(path);
    if (info.size < 1024) throw new Error(`Missing image or Git LFS pointer instead of image: ${relative}`);
    if (info.size >= 100 * 1024 * 1024) throw new Error(`File exceeds GitHub's regular Git limit: ${relative}`);
    const bytes = await readFile(path);
    if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') throw new Error(`Invalid WebP image: ${relative}`);
  }
}
for (const name of runtime.filter(name => name.endsWith('.js'))) {
  const source = await readFile(resolve(root, name), 'utf8');
  for (const dependency of source.matchAll(/\bfrom\s+['"](\.\/?[^'"]+)['"]/g)) localPath(dependency[1].replace(/^\.\//, ''));
}

// Delete only the explicitly named, generated public directory, never the source.
if (output !== resolve(root, 'public') || dirname(output) !== root) throw new Error('Unsafe output path.');
const previous = await lstat(output).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
if (previous?.isSymbolicLink()) throw new Error('The public output must not be a symbolic link.');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const name of runtime) await cp(resolve(root, name), resolve(output, name));
await cp(resolve(root, 'assets'), resolve(output, 'assets'), { recursive: true });
console.log(`Build OK: ${places.length} places, ${places.length * 2} local images (${prepared.downloaded} downloaded, ${prepared.cached} cached panoramas). Publish directory: public`);
