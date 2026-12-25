// Package the exact same, verified home and reference blocks as the PWA.
// Optional downloads stay on the server. Run the web build first.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../public/', import.meta.url));
const out = process.argv[2];
const read = name => readFile(path.join(root, name));
function verify(bytes, hash, size) {
  if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== hash)
    throw Error('Stale web build. Run npm run build.');
}
const manifest = await read('app/library.json');
const release = JSON.parse(await read('app/release.json'));
verify(manifest, release.hash, release.size);
const { groups } = JSON.parse(manifest);
await mkdir(out, { recursive:true });
for (const id of ['home','base']) {
  for (const [hash,size,file,encoding] of groups.find(g => g.id === id).parts) {
    const raw = await read(typeof file === 'string' ? file : 'app/packs/' + hash + '.bin');
    const bytes = encoding === 'gzip' ? gunzipSync(raw) : raw;
    verify(bytes, hash, size);
    await writeFile(path.join(out, hash + '.bin'), bytes);
  }
}
await writeFile(path.join(out, 'library.json'), manifest);
