import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import hermes_runtime_compat as compatibility


class RuntimeCompatibilityTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.file = self.root / compatibility.RELATIVE_FILE
        self.file.parent.mkdir()
        self.original = b"# isolated source fixture\n" + compatibility.BEFORE + b"\n"
        self.file.write_bytes(self.original)
        self.catalog = self.root / compatibility.CATALOG_FILE
        self.catalog.parent.mkdir()
        self.catalog_original = b'\n\n'.join(before for before, _ in compatibility.CATALOG_EDITS)
        self.catalog.write_bytes(self.catalog_original)
        catalog_patcher = patch.object(compatibility, 'CATALOG_SHA256', hashlib.sha256(self.catalog_original).hexdigest())
        catalog_patcher.start()
        self.addCleanup(catalog_patcher.stop)
        self.providers = self.root / compatibility.REGISTRY_FILE
        self.providers.parent.mkdir()
        self.providers.write_bytes(compatibility.REGISTRY_BEFORE)
        providers_patcher = patch.object(compatibility, 'REGISTRY_SHA256', hashlib.sha256(compatibility.REGISTRY_BEFORE).hexdigest())
        providers_patcher.start()
        self.addCleanup(providers_patcher.stop)
        self.terminal = self.root / compatibility.TERMINAL_FILE
        self.terminal.parent.mkdir(parents=True)
        self.terminal_original = b'\n\n'.join(before for before, _ in compatibility.TERMINAL_EDITS)
        self.terminal.write_bytes(self.terminal_original)
        terminal_patcher = patch.object(compatibility, 'TERMINAL_SHA256', hashlib.sha256(self.terminal_original).hexdigest())
        terminal_patcher.start()
        self.addCleanup(terminal_patcher.stop)
        (self.root / 'install-stamp.json').write_text(json.dumps({'commit': compatibility.RELEASE}))
        patcher = patch.object(compatibility, 'ORIGINAL_SHA256', hashlib.sha256(self.original).hexdigest())
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_repair_is_idempotent_and_records_both_hashes(self):
        first = compatibility.apply_source_compatibility(self.root)
        contents = self.file.read_bytes()
        self.assertEqual(compatibility.apply_source_compatibility(self.root), first)
        self.assertEqual(self.file.read_bytes(), contents)
        self.assertIn(compatibility.AFTER, contents)
        self.assertEqual(first[0]['sha256'], hashlib.sha256(contents).hexdigest())
        self.assertIn(compatibility.TERMINAL_FILE, [entry['file'] for entry in first])
        self.assertEqual(compatibility.apply_source_compatibility(self.root, check_only=True), first)

    def test_readiness_check_never_applies_missing_repairs(self):
        with self.assertRaisesRegex(RuntimeError, 'repairs are missing'):
            compatibility.apply_source_compatibility(self.root, check_only=True)
        self.assertEqual(self.file.read_bytes(), self.original)
        self.assertEqual(self.catalog.read_bytes(), self.catalog_original)

    def test_unknown_second_file_does_not_partially_patch_first_file(self):
        self.catalog.write_bytes(self.catalog_original + b'# unknown\n')
        with self.assertRaisesRegex(RuntimeError, 'hash mismatch'):
            compatibility.apply_source_compatibility(self.root)
        self.assertEqual(self.file.read_bytes(), self.original)

    def test_existing_route_repair_can_receive_catalog_repair(self):
        self.file.write_bytes(self.original.replace(compatibility.BEFORE, compatibility.AFTER))
        compatibility.apply_source_compatibility(self.root)
        self.assertNotEqual(self.catalog.read_bytes(), self.catalog_original)

    def test_unknown_third_file_does_not_modify_either_previous_file(self):
        self.providers.write_bytes(b'# unknown registry implementation')
        with self.assertRaisesRegex(RuntimeError, 'hash mismatch'):
            compatibility.apply_source_compatibility(self.root)
        self.assertEqual(self.file.read_bytes(), self.original)
        self.assertEqual(self.catalog.read_bytes(), self.catalog_original)

    def test_unknown_source_is_rejected_without_changes(self):
        unknown = self.original + b'# unexpected upstream change\n'
        self.file.write_bytes(unknown)
        with self.assertRaisesRegex(RuntimeError, 'hash mismatch'):
            compatibility.apply_source_compatibility(self.root)
        self.assertEqual(self.file.read_bytes(), unknown)
        self.assertFalse((self.root / '.oxlyc-compatibility.json').exists())

    def test_unknown_terminal_file_does_not_modify_previous_files(self):
        self.terminal.write_bytes(self.terminal_original + b'# unknown\n')
        with self.assertRaisesRegex(RuntimeError, 'hash mismatch'):
            compatibility.apply_source_compatibility(self.root)
        self.assertEqual(self.file.read_bytes(), self.original)
        self.assertEqual(self.catalog.read_bytes(), self.catalog_original)
        self.assertEqual(self.providers.read_bytes(), compatibility.REGISTRY_BEFORE)

    def test_different_release_is_never_patched(self):
        (self.root / 'install-stamp.json').write_text(json.dumps({'commit': 'a' * 40}))
        self.assertEqual(compatibility.apply_source_compatibility(self.root), [])
        self.assertEqual(self.file.read_bytes(), self.original)

    def test_wheel_seed_only_applies_to_known_managed_sources(self):
        for release in compatibility.WHEEL_RELEASES:
            with self.subTest(release=release):
                source = self.root / 'hermes-agent-sources' / release
                packages = source / compatibility.WHEEL_FILE
                packages.parent.mkdir(parents=True)
                original = b'def apply():\n    if True:\n' + compatibility.WHEEL_BEFORE + b'\n'
                packages.write_bytes(original)
                stamp = source / 'install-stamp.json'
                stamp.write_text(json.dumps({'commit': release, 'source': 'external'}))
                self.assertEqual(compatibility.apply_source_compatibility(source), [])
                stamp.write_text(json.dumps({'commit': release, 'source': 'oxlyc-release'}))
                with patch.object(compatibility, 'WHEEL_HASH', hashlib.sha256(original).hexdigest()):
                    with self.assertRaisesRegex(RuntimeError, 'repairs are missing'):
                        compatibility.apply_source_compatibility(source, check_only=True)
                    self.assertEqual(packages.read_bytes(), original)
                    first = compatibility.apply_source_compatibility(source)
                    compile(packages.read_bytes(), str(packages), 'exec')
                    self.assertEqual(first[0]['id'], 'windows-plugin-wheel-cache')
                    self.assertEqual(compatibility.apply_source_compatibility(source), first)
                    self.assertEqual(compatibility.apply_source_compatibility(source, check_only=True), first)
                    modified = packages.read_bytes() + b'# changed upstream\n'
                    packages.write_bytes(modified)
                    with self.assertRaisesRegex(RuntimeError, 'hash mismatch'):
                        compatibility.apply_source_compatibility(source)
                    self.assertEqual(packages.read_bytes(), modified)


if __name__ == '__main__':
    unittest.main()
