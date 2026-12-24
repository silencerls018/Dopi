import json
import os
import pathlib
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
import shutil
from contextlib import contextmanager

# Only throwaway profiles and loopback endpoints: no model prompt or user's database is used.
source = pathlib.Path(sys.argv[1]).resolve()
python = sys.executable
release_version = json.loads((source / 'install-stamp.json').read_text(encoding='utf-8-sig'))['baseVersion']

def port():
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        return listener.getsockname()[1]

@contextmanager
def verification_home():
    directory = tempfile.mkdtemp(prefix='oxlyc-hermes-verify-')
    try:
        yield directory
    finally:
        # Windows may keep a gateway lock open briefly after taskkill returns.
        deadline = time.monotonic() + 15
        while True:
            try:
                shutil.rmtree(directory)
                break
            except PermissionError:
                if os.name != 'nt' or time.monotonic() >= deadline:
                    raise
                time.sleep(0.25)


with verification_home() as raw_home:
    home = pathlib.Path(raw_home)
    profile = home / 'profiles' / 'oxlyc'
    profile.mkdir(parents=True)
    config = 'model:\n  default: runtime-verification\n  provider: custom\n  base_url: http://127.0.0.1:9/v1\n  api_key: runtime-verification-placeholder\nonboarding:\n  run: false\nsessions:\n  auto_prune: false\nmcp_servers: {}\n'
    (home / 'config.yaml').write_text(config, encoding='utf-8')
    (profile / 'config.yaml').write_text(config, encoding='utf-8')
    token = secrets.token_urlsafe(32)
    key = secrets.token_urlsafe(32)
    for directory in (home, profile):
        (directory / '.env').write_text(f'API_SERVER_KEY={key}\n', encoding='utf-8')
    env = {**os.environ, 'HERMES_HOME': str(home), 'PYTHONPATH': str(source),
           'HERMES_GATEWAY_LOCK_DIR': str(home / 'cache' / 'gateway-locks'),
           'HERMES_DASHBOARD_SESSION_TOKEN': token, 'HERMES_DESKTOP': '1',
           'HERMES_BIN': str(pathlib.Path(python).parent / ('hermes.exe' if os.name == 'nt' else 'hermes')),
           'PYTHONUTF8': '1', 'PYTHONUNBUFFERED': '1', 'HERMES_DISABLE_LAZY_INSTALLS': '1',
           'NO_PROXY': '127.0.0.1,localhost,::1', 'no_proxy': '127.0.0.1,localhost,::1',
           'HERMES_WEB_DIST': str(home / 'unused-web-dist')}
    env.pop('HERMES_INSTALL_ROOT', None)
    env.pop('HERMES_INSTALL_STATE_DIR', None)
    probe = """
import tui_gateway.methods_onboarding
import tui_gateway.server
import hermes_cli.web_server
import hermes_cli.main
from importlib import import_module, util
modern = util.find_spec("tools.mcp") and util.find_spec("tools.mcp.connection")
client = import_module("tools.mcp.connection" if modern else "tools.mcp_tool")
assert client._ensure_mcp_sdk() and (callable(client.streamable_http_client) if modern else client._MCP_HTTP_AVAILABLE), "OXLYC MCP HTTP dependency check failed after CLI activation"
"""
    subprocess.run([python, "-B", "-c", probe], cwd=source, env=env, check=True, timeout=90)
    results = {}
    for kind in ('desktop', 'gateway'):
        bind_port = port()
        if kind == 'desktop':
            args = ['--profile', 'oxlyc', 'serve', '--isolated', '--host', '127.0.0.1', '--port', str(bind_port)]
            routes = ['/api/status', '/api/skills', '/api/tools/toolsets', '/api/mcp/servers']
            headers = {'X-Hermes-Session-Token': token}
        else:
            args = ['--profile', 'default', 'gateway', 'run', '--external-supervisor', '--quiet']
            env.update(API_SERVER_ENABLED='true', API_SERVER_HOST='127.0.0.1', API_SERVER_PORT=str(bind_port), API_SERVER_KEY=key, GATEWAY_MULTIPLEX_PROFILES='1')
            routes = ['/p/oxlyc/health', '/p/oxlyc/v1/capabilities', '/p/oxlyc/v1/toolsets']
            headers = {'Authorization': f'Bearer {key}'}
        log = home / f'{kind}.log'
        with log.open('w', encoding='utf-8') as output:
            child = subprocess.Popen([python, '-B', '-m', 'hermes_cli.main', *args], cwd=source, env=env, stdout=output, stderr=output, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
            try:
                deadline = time.monotonic() + 120
                while True:
                    if child.poll() is not None:
                        raise RuntimeError(f'{kind} exited {child.returncode}: {log.read_text(encoding="utf-8")[-10000:]}')
                    try:
                        request = urllib.request.Request(f'http://127.0.0.1:{bind_port}{routes[0]}', headers=headers)
                        with urllib.request.urlopen(request, timeout=2) as response:
                            initial = json.load(response)
                        if not isinstance(initial, dict):
                            raise RuntimeError(f'{kind} readiness response is incompatible')
                        break
                    except Exception:
                        if time.monotonic() > deadline:
                            raise RuntimeError(f'{kind} timed out: {log.read_text(encoding="utf-8")[-10000:]}')
                        time.sleep(0.2)
                checks = {}
                for route in routes:
                    try:
                        timeout = 60 if route == '/api/tools/toolsets' else 15
                        with urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{bind_port}{route}', headers=headers), timeout=timeout) as response:
                            data = json.load(response)
                    except Exception as error:
                        raise RuntimeError(f'{kind} {route} failed: {error}\n{log.read_text(encoding="utf-8")[-10000:]}') from error
                    checks[route] = {'type': type(data).__name__, 'count': len(data) if isinstance(data, (list, dict)) else None}
                    if route in ('/api/skills', '/api/tools/toolsets'):
                        assert isinstance(data, list) and all(isinstance(item, dict) and isinstance(item.get('name'), str) for item in data), route
                    if route == '/api/mcp/servers':
                        assert isinstance(data, dict) and isinstance(data.get('servers'), list), route
                    if route.endswith('/health'):
                        assert data.get('status') == 'ok' and data.get('platform') == 'hermes-agent', route
                        if not release_version.startswith('0.') and data.get('version') != release_version:
                            raise RuntimeError(f'Hermes gateway did not report the selected release {release_version}')
                    if route.endswith('/capabilities'):
                        assert data.get('auth') == {'type': 'bearer', 'required': True}, route
                        assert data['runtime'].get('tool_execution') == 'server' and data['runtime'].get('split_runtime') is False, route
                        assert all(data['features'].get(name) is True for name in ('run_submission', 'run_status', 'run_events_sse', 'run_stop')), route
                    if route.endswith('/health') or route.endswith('/capabilities'):
                        checks[route]['data'] = data
                results[kind] = checks
            finally:
                if child.poll() is None:
                    if os.name == 'nt':
                        subprocess.run(['taskkill.exe', '/PID', str(child.pid), '/T', '/F'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
                    else:
                        child.terminate()
                child.wait(timeout=15)
    print(json.dumps({'python': sys.version.split()[0], 'ok': True, 'checks': results}, ensure_ascii=False))
