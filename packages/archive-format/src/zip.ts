/** Writes ZIP files without compression: receipt pictures are already compressed. */
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const MAX_SIZE = 0xffffffff;
const MAX_ENTRIES = 0xffff;
const UTF8_NAMES = 0x0800;
const VERSION = 20;
/** 1980-01-01, the format's earliest date. Real dates are in the records. */
const DATE = 0x0021;

function fields(...values: [size: 2 | 4, value: number][]): Uint8Array {
  const view = new DataView(new ArrayBuffer(values.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of values) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

export class ZipWriter {
  #offset = 0;
  #count = 0;
  readonly #directory: Uint8Array[] = [];

  /** Returns the bytes to append to the file for this entry. */
  add(name: string, content: Uint8Array): Uint8Array[] {
    const path = new TextEncoder().encode(name);
    const start = this.#offset;
    const shared: [2 | 4, number][] = [
      [2, VERSION], [2, UTF8_NAMES], [2, 0], [2, 0], [2, DATE], [4, crc32(content)], [4, content.length], [4, content.length], [2, path.length], [2, 0],
    ];
    const header = fields([4, 0x04034b50], ...shared);
    this.#offset += header.length + path.length + content.length;
    this.#count += 1;
    if (this.#offset > MAX_SIZE || this.#count > MAX_ENTRIES) throw new Error('This export is too large for one file.');
    this.#directory.push(fields([4, 0x02014b50], [2, VERSION], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, start]), path);
    return [header, path, content];
  }

  finish(): Uint8Array[] {
    const size = this.#directory.reduce((sum, part) => sum + part.length, 0);
    return [
      ...this.#directory,
      fields([4, 0x06054b50], [2, 0], [2, 0], [2, this.#count], [2, this.#count], [4, size], [4, this.#offset], [2, 0]),
    ];
  }
}
