"""Model postav z Blenderu (E136, obličej a telefon E137): obsah distribuovaného GLB a opakovatelné sestavení.

Kontrola obsahu stačí s čistým Pythonem. Sestavení potřebuje Blender 5.3: proměnná BLENDER (cesta
k programu blender) nebo BLENDER_PYTHON (Python s modulem bpy 5.3.0 z PyPI). Bez nich se přeskočí.
"""

import hashlib
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'tools' / 'blender' / 'postavy.py'
DISTRIBUTED = ROOT / 'public' / 'models' / 'postavy.glb'
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
from glb_kanon import cti_pristup, nacti_glb  # noqa: E402

TELA = ['muz', 'zena', 'hrdina']
VLASY = ['kratke', 'nakratko', 'pesinka', 'dlouhe', 'culik', 'drdol', 'mikado', 'hrdina']
DOPLNKY = ['ksiltovka-muz', 'ksiltovka-zena', 'batoh-muz', 'batoh-zena']
TELEFONY = ['telefon-muz', 'telefon-zena']
SKUPIN = 20  # od E137 i bělmo, duhovka, telefon a displej
KOSTI = 12  # 11 dílů fyzikální postavy a pomocná kost telefonu (E137)


def command(output):
    if os.environ.get('BLENDER'):
        return [os.environ['BLENDER'], '--background', '--factory-startup', '--python', str(SCRIPT), '--', '--glb', output]
    if os.environ.get('BLENDER_PYTHON'):
        return [os.environ['BLENDER_PYTHON'], str(SCRIPT), '--glb', output]
    return None


def site():
    popis, binarni = nacti_glb(DISTRIBUTED)
    vysledek = {}
    for uzel in popis['nodes']:
        cast = popis['meshes'][uzel['mesh']]['primitives'][0]
        atributy = {jmeno: cti_pristup(popis, binarni, index) for jmeno, index in cast['attributes'].items()}
        atributy['indexy'] = cti_pristup(popis, binarni, cast['indices'])
        vysledek[uzel['name']] = atributy
    return vysledek


class CharacterModelTest(unittest.TestCase):
    def test_glb_has_all_pieces_with_groups_parts_and_weights(self):
        model = site()
        self.assertEqual(set(model), set(TELA) | {'vlasy-' + s for s in VLASY} | set(DOPLNKY) | set(TELEFONY))
        for jmeno, sit in model.items():
            self.assertEqual(
                sorted(k for k in sit if k != 'indexy'), ['NORMAL', 'POSITION', 'TEXCOORD_0', 'TEXCOORD_1'], jmeno
            )
            for skupina, dil in sit['TEXCOORD_0']:
                self.assertTrue(skupina == int(skupina) and 0 <= skupina < SKUPIN, jmeno)
                self.assertTrue(dil == int(dil) and 0 <= dil < 11, jmeno)
            for kosti, vaha in sit['TEXCOORD_1']:
                self.assertTrue(kosti == int(kosti) and int(kosti) >> 4 < KOSTI and int(kosti) & 15 < KOSTI, jmeno)
                # pomocnou kost telefonu používá jen telefon
                self.assertEqual(jmeno in TELEFONY, int(kosti) >> 4 == KOSTI - 1, jmeno)
                self.assertTrue(0 <= vaha <= 0.5001, jmeno)

    def test_triangle_budget(self):
        model = site()
        pocet = {jmeno: len(sit['indexy']) // 3 for jmeno, sit in model.items()}
        nejvic_vlasu = max(pocet['vlasy-' + s] for s in VLASY if s != 'hrdina')
        nejvic_doplnku = max(pocet[d] for d in DOPLNKY)
        telefon = max(pocet[t] for t in TELEFONY)
        for telo in ('muz', 'zena'):
            self.assertLessEqual(pocet[telo] + nejvic_vlasu + nejvic_doplnku + telefon, 2400, telo)
        self.assertLessEqual(pocet['hrdina'] + pocet['vlasy-hrdina'], 3500)

    def test_blender_rebuilds_distributed_glb_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as directory:
            outputs = [str(Path(directory) / f'beh-{i}.glb') for i in range(2)]
            if command(outputs[0]) is None:
                self.skipTest('Blender není k dispozici (nastav BLENDER nebo BLENDER_PYTHON)')
            for output in outputs:
                result = subprocess.run(command(output), capture_output=True, text=True, cwd=ROOT)
                self.assertEqual(result.returncode, 0, result.stdout[-2000:] + result.stderr[-2000:])
                self.assertIn('hrdina', result.stdout)
            digests = {hashlib.sha256(Path(output).read_bytes()).hexdigest() for output in outputs}
            self.assertEqual(digests, {hashlib.sha256(DISTRIBUTED.read_bytes()).hexdigest()})


if __name__ == '__main__':
    unittest.main()
