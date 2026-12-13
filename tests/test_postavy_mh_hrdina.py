"""Hlavní postava z MakeHuman (E144, krok 5): tools/postavy_mh/hrdina.py a podpříkaz `hrdina`
v tools/postavy_mh/sestav.py.

Testy pro CI běží bez stažených dat: ostrovy bundy, košile a kalhot podle tabulky v manifestu, složení
variant, výběr podsítě, viditelnost z pravoúhlých průmětů, posun trička pod bundu, otočení lícem ven
i s UV, mazání těla pod hrubou látkou, barva rukou na obálce a kontrola paprsků, které by trefily tričko
nebo tělo v místě zakrytém bundou.

Testy z dat kontrolují hotový výsledek `sestav.py hrdina` v data-raw/postavy-mh/mezi: ostrovy 15/4/2, varianta
tricko bez košile, 1 392 paprsků zvenku bez trička a těla pod bundou, stropy trojúhelníků a vady z náhledů.
Když výsledek chybí nebo neodpovídá otisku vstupů (`sestav.otisk_sestaveni`), testy se přeskočí. Dvojí sestavení
s Blenderem (bajtová shoda) běží jen s proměnnou prostředí POSTAVY_MH_PLNE=1.
"""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
sys.path.insert(0, str(ROOT / 'tests'))
from postavy_mh import hrdina  # noqa: E402
from postavy_mh import kusy  # noqa: E402
from postavy_mh import npz  # noqa: E402
from postavy_mh import sestav  # noqa: E402
from test_postavy_mh_kusy import (  # noqa: E402
    DUVOD_PLNE, MA_BPY, MANIFEST, MEZI, PLNE, ROZBALENO, SKRIPT, hotove_vysledky, koule, otisky_slozky, valec)


def trubka(polomer, y0, y1, useku=32, pasu=12):
    """Otevřená svislá trubka s trojúhelníky otočenými ven."""
    body, troj = [], []
    for i in range(pasu + 1):
        y = y0 + (y1 - y0) * i / pasu
        for j in range(useku):
            ph = 2 * np.pi * j / useku
            body.append((polomer * np.sin(ph), y, polomer * np.cos(ph)))
    for i in range(pasu):
        for j in range(useku):
            a, b = i * useku + j, i * useku + (j + 1) % useku
            troj += [(a, b + useku, b), (a, a + useku, b + useku)]
    P, troj = np.array(body), np.array(troj, dtype=np.int64)
    n = np.cross(P[troj[:, 1]] - P[troj[:, 0]], P[troj[:, 2]] - P[troj[:, 0]])
    ven = P[troj].mean(axis=1) * [1.0, 0.0, 1.0]
    dovnitr = (n * ven).sum(axis=1) < 0
    troj[dovnitr] = troj[dovnitr][:, ::-1]
    return P, troj


def normaly_ven(P, troj, stred):
    n = np.cross(P[troj[:, 1]] - P[troj[:, 0]], P[troj[:, 2]] - P[troj[:, 0]])
    return (n * (P[troj].mean(axis=1) - stred)).sum(axis=1) > 0


class TabulkaASlozeni(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.polozky = kusy.polozky_z_manifestu(json.loads(MANIFEST.read_text(encoding='utf-8')))

    def test_ostrovy_bundy_kosile_a_kalhot(self):
        polozka = self.polozky['casualsuit05']
        pocty = {k: hrdina.pocet_ostrovu(polozka, hrdina.KUSY[k][2]) for k in ('bunda', 'kosile', 'dziny05')}
        self.assertEqual(pocty, {'bunda': 15, 'kosile': 4, 'dziny05': 2})
        self.assertEqual(len(polozka.ostrovy), 21)
        # tričko i džíny z casualsuit06 (vrsek přejmenovaný na tricko, aby šel obarvit zvlášť od bundy)
        self.assertEqual(hrdina.KUSY['tricko'][3], {'vrsek': 'tricko'})
        self.assertEqual(hrdina.pocet_ostrovu(self.polozky['casualsuit06'], hrdina.KUSY['dziny'][2]), 2)

    def test_varianty(self):
        self.assertEqual(hrdina.VARIANTY[0], 'tricko')  # výchozí
        tricko, kosile = hrdina.SLOZENI['tricko'], hrdina.SLOZENI['kosile']
        self.assertNotIn('kosile', tricko)
        self.assertNotIn('dziny05', tricko)
        self.assertIn('kosile', kosile)
        for slozeni in (tricko, kosile):
            self.assertEqual(slozeni[0], 'bunda')
            for k in ('boty', 'vlasy', 'oci'):
                self.assertIn(k, slozeni)
        self.assertNotIn('tricko', hrdina.KUSY['bunda'][2])
        self.assertNotIn('kalhoty', hrdina.KUSY['bunda'][2])

    def test_cil_kosile(self):
        # cíl 430 dával oblečení L0 varianty kosile 2 209 > 2 200 (bunda 1 149 + košile 388 + džíny 672)
        self.assertLessEqual(hrdina.CILE['kosile']['L0'], 410)


class Geometrie(unittest.TestCase):
    def test_vyber_trojuhelniku(self):
        troj = np.array([[0, 1, 2], [2, 3, 4], [4, 5, 0]])
        pouzite, t = hrdina.vyber_trojuhelniku(troj, np.array([False, True, True]))
        self.assertEqual(pouzite.tolist(), [0, 2, 3, 4, 5])
        self.assertEqual(t.tolist(), [[1, 2, 3], [3, 4, 0]])

    def test_rozsir(self):
        troj = np.array([[0, 1, 2], [2, 3, 4], [4, 5, 6], [7, 8, 9]])
        maska = np.array([True, False, False, False])
        self.assertEqual(hrdina.rozsir(troj, maska, 1).tolist(), [True, True, False, False])
        self.assertEqual(hrdina.rozsir(troj, maska, 2).tolist(), [True, True, True, False])

    def test_smery_pohledu(self):
        smery = hrdina.smery_pohledu()
        self.assertEqual(len(smery), 88)  # 40 vodorovných + 2 × 24 shora
        self.assertEqual(len(kusy.paprsky_zvenku()[0]), 1392)
        self.assertTrue(np.allclose(np.linalg.norm(smery, axis=1), 1.0))

    def test_viditelne(self):
        vnitrni = koule(0.1, useku=16, pasu=10)
        vnejsi = koule(0.2, useku=24, pasu=14)
        smery = hrdina.smery_pohledu()
        vid_v, vid_n = hrdina.viditelne([vnitrni, vnejsi], smery, 0.004)
        self.assertFalse(vid_v.any())
        self.assertGreater(vid_n.mean(), 0.9)
        # otvor ve vnější kouli nahoře: vnitřní koule je vidět jen shora
        P, troj = vnejsi
        bez_vicka = troj[P[troj].mean(axis=1)[:, 1] < 0.15]
        vid_v, _ = hrdina.viditelne([vnitrni, (P, bez_vicka)], smery, 0.004)
        self.assertTrue(vid_v.any())
        self.assertGreater(vnitrni[0][vnitrni[1][vid_v]].mean(axis=1)[:, 1].min(), 0.0)

    def test_posun_pod_bundu(self):
        telo = valec(0.10, 0.0, 1.0, useku=48, pasu=10)
        bunda = trubka(0.15, 0.2, 0.8, useku=64, pasu=12)
        uhly = np.linspace(0, 2 * np.pi, 8, endpoint=False)
        kruh = np.stack([np.sin(uhly), np.full(8, 0.5), np.cos(uhly)], axis=1)
        polomery = (0.16, 0.149, 0.12, 0.25)  # vně, 1 mm pod bundou, hluboko, daleko vně (mimo dosah)
        P = np.vstack([kruh * [r, 1.0, r] for r in polomery])
        P2, n = hrdina.posun_pod_bundu(P, *bunda, *telo)
        r = np.hypot(P2[:, 0], P2[:, 2]).reshape(4, 8)
        self.assertEqual(n, 16)
        self.assertTrue(np.all(np.abs(r[0] - 0.148) < 0.0015))
        self.assertTrue(np.all(np.abs(r[1] - 0.147) < 0.0015))
        self.assertTrue(np.allclose(r[2], 0.12))
        self.assertTrue(np.allclose(r[3], 0.25))

    def test_otoc_ven_otoci_i_uv(self):
        P, troj = koule(0.2, useku=24, pasu=12)
        telo = koule(0.1, useku=16, pasu=8)
        uv = np.random.default_rng(1).random((len(troj), 3, 2))
        obracene = np.arange(len(troj)) % 3 == 0
        t2 = np.where(obracene[:, None], troj[:, ::-1], troj)
        uv2 = np.where(obracene[:, None, None], uv[:, ::-1], uv)
        sit = hrdina.Sit(P, t2, uv2, np.zeros(len(troj), dtype=np.int64), np.zeros((len(P), 53)))
        self.assertEqual(hrdina.otoc_ven(sit, *telo), int(obracene.sum()))
        self.assertTrue(normaly_ven(P, sit.troj, 0.0).all())
        self.assertTrue(np.array_equal(sit.troj, troj))
        self.assertTrue(np.array_equal(sit.uv_rohy, uv))  # UV rohů jdou s vrcholy

    def test_telo_pod_latkou(self):
        P, troj = valec(0.10, 0.0, 1.0, useku=24, pasu=20)
        latka = trubka(0.105, 0.3, 0.7, useku=40, pasu=16)
        y = P[troj].mean(axis=1)[:, 1]
        bok = np.arange(len(troj)) < 2 * 20 * 24
        vse = np.ones(len(troj), dtype=bool)
        pod = hrdina.telo_pod_latkou(P, troj, vse, *latka)
        self.assertTrue(pod[bok & (y > 0.33) & (y < 0.67)].all())
        self.assertFalse(pod[(y < 0.27) | (y > 0.73)].any())
        self.assertFalse(hrdina.telo_pod_latkou(P, troj, ~vse, *latka).any())
        # látka 4 cm nad tělem je mimo SKRYT_HLOUBKA: tělo se nesmaže
        self.assertFalse(hrdina.telo_pod_latkou(P, troj, vse, *trubka(0.14, 0.3, 0.7)).any())

    def test_vaha_ruky(self):
        jmena = ['pelvis', 'hand_l', 'index_01_l', 'thumb_02_r', 'thigh_l']
        W = np.array([[0.2, 0.3, 0.1, 0.0, 0.4], [0.0, 0.0, 0.5, 0.5, 0.0]])
        self.assertTrue(np.allclose(hrdina.vaha_ruky(W, jmena), [0.4, 1.0]))


class ProsvitaniPodBundou(unittest.TestCase):
    """Paprsky zvenku nesmí jako první trefit tričko nebo tělo v místě, které zakrývá bunda."""

    def scena(self, polomer_tricka):
        return {'telo': valec(0.10, 0.0, 1.0, useku=32, pasu=10),
                'tricko': trubka(polomer_tricka, 0.15, 0.85, useku=32, pasu=10),
                'bunda': trubka(0.15, 0.3, 0.7, useku=64, pasu=12)}

    def paprsky(self):
        y = np.linspace(0.1, 0.9, 17)
        az = np.linspace(0, 2 * np.pi, 24, endpoint=False)
        d = np.stack([-np.sin(az), np.zeros_like(az), -np.cos(az)], axis=1)
        pocatky = (np.array([[0.0, v, 0.0] for v in y])[:, None, :] - d[None] * 2.0).reshape(-1, 3)
        return pocatky, np.tile(d, (len(y), 1)), np.repeat(y, len(az))

    def test_tricko_pod_bundou_neprosvita(self):
        pocatky, smery, y = self.paprsky()
        vadne = hrdina.prosvitani_pod_bundou(self.scena(0.12), pocatky, smery)
        self.assertFalse(vadne.any())

    def test_tricko_skrz_bundu_najde_a_posun_opravi(self):
        pocatky, smery, y = self.paprsky()
        site = self.scena(0.155)  # tričko o 5 mm vně bundy
        vadne = hrdina.prosvitani_pod_bundou(site, pocatky, smery)
        self.assertTrue(vadne[(y > 0.35) & (y < 0.65)].all())
        self.assertFalse(vadne[(y < 0.25) | (y > 0.75)].any())  # nad a pod bundou je tričko vidět právem
        P, troj = site['tricko']
        P2, _ = hrdina.posun_pod_bundu(P, *site['bunda'], *site['telo'])
        site['tricko'] = (P2, troj)
        self.assertFalse(hrdina.prosvitani_pod_bundou(site, pocatky, smery).any())

    def test_triko_mezi_vrcholy_skrz_zahyb_bundy(self):
        """Skvrnka u ramene (krok 10): hrubé tričko má vrcholy pod bundou, ale mezi nimi prostupuje záhybem."""
        def mrizka(x0, x1, y0, y1, nx, ny, z):
            xs, ys = np.linspace(x0, x1, nx), np.linspace(y0, y1, ny)
            P = np.array([[x, y, z(x)] for y in ys for x in xs])
            troj = []
            for j in range(ny - 1):
                for i in range(nx - 1):
                    a = j * nx + i
                    troj += [[a, a + 1, a + nx + 1], [a, a + nx + 1, a + nx]]
            return P, np.array(troj)
        # bunda lícem k +z se zářezem 6 mm u x = 0, tričko jeden obdélník 3 mm pod bundou, tělo v z = 0
        bunda = mrizka(-0.2, 0.2, 0.0, 0.1, 41, 11, lambda x: 0.1 - 0.006 * max(0.0, 1 - abs(x) / 0.05))
        tricko = mrizka(-0.15, 0.15, 0.02, 0.08, 2, 2, lambda x: 0.097)
        telo = mrizka(-0.3, 0.3, -0.05, 0.15, 7, 3, lambda x: 0.0)
        zepredu = np.array([[0.0, 0.0, -1.0]])
        site = {'telo': telo, 'tricko': tricko, 'bunda': bunda}
        self.assertGreater(len(hrdina.prosvitani_rastrem(site, zepredu)), 100)
        P_v, n_v = hrdina.posun_pod_bundu(tricko[0], *bunda, *telo)
        self.assertEqual(n_v, 0)  # vrcholy jsou dost hluboko, posun vrcholů nepomůže
        P, n = hrdina.posun_trojuhelniku_pod_bundu(tricko[0], tricko[1], *bunda)
        self.assertEqual(n, 4)
        self.assertTrue(np.allclose(P[:, :2], tricko[0][:, :2]))  # posun jen podél normály trička
        self.assertLess(P[:, 2].max(), 0.094 - 0.0019)
        site['tricko'] = (P, tricko[1])
        self.assertEqual(len(hrdina.prosvitani_rastrem(site, zepredu)), 0)
        # pevné vrcholy se nehýbou; tričko daleko pod bundou zůstane
        P2, n2 = hrdina.posun_trojuhelniku_pod_bundu(tricko[0], tricko[1], *bunda, pevne=np.ones(4, dtype=bool))
        self.assertEqual(n2, 0)
        hluboko = (tricko[0] - [0.0, 0.0, 0.05], tricko[1])
        self.assertEqual(hrdina.posun_trojuhelniku_pod_bundu(*hluboko, *bunda)[1], 0)

    def test_telo_skrz_bundu(self):
        pocatky, smery, y = self.paprsky()
        site = self.scena(0.12)
        site['telo'] = valec(0.16, 0.0, 1.0, useku=32, pasu=10)
        self.assertTrue(hrdina.prosvitani_pod_bundou(site, pocatky, smery).any())


class ObalkaRukou(unittest.TestCase):
    def test_prsty_u_stehna_maji_kuzi(self):
        # obálka: dva trojúhelníky u nohavice, jeden s vahami ruky; zdroje jsou tělo a kalhoty
        P_a = np.array([[0.0, 0.0, 0.0], [0.01, 0.0, 0.0], [0.0, 0.01, 0.0], [0.01, 0.01, 0.0]])
        b = {'L2_polohy': P_a, 'L2_troj': np.array([[0, 1, 2], [1, 3, 2]])}
        kalhoty = SimpleNamespace(polohy_a=np.array([[-1.0, -1.0, 0.001], [1.0, -1.0, 0.001], [0.0, 1.0, 0.001]]),
                                  troj=np.array([[0, 1, 2]]), skupina=np.array([kusy.SKUPINA['kalhoty']]),
                                  W53=np.tile(np.eye(5)[[0]], (3, 1)))
        telo = SimpleNamespace(L0_a=np.array([[5.0, 5.0, 5.0], [6.0, 5.0, 5.0], [5.0, 6.0, 5.0]]),
                               klid=lambda P, W: P)
        topo0 = SimpleNamespace(troj=np.array([[0, 1, 2]]), W53=np.tile(np.eye(5)[[1]], (3, 1)))
        jmena = ['thigh_l', 'hand_l', 'index_01_l', 'pelvis', 'spine_01']
        bez = hrdina.obalka_z_bpy(b, telo, topo0, {'dziny': kalhoty}, ('dziny',))
        self.assertEqual(bez.skupina.tolist(), [kusy.SKUPINA['kalhoty']] * 2)
        # váhy vrcholů obálky jdou z nejbližšího zdroje (kalhoty, kost 0); ruka se pozná až z vah: podvrhneme je
        hrdina_kusy = {'dziny': SimpleNamespace(**{**vars(kalhoty), 'W53': np.tile(np.eye(5)[[1]], (3, 1))})}
        s = hrdina.obalka_z_bpy(b, telo, topo0, hrdina_kusy, ('dziny',), jmena)
        self.assertEqual(s.skupina.tolist(), [kusy.SKUPINA['kuze']] * 2)


def priprav_mezi(cil):
    cil.mkdir(parents=True)
    for p in [MEZI / 'tela-topologie.npz'] + sorted(MEZI.glob('telo-*.npz')):
        shutil.copyfile(p, cil / p.name)
    return cil


@unittest.skipUnless(MA_BPY and PLNE, DUVOD_PLNE if MA_BPY else 'chybí stažená data, výsledky kroku 3 nebo bpy 5.3.0')
class HrdinaOpakovatelnost(unittest.TestCase):
    """`sestav.py hrdina` dvakrát i s Blenderem: jednou v procesu, jednou přes příkazový řádek."""

    @classmethod
    def setUpClass(cls):
        cls.docasna = tempfile.TemporaryDirectory(prefix='hrdina-mh-')
        koren = Path(cls.docasna.name)
        cls.a = priprav_mezi(koren / 'a')
        cls.b = priprav_mezi(koren / 'b')
        sestav.sestav_hrdinu(ROZBALENO, cls.a, MANIFEST, vypis=lambda *_: None)
        subprocess.run([sys.executable, '-I', str(SKRIPT), 'hrdina', '--data', str(ROZBALENO), '--cil', str(cls.b)],
                       check=True, stdout=subprocess.DEVNULL)

    @classmethod
    def tearDownClass(cls):
        cls.docasna.cleanup()

    def test_dva_behy_bajtove_shodne(self):
        a = otisky_slozky(self.a, '*hrdina*')
        self.assertEqual(a, otisky_slozky(self.b, '*hrdina*'))
        for jmeno in ('hrdina-tricko.npz', 'hrdina-kosile.npz', 'hrdina-zprava.json', 'hrdina-plan.json'):
            self.assertIn(jmeno, a)
        self.assertEqual(sum(n.startswith('bpy-hrdina-') for n in a), len(hrdina.KUSY) + len(hrdina.VARIANTY))


class HrdinaZDat(unittest.TestCase):
    """Hotový výsledek `sestav.py hrdina` v data-raw/postavy-mh/mezi."""

    @classmethod
    def setUpClass(cls):
        cls.a = hotove_vysledky('hrdina')
        cls.zprava = json.loads((cls.a / 'hrdina-zprava.json').read_text(encoding='utf-8'))

    def test_soubory_hrdiny(self):
        a = otisky_slozky(self.a, '*hrdina*')
        for jmeno in ('hrdina-tricko.npz', 'hrdina-kosile.npz', 'hrdina-zprava.json', 'hrdina-plan.json'):
            self.assertIn(jmeno, a)
        self.assertEqual(sum(n.startswith('bpy-hrdina-') for n in a), len(hrdina.KUSY) + len(hrdina.VARIANTY))

    def test_ostrovy_zdroju(self):
        for jmeno, pocet in (('bunda', 15), ('kosile', 4), ('dziny05', 2)):
            z = hrdina.kus_z_npz(npz.nacti_npz(self.a / f'hrdina-zdroj-{jmeno}.npz'))
            self.assertEqual(int(np.unique(z.ostrov).size), pocet, jmeno)
        bunda = hrdina.kus_z_npz(npz.nacti_npz(self.a / 'hrdina-zdroj-bunda.npz'))
        self.assertEqual(set(np.unique(bunda.skupina).tolist()),
                         {kusy.SKUPINA['lem'], kusy.SKUPINA['vrsek'], kusy.SKUPINA['rukav']})

    def test_tricko_bez_kosile(self):
        d = npz.nacti_npz(self.a / 'hrdina-tricko.npz')
        self.assertFalse([k for k in d if '_kosile_' in k or '_dziny05_' in k])
        for uroven in ('L0', 'L1'):
            self.assertGreater(len(d[f'{uroven}_tricko_troj']), 0)
            bunda = set(np.unique(d[f'{uroven}_bunda_skupina']).tolist())
            self.assertFalse(bunda & {kusy.SKUPINA['tricko'], kusy.SKUPINA['kalhoty']}, uroven)
        k = npz.nacti_npz(self.a / 'hrdina-kosile.npz')
        self.assertGreater(len(k['L0_kosile_troj']), 0)
        self.assertFalse([x for x in k if '_tricko_' in x])

    def test_paprsky_netrefi_tricko_ani_telo_pod_bundou(self):
        pocatky, smery = kusy.paprsky_zvenku()
        self.assertEqual(len(pocatky), 1392)
        for varianta in hrdina.VARIANTY:
            d = npz.nacti_npz(self.a / f'hrdina-{varianta}.npz')
            for uroven in ('L0', 'L1'):
                site = {k: (d[f'{uroven}_{k}_polohy'], d[f'{uroven}_{k}_troj'].astype(np.int64))
                        for k in ('telo',) + hrdina.SLOZENI[varianta]}
                vadne = hrdina.prosvitani_pod_bundou(site, pocatky, smery)
                with self.subTest(varianta=varianta, uroven=uroven):
                    self.assertEqual(int(vadne.sum()), 0)

    def test_okoli_ramen_bez_prosvitani(self):
        """Krok 10: tmavá skvrnka na pravé straně bundy u ramene (L1) byla tričko prostupující záhybem bundy
        mezi vrcholy (1 × 4 cm, až 6 mm nad bundou) a kůže ramen o 2 mm nad bundou. Husté průměty po 2 mm
        z 24 směrů v okolí ramen (|x| 9–30 cm, výška 1,25–1,50 m) nesmí trefit tričko, košili ani tělo
        pod bundou. Paprsky paprsky_zvenku se sbíhají k ose a skvrnu minuly."""
        for varianta in hrdina.VARIANTY:
            d = npz.nacti_npz(self.a / f'hrdina-{varianta}.npz')
            for uroven in ('L0', 'L1'):
                site = {k: (d[f'{uroven}_{k}_polohy'], d[f'{uroven}_{k}_troj'].astype(np.int64))
                        for k in ('telo',) + hrdina.SLOZENI[varianta]}
                b = hrdina.prosvitani_rastrem(site)
                ramena = (np.abs(b[:, 0]) >= 0.09) & (np.abs(b[:, 0]) <= 0.30) & (b[:, 1] >= 1.25) & (b[:, 1] <= 1.50)
                with self.subTest(varianta=varianta, uroven=uroven):
                    self.assertEqual(int(ramena.sum()), 0, b[ramena][:5].round(3).tolist())

    def test_stropy(self):
        for varianta in hrdina.VARIANTY:
            z = self.zprava['varianty'][varianta]
            with self.subTest(varianta=varianta):
                self.assertLessEqual(z['L0']['trojuhelniku'], 6000)
                self.assertLessEqual(z['L1']['trojuhelniku'], 2400)
                self.assertLessEqual(z['L2']['trojuhelniku'], 1000)
                self.assertLessEqual(z['L0']['obleceni'], 2200)
                self.assertLessEqual(z['L1']['obleceni'], 750)
                for uroven in ('L0', 'L1', 'L2'):
                    self.assertTrue(z[uroven]['v_mezich'], uroven)
        ulozena = json.loads((self.a / 'hrdina-zprava.json').read_text(encoding='utf-8'))
        self.assertEqual(set(ulozena['varianty']), set(hrdina.VARIANTY))

    def test_vady_nahledu(self):
        """Vady z náhledů první části: kůže v rozkroku L1, tmavé prsty L2, trojúhelníky rubem ven."""
        smery = hrdina.smery_pohledu()
        for varianta in hrdina.VARIANTY:
            d = npz.nacti_npz(self.a / f'hrdina-{varianta}.npz')
            z = self.zprava['varianty'][varianta]
            telo = npz.nacti_npz(self.a / 'telo-hrdina.npz')
            topologie = npz.nacti_npz(self.a / 'tela-topologie.npz')
            kostra = dict(zip(telo['kostra_jmena'].tolist(), telo['kostra']))
            with self.subTest(varianta=varianta):
                self.assertGreater(z['L1']['telo_pod_latkou'], 0)
                for uroven in ('L0', 'L1'):
                    jmena = ['telo'] + list(hrdina.SLOZENI[varianta])
                    casti = [(d[f'{uroven}_{k}_polohy'], d[f'{uroven}_{k}_troj'].astype(np.int64)) for k in jmena]
                    P, T = casti[0]
                    c = P[T].mean(axis=1)
                    panev = (np.abs(c[:, 0]) < 0.12) & (c[:, 1] > 0.7) & (c[:, 1] < 1.0)
                    vid = hrdina.viditelne(casti, smery, 0.003)[0]
                    self.assertFalse((vid & panev).any(), f'kůže v rozkroku {uroven}')
                    # celé tělo jako při otáčení (v souboru je tělo bez neviditelných trojúhelníků s dírami)
                    P_cele = telo['L0' if uroven == 'L0' else 'L1']
                    T_cele = topologie['male1591_troj' if uroven == 'L0' else 'proxy741_troj'].astype(np.int64)
                    for k, (Pk, Tk) in zip(jmena[1:], casti[1:]):
                        if hrdina.KUSY[k][1] in hrdina.OTACET:
                            otocit = kusy.otocit_ven(Pk, Tk, P_cele, T_cele)
                            self.assertLessEqual(int(otocit.sum()), max(3, 0.02 * len(Tk)), f'{k} {uroven}')
                P2, T2 = d['L2_obalka_polohy'], d['L2_obalka_troj'].astype(np.int64)
                c2 = P2[T2].mean(axis=1)
                for dlan in (kostra['dlan-1'], kostra['dlan-1'] * [-1.0, 1.0, 1.0]):  # pravá a zrcadlově levá
                    u_ruky = np.linalg.norm(c2 - dlan, axis=1) < 0.06
                    self.assertGreater(int(u_ruky.sum()), 0, dlan)
                    skupiny = d['L2_obalka_skupina'][u_ruky]
                    self.assertFalse((skupiny == kusy.SKUPINA['kalhoty']).any(), f'tmavé prsty {dlan}')


if __name__ == '__main__':
    unittest.main()
