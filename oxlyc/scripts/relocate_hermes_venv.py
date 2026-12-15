"""Rebind a copied devkit-based Windows venv using its installed metadata."""
import ast
from importlib import metadata
import json
import os
from pathlib import Path
import re
import tempfile
from urllib.parse import unquote, urlsplit
import venv

from pip._vendor.distlib.scripts import ScriptMaker


def replace_text(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False, mode="w",
                                     encoding="utf-8", newline="") as out:
        staged = Path(out.name)
        out.write(value)
    try:
        staged.replace(path)
    finally:
        staged.unlink(missing_ok=True)


def relocate_editable_source(site, runtime):
    for receipt in site.glob("hermes_agent-*.dist-info/direct_url.json"):
        info = json.loads(receipt.read_text("utf-8"))
        uri = urlsplit(info.get("url", ""))
        if uri.scheme != "file" or not info.get("dir_info", {}).get("editable"):
            continue
        previous = Path(unquote(uri.path).lstrip("/"))
        if previous.parent.name != "hermes-agent-sources" or not re.fullmatch("[a-f0-9]{40}", previous.name):
            continue
        source = runtime / previous.parent.name / previous.name
        for finder in site.glob("__editable___hermes_agent_*_finder.py"):
            content = finder.read_text("utf-8")
            lines = content.splitlines(keepends=True)
            # The generated mapping and namespace roots can come from a
            # different installation than the dist-info receipt itself.
            for node in reversed(ast.parse(content).body):
                if not isinstance(node, ast.AnnAssign) or not isinstance(node.target, ast.Name):
                    continue
                if node.target.id not in ("MAPPING", "NAMESPACES"):
                    continue
                changed = False
                for literal in ast.walk(node.value):
                    if not isinstance(literal, ast.Constant) or not isinstance(literal.value, str):
                        continue
                    old = Path(literal.value)
                    for parent in (old, *old.parents):
                        if parent.name == source.name and parent.parent.name == source.parent.name:
                            new = str(source / old.relative_to(parent))
                            changed |= new != literal.value
                            literal.value = new
                            break
                if changed:
                    lines[node.lineno-1:node.end_lineno] = [ast.unparse(node) + "\n"]
            updated = "".join(lines)
            if updated != content:
                replace_text(finder, updated)
        info["url"] = source.as_uri()
        if info["url"] != uri.geturl():
            replace_text(receipt, json.dumps(info))


def relocate_project_venvs(kit):
    runtime = kit.parent
    for env in runtime.glob("hermes-venv-*"):
        config = env / "pyvenv.cfg"
        if not config.is_file() or env.resolve().parent != runtime:
            continue
        fields = dict(line.split(" = ", 1) for line in config.read_text("utf-8").splitlines() if " = " in line)
        old = Path(fields.get("home", ""))
        if old == kit / "python" or old.parts[-3:] != (".runtime", kit.name, "python"):
            continue
        site = env / "Lib/site-packages"
        scripts = env / "Scripts"
        if site.resolve() != site or scripts.resolve() != scripts:
            raise ValueError(f"Unexpected linked venv directory in {env}")
        relocate_editable_source(site, runtime)
        builder = venv.EnvBuilder(system_site_packages=fields.get("include-system-site-packages") == "true",
                                  prompt=fields.get("prompt"))
        context = builder.ensure_directories(str(env))
        builder.setup_scripts(context)
        with tempfile.TemporaryDirectory(dir=env) as temporary:
            maker = ScriptMaker(None, temporary)
            maker.executable = r"<launcher_dir>\python.exe"
            maker.variants = {""}
            for package in metadata.distributions(path=[str(site)]):
                for entry in package.entry_points:
                    if entry.group not in ("console_scripts", "gui_scripts"):
                        continue
                    names = [entry.name]
                    if entry.name == "pip":
                        names.append("pip" + ".".join(fields["version"].split(".")[:2]))
                    for name in names:
                        if Path(name).name != name:
                            raise ValueError(f"Invalid entry point {name}")
                        target = scripts / (name + ".exe")
                        if target.is_file():
                            made, = maker.make(f"{name} = {entry.value}", options={"gui": entry.group == "gui_scripts"})
                            os.replace(made, target)
        # Commit the new interpreter path last so an interrupted repair is retried.
        content = config.read_text("utf-8").splitlines()
        replacements = {"home": str(kit / "python"), "executable": str(kit / "python/python.exe"),
                        "command": f'"{kit / "python/python.exe"}" -m venv "{env}"'}
        for index, line in enumerate(content):
            key = line.partition(" = ")[0]
            if key in replacements:
                content[index] = f"{key} = {replacements[key]}"
        replace_text(config, "\n".join(content) + "\n")
