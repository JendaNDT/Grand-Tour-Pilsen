"""Model věže katedrály z Blenderu se dá kdykoli sestavit znovu a dá přesně distribuovaný soubor.

Sestavení potřebuje Blender 5.3: proměnná BLENDER (cesta k programu blender) nebo BLENDER_PYTHON
(Python s modulem bpy 5.3.0 z PyPI). Bez nich se přeskočí, protože Blender není v běžných kontrolách.
Společný zápis GLB (tools/blender/glb_kanon.py) je čistý Python a testuje se vždy.
"""

import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'tools' / 'blender' / 'vez_katedraly.py'
DISTRIBUTED = ROOT / 'public' / 'models' / 'landmarks' / 'vez-katedraly.glb'
SHELTER = ROOT / 'public' / 'models' / 'street' / 'pristresek-zastavky.glb'
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
from glb_kanon import cti_pristup, nacti_glb, prepis_kanonicky  # noqa: E402


def command(output):
    if os.environ.get('BLENDER'):
        return [os.environ['BLENDER'], '--background', '--factory-startup', '--python', str(SCRIPT), '--', '--glb', output]
    if os.environ.get('BLENDER_PYTHON'):
        return [os.environ['BLENDER_PYTHON'], str(SCRIPT), '--glb', output]
    return None


class CathedralTowerModelTest(unittest.TestCase):
    def test_blender_rebuilds_distributed_glb_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as directory:
            outputs = [str(Path(directory) / f'beh-{i}.glb') for i in range(2)]
            if command(outputs[0]) is None:
                self.skipTest('Blender není k dispozici (nastav BLENDER nebo BLENDER_PYTHON)')
            for output in outputs:
                result = subprocess.run(command(output), capture_output=True, text=True, cwd=ROOT)
                self.assertEqual(result.returncode, 0, result.stdout[-2000:] + result.stderr[-2000:])
                self.assertIn('3 dílů, 3688 trojúhelníků', result.stdout)
            digests = {hashlib.sha256(Path(output).read_bytes()).hexdigest() for output in outputs}
            self.assertEqual(digests, {hashlib.sha256(DISTRIBUTED.read_bytes()).hexdigest()})


class CanonicalGlbTest(unittest.TestCase):
    def test_rewrite_keeps_distributed_models_unchanged(self):
        for model in (DISTRIBUTED, SHELTER):
            with tempfile.TemporaryDirectory() as directory:
                copy = Path(directory) / model.name
                shutil.copyfile(model, copy)
                prepis_kanonicky(str(copy))
                self.assertEqual(copy.read_bytes(), model.read_bytes(), model.name)

    def test_tower_has_atlas_coordinates_and_no_normals(self):
        popis, binarni = nacti_glb(str(DISTRIBUTED))
        self.assertEqual([uzel['name'] for uzel in popis['nodes']], ['drik', 'ochoz', 'spice'])
        for sit in popis['meshes']:
            atributy = sit['primitives'][0]['attributes']
            self.assertEqual(sorted(atributy), ['POSITION', 'TEXCOORD_0'])
            for u, v in cti_pristup(popis, binarni, atributy['TEXCOORD_0']):
                self.assertTrue(0 <= u <= 1 and 0 <= v <= 1)


if __name__ == '__main__':
    unittest.main()
