// ZIP32 with UTF-8 filenames. Use the browser's compressor for text.
// No downloaded code or third-party ZIP runtime.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let b = 0; b < 8; b++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes) {
  let n = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) n = table[(n ^ bytes[i]) & 255] ^ (n >>> 8);
  return ~n >>> 0;
}
const encoder = new TextEncoder();
const max = 0xffffffff;
export async function zip(entries, time = new Date()) {
  const local = [], central = [];
  let offset = 0, directory = 0;
  if (entries.size >= 65535) throw RangeError('Too many files for ZIP32.');
  for (const [path, content] of entries) {
    const name = encoder.encode(path);
    if (path.includes('\\') || path.includes('\0') || path.split('/').some(s => !s || s === '.' || s === '..') || name.length >= 65535) throw Error('Invalid path.');
    const text = typeof content === 'string';
    const bytes = text ? encoder.encode(content) : content;
    let payload = bytes;
    if (text && bytes.length > 512) {
      const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
      if (compressed.length < bytes.length) payload = compressed;
    }
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 0x800, true);
    header.setUint16(8, payload === bytes ? 0 : 8, true);
    header.setUint16(10, time.getHours() << 11 | time.getMinutes() << 5 | time.getSeconds() >> 1, true);
    header.setUint16(12, (time.getFullYear() - 1980) << 9 | (time.getMonth() + 1) << 5 | time.getDate(), true);
    header.setUint32(14, crc32(bytes), true);
    header.setUint32(18, payload.length, true);
    header.setUint32(22, bytes.length, true);
    header.setUint16(26, name.length, true);
    const record = new DataView(new ArrayBuffer(46));
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    new Uint8Array(record.buffer, 6, 26).set(new Uint8Array(header.buffer, 4));
    record.setUint32(42, offset, true);
    local.push(header, name, payload);
    central.push(record, name);
    directory += 46 + name.length;
    offset += 30 + name.length + payload.length;
    if (bytes.length >= max || offset + directory + 22 >= max) throw RangeError('Archive exceeds ZIP32 limits.');
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.size, true);
  end.setUint16(10, entries.size, true);
  end.setUint32(12, directory, true);
  end.setUint32(16, offset, true);
  return new Blob([...local, ...central, end], { type: 'application/zip' });
}
