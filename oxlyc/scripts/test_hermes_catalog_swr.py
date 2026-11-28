"""Behavior tests against the hash-verified official file, with a controlled network.

Set HERMES_COMPAT_TEST_SOURCE to the pinned source archive. No live profiles or
network endpoints are used. The installer guard itself has standalone fixtures.
"""
import contextvars
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import hermes_runtime_compat as compatibility


@unittest.skipUnless(os.environ.get('HERMES_COMPAT_TEST_SOURCE'), 'requires pinned official source archive')
class CatalogBehaviorTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        source = Path(os.environ['HERMES_COMPAT_TEST_SOURCE'])
        for relative in (compatibility.RELATIVE_FILE, compatibility.CATALOG_FILE, compatibility.REGISTRY_FILE,
                         compatibility.TERMINAL_FILE, 'install-stamp.json'):
            target = self.root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source / relative, target)
        compatibility.apply_source_compatibility(self.root)
        def atomic_write(file, data):
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(json.dumps(data), encoding='utf-8')
        spec = importlib.util.spec_from_file_location('isolated_catalog', self.root / compatibility.CATALOG_FILE)
        self.module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {
            'hermes_cli.version_info': SimpleNamespace(get_version_info=lambda: SimpleNamespace(base_version='0.22.5')),
            'utils': SimpleNamespace(atomic_json_write=atomic_write),
        }):
            spec.loader.exec_module(self.module)
        self.profile = contextvars.ContextVar('test_profile', default='a')
        self.module._cache_path = lambda: self.root / self.profile.get() / 'cache/model_catalog.json'
        self.module._load_catalog_config = lambda: {'enabled': True, 'url': 'local-fixture', 'ttl_hours': 1, 'providers': {}}
        self.gate = threading.Event()
        # Release and join the official workers before removing their temp home.
        self.addCleanup(self.finish)

    def finish(self):
        self.gate.set()
        end = time.monotonic() + 3
        while self.module._catalog_swr_inflight and time.monotonic() < end:
            time.sleep(.005)
        self.assertFalse(self.module._catalog_swr_inflight)

    def test_cold_reads_return_without_waiting_and_deduplicate_network(self):
        calls = []
        def slow_fetch(*args):
            calls.append(args)
            self.gate.wait(2)
            return {'version': 1, 'providers': {}}
        self.module._fetch_manifest_with_fallback = slow_fetch
        start = time.monotonic()
        for _ in range(30):
            self.assertEqual(self.module.get_catalog(), {})
        self.assertLess(time.monotonic() - start, .5)
        self.finish()
        self.assertEqual(len(calls), 1)
        self.assertEqual(self.module.get_catalog(), {'version': 1, 'providers': {}})
        self.assertEqual(len(calls), 1)

    def test_network_failure_has_a_cooldown_and_force_refresh_bypasses_it(self):
        with patch.object(self.module, '_fetch_manifest_with_fallback', return_value=None) as fetch:
            self.module.get_catalog()
            self.finish()
            for _ in range(20):
                self.assertEqual(self.module.get_catalog(), {})
            self.assertEqual(fetch.call_count, 1)
            self.module.get_catalog(force_refresh=True)
            self.assertEqual(fetch.call_count, 2)
            with patch.object(self.module.time, 'monotonic', return_value=time.monotonic() + 31):
                self.module.get_catalog()
                self.finish()
            self.assertEqual(fetch.call_count, 3)

    def test_stale_copy_is_preserved_when_background_refresh_fails(self):
        data = {'version': 1, 'providers': {'example': {'models': [{'id': 'saved-model'}]}}}
        self.module._write_disk_cache(data)
        os.utime(self.module._cache_path(), (1, 1))
        with patch.object(self.module, '_fetch_manifest_with_fallback', return_value=None):
            self.assertEqual(self.module.get_catalog(), data)
            self.finish()
            self.assertEqual(self.module.get_catalog(), data)

    def test_background_worker_keeps_each_profiles_home_context(self):
        calls = []
        def fetch(*_):
            profile = self.profile.get()
            calls.append(profile)
            self.gate.wait(2)
            return {'version': 1, 'providers': {'example': {'models': [{'id': profile}]}}}
        self.module._fetch_manifest_with_fallback = fetch
        for profile in ('a', 'b'):
            self.profile.set(profile)
            self.assertEqual(self.module.get_catalog(), {})
        self.finish()
        self.assertCountEqual(calls, ['a', 'b'])
        for profile in ('a', 'b'):
            self.profile.set(profile)
            self.assertEqual(self.module.get_catalog()['providers']['example']['models'][0]['id'], profile)

    def registry(self):
        spec = importlib.util.spec_from_file_location('isolated_registry', self.root / compatibility.REGISTRY_FILE)
        registry = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {
            'isolated_registry': registry,
            'hermes_constants': SimpleNamespace(openrouter_variant_base=lambda value: None),
            'utils': SimpleNamespace(atomic_json_write=lambda *args: None, atomic_write_text=lambda *args: None),
        }):
            spec.loader.exec_module(registry)
        registry._get_cache_path = lambda: self.root / 'registry.json'
        registry._get_etag_path = lambda: self.root / 'registry.etag'
        return registry

    def test_desktop_registry_cold_reads_share_official_worker_and_backoff(self):
        registry = self.registry()
        network = Mock()
        def fail(**kwargs):
            network()
            self.gate.wait(2)
            raise RuntimeError('controlled offline registry')
        registry._fetch_models_dev_from_network = fail
        with patch.dict(os.environ, {'HERMES_DESKTOP': '1'}):
            start = time.monotonic()
            for _ in range(30):
                self.assertEqual(registry.fetch_models_dev(), {})
            self.assertLess(time.monotonic() - start, .5)
            self.gate.set()
            end = time.monotonic() + 3
            while registry._models_dev_refresh_in_flight and time.monotonic() < end:
                time.sleep(.005)
            self.assertFalse(registry._models_dev_refresh_in_flight)
            self.assertGreater(registry._models_dev_retry_after, time.time() + 295)
            for _ in range(20):
                self.assertEqual(registry.fetch_models_dev(), {})
            network.assert_called_once_with()

    def test_registry_explicit_refresh_and_cli_still_fetch_synchronously(self):
        for desktop, forced in (('1', True), ('0', False)):
            registry = self.registry()
            callers = []
            def fetch(**kwargs):
                callers.append(threading.get_ident())
                return ({'fixture-provider': {}}, '')
            registry._fetch_models_dev_from_network = fetch
            with patch.dict(os.environ, {'HERMES_DESKTOP': desktop}):
                self.assertEqual(registry.fetch_models_dev(force_refresh=forced), {'fixture-provider': {}})
            self.assertEqual(callers, [threading.get_ident()])


if __name__ == '__main__':
    unittest.main()
