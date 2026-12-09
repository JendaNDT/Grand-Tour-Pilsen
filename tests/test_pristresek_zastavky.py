"""Model přístřešku z Blenderu se dá kdykoli sestavit znovu a dá přesně distribuovaný soubor.

Test potřebuje Blender 5.3: proměnná BLENDER (cesta k programu blender) nebo BLENDER_PYTHON
(Python s modulem bpy 5.3.0 z PyPI). Bez nich se přeskočí, protože Blender není v běžných kontrolách.
"""

import hashlib
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'tools' / 'blender' / 'pristresek_zastavky.py'
DISTRIBUTED = ROOT / 'public' / 'models' / 'street' / 'pristresek-zastavky.glb'


def command(output):
    if os.environ.get('BLENDER'):
        return [os.environ['BLENDER'], '--background', '--factory-startup', '--python', str(SCRIPT), '--', '--glb', output]
    if os.environ.get('BLENDER_PYTHON'):
        return [os.environ['BLENDER_PYTHON'], str(SCRIPT), '--glb', output]
    return None


class ShelterModelTest(unittest.TestCase):
    def test_blender_rebuilds_distributed_glb_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as directory:
            outputs = [str(Path(directory) / f'beh-{i}.glb') for i in range(2)]
            if command(outputs[0]) is None:
                self.skipTest('Blender není k dispozici (nastav BLENDER nebo BLENDER_PYTHON)')
            for output in outputs:
                result = subprocess.run(command(output), capture_output=True, text=True, cwd=ROOT)
                self.assertEqual(result.returncode, 0, result.stdout[-2000:] + result.stderr[-2000:])
                self.assertIn('536 trojúhelníků', result.stdout)
            digests = {hashlib.sha256(Path(output).read_bytes()).hexdigest() for output in outputs}
            self.assertEqual(digests, {hashlib.sha256(DISTRIBUTED.read_bytes()).hexdigest()})


if __name__ == '__main__':
    unittest.main()
