/** Read single files out of a large remote ZIP with HTTP range requests, without downloading the archive */
import { inflateRawSync, crc32 } from 'node:zlib';

async function range(url, start, end) {
  const res = await fetch(url, {
    headers: { Range: `bytes=${start}-${end}`, 'User-Agent': 'city-data-pipeline/1.0' },
    signal: AbortSignal.timeout(50_000),
  });
  if (res.status !== 206) {
    // Without this check a server that ignores ranges would start sending the whole archive
    await res.body?.cancel();
    throw new Error(`${url}: expected a partial response, got HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length !== end - start + 1) throw new Error(`${url}: short response`);
  return buf;
}

export async function listEntries(url, size) {
  const tailStart = Math.max(0, size - 66_000);
  const tail = await range(url, tailStart, size - 1);
  const eocd = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (eocd < 0) throw new Error('ZIP index not found');
  let length = tail.readUInt32LE(eocd + 12);
  let offset = tail.readUInt32LE(eocd + 16);
  const loc = tail.lastIndexOf(Buffer.from('PK\x06\x07', 'latin1'));
  if (loc >= 0) {
    const at = Number(tail.readBigUInt64LE(loc + 8));
    const z64 = at >= tailStart ? tail.subarray(at - tailStart) : await range(url, at, at + 55);
    length = Number(z64.readBigUInt64LE(40));
    offset = Number(z64.readBigUInt64LE(48));
  }
  return parseDirectory(await range(url, offset, offset + length - 1));
}

export function parseDirectory(dir) {
  const entries = [];
  for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50; ) {
    const nameLen = dir.readUInt16LE(p + 28);
    const extraLen = dir.readUInt16LE(p + 30);
    const e = {
      name: dir.toString('utf8', p + 46, p + 46 + nameLen), method: dir.readUInt16LE(p + 10), crc: dir.readUInt32LE(p + 16),
      packed: dir.readUInt32LE(p + 20), size: dir.readUInt32LE(p + 24), offset: dir.readUInt32LE(p + 42),
    };
    // ZIP64 sizes sit in an extra field, listed only for the values that overflowed
    for (let x = p + 46 + nameLen, end = x + extraLen; x + 4 <= end; x += 4 + dir.readUInt16LE(x + 2)) {
      if (dir.readUInt16LE(x) !== 1) continue;
      let q = x + 4;
      for (const k of ['size', 'packed', 'offset']) {
        if (e[k] === 0xffffffff) {
          e[k] = Number(dir.readBigUInt64LE(q));
          q += 8;
        }
      }
    }
    entries.push(e);
    p += 46 + nameLen + extraLen + dir.readUInt16LE(p + 32);
  }
  return entries;
}

export async function readEntry(url, entry) {
  const head = await range(url, entry.offset, entry.offset + 29);
  const start = entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const packed = await range(url, start, start + entry.packed - 1);
  const data = entry.method === 0 ? packed : entry.method === 8 ? inflateRawSync(packed) : null;
  if (!data) throw new Error(`${entry.name}: unsupported ZIP method ${entry.method}`);
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw new Error(`${entry.name}: checksum mismatch`);
  return data;
}
