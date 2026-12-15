"""Exercise the actual managed Hermes project and crew hooks in disposable profiles."""
import os
from pathlib import Path
import sys
import tempfile
import unittest


def main(source):
    source = Path(source).resolve(strict=True)
    if not (source / 'hermes_cli/plugins.py').is_file():
        raise ValueError('Expected the managed Hermes source directory: ' + str(source))
    # The isolated plugin-host subprocess imports from the same checkout as
    # the test runner. Never create bytecode or a default home in the installation.
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(source))
    os.environ['PYTHONPATH'] = str(source)
    os.environ['PYTHONDONTWRITEBYTECODE'] = '1'
    os.environ['PYTHONUTF8'] = '1'
    for key in list(os.environ):
        if key.startswith('HERMES_'):
            del os.environ[key]
    with tempfile.TemporaryDirectory(prefix='oxlyc-native-hermes-') as home:
        os.environ['HERMES_HOME'] = home
        tests = unittest.defaultTestLoader.discover(str(Path(__file__).resolve().parent), pattern='test_*.py')
        if not tests.countTestCases():
            raise RuntimeError('No project-scope compatibility tests found')
        result = unittest.TextTestRunner(stream=sys.stdout, verbosity=2).run(tests)
        return 0 if result.wasSuccessful() else 1


if __name__ == '__main__':
    sys.exit(main(sys.argv[1]))
