"""Windows, Python >= 3.11: python scripts/packaging/portable-player-mac.py --signer PATH_TO_RCODESIGN.EXE --asar PATH_TO_APP.ASAR [--arch arm64|x64]"""
import argparse
import concurrent.futures
import hashlib
import json
import plistlib
import posixpath
import runpy
import shutil
import stat
import struct
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".artifacts/portable-player/mac"
RELEASE = ROOT / "release/player"
ELECTRON = "45.8.2"
FFMPEG = "8.1.3-2"
SIGNER_SHA = "4763d9e8a66a01a5cff91ad77071ec8a7032f2ebd103ba78fccddab397bb5dea"
ELECTRON_SHA = {
    "arm64": "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e",
    "x64": "5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f",
}
FFMPEG_SHA = {
    "arm64": "d898cc819e7c4e9219d6410ddbdaada0838f14bec6ff89e283639915394cb43f",
    "x64": "d394180f1155f84857544a48a99869f5741ccc50c5a1f73d2797429a2b326448",
}
LICENSE_SHA = {
    "COPYING.GPLv3": "8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903",
    "LICENSE.md": "2e1d16c72fd74e12063776371da757322f8b77589386532f4fd8634bde7de1af",
}


def require(ok, context):
    if not ok:
        raise ValueError(str(context))


def digest(file):
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def download(stage, name, url, sha):
    cached = CACHE / name
    if not cached.exists():
        part = stage / (name + ".part")
        headers = ["-H", "Accept: application/vnd.github.raw+json"] if url.startswith("https://api.github.com/") else []
        subprocess.run(["curl.exe", "--proto", "=https", "--retry", "2", "--max-time", "300",
                        "-fsSL", *headers, "-o", part, url], check=True)
        require(digest(part) == sha, url)
        part.rename(cached)
    require(digest(cached) == sha, cached)
    return cached


def electron_files(stage, app, arch):
    name = f"electron-v{ELECTRON}-darwin-{arch}.zip"
    url = f"https://github.com/electron/electron/releases/download/v{ELECTRON}/{name}"
    links = {}
    with zipfile.ZipFile(download(stage, name, url, ELECTRON_SHA[arch])) as z:
        for item in z.infolist():
            key = item.filename.removeprefix("Electron.app/")
            if not key.startswith("Contents/") or key in (
                "Contents/Resources/default_app.asar", "Contents/Resources/electron.icns"
            ):
                continue
            key = key.replace("Electron Helper", f"{app.stem} Helper")
            if key == "Contents/MacOS/Electron":
                key = "Contents/MacOS/" + app.stem
            dest = app / key
            require(dest.resolve().is_relative_to(app) and "\\" not in key, key)
            if stat.S_ISLNK(item.external_attr >> 16):
                links[key] = z.read(item).decode()
            elif item.is_dir():
                dest.mkdir(exist_ok=True, parents=True)
            else:
                dest.parent.mkdir(exist_ok=True, parents=True)
                with z.open(item) as src, dest.open("xb") as target:
                    shutil.copyfileobj(src, target, 1024 * 1024)
        resources = app / "Contents/Resources"
        (resources / "LICENSE.electron.txt").write_bytes(z.read("LICENSE"))
        (resources / "LICENSES.chromium.html").write_bytes(z.read("LICENSES.chromium.html"))
    require(len(links) == 14, links)
    for key, rel in links.items():
        target = posixpath.normpath(posixpath.join(posixpath.dirname(key), rel))
        resolved = app / target.replace("/Versions/Current/", "/Versions/A/")
        require(target.startswith("Contents/Frameworks/") and resolved.exists()
                and resolved.resolve().is_relative_to(app) and not (app / key).exists(), key)
    return links


def media_files(stage, app, arch):
    base = "https://github.com/jellyfin/jellyfin-ffmpeg"
    media = app / "Contents/Resources/media"
    media.mkdir()
    name = f"jellyfin-ffmpeg_{FFMPEG}_portable_mac{'arm64' if arch == 'arm64' else '64'}-gpl.tar.xz"
    url = f"{base}/releases/download/v{FFMPEG}/{name}"
    with tarfile.open(download(stage, name, url, FFMPEG_SHA[arch]), "r|xz") as archive:
        for item in archive:
            require(item.isfile() and item.name in ("ffmpeg", "ffprobe"), item.name)
            data = archive.extractfile(item).read()
            require(b"--enable-gpl" in data and b"--enable-version3" in data and
                    b"--enable-nonfree" not in data and b"--enable-libopenmpt" in data, item.name)
            (media / item.name).write_bytes(data)
    for filename, sha in LICENSE_SHA.items():
        license_url = f"https://api.github.com/repos/jellyfin/jellyfin-ffmpeg/contents/{filename}?ref=v{FFMPEG}"
        shutil.copyfile(download(stage, filename, license_url, sha), media / filename)
    (media / "NOTICE.txt").write_text(
        f"FFmpeg and FFprobe, copyright the FFmpeg developers, Jellyfin build {FFMPEG}.\n"
        "Separate tools, GPLv3 (see COPYING.GPLv3). Ad hoc signed for macOS, no source changes.\n"
        f"Source and build scripts: {base}/tree/v{FFMPEG}\nUpstream binary: {url}\n"
        f"Original archive SHA-256: {FFMPEG_SHA[arch]}\n", encoding="utf-8")


def configure(app, stage, meta):
    resources = app / "Contents/Resources"
    for name in ("app.asar", "player.icns"):
        shutil.copyfile(stage / name, resources / name)
    raw = (resources / "app.asar").read_bytes()
    header = raw[16:16 + struct.unpack_from("<I", raw, 12)[0]]
    require("standalone.js" in json.loads(header)["files"], "Missing entry point")
    for bundle in [app, *(app / "Contents/Frameworks").glob("*.app")]:
        plist = bundle / "Contents/Info.plist"
        value = plistlib.loads(plist.read_bytes())
        suffix = bundle.stem.removeprefix(app.stem).strip().replace(" (", ".").replace(")", "")
        bundle_id = meta["appId"] + ("." + suffix.lower() if suffix else "")
        value.update(CFBundleIdentifier=bundle_id, CFBundleName=bundle.stem,
                     CFBundleExecutable=bundle.stem, CFBundleDisplayName=bundle.stem,
                     CFBundleVersion=meta["version"], CFBundleShortVersionString=meta["version"])
        if bundle == app:
            for key in list(value):
                if key.endswith("UsageDescription") or key == "NSAppTransportSecurity":
                    del value[key]
            value.update(CFBundleIconFile="player.icns", LSApplicationCategoryType="public.app-category.music",
                         ElectronAsarIntegrity={"Resources/app.asar": {
                             "algorithm": "SHA256", "hash": hashlib.sha256(header).hexdigest()}},
                         CFBundleDocumentTypes=[dict(CFBundleTypeRole="Viewer", LSHandlerRank="Alternate",
                             CFBundleTypeName="Audio", CFBundleTypeExtensions=meta["audioExtensions"])])
        plist.write_bytes(plistlib.dumps(value))


def sign_app(app, signer):
    frameworks = app / "Contents/Frameworks"
    libraries = sorted(frameworks.glob("*.framework"))
    media = app / "Contents/Resources/media"

    def sign(path, shallow=False):
        flags = ["--shallow"] if shallow else []
        result = subprocess.run([signer, "--config-file", "/dev/null", "sign", *flags, path],
                                capture_output=True, cwd=app.parent, creationflags=subprocess.CREATE_NO_WINDOW)
        if result.returncode:
            raise RuntimeError(result.stderr.decode(errors="replace")[-2000:])

    nested = [*frameworks.glob("*.app"), *(lib / "Versions/A" for lib in libraries)]
    require(len(nested) == 8, nested)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(sign, [*nested, media / "ffmpeg", media / "ffprobe"]))
    # Windows cannot assume symlink creation rights. Recreate the two paths
    # rcodesign needs to inspect child signatures, then emit real ZIP symlinks.
    for lib in libraries:
        (lib / "Resources").mkdir()
        for rel in ("Resources/Info.plist", lib.stem):
            shutil.copyfile(lib / "Versions/A" / rel, lib / rel)
    sign(app, shallow=True)
    for lib in libraries:
        (lib / "Resources/Info.plist").unlink()
        (lib / "Resources").rmdir()
        (lib / lib.stem).unlink()


def assemble(stage, meta, signer, arch):
    print(arch, "Preparing Electron and media", flush=True)
    app = stage / arch / (meta["productName"] + ".app")
    links = electron_files(stage, app, arch)
    media_files(stage, app, arch)
    configure(app, stage, meta)
    print(arch, "Signing", flush=True)
    sign_app(app, signer)
    require(digest(app / "Contents/Resources/app.asar") == digest(stage / "app.asar"), "Changed ASAR")
    (app.parent / "links.json").write_text(json.dumps(links), encoding="utf-8")
    audit = runpy.run_path(str(Path(__file__).with_name("portable-player-mac-audit.py")))
    result = audit["package"](app, links, arch, meta)
    publish(result)


def publish(result):
    report = json.loads((result.parent / "verified.json").read_text())
    require(report["sha256"] == digest(result) and report["filename"] == result.name, result)
    RELEASE.mkdir(parents=True, exist_ok=True)
    checksum = result.with_suffix(".zip.sha256")
    checksum.write_text(f"{report['sha256']}  {result.name}\n", encoding="ascii", newline="\n")
    result.replace(RELEASE / result.name)
    checksum.replace(RELEASE / checksum.name)
    print(RELEASE / result.name, flush=True)


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("--signer", required=True, type=Path)
    args.add_argument("--asar", required=True, type=Path)
    args.add_argument("--arch", choices=ELECTRON_SHA)
    opts = args.parse_args()
    signer = opts.signer.resolve()
    require(digest(signer) == SIGNER_SHA, "Expected pinned rcodesign 0.29.0")
    CACHE.mkdir(parents=True, exist_ok=True)
    stage = Path(tempfile.mkdtemp(prefix="build-", dir=CACHE))
    print("Stage", stage, flush=True)
    subprocess.run(["node", Path(__file__).with_suffix(".cjs"), stage, opts.asar.resolve()], check=True)
    meta = json.loads((stage / "metadata.json").read_text())
    for arch in ([opts.arch] if opts.arch else ELECTRON_SHA):
        assemble(stage, meta, signer, arch)


if __name__ == "__main__":
    main()
