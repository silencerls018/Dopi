"""Admit public test/sample content only after byte comparison with upstream archives."""
import hashlib, json, re, sys, tarfile, zipfile
from pathlib import Path
release = Path(sys.argv[1]); evidence = release/'public-evidence'
issues = json.loads((release/'devkit-win-x64.audit.json').read_text())['issues']
result = {}
with zipfile.ZipFile(release/'devkit-win-x64.zip') as kit, zipfile.ZipFile(evidence/'hermes.zip') as hermes:
    hermes_root = hermes.namelist()[0].split('/')[0]
    vendors = {'@peculiar/webcrypto':('webcrypto.tgz','1.7.1'), 'camera-controls':('camera-controls.tgz','2.10.1')}
    for name, rule in issues:
        data = kit.read(name)
        if re.match(r'^(desktop|hermes-agent)/tests/',name):
            rel = name.split('/',1)[1]
            original = hermes.read(hermes_root+'/'+rel)
            url = 'https://github.com/NousResearch/hermes-agent/blob/3b421578588243f920886e6fe79a6faa87ea026e/'+rel
        elif name == 'python/Lib/site-packages/tornado/test/test.key':
            original = (evidence/'tornado-test.key').read_bytes()
            url = 'https://github.com/tornadoweb/tornado/blob/master/tornado/test/test.key'
        else:
            match = re.search(r'/node_modules/(@peculiar/webcrypto|camera-controls|dotenv)/(.*)', name)
            if not match: raise RuntimeError('Unreviewed path: '+name)
            package, rel = match.groups()
            filename, version = vendors.get(package, ('dotenv16.tgz','16.6.1'))
            if package == 'dotenv' and 'dotenv@17.4.2/' in name: filename, version = 'dotenv17.tgz','17.4.2'
            with tarfile.open(evidence/filename) as tar:
                original = tar.extractfile('package/'+rel).read()
            url = f'https://registry.npmjs.org/{package}/-/{package.split("/")[-1]}-{version}.tgz'
        if original.replace(b'\r\n', b'\n') != data.replace(b'\r\n', b'\n'): raise RuntimeError('Not identical to public upstream: '+name)
        result[name] = {'sha256':hashlib.sha256(data).hexdigest(),'source':url,'normalization':'CRLF/LF only'}
output = Path(__file__).parent/'packaging/devkit-reviewed-public-fixtures.json'
output.write_text(json.dumps(result,indent=2)+'\n')
print(f'Verified {len(result)} public fixture files byte-for-byte against official archives.')
