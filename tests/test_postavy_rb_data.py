"""Data profesí pro hru (E145, krok 6): atlas profesí, postavy-profese.glb, kandidát a převzetí.

Syntetické testy běží všude. Testy souborů v public/ běží i na GitHubu (bez data-raw/). Testy z dat (dvě sestavení
dají stejné bajty, referenční hustota chodců E144) potřebují data-raw/postavy-rb a data-raw/postavy-mh.
"""

import contextlib
import hashlib
import io
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))

from postavy_mh import glb as glb_mh  # noqa: E402
from postavy_mh import npz  # noqa: E402
from postavy_mh import telo as tela_mh  # noqa: E402
from postavy_rb import atlas as atlas_rb  # noqa: E402
from postavy_rb import glb as glb_rb  # noqa: E402
from postavy_rb import kandidat  # noqa: E402
from postavy_rb import prevezmi  # noqa: E402
from postavy_rb import stahni  # noqa: E402

PUBLIC = ROOT / 'public'
MODEL = PUBLIC / 'models' / 'postavy-profese.glb'
ATLAS = PUBLIC / 'textures' / 'postavy' / 'atlas-profese.webp'
ATLAS_PUL = PUBLIC / 'textures' / 'postavy' / 'atlas-profese-pul.webp'
LICENCE = PUBLIC / 'licence' / 'rocketbox-mit.txt'
RB = ROOT / 'data-raw' / 'postavy-rb'
MEZI_MH = ROOT / 'data-raw' / 'postavy-mh' / 'mezi'
ROLE = {'policie', 'delnik', 'ridic'}
STROPY = {'L0': 5000, 'L1': 2400, 'L2': 1000}


def ctverec(x0=0.0, y0=0.0, a=1.0):
    """Dva trojúhelníky čtverce v rovině xy (polohy, troj)."""
    P = np.array([[x0, y0, 0], [x0 + a, y0, 0], [x0 + a, y0 + a, 0], [x0, y0 + a, 0]], dtype=float)
    return P, np.array([[0, 1, 2], [0, 2, 3]])


def zdroj(klic, uv_rohy, ostrov, nativni=(2048, 1024), meritko=0.1, druh='doplnek'):
    T = len(uv_rohy)
    return atlas_rb.Zdroj(klic, 'p', klic, druh, np.asarray(uv_rohy, dtype=float), np.asarray(ostrov),
                          np.zeros(T, dtype=np.int64), np.arange(T), nativni, meritko)


class AtlasTest(unittest.TestCase):
    def test_nectvercova_textura_ma_stejnou_hustotu_v_obou_osach(self):
        z = zdroj('t', [[[0.1, 0.9], [0.3, 0.9], [0.1, 0.6]], [[0.7, 0.2], [0.9, 0.2], [0.9, 0.4]]], [0, 1])
        self.assertEqual(z.rozmer(), (206, 104))  # 204,8 a 102,4 px nahoru na sudé
        obd = atlas_rb.obdelniky_zdroje(z)
        self.assertEqual(len(obd), 2)  # vzdálené ostrovy zůstanou samostatné
        for o in obd:
            self.assertEqual((o.sw, o.sh), (206, 104))
            self.assertEqual(o.w % 2 + o.h % 2, 0)
        prvni = obd[0]
        # ostrov 0: u 0,1–0,3 → x 20,6–61,8 px, v 0,9–0,6 → y 10,4–41,6 px (y shora)
        self.assertEqual((prvni.sx, prvni.sy), (20 - atlas_rb.OKRAJ, 10 - atlas_rb.OKRAJ))
        self.assertGreaterEqual(prvni.sx + prvni.w, 62 + atlas_rb.OKRAJ)
        self.assertGreaterEqual(prvni.sy + prvni.h, 42 + atlas_rb.OKRAJ)

    def test_rozvrzeni_bez_prekryvu_a_vyska_po_16(self):
        rng = np.random.default_rng(3)
        zdroje = []
        for i in range(12):
            stred = rng.uniform(0.2, 0.8, size=2)
            rohy = stred + rng.uniform(-0.15, 0.15, size=(4, 3, 2))
            zdroje.append(zdroj(f'z{i}', rohy, np.arange(4), (2048, 2048), 0.2))
        zdroje += atlas_rb.bloky()
        vyska, obd = atlas_rb.rozvrhni(zdroje)
        self.assertEqual(vyska % atlas_rb.KROK_VYSKY, 0)
        self.assertLessEqual(vyska, atlas_rb.MAX_VYSKA)
        for i, a in enumerate(obd):
            self.assertLessEqual(a.x + a.w, atlas_rb.SIRKA)
            self.assertLessEqual(a.y + a.h, vyska)
            self.assertEqual(a.x % 2 + a.y % 2, 0)
            for b in obd[i + 1:]:
                self.assertFalse(a.x < b.x + b.w and b.x < a.x + a.w and a.y < b.y + b.h and b.y < a.y + a.h)
        velky = [zdroj(f'v{i}', [[[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]]], [0], (2048, 2048), 0.5) for i in range(20)]
        with self.assertRaises(atlas_rb.ChybaAtlasu):
            atlas_rb.rozvrhni(velky)

    def test_uv_do_atlasu_a_pritazeni(self):
        o = atlas_rb.Obdelnik('t', 0, (0,), 200, 100, 10, 20, 60, 40, 100, 300)
        uv, n = atlas_rb.do_atlasu(np.array([[0.2, 0.5], [0.0, 0.0]]), o, 1024)
        # u 0,2 → x 40 − 10 = 30 v obdélníku; v 0,5 → y 50 − 20 = 30
        np.testing.assert_allclose(uv[0], [(100 + 30) / 2048, (300 + 30) / 1024])
        np.testing.assert_allclose(uv[1], [(100 + atlas_rb.OKRAJ // 2) / 2048, (300 + 40 - atlas_rb.OKRAJ // 2) / 1024])
        self.assertEqual(n, 1)

    def test_trojuhelnik_bez_textury_dostane_blok_bez_textury(self):
        z = {'L0_troj': np.array([[0, 1, 2], [0, 2, 3]]), 'L0_uv': np.full((2, 3, 2), 0.5)}
        zdroje = atlas_rb.bloky()
        vyska, obd = atlas_rb.rozvrhni(zdroje)
        uv, n = atlas_rb.uv_urovne(zdroje, obd, vyska, 'p', 'L0', z)
        np.testing.assert_allclose(uv, np.tile(atlas_rb.stred_bloku(obd, 'bez-textury', vyska), (2, 3, 1)))
        self.assertEqual(n, 0)

    def test_hustota_a_meritko(self):
        P, troj = ctverec(a=2.0)  # 4 m²
        uv_px = np.array([[[0, 0], [100, 0], [100, 100]], [[0, 0], [100, 100], [0, 100]]], dtype=float)
        self.assertAlmostEqual(atlas_rb.hustota(P, troj, uv_px), 50.0)  # 10 000 px² na 4 m²
        # textura hlavy 1000 × 1000 px na čtverci 1 m (díl hlava): 1000 px/m → zmenšení na 517/1000
        P1, troj1 = ctverec()
        z = {'H_material': np.array([0, 0]), 'H_troj': troj1, 'H_polohy': P1,
             'H_uv': np.array([[[0, 0], [1, 0], [1, 1]], [[0, 0], [1, 1], [0, 1]]], dtype=float),
             'H_vahy11': np.eye(11)[[atlas_rb.DIL_HLAVA] * 4]}
        meritko, puvodni = atlas_rb.meritko_textury(z, 0, 'hlava', (1000, 1000))
        self.assertAlmostEqual(puvodni, 1000.0)
        self.assertAlmostEqual(meritko, atlas_rb.HUSTOTA_OBLICEJ / 1000.0)
        meritko, _ = atlas_rb.meritko_textury(z, 0, 'doplnek', (100, 100))
        self.assertEqual(meritko, 1.0)  # textura se nezvětšuje
        with self.assertRaises(atlas_rb.ChybaAtlasu):
            atlas_rb.meritko_textury(z, 0, 'telo', (1000, 1000))  # žádný hrudník

    def test_tolerance_hustoty(self):
        dobre = {'a': {'oblicej': atlas_rb.HUSTOTA_OBLICEJ * 1.19, 'trup': atlas_rb.HUSTOTA_TRUP * 0.81}}
        self.assertEqual(atlas_rb.chyby_hustoty(dobre), [])
        spatne = {'a': {'oblicej': atlas_rb.HUSTOTA_OBLICEJ * 1.25, 'trup': atlas_rb.HUSTOTA_TRUP}}
        self.assertEqual(len(atlas_rb.chyby_hustoty(spatne)), 1)

    def test_obsah_obdelniku_a_rozliti(self):
        z = zdroj('t', [[[0.25, 0.75], [0.75, 0.75], [0.25, 0.25]]], [0], (64, 64), 1.0)
        obd = atlas_rb.obdelniky_zdroje(z)
        obraz = np.zeros((64, 64, 4), dtype=np.uint8)
        obraz[..., 0] = 200
        obraz[..., 3] = 7  # alfa zdroje se nahradí 255
        (o, obsah), = atlas_rb.vykresli_zdroj(z, obd, obraz)
        self.assertEqual(obsah.shape, (o.h, o.w, 4))
        self.assertTrue((obsah[..., 3] == 255).all())
        stred = obsah[o.h // 2 - 8, o.w // 2 - 8]
        np.testing.assert_allclose(stred[:3], [200, 0, 0], atol=1)
        neutralni = atlas_rb.bloky()[0]
        (b, blok), = atlas_rb.vykresli_zdroj(neutralni, atlas_rb.obdelniky_zdroje(neutralni), None)
        self.assertTrue((blok == np.array(atlas_rb.NEUTRALNI)).all())
        self.assertEqual(b.w, atlas_rb.BLOK + 2 * atlas_rb.OKRAJ)

    def test_neutralni_je_linearne_polovina(self):
        lin = ((atlas_rb.NEUTRALNI[0] / 255 + 0.055) / 1.055) ** 2.4
        self.assertAlmostEqual(lin, 0.5, delta=0.005)


def prevod_syntetiky():
    """Dva čtverce (materiály 0 a 1) a dvojice stěn zády k sobě; váhy na kosti 2."""
    P, troj = ctverec()
    P2, troj2 = ctverec(2.0)
    P = np.concatenate([P, P2])
    troj = np.concatenate([troj, troj2 + 4, [[4, 6, 5]]])  # poslední stěna je druhá strana stěny [4, 5, 6]
    T = len(troj)
    kosti = np.tile(np.array([2, 0, 0, 0], dtype=np.uint8), (8, 1))
    vahy = np.tile(np.array([255, 0, 0, 0], dtype=np.uint8), (8, 1))
    z = {'textury': np.array(['x_body', 'x_head']), 'L0_polohy': P, 'L0_troj': troj,
         'L0_material': np.array([0, 0, 1, 1, 1]), 'L0_kosti': kosti, 'L0_vahy': vahy,
         'L0_uv': np.zeros((T, 3, 2))}
    return z


class GlbTest(unittest.TestCase):
    def test_strany_dvojic(self):
        troj = np.array([[0, 1, 2], [2, 1, 0], [1, 2, 3], [0, 2, 1]])
        np.testing.assert_array_equal(glb_rb.strany(troj), [0, 1, 0, 2])

    def test_normaly_sten_zady_k_sobe(self):
        P, _ = ctverec()
        troj = np.array([[0, 1, 2], [0, 2, 1]])
        n = glb_rb.normaly_rohu(P, troj, glb_rb.strany(troj))
        np.testing.assert_allclose(n[0], np.tile([0, 0, 1.0], (3, 1)))
        np.testing.assert_allclose(n[1], np.tile([0, 0, -1.0], (3, 1)))

    def test_sit_l0_vrcholy_podle_materialu(self):
        z = prevod_syntetiky()
        uv = np.tile(np.array([0.25, 0.5]), (5, 3, 1))
        uv[2:, :, 0] = 0.75
        (jmeno, atributy, indexy), info = glb_rb.sit_profese('p', z, 'L0', uv_atlasu=uv)
        self.assertEqual(jmeno, 'profese-p-L0')
        a = {n: (pole, norm) for n, pole, norm in atributy}
        self.assertEqual(list(a), ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0'])
        self.assertEqual(a['POSITION'][0].dtype, np.int16)
        self.assertEqual(a['POSITION'][0].shape[1], 4)
        self.assertEqual(info['vrcholu'], 4 + 4 + 3)  # druhá strana stěny má vlastní 3 vrcholy
        self.assertEqual(info['dvojic_sten'], 1)
        self.assertEqual([m['textura'] for m in info['materialy']], ['x_body', 'x_head'])
        self.assertEqual(info['materialy'][0]['vrcholy'], [0, 4])
        self.assertEqual(info['materialy'][1]['vrcholy'], [4, 7])
        self.assertEqual(info['materialy'][1]['drsnost'], 0.6)
        uv_v = a['TEXCOORD_0'][0].astype(float) / 65535
        self.assertTrue(np.allclose(uv_v[:4, 0], 0.25, atol=1e-4) and np.allclose(uv_v[4:, 0], 0.75, atol=1e-4))
        idx = indexy.reshape(-1, 3).astype(np.int64)
        P = a['POSITION'][0][:, :3] * glb_rb.KROK_POLOHY
        np.testing.assert_allclose(P[idx], z['L0_polohy'][z['L0_troj']], atol=1e-4)
        n = a['NORMAL'][0][:, :3].astype(float) / 127
        self.assertGreater(n[idx[3], 2].min(), 0.99)
        self.assertLess(n[idx[4], 2].max(), -0.99)

    def test_sit_l2_barvy_ve_vrcholech(self):
        z = prevod_syntetiky()
        z = {k.replace('L0', 'L2'): v for k, v in z.items()}
        barvy = np.array([[1.0, 0, 0], [0, 0, 1.0], [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]])
        (_, atributy, indexy), _ = glb_rb.sit_profese('p', z, 'L2', barvy=barvy)
        a = {n: pole for n, pole, _ in atributy}
        self.assertNotIn('TEXCOORD_0', a)
        c = a['COLOR_0']
        self.assertEqual(c.dtype, np.uint8)
        self.assertTrue((c[:, 3] == 255).all())
        idx = indexy.reshape(-1, 3)
        # vrchol 1 patří jen červené stěně, vrchol 0 oběma (stejná plocha): lineární průměr
        np.testing.assert_array_equal(c[idx[0, 1], :3], [255, 0, 0])
        pul = round(255 * float(glb_rb.nahledy_mh.na_srgb(np.array([0.5]))[0]))
        np.testing.assert_array_equal(c[idx[0, 0], :3], [pul, 0, pul])

    def test_kanonicky_zapis(self):
        z = prevod_syntetiky()
        uv = np.full((5, 3, 2), 0.5)
        sit, _ = glb_rb.sit_profese('p', z, 'L0', uv_atlasu=uv)
        a = glb_mh.zapis_glb([sit], {'verze': glb_rb.VERZE, 'x': 0.123456789})
        b = glb_mh.zapis_glb([glb_rb.sit_profese('p', prevod_syntetiky(), 'L0', uv_atlasu=uv)[0]],
                             {'verze': glb_rb.VERZE, 'x': 0.123456789})
        self.assertEqual(a, b)
        gltf, _ = glb_mh.precti_glb(a)
        prim = gltf['meshes'][0]['primitives'][0]
        typy = {n: (gltf['accessors'][i]['componentType'], gltf['accessors'][i]['type'],
                    gltf['accessors'][i].get('normalized', False)) for n, i in prim['attributes'].items()}
        self.assertEqual(typy, {'POSITION': (glb_mh.I16, 'VEC4', False), 'NORMAL': (glb_mh.I8, 'VEC4', True),
                                'TEXCOORD_0': (glb_mh.U16, 'VEC2', True), 'JOINTS_0': (glb_mh.U8, 'VEC4', False),
                                'WEIGHTS_0': (glb_mh.U8, 'VEC4', True)})
        for v in gltf['bufferViews']:
            self.assertEqual(v['byteOffset'] % 4, 0)

    def test_neutralni_obdelnik_e144(self):
        extras = {'atlas': {'neutralni': [(1000 + 20) / 2048, (1720 + 20) / 2048], 'sirka': 2048, 'vyska': 2048}}
        o = glb_rb.neutralni_e144(extras)
        self.assertEqual((o.x, o.y, o.w, o.h), (1000, 1720, 40, 40))
        extras['atlas']['neutralni'][0] += 0.3 / 2048
        with self.assertRaises(glb_mh.ChybaGlb):
            glb_rb.neutralni_e144(extras)


class PrevzetiTest(unittest.TestCase):
    def kandidat(self, slozka):
        slozka.mkdir()
        (slozka / 'atlas-profese.webp').write_bytes(b'atlas')
        (slozka / 'atlas-profese-pul.webp').write_bytes(b'pul')
        (slozka / 'rocketbox-mit.txt').write_bytes(b'MIT')
        soubory = {j: hashlib.sha256((slozka / j).read_bytes()).hexdigest()
                   for j in ('atlas-profese.webp', 'atlas-profese-pul.webp')}
        (slozka / 'postavy-profese.glb').write_bytes(glb_mh.zapis_glb([], {'atlas': {'soubory': soubory}}))

    def test_porovnani_overeni_a_kopie(self):
        with tempfile.TemporaryDirectory() as tmp:
            k, p = Path(tmp) / 'kandidat', Path(tmp) / 'public'
            self.kandidat(k)
            stavy = {cil: stav for cil, stav, _, _ in prevezmi.porovnej(k, p)}
            self.assertEqual(set(stavy.values()), {'nový'})
            self.assertEqual(sorted(prevezmi.prevezmi(k, p, zmrazit=False)), sorted(prevezmi.SOUBORY.values()))
            self.assertEqual((p / 'licence' / 'rocketbox-mit.txt').read_bytes(), b'MIT')
            self.assertEqual(prevezmi.prevezmi(k, p, zmrazit=False), [])
            (k / 'atlas-profese.webp').write_bytes(b'jiny atlas')
            stavy = {cil: stav for cil, stav, _, _ in prevezmi.porovnej(k, p)}
            self.assertEqual(stavy['textures/postavy/atlas-profese.webp'], 'změněný')
            with self.assertRaises(prevezmi.ChybaKandidata):  # model odkazuje na jiný atlas
                prevezmi.prevezmi(k, p, zmrazit=False)
            (k / 'rocketbox-mit.txt').unlink()
            with self.assertRaises(prevezmi.ChybaKandidata):
                prevezmi.over_kandidata(k)

    def test_meze_velikosti(self):
        with tempfile.TemporaryDirectory() as tmp:
            k = Path(tmp) / 'kandidat'
            self.kandidat(k)
            (k / 'atlas-profese-pul.webp').write_bytes(b'x' * (prevezmi.MEZE['atlas-profese-pul.webp'] + 1))
            with self.assertRaises(prevezmi.ChybaKandidata):
                prevezmi.over_kandidata(k)

    def test_napoveda_nastroju(self):
        for modul, text in ((kandidat, '--cil'), (prevezmi, '--prevzit')):
            with self.assertRaises(SystemExit) as konec, contextlib.redirect_stdout(io.StringIO()) as vystup:
                modul.main(['--help'])
            self.assertIn(text, vystup.getvalue())
            self.assertEqual(konec.exception.code, 0)


# --------------------------------------------------------------------------- public/ ---

def nacti_model(data):
    gltf, binarni = glb_mh.precti_glb(data)
    site = {}
    for m in gltf['meshes']:
        prim = m['primitives'][0]
        attrs = {n: (glb_mh.pole_accessoru(gltf, binarni, i), gltf['accessors'][i])
                 for n, i in prim['attributes'].items()}
        idx = glb_mh.pole_accessoru(gltf, binarni, prim['indices']).astype(np.int64).reshape(-1, 3)
        site[m['name']] = (attrs, idx)
    return gltf, site


@unittest.skipUnless(MODEL.is_file(), 'public/models/postavy-profese.glb ještě není převzatý')
class PublicTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = MODEL.read_bytes()
        cls.gltf, cls.site = nacti_model(cls.data)
        cls.extras = cls.gltf['scenes'][0]['extras']
        cls.atlas = atlas_rb.atlas_mh.nacti_webp(ATLAS.read_bytes())
        cls.manifest = stahni.nacti_manifest()

    def test_velikosti_a_rozmery(self):
        self.assertLessEqual(len(self.data), glb_rb.MAX_BAJTU)
        self.assertLessEqual(ATLAS.stat().st_size, atlas_rb.MAX_BAJTU)
        self.assertLessEqual(ATLAS_PUL.stat().st_size, atlas_rb.MAX_BAJTU_PUL)
        vyska = self.extras['atlas']['vyska']
        self.assertEqual(self.atlas.shape, (vyska, atlas_rb.SIRKA, 4))
        self.assertLessEqual(vyska, atlas_rb.MAX_VYSKA)
        self.assertEqual(atlas_rb.atlas_mh.nacti_webp(ATLAS_PUL.read_bytes()).shape, (vyska // 2, 1024, 4))
        self.assertTrue((self.atlas[..., 3] == 255).all())

    def test_extras_soubory_licence_a_atlas_e144(self):
        e = self.extras
        self.assertEqual(e['verze'], glb_rb.VERZE)
        self.assertEqual(e['licence'], {'profese': 'MIT', 'brasna': 'CC0-1.0'})
        self.assertEqual(e['atlas']['soubory'], {
            'atlas-profese-pul.webp': hashlib.sha256(ATLAS_PUL.read_bytes()).hexdigest(),
            'atlas-profese.webp': hashlib.sha256(ATLAS.read_bytes()).hexdigest(),
        })
        zaznam = self.manifest['licence_soubor']
        self.assertEqual(hashlib.sha256(LICENCE.read_bytes()).hexdigest(), zaznam['sha256'])
        self.assertIn(b'MIT License', LICENCE.read_bytes())
        zdroj = e['zdroje'][0]
        self.assertEqual((zdroj['revize'], zdroj['licence']), (self.manifest['revize'], 'MIT'))
        mh, _ = glb_mh.precti_glb((PUBLIC / 'models' / 'postavy-mh.glb').read_bytes())
        self.assertEqual(e['atlas_mh'], {'otisk': mh['scenes'][0]['extras']['atlas']['otisk'],
                                         'neutralni': mh['scenes'][0]['extras']['atlas']['neutralni']})

    def test_profese_site_a_stropy(self):
        e = self.extras
        self.assertEqual(sorted(e['profese']), sorted(self.manifest['postavy']))
        self.assertEqual(e['dily'], list(tela_mh.DILY))
        for postava, p in e['profese'].items():
            self.assertIn(p['role'], ROLE)
            self.assertEqual(p['role'], self.manifest['postavy'][postava]['role'])
            self.assertTrue(1.6 <= p['vyska'] <= 1.9)
            self.assertEqual(len(p['kostra']), 19)
            self.assertEqual(sorted(p['dily']), sorted(tela_mh.DILY))
            for uroven, strop in STROPY.items():
                with self.subTest(postava=postava, uroven=uroven):
                    attrs, idx = self.site[f'profese-{postava}-{uroven}']
                    info = p['urovne'][uroven]
                    self.assertLessEqual(len(idx), strop)
                    self.assertEqual(len(idx), info['trojuhelniku'])
                    V = len(attrs['POSITION'][0])
                    self.assertEqual(V, info['vrcholu'])
                    self.assertLess(int(idx.max()), V)
                    self.assertEqual(attrs['POSITION'][1]['componentType'], glb_mh.I16)
                    self.assertEqual(('TEXCOORD_0' in attrs, 'COLOR_0' in attrs), (uroven != 'L2', uroven == 'L2'))
                    self.assertTrue((attrs['WEIGHTS_0'][0].astype(int).sum(axis=1) == 255).all())
                    self.assertLess(int(attrs['JOINTS_0'][0][attrs['WEIGHTS_0'][0] > 0].max()), len(tela_mh.DILY))
                    n = np.linalg.norm(attrs['NORMAL'][0][:, :3].astype(float) / 127, axis=1)
                    self.assertGreater(n.min(), 0.95)
                    # rozsahy materiálů pokryjí všechny vrcholy souvisle
                    konec = 0
                    for m in info['materialy']:
                        self.assertEqual(m['vrcholy'][0], konec)
                        konec += m['vrcholy'][1]
                    self.assertEqual(konec, V)
                    vyska = attrs['POSITION'][0][:, 1].max() * glb_rb.KROK_POLOHY
                    self.assertAlmostEqual(vyska, p['vyska'], delta=0.02)

    def test_uv_miri_na_obsah_atlasu(self):
        vyska = self.extras['atlas']['vyska']
        for postava in self.extras['profese']:
            for uroven in ('L0', 'L1'):
                attrs, idx = self.site[f'profese-{postava}-{uroven}']
                uv = attrs['TEXCOORD_0'][0].astype(float) / 65535
                t = uv[idx].mean(axis=1)
                x = np.clip((t[:, 0] * atlas_rb.SIRKA).astype(int), 0, atlas_rb.SIRKA - 1)
                y = np.clip((t[:, 1] * vyska).astype(int), 0, vyska - 1)
                pozadi = (self.atlas[y, x] == np.array(atlas_rb.NEUTRALNI)).all(axis=1)
                with self.subTest(postava=postava, uroven=uroven):
                    self.assertLess(pozadi.mean(), 0.01)

    def test_hustota_v_obliceji_a_na_trupu(self):
        vyska = self.extras['atlas']['vyska']
        for postava, p in self.extras['profese'].items():
            attrs, idx = self.site[f'profese-{postava}-L0']
            P = attrs['POSITION'][0][:, :3] * glb_rb.KROK_POLOHY
            uv = attrs['TEXCOORD_0'][0].astype(float) / 65535 * np.array([atlas_rb.SIRKA, vyska])
            j, w = attrs['JOINTS_0'][0], attrs['WEIGHTS_0'][0]
            dil = j[np.arange(len(j)), np.argmax(w, axis=1)]
            material = np.empty(len(P), dtype=object)
            for m in p['urovne']['L0']['materialy']:
                material[m['vrcholy'][0]:m['vrcholy'][0] + m['vrcholy'][1]] = m['textura'].rsplit('_', 1)[-1]
            for konec, d, cil in (('head', atlas_rb.DIL_HLAVA, atlas_rb.HUSTOTA_OBLICEJ),
                                  ('body', atlas_rb.DIL_HRUDNIK, atlas_rb.HUSTOTA_TRUP)):
                vyber = (material[idx] == konec).all(axis=1) & (dil[idx] == d).all(axis=1)
                h = atlas_rb.hustota(P, idx[vyber], uv[idx[vyber]])
                with self.subTest(postava=postava, oblast=konec):
                    self.assertLessEqual(abs(h / cil - 1), atlas_rb.TOLERANCE_HUSTOTY)

    def test_brasna_jako_kus_e144(self):
        kusy = self.extras['kusy']
        self.assertEqual(sorted(kusy), ['brasna-muz', 'brasna-zena'])
        u, v = self.extras['atlas_mh']['neutralni']
        for jmeno, k in kusy.items():
            self.assertEqual((k['druh'], k['polozka'], k['role']), ('doplnek', 'brasna', 'posta'))
            for uroven in ('L0', 'L1', 'L2'):
                attrs, idx = self.site[f'kus-{jmeno}-{uroven}']
                self.assertEqual(len(idx), k['urovne'][uroven]['trojuhelniku'])
                self.assertEqual(sorted(attrs), ['JOINTS_0', 'TEXCOORD_0', 'WEIGHTS_0', '_BARY', '_NORMALA', '_POSUN',
                                                 '_SKUPINA', '_TROJ'])
                uv = attrs['TEXCOORD_0'][0].astype(float) / 65535
                np.testing.assert_allclose(uv, np.tile([u, v], (len(uv), 1)), atol=1e-4)


# ---------------------------------------------------------------------------- z dat ---

def duvod_bez_dat():
    if not (RB / 'mezi' / 'brasna-zprava.json').is_file() or not list((RB / 'mezi').glob('bpy-*.npz')):
        return 'chybí data-raw/postavy-rb (stahni.py, prevod.py, upravy.py, brasna.py)'
    if not (MEZI_MH / 'tela-topologie.npz').is_file():
        return 'chybí data-raw/postavy-mh/mezi (E144)'
    return ''


@unittest.skipIf(duvod_bez_dat(), duvod_bez_dat() or 'data jsou')
class ZDatTest(unittest.TestCase):
    def test_dve_sestaveni_davaji_stejne_bajty(self):
        with tempfile.TemporaryDirectory() as tmp:
            prvni = kandidat.sestav_kandidata(Path(tmp) / 'a', vypis=lambda *_: None)
            vzor = kandidat.KANDIDAT
            if not all((vzor / s).is_file() for s in prvni):
                vzor = Path(tmp) / 'b'
                kandidat.sestav_kandidata(vzor, vypis=lambda *_: None)
            for soubor, otisk in prvni.items():
                with self.subTest(soubor=soubor):
                    self.assertEqual(hashlib.sha256((vzor / soubor).read_bytes()).hexdigest(), otisk)
            for soubor, cil in prevezmi.SOUBORY.items():
                if (PUBLIC / cil).is_file():
                    with self.subTest(public=cil):
                        self.assertEqual(hashlib.sha256((PUBLIC / cil).read_bytes()).hexdigest(), prvni[soubor])

    def test_referencni_hustota_chodcu_e144(self):
        """HUSTOTA_OBLICEJ a HUSTOTA_TRUP odpovídají chodcům E144: kůže hlavy (L0 obou pohlaví) a oblečení
        na hrudníku (průměr devíti oděvů) v pixelech atlasu E144."""
        from postavy_mh import atlas as atlas_mh
        from postavy_mh import sestav as sestav_mh
        zdroje, _, _ = atlas_mh.nacti_zdroje(sestav_mh.DATA, MEZI_MH, sestav_mh.MANIFEST)
        G, _ = atlas_mh.rozvrhni(zdroje)
        S = {z.klic: atlas_mh.rozmer_zdroje(z, G) for z in zdroje}
        topo = npz.nacti_npz(MEZI_MH / 'tela-topologie.npz')
        obliceje = []
        for proxy, typ, pohlavi in (('male1591', 'M1', 'muz'), ('female1605', 'Z1', 'zena')):
            P = npz.nacti_npz(MEZI_MH / f'telo-{typ}.npz')['L0']
            troj = topo[f'{proxy}_troj'].astype(np.int64)
            uv = topo[f'{proxy}_uv'][topo[f'{proxy}_troj_uv'].astype(np.int64)]
            vyber = (topo[f'{proxy}_dil'][troj] == atlas_rb.DIL_HLAVA).all(axis=1)
            obliceje.append(atlas_rb.hustota(P, troj[vyber], uv[vyber] * S[f'kuze-{pohlavi}-young']))
        trupy = []
        for z in zdroje:
            if z.druh != 'obleceni' or z.klic == 'kosile-hrdiny':
                continue
            d = npz.nacti_npz(MEZI_MH / f'kus-{z.klic.split("-", 1)[1]}.npz')
            troj = d['L0_troj'].astype(np.int64)
            vyber = (d['L0_dil'][troj] == atlas_rb.DIL_HRUDNIK).all(axis=1)
            trupy.append(atlas_rb.hustota(d['L0_polohy'], troj[vyber], d['L0_uv'][troj[vyber]] * S[z.klic]))
        self.assertEqual(len(trupy), 9)
        self.assertAlmostEqual(float(np.mean(obliceje)) / atlas_rb.HUSTOTA_OBLICEJ, 1.0, delta=0.01)
        self.assertAlmostEqual(float(np.mean(trupy)) / atlas_rb.HUSTOTA_TRUP, 1.0, delta=0.01)


if __name__ == '__main__':
    unittest.main()
