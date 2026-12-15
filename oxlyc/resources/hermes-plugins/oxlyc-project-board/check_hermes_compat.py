"""Compatibility command retained for callers of the retired board plugin."""
from pathlib import Path
import runpy


if __name__ == '__main__':
    runner = Path(__file__).resolve().parents[1] / 'oxlyc-project-scope' / 'check_hermes_compat.py'
    runpy.run_path(str(runner), run_name='__main__')
