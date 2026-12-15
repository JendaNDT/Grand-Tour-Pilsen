"""Vynechání částí sítě a úpravy textur profesí Rocketbox (E145, krok 3).

tools/postavy_rb/ostrovy.py (ostrovy UV a pravidla vynechání) a tools/postavy_rb/upravy.py (výplň,
zacelení a přebarvení textur) se zkoušejí na umělých sítích a obrázcích bez dat. Soubor úprav
tools/postavy_rb/upravy.json se ověří proti manifestu a ke každé úpravě musí existovat výřez před a po
v docs/E145/upravy. Když jsou v data-raw/postavy-rb uložené výsledky, ověří se, že mnohoúhelníky leží
v ostrovech UV, zpráva odpovídá aktuálním vstupům a opakované spuštění dá stejné bajty.
"""

import copy
import hashlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from postavy_mh import npz  # noqa: E402
from postavy_rb import ostrovy  # noqa: E402
from postavy_rb import stahni  # noqa: E402
from postavy_rb import upravy  # noqa: E402

CIL = ROOT / 'data-raw' / 'postavy-rb'
MEZI = CIL / 'mezi'


def ctverec(u0, v0, u1, v1):
    return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]


def sit_dvou_ctvercu(sev):
    """Dva čtverce (4 trojúhelníky) se společnou hranou; se švem mají na hraně jiné UV."""
    troj = np.array([[0, 1, 4], [0, 4, 3], [1, 2, 5], [1, 5, 4]])
    uv_vrcholu = {0: (0.0, 0.0), 1: (0.4, 0.0), 2: (0.8, 0.0), 3: (0.0, 0.4), 4: (0.4, 0.4), 5: (0.8, 0.4)}
    uv = np.array([[uv_vrcholu[i] for i in t] for t in troj], dtype=np.float64)
    if sev:
        uv[2:] += [0.1, 0.5]  # druhý čtverec leží v UV jinde
    return troj, uv


class OstrovyTest(unittest.TestCase):
    def test_ostrovy_a_sev(self):
        troj, uv = sit_dvou_ctvercu(sev=False)
        self.assertEqual(ostrovy.ostrovy(troj, uv).tolist(), [0, 0, 0, 0])
        troj, uv = sit_dvou_ctvercu(sev=True)
        self.assertEqual(ostrovy.ostrovy(troj, uv).tolist(), [0, 0, 2, 2])

    def test_bod_v_trojuhelniku(self):
        troj, uv = sit_dvou_ctvercu(sev=True)
        self.assertEqual(ostrovy.trojuhelniky_s_bodem(uv, (0.3, 0.1)).tolist(), [0])
        self.assertEqual(len(ostrovy.trojuhelniky_s_bodem(uv, (0.95, 0.95))), 0)

    def test_maska_vynechani(self):
        troj, uv = sit_dvou_ctvercu(sev=True)
        material = np.array([0, 0, 0, 1])
        materialy = ['m_body', 'm_hat']
        cely = ostrovy.maska_vynechani([{'material': 'm_hat'}], materialy, troj, uv, material)
        self.assertEqual(cely.tolist(), [False, False, False, True])
        # Bod v druhém čtverci vybere celý jeho ostrov, ale jen trojúhelníky daného materiálu.
        ostrov = ostrovy.maska_vynechani([{'material': 'm_body', 'ostrovy': [[0.55, 0.55]]}], materialy, troj, uv,
                                         material)
        self.assertEqual(ostrov.tolist(), [False, False, True, False])
        with self.assertRaisesRegex(ostrovy.ChybaOstrovu, 'neleží v žádném ostrově'):
            ostrovy.maska_vynechani([{'material': 'm_body', 'ostrovy': [[0.95, 0.95]]}], materialy, troj, uv,
                                    material)
        with self.assertRaisesRegex(ostrovy.ChybaOstrovu, 'v síti není'):
            ostrovy.maska_vynechani([{'material': 'm_coat'}], materialy, troj, uv, material)


class BarvyAMaskyTest(unittest.TestCase):
    def test_lab_tam_a_zpet(self):
        rng = np.random.default_rng(1)
        rgb = rng.integers(0, 256, size=(500, 3))
        zpet = upravy.lab_na_srgb(upravy.srgb_na_lab(rgb))
        self.assertLess(float(np.abs(zpet - rgb).max()), 0.01)
        self.assertAlmostEqual(float(upravy.srgb_na_lab([255, 255, 255])[0]), 100.0, places=3)
        self.assertAlmostEqual(float(upravy.srgb_na_lab([0, 0, 0])[0]), 0.0, places=6)
        L, C, h = upravy.lch(upravy.hex_na_lab('#1f2a44'))
        self.assertTrue(15 < L < 20 and C > 10 and 250 < h < 300)  # tmavě modrá

    def test_mekke_rozsahy(self):
        x = np.array([0.0, 10.0, 20.0, 50.0, 80.0, 100.0])
        w = upravy.vaha_rozsahu(x, (20, 80), 10)
        self.assertEqual(w.tolist()[2:5], [0.5, 1.0, 0.5])
        self.assertEqual(w.tolist()[0], 0.0)
        h = upravy.vaha_odstinu(np.array([0.0, 20.0, 180.0, 340.0]), (330, 30), 10)
        self.assertEqual(h.tolist(), [1.0, 1.0, 0.0, 1.0])
        # Mez na kraji osy neomezuje: černé a šedé texely (L, C kolem 0) i bílé (L 100) mají plnou váhu.
        lab = np.array([[0.0, 0.0, 0.0], [0.5, 0.0, 0.0], [100.0, 0.0, 0.0], [50.0, 12.0, 0.0], [50.0, 0.0, 14.0]])
        w = upravy.vaha_podminky(lab, {'L': [0, 100], 'C': [0, 12]})
        self.assertEqual(w.tolist(), [1.0, 1.0, 1.0, 0.5, 0.0])
        self.assertEqual(upravy.vaha_podminky(lab[:1], {'L': [2, 40]}).tolist(), [0.0])

    def test_rozsireni_jako_maximovy_filtr(self):
        rng = np.random.default_rng(2)
        maska = rng.random((40, 50)) > 0.97
        for px in (1, 3, 6):
            ocekavane = np.asarray(Image.fromarray(maska.astype(np.uint8) * 255)
                                   .filter(ImageFilter.MaxFilter(2 * px + 1))) > 127
            self.assertTrue(np.array_equal(upravy.rozsir(maska, px), ocekavane), px)

    def test_maska_ostrovu_a_pokryti(self):
        uv = np.array([[[0.0, 0.0], [0.5, 0.0], [0.0, 0.5]], [[1.25, 0.5], [1.5, 0.5], [1.5, 1.0]],
                       [[0.9, 0.6], [1.1, 0.6], [0.9, 0.8]]])
        ostrovy_maska = upravy.maska_ostrovu(uv, 64, 64)
        # Druhý trojúhelník leží v UV mimo 0–1 a zalomí se do textury, třetí přesahuje přes pravý kraj.
        self.assertTrue(ostrovy_maska[60, 2] and ostrovy_maska[20, 30] and ostrovy_maska[28, 30])
        self.assertFalse(ostrovy_maska[12, 2])
        self.assertTrue(ostrovy_maska[24, 60] and ostrovy_maska[24, 1])
        uvnitr = upravy.maska_mnohouhelniku([ctverec(0.05, 0.05, 0.2, 0.2)], 64, 64)
        self.assertEqual(upravy.pokryti(uvnitr, ostrovy_maska), 1.0)
        mimo = upravy.maska_mnohouhelniku([ctverec(0.6, 0.05, 0.9, 0.2)], 64, 64)
        self.assertEqual(upravy.pokryti(mimo, ostrovy_maska), 0.0)


def latka(vyska=200, sirka=240, seed=3):
    """Umělá látka: plynulý přechod jasu a jemný šum (uint8 RGB)."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:vyska, 0:sirka]
    zaklad = 60 + 0.15 * xx + 0.1 * yy
    obraz = np.stack([zaklad, zaklad + 10, zaklad + 25], axis=-1) + rng.normal(0, 2, (vyska, sirka, 3))
    return np.clip(np.rint(obraz), 0, 255).astype(np.uint8), np.stack([zaklad, zaklad + 10, zaklad + 25], axis=-1)


class UpravyObrazuTest(unittest.TestCase):
    def test_vypln_zakryje_napis_a_sleduje_prechod(self):
        obraz, hladky = latka()
        napis = (slice(80, 110), slice(100, 160))
        obraz[napis] = 245
        uprava = {'id': 'napis', 'typ': 'vypln', 'popis': 'test',
                  'mnohouhelniky': [ctverec(95 / 240, 1 - 115 / 200, 165 / 240, 1 - 75 / 200)], 'posun': [0.0, -0.33]}
        po = upravy.pouzij(obraz, uprava)
        oblast = po[napis].astype(np.float64)
        self.assertLess(float(oblast.max()), 200)  # nápis zmizel
        self.assertLess(float(np.abs(oblast - hladky[napis]).mean()), 3.0)  # výplň sedí na přechod jasu
        daleko = (slice(0, 50), slice(0, 240))
        self.assertTrue(np.array_equal(po[daleko], obraz[daleko]))  # mimo okraj se nic nemění

    def test_zaceleni(self):
        obraz, hladky = latka()
        obraz[90:96, 110:130] = 250
        uprava = {'id': 'napis', 'typ': 'zaceleni', 'popis': 'test',
                  'mnohouhelniky': [ctverec(108 / 240, 1 - 98 / 200, 132 / 240, 1 - 88 / 200)]}
        po = upravy.pouzij(obraz, uprava)
        self.assertLess(float(np.abs(po[90:96, 110:130] - hladky[90:96, 110:130]).max()), 8.0)
        velky = dict(uprava, mnohouhelniky=[ctverec(0.0, 0.0, 1.0, 1.0)])
        with self.assertRaisesRegex(upravy.ChybaUprav, 'nejvýš'):
            upravy.pouzij(obraz, velky)

    def test_prebarveni_drzi_prumer_a_vyjimky(self):
        rng = np.random.default_rng(4)
        # Černá látka se záhyby: záhyby mění světlost všech kanálů naráz, barevný šum je slabý.
        zahyby = rng.normal(0, 6, (120, 120, 1)) + rng.normal(0, 1, (120, 120, 3))
        obraz = np.clip(np.rint(25 + zahyby), 0, 255).astype(np.uint8)
        obraz[:, 50:60] = 235  # bílý reflexní pruh
        uprava = {'id': 'latka', 'typ': 'prebarveni', 'popis': 'test',
                  'mnohouhelniky': [ctverec(0.0, 0.25, 1.0, 1.0)], 'vyjimky': [ctverec(0.75, 0.25, 1.0, 1.0)],
                  'podminka': {'L': [0, 40], 'C': [0, 12]}, 'cil': '#1f2a44', 'zachovat': [1.0, 0.5]}
        po = upravy.pouzij(obraz, uprava)
        vybrane = (slice(5, 85), slice(5, 45))
        prumer = upravy.srgb_na_lab(po[vybrane].reshape(-1, 3)).mean(axis=0)
        self.assertLess(float(np.linalg.norm(prumer - upravy.hex_na_lab('#1f2a44'))), 1.5)
        # Záhyby zůstanou (rozptyl světlosti), pruh, výjimka a pás mimo oblast se nezmění.
        self.assertGreater(float(upravy.srgb_na_lab(po[vybrane].reshape(-1, 3))[:, 0].std()), 2.0)
        self.assertTrue(np.array_equal(po[:, 52:58], obraz[:, 52:58]))
        self.assertTrue(np.array_equal(po[:, 95:], obraz[:, 95:]))
        self.assertTrue(np.array_equal(po[95:], obraz[95:]))

    def test_nahled_ma_obe_poloviny_a_limit(self):
        obraz, _ = latka()
        uprava = {'id': 'x', 'typ': 'zaceleni', 'popis': 'test', 'mnohouhelniky': [ctverec(0.4, 0.4, 0.5, 0.45)]}
        data = upravy.nahled(obraz, upravy.pouzij(obraz, uprava), uprava)
        self.assertLessEqual(len(data), upravy.MAX_NAHLED)
        with Image.open(io.BytesIO(data)) as nahled:
            self.assertEqual(nahled.format, 'JPEG')
            self.assertLessEqual(nahled.width, 1600)
            self.assertGreater(nahled.width, nahled.height)

    def test_uprava_mimo_ostrovy_se_odmitne(self):
        obraz, _ = latka(64, 64)
        uv = np.array([[[0.0, 0.0], [0.5, 0.0], [0.0, 0.5]]])
        uprava = {'id': 'mimo', 'typ': 'vypln', 'popis': 'test', 'mnohouhelniky': [ctverec(0.6, 0.6, 0.8, 0.8)],
                  'posun': [-0.1, 0.0]}
        with self.assertRaisesRegex(upravy.ChybaUprav, 'ostrovech UV'):
            upravy.uprav_texturu(obraz, [uprava], uv)


class SouborUpravTest(unittest.TestCase):
    def setUp(self):
        self.manifest = stahni.nacti_manifest()
        self.data = json.loads(upravy.UPRAVY.read_text(encoding='utf-8'))

    def test_soubor_je_platny(self):
        self.assertEqual(upravy.over_upravy(self.data, self.manifest), [])
        # Krok 3 zadání: logo a nápisy na policistech, dělnících a řidičích, čepice řidičů a výložky.
        self.assertEqual(sorted(self.data['vynechat']), ['policista1', 'ridic', 'ridicka'])
        postavy = {z['postava'] for z in self.data['textury'].values()}
        self.assertEqual(postavy, set(self.manifest['postavy']))

    def test_chyby_se_ohlasi(self):
        def chyby(zmena):
            data = copy.deepcopy(self.data)
            zmena(data)
            return '\n'.join(upravy.over_upravy(data, self.manifest))

        prvni = 'm172_body'
        self.assertIn('neznámá postava', chyby(lambda d: d['vynechat'].update(hasic=[{'material': 'x', 'popis': 'y'}])))
        self.assertIn('takovou barevnou texturu nemá',
                      chyby(lambda d: d['textury'].update(m999_body=dict(d['textury'][prvni]))))
        self.assertIn('"typ"', chyby(lambda d: d['textury'][prvni]['upravy'][0].update(typ='rozmazani')))
        self.assertIn('"id"', chyby(lambda d: d['textury'][prvni]['upravy'][0].update(id='Nápis')))
        self.assertIn('opakují', chyby(lambda d: d['textury'][prvni]['upravy'].append(
            dict(d['textury'][prvni]['upravy'][0]))))
        self.assertIn('aspoň 3 bodů', chyby(lambda d: d['textury'][prvni]['upravy'][0].update(
            mnohouhelniky=[[[0.1, 0.1], [0.2, 0.2]]])))
        self.assertIn('rozsahu 0–1', chyby(lambda d: d['textury'][prvni]['upravy'][0].update(
            mnohouhelniky=[ctverec(0.1, 0.1, 1.2, 0.2)])))
        self.assertIn('mimo texturu', chyby(lambda d: d['textury'][prvni]['upravy'][0].update(posun=[0.9, 0.0])))
        self.assertIn('neznámé klíče', chyby(lambda d: d['textury'][prvni]['upravy'][0].update(barva='#ffffff')))
        prebarveni = [i for i, u in enumerate(self.data['textury'][prvni]['upravy']) if u['typ'] == 'prebarveni'][0]
        self.assertIn('#rrggbb', chyby(lambda d: d['textury'][prvni]['upravy'][prebarveni].update(cil='modrá')))
        self.assertIn('rozsahy L, C nebo h', chyby(lambda d: d['textury'][prvni]['upravy'][prebarveni].update(
            podminka={'S': [0, 1]})))
        self.assertIn('verze', chyby(lambda d: d.update(verze=2)))

    def test_kazda_uprava_ma_vyrez(self):
        ocekavane = {f'{z["postava"]}-{t}-{u["id"]}.jpg' for t, z in self.data['textury'].items() for u in z['upravy']}
        skutecne = {p.name for p in upravy.NAHLEDY.glob('*.jpg')}
        self.assertEqual(skutecne, ocekavane)
        for jmeno in sorted(ocekavane):
            cesta = upravy.NAHLEDY / jmeno
            self.assertLessEqual(cesta.stat().st_size, 300 * 1024, jmeno)
            with Image.open(cesta) as nahled:
                self.assertLessEqual(nahled.width, 1600, jmeno)


class UlozeneUpravyTest(unittest.TestCase):
    def setUp(self):
        self.zprava = CIL / 'upravene' / 'upravy-zprava.json'
        if not self.zprava.is_file():
            self.skipTest('Úpravy neproběhly (python3 -I tools/postavy_rb/upravy.py).')
        self.manifest = stahni.nacti_manifest()

    def test_zprava_odpovida_vstupum_a_ostrovum(self):
        zprava = json.loads(self.zprava.read_text(encoding='utf-8'))
        data = upravy.nacti_upravy(self.manifest)
        self.assertEqual(sorted(zprava['textury']), sorted(data['textury']))
        for textura, zaznam in sorted(data['textury'].items()):
            with self.subTest(textura):
                polozka = zprava['textury'][textura]
                tga, _ = upravy.cesta_textury(self.manifest, CIL / 'zdroje', zaznam['postava'], textura)
                self.assertEqual(polozka['otisk'], npz.otisk_vstupu([tga, upravy.UPRAVY, upravy.SKRIPT], textura),
                                 'zastaralá úprava: spusť tools/postavy_rb/upravy.py')
                self.assertEqual([p['id'] for p in polozka['upravy']], [u['id'] for u in zaznam['upravy']])
                for uprava, vysledek in zip(zaznam['upravy'], polozka['upravy']):
                    self.assertEqual(upravy.chyby_pokryti(uprava, vysledek['pokryti']), [])
                    self.assertGreater(vysledek['zmeneno_texelu'], 0, uprava['id'])
                png = CIL / 'upravene' / f'{textura}.png'
                self.assertEqual(hashlib.sha256(png.read_bytes()).hexdigest(), polozka['png_sha256'])

    def test_opakovane_spusteni_da_stejne_bajty(self):
        textura = 'm107_body'  # nejmenší sada úprav: jeden štítek na kalhotách
        vystupy = []
        for _ in range(2):
            with tempfile.TemporaryDirectory() as docasna:
                cil = Path(docasna) / 'cil'
                for slozka in ('zdroje', 'mezi'):
                    (cil / slozka).parent.mkdir(parents=True, exist_ok=True)
                    (cil / slozka).symlink_to(CIL / slozka, target_is_directory=True)
                nahledy = Path(docasna) / 'nahledy'
                upravy.zpracuj(cil, nahledy, self.manifest, jen=textura, vypis=lambda *a: None)
                vystupy.append([(cil / 'upravene' / f'{textura}.png').read_bytes()]
                               + [p.read_bytes() for p in sorted(nahledy.glob('*.jpg'))])
        self.assertEqual(len(vystupy[0]), 2)
        self.assertEqual(vystupy[0], vystupy[1])
        self.assertEqual(vystupy[0][0], (CIL / 'upravene' / f'{textura}.png').read_bytes())


def over_vynechani(test, klic, z):
    """Po vynechání nesmí v plné síti zůstat žádný vybraný ostrov a nesmí přibýt otevřené hrany."""
    pravidla = json.loads(upravy.UPRAVY.read_text(encoding='utf-8'))['vynechat'].get(klic, [])
    materialy = [str(m) for m in z['materialy']]
    pred, po = (int(x) for x in z['okraje'])
    test.assertLessEqual(po, pred, f'{klic}: vynechání otevřelo díry')
    for pravidlo in pravidla:
        m = materialy.index(pravidlo['material'])
        uv = z['H_uv'][z['H_material'] == m]
        if 'ostrovy' not in pravidlo:
            test.assertEqual(len(uv), 0, f'{klic}: {pravidlo["material"]}')
        for bod in pravidlo.get('ostrovy', []):
            test.assertEqual(len(ostrovy.trojuhelniky_s_bodem(uv, bod)), 0, f'{klic}: {bod}')


class UlozeneVynechaniTest(unittest.TestCase):
    def test_vynechane_casti_chybi(self):
        manifest = stahni.nacti_manifest()
        pravidla = json.loads(upravy.UPRAVY.read_text(encoding='utf-8'))['vynechat']
        for klic in sorted(manifest['postavy']):
            cesta = MEZI / f'bpy-{klic}.npz'
            if not cesta.is_file():
                self.skipTest('Převod v Blenderu neproběhl.')
            with self.subTest(klic):
                z = npz.nacti_npz(cesta)
                over_vynechani(self, klic, z)
                if klic not in pravidla:
                    self.assertEqual(int(z['okraje'][0]), int(z['okraje'][1]))
                textury = upravy.textury_postavy(manifest, klic)
                for t in z['textury'].tolist():
                    self.assertTrue(t in textury or t.endswith('_pistol'), (klic, t))


if __name__ == '__main__':
    unittest.main()
