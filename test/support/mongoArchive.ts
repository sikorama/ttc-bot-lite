/**
 * Writes small `mongodump --archive` files (uncompressed) from JavaScript
 * documents, for the import tests. Value mapping: number → double, string,
 * plain object → document, array, ObjectId, boolean, Date → date, null,
 * Int32 → int32, bigint → int64.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const MAGIC = 0x8199e26d;
const TERMINATOR = 0xffffffff;

export class Int32 {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
}

export class ObjectId {
  readonly hex: string;
  constructor(hex = '0123456789abcdef01234567') {
    this.hex = hex;
  }
}

type Value = number | string | boolean | null | bigint | Date | Int32 | ObjectId | Value[] | { [key: string]: Value };
export type Doc = { [key: string]: Value };

function cstring(text: string): Buffer {
  return Buffer.concat([Buffer.from(text, 'utf8'), Buffer.from([0])]);
}

function element(name: string, value: Value): Buffer {
  const typed = (type: number, payload: Buffer) => Buffer.concat([Buffer.from([type]), cstring(name), payload]);
  if (value === null) return typed(0x0a, Buffer.alloc(0));
  if (typeof value === 'number') {
    const b = Buffer.alloc(8);
    b.writeDoubleLE(value);
    return typed(0x01, b);
  }
  if (typeof value === 'string') {
    const text = cstring(value);
    const size = Buffer.alloc(4);
    size.writeInt32LE(text.length);
    return typed(0x02, Buffer.concat([size, text]));
  }
  if (typeof value === 'boolean') return typed(0x08, Buffer.from([value ? 1 : 0]));
  if (typeof value === 'bigint') {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(value);
    return typed(0x12, b);
  }
  if (value instanceof Date) {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(value.getTime()));
    return typed(0x09, b);
  }
  if (value instanceof Int32) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(value.value);
    return typed(0x10, b);
  }
  if (value instanceof ObjectId) return typed(0x07, Buffer.from(value.hex, 'hex'));
  if (Array.isArray(value)) {
    return typed(0x04, bson(Object.fromEntries(value.map((v, i) => [String(i), v]))));
  }
  return typed(0x03, bson(value));
}

/** One BSON document. */
export function bson(doc: Doc): Buffer {
  const body = Buffer.concat(Object.entries(doc).map(([name, value]) => element(name, value)));
  const size = Buffer.alloc(4);
  size.writeInt32LE(4 + body.length + 1);
  return Buffer.concat([size, body, Buffer.from([0])]);
}

function uint32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}

/** The bytes of an archive of database `db` holding `collections` (name → documents). */
export function archiveBytes(collections: Record<string, Doc[]>, db = 'thetangerinebot'): Buffer {
  const parts: Buffer[] = [uint32(MAGIC), bson({ formatVersion: '0.1', serverVersion: '4.4.0', toolVersion: '100.0.0' })];
  for (const collection of Object.keys(collections)) {
    parts.push(bson({ db, collection, metadata: '{}', size: new Int32(0), type: 'collection' }));
  }
  parts.push(uint32(TERMINATOR));
  for (const [collection, docs] of Object.entries(collections)) {
    parts.push(bson({ db, collection, EOF: false, CRC: 0n }), ...docs.map(bson), uint32(TERMINATOR));
    parts.push(bson({ db, collection, EOF: true, CRC: 0n }), uint32(TERMINATOR));
  }
  return Buffer.concat(parts);
}

/** A fresh temporary directory for the files of one test. */
export function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'ttc-bot-import-'));
}

/** Writes an archive into `dir` and returns its path. */
export function writeArchive(dir: string, collections: Record<string, Doc[]>, name = 'archive.bin'): string {
  const path = join(dir, name);
  writeFileSync(path, archiveBytes(collections));
  return path;
}
