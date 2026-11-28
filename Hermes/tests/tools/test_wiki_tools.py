import json
from pathlib import Path

import pytest

from hermes_constants import reset_hermes_home_override, set_hermes_home_override
from tools.wiki_tools import (
    check_wiki_requirements,
    wiki_index,
    wiki_read_page,
    wiki_search,
)


@pytest.fixture()
def role_wiki(tmp_path: Path, monkeypatch):
    root = tmp_path / "hermes"
    profile = root / "profiles" / "cinematographer"
    wiki = root / "wiki" / "roles" / "cinematographer"
    profile.mkdir(parents=True)
    (wiki / "concepts").mkdir(parents=True)
    (wiki / "raw" / "articles").mkdir(parents=True)
    (wiki / "index.md").write_text(
        "# Wiki Index\n\n- [[camera-movement]] — 摄像机运动\n",
        encoding="utf-8",
    )
    (wiki / "concepts" / "camera-movement.md").write_text(
        "---\ntitle: 摄像机运动\n---\n\n推镜用于逐步收紧注意力。\n",
        encoding="utf-8",
    )
    (wiki / "raw" / "articles" / "secret-source.md").write_text(
        "原始资料不应由生产查询工具直接返回。",
        encoding="utf-8",
    )
    monkeypatch.setenv("HERMES_HOME", str(root))
    token = set_hermes_home_override(profile)
    try:
        yield root, wiki
    finally:
        reset_hermes_home_override(token)


def test_wiki_tools_are_profile_scoped_and_read_only(role_wiki):
    root, _wiki = role_wiki
    assert check_wiki_requirements() is True

    catalog = json.loads(wiki_index())
    assert catalog["profile"] == "cinematographer"
    assert catalog["page_count"] == 1
    assert catalog["discovered_pages"][0]["page"] == "camera-movement"

    page = json.loads(wiki_read_page("摄像机运动"))
    assert "推镜" in page["content"]
    assert "secret-source" not in json.dumps(catalog, ensure_ascii=False)

    search = json.loads(wiki_search("收紧"))
    assert search["count"] == 1
    assert search["results"][0]["page"] == "camera-movement"

    outside = root / "outside.md"
    outside.write_text("不应读取", encoding="utf-8")
    rejected = json.loads(wiki_read_page(str(outside)))
    assert "error" in rejected
    assert "filesystem path" in rejected["error"]


def test_wiki_read_rejects_traversal_and_raw_sources(role_wiki):
    assert "error" in json.loads(wiki_read_page("../outside"))
    assert "error" in json.loads(wiki_read_page("secret-source"))
