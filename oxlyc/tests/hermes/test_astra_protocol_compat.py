"""Read-only native Hermes protocol compatibility. No model/network calls."""
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


class AstraNativeContract(unittest.TestCase):
    def test_responses_provider_and_reasoning_request(self):
        with tempfile.TemporaryDirectory(prefix='oxlyc-astra-contract-') as directory:
            Path(directory, 'config.yaml').write_text('''
model:
  provider: custom:oxlyc-responses
  default: gpt-6-astra
  base_url: https://relay.example/v1
  api_mode: codex_responses
providers:
  oxlyc-responses:
    transport: codex_responses
    base_url: https://relay.example/v1
    key_env: OXLYC_RESPONSES_API_KEY
    default_model: gpt-6-astra
''', encoding='utf-8')
            with patch.dict(os.environ, {'HERMES_HOME': directory, 'OXLYC_RESPONSES_API_KEY': 'test-only'}):
                from hermes_cli.runtime_provider import resolve_runtime_provider
                from gateway.platforms.api_server import _request_agent_overrides
                runtime = resolve_runtime_provider(requested='custom:oxlyc-responses', target_model='gpt-6-astra')
                self.assertEqual(runtime['api_mode'], 'codex_responses')
                self.assertEqual(runtime['base_url'], 'https://relay.example/v1')
                self.assertEqual(runtime['api_key'], 'test-only')
                request = _request_agent_overrides({'model': 'gpt-6-astra', 'provider': 'custom:oxlyc-responses',
                    'model_options': {'reasoning': {'effort': 'high'}}})
                self.assertEqual(request['requested_model'], 'gpt-6-astra')
                self.assertEqual(request['requested_provider'], 'custom:oxlyc-responses')
                self.assertEqual(request['model_options']['reasoning']['effort'], 'high')


if __name__ == '__main__':
    unittest.main()
