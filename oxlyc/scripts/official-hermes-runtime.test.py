from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import stat
import sys
import tempfile
import types
import unittest
from unittest.mock import Mock, patch
import zipfile

spec = importlib.util.spec_from_file_location('official_runtime', Path(__file__).with_name('official-hermes-runtime.py'))
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)
COMMIT = 'a' * 40
ROOT = f'hermes-agent-{COMMIT}'


class OfficialPnpmPreparationTests(unittest.TestCase):
    def test_prepares_and_verifies_explicit_store_even_under_a_sealed_manifest(self):
        with tempfile.TemporaryDirectory(prefix='official-pnpm-') as temporary:
            root = Path(temporary)
            (root / 'manifest.json').write_text('{"sealed":true}')
            entries = {}
            for name, version in [('pnpm', '12.15.0'), ('node', '26.12.1')]:
                binary = root / 'tools' / name / (name + '.exe')
                binary.parent.mkdir(parents=True)
                binary.write_bytes(name.encode())
                entries[name] = types.SimpleNamespace(binary=binary, version=version)
            module = types.ModuleType('pm.build_operations')
            module.prepare_tools = Mock()
            module.verified_tools = Mock(return_value=types.SimpleNamespace(entries=entries))
            target_module = types.ModuleType('pm.store')
            target_module.current_target = Mock(return_value='win32-x64')
            with patch.dict(sys.modules, {'pm.build_operations': module, 'pm.store': target_module}), patch.object(sys, 'path', sys.path.copy()), \
                    patch.object(runtime.site, 'addsitedir') as add_site, patch.dict(runtime.os.environ):
                runtime.prepare_pnpm(root / 'source', root / 'site-packages', root / 'tools', root / 'result.json')
                module.prepare_tools.assert_called_once_with(['pnpm'], out=(root / 'tools').resolve(), target='win32-x64')
                module.verified_tools.assert_called_once_with(['pnpm'], source_store=(root / 'tools').resolve(), target='win32-x64')
                runtime.prepare_pnpm(root / 'source', root / 'site-packages', root / 'tools', root / 'result.json', distribution=True)
                module.prepare_tools.assert_called_with(['pnpm', 'git', 'npm'], out=(root / 'tools').resolve(), target='win32-x64')
                module.verified_tools.assert_called_with(['pnpm', 'git', 'npm'], source_store=(root / 'tools').resolve(), target='win32-x64')
                self.assertEqual(runtime.os.environ['HERMES_RUNTIME_DIR'], str((root / 'tools').resolve()))
                add_site.assert_called_with(str((root / 'site-packages').resolve()))
            result = json.loads((root / 'result.json').read_text())
            self.assertEqual(result['version'], '12.15.0')
            self.assertEqual(result['nodeVersion'], '26.12.1')
            self.assertEqual(result['node'], str(root / 'tools/node/node.exe'))

    def test_rejects_redirected_tools_and_preserves_official_verification_errors(self):
        with tempfile.TemporaryDirectory(prefix='official-pnpm-') as temporary:
            root = Path(temporary)
            redirected = root / 'scratch' / 'pnpm.exe'
            redirected.parent.mkdir()
            redirected.write_bytes(b'pnpm')
            entry = types.SimpleNamespace(binary=redirected, version='12.15.0')
            module = types.ModuleType('pm.build_operations')
            module.prepare_tools = Mock()
            module.verified_tools = Mock(return_value=types.SimpleNamespace(entries={'pnpm': entry, 'node': entry}))
            target_module = types.ModuleType('pm.store')
            target_module.current_target = Mock(return_value='win32-x64')
            with patch.dict(sys.modules, {'pm.build_operations': module, 'pm.store': target_module}), patch.object(sys, 'path', sys.path.copy()), \
                    patch.object(runtime.site, 'addsitedir'), patch.dict(runtime.os.environ):
                with self.assertRaisesRegex(RuntimeError, 'outside the build-owned store'):
                    runtime.prepare_pnpm(root / 'source', root / 'site', root / 'tools', root / 'result.json')
                module.verified_tools.side_effect = RuntimeError('official digest mismatch')
                with self.assertRaisesRegex(RuntimeError, 'official digest mismatch'):
                    runtime.prepare_pnpm(root / 'source', root / 'site', root / 'tools', root / 'result.json')
            self.assertFalse((root / 'result.json').exists())


class OfficialDependencyStateTests(unittest.TestCase):
    def test_records_only_after_exact_extras_and_official_dependency_validation(self):
        with tempfile.TemporaryDirectory(prefix='official-state-') as temporary:
            root = Path(temporary)
            environment, package, facts = Mock(), Mock(), Mock()
            package.expected_stamp.return_value = 'official-computed-stamp'
            modules = {'pm.environment': types.SimpleNamespace(PythonEnvironment=Mock(return_value=environment)),
                       'pm.packages': types.SimpleNamespace(Venv=Mock(return_value=package)),
                       'pm.lock': types.SimpleNamespace(Facts=Mock(return_value=facts))}
            with patch.dict(sys.modules, modules), patch.object(sys, 'path', sys.path.copy()), \
                    patch.object(runtime.site, 'addsitedir'), patch.dict(runtime.os.environ, {'UV_CACHE_DIR': str(root/'cache')}), \
                    patch.object(runtime.subprocess, 'run') as run:
                args = (root/'source', root/'venv', root/'site', root/'tools', root/'uv.exe', root/'python.exe')
                runtime.record_venv(*args)
                command = run.call_args.args[0]
                self.assertEqual(command[1:9], ['sync', '--check', '--frozen', '--no-default-groups', '--extra', 'mcp', '--extra', 'messaging'])
                self.assertEqual(run.call_args.kwargs['env']['UV_PROJECT_ENVIRONMENT'], str((root/'venv').resolve()))
                self.assertTrue(run.call_args.kwargs['check'])
                environment.check.assert_called_once_with((root/'source/uv.lock').resolve())
                facts.record_state.assert_called_once_with('venv', 'official-computed-stamp', ['mcp', 'messaging'])
                for failure in ['selection', 'dependency', 'changed-input']:
                    with self.subTest(failure=failure):
                        facts.reset_mock()
                        run.side_effect = RuntimeError('selection mismatch') if failure == 'selection' else None
                        environment.check.side_effect = RuntimeError('dependency mismatch') if failure == 'dependency' else None
                        package.expected_stamp.side_effect = ['before', 'after'] if failure == 'changed-input' else None
                        with self.assertRaises(RuntimeError):
                            runtime.record_venv(*args)
                        facts.record_state.assert_not_called()

    def test_runtime_admission_rejects_drift_wrong_store_and_mutating_checks(self):
        with tempfile.TemporaryDirectory(prefix='official-health-') as temporary:
            root = Path(temporary)
            source, store = root/'source', root/'tools'
            store.mkdir()
            facts = store/'facts.json'
            facts.write_text('{"packages":{}}')
            paths = types.SimpleNamespace(repo_root=lambda: source, store_root=lambda: store, facts_path=lambda: facts)
            drift = Mock(return_value={})
            modules = {'pm': types.SimpleNamespace(paths=paths), 'pm.install': types.SimpleNamespace(drift=drift)}
            with patch.dict(sys.modules, modules), patch.object(sys, 'dont_write_bytecode', True), \
                    patch.dict(runtime.os.environ, {'HERMES_DISABLE_LAZY_INSTALLS': '1'}):
                runtime.check_runtime(source, store)
                drift.return_value = {'venv': 'out of sync with uv.lock'}
                with self.assertRaisesRegex(RuntimeError, 'dependency drift'):
                    runtime.check_runtime(source, store)
                paths.store_root = lambda: root/'empty-user-home'
                with self.assertRaisesRegex(RuntimeError, 'unexpected environment'):
                    runtime.check_runtime(source, store)
                paths.store_root = lambda: store
                drift.side_effect = lambda: (facts.write_text('changed'), {})[1]
                with self.assertRaisesRegex(RuntimeError, 'changed dependency facts'):
                    runtime.check_runtime(source, store)


class OfficialSourceExtractionTests(unittest.TestCase):
    def fixture(self, members):
        temporary = tempfile.TemporaryDirectory(prefix='official-source-extract-')
        self.addCleanup(temporary.cleanup)
        directory = Path(temporary.name)
        archive = directory / 'source.zip'
        with zipfile.ZipFile(archive, 'w') as bundle:
            for name, body in members:
                if isinstance(name, str):
                    entry = zipfile.ZipInfo('placeholder')
                    entry.filename = name
                    entry.orig_filename = name
                    name = entry
                bundle.writestr(name, body)
        return archive, directory / 'candidate'

    def test_fixed_commit_only_and_unrelated_website_never_extracted(self):
        archive, output = self.fixture([(f'{ROOT}/hermes.py', 'valid'), (f'{ROOT}/website/bad:name', 'not needed')])
        runtime.extract(archive, output, COMMIT)
        self.assertEqual((output / 'hermes.py').read_text(), 'valid')
        self.assertFalse((output / 'website').exists())

    def test_wrong_root_rejected(self):
        archive, output = self.fixture([('hermes-agent-main/hermes.py', 'wrong')])
        with self.assertRaisesRegex(RuntimeError, 'archive root'):
            runtime.extract(archive, output, COMMIT)

    def test_path_aliases_and_traversal_rejected(self):
        for relative in ['../outside', 'a/./file', 'a//file', 'a\\file', 'c:escape', 'CON.txt', 'LPT¹.txt', 'name.', 'space /file']:
            with self.subTest(path=relative):
                archive, output = self.fixture([(f'{ROOT}/{relative}', 'unsafe')])
                with self.assertRaisesRegex(RuntimeError, 'Unsafe'):
                    runtime.extract(archive, output, COMMIT)

    def test_case_and_unicode_aliases_rejected(self):
        for first, second in [('A/file', 'a/another'), ('caf\u00e9/file', 'cafe\u0301/another'), ('some', 'some/child')]:
            with self.subTest(paths=(first, second)):
                archive, output = self.fixture([(f'{ROOT}/{first}', 'one'), (f'{ROOT}/{second}', 'two')])
                with self.assertRaisesRegex(RuntimeError, 'Ambiguous'):
                    runtime.extract(archive, output, COMMIT)

    def test_duplicate_file_rejected(self):
        archive, output = self.fixture([(f'{ROOT}/duplicate', 'one'), (f'{ROOT}/duplicate', 'two')])
        with self.assertRaisesRegex(RuntimeError, 'Duplicate'):
            runtime.extract(archive, output, COMMIT)

    def test_symlink_rejected(self):
        link = zipfile.ZipInfo(f'{ROOT}/link')
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        archive, output = self.fixture([(link, '../outside')])
        with self.assertRaisesRegex(RuntimeError, 'link/member'):
            runtime.extract(archive, output, COMMIT)

    def test_never_merges_with_existing_directory(self):
        archive, output = self.fixture([(f'{ROOT}/keep', 'replace')])
        output.mkdir()
        (output / 'keep').write_text('existing')
        with self.assertRaisesRegex(RuntimeError, 'destination'):
            runtime.extract(archive, output, COMMIT)
        self.assertEqual((output / 'keep').read_text(), 'existing')


class ManagedWindowsLauncherTests(unittest.TestCase):
    source = Path(__file__).with_name('fixtures').joinpath('hermes-0.22.6-expose-cli.py').read_text(encoding='utf-8')

    def execute(self, *, bundled=False, external=False, create=True, windows=True, config_disabled=False, adapted=True):
        temporary = tempfile.TemporaryDirectory(prefix='official-launcher-ownership-')
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name) / 'source'
        root.mkdir()
        paths = types.ModuleType('pm.paths')
        paths.install_root = lambda: root
        steward = types.ModuleType('hermes_cli.steward')
        steward.read_install_stamp = Mock(return_value={'updateMechanism': 'external' if external else 'source'})
        config = types.ModuleType('hermes_cli.config')
        config.load_config = Mock(return_value={'cli': {'expose_on_path': not config_disabled}})

        def publish(directory, *, create):
            owned = directory / '.hermes' / 'bin'
            owned.mkdir(parents=True)
            (owned / 'hermes.exe').write_bytes(b'fixture launcher')
            return {'ok': True, 'written': ['hermes.exe'], 'create': create}

        windows_dispatch = Mock(side_effect=publish)
        mac_dispatch = Mock(return_value={'ok': True, 'mode': 'sealed-symlinks'})
        scope = {'Path': Path, 'sys': types.SimpleNamespace(platform='win32' if windows else 'darwin'),
                 '_is_windows': lambda: windows, '_is_bundled_payload': lambda _: bundled,
                 '_expose_windows_user_bin': windows_dispatch, '_symlink_sealed_launchers': mac_dispatch}
        source = runtime.managed_windows_launcher_source(self.source) if adapted else self.source
        exec(compile(source, '<official-expose-cli>', 'exec'), scope)
        with patch.dict(sys.modules, {'pm.paths': paths, 'hermes_cli.steward': steward, 'hermes_cli.config': config}):
            result = scope['expose_cli'](root, create=create)
        return root, result, windows_dispatch, mac_dispatch

    def test_upstream_windows_dispatch_reproduces_sealed_tree_write(self):
        root, result, dispatch, _ = self.execute(bundled=True, external=True, adapted=False)
        self.assertTrue(result['ok'])
        dispatch.assert_called_once_with(root, create=True)
        self.assertTrue((root / '.hermes' / 'bin' / 'hermes.exe').is_file())

    def test_bundled_or_external_windows_never_publishes_for_either_create_mode(self):
        for ownership in ['bundled', 'external']:
            for create in [True, False]:
                with self.subTest(ownership=ownership, create=create):
                    root, result, dispatch, _ = self.execute(bundled=ownership == 'bundled', external=ownership == 'external', create=create)
                    self.assertEqual(result, {'ok': True, 'skipped': 'bundle-owns-launchers' if ownership == 'bundled' else 'externally-owned'})
                    dispatch.assert_not_called()
                    self.assertFalse((root / '.hermes').exists())

    def test_unmanaged_windows_keeps_existing_dispatch_and_create_value(self):
        for create in [True, False]:
            with self.subTest(create=create):
                root, result, dispatch, _ = self.execute(create=create)
                dispatch.assert_called_once_with(root, create=create)
                self.assertEqual(result['create'], create)
                self.assertTrue((root / '.hermes' / 'bin' / 'hermes.exe').is_file())

    def test_macos_sealed_symlink_and_disabled_config_order_are_unchanged(self):
        _, result, windows, mac = self.execute(bundled=True, windows=False)
        self.assertEqual(result, {'ok': True, 'mode': 'sealed-symlinks'})
        windows.assert_not_called()
        mac.assert_called_once()
        _, result, windows, mac = self.execute(bundled=True, windows=False, config_disabled=True)
        self.assertEqual(result, {'ok': True, 'skipped': 'config-disabled'})
        windows.assert_not_called()
        mac.assert_not_called()

    def test_guard_is_idempotent_and_unknown_dispatch_fails_closed(self):
        adapted = runtime.managed_windows_launcher_source(self.source)
        self.assertEqual(runtime.managed_windows_launcher_source(adapted), adapted)
        with self.assertRaisesRegex(RuntimeError, 'ownership contract changed'):
            runtime.managed_windows_launcher_source(self.source.replace('_expose_windows_user_bin(root, create=create)', '_new_dispatch(root)'))


if __name__ == '__main__':
    unittest.main()
