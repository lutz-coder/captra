// A small ZIP reader, only for the Goodreads data copy (GDPR ZIP).
//
// A ZIP has a table of contents at the end ("central directory"): for every file the name,
// size and where it is in the ZIP. We read only this directory and then unpack exactly the
// files we need. The browser does the unpacking itself (DecompressionStream).
//
//   const zip = readZip(bytes);           // bytes: Uint8Array
//   zip.names()                           // ["README", "reading_sessions.json", …]
//   await zip.read("reading_sessions.json")   // Uint8Array with the content

export function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = findEndOfDirectory(view);
  if (end < 0) throw new Error("Das ist keine ZIP-Datei.");
  let count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  if (offset === 0xffffffff || count === 0xffff) ({ count, offset } = zip64Directory(view, end));

  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error("Das ZIP ist beschädigt.");
    const method = view.getUint16(offset + 10, true);
    let compressed = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    let local = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (compressed === 0xffffffff || local === 0xffffffff) {
      ({ compressed, local } = zip64Sizes(view, offset + 46 + nameLength, extraLength,
        view.getUint32(offset + 24, true), compressed, local));
    }
    entries.set(name, { method, compressed, local });
    offset += 46 + nameLength + extraLength + commentLength;
  }

  return {
    names: () => [...entries.keys()],
    async read(name) {
      const entry = entries.get(name);
      if (!entry) throw new Error(`${name} fehlt im ZIP.`);
      const start = entry.local + 30 + view.getUint16(entry.local + 26, true) + view.getUint16(entry.local + 28, true);
      const data = bytes.subarray(start, start + entry.compressed);
      if (entry.method === 0) return data;   // stored, not compressed
      if (entry.method !== 8) throw new Error(`${name}: unbekannte Packart.`);
      return inflate(data);
    },
  };
}

function findEndOfDirectory(view) {
  for (let i = view.byteLength - 22; i >= Math.max(0, view.byteLength - 65_557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) return i;
  }
  return -1;
}

// Very large ZIPs (over 4 GB or 65,535 files) store numbers in an extra field ("ZIP64").
function zip64Directory(view, end) {
  const locator = end - 20;
  if (locator < 0 || view.getUint32(locator, true) !== 0x07064b50) throw new Error("Das ZIP ist beschädigt.");
  const record = Number(view.getBigUint64(locator + 8, true));
  return { count: Number(view.getBigUint64(record + 32, true)), offset: Number(view.getBigUint64(record + 48, true)) };
}

function zip64Sizes(view, start, length, uncompressed, compressed, local) {
  // Order in the extra field: original size, compressed size, position – each only if 0xffffffff was above
  for (let p = start; p < start + length;) {
    const id = view.getUint16(p, true);
    const size = view.getUint16(p + 2, true);
    if (id === 0x0001) {
      let q = p + 4;
      const next = () => { const value = Number(view.getBigUint64(q, true)); q += 8; return value; };
      if (uncompressed === 0xffffffff) next();
      if (compressed === 0xffffffff) compressed = next();
      if (local === 0xffffffff) local = next();
      return { compressed, local };
    }
    p += 4 + size;
  }
  return { compressed, local };
}

async function inflate(data) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
