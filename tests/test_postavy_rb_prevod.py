"""Převod postav Rocketbox do klidové pózy hry (E145, krok 2): tools/postavy_rb/prevod.py.

Čisté funkce (díly kostí, póza, vyrovnání, váhy) se zkoušejí na umělé kostře Bip01 bez dat.
Když jsou v data-raw/postavy-rb/mezi uložené výsledky převodu, ověří se na nich kritéria zadání:
výška ± 1 cm, kotník pod kyčlí, nejvýš 4 vlivy se součtem 255, stropy úrovní a kvádry s ≥ 90 %
vrcholů dílu. S Blenderem (BLENDER_PYTHON) se jedna postava převede znovu dvakrát a ověří se shoda bajtů.
"""

import json
import math
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from postavy_mh import npz  # noqa: E402
from postavy_mh import telo as tela  # noqa: E402
from postavy_rb import ostrovy  # noqa: E402
from postavy_rb import prevod  # noqa: E402
from postavy_rb import stahni  # noqa: E402

MEZI = ROOT / 'data-raw' / 'postavy-rb' / 'mezi'
ZDROJE = ROOT / 'data-raw' / 'postavy-rb' / 'zdroje'
MIMIKA = ('MJaw', 'MBottomLip', 'RMasseter', 'LCheek', 'REyeBlinkTop', 'MNose', 'LOuterEyebrow')


def kostra_bip01():
    """Umělá kostra Bip01 v A-póze (souřadnice hry, podle Police_Male_03): (jména, rodiče, hlavy)."""
    jmena, rodic, hlavy = [], [], []

    def pridej(jmeno, nadrazena, bod):
        jmena.append(jmeno)
        rodic.append(jmena.index(nadrazena) if nadrazena else -1)
        hlavy.append(np.asarray(bod, dtype=np.float64))

    pridej('Bip01 Pelvis', None, (0, 0.895, 0))
    pridej('Bip01 Spine', 'Bip01 Pelvis', (0, 1.015, -0.002))
    pridej('Bip01 Spine1', 'Bip01 Spine', (0, 1.168, -0.009))
    pridej('Bip01 Spine2', 'Bip01 Spine1', (0, 1.321, -0.02))
    pridej('Bip01 Neck', 'Bip01 Spine2', (0, 1.521, -0.012))
    pridej('Bip01 Head', 'Bip01 Neck', (0, 1.587, 0.008))
    pridej('Bip01 LEye', 'Bip01 Head', (0.032, 1.686, 0.094))
    pridej('Bip01 REye', 'Bip01 Head', (-0.032, 1.686, 0.094))
    for jmeno in MIMIKA:
        pridej('Bip01 ' + jmeno, 'Bip01 Head', (0.0, 1.62, 0.08))
    for s, p in ((1, 'L'), (-1, 'R')):
        def n(x):
            return f'Bip01 {p} {x}'
        pridej(n('Clavicle'), 'Bip01 Neck', (0.073 * s, 1.459, -0.024))
        pridej(n('UpperArm'), n('Clavicle'), (0.21 * s, 1.428, -0.025))
        pridej(n('Forearm'), n('UpperArm'), (0.416 * s, 1.23, -0.019))
        ruka = np.array((0.588 * s, 1.046, 0.081))
        pridej(n('Hand'), n('Forearm'), ruka)
        klouby = {0: (0.60, 1.02, 0.125), 1: (0.638, 0.981, 0.133), 2: (0.645, 0.975, 0.105),
                  3: (0.643, 0.974, 0.087), 4: (0.64, 0.973, 0.068)}
        for prst, (x, y, z) in klouby.items():
            zacatek = np.array((x * s, y, z))
            smer_prstu = (zacatek - ruka) / np.linalg.norm(zacatek - ruka)
            pridej(n(f'Finger{prst}'), n('Hand'), zacatek)
            pridej(n(f'Finger{prst}1'), n(f'Finger{prst}'), zacatek + 0.04 * smer_prstu)
            pridej(n(f'Finger{prst}2'), n(f'Finger{prst}1'), zacatek + 0.07 * smer_prstu)
        pridej(n('Thigh'), 'Bip01 Spine', (0.088 * s, 0.895, 0.0))
        pridej(n('Calf'), n('Thigh'), (0.109 * s, 0.497, 0.016))
        pridej(n('Foot'), n('Calf'), (0.117 * s, 0.102, -0.015))
        pridej(n('Toe0'), n('Foot'), (0.151 * s, 0.002, 0.119))
    return jmena, np.array(rodic), np.array(hlavy)


def do_blenderu(P):
    """Inverze prevod.na_hru: hra (x, y, z) → Blender (x, −z, y)."""
    return np.asarray(P) @ prevod.BLENDER_NA_HRU


def umela_postava(meritko=0.85):
    """Pole jako z bpy-<klíč>.npz: čtyřstěn u hlavy každé kosti, váha 1 té kosti, plus volný vrchol.

    Výchozí měřítko 0,85 dá postavu asi 1,45 m vysokou, kterou převod zvětší na dolní mez 1,60 m.
    """
    jmena, rodic, hlavy = kostra_bip01()
    hlavy = hlavy * meritko
    P, troj, W, material = [], [], [], []
    ctyrsten = np.array([[0.02, 0, 0], [-0.02, 0, 0], [0, 0.02, 0.0], [0, 0, 0.02]])
    for j, h in enumerate(hlavy):
        zaklad = len(P)
        P.extend(h + ctyrsten)
        w = np.zeros(len(jmena))
        w[j] = 1.0
        W.extend([w] * 4)
        troj.extend([[zaklad, zaklad + 1, zaklad + 2], [zaklad, zaklad + 1, zaklad + 3],
                     [zaklad, zaklad + 2, zaklad + 3], [zaklad + 1, zaklad + 2, zaklad + 3]])
        material.extend([1 if jmena[j] == 'Bip01 Head' else 0] * 4)
    P.append((5.0, 5.0, 5.0))  # volný vrchol bez vah, který převod vynechá
    W.append(np.zeros(len(jmena)))
    P, troj, W = np.array(P), np.array(troj), np.array(W)
    T = len(troj)
    uv = np.zeros((T, 3, 2))
    z = {'kosti': np.array(jmena), 'rodic': rodic.astype(np.int32), 'hlavy': do_blenderu(hlavy),
         'materialy': np.array(['x_body', 'x_head']), 'textury': np.array(['x_body', 'x_head'])}
    for u in ('H',) + prevod.UROVNE:
        z.update({f'{u}_polohy': do_blenderu(P), f'{u}_troj': troj.astype(np.int32), f'{u}_uv': uv,
                  f'{u}_material': np.array(material, dtype=np.int32), f'{u}_vahy': W})
    return z


class DilyKostiTest(unittest.TestCase):
    def test_strana_a_dil(self):
        jmena, rodic, _ = kostra_bip01()
        mapa = prevod.mapa_dilu(jmena, rodic)
        self.assertTrue(np.all(mapa.sum(axis=1) == 1))
        dil = {j: prevod.DILY[int(np.argmax(mapa[i]))] for i, j in enumerate(jmena)}
        ocekavane = {'Bip01 Pelvis': 'panev', 'Bip01 Spine': 'hrudnik', 'Bip01 Spine2': 'hrudnik',
                     'Bip01 L Clavicle': 'hrudnik', 'Bip01 Neck': 'hlava', 'Bip01 Head': 'hlava',
                     'Bip01 LEye': 'hlava', 'Bip01 MJaw': 'hlava', 'Bip01 RMasseter': 'hlava',
                     'Bip01 L UpperArm': 'paze1', 'Bip01 R UpperArm': 'paze-1', 'Bip01 L Forearm': 'predlokti1',
                     'Bip01 R Hand': 'predlokti-1', 'Bip01 L Finger32': 'predlokti1', 'Bip01 R Thigh': 'stehno-1',
                     'Bip01 L Calf': 'lytko1', 'Bip01 R Foot': 'lytko-1', 'Bip01 L Toe0': 'lytko1'}
        for jmeno, ocekavany in ocekavane.items():
            self.assertEqual(dil[jmeno], ocekavany, jmeno)
        self.assertEqual(prevod.strana_kosti('Bip01 LEye'), (0, 'LEye'))
        self.assertEqual(prevod.strana_kosti('Bip01 R Finger01'), (-1, 'Finger01'))

    def test_neznama_kost_se_odmitne(self):
        for jmeno in ('Bip01 L Tail', 'Bip01 Ponytail', 'Root'):
            with self.subTest(jmeno), self.assertRaises(prevod.ChybaPrevodu):
                prevod.dil_kosti(jmeno, [])

    def test_vahy_dilu_a_vrchol_bez_vahy(self):
        mapa = np.zeros((3, len(prevod.DILY)))
        mapa[0, 0] = mapa[1, 1] = mapa[2, 1] = 1.0
        W = np.array([[0.5, 0.25, 0.25], [0.0, 2.0, 2.0]])
        W11 = prevod.vahy_dilu(W, mapa)
        np.testing.assert_allclose(W11[:, :2], [[0.5, 0.5], [0.0, 1.0]])
        with self.assertRaises(prevod.ChybaPrevodu):
            prevod.vahy_dilu(np.zeros((1, 3)), mapa)

    def test_volne_vrcholy_se_vynechaji(self):
        P = np.arange(15.0).reshape(5, 3)
        W = np.eye(5)
        P2, troj2, W2 = prevod.bez_volnych(P, np.array([[4, 1, 3]]), W)
        np.testing.assert_array_equal(P2, P[[1, 3, 4]])
        np.testing.assert_array_equal(troj2, [[2, 0, 1]])
        np.testing.assert_array_equal(W2, W[[1, 3, 4]])

    def test_spatna_orientace_se_odmitne(self):
        jmena, rodic, hlavy = kostra_bip01()
        zrcadlo = hlavy * [-1, 1, 1]
        with self.assertRaisesRegex(prevod.ChybaPrevodu, 'orientaci'):
            prevod.over_orientaci(prevod.Kostra(jmena, rodic, zrcadlo))
        otocena = hlavy * [-1, 1, -1]  # postava hledí dozadu
        with self.assertRaisesRegex(prevod.ChybaPrevodu, 'orientaci'):
            prevod.over_orientaci(prevod.Kostra(jmena, rodic, otocena))
        prevod.over_orientaci(prevod.Kostra(jmena, rodic, hlavy))


class PozaTest(unittest.TestCase):
    def setUp(self):
        self.k = prevod.Kostra(*kostra_bip01())
        self.konce = prevod.konce_kosti(self.k)

    def test_cile_pozy(self):
        k = self.k
        for pohlavi, ven in (('muz', 7.0), ('zena', 9.0)):
            poza = tela.poza_pro(pohlavi)
            stehno = prevod.uhly_stehen(poza, k, self.konce, 1.0)
            R, t, zkrut = prevod.pozuj(k, self.konce, poza, stehno)
            nove = tela.otoc_kosti(R, t, k.hlavy)
            for s in (1, -1):
                with self.subTest(pohlavi=pohlavi, strana=s):
                    def smer(a, b):
                        d = nove[k.i(k.strana(s, b))] - nove[k.i(k.strana(s, a))]
                        return d / np.linalg.norm(d)
                    np.testing.assert_allclose(smer('UpperArm', 'Forearm'), tela.smer(ven, 2.0, s), atol=1e-9)
                    np.testing.assert_allclose(smer('Forearm', 'Hand'), tela.smer(ven, 12.0, s), atol=1e-9)
                    np.testing.assert_allclose(smer('Calf', 'Foot'), tela.smer(0.0, -1.0, s), atol=1e-9)
                    # Dlaň k tělu: normála dlaně kolmo k předloktí míří k ose těla (−strana·x).
                    osa = tela.smer(ven, 12.0, s)
                    n = R[k.i(k.strana(s, 'Hand'))] @ prevod.normala_dlane(k, k.hlavy, s)
                    n = n - osa * (n @ osa)
                    cil = np.array([-s, 0.0, 0.0]) - osa * (-s * osa[0])
                    self.assertGreater(n @ cil / np.linalg.norm(n) / np.linalg.norm(cil), 1 - 1e-9)
                    self.assertLess(abs(zkrut[s]), 90.0)
                    # Kotník 1 cm vně pod kyčlí, chodidlo drží natočení.
                    dx = nove[k.i(k.strana(s, 'Foot'))][0] - nove[k.i(k.strana(s, 'Thigh'))][0]
                    self.assertAlmostEqual(s * dx, poza.kotnik_pod_kycli, places=9)
                    np.testing.assert_allclose(R[k.i(k.strana(s, 'Foot'))], np.eye(3))
                    np.testing.assert_allclose(R[k.i(k.strana(s, 'Clavicle'))], np.eye(3))
            for jmeno in ('Bip01 Pelvis', 'Bip01 Spine2', 'Bip01 Head', 'Bip01 LEye', 'Bip01 MJaw'):
                np.testing.assert_allclose(R[k.i(jmeno)], np.eye(3))
                np.testing.assert_allclose(nove[k.i(jmeno)], k.h(jmeno))

    def test_prsty_drzi_tvar_ruky(self):
        k = self.k
        poza = tela.poza_pro('muz')
        R, t, _ = prevod.pozuj(k, self.konce, poza, prevod.uhly_stehen(poza, k, self.konce, 1.0))
        for s in (1, -1):
            ruka = R[k.i(k.strana(s, 'Hand'))]
            for prst in range(5):
                for clanek in ('', '1', '2'):
                    np.testing.assert_allclose(R[k.i(k.strana(s, f'Finger{prst}{clanek}'))], ruka)

    def test_vyrovnani_a_orez_vysky(self):
        k = self.k
        for vyska, ocekavane in ((1.75, 1.0), (2.0, 1.9 / 2.0), (1.5, 1.6 / 1.5)):
            P = np.array([[0.0, 0.2, 0.0], [0.0, 0.2 + vyska, 0.0]])
            meritko, posun = prevod.vyrovnani(P, k, k.hlavy)
            self.assertAlmostEqual(meritko, ocekavane)
            Q = meritko * P + posun
            self.assertAlmostEqual(Q[0, 1], 0.0)
            self.assertAlmostEqual(Q[1, 1], min(max(vyska, 1.6), 1.9))
        kotniky = 0.5 * (k.h('Bip01 L Foot') + k.h('Bip01 R Foot'))
        meritko, posun = prevod.vyrovnani(np.array([[0, 0, 0], [0, 1.8, 0]]), k, k.hlavy)
        self.assertAlmostEqual(meritko * kotniky[0] + posun[0], 0.0)
        self.assertAlmostEqual(meritko * k.h('Bip01 L Thigh')[2] + posun[2], 0.0)


class PrevodUmelePostavyTest(unittest.TestCase):
    def test_umela_postava(self):
        pole, zprava = prevod.preved_postavu(umela_postava(), 'muz')
        # Umělá postava je nižší než 1,60 m: měřítko ji zvětší na dolní mez.
        self.assertGreater(zprava['meritko'], 1.0)
        self.assertAlmostEqual(zprava['vyska'], 1.6, places=4)
        for u in ('H',) + prevod.UROVNE:
            P = pole[f'{u}_polohy']
            self.assertEqual(len(P), len(umela_postava()['H_polohy']) - 1)  # bez volného vrcholu
            self.assertAlmostEqual(float(P[:, 1].min()), 0.0, places=9)
            self.assertTrue(np.all(pole[f'{u}_vahy'].astype(int).sum(axis=1) == 255))
            self.assertEqual(pole[f'{u}_kosti'].shape[1], 4)
        jmena = [str(j) for j in pole['kostra_jmena']]
        self.assertEqual(jmena, list(tela.JMENA_KOSTRY))
        for s in ('1', '-1'):
            self.assertAlmostEqual(zprava['kotnik_pod_kycli'][s], 0.01, places=4)
        self.assertTrue(all(p >= 0.9 for p in zprava['kvadry_podil'].values()))
        self.assertEqual(zprava['nesymetrie_kostry_mm'], 0.0)

    def test_stary_vysledek_blenderu_se_odmitne(self):
        manifest = stahni.nacti_manifest()
        with tempfile.TemporaryDirectory() as docasna:
            zdroje = Path(docasna) / 'zdroje'
            fbx = stahni.cil_souboru(zdroje, manifest['postavy']['ridic']['soubory'][0]['cesta'])
            fbx.parent.mkdir(parents=True)
            fbx.write_bytes(b'fbx')
            cesta = Path(docasna) / 'bpy-ridic.npz'
            parametry = '{"bpy": [5, 3, 0]}'
            # Otisk zahrnuje FBX, modul ostrovů UV, skript Blenderu a pravidla vynechání postavy.
            spravny = npz.otisk_blenderu([fbx, Path(ostrovy.__file__)], prevod.BLENDER_SKRIPT,
                                         'ridic\n' + prevod.text_pravidel('ridic'), parametry)
            npz.uloz_npz(cesta, {'vstup': np.array(spravny), 'parametry': np.array(parametry)})
            prevod.nacti_bpy(cesta, manifest, zdroje, 'ridic')
            # Jiná pravidla vynechání (jiný soubor úprav) dělají výsledek zastaralým.
            jine = Path(docasna) / 'upravy.json'
            data = json.loads(prevod.UPRAVY.read_text(encoding='utf-8'))
            data['vynechat']['ridic'] = data['vynechat']['ridic'][:1]
            jine.write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
            with self.assertRaisesRegex(prevod.ChybaPrevodu, 'starších vstupů'):
                prevod.nacti_bpy(cesta, manifest, zdroje, 'ridic', upravy=jine)
            fbx.write_bytes(b'jine fbx')
            with self.assertRaisesRegex(prevod.ChybaPrevodu, 'starších vstupů'):
                prevod.nacti_bpy(cesta, manifest, zdroje, 'ridic')
            with self.assertRaisesRegex(prevod.ChybaPrevodu, 'Chybí'):
                prevod.nacti_bpy(Path(docasna) / 'neni.npz', manifest, zdroje, 'ridic')


def over_vysledek(test, klic, pole, zprava):
    """Kritéria zadání E145, krok 2, pro jednu převedenou postavu."""
    test.assertLessEqual(abs(zprava['vyska'] - min(max(zprava['vyska_puvodni'], 1.6), 1.9)), 0.01)
    for s in ('1', '-1'):
        test.assertAlmostEqual(zprava['kotnik_pod_kycli'][s], 0.01, delta=0.001)
    for u in ('H',) + prevod.UROVNE:
        vahy = pole[f'{u}_vahy'].astype(np.int64)
        test.assertEqual(vahy.shape[1], 4)
        test.assertTrue(np.all(vahy.sum(axis=1) == 255), f'{klic} {u}')
        test.assertTrue(np.all(pole[f'{u}_kosti'] < len(prevod.DILY)))
        # Zem určuje plná síť; zjednodušené úrovně se od ní liší nejvýš o 2 mm.
        test.assertAlmostEqual(float(pole[f'{u}_polohy'][:, 1].min()), 0.0, delta=1e-9 if u == 'H' else 0.002)
        test.assertEqual(int(pole[f'{u}_troj'].max()) + 1, len(pole[f'{u}_polohy']))
    for u in prevod.UROVNE:
        test.assertLessEqual(len(pole[f'{u}_troj']), prevod.STROPY[u], f'{klic} {u}')
        test.assertGreaterEqual(len(pole[f'{u}_troj']), 0.95 * prevod.STROPY[u], f'{klic} {u}')
    test.assertTrue(all(p >= 0.9 for p in zprava['kvadry_podil'].values()), (klic, zprava['kvadry_podil']))
    kostra = dict(zip([str(j) for j in pole['kostra_jmena']], pole['kostra']))
    test.assertEqual(sorted(kostra), sorted(tela.JMENA_KOSTRY))
    test.assertGreater(kostra['temeno'][1], kostra['oko1'][1])
    test.assertGreater(kostra['krk'][1], kostra['pas'][1])
    test.assertGreater(kostra['pas'][1], kostra['panev'][1])
    test.assertGreater(kostra['oko1'][2], kostra['krk'][2])  # oči vpředu


class UlozenyPrevodTest(unittest.TestCase):
    def test_ulozene_vysledky_splnuji_zadani(self):
        zprava = MEZI / 'prevod-zprava.json'
        if not zprava.is_file():
            self.skipTest('Převod neproběhl (python3 -I tools/postavy_rb/prevod.py --bpy-python …).')
        zprava = json.loads(zprava.read_text(encoding='utf-8'))
        manifest = stahni.nacti_manifest()
        self.assertEqual(sorted(zprava['postavy']), sorted(manifest['postavy']))
        for klic in sorted(manifest['postavy']):
            with self.subTest(klic):
                over_vysledek(self, klic, npz.nacti_npz(MEZI / f'prevod-{klic}.npz'), zprava['postavy'][klic])


class PrevodBlenderTest(unittest.TestCase):
    def test_prevod_je_opakovatelny(self):
        if not os.environ.get('BLENDER_PYTHON'):
            self.skipTest('Blender není k dispozici (nastav BLENDER_PYTHON).')
        if not ZDROJE.is_dir():
            self.skipTest('Podklady nejsou stažené (python3 -I tools/postavy_rb/stahni.py).')
        otisky = []
        for _ in range(2):
            with tempfile.TemporaryDirectory() as docasna:
                (Path(docasna) / 'zdroje').symlink_to(ZDROJE, target_is_directory=True)
                vysledek = subprocess.run(
                    [sys.executable, '-I', str(ROOT / 'tools' / 'postavy_rb' / 'prevod.py'), '--bpy-python',
                     os.environ['BLENDER_PYTHON'], '--cil', docasna, '--jen', 'ridicka'],
                    capture_output=True, text=True, cwd=ROOT)
                self.assertEqual(vysledek.returncode, 0, vysledek.stdout[-2000:] + vysledek.stderr[-2000:])
                mezi = Path(docasna) / 'mezi'
                zprava = json.loads((mezi / 'prevod-zprava.json').read_text(encoding='utf-8'))
                over_vysledek(self, 'ridicka', npz.nacti_npz(mezi / 'prevod-ridicka.npz'),
                              zprava['postavy']['ridicka'])
                otisky.append([(mezi / j).read_bytes() for j in ('bpy-ridicka.npz', 'prevod-ridicka.npz')])
        self.assertEqual(otisky[0], otisky[1])


if __name__ == '__main__':
    unittest.main()
