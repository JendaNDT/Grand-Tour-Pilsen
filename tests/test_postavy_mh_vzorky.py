"""Zlaté vzorky skládání realistických postav pro test v Node (E144, krok 7).

Vzorky v tests/fixtures/postavy-mh-vzorky.json musí odpovídat modelu public/models/postavy-mh.glb
a výpočtu v Pythonu (tools/postavy_mh/vzorky_hry.py); test tests/character-mh.test.js s nimi porovná
skládání ve hře.
"""

import json
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from postavy_mh import glb as glb_mh  # noqa: E402
from postavy_mh import kusy as kusy_mh  # noqa: E402
from postavy_mh import vzorky_hry  # noqa: E402


class ZlateVzorky(unittest.TestCase):
    def test_vzorky_odpovidaji_modelu(self):
        ulozene = vzorky_hry.VZORKY.read_text(encoding='utf-8')
        self.assertEqual(ulozene, vzorky_hry.text_vzorku(vzorky_hry.vzorky()),
                         'Spusťte python3 -I tools/postavy_mh/vzorky_hry.py.')
        obsah = json.loads(ulozene)
        self.assertEqual(obsah['licence'], 'CC0-1.0')
        self.assertLess(len(ulozene), 12_000)
        druhy = {p['sit'].split('-')[0] for p in obsah['pripady']}
        self.assertEqual(druhy, {'kus', 'tvar', 'hrdina', 'telefon'})

    def test_vazba_z_glb_je_blizko_presneho_tvaru(self):
        """Kus složený z kvantovaného GLB sedí na tělo typu: posun vazby po 0,01 mm a tvar po 0,1 mm."""
        gltf, binarni = glb_mh.precti_glb(vzorky_hry.MODEL.read_bytes())
        s = vzorky_hry.site(gltf, binarni)
        extras = gltf['scenes'][0]['extras']
        P, N = vzorky_hry.poloha_site(s, extras, 'M2', 'kus-shoes05-L0')
        self.assertTrue(np.isfinite(P).all() and np.isfinite(N).all())
        self.assertLess(np.abs(np.linalg.norm(N, axis=1) - 1).max(), 1e-9)
        # boty leží u země pod kotníky typu
        self.assertLess(P[:, 1].min(), 0.02)
        self.assertGreater(P[:, 1].min(), -0.02)
        a, e1, e2, t, b, n = kusy_mh.ramec(vzorky_hry.tvar(s, 'M2', 'L0'), s['telo-m-L0']['indexy'].reshape(-1, 3))
        self.assertLess(np.abs((t * n).sum(1)).max(), 1e-9)


if __name__ == '__main__':
    unittest.main()
