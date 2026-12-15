"""Rebuild official console entry points for this computer, without pip install."""
import json
import sys
import tomllib
from pathlib import Path
from pip._vendor.distlib.scripts import ScriptMaker
from relocate_hermes_venv import relocate_project_venvs

kit = Path(sys.argv[1]).resolve()
python = kit / 'python/python.exe'
if Path(sys.executable).resolve() != python:
    raise RuntimeError('The devkit interpreter must create its own launchers')
relocate_project_venvs(kit)
scripts = tomllib.loads((kit/'hermes-agent/pyproject.toml').read_text(encoding='utf-8'))['project']['scripts']
marker = kit/'python/dopi-launchers.json'
expected = {'python': r'<launcher_dir>\python.exe', 'scripts': scripts}
previous = json.loads(marker.read_text()) if marker.exists() else None
if previous != expected or any(not (python.parent / (name+'.exe')).is_file() for name in scripts):
    maker = ScriptMaker(None, str(python.parent))
    maker.executable = expected['python']
    maker.variants = {''}
    maker.clobber = True
    for name, entry in scripts.items():
        if '/' in name or '\\' in name: raise RuntimeError('Invalid console entry point')
        maker.make(f'{name} = {entry}')
    marker.write_text(json.dumps(expected), encoding='utf-8')
print('Hermes console entry points ready.')
