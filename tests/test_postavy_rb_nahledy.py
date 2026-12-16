"""Testy náhledů profesí pro autora (E145, krok 5): rozložení, dvojice stěn, palety pošťáka a hotové obrázky."""

import shutil
import subprocess
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))

from postavy_rb import nahledy  # noqa: E402

DOCS = ROOT / 'docs' / 'E145'


class RozlozeniTest(unittest.TestCase):
    def test_dvojice_sten_zady_k_sobe_jdou_do_vlastni_site(self):
        P = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]], dtype=float)
        troj = np.array([[0, 1, 2], [2, 1, 0], [1, 3, 2], [0, 2, 1]])
        uv = np.arange(4 * 6, dtype=float).reshape(4, 3, 2)
        barvy = np.arange(4 * 3, dtype=float).reshape(4, 3)
        site = nahledy.bez_dvojic({'P': P, 'troj': troj, 'uv': uv, 'barvy': barvy})
        self.assertEqual(len(site), 3)  # trojice stejných vrcholů dá tři sítě
        self.assertEqual(sum(len(s['troj']) for s in site), 4)
        for s in site:
            self.assertEqual(len(np.unique(np.sort(s['troj'], axis=1), axis=0)), len(s['troj']))
            for t, u, b in zip(s['troj'], s['uv'], s['barvy']):
                i = int(np.where((troj == t).all(axis=1))[0][0])
                np.testing.assert_array_equal(u, uv[i])
                np.testing.assert_array_equal(b, barvy[i])
        jedina = {'P': P, 'troj': troj[2:3]}
        self.assertIs(nahledy.bez_dvojic(jedina)[0], jedina)

    def test_obraz_ma_delsi_stranu_1600_px_a_radky_pod_sebou(self):
        postava = [{'P': np.array([[0.0, 0.0, 0.0], [0.1, 1.9, 0.0], [0.0, 1.0, 0.1]]), 'troj': np.array([[0, 1, 2]])}]
        o = nahledy.obraz('x.jpg', [[postava] * 5, [postava] * 5, [postava] * 5])
        self.assertEqual(max(o['rozmer']), nahledy.SIRKA_PX)
        self.assertLess(o['rozmer'][0], o['rozmer'][1])  # tři řádky: na výšku
        self.assertAlmostEqual(o['meritko'], 3 * nahledy.VYSKA_RADKU)
        ys = sorted({round(float(s['P'][0, 1]), 6) for s in o['site']})
        self.assertEqual(ys, sorted(round(-r * nahledy.VYSKA_RADKU, 6) for r in range(3)))
        xs = sorted({round(float(s['P'][0, 0]), 6) for s in o['site']})
        self.assertEqual(len(xs), 5)
        self.assertAlmostEqual(xs[0], -2 * nahledy.ROZESTUP)
        # kamera míří doprostřed: první řádek 0–1,9 m, poslední o dva řádky níž
        self.assertAlmostEqual(o['vyska'], 0.95 - nahledy.VYSKA_RADKU)

    def test_radek_ma_tri_pohledy_l0_a_potom_l1_a_l2(self):
        self.assertEqual(nahledy.RADEK, (('L0', 0), ('L0', 90), ('L0', 180), ('L1', 0), ('L2', 0)))
        vsechny = [p for _, postavy in nahledy.SKUPINY_PROFESI for p in postavy]
        self.assertEqual(sorted(vsechny), sorted(['policista1', 'policista2', 'policistka', 'delnik1', 'delnik2',
                                                  'delnik3', 'delnik4', 'delnice', 'ridic', 'ridicka']))


@unittest.skipUnless(shutil.which('node'), 'Node.js není k dispozici.')
class PaletyPostyTest(unittest.TestCase):
    def test_palety_z_modelu(self):
        data = nahledy.palety_posty()
        self.assertEqual(len(data['posta']), 24)
        typy = {}
        for v, zaznam in enumerate(data['posta']):
            p, look = zaznam['podoba'], zaznam['look']
            self.assertEqual(p['variant'], v)
            self.assertEqual(look['role'], 'posta')
            self.assertEqual(p['doplnek'], f'brasna-{p["pohlavi"]}')
            self.assertEqual(len(look['palette']), len(data['slots']))
            typy.setdefault(p['typ'], []).append(v)
        self.assertEqual(sorted(typy), [f'{s}{i}' for s in 'MZ' for i in range(1, 7)])
        # varianty 0–11 v náhledu ukážou každý typ právě jednou
        self.assertEqual(sorted(data['posta'][v]['podoba']['typ'] for v in range(nahledy.POSTA_TYPY)), sorted(typy))


class HotoveNahledyTest(unittest.TestCase):
    def test_nahledy_v_dokumentaci(self):
        soubory = sorted(DOCS.glob('nahledy-*.jpg'))
        if not soubory:
            self.skipTest('Náhledy ještě nejsou vykreslené (python3 -I tools/postavy_rb/nahledy.py).')
        from PIL import Image
        cekane = {s for s, _ in nahledy.SKUPINY_PROFESI} | {'nahledy-posta.jpg', 'nahledy-posta-typy.jpg'}
        self.assertEqual({s.name for s in soubory}, cekane)
        for s in soubory:
            self.assertLessEqual(s.stat().st_size, 300_000, s.name)
            with Image.open(s) as obr:
                self.assertEqual(obr.format, 'JPEG')
                self.assertLessEqual(max(obr.size), 1600, s.name)


class PrikazovaRadkaTest(unittest.TestCase):
    def test_napoveda(self):
        vysledek = subprocess.run([sys.executable, '-I', str(ROOT / 'tools' / 'postavy_rb' / 'nahledy.py'), '--help'],
                                  capture_output=True, text=True, cwd=ROOT)
        self.assertEqual(vysledek.returncode, 0, vysledek.stderr)
        self.assertIn('--bpy-python', vysledek.stdout)


if __name__ == '__main__':
    unittest.main()
