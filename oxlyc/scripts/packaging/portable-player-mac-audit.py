"""Offline structure, Mach-O, ad hoc signatures and post-compression audit. Not macOS runtime testing."""
import hashlib
import json
import plistlib
import shutil
import stat
import struct
import zipfile


def require(condition, context):
    if not condition:
        raise ValueError(str(context))


def hash_file(path, algo="sha256"):
    with path.open("rb") as src:
        return hashlib.file_digest(src, algo).digest()


def read_macho(file, arch, bundle):
    binary = file.read_bytes()
    magic, cpu, _, _, count, size = struct.unpack_from("<6I", binary)
    require(magic == 0xfeedfacf and cpu == {"arm64": 0x100000c, "x64": 0x1000007}[arch], file)
    pos, offset = 32, 0
    for _ in range(count):
        cmd, n = struct.unpack_from("<II", binary, pos)
        require(n >= 8, file)
        if cmd == 0x1d:
            offset, sig_size = struct.unpack_from("<II", binary, pos + 8)
        if cmd in (0x24, 0x32):
            minimum, = struct.unpack_from("<I", binary, pos + (8 if cmd == 0x24 else 12))
            require(minimum <= 0x0d0000, (file, hex(minimum)))
        if cmd in (12, 0x80000018, 0x8000001f):
            start, = struct.unpack_from("<I", binary, pos + 8)
            name = binary[pos + start:pos + n].split(b"\0")[0]
            prefixes = (b"/System/Library/", b"/usr/lib/")
            if file.name not in ("ffmpeg", "ffprobe"):
                prefixes += (b"@rpath/", b"@loader_path/", b"@executable_path/")
            require(name.startswith(prefixes), (file, name))
        pos += n
    require(pos == 32 + size and offset and offset + sig_size <= len(binary), file)
    tag, length, count = struct.unpack_from(">3I", binary, offset)
    require(tag == 0xfade0cc0 and length <= sig_size, file)
    slots = {}
    for i in range(count):
        key, start = struct.unpack_from(">II", binary, offset + 12 + 8 * i)
        n, = struct.unpack_from(">I", binary, offset + start + 4)
        require(start + n <= length, file)
        slots[key] = binary[offset + start:offset + start + n]
    # Check every signed page, including alternate CodeDirectories on older targets.
    for key in [0, *(k for k in slots if 4096 <= k < 4101)]:
        cd = slots[key]
        tag, length, _, flags, base, ident, specials, pages, limit = struct.unpack_from(">9I", cd)
        require(tag == 0xfade0c02 and len(cd) == length and limit == offset and flags & 2, file)
        width, kind, _, shift = struct.unpack_from(">4B", cd, 36)
        digest = {1: hashlib.sha1, 2: hashlib.sha256, 3: hashlib.sha256, 4: hashlib.sha384}[kind]
        require(pages == (offset + (1 << shift) - 1) >> shift, file)
        for index in range(pages):
            data = binary[index << shift:min(offset, (index + 1) << shift)]
            start = base + index * width
            require(digest(data).digest()[:width] == cd[start:start + width], (file, index))
        verify = {idx: blob for idx, blob in slots.items() if 0 < idx <= specials}
        if bundle:
            info, resources = bundle
            identifier = plistlib.loads(info)["CFBundleIdentifier"]
            require(identifier == cd[ident:].split(b"\0")[0].decode(), file)
            verify.update({1: info, 3: resources})
        for idx, data in verify.items():
            start = base - idx * width
            require(digest(data).digest()[:width] == cd[start:start + width], (file, idx))
        if key == 0:
            primary = digest(cd).digest()[:20]
    return primary


def audit(app, files, arch, meta):
    bundles, nested = {}, {}
    for seal in app.rglob("CodeResources"):
        base = seal.parent.parent
        framework = base.name == "A"
        plist = base / ("Resources/Info.plist" if framework else "Info.plist")
        value = plistlib.loads(plist.read_bytes())
        exe = (base if framework else base / "MacOS") / value["CFBundleExecutable"]
        nested[base.parents[1] if framework else base.parent] = exe
        bundles[exe] = (plist.read_bytes(), seal.read_bytes())
        if base.parent == app:
            require(value["CFBundleIdentifier"] == meta["appId"] and
                    value["CFBundleShortVersionString"] == meta["version"], plist)
    require(len(bundles) == 9, "Unexpected bundle count")
    hashes = {}
    for file in files.values():
        with file.open("rb") as stream:
            magic = stream.read(4)
        if magic == b"\xcf\xfa\xed\xfe":
            hashes[file] = read_macho(file, arch, bundles.get(file))
    require(len(hashes) == 16 and bundles.keys() <= hashes.keys(), list(hashes))
    for tool in ("ffmpeg", "ffprobe"):
        require(app / "Contents/Resources/media" / tool in hashes, tool)
    for exe, (_, seal) in bundles.items():
        base = exe.parent if exe.parent.name == "A" else exe.parent.parent
        resources = plistlib.loads(seal)["files2"]
        if base.parent == app:
            expected = {key[9:] for key in files if key.startswith("Contents/Resources/")}
            require(expected == {key for key in resources if key.startswith("Resources/")}, "Unsealed resources")
        for key, value in resources.items():
            path = base / key
            require(path.resolve().is_relative_to(app), key)
            if "cdhash" in value:
                require(hashes[nested.get(path, path)] == value["cdhash"], key)
            else:
                require(hash_file(path) == value["hash2"], key)
    return {file.relative_to(app).as_posix() for file in hashes}


def info(key, mode):
    item = zipfile.ZipInfo(key)
    item.create_system = 3
    item.external_attr = mode << 16
    if stat.S_ISDIR(mode):
        item.external_attr |= 0x10
    return item


def package(app, links, arch, meta):
    files = {f.relative_to(app).as_posix(): f for f in app.rglob("*") if f.is_file()}
    executables = audit(app, files, arch, meta)
    require(files.keys().isdisjoint(links), "Duplicate link")
    print(arch, "Verified ad hoc signatures. Creating ZIP.", flush=True)
    filename = f"{app.stem.replace(' ', '-')}-{meta['version']}-mac-{arch}.app.zip"
    out = app.parent / filename
    root = app.name + "/"
    with zipfile.ZipFile(out, "x") as z:
        for folder in [app, *sorted(f for f in app.rglob("*") if f.is_dir())]:
            key = folder.relative_to(app.parent).as_posix() + "/"
            z.writestr(info(key, stat.S_IFDIR | 0o755), b"")
        for key, file in sorted(files.items()):
            entry = info(root + key, stat.S_IFREG | (0o755 if key in executables else 0o644))
            entry.compress_type = zipfile.ZIP_DEFLATED
            with file.open("rb") as src, z.open(entry, "w") as dest:
                shutil.copyfileobj(src, dest, 1024 * 1024)
        for key, target in sorted(links.items()):
            z.writestr(info(root + key, stat.S_IFLNK | 0o777), target.encode())
    seen = set()
    with zipfile.ZipFile(out) as z:
        for entry in z.infolist():
            key = entry.filename.removeprefix(root)
            mode = entry.external_attr >> 16
            require(entry.filename.startswith(root) and entry.create_system == 3, key)
            if entry.is_dir():
                require(mode == stat.S_IFDIR | 0o755, key)
                continue
            require(key not in seen, key)
            seen.add(key)
            if key in links:
                require(mode == stat.S_IFLNK | 0o777 and z.read(entry).decode() == links[key], key)
            else:
                require(mode == stat.S_IFREG | (0o755 if key in executables else 0o644), key)
                with z.open(entry) as src:
                    require(hashlib.file_digest(src, "sha256").digest() == hash_file(files[key]), key)
    require(seen == files.keys() | links.keys(), "ZIP inventory mismatch")
    report = dict(filename=filename, arch=arch, sha256=hash_file(out).hex(), bytes=out.stat().st_size,
                  asarSha256=hash_file(files["Contents/Resources/app.asar"]).hex(), files=len(files),
                  symlinks=len(links), verifiedMachO=sorted(executables), adHoc=True, notarized=False)
    (out.parent / "verified.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(arch, report["sha256"], flush=True)
    return out
