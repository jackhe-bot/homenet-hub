"""Run isolated helper tests; never connects to live infrastructure."""
from pathlib import Path
import subprocess
import sys
root = Path(__file__).resolve().parents[1]
tests = sorted((root / 'tests').glob('*.test.py')) + [root / 'tests/pve-iso-helper.py']
if not tests:
    raise RuntimeError('No helper tests discovered')
for test in tests:
    print(f'Running {test.name}', flush=True)
    subprocess.run([sys.executable, str(test)], cwd=root, check=True)
