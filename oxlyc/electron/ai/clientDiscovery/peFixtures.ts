import fs from 'node:fs';
import path from 'node:path';

/** Inert header only. Never spawn fixtures. */
export function writePeFixture(file: string, subsystem = 3, magic = 0x20b): string {
  const pe = 128;
  const bytes = Buffer.alloc(512);
  bytes.write('MZ');
  bytes.writeUInt32LE(pe, 60);
  bytes.write('PE', pe);
  bytes.writeUInt16LE(240, pe + 20);
  bytes.writeUInt16LE(2, pe + 22);
  bytes.writeUInt16LE(magic, pe + 24);
  bytes.writeUInt16LE(subsystem, pe + 24 + 68);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
}
