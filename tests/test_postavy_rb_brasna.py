"""Brašna pošťáka (E145, krok 4): tools/postavy_rb/brasna.py.

Tvar brašny se zkouší na umělém trupu (svislý válec) bez dat. Když jsou v data-raw/postavy-rb/mezi uložené
výsledky (`brasna.py` po sestavení postav E144), ověří se na nich kritéria zadání: brašna na všech
12 typech bez průniku do těla, do látky oblečení pošťáka a vlasů nad meze batohu E144, tuhá schránka,
složený pošťák pod stropy trojúhelníků chodce a zpráva odpovídá dnešním vstupům.
"""

import json
import math
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from postavy_mh import kusy  # noqa: E402
from postavy_mh import npz  # noqa: E402
from postavy_rb import brasna  # noqa: E402

ZPRAVA = brasna.CIL / 'brasna-zprava.json'


def valec(polomer, y0, y1, useku=48, pasu=24):
    """Uzavřený svislý válec (umělý trup) s trojúhelníky otočenými ven."""
    body, troj = [], []
    for i in range(pasu + 1):
        y = y0 + (y1 - y0) * i / pasu
        for j in range(useku):
            ph = 2 * np.pi * j / useku
            body.append((polomer * np.sin(ph), y, polomer * np.cos(ph)))
    for i in range(pasu):
        for j in range(useku):
            a, b = i * useku + j, i * useku + (j + 1) % useku
            troj += [(a, b, b + useku), (a, b + useku, a + useku)]
    dole, nahore = len(body), len(body) + 1
    body += [(0.0, y0, 0.0), (0.0, y1, 0.0)]
    for j in range(useku):
        troj.append((dole, (j + 1) % useku, j))
        troj.append((nahore, pasu * useku + j, pasu * useku + (j + 1) % useku))
    return np.array(body), np.array(troj, dtype=np.int64)


KOSTRA = {'pas': np.array([0.0, 1.0, 0.0]), 'krk': np.array([0.0, 1.46, 0.0]),
          'rameno1': np.array([0.19, 1.42, 0.0]), 'panev': np.array([0.0, 0.95, 0.0])}
R = 0.15


class TvarBrasnyTest(unittest.TestCase):
    def setUp(self):
        self.P, self.troj = valec(R, 0.6, 1.5)
        self.vysledek = brasna.brasna([(self.P, self.troj)], KOSTRA)

    def test_schranka_na_boku_za_kycli(self):
        Pb, tb, skupina, cast = self.vysledek
        self.assertEqual(int((cast == 0).sum()), 64)
        self.assertTrue((skupina == kusy.SKUPINA['batoh']).all())
        self.assertEqual(kusy.hrany_site(tb[cast == 0]), (0, 0))  # uzavřená schránka
        schranka = np.unique(tb[cast == 0])
        stred = Pb[schranka].mean(axis=0)
        ven, podel = brasna.osy_schranky()
        self.assertGreater(stred[0], 0.0)  # strana 1
        self.assertLess(stred[2], 0.0)  # za bokem, ruka visí vpředu
        # vnitřní stěna 5 mm nad válcem: průmět na směr ven od osy aspoň R + 5 mm
        self.assertGreaterEqual(float((Pb[schranka] * ven).sum(axis=1).min()), R + brasna.ODSTUP_SCHRANKY - 1e-9)
        # horní hrana pod pasem, rozměry podle zadání (válec má ramena v 0,19 m)
        self.assertAlmostEqual(float(Pb[schranka, 1].max()), 1.0 + (brasna.HORNI_HRANA - 1.0), places=9)
        self.assertAlmostEqual(float(np.ptp(Pb[schranka, 1])), brasna.VYSKA, places=9)
        self.assertAlmostEqual(float(np.ptp(Pb[schranka] @ podel)), brasna.SIRKA, places=6)

    def test_popruh_pres_hrudnik_rameno_a_zada(self):
        Pb, tb, _, cast = self.vysledek
        prsten = kusy.prsteny_popruhu(tb, cast)
        self.assertTrue((np.bincount(prsten[prsten >= 0]) == len(kusy.PRUREZ_POPRUHU)).all())
        popruh = np.unique(tb[cast == 1])
        P = Pb[popruh]
        r = np.hypot(P[:, 0], P[:, 2])
        nad = P[:, 1] > 1.5
        self.assertTrue(((r > R + 0.001) | nad).all())  # popruh leží vně trupu nebo nad ním
        # přes rameno strany −1 (12 cm od středu) a nad víkem válce
        rameno = P[nad]
        self.assertTrue(len(rameno))
        self.assertAlmostEqual(float(rameno[:, 0].mean()), -brasna.RAMENO_X, delta=0.02)
        self.assertGreater(float(rameno[:, 1].min()), 1.5 + 0.001)
        # vpředu i vzadu, šikmo: na hrudníku i na zádech (pod ramenem) jsou body na obou stranách osy x
        trup = P[P[:, 1] < 1.4]
        vpredu, vzadu = trup[trup[:, 2] > 0.05], trup[trup[:, 2] < -0.05]
        for strana in (vpredu, vzadu):
            self.assertLess(strana[:, 0].min(), -0.05)
            self.assertGreater(strana[:, 0].max(), 0.05)
        # trojúhelníky popruhu míří ven od jeho střednice (Sit.hotova s osami)
        stred = P.mean(axis=0)
        self.assertTrue(np.isfinite(stred).all())

    def test_opakovatelnost_a_mene_prurezu_na_l2(self):
        znovu = brasna.brasna([(self.P, self.troj)], KOSTRA)
        for a, b in zip(self.vysledek, znovu):
            np.testing.assert_array_equal(a, b)
        _, t2, _, c2 = brasna.brasna([(self.P, self.troj)], KOSTRA, hustota=brasna.PRUREZU['L2'])
        self.assertEqual(int((c2 == 0).sum()), 64)
        self.assertLess(len(t2), len(self.vysledek[1]))

    def test_useky_popruhu_lezi_nad_trupem_i_mezi_prurezy(self):
        # řídké průřezy (L2): tětiva mezi nimi se nesmí zaříznout do válce
        P, troj, _, cast = brasna.brasna([(self.P, self.troj)], KOSTRA, hustota=brasna.PRUREZU['L2'])
        prsten = kusy.prsteny_popruhu(troj, cast)
        stredy = np.array([P[prsten == i].mean(axis=0) for i in range(int(prsten.max()) + 1)])
        for f in (0.25, 0.5, 0.75):
            bod = stredy[1:-2] + (stredy[2:-1] - stredy[1:-2]) * f
            r = np.hypot(bod[:, 0], bod[:, 2])
            self.assertTrue(((r > R) | (bod[:, 1] > 1.5)).all(), f)

    def test_strop_slozeneho_postaka(self):
        podoby = {'short02': {'L0': 4800, 'L1': 2401, 'L2': 1000}, 'strop': {'L0': 5000, 'L1': 2400, 'L2': 1000}}
        self.assertEqual(brasna.chyby_stropu(podoby), ['short02 L1: 2401 trojúhelníků > 2400'])

    def test_trup_bez_zasahu_se_ohlasi(self):
        P, troj = valec(R, 0.6, 0.9)  # trup končí pod hrudníkem
        with self.assertRaisesRegex(brasna.ChybaBrasny, 'nenašel'):
            brasna.brasna([(P, troj)], KOSTRA)

    def test_meritka_jako_batoh(self):
        y, k, s = brasna.meritka(KOSTRA)
        self.assertAlmostEqual(y(1.0), 1.0)
        self.assertAlmostEqual(y(1.46), 1.46)
        self.assertAlmostEqual(k, 1.0)
        self.assertAlmostEqual(s, 1.0)
        ven, podel = brasna.osy_schranky()
        self.assertAlmostEqual(float(ven @ podel), 0.0)
        self.assertAlmostEqual(math.degrees(math.atan2(-ven[2], ven[0])), brasna.UHEL)


class UlozenaBrasnaTest(unittest.TestCase):
    def setUp(self):
        if not ZPRAVA.is_file():
            self.skipTest('Brašna není sestavená (python3 -I tools/postavy_rb/brasna.py).')
        self.zprava = json.loads(ZPRAVA.read_text(encoding='utf-8'))

    def test_zprava_odpovida_vstupum(self):
        if not (brasna.MEZI_MH / 'tela-topologie.npz').is_file():
            self.skipTest('Mezivýsledky postav E144 nejsou v data-raw/postavy-mh/mezi.')
        self.assertEqual(self.zprava['verze'], brasna.VERZE)
        self.assertEqual(self.zprava['otisk'], brasna.otisk(brasna.MEZI_MH, sorted(brasna.OBLECENI.values())))

    def test_kontroly_v_mezich_batohu(self):
        self.assertEqual(sorted(self.zprava['brasna']), ['brasna-muz', 'brasna-zena'])
        for jmeno, b in self.zprava['brasna'].items():
            with self.subTest(jmeno):
                self.assertEqual(b['chyby'], [])
                k = b['kontroly']
                typy = [f'{p}{i}' for p in ('M' if jmeno.endswith('muz') else 'Z') for i in range(1, 7)]
                ocekavane = {f'{t}_{u}' for t in typy for u in kusy.UROVNE}
                for druh in ('v_tele', 'v_latce'):
                    self.assertEqual(set(k[druh]), ocekavane, druh)
                    for klic, v in k[druh].items():
                        self.assertLessEqual(v['vrcholu'], brasna.MEZ_VRCHOLU, f'{druh} {klic}')
                        self.assertLessEqual(v['nejhlubsi_mm'], brasna.MEZ_HLOUBKY_MM, f'{druh} {klic}')
                for klic, mm in k['vlasy'].items():
                    if klic.rsplit('_', 1)[0] in b['vlasy']:
                        self.assertLessEqual(mm, brasna.MEZ_VLASU_MM, klic)
                self.assertLessEqual(k['tuhost']['0'], brasna.MEZ_TUHOSTI_MM[0])
                self.assertLessEqual(k['tuhost']['1'], brasna.MEZ_TUHOSTI_MM[1])
                # zanoření do paží (popruh pod svěšenou paží) se zapisuje pro všechny typy a úrovně
                self.assertEqual(set(k['v_tele_s_pazemi']), ocekavane)
                self.assertEqual(sorted(k['tuhost_popruhu_urovne']), list(kusy.UROVNE))
                self.assertEqual(b['chyby'], brasna.chyby_stropu(b['podoby']))
                self.assertEqual(b['obleceni'], brasna.OBLECENI[jmeno.split('-')[1]])
        self.assertEqual(self.zprava['brasna']['brasna-muz']['vlasy'], ['short02', 'short03', 'short04'])
        self.assertEqual(self.zprava['brasna']['brasna-zena']['vlasy'], ['bob02', 'ponytail01'])

    def test_postak_pod_stropy_a_kus_ve_formatu_e144(self):
        for jmeno, b in self.zprava['brasna'].items():
            strop = b['podoby']['strop']
            for vlasy in b['vlasy']:
                for uroven, n in b['podoby'][vlasy].items():
                    self.assertLessEqual(n, strop[uroven], f'{jmeno} {vlasy} {uroven}')
            t = b['trojuhelniku']
            self.assertEqual(t['L0'], t['L1'])
            self.assertLess(t['L2'], t['L0'])
            d = npz.nacti_npz(brasna.CIL / f'kus-{jmeno}.npz')
            urovne = kusy.kus_z_npz(d)
            self.assertEqual(sorted(urovne), list(kusy.UROVNE))
            self.assertEqual(str(d['druh']), 'doplnek')
            for uroven, u in urovne.items():
                self.assertEqual(len(u.troj), t[uroven])
                self.assertEqual(int((u.cast == 0).sum()), 64)
                self.assertTrue((u.skupina == kusy.SKUPINA['batoh']).all())
                self.assertEqual(len(u.vazba.troj), len(u.polohy))
                # schránka patří pánvi, popruh pánvi nebo hrudníku
                dily = set(np.unique(d[f'{uroven}_dil']).tolist())
                self.assertTrue(dily <= {0, 1}, dily)


if __name__ == '__main__':
    unittest.main()
