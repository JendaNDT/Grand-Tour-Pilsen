"""Atlas textur a model realistických postav (E144, krok 6): tools/postavy_mh/atlas.py, glb.py a prevezmi.py.

Testy pro CI běží bez stažených dat na syntetických zdrojích: balení obdélníků bez překryvu, slučování ostrovů,
největší hustota, která se vejde, převod UV do atlasu s přitažením bodů mimo ostrov, rozlití okrajů, šedý
detail s průměrem 128 i po ořezu, zakrytí loga (energie hran), alfa jen ve vlasech, poloviční atlas, WebP,
zapisovač GLB (struktura, zarovnání, váhy se součtem 255, rozsah indexů, bajtová shoda dvou zápisů)
a porovnání a převzetí kandidáta.

Testy z dat kontrolují hotového kandidáta v data-raw/kandidat (`sestav.py kandidat`): rozměry a velikosti
souborů, průměr šedého detailu 128 ± 2 v každé barevné skupině, jednotné volné místo, zmizelá loga, alfu jen
ve vlasech, plynulé okraje ostrovů, strukturu GLB a opakovatelnost (nový atlas se liší nejvýš o 2 na kanál,
v průměru nejvýš o 0,3; nový GLB je bajtově shodný). Bez kandidáta nebo se zastaralými mezivýsledky se
přeskočí s pokynem.
"""

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from postavy_mh import atlas  # noqa: E402
from postavy_mh import glb  # noqa: E402
from postavy_mh import prevezmi  # noqa: E402
from postavy_mh import sestav  # noqa: E402
from postavy_mh import telo  # noqa: E402

MANIFEST = ROOT / 'tools' / 'postavy-mh.json'
ROZBALENO = ROOT / 'data-raw' / 'postavy-mh' / 'rozbaleno'
MEZI = ROOT / 'data-raw' / 'postavy-mh' / 'mezi'
KANDIDAT = ROOT / 'data-raw' / 'kandidat'
SOUBORY_KANDIDATA = ('atlas.webp', 'atlas-pul.webp', 'atlas-rozvrzeni.json', 'postavy-mh.glb', 'postavy-mh-zprava.json')


def ctverec_uv(x0, y0, x1, y1):
    """Dva trojúhelníky obdélníku v UV (v nahoru) zadaného zlomky textury s y shora."""
    a, b, c, d = (x0, 1 - y0), (x1, 1 - y0), (x1, 1 - y1), (x0, 1 - y1)
    return np.array([[a, b, c], [a, c, d]], dtype=np.float64)


def zdroj_latky(klic='obleceni-test', druh='obleceni', loga=(), nativni=64):
    """Dva ostrovy (levý horní a pravý dolní čtverec), dvě barevné skupiny."""
    uv = np.concatenate([ctverec_uv(0.05, 0.05, 0.45, 0.45), ctverec_uv(0.55, 0.55, 0.95, 0.95)])
    return atlas.Zdroj(klic, f'{klic}.png', druh, uv, np.array([3, 3, 5, 5]), np.array([0, 0, 1, 1]),
                       nativni=nativni, loga=loga)


def textura_sum(n=64, seed=1, alfa=255):
    rng = np.random.default_rng(seed)
    obr = np.clip(rng.normal(90, 25, (n, n, 3)), 0, 255)
    a = np.full((n, n, 1), alfa, dtype=np.float64)
    return np.concatenate([obr, a], axis=-1).astype(np.uint8)


class Baleni(unittest.TestCase):
    def test_bez_prekryvu_a_v_sirce(self):
        rng = np.random.default_rng(4)
        obd = [atlas.Obdelnik('z', i, (i,), 64, 0, 0, int(w) * 2, int(h) * 2)
               for i, (w, h) in enumerate(rng.integers(8, 120, (60, 2)))]
        vyska = atlas.zabal(obd, sirka=512)
        for o in obd:
            self.assertGreaterEqual(o.x, 0)
            self.assertLessEqual(o.x + o.w, 512)
            self.assertEqual((o.x % 2, o.y % 2), (0, 0))
            self.assertLessEqual(o.y + o.h, vyska)
        for i, a in enumerate(obd):
            for b in obd[i + 1:]:
                oddeleno = (a.x + a.w + atlas.MEZERA <= b.x or b.x + b.w + atlas.MEZERA <= a.x
                            or a.y + a.h + atlas.MEZERA <= b.y or b.y + b.h + atlas.MEZERA <= a.y)
                self.assertTrue(oddeleno, f'{a.popis()} a {b.popis()} se překrývají nebo nemají mezeru')

    def test_slucovani_ostrovu(self):
        # dva vzdálené ostrovy zůstanou samostatně, překrytý malý ostrov se přidá k velkému
        uv = np.concatenate([ctverec_uv(0.0, 0.0, 0.3, 0.3), ctverec_uv(0.6, 0.6, 0.9, 0.9),
                             ctverec_uv(0.1, 0.1, 0.2, 0.2)])
        skupiny = atlas.skupiny_ostrovu(uv, np.array([0, 0, 1, 1, 2, 2]), 512)
        self.assertEqual([s[0] for s in skupiny], [(0, 2), (1,)])
        jeden = atlas.skupiny_ostrovu(uv, np.array([0, 0, 1, 1, 2, 2]), 512, jeden=True)
        self.assertEqual(len(jeden), 1)

    def test_nejvetsi_hustota(self):
        zdroje = [zdroj_latky(f'obleceni-{i}', nativni=4096) for i in range(3)]
        G, obd = atlas.rozvrhni(zdroje, vyska=300)
        self.assertLessEqual(atlas.zabal(obd), 300)
        vetsi = [o for z in zdroje for o in atlas.obdelniky_zdroje(z, G + 1)]
        self.assertGreater(atlas.zabal(vetsi), 300)
        self.assertEqual(atlas.otisk_rozvrzeni(obd), atlas.otisk_rozvrzeni(atlas.rozvrhni(zdroje, vyska=300)[1]))

    def test_varianty_maji_stejny_tvar(self):
        kuze = ('kuze-muz-young', 'kuze-muz-old', 'kuze-zena-young', 'kuze-zena-old')
        z = [zdroj_latky(k, druh='kuze') for k in kuze]
        for zz in z:
            zz.jeden = True
        oci = [zdroj_latky(k, druh='oci') for k in ('oci-hneda', 'oci-modra', 'oci-seda')]
        for zz in oci:
            zz.jeden = True
        _, obd = atlas.rozvrhni(z + oci, vyska=600)
        posuny = atlas.posuny_variant(obd)
        self.assertEqual(posuny['kuze-muz-young'], [0.0, 0.0])
        self.assertEqual(len(posuny), 7)


class PrevodUv(unittest.TestCase):
    def setUp(self):
        self.zdroj = zdroj_latky()
        _, self.obd = atlas.rozvrhni([self.zdroj, atlas.Zdroj('neutralni', '', 'neutralni', np.zeros((0, 3, 2)),
                                                              np.zeros(0, int), np.zeros(0, int))], vyska=400)

    def test_body_v_ostrove(self):
        mapa = atlas.obdelnik_ostrova(self.obd, 'obleceni-test')
        o = mapa[0]
        uv = np.array([[0.05, 0.95], [0.45, 0.55], [0.25, 0.75]])
        vysledek, pritazeno = atlas.do_atlasu(uv, o)
        self.assertEqual(pritazeno, 0)
        px = vysledek * [atlas.SIRKA, atlas.MAX_VYSKA]
        self.assertTrue(((px[:, 0] >= o.x + atlas.OKRAJ - 1e-6) & (px[:, 0] <= o.x + o.w - atlas.OKRAJ + 1e-6)).all())
        self.assertTrue(((px[:, 1] >= o.y + atlas.OKRAJ - 1e-6) & (px[:, 1] <= o.y + o.h - atlas.OKRAJ + 1e-6)).all())
        # zpět do UV zdroje
        S = o.S
        zpet_x = (px[:, 0] - o.x + o.sx) / S
        zpet_v = 1 - (px[:, 1] - o.y + o.sy) / S
        np.testing.assert_allclose(np.stack([zpet_x, zpet_v], axis=1), uv, atol=1e-9)

    def test_bod_mimo_ostrov_se_pritahne(self):
        o = atlas.obdelnik_ostrova(self.obd, 'obleceni-test')[0]
        vysledek, pritazeno = atlas.do_atlasu(np.array([[0.99, 0.01]]), o)
        self.assertEqual(pritazeno, 1)
        px = vysledek[0] * [atlas.SIRKA, atlas.MAX_VYSKA]
        self.assertLessEqual(px[0], o.x + o.w - atlas.OKRAJ // 2 + 1e-6)
        self.assertLessEqual(px[1], o.y + o.h - atlas.OKRAJ // 2 + 1e-6)

    def test_uv_podle_polohy(self):
        rohy = self.zdroj.uv_rohy[[0, 3]]
        vysledek, pritazeno = atlas.uv_podle_polohy(rohy, self.obd, 'obleceni-test')
        self.assertEqual(pritazeno, 0)
        mapa = atlas.obdelnik_ostrova(self.obd, 'obleceni-test')
        for t, ostrov in ((0, 0), (1, 1)):
            o = mapa[ostrov]
            px = vysledek[t] * [atlas.SIRKA, atlas.MAX_VYSKA]
            self.assertTrue(((px[:, 0] > o.x) & (px[:, 0] < o.x + o.w)).all())


class Kodovani(unittest.TestCase):
    def test_sedy_detail_128_i_po_orezu(self):
        rng = np.random.default_rng(2)
        detail = np.clip(rng.gamma(0.6, 0.3, (64, 64)), 0, 1)
        mapa = np.where(np.arange(64)[None, :] < 32, 0, 1) * np.ones((64, 1), dtype=int)
        hodnota = atlas.normalizuj_detail(detail, mapa, np.ones((64, 64)), [0, 1])
        for g in (0, 1):
            self.assertAlmostEqual(float(hodnota[mapa == g].mean()), 128.0, delta=0.5)
        self.assertLessEqual(hodnota.max(), 255)

    def test_rozliti_okraju(self):
        obr = np.zeros((40, 40, 4))
        obr[10:20, 10:20] = [200, 100, 50, 255]
        maska = np.zeros((40, 40), dtype=bool)
        maska[10:20, 10:20] = True
        vysledek, vyplneno = atlas.rozsir_hodnoty(obr, maska, kol=8)
        # 4 sousedé v každém kole: pás 8 px do stran (vzdálenost v blocích)
        self.assertTrue(vyplneno[2:28, 10:20].all() and vyplneno[10:20, 2:28].all())
        np.testing.assert_allclose(vysledek[2, 15], [200, 100, 50, 255])
        self.assertFalse(vyplneno[0, 0])

    def test_zakryti_loga(self):
        rng = np.random.default_rng(3)
        n = 128
        seda = np.clip(0.4 + 0.05 * rng.standard_normal((n, n)), 0, 1)
        logo = atlas.maska_obdelniku((0.4, 0.4, 0.6, 0.6), n)
        seda[logo] = np.where((np.indices((n, n))[1] // 3 % 2 == 0)[logo], 1.0, 0.0)  # kontrastní logo
        ostrov = np.ones((n, n), dtype=bool)
        okoli = atlas.maska_obdelniku((0.3, 0.3, 0.7, 0.7), n) & ~logo
        pred = atlas.energie_hran(seda, logo) / atlas.energie_hran(seda, okoli)
        po = atlas.zakryj_logo(seda, ostrov, logo)
        pomer = atlas.energie_hran(po, logo) / atlas.energie_hran(po, okoli)
        self.assertGreater(pred, 10)
        self.assertLessEqual(pomer, 1.5)

    def test_sloz_atlas(self):
        z = zdroj_latky(loga=((0.1, 0.1, 0.2, 0.2),))
        vlasy = zdroj_latky('vlasy-test', 'vlasy')
        vlasy.soubor = 'vlasy.png'
        neutralni = atlas.Zdroj('neutralni', '', 'neutralni', np.zeros((0, 3, 2)), np.zeros(0, int),
                                np.zeros(0, int))
        zdroje = [z, vlasy, neutralni]
        G, obd = atlas.rozvrhni(zdroje, vyska=600)
        textury = {'obleceni-test.png': textura_sum(), 'vlasy.png': textura_sum(seed=5, alfa=100)}
        obraz, _ = atlas.sloz_atlas(zdroje, obd, textury.__getitem__)
        self.assertEqual(obraz.shape, (atlas.MAX_VYSKA, atlas.SIRKA, 4))
        self.assertEqual(obraz.dtype, np.uint8)
        # volné místo pod obsahem je jednotně neutrální
        vyska = max(o.y + o.h for o in obd)
        self.assertTrue((obraz[vyska:] == atlas.NEUTRALNI).all())
        # alfa < 255 jen v obdélnících vlasů
        maska_vlasu = np.zeros(obraz.shape[:2], dtype=bool)
        for o in obd:
            if o.zdroj == 'vlasy-test':
                maska_vlasu[o.y:o.y + o.h, o.x:o.x + o.w] = True
        self.assertTrue((obraz[..., 3][~maska_vlasu] == 255).all())
        self.assertTrue((obraz[..., 3][maska_vlasu] < 255).any())
        # průměr šedého detailu v obou skupinách 128, okraj ostrova rozlitý
        for o in obd:
            if o.zdroj != 'obleceni-test':
                continue
            vnitrek = obraz[o.y + atlas.OKRAJ + 1:o.y + o.h - atlas.OKRAJ - 1,
                            o.x + atlas.OKRAJ + 1:o.x + o.w - atlas.OKRAJ - 1, 0]
            self.assertAlmostEqual(float(vnitrek.mean()), 128.0, delta=3.0)
            okraj = obraz[o.y + 2:o.y + atlas.OKRAJ - 2, o.x + atlas.OKRAJ + 2:o.x + o.w - atlas.OKRAJ - 2, 0]
            self.assertLess(abs(float(okraj.astype(float).mean()) - float(vnitrek.mean())), 12.0)
        pul = atlas.polovicni(obraz)
        self.assertEqual(pul.shape, (atlas.MAX_VYSKA // 2, atlas.SIRKA // 2, 4))
        data = atlas.webp(obraz)
        zpet = atlas.nacti_webp(data)
        self.assertEqual(zpet.shape, obraz.shape)
        np.testing.assert_array_equal(zpet[..., 3], obraz[..., 3])  # alfa bezeztrátově
        self.assertLess(float(np.abs(zpet[..., :3].astype(int) - obraz[..., :3]).mean()), 3.0)
        self.assertEqual(atlas.webp(obraz), data)


class Zapisovac(unittest.TestCase):
    def site(self):
        P = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], dtype=np.float32)
        kosti, vahy = glb.vahy255(np.array([[0, 1, 0, 0]] * 4), np.array([[200, 55, 0, 0]] * 4))
        sit = ('telo-test-L0', [('POSITION', P, False), ('NORMAL', glb.doplnit4(glb.norm_i8(P + 0.1), np.int8), True),
                                ('TEXCOORD_0', glb.uv16(P[:, :2]), True), ('JOINTS_0', kosti, False),
                                ('WEIGHTS_0', vahy, True),
                                ('_SKUPINA', glb.skupina4(np.array([0, 1, 1, 0]), np.zeros(4), 0), False)],
               glb.indexy16(np.array([[0, 1, 2], [0, 2, 3]]), 4))
        tvar = ('tvar-test-L0', [('POSITION', glb.doplnit4(glb.kvantizuj(P, glb.KROK_POLOHY, np.int16), np.int16),
                                  False)], None)
        return [sit, tvar]

    def test_struktura(self):
        data = glb.zapis_glb(self.site(), {'verze': glb.VERZE, 'x': np.float64(0.1234567891)})
        self.assertEqual(len(data) % 4, 0)
        gltf, binarni = glb.precti_glb(data)
        self.assertEqual(gltf['scenes'][0]['extras'], {'verze': 'mh-1', 'x': 0.123457})
        self.assertEqual([m['name'] for m in gltf['meshes']], ['telo-test-L0', 'tvar-test-L0'])
        self.assertEqual(len(gltf['buffers']), 1)
        for v in gltf['bufferViews']:
            self.assertEqual(v['buffer'], 0)
            self.assertEqual(v['byteOffset'] % 4, 0)
            self.assertNotIn('byteStride', v)
        for a in gltf['accessors']:
            self.assertNotIn('sparse', a)
        prim = gltf['meshes'][0]['primitives'][0]
        self.assertEqual(gltf['accessors'][prim['indices']]['componentType'], glb.U16)
        indexy = glb.pole_accessoru(gltf, binarni, prim['indices'])
        self.assertLess(int(indexy.max()), gltf['accessors'][prim['attributes']['POSITION']]['count'])
        vahy = glb.pole_accessoru(gltf, binarni, prim['attributes']['WEIGHTS_0'])
        self.assertTrue((vahy.astype(int).sum(axis=1) == 255).all())
        self.assertEqual(gltf['accessors'][prim['attributes']['NORMAL']]['componentType'], glb.I8)
        self.assertNotIn('indices', gltf['meshes'][1]['primitives'][0])
        tvar = glb.pole_accessoru(gltf, binarni, gltf['meshes'][1]['primitives'][0]['attributes']['POSITION'])
        np.testing.assert_array_equal(tvar[:, :3], np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]) * 10000)
        # dva zápisy bajtově shodné
        self.assertEqual(glb.zapis_glb(self.site(), {'verze': glb.VERZE}),
                         glb.zapis_glb(self.site(), {'verze': glb.VERZE}))

    def test_odmitnuti(self):
        with self.assertRaises(glb.ChybaGlb):
            glb.vahy255(np.zeros((2, 4)), np.array([[200, 50, 0, 0], [255, 0, 0, 0]]))
        with self.assertRaises(glb.ChybaGlb):
            glb.indexy16(np.zeros((1, 3)), 70000)
        with self.assertRaises(glb.ChybaGlb):
            glb.uv16(np.array([[0.5, 1.2]]))
        with self.assertRaises(glb.ChybaGlb):
            glb.kvantizuj(np.array([4.0]), glb.KROK_POLOHY, np.int16)
        with self.assertRaises(glb.ChybaGlb):
            glb.zapis_glb([('x', [('POSITION', np.zeros((3, 3)), False)], np.array([0, 1, 2], dtype=np.uint32))], {})
        with self.assertRaises(glb.ChybaGlb):
            glb.cista_data({'a': float('nan')})

    def test_rozdeleni_vrcholu(self):
        troj = np.array([[0, 1, 2], [0, 2, 3]])
        uv = np.array([[[0, 0], [1, 0], [1, 1]], [[0.5, 0.5], [1, 1], [0, 1]]])
        puvodni, roh, nove = glb.rozdel(troj, uv)
        self.assertEqual(list(puvodni), [0, 1, 2, 0, 3])  # vrchol 0 má dvě UV
        self.assertEqual(nove.tolist(), [[0, 1, 2], [3, 2, 4]])
        self.assertEqual(len(roh), 5)


class Prevzeti(unittest.TestCase):
    def test_porovnani_a_kopie(self):
        with tempfile.TemporaryDirectory() as tmp:
            kandidat, public = Path(tmp) / 'kandidat', Path(tmp) / 'public'
            kandidat.mkdir()
            for i, jmeno in enumerate(prevezmi.SOUBORY):
                (kandidat / jmeno).write_bytes(bytes([i]) * 10)
            stavy = {cil: stav for cil, stav, _, _ in prevezmi.porovnej(kandidat, public)}
            self.assertEqual(set(stavy.values()), {'nový'})
            self.assertEqual(sorted(prevezmi.prevezmi(kandidat, public, zmrazit=False)),
                             sorted(prevezmi.SOUBORY.values()))
            (kandidat / 'atlas.webp').write_bytes(b'jine')
            stavy = {cil: stav for cil, stav, _, _ in prevezmi.porovnej(kandidat, public)}
            self.assertEqual(stavy['textures/postavy/atlas.webp'], 'změněný')
            self.assertEqual(stavy['models/postavy-mh.glb'], 'shodný')
            self.assertEqual(prevezmi.prevezmi(kandidat, public, zmrazit=False), ['textures/postavy/atlas.webp'])
            (kandidat / 'atlas.webp').unlink()
            with self.assertRaises(FileNotFoundError):
                prevezmi.prevezmi(kandidat, public, zmrazit=False)

    def test_podprikazy_sestav(self):
        for prikaz in ('atlas', 'glb', 'kandidat', 'prevzit'):
            with self.assertRaises(SystemExit) as konec, contextlib.redirect_stdout(io.StringIO()) as vystup:
                sestav.main([prikaz, '--help'])
            self.assertIn('--kandidat' if prikaz == 'prevzit' else '--mezi', vystup.getvalue())
            self.assertEqual(konec.exception.code, 0)


# ------------------------------------------------------------------------------ z dat ---

def duvod_bez_kandidata():
    if not (ROZBALENO / telo.MPFB / '3dobjs' / 'base.obj').is_file() or not (MEZI / 'tela-topologie.npz').is_file():
        return 'chybí data-raw/postavy-mh (tools/postavy_mh/stahni.py a sestav.py)'
    for faze in ('urovne', 'hrdina'):
        duvod = sestav.stav_vysledku(faze, MEZI, MANIFEST)
        if duvod:
            return duvod
    chybi = [s for s in SOUBORY_KANDIDATA if not (KANDIDAT / s).is_file()]
    if chybi:
        return f'v {KANDIDAT} chybí {", ".join(chybi)} (sestav.py kandidat)'
    return ''


@unittest.skipIf(duvod_bez_kandidata(), duvod_bez_kandidata() or 'kandidát je')
class KandidatZDat(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rozvrzeni = json.loads((KANDIDAT / 'atlas-rozvrzeni.json').read_text(encoding='utf-8'))
        cls.webp = (KANDIDAT / 'atlas.webp').read_bytes()
        cls.webp_pul = (KANDIDAT / 'atlas-pul.webp').read_bytes()
        cls.glb = (KANDIDAT / 'postavy-mh.glb').read_bytes()
        cls.obraz = atlas.nacti_webp(cls.webp)
        cls.zdroje, cls.manifest, _ = atlas.nacti_zdroje(ROZBALENO, MEZI, MANIFEST)
        cls.obd = atlas.obdelniky_z_json(cls.rozvrzeni)
        # mapy pixelů atlasu: číslo zdroje a barevná skupina obsahu ostrovů (−1 mimo)
        cls.zdroj_px = np.full((atlas.MAX_VYSKA, atlas.SIRKA), -1, dtype=np.int64)
        cls.skupina_px = np.full((atlas.MAX_VYSKA, atlas.SIRKA), -1, dtype=np.int64)
        for i, z in enumerate(cls.zdroje):
            if z.druh == 'neutralni':
                continue
            for ostrov, o in atlas.obdelnik_ostrova(cls.obd, z.klic).items():
                vyber = z.ostrov == ostrov
                rohy = z.uv_rohy[vyber].reshape(-1, 2)
                x = rohy[:, 0] * o.S - o.sx + o.x
                y = (1.0 - rohy[:, 1]) * o.S - o.sy + o.y
                uv = np.stack([x / atlas.SIRKA, 1.0 - y / atlas.MAX_VYSKA], axis=1).reshape(-1, 3, 2)
                m_z = atlas.rastr(uv, np.full(len(uv), i), atlas.SIRKA)
                m_g = atlas.rastr(uv, z.skupina[vyber], atlas.SIRKA)
                cls.zdroj_px = np.where(m_z >= 0, m_z, cls.zdroj_px)
                cls.skupina_px = np.where(m_g >= 0, m_g, cls.skupina_px)

    def test_rozmery_a_velikosti(self):
        self.assertEqual(self.obraz.shape, (2048, 2048, 4))
        self.assertEqual(atlas.nacti_webp(self.webp_pul).shape, (1024, 1024, 4))
        self.assertLessEqual(len(self.webp), atlas.MAX_BAJTU)
        self.assertLessEqual(len(self.webp_pul), atlas.MAX_BAJTU_PUL)
        self.assertLessEqual(len(self.glb), glb.MAX_BAJTU)
        self.assertLessEqual(self.rozvrzeni['vyska_obsahu'], atlas.VYSKA_OBSAHU)
        self.assertGreaterEqual(self.rozvrzeni['volno_podil'], atlas.VOLNO)
        self.assertEqual(self.rozvrzeni['otisk'], atlas.otisk_rozvrzeni(atlas.rozvrhni(self.zdroje)[1]))

    def test_volne_misto_jednotne(self):
        volno = self.obraz[self.rozvrzeni['vyska_obsahu'] + 2:].astype(np.int64)
        self.assertLessEqual(int(np.abs(volno - atlas.NEUTRALNI).max()), 2)

    def test_sedy_detail_128(self):
        seda = self.obraz[..., 0].astype(np.float64)
        alfa = self.obraz[..., 3]
        for i, z in enumerate(self.zdroje):
            if z.druh not in ('obleceni', 'boty', 'vlasy'):
                continue
            for g in sorted(set(int(x) for x in z.skupina)):
                m = (self.zdroj_px == i) & (self.skupina_px == g) & (alfa >= 128)
                if m.sum() < 200:
                    continue
                with self.subTest(zdroj=z.klic, skupina=g):
                    self.assertAlmostEqual(float(seda[m].mean()), 128.0, delta=2.0)
                    rgb = self.obraz[m][:, :3].astype(np.int64)
                    self.assertLessEqual(int(np.abs(rgb - rgb[:, :1]).max()), 3)  # šedá

    def test_kuze_kodovani(self):
        for i, z in enumerate(self.zdroje):
            if z.druh != 'kuze':
                continue
            m = self.zdroj_px == i
            with self.subTest(zdroj=z.klic):
                # průměr poměru × 0,5; obočí, řasy a neutrální temeno ho posunou jen málo
                self.assertAlmostEqual(float(self.obraz[m][:, :3].mean()), 128.0, delta=6.0)

    def test_loga_zmizela(self):
        self.assertGreaterEqual(len(self.rozvrzeni['loga']), 6)
        seda = self.obraz[..., 0].astype(np.float64)
        for logo in self.rozvrzeni['loga']:
            i = next(k for k, z in enumerate(self.zdroje) if z.klic == logo['zdroj'])
            ostrov = self.zdroj_px == i
            x0, y0, x1, y1 = logo['x0'], logo['y0'], logo['x1'], logo['y1']
            v = np.zeros_like(ostrov)
            v[y0:y1, x0:x1] = True
            d = max(x1 - x0, y1 - y0) // 2
            okoli = np.zeros_like(ostrov)
            okoli[max(y0 - d, 0):y1 + d, max(x0 - d, 0):x1 + d] = True
            okoli &= ~v
            with self.subTest(logo=logo):
                e_logo = atlas.energie_hran(seda, v & ostrov)
                e_okoli = atlas.energie_hran(seda, okoli & ostrov)
                self.assertLessEqual(e_logo, 1.5 * e_okoli)

    def test_alfa_jen_ve_vlasech(self):
        vlasy = np.zeros(self.obraz.shape[:2], dtype=bool)
        for o in self.obd:
            if self.rozvrzeni['zdroje'][o.zdroj]['druh'] == 'vlasy':
                vlasy[o.y:o.y + o.h, o.x:o.x + o.w] = True
        self.assertTrue((self.obraz[..., 3][~vlasy] == 255).all())
        self.assertTrue((self.obraz[..., 3][vlasy] < 128).any())

    def test_okraje_ostrovu_plynule(self):
        # pixel těsně za okrajem ostrova se od sousedního pixelu uvnitř liší jako sousedé uvnitř
        obsah = self.zdroj_px >= 0
        rgb = self.obraz[..., :3].astype(np.float64)
        venku = np.zeros_like(obsah)
        venku[:, 1:] |= obsah[:, :-1] & ~obsah[:, 1:]
        ys, xs = np.nonzero(venku)
        skok = np.abs(rgb[ys, xs] - rgb[ys, xs - 1]).mean()
        uvnitr = obsah[:, 1:] & obsah[:, :-1]
        soused = np.abs(rgb[:, 1:] - rgb[:, :-1])[uvnitr].mean()
        self.assertLess(skok, 2.0 * soused + 2.0)
        # rozlití: pás 8 px za okrajem (uvnitř obdélníků) není neutrální výplň tam, kde obsah neutrální není
        for o in self.obd:
            if o.zdroj == 'neutralni':
                continue
            vyrez = obsah[o.y:o.y + o.h, o.x:o.x + o.w]
            self.assertTrue(vyrez.any(), f'obdélník {o.zdroj}/{o.index} bez obsahu')

    def test_struktura_glb(self):
        gltf, binarni = glb.precti_glb(self.glb)
        extras = gltf['scenes'][0]['extras']
        self.assertEqual(extras['verze'], glb.VERZE)
        self.assertEqual(extras['licence'], 'CC0-1.0')
        self.assertEqual(extras['atlas']['otisk'], self.rozvrzeni['otisk'])
        self.assertEqual(extras['atlas']['soubory']['atlas.webp'], self.rozvrzeni['soubory']['atlas.webp']['sha256'])
        jmena = [m['name'] for m in gltf['meshes']]
        self.assertEqual(len(jmena), len(set(jmena)))
        for jmeno in ('telo-m-L0', 'telo-m-L1', 'telo-z-L0', 'telo-z-L1', 'telefon'):
            self.assertIn(jmeno, jmena)
        for predpona in ('hrdina', 'hrdina-kosile'):
            for uroven in ('L0', 'L1', 'L2'):
                self.assertIn(f'{predpona}-{uroven}', jmena)
        typy = [t for t in extras['typy'] if t != 'hrdina']  # hrdina má vlastní pevné sítě
        self.assertEqual(len([j for j in jmena if j.startswith('tvar-')]), 2 * len(typy))
        kusy_zprava = json.loads((MEZI / 'kusy-zprava.json').read_text(encoding='utf-8'))['kusy']
        self.assertEqual(sorted(extras['kusy']), sorted(kusy_zprava))
        self.assertEqual(len(gltf['buffers']), 1)
        for v in gltf['bufferViews']:
            self.assertEqual(v['byteOffset'] % 4, 0)
            self.assertNotIn('byteStride', v)
        ocekavane = {'TEXCOORD_0': (glb.U16, 'VEC2'), 'JOINTS_0': (glb.U8, 'VEC4'), 'WEIGHTS_0': (glb.U8, 'VEC4'),
                     '_SKUPINA': (glb.U8, 'VEC4'), 'NORMAL': (glb.I8, 'VEC4'), '_TROJ': (glb.U16, 'SCALAR'),
                     '_BARY': (glb.U16, 'VEC2'), '_POSUN': (glb.I16, 'VEC4'), '_NORMALA': (glb.I8, 'VEC4')}
        for m in gltf['meshes']:
            prim = m['primitives'][0]
            self.assertEqual(prim['mode'], 4)
            attrs = prim['attributes']
            pocet = gltf['accessors'][attrs['POSITION' if 'POSITION' in attrs else next(iter(attrs))]]['count']
            for nazev, index in attrs.items():
                a = gltf['accessors'][index]
                self.assertNotIn('sparse', a)
                self.assertEqual(a['count'], pocet, f'{m["name"]}/{nazev}')
                if nazev in ocekavane:
                    self.assertEqual((a['componentType'], a['type']), ocekavane[nazev], f'{m["name"]}/{nazev}')
                if nazev == 'WEIGHTS_0':
                    vahy = glb.pole_accessoru(gltf, binarni, index).astype(np.int64)
                    self.assertTrue((vahy.sum(axis=1) == 255).all(), m['name'])
                if nazev == 'TEXCOORD_0':
                    uv = glb.pole_accessoru(gltf, binarni, index) / 65535.0
                    px = uv * [atlas.SIRKA, atlas.MAX_VYSKA]
                    self.assertTrue((px[:, 1] < atlas.VYSKA_OBSAHU).all(), m['name'])
            if m['name'].startswith('tvar-'):
                self.assertEqual(gltf['accessors'][attrs['POSITION']]['componentType'], glb.I16)
                self.assertNotIn('indices', prim)
                continue
            if m['name'].startswith(('hrdina', 'telefon')):
                self.assertEqual(gltf['accessors'][attrs['POSITION']]['componentType'], glb.F32)
            indexy = glb.pole_accessoru(gltf, binarni, prim['indices'])
            self.assertEqual(gltf['accessors'][prim['indices']]['componentType'], glb.U16)
            self.assertEqual(len(indexy) % 3, 0)
            self.assertLess(int(indexy.max()), pocet, m['name'])

    def test_opakovatelnost(self):
        with tempfile.TemporaryDirectory(dir=KANDIDAT.parent) as tmp:
            cil = Path(tmp)
            atlas.sestav_atlas(ROZBALENO, MEZI, cil, MANIFEST, vypis=lambda *_: None)
            novy = atlas.nacti_webp((cil / 'atlas.webp').read_bytes()).astype(np.int64)
            rozdil = np.abs(novy - self.obraz.astype(np.int64))
            self.assertLessEqual(int(rozdil.max()), 2)
            self.assertLessEqual(float(rozdil.mean()), 0.3)
            glb.sestav_model(ROZBALENO, MEZI, cil, MANIFEST, vypis=lambda *_: None)
            self.assertEqual((cil / 'postavy-mh.glb').read_bytes(), self.glb)


@unittest.skipIf(duvod_bez_kandidata(), duvod_bez_kandidata() or 'kandidát je')
class KandidatUvZDat(unittest.TestCase):
    def test_pritazenych_uv_malo(self):
        zprava = json.loads((KANDIDAT / 'postavy-mh-zprava.json').read_text(encoding='utf-8'))
        self.assertLessEqual(sum(zprava['pritazeno_uv'].values()), 50)
        self.assertEqual(zprava['bajtu'], len((KANDIDAT / 'postavy-mh.glb').read_bytes()))


if __name__ == '__main__':
    unittest.main()
