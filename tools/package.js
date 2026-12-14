// Make an unmodified, reproducible ZIP of the unpacked extension.
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { zip } from '../extension/zip.js';

const entries = new Map();
const hash = data => createHash('sha256').update(data).digest('hex');
const folder = new URL('../extension/', import.meta.url);

function collect(dir, prefix = '') {
  for (const name of readdirSync(dir, { withFileTypes: true }).sort((a,b) => a.name < b.name ? -1 : 1)) {
    if (!/^[\w.-]+$/.test(name.name) || name.name.startsWith('.')) throw Error('Unexpected package entry');
    const path = prefix + name.name;
    if (name.isDirectory()) collect(new URL(path + '/', folder), path + '/');
    else if (name.isFile()) entries.set(path, readFileSync(new URL(path, folder)));
    else throw Error('Unexpected file type');
  }
}
collect(folder);
const version = JSON.parse(entries.get('manifest.json').toString('utf8')).version;
const archive = await zip(entries, new Date(2026, 0, 1));
const bytes = Buffer.from(await archive.arrayBuffer());
const dest = new URL('../dist/', import.meta.url);
mkdirSync(dest, { recursive: true });
const filename = 'chat-exporter-' + version + '.zip';
writeFileSync(new URL(filename, dest), bytes);
const checksums = [hash(bytes) + '  dist/' + filename, ...Array.from(entries, ([p, b]) => hash(b) + '  extension/' + p)];
writeFileSync(new URL('SHA256SUMS', dest), checksums.join('\n') + '\n');
console.log(checksums[0]);
