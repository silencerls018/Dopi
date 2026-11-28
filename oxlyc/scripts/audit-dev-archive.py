"""Audit archive content without extracting or exposing credential values."""
import hashlib, json, re, sys, zipfile
from pathlib import Path, PurePosixPath
archive = Path(sys.argv[1])
issues, total, count = [], 0, 0
patterns = [re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]{80,}?-----END'),
            re.compile(rb'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{50,}|sk-(?:proj-|ant-api\d+-)?[A-Za-z0-9_-]{24,})\b')]
reviewed = json.loads((Path(__file__).parent/'packaging/privacy-reviewed-fixtures.json').read_text())
public_file = Path(__file__).parent/'packaging/devkit-reviewed-public-fixtures.json'
public = json.loads(public_file.read_text()) if public_file.exists() else {}
with zipfile.ZipFile(archive) as z:
    manifest = json.loads(z.read('manifest.json')) if 'manifest.json' in z.namelist() else None
    for item in z.infolist():
        name = item.filename; parts = PurePosixPath(name).parts
        if item.is_dir(): continue
        if '..' in parts or name.startswith('/') or ':' in name or '\\' in name: issues.append([name,'unsafe-path'])
        if any(p in ('.secrets','.runtime','.git','.hermes','hermes-home','Cookies','Local State') for p in parts): issues.append([name,'private-path'])
        data = z.read(item); total += len(data); count += 1
        if manifest and name != 'manifest.json':
            if manifest['files'].get(name) != {'size':len(data),'sha256':hashlib.sha256(data).hexdigest()}: issues.append([name,'file-hash'])
        if name.endswith('resources/prompt-library/prompts.json') and json.loads(data).get('prompts') != []: issues.append([name,'personal-prompts'])
        if len(data) < 32*1024*1024 and b'\0' not in data:
            if public.get(name, {}).get('sha256') == hashlib.sha256(data).hexdigest(): continue
            for pattern in patterns:
                for match in pattern.finditer(data):
                    value = match.group()
                    mapped = re.sub(r'^(desktop|hermes-agent)/', 'Hermes/', name)
                    if hashlib.sha256(value).hexdigest() in reviewed.get(mapped, []): continue
                    if re.search(rb'EXAMPLE|PLACEHOLDER|YOUR[_-]|FAKE[_-]|DUMMY[_-]|fixture|example|placeholder|sk-(?:test|fake|dummy|invalid|not-a-real)', value): continue
                    if re.match(rb'^(?:sk-|ghp_)([A-Za-z0-9])\1+$',value): continue
                    if re.match(rb'^sk-(?:or-v1-)?your-(?:[a-z]+-)*api-key$', value, re.I): continue
                    issues.append([name,'credential-pattern']); break
    if manifest:
        for link in manifest['links']:
            if any('..' in PurePosixPath(link[k]).parts or ':' in link[k] or link[k].startswith('/') for k in ('path','target')): issues.append([link['path'],'external-link'])
result = {'archive':archive.name,'files':count,'bytes':total,'issues':issues}
archive.with_suffix('.audit.json').write_text(json.dumps(result, indent=2))
print(json.dumps(result))
sys.exit(bool(issues))
