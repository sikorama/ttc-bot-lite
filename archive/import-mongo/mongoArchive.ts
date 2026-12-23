/**
 * Reader of `mongodump --archive` files (uncompressed), without the Mongo
 * driver. An archive is: a magic number, a prelude document, the metadata
 * documents of its collections up to a terminator, then blocks of documents,
 * each opened by a namespace header and closed by a terminator (a header with
 * EOF true ends a collection).
 */
import { readFileSync } from 'node:fs';

const MAGIC = 0x8199e26d;
const TERMINATOR = 0xffffffff;

export type BsonValue = number | string | boolean | null | Date | BsonValue[] | BsonDocument;
export interface BsonDocument {
  [key: string]: BsonValue;
}

export class ArchiveError extends Error {
  override name = 'ArchiveError';
}

class Reader {
  readonly #bytes: Buffer;
  #at = 0;

  constructor(bytes: Buffer) {
    this.#bytes = bytes;
  }

  get done(): boolean {
    return this.#at >= this.#bytes.length;
  }

  #need(n: number): void {
    if (this.#at + n > this.#bytes.length) throw new ArchiveError('invalid mongodump archive: truncated');
  }

  uint32(): number {
    this.#need(4);
    const n = this.#bytes.readUInt32LE(this.#at);
    this.#at += 4;
    return n;
  }

  /** The bytes of the next BSON document, or undefined at a terminator. */
  nextDocument(): Buffer | undefined {
    this.#need(4);
    const size = this.#bytes.readUInt32LE(this.#at);
    if (size === TERMINATOR) {
      this.#at += 4;
      return undefined;
    }
    if (size < 5) throw new ArchiveError('invalid mongodump archive: bad document size');
    this.#need(size);
    const doc = this.#bytes.subarray(this.#at, this.#at + size);
    this.#at += size;
    return doc;
  }
}

function cstring(bytes: Buffer, at: number): [string, number] {
  const end = bytes.indexOf(0, at);
  if (end < 0) throw new ArchiveError('invalid BSON: unterminated name');
  return [bytes.toString('utf8', at, end), end + 1];
}

function decodeDocument(bytes: Buffer, start: number, asArray: boolean): BsonValue[] | BsonDocument {
  if (start + 4 > bytes.length) throw new ArchiveError('invalid BSON: truncated document');
  const size = bytes.readInt32LE(start);
  const end = start + size - 1;
  if (size < 5 || end >= bytes.length || bytes[end] !== 0) throw new ArchiveError('invalid BSON: bad document size');
  const array: BsonValue[] = [];
  const doc: BsonDocument = {};
  let at = start + 4;
  while (at < end) {
    const type = bytes[at];
    const [name, next] = cstring(bytes, at + 1);
    at = next;
    let value: BsonValue;
    switch (type) {
      case 0x01:
        value = bytes.readDoubleLE(at);
        at += 8;
        break;
      case 0x02: {
        const length = bytes.readInt32LE(at);
        value = bytes.toString('utf8', at + 4, at + 4 + length - 1);
        at += 4 + length;
        break;
      }
      case 0x03:
      case 0x04:
        value = decodeDocument(bytes, at, type === 0x04);
        at += bytes.readInt32LE(at);
        break;
      case 0x07:
        value = bytes.toString('hex', at, at + 12);
        at += 12;
        break;
      case 0x08:
        value = bytes[at] !== 0;
        at += 1;
        break;
      case 0x09:
        value = new Date(Number(bytes.readBigInt64LE(at)));
        at += 8;
        break;
      case 0x0a:
        value = null;
        break;
      case 0x10:
        value = bytes.readInt32LE(at);
        at += 4;
        break;
      case 0x12:
        value = Number(bytes.readBigInt64LE(at));
        at += 8;
        break;
      default:
        throw new ArchiveError(`unsupported BSON type 0x${type.toString(16)} (field "${name}")`);
    }
    if (at > end) throw new ArchiveError('invalid BSON: truncated value');
    if (asArray) array.push(value);
    else doc[name] = value;
  }
  return asArray ? array : doc;
}

function decode(bytes: Buffer): BsonDocument {
  return decodeDocument(bytes, 0, false) as BsonDocument;
}

/**
 * The documents of the collections named in `wanted` (whatever their
 * database) that the archive holds, by collection name. Documents of other
 * collections are skipped without being decoded. Throws an ArchiveError for
 * a compressed or invalid archive, or one that lacks the end of a collection
 * its metadata announce.
 */
export function readArchive(path: string, wanted: readonly string[]): Map<string, BsonDocument[]> {
  const bytes = readFileSync(path);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    throw new ArchiveError('compressed mongodump archive (--gzip) not supported: decompress it first');
  }
  const reader = new Reader(bytes);
  if (bytes.length < 4 || reader.uint32() !== MAGIC) throw new ArchiveError('not a mongodump archive');
  const prelude = reader.nextDocument();
  if (!prelude) throw new ArchiveError('invalid mongodump archive: no prelude');
  const unfinished = new Set<string>();
  for (let metadata = reader.nextDocument(); metadata; metadata = reader.nextDocument()) {
    const { collection } = decode(metadata);
    if (typeof collection === 'string') unfinished.add(collection);
  }
  const found = new Map<string, BsonDocument[]>(
    wanted.filter((name) => unfinished.has(name)).map((name) => [name, []]),
  );
  while (!reader.done) {
    const header = reader.nextDocument();
    if (!header) continue;
    const { collection, EOF } = decode(header);
    if (typeof collection === 'string' && EOF === true) unfinished.delete(collection);
    const docs = typeof collection === 'string' && EOF !== true ? found.get(collection) : undefined;
    for (let doc = reader.nextDocument(); doc; doc = reader.nextDocument()) {
      docs?.push(decode(doc));
    }
  }
  if (unfinished.size > 0) {
    throw new ArchiveError(`truncated mongodump archive: ${[...unfinished].join(', ')} incomplete`);
  }
  return found;
}
