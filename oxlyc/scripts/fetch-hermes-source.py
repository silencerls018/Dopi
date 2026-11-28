from __future__ import annotations

import http.client
import os
from pathlib import Path
import re
import shutil
import ssl
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile


MAX_BYTES = 160 * 1024**2
OFFICIAL_HOSTS = {"github.com", "codeload.github.com"}


class OfficialRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urllib.parse.urlsplit(newurl)
        if url.scheme != "https" or url.netloc.lower() not in OFFICIAL_HOSTS:
            raise ValueError("Hermes 源码下载跳转到了非官方地址。")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def report(message: str) -> None:
    print(message, flush=True)


def download(sha: str, output: Path) -> None:
    opener = urllib.request.build_opener(OfficialRedirect)
    endpoints = [
        f"https://codeload.github.com/NousResearch/hermes-agent/zip/{sha}",
        f"https://github.com/NousResearch/hermes-agent/archive/{sha}.zip",
        f"https://codeload.github.com/NousResearch/hermes-agent/zip/{sha}",
    ]
    for attempt, url in enumerate(endpoints, 1):
        report(f"正在连接 Hermes 官方源码（第 {attempt}/{len(endpoints)} 次）…")
        request = urllib.request.Request(url, headers={"User-Agent": "oxlyc-hermes-updater", "Accept-Encoding": "identity"})
        try:
            with opener.open(request, timeout=75) as response:
                declared = int(response.headers.get("Content-Length") or 0)
                if declared > MAX_BYTES:
                    raise ValueError("Hermes 源码包超过大小限制。")
                received, last_report = 0, 0.0
                with output.open("wb") as file:
                    while chunk := response.read1(1024 * 1024):
                        received += len(chunk)
                        if received > MAX_BYTES:
                            raise ValueError("Hermes 源码包超过大小限制。")
                        file.write(chunk)
                        if time.monotonic() - last_report >= 3:
                            report(f"正在下载 Hermes 官方源码，已收到 {received / 1024**2:.1f} MiB")
                            last_report = time.monotonic()
                if (declared and received != declared) or not zipfile.is_zipfile(output):
                    raise http.client.IncompleteRead(b"")
                return
        except urllib.error.HTTPError as error:
            error.close()
            if error.code not in (408, 429, 500, 502, 503, 504) or attempt == len(endpoints):
                raise RuntimeError(f"Hermes 官方源码下载失败（HTTP {error.code}）。") from error
        except (TimeoutError, ConnectionError, http.client.HTTPException, urllib.error.URLError) as error:
            reason = getattr(error, "reason", error)
            if isinstance(reason, ssl.SSLCertVerificationError):
                raise RuntimeError("Hermes 源码下载失败，请检查 HTTPS 代理或系统证书。") from error
            if attempt == len(endpoints):
                problem = "连接超时" if isinstance(reason, TimeoutError) else "连接中断或文件不完整"
                raise RuntimeError(f"Hermes 官方源码下载失败（{problem}），已尝试 3 次。请检查 GitHub 网络或代理后重试。") from error
        time.sleep(attempt)


def extract(archive: Path, staging: Path, sha: str, official: bool) -> Path:
    if official and archive.stat().st_size > MAX_BYTES:
        raise ValueError("Hermes 源码包超过大小限制。")
    with zipfile.ZipFile(archive) as bundle:
        root = f"hermes-agent-{sha}"
        if official and f"{root}/pyproject.toml" not in bundle.namelist():
            raise zipfile.BadZipFile("Hermes 源码包与所选提交不符。")
        for member in bundle.infolist():
            parts = Path(member.filename).parts
            if official and (not parts or parts[0] != root):
                raise ValueError("Hermes 源码包目录与所选提交不符。")
            if len(parts) > 1 and parts[1].lower() in ("contributors", "website"):
                continue
            destination = (staging / member.filename).resolve()
            if ".." in parts or (staging not in destination.parents and destination != staging):
                raise ValueError("Hermes 源码包包含无效路径。")
            bundle.extract(member, staging)
    roots = [entry for entry in staging.iterdir() if entry.is_dir()]
    if len(roots) != 1 or not (roots[0] / "pyproject.toml").is_file():
        raise zipfile.BadZipFile("Hermes 源码包缺少 pyproject.toml。")
    return roots[0]


def prepare(sha: str, target: Path, update: bool) -> None:
    if not re.fullmatch(r"[a-f0-9]{40}", sha):
        raise ValueError("无效的 Hermes 官方提交。")
    if update and (target.is_symlink() or target.name != sha or target.parent.name not in ("hermes-agent-sources", "hermes-desktop-sources")):
        raise ValueError("无效的 Hermes 更新缓存位置。")
    target = target.resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    depot = Path(os.environ.get("OXLYC_DEPENDENCY_DIR", Path(__file__).resolve().parents[2] / "dependencies"))
    cached = target.parent.parent / "hermes-agent-sources" / f"{sha}.zip" if update else depot / f"hermes-{sha}.zip"
    with tempfile.TemporaryDirectory(dir=target.parent) as raw_temp:
        temp = Path(raw_temp)
        staging = temp / "extract"
        archive = temp / "hermes.zip"
        source = None
        if cached.is_file():
            report("正在解压已缓存的 Hermes 源码包…")
            try:
                source = extract(cached, staging, sha, update)
            except zipfile.BadZipFile:
                if not update:
                    raise
                cached.unlink(missing_ok=True)
                if staging.exists():
                    shutil.rmtree(staging)
        if source is None:
            download(sha, archive)
            report("下载完成，正在解压并校验 Hermes 源码…")
            source = extract(archive, staging, sha, True)
            if update:
                cached.parent.mkdir(parents=True, exist_ok=True)
                archive.replace(cached)
        # Another instance may have finished this same revision while we downloaded it.
        manifest = "apps/desktop/package.json" if target.parent.name == "hermes-desktop-sources" else "pyproject.toml"
        if update and (target / manifest).is_file():
            return
        # Keep the previous tree recoverable until the prepared tree is in place.
        old = temp / "previous"
        if target.exists():
            target.rename(old)
        try:
            source.rename(target)
        except OSError:
            if old.exists():
                old.rename(target)
            raise


if __name__ == "__main__":
    try:
        prepare(sys.argv[1].lower(), Path(sys.argv[2]), "--update" in sys.argv[3:])
    except (OSError, ValueError, RuntimeError, zipfile.BadZipFile) as error:
        sys.exit(f"Hermes 源码准备失败：{error}")
