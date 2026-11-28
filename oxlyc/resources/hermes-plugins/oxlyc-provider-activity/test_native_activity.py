"""Real native loader + request middleware, isolated profiles, no model calls."""
import base64
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch


class NativeActivityTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        environment = patch.dict(os.environ)
        environment.start()
        self.addCleanup(environment.stop)
        for name in ('HERMES_SAFE_MODE', 'HERMES_PROFILE'):
            os.environ.pop(name, None)
        from hermes_cli import plugins
        self.addCleanup(plugins._reset_plugin_managers_for_tests)

    def load(self, name):
        from hermes_cli import plugins
        from hermes_cli.plugins_manifest import parse_manifest_file
        home = self.root / name
        directory = home / 'plugins/oxlyc-provider-activity'
        directory.mkdir(parents=True)
        for file in ('__init__.py', 'plugin.yaml'):
            shutil.copyfile(Path(__file__).with_name(file), directory / file)
        (home / 'config.yaml').write_text('plugins:\n  enabled: [oxlyc-provider-activity]\n', encoding='utf-8')
        os.environ['HERMES_HOME'] = str(home)
        manager = plugins.get_plugin_manager()
        manager._load_plugin(parse_manifest_file(directory / 'plugin.yaml', directory, 'user', ''))
        manager._discovered = True
        self.assertIsNone(manager._plugins['oxlyc-provider-activity'].error)
        return home

    def test_exact_profile_session_identity_without_changing_model_input(self):
        from hermes_cli.middleware import apply_llm_request_middleware
        request = {'messages': [{'role': 'user', 'content': 'unchanged'}], 'extra_headers': {'Existing': 'preserved'}}
        for profile in ('film-director', 'user-created-bot'):
            home = self.load(profile)
            routed = apply_llm_request_middleware(request, base_url='http://127.0.0.1:49253/v1', session_id='physical-session').payload
            encoded = routed['extra_headers']['x-oxlyc-provider-route']
            identity = json.loads(base64.urlsafe_b64decode(encoded + '=' * (-len(encoded) % 4)))
            self.assertEqual(identity, {'home': str(home.resolve()), 'session': 'physical-session'})
            self.assertEqual(routed['messages'], request['messages'])
            self.assertEqual(routed['extra_headers']['Existing'], 'preserved')
            self.assertNotIn('x-oxlyc-provider-route', request['extra_headers'])

    def test_only_qoder_loopback_and_strip_route_on_remote_fallback(self):
        from hermes_cli.middleware import apply_llm_request_middleware
        self.load('custom-bot')
        request = {'messages': [], 'extra_headers': {'Existing': 'preserved'}}
        for url in ('https://example.com/v1', 'http://127.0.0.1:49254/v1', 'http://127.0.0.1.evil:49253/v1', 'http://user@127.0.0.1:49253/v1'):
            self.assertEqual(apply_llm_request_middleware(request, base_url=url, session_id='s').payload, request)
            stale = {**request, 'extra_headers': {**request['extra_headers'], 'X-Oxlyc-Provider-Route': 'private local metadata'}}
            self.assertEqual(apply_llm_request_middleware(stale, base_url=url, session_id='s').payload, request)
        self.assertEqual(apply_llm_request_middleware(request, base_url='http://127.0.0.1:49253/v1', session_id='').payload, request)


if __name__ == '__main__':
    unittest.main()
