"""Model lodi, presbytáře a kaplí katedrály z Blenderu (E135) se dá kdykoli sestavit znovu a dá přesně
distribuovaný soubor.

Sestavení potřebuje Blender 5.3: proměnná BLENDER (cesta k programu blender) nebo BLENDER_PYTHON
(Python s modulem bpy 5.3.0 z PyPI). Bez nich se přeskočí, protože Blender není v běžných kontrolách.
Kontrola obsahu souboru je čistý Python a běží vždy.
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
SCRIPT = ROOT / 'tools' / 'blender' / 'lod_katedraly.py'
DISTRIBUTED = ROOT / 'public' / 'models' / 'landmarks' / 'lod-katedraly.glb'
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
from glb_kanon import cti_pristup, nacti_glb, prepis_kanonicky  # noqa: E402

# Půdorys a výška, do kterých se model musí vejít: stejné meze kontroluje hra (NAVE_BOUNDS
# v src/world/cathedral-nave.js). s vede podél lodi, t napříč k jihu, h je výška hry.
MEZE = {'s': (-32.35, 31.6), 'h': (-3.2, 51.5), 't': (-14.2, 24.2)}


def command(output):
    if os.environ.get('BLENDER'):
        return [os.environ['BLENDER'], '--background', '--factory-startup', '--python', str(SCRIPT), '--', '--glb', output]
    if os.environ.get('BLENDER_PYTHON'):
        return [os.environ['BLENDER_PYTHON'], str(SCRIPT), '--glb', output]
    return None


class CathedralNaveModelTest(unittest.TestCase):
    def test_blender_rebuilds_distributed_glb_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as directory:
            outputs = [str(Path(directory) / f'beh-{i}.glb') for i in range(2)]
            if command(outputs[0]) is None:
                self.skipTest('Blender není k dispozici (nastav BLENDER nebo BLENDER_PYTHON)')
            for output in outputs:
                result = subprocess.run(command(output), capture_output=True, text=True, cwd=ROOT)
                self.assertEqual(result.returncode, 0, result.stdout[-2000:] + result.stderr[-2000:])
                self.assertIn('4 dílů, 5865 trojúhelníků', result.stdout)
            digests = {hashlib.sha256(Path(output).read_bytes()).hexdigest() for output in outputs}
            self.assertEqual(digests, {hashlib.sha256(DISTRIBUTED.read_bytes()).hexdigest()})

    def test_rewrite_keeps_distributed_model_unchanged(self):
        with tempfile.TemporaryDirectory() as directory:
            copy = Path(directory) / DISTRIBUTED.name
            shutil.copyfile(DISTRIBUTED, copy)
            prepis_kanonicky(str(copy))
            self.assertEqual(copy.read_bytes(), DISTRIBUTED.read_bytes())

    def test_parts_fit_footprint_and_atlas(self):
        popis, binarni = nacti_glb(str(DISTRIBUTED))
        self.assertEqual([uzel['name'] for uzel in popis['nodes']], ['lod', 'presbytar', 'pristavby', 'strechy'])
        trojuhelniky = 0
        for uzel in popis['nodes']:
            self.assertFalse({'translation', 'rotation', 'scale', 'matrix'} & set(uzel), uzel['name'])
        for sit in popis['meshes']:
            primitiv = sit['primitives'][0]
            atributy = primitiv['attributes']
            self.assertEqual(sorted(atributy), ['POSITION', 'TEXCOORD_0'])
            trojuhelniky += popis['accessors'][primitiv['indices']]['count'] // 3
            for s, h, t in cti_pristup(popis, binarni, atributy['POSITION']):
                for hodnota, osa in ((s, 's'), (h, 'h'), (t, 't')):
                    self.assertTrue(MEZE[osa][0] <= hodnota <= MEZE[osa][1], (sit['name'], osa, hodnota))
            for u, v in cti_pristup(popis, binarni, atributy['TEXCOORD_0']):
                self.assertTrue(0 <= u <= 1 and 0 <= v <= 1)
        self.assertEqual(trojuhelniky, 5865)


if __name__ == '__main__':
    unittest.main()
