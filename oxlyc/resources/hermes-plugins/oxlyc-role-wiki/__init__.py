"""Read-only, profile-scoped Wiki tools for oxlyc role agents.

This plugin deliberately lives in the Hermes profile rather than the Hermes
installation.  Official Hermes upgrades can replace their own source tree
without removing this oxlyc-owned compatibility layer.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Iterable

from hermes_constants import get_hermes_home
from tools.registry import tool_error


_PAGE_DIRS = ("concepts", "entities", "comparisons", "queries")
_MAX_INDEX_CHARS = 40_000
_MAX_PAGE_CHARS = 80_000
_MAX_QUERY_CHARS = 200
_MAX_SEARCH_RESULTS = 20


def _profile_name() -> str:
    profile_home = get_hermes_home().expanduser().resolve(strict=False)
    if profile_home.parent.name.lower() != "profiles":
        raise RuntimeError("Wiki tools require a named Hermes role profile")
    profile = profile_home.name.strip().lower()
    if not profile:
        raise RuntimeError("Wiki tools require a named Hermes role profile")
    return profile


def _wiki_root() -> Path:
    """Resolve the active role Wiki without accepting a model-supplied path."""
    profile_home = get_hermes_home().expanduser().resolve(strict=False)
    profile = _profile_name()
    hermes_root = profile_home.parent.parent
    root = (hermes_root / "wiki" / "roles" / profile).resolve(strict=False)
    root.relative_to((hermes_root / "wiki" / "roles").resolve(strict=False))
    # Project Bot installs share this role's professional reference library.
    # A local Wiki takes precedence; chats and memories stay in the project.
    shared = profile_home / ".oxlyc-shared-wiki.json"
    if not root.is_dir() and shared.is_file():
        candidate = Path(json.loads(shared.read_text(encoding="utf-8"))["root"]).expanduser().resolve(strict=False)
        if candidate.name != profile or candidate.parent.name != "roles" or candidate.parent.parent.name != "wiki":
            raise ValueError("Shared Wiki must belong to the active role")
        root = candidate
    return root


def _content_pages(root: Path) -> Iterable[Path]:
    for directory in _PAGE_DIRS:
        base = root / directory
        if not base.is_dir():
            continue
        for page in sorted(base.rglob("*.md"), key=lambda item: str(item).lower()):
            try:
                resolved = page.resolve(strict=True)
                resolved.relative_to(root)
            except (OSError, ValueError):
                continue
            if resolved.is_file():
                yield resolved


def _page_title(page: Path) -> str:
    try:
        head = page.read_text(encoding="utf-8")[:8_000]
    except (OSError, UnicodeError):
        return page.stem
    match = re.search(r'^title:\s*["\']?(.+?)["\']?\s*$', head, re.MULTILINE)
    return match.group(1).strip() if match else page.stem


def _bounded(text: str, limit: int) -> tuple[str, bool]:
    if len(text) <= limit:
        return text, False
    return text[:limit] + "\n\n[内容过长，已安全截断]", True


def wiki_index() -> str:
    try:
        root = _wiki_root()
        index_path = (root / "index.md").resolve(strict=True)
        index_path.relative_to(root)
        index = index_path.read_text(encoding="utf-8")
    except (OSError, UnicodeError, ValueError, RuntimeError) as exc:
        return tool_error(f"wiki_index: {exc}")

    pages = [
        {"page": page.stem, "title": _page_title(page), "section": page.parent.name}
        for page in _content_pages(root)
    ]
    bounded, truncated = _bounded(index, _MAX_INDEX_CHARS)
    return json.dumps(
        {
            "ok": True,
            "profile": _profile_name(),
            "index": bounded,
            "index_truncated": truncated,
            "discovered_pages": pages,
            "page_count": len(pages),
        },
        ensure_ascii=False,
    )


def _normalize_page_name(value: object) -> str:
    text = str(value or "").strip()
    if text.lower().endswith(".md"):
        text = text[:-3]
    if not text or len(text) > 160:
        raise ValueError("page must be a non-empty catalog page name")
    if any(token in text for token in ("/", "\\", "..", ":")):
        raise ValueError("page must be a catalog name, not a filesystem path")
    return text.casefold()


def wiki_read_page(page_name: object) -> str:
    try:
        wanted = _normalize_page_name(page_name)
        root = _wiki_root()
        matches = [
            page
            for page in _content_pages(root)
            if page.stem.casefold() == wanted or _page_title(page).casefold() == wanted
        ]
        if not matches:
            return tool_error("wiki_read_page: page is not present in the current role Wiki catalog")
        if len(matches) > 1:
            return tool_error("wiki_read_page: page name is ambiguous in the current role Wiki")
        content = matches[0].read_text(encoding="utf-8")
        bounded, truncated = _bounded(content, _MAX_PAGE_CHARS)
        return json.dumps(
            {
                "ok": True,
                "page": matches[0].stem,
                "title": _page_title(matches[0]),
                "section": matches[0].parent.name,
                "content": bounded,
                "truncated": truncated,
            },
            ensure_ascii=False,
        )
    except (OSError, UnicodeError, ValueError, RuntimeError) as exc:
        return tool_error(f"wiki_read_page: {exc}")


def wiki_search(query: object, limit: object = 8) -> str:
    text = str(query or "").strip()
    if not text:
        return tool_error("wiki_search: query is required")
    if len(text) > _MAX_QUERY_CHARS:
        return tool_error(f"wiki_search: query exceeds {_MAX_QUERY_CHARS} characters")
    try:
        requested_limit = max(1, min(int(limit or 8), _MAX_SEARCH_RESULTS))
    except (TypeError, ValueError):
        requested_limit = 8

    try:
        root = _wiki_root()
        needle = text.casefold()
        results = []
        for page in _content_pages(root):
            try:
                content = page.read_text(encoding="utf-8")
            except (OSError, UnicodeError):
                continue
            haystack = f"{page.stem}\n{_page_title(page)}\n{content}".casefold()
            if needle not in haystack:
                continue
            content_position = content.casefold().find(needle)
            if content_position < 0:
                snippet = content[:280]
            else:
                start = max(0, content_position - 100)
                snippet = content[start : content_position + len(text) + 180]
            results.append(
                {
                    "page": page.stem,
                    "title": _page_title(page),
                    "section": page.parent.name,
                    "snippet": re.sub(r"\s+", " ", snippet).strip(),
                }
            )
            if len(results) >= requested_limit:
                break
        return json.dumps(
            {"ok": True, "query": text, "results": results, "count": len(results)},
            ensure_ascii=False,
        )
    except RuntimeError as exc:
        return tool_error(f"wiki_search: {exc}")


def check_wiki_requirements() -> bool:
    try:
        root = _wiki_root()
        return root.is_dir() and (root / "index.md").is_file()
    except (OSError, ValueError, RuntimeError):
        return False


WIKI_INDEX_SCHEMA = {
    "name": "wiki_index",
    "description": (
        "Read the current Hermes role's Wiki catalog. The role and directory are "
        "bound by the runtime; no path is accepted. Call this before reading a page."
    ),
    "parameters": {"type": "object", "properties": {}, "required": []},
}

WIKI_READ_SCHEMA = {
    "name": "wiki_read_page",
    "description": (
        "Read one compiled page from the current role's Wiki. Pass a page name or "
        "title returned by wiki_index; filesystem paths and raw sources are rejected."
    ),
    "parameters": {
        "type": "object",
        "properties": {"page": {"type": "string", "description": "Catalog page name or exact title."}},
        "required": ["page"],
    },
}

WIKI_SEARCH_SCHEMA = {
    "name": "wiki_search",
    "description": (
        "Search compiled pages in the current role's Wiki. This is read-only and "
        "never searches raw sources or files outside the role Wiki."
    ),
    "parameters": {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "Exact term or short phrase."},
            "limit": {"type": "integer", "minimum": 1, "maximum": _MAX_SEARCH_RESULTS, "default": 8},
        },
        "required": ["query"],
    },
}


def register(ctx) -> None:
    tools = (
        ("wiki_index", WIKI_INDEX_SCHEMA, lambda args, **kw: wiki_index(), "📚"),
        (
            "wiki_read_page",
            WIKI_READ_SCHEMA,
            lambda args, **kw: wiki_read_page(args.get("page")),
            "📖",
        ),
        (
            "wiki_search",
            WIKI_SEARCH_SCHEMA,
            lambda args, **kw: wiki_search(args.get("query"), args.get("limit", 8)),
            "🔎",
        ),
    )
    for name, schema, handler, emoji in tools:
        ctx.register_tool(
            name=name,
            toolset="wiki",
            schema=schema,
            handler=handler,
            check_fn=check_wiki_requirements,
            emoji=emoji,
        )
