import { closeSync, openSync, readSync, statSync } from 'node:fs';
import path from 'node:path';

/** Read the PE subsystem without executing a candidate. This distinguishes a
 * console executable from a desktop app, but does not establish its publisher. */
export function isWindowsConsoleExecutable(file: string): boolean {
  return matchesWindowsSubsystem(file, 3); // IMAGE_SUBSYSTEM_WINDOWS_CUI
}

export function isWindowsDesktopExecutable(file: string): boolean {
  return matchesWindowsSubsystem(file, 2); // IMAGE_SUBSYSTEM_WINDOWS_GUI
}

function matchesWindowsSubsystem(file: string, subsystem: number): boolean {
  if (!path.isAbsolute(file) || !/\.exe$/i.test(file)) return false;
  let fd: number | undefined;
  try {
    if (!statSync(file).isFile()) return false;
    fd = openSync(file, 'r');
    const header = Buffer.alloc(94);
    if (readSync(fd, header, 0, 64, 0) !== 64 || header.readUInt16LE(0) !== 0x5a4d) return false; // MZ
    const pe = header.readUInt32LE(60);
    if (pe < 64 || readSync(fd, header, 0, header.length, pe) !== header.length
      || header.readUInt32LE(0) !== 0x4550) return false; // PE\0\0
    const flags = header.readUInt16LE(22), magic = header.readUInt16LE(24);
    return (flags & 0x2002) === 0x0002 // executable image, not a DLL
      && header.readUInt16LE(20) >= 70 && (magic === 0x10b || magic === 0x20b)
      && header.readUInt16LE(24 + 68) === subsystem; // PE32 or PE32+
  } catch { return false; }
  finally { if (fd !== undefined) closeSync(fd); }
}
