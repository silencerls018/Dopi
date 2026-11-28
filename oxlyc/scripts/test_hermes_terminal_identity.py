"""Exercise the real pinned terminal resolver without accounts or model calls.

Run with the managed Python and HERMES_COMPAT_TEST_SOURCE pointing to its source.
"""
import importlib
import os
from pathlib import Path
import shutil
import sys
import tempfile
import unittest
from unittest.mock import patch


@unittest.skipUnless(os.environ.get('HERMES_COMPAT_TEST_SOURCE'), 'requires pinned Hermes source')
class TerminalIdentityTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='hermes-terminal-identity-')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.managed = self.root / 'managed cli'
        self.foreign = self.root / 'foreign cli'
        executable = 'hermes.exe' if os.name == 'nt' else 'hermes'
        for directory in (self.managed, self.foreign):
            directory.mkdir()
            (directory / executable).touch(mode=0o755)
        self.executable = self.managed / executable
        self.stale_path = os.pathsep.join([str(self.foreign), str(self.managed)])
        environment = patch.dict(os.environ, {
            'HERMES_HOME': str(self.root / 'profile'),
            'HERMES_BIN': str(self.executable),
            'PATH': self.stale_path,
        })
        environment.start()
        self.addCleanup(environment.stop)
        source_path = patch.object(sys, 'path', [os.environ['HERMES_COMPAT_TEST_SOURCE'], *sys.path])
        source_path.start()
        self.addCleanup(source_path.stop)
        self.local = importlib.import_module('tools.environments.local')
        cache = patch.object(self.local, '_HERMES_BIN_DIR', self.local._SENTINEL)
        cache.start()
        self.addCleanup(cache.stop)

    def test_managed_cli_wins_over_foreign_path_and_old_shell_snapshot(self):
        self.assertEqual(self.local._resolve_hermes_bin_dir(), str(self.managed))
        child_env = self.local._make_run_env({'PATH': self.stale_path})
        background_env = self.local._terminal_env(
            self.local._sanitize_subprocess_env(dict(os.environ)))
        for name, env in [('foreground', child_env), ('background', background_env)]:
            with self.subTest(surface=name):
                path_key = self.local._path_env_key(env)
                self.assertEqual(Path(shutil.which('hermes', path=env[path_key])), self.executable)
                self.assertEqual(env['HERMES_HOME'], str(self.root / 'profile'))
        self.assertEqual(os.environ['PATH'], self.stale_path)

    def test_invalid_managed_cli_cannot_fall_back_to_foreign_install(self):
        for invalid in ('hermes', str(self.root / 'missing' / self.executable.name)):
            with self.subTest(executable=invalid), patch.dict(os.environ, {'HERMES_BIN': invalid}):
                with self.assertRaisesRegex(RuntimeError, 'Managed Hermes executable'):
                    self.local._resolve_hermes_bin_dir()


if __name__ == '__main__':
    unittest.main()
