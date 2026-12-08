// Build-time only: licensed originals become local 8K WebP files on Render.
import { readFile, stat, mkdir, rename, rm, lstat } from 'node:fs/promises';
import { resolve, dirname, sep } from 'node:path';
import { createHash } from 'node:crypto';

const SOURCE_HOSTS = new Set(['dl.polyhaven.org', 'upload.wikimedia.org']);
const MAX_SOURCE_BYTES = 128 * 1024 * 1024;
const MAX_SOURCE_PIXELS = 128_000_000;
const sleep = ms => new Promise(done => setTimeout(done, ms));

function checkedUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !SOURCE_HOSTS.has(url.hostname) || url.username || url.password || url.port) throw new Error(`Unapproved panorama source: ${value}`);
  return url.href;
}

function checkedPath(root, relative) {
  if (typeof relative !== 'string' || !/^assets\/panoramas\/[a-z0-9-]+\.webp$/.test(relative)) throw new Error(`Invalid panorama path: ${relative}`);
  const path = resolve(root, relative);
  if (!path.startsWith(resolve(root, 'assets', 'panoramas') + sep)) throw new Error('Panorama path escapes the asset directory.');
  return path;
}

export function validateManifest(manifest, places) {
  if (manifest?.version !== 1 || manifest.maxWidth !== 8192 || manifest.quality !== 94 || !Array.isArray(manifest.panoramas)) throw new Error('Invalid panorama-downloads.json settings.');
  const expected = new Map(places.map(place => [place.id, place]));
  if (expected.size !== places.length || !expected.size) throw new Error('The place catalog contains duplicate or empty IDs.');
  const seen = new Set();
  for (const entry of manifest.panoramas) {
    const place = expected.get(entry.id);
    if (!place || seen.has(entry.id)) throw new Error(`Unknown or duplicate panorama in manifest: ${entry.id}`);
    seen.add(entry.id);
    if (entry.path !== place.image || entry.width !== place.width || entry.height !== place.height) throw new Error(`Catalog and download manifest disagree: ${entry.id}`);
    if (![entry.width, entry.height, entry.sourceWidth, entry.sourceHeight].every(n => Number.isInteger(n) && n > 0)) throw new Error(`Missing panorama dimensions: ${entry.id}`);
    if (entry.width > manifest.maxWidth || entry.width > entry.sourceWidth || entry.height > entry.sourceHeight || Math.abs(entry.width / entry.height - 2) > .002 || Math.abs(entry.sourceWidth / entry.sourceHeight - 2) > .002) throw new Error(`Panorama must remain a full sphere without upscaling: ${entry.id}`);
    if (entry.sourceWidth * entry.sourceHeight > MAX_SOURCE_PIXELS || !/^[a-f0-9]{64}$/.test(entry.sourceSha256)) throw new Error(`Invalid source verification metadata: ${entry.id}`);
    checkedUrl(entry.url);
  }
  if (seen.size !== expected.size) throw new Error(`Download manifest is missing ${[...expected.keys()].filter(id => !seen.has(id)).join(', ')}.`);
  return manifest.panoramas;
}

async function validLocal(path, entry, sharp) {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size < 1024 || info.size > MAX_SOURCE_BYTES) return false;
    const image = sharp(path, { limitInputPixels: MAX_SOURCE_PIXELS, failOn: 'error' });
    const meta = await image.metadata();
    if (meta.format !== 'webp' || meta.width !== entry.width || meta.height !== entry.height) return false;
    await image.stats(); // Decode the pixels too; metadata alone can accept truncated files.
    return true;
  } catch { return false; }
}

async function sourceBytes(url, fetchImpl, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'PaworamaBuild/1.0 (licensed 360 panorama asset downloader)', Accept: 'image/jpeg,image/*;q=0.9' }
    });
    if (!response.ok) {
      const error = new Error(`HTTP ${response.status}`);
      const retryAfter = Number(response.headers?.get('retry-after'));
      if (Number.isFinite(retryAfter) && retryAfter > 0) error.retryAfter = Math.min(retryAfter * 1000, 120_000);
      await response.body?.cancel?.();
      throw error;
    }
    if (response.url) checkedUrl(response.url);
    const declared = Number(response.headers?.get('content-length'));
    if (declared > MAX_SOURCE_BYTES) { controller.abort(); throw new Error('Source photograph exceeds 128 MiB.'); }
    if (!response.body) throw new Error('The source server returned no image body.');
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > MAX_SOURCE_BYTES) { controller.abort(); throw new Error('Source photograph exceeds 128 MiB.'); }
      chunks.push(Buffer.from(chunk));
    }
    if (size < 1024) throw new Error('The source server returned an empty image.');
    return Buffer.concat(chunks, size);
  } finally { clearTimeout(timer); }
}

async function safeAssetDirectory(root) {
  for (const relative of ['assets', 'assets/panoramas']) {
    const directory = resolve(root, relative);
    if (!directory.startsWith(root + sep)) throw new Error('Invalid asset directory.');
    const info = await lstat(directory).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (info?.isSymbolicLink() || (info && !info.isDirectory())) throw new Error(`Asset directory must be a normal folder: ${relative}`);
    await mkdir(directory, { recursive: true });
  }
}

export async function ensurePanoramas(projectRoot, places, options = {}) {
  const root = resolve(projectRoot);
  const manifest = options.manifest ?? JSON.parse(await readFile(resolve(root, 'panorama-downloads.json'), 'utf8'));
  const entries = validateManifest(manifest, places);
  let sharp = options.sharpImpl;
  if (!sharp) {
    try { sharp = (await import('sharp')).default; }
    catch { throw new Error('Build dependency sharp is missing. Use Build Command: npm ci --include=optional && npm run build'); }
  }
  sharp.cache?.({ memory: 32, files: 0, items: 0 });
  sharp.concurrency?.(1);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const attempts = options.attempts ?? 4;
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 10) throw new Error('Download attempts must be an integer from 1 to 10.');
  const pause = options.sleepImpl ?? sleep;
  const log = options.log ?? console.log;
  await safeAssetDirectory(root);
  let downloaded = 0, cached = 0;
  // One large sphere at a time bounds memory use on the build machine.
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    const target = checkedPath(root, entry.path);
    const info = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (info?.isSymbolicLink()) throw new Error(`Panorama must not be a symlink: ${entry.id}`);
    if (await validLocal(target, entry, sharp)) { cached++; log(`[panorama ${index + 1}/${entries.length}] ${entry.id}: local file OK`); continue; }
    const url = checkedUrl(entry.url);
    let lastError;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const temporary = `${target}.${process.pid}.part.webp`;
      try {
        log(`[panorama ${index + 1}/${entries.length}] ${entry.id}: downloading original${attempt ? ` (retry ${attempt})` : ''}`);
        const bytes = await sourceBytes(url, fetchImpl, options.timeoutMs ?? 120_000);
        const digest = createHash('sha256').update(bytes).digest('hex');
        if (digest !== entry.sourceSha256) throw new Error('Original photo SHA-256 changed. Update the manifest from the verified source.');
        const image = sharp(bytes, { limitInputPixels: MAX_SOURCE_PIXELS, failOn: 'error', sequentialRead: true });
        const meta = await image.metadata();
        if (meta.width !== entry.sourceWidth || meta.height !== entry.sourceHeight || Math.abs(meta.width / meta.height - 2) > .002) throw new Error('The source is not the verified full-sphere photograph.');
        await image.resize({ width: entry.width, height: entry.height, fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' }).webp({ quality: manifest.quality, effort: 2 }).toFile(temporary);
        if (!(await validLocal(temporary, entry, sharp))) throw new Error('Processed panorama failed decoding or size validation.');
        await rename(temporary, target);
        downloaded++;
        lastError = null;
        log(`[panorama ${index + 1}/${entries.length}] ${entry.id}: ready ${entry.width} x ${entry.height}`);
        break;
      } catch (error) {
        lastError = error;
        // This is one explicit temporary file below the verified panorama folder.
        await rm(temporary, { force: true });
        if (attempt + 1 < attempts) await pause(error.retryAfter ?? Math.min(2000 * 2 ** attempt, 15_000));
      }
    }
    if (lastError) throw new Error(`Could not prepare panorama "${entry.id}" from ${url}: ${lastError.message}. Retry the deployment; no incomplete site was published.`, { cause: lastError });
  }
  return { downloaded, cached };
}
