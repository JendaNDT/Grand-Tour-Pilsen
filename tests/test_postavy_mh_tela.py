"""Typy těl z MakeHuman (E144, krok 3): tools/postavy_mh/telo.py, pack.py, npz.py a sestav.py.

Testy pro CI běží bez stažených dat na malé syntetické kostře a síti a na syntetických souborech MHP1,
OBJ, rigu, vah a macro.json (přepózování LBS, kvantizace vah do u8, napasování mhclo, ověření otisků
proti manifestu, vzdálenosti a průniky, UV podle švů, čtení a odmítnutí poškozených souborů).
Když jsou podklady rozbalené v data-raw/postavy-mh/rozbaleno, sestaví se všech 13 typů do dočasné
složky a ověří se výšky, póza, klouby (i nezávisle proti poloze kostí výchozího člověka v rigu),
kvádry dílů, váhy, převrácené trojúhelníky, odstup rukou od těla, UV a to, že dva běhy dají bajtově
stejné soubory.
"""

import copy
import dataclasses
import gzip
import hashlib
import json
import math
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from postavy_mh import npz  # noqa: E402
from postavy_mh import pack as packy  # noqa: E402
from postavy_mh import sestav  # noqa: E402
from postavy_mh import stahni  # noqa: E402
from postavy_mh import telo  # noqa: E402

MANIFEST = ROOT / 'tools' / 'postavy-mh.json'
ROZBALENO = ROOT / 'data-raw' / 'postavy-mh' / 'rozbaleno'
SKRIPT = ROOT / 'tools' / 'postavy_mh' / 'sestav.py'

# Tabulka typů ze zadání docs/codex/E144.md: věk, váha, svaly, výška (m). M2 a Z2 jsou reference.
TABULKA = {
    'M1': ('muz', 0.45, 0.30, 0.50, 1.82), 'M2': ('muz', 0.50, 0.50, 0.50, 1.78),
    'M3': ('muz', 0.62, 0.78, 0.50, 1.77), 'M4': ('muz', 0.65, 0.55, 0.45, 1.75),
    'M5': ('muz', 0.85, 0.55, 0.40, 1.72), 'M6': ('muz', 0.50, 0.45, 0.60, 1.90),
    'Z1': ('zena', 0.45, 0.30, 0.50, 1.70), 'Z2': ('zena', 0.50, 0.50, 0.50, 1.66),
    'Z3': ('zena', 0.62, 0.75, 0.45, 1.65), 'Z4': ('zena', 0.65, 0.55, 0.45, 1.63),
    'Z5': ('zena', 0.85, 0.55, 0.40, 1.60), 'Z6': ('zena', 0.50, 0.45, 0.55, 1.77),
    'hrdina': ('muz', 0.50, 0.50, 0.55, 1.80),
}
# Jména bodů kostry, která čte src/entities/character-skeleton.js (krok 2).
KOSTRA_HRY = {'panev', 'pas', 'krk', 'temeno', 'oko1', 'oko-1', 'rameno1', 'rameno-1', 'loket1', 'loket-1',
              'zapesti1', 'zapesti-1', 'dlan-1', 'kycel1', 'kycel-1', 'koleno1', 'koleno-1', 'kotnik1',
              'kotnik-1'}


def uhel(a, b):
    """Úhel dvou vektorů ve stupních."""
    a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    return math.degrees(math.acos(max(-1.0, min(1.0, a @ b / np.linalg.norm(a) / np.linalg.norm(b)))))


def jednotkovy(v):
    v = np.asarray(v, dtype=float)
    return v / np.linalg.norm(v)


# ------------------------------------------------------------------- tabulka typů a makro ---

class TabulkaTypu(unittest.TestCase):
    def setUp(self):
        self.manifest = json.loads(MANIFEST.read_text(encoding='utf-8'))

    def test_manifest_obsahuje_presne_tabulku_ze_zadani(self):
        typy = self.manifest['typy']
        self.assertEqual(set(typy), set(TABULKA))
        for jmeno, (pohlavi, vek, vaha, svaly, vyska) in TABULKA.items():
            t = typy[jmeno]
            with self.subTest(typ=jmeno):
                self.assertEqual((t['pohlavi'], t['vek'], t['vaha'], t['svaly'], t['vyska']),
                                 (pohlavi, vek, vaha, svaly, vyska))
                self.assertEqual(t['kuze'], 'young' if vek <= 0.65 else 'old')
                self.assertEqual(t['reference'], jmeno in ('M2', 'Z2'))
                self.assertIsInstance(t['popis'], str)
        self.assertEqual(telo.over_typy(typy), [])
        self.assertEqual([t.id for t in telo.typy_z_manifestu(self.manifest)], sorted(TABULKA))

    def test_manifest_s_tabulkou_projde_overenim_zdroju(self):
        self.assertEqual(stahni.over_manifest(self.manifest), [])

    def test_vadna_tabulka_typu_se_odmitne(self):
        def chyby(uprava):
            typy = copy.deepcopy(self.manifest['typy'])
            uprava(typy)
            return telo.over_typy(typy)

        self.assertTrue(chyby(lambda t: t['M5'].update(kuze='young')))  # věk 0,85 → old
        self.assertTrue(chyby(lambda t: t['M1'].update(reference=True)))  # dvě reference mužů
        self.assertTrue(chyby(lambda t: t['Z2'].update(reference=False)))  # žádná reference žen
        self.assertTrue(chyby(lambda t: t['M1'].update(svaly=0.9)))
        self.assertTrue(chyby(lambda t: t['M1'].update(vyska=2.5)))
        self.assertTrue(chyby(lambda t: t['M1'].update(vek=float('nan'))))
        self.assertTrue(chyby(lambda t: t['M1'].update(vaha=True)))
        self.assertTrue(chyby(lambda t: t['M1'].update(pohlavi='dite')))
        self.assertTrue(chyby(lambda t: t.update({'../x': dict(t['M1'], reference=False)})))
        self.assertTrue(telo.over_typy({}))
        with self.assertRaises(telo.ChybaDat):
            telo.typy_z_manifestu({'typy': {'M1': {'vek': 0.45}}})

    def test_makro_slozky_po_castech_linearne(self):
        def slozky(nazev, hodnota):
            return {jmeno: round(vaha, 9) for jmeno, vaha in telo.slozky_makra(nazev, hodnota)}

        self.assertEqual(slozky('age', 0.45), {'child': 0.16, 'young': 0.84})  # úsek dítě–mladý
        self.assertEqual(slozky('age', 0.5), {'young': 1.0})
        self.assertEqual(slozky('age', 0.85), {'young': 0.3, 'old': 0.7})
        self.assertEqual(slozky('gender', 1.0), {'male': 1.0})
        self.assertEqual(slozky('gender', 0.0), {'female': 1.0})
        self.assertEqual(slozky('weight', 0.78), {'averageweight': 0.44, 'maxweight': 0.56})
        self.assertEqual(slozky('muscle', 0.4), {'minmuscle': 0.2, 'averagemuscle': 0.8})
        self.assertEqual(slozky('height', 0.5), {})  # výchozí výška nemá target
        with self.assertRaises(telo.ChybaDat):
            telo.slozky_makra('age', 1.2)

    def test_makro_targety_maji_soucet_vah_jedna_a_prsa_jen_u_zen(self):
        typy = {t.id: t for t in telo.typy_z_manifestu(self.manifest)}
        for jmeno in ('M1', 'Z3', 'M5'):
            seznam = telo.makro_targety(typy[jmeno].makro())
            skupiny = {}
            for rel, vaha in seznam:
                skupina = 'rasa' if rel.count('-') == 2 and rel.startswith('macrodetails/') else rel.split('-')[0]
                skupiny[skupina] = skupiny.get(skupina, 0.0) + vaha
            with self.subTest(typ=jmeno):
                for skupina, soucet in skupiny.items():
                    self.assertAlmostEqual(soucet, 1.0, places=12, msg=skupina)
                prsa = [rel for rel, _ in seznam if rel.startswith('breast/')]
                self.assertEqual(bool(prsa), jmeno.startswith('Z'))
                self.assertFalse([rel for rel, _ in seznam if '/height/' in rel or '/proportions/' in rel])
        m1 = dict(telo.makro_targety(typy['M1'].makro()))
        self.assertAlmostEqual(m1['macrodetails/caucasian-male-young.target.gz'], 0.84 / 3)
        self.assertAlmostEqual(m1['macrodetails/asian-male-child.target.gz'], 0.16 / 3)
        self.assertAlmostEqual(
            m1['macrodetails/universal-male-young-averagemuscle-minweight.target.gz'], 0.84 * 0.4)

    def test_target_s_vadnym_obsahem_se_odmitne(self):
        dobry = gzip.compress(b'# komentar\n0 0.1 0.2 0.3\n2 -1 0 1e-3\n')
        indexy, posuny = telo.precti_target(dobry, 3)
        self.assertEqual(indexy.tolist(), [0, 2])
        np.testing.assert_allclose(posuny, [[0.1, 0.2, 0.3], [-1, 0, 1e-3]])
        for vadny in (b'3 0 0 0\n', b'-1 0 0 0\n', b'0 nan 0 0\n', b'0 1 2\n', b'0 1000 0 0\n'):
            with self.subTest(obsah=vadny), self.assertRaises(telo.ChybaDat):
                telo.precti_target(gzip.compress(vadny), 3)
        with self.assertRaises(telo.ChybaDat):
            telo.precti_target(b'neni gzip', 3)
        with self.assertRaises(telo.ChybaDat):
            telo.precti_target(gzip.compress(b'0' * (telo.MAX_TARGET + 1)), 3)


# ------------------------------------------------------------------------- soubory MHP1 ---

ZAKLADNI = np.array([[0, 0, 0], [2, 0, 0], [0, 4, 0], [0, 0, 8], [1, 1, 1]], dtype=np.float64)


def vzorovy_pack():
    """Meta a pole malého kusu se 4 vrcholy (čtyřúhelník a trojúhelník) nad základní sítí ZAKLADNI."""
    meta = {'id': 'zkouska', 'kind': 'proxy', 'vertexCount': 4,
            'scale': [[0, 1, 1.0], [0, 2, 2.0], [0, 3, 2.0]]}  # měřítko os x 2, y 2, z 4
    pole = {
        'refs': ('Uint32Array', [0, 1, 2, 1, 2, 3, 4, 0, 1, 3, 3, 3]),
        'weights': ('Float32Array', [1, 0, 0, 0.5, 0.25, 0.25, 1.5, -0.25, -0.25, 0.25, 0.25, 0.5]),
        'offsets': ('Float32Array', [0, 0, 0, 0.125, 0.25, 0.375, 0, 0, -0.5, -1, 0, 0]),
        'faceSizes': ('Uint8Array', [4, 3]),
        'faceVerts': ('Uint32Array', [0, 1, 2, 3, 1, 2, 3]),
        'faceUVs': ('Uint32Array', [0, 1, 2, 3, 1, 2, 3]),
        'uvs': ('Float32Array', [0, 0, 1, 0, 1, 1, 0, 1]),
        'deleteVerts': ('Uint32Array', [1, 2]),
    }
    return meta, pole


def bajty_mhp1(meta, pole, uprav_popisy=None):
    """Rozbalený obsah MHP1. Pole jsou zarovnaná na 4 B, uprav_popisy smí změnit popisy polí v hlavičce."""
    binarni, popisy = bytearray(), []
    for jmeno, (typ, hodnoty) in pole.items():
        while len(binarni) % 4:
            binarni.append(0)
        data = np.asarray(hodnoty, dtype=packy.TYPY[typ]).tobytes()
        popisy.append({'name': jmeno, 'type': typ, 'offset': len(binarni), 'length': len(hodnoty)})
        binarni += data
    if uprav_popisy:
        uprav_popisy(popisy)
    hlavicka = json.dumps({'meta': meta, 'arrays': popisy}).encode('utf-8')
    return b'MHP1' + struct.pack('<I', len(hlavicka)) + hlavicka + bytes(binarni)


class SouboryPack(unittest.TestCase):
    def nacti(self, uprav_meta=None, uprav_pole=None, uprav_popisy=None):
        meta, pole = vzorovy_pack()
        if uprav_meta:
            uprav_meta(meta)
        if uprav_pole:
            uprav_pole(pole)
        return packy.precti(bajty_mhp1(meta, pole, uprav_popisy), len(ZAKLADNI))

    def test_precte_platny_soubor_i_pres_gzip_z_disku(self):
        p = self.nacti()
        self.assertEqual(p.pocet_vrcholu, 4)
        self.assertEqual(p.refs.dtype, np.int64)
        self.assertEqual(p.meritko, ((0, 1, 1.0), (0, 2, 2.0), (0, 3, 2.0)))
        self.assertEqual(p.skryte.tolist(), [1, 2])
        troj, troj_uv = packy.trojuhelniky(p)
        self.assertEqual(troj.tolist(), [[0, 1, 2], [0, 2, 3], [1, 2, 3]])
        self.assertEqual(troj_uv.tolist(), troj.tolist())
        with tempfile.TemporaryDirectory() as tmp:
            cesta = Path(tmp) / 'kus.pack'
            cesta.write_bytes(gzip.compress(bajty_mhp1(*vzorovy_pack())))
            z_disku = packy.nacti(cesta, len(ZAKLADNI))
        np.testing.assert_array_equal(z_disku.posuny, p.posuny)

    def test_napasovani_mhclo_s_meritkem_po_osach(self):
        p = self.nacti()
        np.testing.assert_allclose(packy.meritko_os(p, ZAKLADNI), [2.0, 2.0, 4.0])
        # v = Σ w · základ[refs] + posun · měřítko osy
        cekane = [[0, 0, 0],
                  [0.5 * 2 + 0.125 * 2, 0.25 * 4 + 0.25 * 2, 0.25 * 8 + 0.375 * 4],
                  [1.5 - 0.25 * 2, 1.5, 1.5 - 0.5 * 4],
                  [-1 * 2, 0, 8]]
        np.testing.assert_allclose(packy.napasuj(p, ZAKLADNI), cekane, atol=1e-6)
        # Zvětšená základní síť zvětší i posuny (měřítko se počítá z ní).
        np.testing.assert_allclose(packy.napasuj(p, 3 * ZAKLADNI), 3 * np.array(cekane), atol=1e-5)
        with self.assertRaises(packy.ChybaPacku):
            packy.napasuj(p, ZAKLADNI[:3])

    def test_prenos_vah_vynecha_zaporne_prispevky(self):
        p = self.nacti()
        W = np.array([[1, 0], [0, 1], [0.5, 0.5], [0, 1], [1, 0]], dtype=np.float64)
        vahy = packy.prenes_vahy(p, W)
        np.testing.assert_allclose(vahy.sum(axis=1), 1.0)
        np.testing.assert_allclose(vahy[0], [1, 0])
        np.testing.assert_allclose(vahy[1], [0.125, 0.875])
        np.testing.assert_allclose(vahy[2], [1, 0])  # záporné příspěvky refů 0 a 1 se nepočítají

    def test_poskozeny_soubor_se_odmitne(self):
        def popis(jmeno, **zmena):
            def uprav(popisy):
                for p in popisy:
                    if p['name'] == jmeno:
                        p.update(zmena)
            return uprav

        def pole(jmeno, index, hodnota):
            def uprav(p):
                typ, hodnoty = p[jmeno]
                hodnoty = list(hodnoty)
                hodnoty[index] = hodnota
                p[jmeno] = (typ, hodnoty)
            return uprav

        pripady = {
            'jiný typ pole refs': dict(uprav_popisy=popis('refs', type='Int32Array')),
            'neznámý typ': dict(uprav_popisy=popis('uvs', type='Float64Array')),
            'posun za koncem': dict(uprav_popisy=popis('uvs', offset=10 ** 6)),
            'délka přetéká': dict(uprav_popisy=popis('refs', length=2 ** 62)),
            'záporná délka': dict(uprav_popisy=popis('refs', length=-1)),
            'záporný posun': dict(uprav_popisy=popis('weights', offset=-4)),
            'posun není celé číslo': dict(uprav_popisy=popis('weights', offset=4.0)),
            'délka je bool': dict(uprav_popisy=popis('faceSizes', length=True)),
            'nezarovnaný posun': dict(uprav_popisy=popis('weights', offset=2)),
            'překryv polí': dict(uprav_popisy=lambda ps: ps[1].update(offset=ps[0]['offset'])),
            'pole dvakrát': dict(uprav_popisy=lambda ps: ps.append(dict(ps[-1]))),
            'chybí pole': dict(uprav_popisy=lambda ps: ps.pop()),
            'popis bez jména': dict(uprav_popisy=lambda ps: ps[0].pop('name')),
            'příliš mnoho polí': dict(uprav_popisy=lambda ps: ps.extend(
                {'name': f'x{i}', 'type': 'Uint8Array', 'offset': 0, 'length': 0} for i in range(60))),
            'ref mimo základní síť': dict(uprav_pole=pole('refs', 5, 5)),
            'stěna mimo vrcholy': dict(uprav_pole=pole('faceVerts', 2, 4)),
            'UV mimo souřadnice': dict(uprav_pole=pole('faceUVs', 2, 4)),
            'skrytý vrchol mimo síť': dict(uprav_pole=pole('deleteVerts', 0, 99)),
            'NaN v posunu': dict(uprav_pole=pole('offsets', 4, float('nan'))),
            'nekonečno v UV': dict(uprav_pole=pole('uvs', 0, float('inf'))),
            'váhy bez součtu 1': dict(uprav_pole=pole('weights', 0, 0.5)),
            'obří posun': dict(uprav_pole=pole('offsets', 0, 1e6)),
            'stěna se dvěma vrcholy': dict(uprav_pole=pole('faceSizes', 1, 2)),
            'součet velikostí nesedí': dict(uprav_pole=pole('faceSizes', 1, 4)),
            'počet vrcholů nesedí': dict(uprav_meta=lambda m: m.update(vertexCount=5)),
            'nulový počet vrcholů': dict(uprav_meta=lambda m: m.update(vertexCount=0)),
            'měřítko s nulou': dict(uprav_meta=lambda m: m['scale'][0].__setitem__(2, 0)),
            'měřítko mimo síť': dict(uprav_meta=lambda m: m['scale'][1].__setitem__(0, 5)),
            'měřítko není trojice': dict(uprav_meta=lambda m: m.update(scale=[[0, 1, 1.0]])),
            'měřítko s bool': dict(uprav_meta=lambda m: m['scale'][2].__setitem__(2, True)),
            'měřítko obří celé číslo': dict(uprav_meta=lambda m: m['scale'][2].__setitem__(2, 10 ** 400)),
            'měřítko NaN': dict(uprav_meta=lambda m: m['scale'][2].__setitem__(2, float('nan'))),
            'typ pole je seznam': dict(uprav_popisy=popis('uvs', type=['x'])),
            'typ pole je objekt': dict(uprav_popisy=popis('uvs', type={'a': 1})),
            'počet vrcholů obří': dict(uprav_meta=lambda m: m.update(vertexCount=10 ** 400)),
        }
        for nazev, uprava in pripady.items():
            with self.subTest(pripad=nazev), self.assertRaises(packy.ChybaPacku):
                self.nacti(**uprava)

    def test_poskozena_hlavicka_a_gzip_se_odmitnou(self):
        raw = bajty_mhp1(*vzorovy_pack())
        delka = struct.unpack_from('<I', raw, 4)[0]
        vadne = {
            'jiná značka': b'MHP0' + raw[4:],
            'krátký soubor': raw[:6],
            'obří hlavička': raw[:4] + struct.pack('<I', 2 ** 31) + raw[8:],
            'hlavička za koncem': raw[:4] + struct.pack('<I', len(raw)) + raw[8:],
            'nulová hlavička': raw[:4] + struct.pack('<I', 0) + raw[8:],
            'hlavička není JSON': raw[:8] + b'x' + raw[9:],
            'hlavička bez meta': (lambda h: b'MHP1' + struct.pack('<I', len(h)) + h + raw[8 + delka:])(
                json.dumps({'arrays': []}).encode()),
            'hluboce zanořená hlavička': b'MHP1' + struct.pack('<I', 100_000) + b'[' * 100_000,
            'hlavička není UTF-8': b'MHP1' + struct.pack('<I', 2) + b'\xff\xfe',
        }
        for nazev, data in vadne.items():
            with self.subTest(pripad=nazev), self.assertRaises(packy.ChybaPacku):
                packy.precti(data, len(ZAKLADNI))
        with self.assertRaises(packy.ChybaPacku):
            packy.precti(raw, 0)  # nesmyslný počet vrcholů základní sítě
        self.assertEqual(packy.rozbal_gzip(gzip.compress(raw)), raw)
        with self.assertRaises(packy.ChybaPacku):
            packy.rozbal_gzip(b'neni gzip')
        with self.assertRaises(packy.ChybaPacku):
            packy.rozbal_gzip(gzip.compress(raw)[:-6])  # useknutý
        with self.assertRaises(packy.ChybaPacku):
            packy.rozbal_gzip(gzip.compress(bytes(10_001)), limit=10_000)  # „gzip bomba“
        with tempfile.TemporaryDirectory() as tmp:
            velky = Path(tmp) / 'velky.pack'
            with open(velky, 'wb') as soubor:
                soubor.truncate(packy.MAX_SOUBOR + 1)
            with self.assertRaises(packy.ChybaPacku):
                packy.nacti(velky, len(ZAKLADNI))


# --------------------------------------------------------------------------- váhy v u8 ---

class KvantizaceVah(unittest.TestCase):
    def test_nahodne_vahy_maji_soucet_255_a_nejvys_ctyri_vlivy(self):
        rng = np.random.default_rng(144)
        W = rng.random((500, 11)) ** 4
        W[rng.random(W.shape) < 0.5] = 0.0
        W[np.arange(500), rng.integers(0, 11, 500)] += 0.01  # každý vrchol aspoň jeden vliv
        kosti, vahy = telo.kvantizuj_vahy(W)
        self.assertEqual((kosti.dtype, vahy.dtype, vahy.shape), (np.uint8, np.uint8, (500, 4)))
        self.assertTrue(np.all(vahy.astype(int).sum(axis=1) == 255))
        self.assertTrue(np.all((vahy > 0).sum(axis=1) <= 4))
        self.assertTrue(np.all(kosti < 11))
        self.assertTrue(np.all(kosti[vahy == 0] == 0))  # nevyužitá místa: kost 0, váha 0
        odchylka = np.abs(telo.rozbal_vahy(kosti, vahy, 11) - telo.orizni_vahy(W))
        self.assertLess(odchylka.max(), 1 / 255 + 1e-12)
        k2, v2 = telo.kvantizuj_vahy(W.copy())
        np.testing.assert_array_equal(k2, kosti)
        np.testing.assert_array_equal(v2, vahy)

    def test_shody_se_resi_deterministicky(self):
        kosti, vahy = telo.kvantizuj_vahy(np.array([
            [1, 1, 1, 0, 0],
            [0, 1, 0, 1, 0],
            [0.5, 0.5, 0.5, 0.5, 0.5],
            [0, 0, 0, 0, 2],
            [0.7, 0.2, 0.05, 0.03, 0.02],
        ]))
        self.assertEqual(vahy.tolist(), [[85, 85, 85, 0], [128, 127, 0, 0], [64, 64, 64, 63], [255, 0, 0, 0],
                                         [182, 52, 13, 8]])
        self.assertEqual(kosti.tolist(), [[0, 1, 2, 0], [1, 3, 0, 0], [0, 1, 2, 3], [4, 0, 0, 0], [0, 1, 2, 3]])
        # Pátý vliv (0,02) odpadne, zbylé se přepočtou na 255: 182,14 / 52,04 / 13,01 / 7,81.

    def test_vadne_vahy_se_odmitnou(self):
        for W in ([[0.0, 0.0]], [[-0.1, 1.1]], [[float('nan'), 1.0]], [1.0, 0.0]):
            with self.subTest(W=W), self.assertRaises(telo.ChybaDat):
                telo.kvantizuj_vahy(np.array(W))

    def test_kosti_rigu_se_slouci_do_jedenacti_dilu(self):
        cekane = {'Root': 'panev', 'pelvis': 'panev', 'spine_01': 'hrudnik', 'spine_03': 'hrudnik',
                  'clavicle_l': 'hrudnik', 'neck_01': 'hlava', 'head': 'hlava', 'upperarm_l': 'paze1',
                  'upperarm_r': 'paze-1', 'lowerarm_l': 'predlokti1', 'hand_r': 'predlokti-1',
                  'index_02_l': 'predlokti1', 'thumb_03_r': 'predlokti-1', 'thigh_r': 'stehno-1',
                  'calf_l': 'lytko1', 'foot_r': 'lytko-1', 'ball_l': 'lytko1'}
        for kost, dil in cekane.items():
            self.assertEqual(telo.DILY[telo.dil_kosti(kost)], dil, kost)
        with self.assertRaises(telo.ChybaDat):
            telo.dil_kosti('tail_01')
        self.assertEqual(telo.DILY, ('panev', 'hrudnik', 'hlava', 'paze1', 'predlokti1', 'stehno1', 'lytko1',
                                     'paze-1', 'predlokti-1', 'stehno-1', 'lytko-1'))  # pořadí ragdoll.js
        W11 = telo.vahy_dilu(np.array([[0.2, 0.3, 0.5]]), ['pelvis', 'spine_01', 'upperarm_l'])
        np.testing.assert_allclose(W11[0, :4], [0.2, 0.3, 0.0, 0.5])


# ------------------------------------------------------------- přepózování malé kostry ---

def mala_kostra():
    """Kostra A-pózy s rameny a nohama: (rig, hlavy, konce). Strana 1 = *_l na +x, předek na +z."""
    jmena, rodice, hlavy, konce = [], [], [], []

    def kost(jmeno, rodic, hlava, konec):
        jmena.append(jmeno)
        rodice.append(jmena.index(rodic) if rodic else -1)
        hlavy.append(np.asarray(hlava, dtype=float))
        konce.append(np.asarray(konec, dtype=float))

    kost('Root', None, [0, 1.0, 0], [0, 1.1, 0])
    for p, s in (('_l', 1), ('_r', -1)):
        a = np.array([s * math.sin(math.radians(45)), -math.cos(math.radians(45)), 0.03])
        rameno = np.array([0.18 * s, 1.45, 0.0])
        loket, zapesti, kotouc = rameno + 0.30 * a, rameno + 0.56 * a, rameno + 0.64 * a
        kost('upperarm' + p, 'Root', rameno, loket)
        kost('lowerarm' + p, 'upperarm' + p, loket, zapesti)
        kost('hand' + p, 'lowerarm' + p, zapesti, kotouc)
        for prst, z in (('index_01', 0.02), ('middle_01', 0.0), ('ring_01', -0.01), ('pinky_01', -0.02)):
            kost(prst + p, 'hand' + p, kotouc + [0, 0, z], kotouc + [0, 0, z] + 0.03 * a)
        kost('thumb_01' + p, 'hand' + p, zapesti + [0, 0, 0.02], zapesti + [0, 0, 0.05] + 0.02 * a)
        kost('thigh' + p, 'Root', [0.09 * s, 0.95, 0], [0.12 * s, 0.50, 0.01])
        kost('calf' + p, 'thigh' + p, [0.12 * s, 0.50, 0.01], [0.13 * s, 0.08, -0.01])
        kost('foot' + p, 'calf' + p, [0.13 * s, 0.08, -0.01], [0.14 * s, 0.02, 0.12])
    rig = telo.Rig(jmena=jmena, rodic=np.array(rodice), hlavy=[], konce=[], W=np.zeros((0, len(jmena))))
    return rig, np.array(hlavy), np.array(konce)


class Prepozovani(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rig, cls.hlavy, cls.konce = mala_kostra()
        cls.poza = telo.poza_pro('muz')
        cls.R, cls.t = telo.pozuj(cls.rig, cls.hlavy, cls.konce, cls.poza, {1: 2.0, -1: 2.0})
        cls.H = telo.otoc_kosti(cls.R, cls.t, cls.hlavy)
        cls.K = telo.otoc_kosti(cls.R, cls.t, cls.konce)

    def smer_kosti(self, jmeno):
        j = self.rig.index(jmeno)
        return jednotkovy(self.K[j] - self.H[j])

    def test_rotace_jsou_ortonormalni_a_retez_drzi_pohromade(self):
        for j, R in enumerate(self.R):
            np.testing.assert_allclose(R @ R.T, np.eye(3), atol=1e-12)
            self.assertAlmostEqual(np.linalg.det(R), 1.0, places=12)
        for j, rodic in enumerate(self.rig.rodic):
            if rodic >= 0 and np.allclose(self.hlavy[j], self.konce[rodic]):
                np.testing.assert_allclose(self.H[j], self.K[rodic], atol=1e-12, err_msg=self.rig.jmena[j])
        np.testing.assert_allclose(self.R[0], np.eye(3))
        np.testing.assert_allclose(self.t[0], 0.0, atol=1e-15)
        for j in range(len(self.rig.jmena)):  # délky kostí se nemění
            self.assertAlmostEqual(np.linalg.norm(self.K[j] - self.H[j]),
                                   np.linalg.norm(self.konce[j] - self.hlavy[j]), places=12)

    def test_ruce_a_nohy_miri_do_cilove_pozy(self):
        for p, s in (('_l', 1), ('_r', -1)):
            with self.subTest(strana=s):
                np.testing.assert_allclose(self.smer_kosti('upperarm' + p), telo.smer(7, 2, s), atol=1e-12)
                # Celá paže visí 7° od těla (předloktí jako rameno), předloktí 12° vpřed.
                np.testing.assert_allclose(self.smer_kosti('lowerarm' + p), telo.smer(7, 12, s), atol=1e-12)
                np.testing.assert_allclose(self.smer_kosti('thigh' + p), telo.smer(2, 0, s), atol=1e-12)
                np.testing.assert_allclose(self.smer_kosti('calf' + p), telo.smer(0, -1, s), atol=1e-12)
                d = self.smer_kosti('upperarm' + p)
                self.assertAlmostEqual(math.degrees(math.atan2(s * d[0], -d[1])), 7.0, delta=0.01)
                self.assertAlmostEqual(math.degrees(math.asin(d[2])), 2.0, delta=0.001)
                # Chodidlo drží směr z A-pózy.
                j = self.rig.index('foot' + p)
                np.testing.assert_allclose(self.R[j], np.eye(3), atol=1e-15)
                np.testing.assert_allclose(self.K[j] - self.H[j], self.konce[j] - self.hlavy[j], atol=1e-12)

    def test_dlan_k_telu_a_prsty_pokrcene(self):
        for p, s in (('_l', 1), ('_r', -1)):
            ruka = self.rig.index('hand' + p)
            osa = self.smer_kosti('lowerarm' + p)
            n = self.R[ruka] @ telo.normala_dlane(self.rig, self.hlavy, s)
            k = np.array([-s, 0.0, 0.0])
            with self.subTest(strana=s):
                self.assertGreater(jednotkovy(n - osa * (n @ osa)) @ jednotkovy(k - osa * (k @ osa)), 0.999999)
                self.assertGreater(n[0] * -s, 0.9)  # dlaň míří k ose těla
                smer_ruky = self.smer_kosti('hand' + p)
                for prst, cekany in (('index_01', 18.0), ('pinky_01', 18.0), ('thumb_01', 0.0)):
                    d = self.smer_kosti(prst + p)
                    a = jednotkovy(self.konce[self.rig.index(prst + p)] - self.hlavy[self.rig.index(prst + p)])
                    a_ruka = jednotkovy(self.konce[ruka] - self.hlavy[ruka])
                    self.assertAlmostEqual(uhel(d, smer_ruky), uhel(a, a_ruka) + cekany, delta=1e-6)
                    if cekany:
                        self.assertGreater((d - smer_ruky) @ n, 0)  # ohyb na stranu dlaně

    def test_lbs_mala_sit(self):
        """Síť z bodů na pažích: tuhé části jdou s kostí, bod v lokti s vahou 50/50 zůstane v lokti."""
        rig, B = self.rig, len(self.rig.jmena)
        body, W = [], []
        for p in ('_l', '_r'):
            paze, predlokti = rig.index('upperarm' + p), rig.index('lowerarm' + p)
            for f in (0.0, 0.5, 0.9):
                body.append(self.hlavy[paze] + f * (self.konce[paze] - self.hlavy[paze]) + [0, 0, 0.04])
                W.append(np.eye(B)[paze])
            body.append(self.hlavy[predlokti])
            W.append(0.5 * (np.eye(B)[paze] + np.eye(B)[predlokti]))
            for f in (0.3, 1.0):
                body.append(self.hlavy[predlokti] + f * (self.konce[predlokti] - self.hlavy[predlokti]))
                W.append(np.eye(B)[predlokti])
        body.append([5.0, 5.0, 5.0])
        W.append(np.zeros(B))  # bez váhy zůstane na místě
        body, W = np.array(body), np.array(W)
        vysledek = telo.lbs(body, W, self.R, self.t)
        for i in range(len(body) - 1):
            j = int(np.argmax(W[i]))
            np.testing.assert_allclose(vysledek[i], self.R[j] @ body[i] + self.t[j], atol=1e-12)
        loket_l = self.H[rig.index('lowerarm_l')]
        np.testing.assert_allclose(vysledek[3], loket_l, atol=1e-12)
        np.testing.assert_allclose(vysledek[-1], body[-1])
        # Vzdálenost bodů na jedné kosti se nezmění.
        self.assertAlmostEqual(np.linalg.norm(vysledek[0] - vysledek[2]), np.linalg.norm(body[0] - body[2]),
                               places=12)

    def test_rotace_mezi_smery(self):
        rng = np.random.default_rng(7)
        for _ in range(20):
            a, b = rng.normal(size=3), rng.normal(size=3)
            R = telo.rotace_mezi(a, b)
            np.testing.assert_allclose(R @ jednotkovy(a), jednotkovy(b), atol=1e-12)
            np.testing.assert_allclose(R @ R.T, np.eye(3), atol=1e-12)
        np.testing.assert_allclose(telo.rotace_mezi([0, 1, 0], [0, -1, 0]) @ [0, 1, 0], [0, -1, 0], atol=1e-12)
        np.testing.assert_allclose(telo.rotace_mezi([1, 0, 0], [2, 0, 0]), np.eye(3))


# --------------------------------------------------------------- kvádry, trojúhelníky, npz ---

class KvadryATopologie(unittest.TestCase):
    def test_kvadr_obsahuje_aspon_90_procent_vrcholu_dilu(self):
        rng = np.random.default_rng(3)
        polohy, dil = [], []
        for d in range(len(telo.DILY)):
            if d % 2:  # válec: vrcholy povrchu leží u kraje obalu
                u = rng.uniform(0, 2 * math.pi, 400)
                p = np.stack([0.05 * np.cos(u), rng.uniform(0, 0.4, 400), 0.05 * np.sin(u)], axis=1)
            else:  # hustý střed a několik odlehlých vrcholů: stačí zmenšení o 10 %
                p = np.concatenate([rng.uniform(-0.01, 0.01, (380, 3)), rng.choice([-0.1, 0.1], (20, 3))])
            polohy.append(p + d)
            dil += [d] * len(p)
        polohy, dil = np.concatenate(polohy), np.array(dil)
        stred, rozmer, faktor = telo.kvadry_dilu(polohy, dil)
        podil = telo.podil_v_kvadrech(polohy, dil, stred, rozmer)
        self.assertTrue(np.all(podil >= 0.9), podil)
        self.assertTrue(np.all((faktor >= 0.9) & (faktor <= 1.0)))
        np.testing.assert_allclose(faktor[0::2], 0.9)
        for d in range(len(telo.DILY)):
            p = polohy[dil == d]
            np.testing.assert_allclose(rozmer[d], faktor[d] * (p.max(axis=0) - p.min(axis=0)))
            np.testing.assert_allclose(stred[d], 0.5 * (p.max(axis=0) + p.min(axis=0)))
        with self.assertRaises(telo.ChybaDat):
            telo.kvadry_dilu(polohy[dil != 4], dil[dil != 4])

    def test_prevraceny_trojuhelnik_se_pozna(self):
        p_a = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]], dtype=float)
        troj = np.array([[0, 1, 2], [1, 3, 2]])
        W = np.zeros((4, 1))
        W[:, 0] = 1
        R = telo.rotace_osa([0, 1, 0], math.radians(40))[None]
        otocene = p_a @ R[0].T
        self.assertEqual(len(telo.prevracene(p_a, otocene, troj, W, R)), 0)
        zrcadlo = otocene.copy()
        zrcadlo[3] = otocene[3] - 2 * (otocene[3] - otocene[1])  # vrchol 3 překlopený přes hranu
        self.assertEqual(telo.prevracene(p_a, zrcadlo, troj, W, R).tolist(), [1])
        self.assertEqual(len(telo.prevracene(p_a, zrcadlo, troj, W, R, maska=np.array([True, False]))), 0)

    def test_volba_uhlopricky_ctyruhelniku(self):
        class Kus:
            velikosti_sten = np.array([4, 4])
            steny = np.array([0, 1, 2, 3, 4, 5, 6, 7])
            steny_uv = np.array([10, 11, 12, 13, 14, 15, 16, 17])

        troj, troj_uv = telo.trojuhelniky_proxy(Kus, [False, True])
        self.assertEqual(troj.tolist(), [[0, 1, 2], [0, 2, 3], [4, 5, 7], [5, 6, 7]])
        self.assertEqual(troj_uv.tolist(), [[10, 11, 12], [10, 12, 13], [14, 15, 17], [15, 16, 17]])
        Kus.velikosti_sten = np.array([4, 3])
        with self.assertRaises(telo.ChybaDat):
            telo.trojuhelniky_proxy(Kus, [False, False])

    def test_npz_je_deterministicky_a_bez_pickle(self):
        pole = {'b': np.arange(6, dtype=np.float64).reshape(2, 3), 'a': np.array(['x', 'yy']),
                'c': np.array(1.5), 'd': np.array(7, dtype=np.uint8),
                'f': np.asfortranarray(np.arange(6, dtype=np.int32).reshape(2, 3)), 'g': np.arange(10.0)[::3]}
        prvni = npz.bajty_npz(pole)
        self.assertEqual(prvni, npz.bajty_npz(dict(reversed(list(pole.items())))))
        with tempfile.TemporaryDirectory() as tmp:
            cesta = Path(tmp) / 'pod' / 'x.npz'
            npz.uloz_npz(cesta, pole)
            self.assertEqual(cesta.read_bytes(), prvni)
            self.assertEqual([p.name for p in cesta.parent.iterdir()], ['x.npz'])
            nactene = npz.nacti_npz(cesta)
        self.assertEqual(list(nactene), ['a', 'b', 'c', 'd', 'f', 'g'])
        for jmeno, hodnota in pole.items():
            with self.subTest(pole=jmeno):
                # Tvar a typ zvlášť: assert_array_equal by skalár a pole tvaru (1,) považoval za shodné.
                self.assertEqual((nactene[jmeno].shape, nactene[jmeno].dtype), (hodnota.shape, hodnota.dtype))
                np.testing.assert_array_equal(nactene[jmeno], hodnota)
        self.assertEqual(float(nactene['c']), 1.5)  # nularozměrné pole zůstane skalárem
        with self.assertRaises(ValueError):
            npz.bajty_npz({'o': np.array([{}, None], dtype=object)})
        with self.assertRaises(ValueError):
            npz.bajty_npz({'../x': np.zeros(1)})

    def test_zaokrouhleni_zpravy(self):
        self.assertEqual(sestav.zaokrouhli({'a': np.float64(-1e-9), 'b': [np.array([1.23456789, 2.0])],
                                            'c': (np.int64(3), True, 'x')}),
                         {'a': 0.0, 'b': [[1.234568, 2.0]], 'c': [3, True, 'x']})


# ----------------------------------------------------- čtení OBJ, skupin, rigu a macro.json ---

OBJ = """# výchozí síť
v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
v 2 0 0
v 2 1 0
vt 0 0
vt 0.5 0
vt 0.5 0.5
vt 0 0.5
vt 0.6 0.6
vt 0.8 0.6
vt 0.8 0.8
vt 0.6 0.8
g body
f 1/1 2/2 3/3 4/4
s off
g helper-tights
f 2/5 5/6 6/7 3/8
"""


def vadny_obj(stare, nove):
    return OBJ.replace(stare, nove, 1)


class CteniPodkladu(unittest.TestCase):
    def test_precte_obj_se_skupinami_a_uv(self):
        sit = telo.precti_obj(OBJ)
        self.assertEqual(sit.v.shape, (6, 3))
        self.assertEqual(sit.steny.tolist(), [[0, 1, 2, 3], [1, 4, 5, 2]])
        self.assertEqual(sit.steny_uv.tolist(), [[0, 1, 2, 3], [4, 5, 6, 7]])
        self.assertEqual(sit.skupiny_sten, ['', 'body', 'helper-tights'])
        self.assertEqual(sit.steny_skupin(['body']).tolist(), [True, False])
        self.assertEqual(sit.vrcholy_skupin(['body']).tolist(), [0, 1, 2, 3])
        # UV vrcholu podle prvního výskytu: vrcholy 2 a 3 na švu dostanou UV první stěny.
        np.testing.assert_allclose(sit.uv_vrcholu()[[1, 4]], [[0.5, 0], [0.8, 0.6]])

    def test_vadny_obj_se_odmitne(self):
        vadne = {
            'trojúhelník': vadny_obj('f 1/1 2/2 3/3 4/4', 'f 1/1 2/2 3/3'),
            'stěna bez UV': vadny_obj('f 1/1 2/2 3/3 4/4', 'f 1 2 3 4'),
            'vrchol mimo síť': vadny_obj('f 1/1 2/2 3/3 4/4', 'f 1/1 2/2 3/3 7/4'),
            'záporný index': vadny_obj('f 1/1 2/2 3/3 4/4', 'f -1/1 2/2 3/3 4/4'),
            'obří index': vadny_obj('f 1/1 2/2 3/3 4/4', 'f 1/1 2/2 3/3 4' + '0' * 30 + '/4'),
            'UV mimo rozsah': vadny_obj('f 1/1 2/2 3/3 4/4', 'f 1/1 2/2 3/3 4/9'),
            'NaN': vadny_obj('v 1 1 0', 'v nan 1 0'),
            'nekonečno': vadny_obj('v 1 1 0', 'v 1e999 1 0'),
            'nečíslo': vadny_obj('v 1 1 0', 'v 1 x 0'),
            'dvě souřadnice': vadny_obj('v 1 1 0', 'v 1 1'),
            'index není číslo': vadny_obj('f 1/1 2/2 3/3 4/4', 'f a/1 2/2 3/3 4/4'),
            'bez stěn': '\n'.join(r for r in OBJ.splitlines() if not r.startswith('f ')),
            'prázdný': '',
        }
        for nazev, text in vadne.items():
            with self.subTest(pripad=nazev), self.assertRaises(telo.ChybaDat):
                telo.precti_obj(text)

    def test_skupiny_vrcholu(self):
        skupiny = telo.skupiny_vrcholu({'a': [[0, 2], [5, 5]], 'b': []}, 6)
        self.assertEqual(skupiny['a'].tolist(), [0, 1, 2, 5])
        self.assertEqual(skupiny['b'].tolist(), [])
        for vadne in ([], {'a': [[2, 1]]}, {'a': [[0, 6]]}, {'a': [[-1, 0]]}, {'a': [[True, 1]]},
                      {'a': [[0.0, 1]]}, {'a': [['0', 1]]}, {'a': [[0, 1, 2]]}, {'a': [0, 1]}, {'a': 'x'}):
            with self.subTest(data=vadne), self.assertRaises(telo.ChybaDat):
                telo.skupiny_vrcholu(vadne, 6)

    def test_target_s_obrim_indexem_se_odmitne(self):
        with self.assertRaises(telo.ChybaDat):
            telo.precti_target(gzip.compress(b'1' + b'0' * 30 + b' 0 0 0\n'), 3)

    def test_json_se_odmitne_i_pri_hlubokem_zanoreni(self):
        self.assertEqual(telo.precti_json(b'{"a": [1]}', 'x'), {'a': [1]})
        for vadny in (b'[' * 100_000, b'\xff', b'{', b''):
            with self.subTest(data=vadny[:10]), self.assertRaises(telo.ChybaDat):
                telo.precti_json(vadny, 'x')

    def test_bezpecna_relativni_cesta(self):
        self.assertEqual(telo._bezpecna_relativni('macrodetails/a.target.gz'), Path('macrodetails/a.target.gz'))
        for cesta in ('', '/etc/passwd', '../x', 'a/../b', 'a//b', './a', 'a\\b', 'a/'):
            with self.subTest(cesta=cesta), self.assertRaises(telo.ChybaDat):
                telo._bezpecna_relativni(cesta)


def mini_rig():
    """Rig ve formátu rig.game_engine.json a weights.game_engine.json nad sítí se 6 vrcholy."""
    rig = {
        'Root': {'parent': '', 'head': {'strategy': 'MEAN', 'vertex_indices': [0, 1]},
                 'tail': {'strategy': 'VERTEX', 'vertex_indices': [2]}},
        'upperarm_l': {'parent': 'Root', 'head': {'strategy': 'CUBE', 'cube_name': 'joint-a'},
                       'tail': {'strategy': 'CUBE', 'cube_name': 'joint-b'}},
        'thigh_l': {'parent': 'Root', 'head': {'strategy': 'MEAN', 'vertex_indices': [3]},
                    'tail': {'strategy': 'MEAN', 'vertex_indices': [4, 5]}},
    }
    vahy = {'weights': {'Root': [[0, 0.25], [1, 1.0]], 'upperarm_l': [[0, 0.75], [2, 0.5]],
                        'thigh_l': [[2, 0.5], [3, 1]]}}
    skupiny = {'joint-a': np.array([1, 2]), 'joint-b': np.array([5])}
    return rig, vahy, skupiny


class RigZDat(unittest.TestCase):
    def sestav(self, uprav_rig=None, uprav_vahy=None):
        rig, vahy, skupiny = mini_rig()
        if uprav_rig:
            uprav_rig(rig)
        if uprav_vahy:
            uprav_vahy(vahy)
        return telo.sestav_rig(rig, vahy, skupiny, 6)

    def test_poradi_rodice_body_a_vahy(self):
        rig = self.sestav()
        self.assertEqual(rig.jmena, ['Root', 'thigh_l', 'upperarm_l'])  # kořen, potom děti podle jména
        self.assertEqual(rig.rodic.tolist(), [-1, 0, 0])
        self.assertEqual([h.tolist() for h in rig.hlavy], [[0, 1], [3], [1, 2]])
        self.assertEqual([k.tolist() for k in rig.konce], [[2], [4, 5]] + [[5]])
        np.testing.assert_allclose(rig.W, [[0.25, 0, 0.75], [1, 0, 0], [0, 0.5, 0.5], [0, 1, 0], [0, 0, 0],
                                           [0, 0, 0]])
        v = np.arange(18, dtype=float).reshape(6, 3)
        hlavy, konce = telo.body_kosti(rig, v)
        np.testing.assert_allclose(hlavy[2], v[[1, 2]].mean(axis=0))
        np.testing.assert_allclose(konce[1], v[[4, 5]].mean(axis=0))

    def test_vadny_rig_se_odmitne(self):
        def bod(kost, cast, **zmena):
            return lambda r: r[kost][cast].update(zmena)

        pripady = {
            'cyklus': dict(uprav_rig=lambda r: r.update(
                a={'parent': 'b', 'head': {}, 'tail': {}}, b={'parent': 'a', 'head': {}, 'tail': {}})),
            'neznámý rodič': dict(uprav_rig=lambda r: r['thigh_l'].update(parent='neni')),
            'rodič není text': dict(uprav_rig=lambda r: r['thigh_l'].update(parent=['Root'])),
            'nepřípustné jméno kosti': dict(uprav_rig=lambda r: r.update({'../x': dict(r['thigh_l'])})),
            'kost není objekt': dict(uprav_rig=lambda r: r.update(x=[])),
            'jméno krychle je seznam': dict(uprav_rig=bod('upperarm_l', 'head', cube_name=['joint-a'])),
            'jméno krychle je objekt': dict(uprav_rig=bod('upperarm_l', 'head', cube_name={'a': 1})),
            'neznámá krychle': dict(uprav_rig=bod('upperarm_l', 'tail', cube_name='neni')),
            'neznámá strategie': dict(uprav_rig=bod('thigh_l', 'head', strategy='SPLINE')),
            'index mimo síť': dict(uprav_rig=bod('thigh_l', 'head', vertex_indices=[6])),
            'index je bool': dict(uprav_rig=bod('thigh_l', 'head', vertex_indices=[True])),
            'prázdné indexy': dict(uprav_rig=bod('thigh_l', 'head', vertex_indices=[])),
            'bod není objekt': dict(uprav_rig=lambda r: r['thigh_l'].update(head=[3])),
            'váhy neznámé kosti': dict(uprav_vahy=lambda w: w['weights'].update(neni=[[0, 1]])),
            'váhy nejsou dvojice': dict(uprav_vahy=lambda w: w['weights'].update(Root=[[0, 0.5, 1]])),
            'nepravidelné váhy': dict(uprav_vahy=lambda w: w['weights'].update(Root=[[0, 0.5], [1]])),
            'váha nad 1': dict(uprav_vahy=lambda w: w['weights'].update(Root=[[0, 1.5]])),
            'záporná váha': dict(uprav_vahy=lambda w: w['weights'].update(Root=[[0, -0.1]])),
            'index není celé číslo': dict(uprav_vahy=lambda w: w['weights'].update(Root=[[0.5, 1]])),
            'index mimo síť ve vahách': dict(uprav_vahy=lambda w: w['weights'].update(Root=[[6, 1]])),
            'obří číslo ve vahách': dict(uprav_vahy=lambda w: w['weights'].update(Root=[[10 ** 400, 1]])),
            'NaN ve vahách': dict(uprav_vahy=lambda w: w['weights'].update(Root=[[0, float('nan')]])),
            'váhy nejsou seznam': dict(uprav_vahy=lambda w: w['weights'].update(Root='x')),
            'chybí objekt weights': dict(uprav_vahy=lambda w: w.pop('weights')),
        }
        for nazev, uprava in pripady.items():
            with self.subTest(pripad=nazev), self.assertRaises(telo.ChybaDat):
                self.sestav(**uprava)
        for vadny in ({}, [], {f'k{i}': {} for i in range(513)}):
            with self.assertRaises(telo.ChybaDat):
                telo.sestav_rig(vadny, mini_rig()[1], {}, 6)


def macro_json():
    """macro.json ve tvaru MakeHuman, který odpovídá uzlům telo.UZLY_MAKRA."""
    return {'macrotargets': {
        nazev: {'parts': [{'low': a[1], 'high': b[1], 'lowest': a[0], 'highest': b[0]}
                          for a, b in zip(uzly, uzly[1:])]}
        for nazev, uzly in telo.UZLY_MAKRA.items()}}


class MacroJson(unittest.TestCase):
    def test_odpovidajici_macro_json_projde(self):
        telo.over_makro_json(macro_json())
        data = macro_json()
        data['macrotargets']['age']['parts'][1]['lowest'] = 0.2  # tolerance ±0,02
        telo.over_makro_json(data)

    def test_jine_uzly_nebo_struktura_se_odmitnou(self):
        def vadne(uprava):
            data = macro_json()
            uprava(data['macrotargets'])
            return data

        pripady = {
            'jiné jméno složky': vadne(lambda m: m['age']['parts'][0].update(high='teen')),
            'posunutá mez úseku': vadne(lambda m: m['age']['parts'][1].update(lowest=0.25)),
            'chybí makro': vadne(lambda m: m.pop('weight')),
            'chybí úsek': vadne(lambda m: m['age']['parts'].pop()),
            'úseky jsou text': vadne(lambda m: m['age'].update(parts='abc')),
            'mez je text': vadne(lambda m: m['age']['parts'][0].update(lowest='0')),
            'mez je obří číslo': vadne(lambda m: m['age']['parts'][0].update(lowest=10 ** 400)),
            'úsek bez meze': vadne(lambda m: m['age']['parts'][0].pop('highest')),
            'makra jsou seznam': {'macrotargets': []},
            'data jsou seznam': [],
        }
        for nazev, data in pripady.items():
            with self.subTest(pripad=nazev), self.assertRaises(telo.ChybaDat):
                telo.over_makro_json(data)


# ------------------------------------------------------------------- otisky proti manifestu ---

class OtiskyProtiManifestu(unittest.TestCase):
    def test_otisky_manifestu(self):
        manifest = json.loads(MANIFEST.read_text(encoding='utf-8'))
        otisky = telo.otisky_manifestu(manifest)
        self.assertEqual(len(otisky), len(manifest['soubory']))
        self.assertIn(f'{telo.MPFB.as_posix()}/3dobjs/base.obj', otisky)
        self.assertIn(f'{telo.PROXY_SLOZKA.as_posix()}/body_proxy741.pack', otisky)
        for vadny in ({}, {'soubory': []}, {'soubory': [{'archiv': 'anny', 'cesta': 'x'}]},
                      {'soubory': [{'archiv': 'anny', 'cesta': 'x', 'sha256': 'ABC'}]}, {'soubory': ['x']}):
            with self.subTest(manifest=vadny), self.assertRaises(telo.ChybaDat):
                telo.otisky_manifestu(vadny)

    def test_podvrzeny_soubor_se_nerozebere(self):
        rel = f'{telo.MPFB.as_posix()}/3dobjs/base.obj'
        with tempfile.TemporaryDirectory() as tmp:
            cesta = Path(tmp) / rel
            cesta.parent.mkdir(parents=True)
            cesta.write_bytes(b'\xff\xfe podvrh')  # není ani UTF-8: chyba musí přijít z otisku
            pravy = hashlib.sha256(OBJ.encode()).hexdigest()
            with self.assertRaisesRegex(telo.ChybaDat, 'sha256'):
                telo.nacti_podklady(tmp, {rel: pravy})
            with self.assertRaisesRegex(telo.ChybaDat, 'není v seznamu'):
                telo.nacti_podklady(tmp, {})
            # Se správným otiskem se base.obj přečte a sestavení skončí až na chybějícím dalším souboru.
            cesta.write_text(OBJ, encoding='utf-8')
            with self.assertRaises(FileNotFoundError):
                telo.nacti_podklady(tmp, {rel: pravy})

    def test_targety_se_ctou_jen_s_otiskem_z_manifestu(self):
        obsah = gzip.compress(b'0 0.5 0 0\n')
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / 'macrodetails').mkdir()
            (Path(tmp) / 'macrodetails' / 'a.target.gz').write_bytes(obsah)
            klic = 'pred/macrodetails/a.target.gz'
            otisk = hashlib.sha256(obsah).hexdigest()

            def targety(overene):
                return telo.Targety(tmp, 3, {}, overene, predpona='pred/')

            t = targety({klic: otisk})
            v, chybi = t.aplikuj(np.zeros((3, 3)), [('macrodetails/a.target.gz', 2.0)])
            np.testing.assert_allclose(v[0], [1.0, 0, 0])
            self.assertEqual((chybi, t.otisky), ([], {klic: otisk}))
            with self.assertRaisesRegex(telo.ChybaDat, 'sha256'):
                targety({klic: '0' * 64}).nacti('macrodetails/a.target.gz')
            with self.assertRaisesRegex(telo.ChybaDat, 'není v seznamu'):
                targety({}).nacti('macrodetails/a.target.gz')
            # Soubor z manifestu chybí na disku: neúplné rozbalení, ne výchozí kombinace bez souboru.
            with self.assertRaisesRegex(telo.ChybaDat, 'Chybí soubor'):
                targety({'pred/breast/x.target.gz': otisk}).nacti('breast/x.target.gz')
            self.assertIsNone(targety({}).nacti('breast/x.target.gz'))
            v, chybi = targety({}).aplikuj(np.zeros((3, 3)), [('breast/f-averagecup-averagefirmness.target.gz', 1)])
            self.assertEqual(chybi, ['breast/f-averagecup-averagefirmness.target.gz'])
            with self.assertRaisesRegex(telo.ChybaDat, 'Chybí target'):
                targety({}).aplikuj(np.zeros((3, 3)), [('macrodetails/b.target.gz', 1)])


# ------------------------------------------------------------- vzdálenosti, průniky a UV ---

def krychle(dolni, horni):
    """Vrcholy (8, 3) a trojúhelníky (12, 3) kvádru s normálami ven (proti směru hodinových ručiček)."""
    dolni, horni = np.asarray(dolni, dtype=float), np.asarray(horni, dtype=float)
    v = np.array([[(horni if (i >> k) & 1 else dolni)[k] for k in range(3)] for i in range(8)])
    steny = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]]
    troj = np.array([[a, b, c] for a, b, c, d in steny] + [[a, c, d] for a, b, c, d in steny])
    return v, troj


class VzdalenostiAPruniky(unittest.TestCase):
    def test_vzdalenost_k_trojuhelniku_ve_vsech_oblastech(self):
        A, B, C = np.array([[0.0, 0, 0]]), np.array([[1.0, 0, 0]]), np.array([[0.0, 1, 0]])
        body = {(0.25, 0.25, 1): 1.0, (-1, -1, 0): math.sqrt(2), (2, 0, 0): 1.0, (0, 2, 0): 1.0,
                (0.5, -1, 0): 1.0, (-1, 0.5, 0): 1.0, (1, 1, 0): math.sqrt(0.5), (0.2, 0.3, 0): 0.0}
        vysledek = telo.vzdalenost_k_trojuhelnikum(np.array(list(body)), A, B, C)
        np.testing.assert_allclose(vysledek, list(body.values()), atol=1e-12)
        # Proti hustému vzorkování trojúhelníku (nejbližší vzorek je nejvýš o polovinu kroku dál).
        rng = np.random.default_rng(5)
        P, Q = rng.normal(size=(40, 3)), rng.normal(size=(3, 3))
        u, w = np.meshgrid(np.linspace(0, 1, 301), np.linspace(0, 1, 301))
        maska = u + w <= 1
        vzorky = Q[0] + u[maska, None] * (Q[1] - Q[0]) + w[maska, None] * (Q[2] - Q[0])
        hrube = np.sqrt(((P[:, None] - vzorky[None]) ** 2).sum(axis=2)).min(axis=1)
        presne = telo.vzdalenost_k_trojuhelnikum(P, Q[:1], Q[1:2], Q[2:])
        self.assertTrue(np.all(presne <= hrube + 1e-12))
        np.testing.assert_allclose(presne, hrube, atol=0.02)
        self.assertEqual(telo.vzdalenost_k_trojuhelnikum(P[:2], *np.zeros((3, 0, 3))).tolist(), [np.inf] * 2)

    def test_cislo_obtoceni_kvadru(self):
        v, troj = krychle([0, 0, 0], [1, 2, 3])
        A, B, C = v[troj[:, 0]], v[troj[:, 1]], v[troj[:, 2]]
        body = np.array([[0.5, 1, 1.5], [0.01, 1.99, 0.01], [2, 1, 1.5], [0.5, -0.01, 1.5], [9, 9, 9]])
        np.testing.assert_allclose(telo.cislo_obtoceni(body, A, B, C), [1, 1, 0, 0, 0], atol=1e-9)
        np.testing.assert_allclose(telo.cislo_obtoceni(body[:1], A, C, B), [-1], atol=1e-9)  # obrácené stěny

    def test_odstup_ruky_od_tela(self):
        telo_v, telo_t = krychle([0, 0, 0], [1, 1, 1])
        predlokti = telo.DILY.index('predlokti1')

        def odstup(posun):
            ruka_v, ruka_t = krychle([1 + posun, 0.2, 0.2], [1.5 + posun, 0.7, 0.7])
            polohy = np.concatenate([telo_v, ruka_v])
            troj = np.concatenate([telo_t, ruka_t + 8])
            dil = np.array([telo.DILY.index('stehno1')] * 8 + [predlokti] * 8)
            return telo.odstup_ruky(polohy, troj, dil, 1)

        self.assertAlmostEqual(odstup(0.01), 0.01, places=12)
        self.assertAlmostEqual(odstup(0.3), 0.3, places=12)
        self.assertAlmostEqual(odstup(-0.005), -0.005, places=12)  # ruka 5 mm v těle
        self.assertAlmostEqual(odstup(-0.2), -0.2, places=12)


class UvPodleSvu(unittest.TestCase):
    def test_sev_uv_nezvysi_odchylku(self):
        """Stěny proxy shodné se stěnami kůže: chyba_uv vidí na švu velkou odchylku, chyba_uv_svy nulu."""
        sit = telo.precti_obj(OBJ.replace('g helper-tights', 'g body'))
        proxy = packy.Pack(meta={}, refs=np.array([[i, 0, 0] for i in range(6)]), vahy=np.eye(3)[[0] * 6],
                           posuny=np.zeros((6, 3)), meritko=((0, 1, 1.0),) * 3,
                           velikosti_sten=np.array([4, 4]), steny=sit.steny.ravel(),
                           steny_uv=sit.steny_uv.ravel(), uv=sit.vt.copy(), skryte=np.zeros(0, dtype=np.int64))
        self.assertGreater(telo.chyba_uv(proxy, sit.uv_vrcholu()).max(), 0.5)
        np.testing.assert_allclose(telo.chyba_uv_svy(proxy, sit), 0.0, atol=1e-12)
        uv = proxy.uv.copy()
        uv[7] += [0.03, 0.04]  # poslední roh druhé stěny
        np.testing.assert_allclose(telo.chyba_uv_svy(dataclasses.replace(proxy, uv=uv), sit), [0] * 7 + [0.05],
                                   atol=1e-12)


# ------------------------------------------------------------------------- stažená data ---

@unittest.skipUnless((ROZBALENO / telo.MPFB / '3dobjs' / 'base.obj').is_file(),
                     'Chybí data-raw/postavy-mh/rozbaleno (python3 -I tools/postavy_mh/stahni.py).')
class TelaZDat(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory()
        cls.cil = Path(cls._tmp.name) / 'beh1'
        cls.zprava = sestav.sestav_tela(ROZBALENO, cls.cil, MANIFEST, vypis=lambda *_: None)
        cls.manifest = telo.nacti_json(MANIFEST)
        cls.podklady = telo.nacti_podklady(ROZBALENO, telo.otisky_manifestu(cls.manifest))
        cls.rig = cls.podklady.rig
        cls.typy = {t.id: t for t in telo.typy_z_manifestu(cls.manifest)}
        cls.topologie = npz.nacti_npz(cls.cil / 'tela-topologie.npz')
        cls.tela = {jmeno: npz.nacti_npz(cls.cil / f'telo-{jmeno}.npz') for jmeno in cls.typy}
        cls.vahy_rigu = {j: packy.prenes_vahy(cls.podklady.proxy[j], cls.rig.W) for j in telo.VSECHNY_PROXY}

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def kostra(self, jmeno):
        t = self.tela[jmeno]
        return dict(zip(t['kostra_jmena'].tolist(), t['kostra']))

    def proxy(self, jmeno, uroven):
        cele = telo.PROXY[self.typy[jmeno].pohlavi][uroven]
        return cele, sestav.kratke_jmeno(cele)

    def test_dva_behy_daji_stejne_soubory(self):
        cil2 = Path(self._tmp.name) / 'beh2'
        beh = subprocess.run([sys.executable, '-I', str(SKRIPT), 'tela', '--data', str(ROZBALENO), '--cil',
                              str(cil2), '--manifest', str(MANIFEST)], capture_output=True, text=True,
                             timeout=600, cwd=self._tmp.name)
        self.assertEqual(beh.returncode, 0, beh.stderr)

        def otisky(slozka):
            return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(slozka.iterdir())}

        prvni = otisky(self.cil)
        self.assertEqual(set(prvni), {'tela-topologie.npz', 'tela-zprava.json'}
                         | {f'telo-{jmeno}.npz' for jmeno in TABULKA})
        self.assertEqual(otisky(cil2), prvni)

    def test_vysky_vsech_typu(self):
        telo_idx = self.podklady.telo
        for jmeno, typ in self.typy.items():
            t, k = self.tela[jmeno], self.kostra(jmeno)
            with self.subTest(typ=jmeno):
                hm = t['hm08'][telo_idx]
                self.assertAlmostEqual(hm[:, 1].min(), 0.0, delta=1e-9)
                self.assertAlmostEqual(hm[:, 1].max(), typ.vyska, delta=0.01)
                self.assertAlmostEqual(k['temeno'][1], typ.vyska, delta=0.01)
                for uroven in ('L0', 'L1'):
                    p = t[uroven]
                    self.assertAlmostEqual(p[:, 1].max(), typ.vyska, delta=0.01, msg=uroven)
                    self.assertAlmostEqual(p[:, 1].min(), 0.0, delta=0.01, msg=uroven)
                self.assertAlmostEqual(self.zprava['typy'][jmeno]['vyska'], typ.vyska)

    def test_poza_kotniky_zapesti_ruce_a_chodidla(self):
        for jmeno, typ in self.typy.items():
            t, k = self.tela[jmeno], self.kostra(jmeno)
            paze_ven = 7.0 if typ.pohlavi == 'muz' else 9.0
            with self.subTest(typ=jmeno):
                for s in (1, -1):
                    self.assertAlmostEqual(s * (k[f'kotnik{s}'][0] - k[f'kycel{s}'][0]), 0.01, delta=0.01)
                    self.assertLessEqual(k[f'zapesti{s}'][2], 0.12)
                    d = k[f'loket{s}'] - k[f'rameno{s}']
                    self.assertAlmostEqual(math.degrees(math.atan2(s * d[0], -d[1])), paze_ven, delta=0.1)
                    self.assertAlmostEqual(math.degrees(math.asin(d[2] / np.linalg.norm(d))), 2.0, delta=0.1)
                    d = k[f'zapesti{s}'] - k[f'loket{s}']
                    self.assertAlmostEqual(math.degrees(math.asin(d[2] / np.linalg.norm(d))), 12.0, delta=0.1)
                    # Předloktí visí ve stejném úhlu od těla jako rameno (směr podle telo.smer).
                    self.assertLess(uhel(d, telo.smer(paze_ven, 12.0, s)), 0.1)
                    noha = self.rig.index('foot' + ('_l' if s == 1 else '_r'))
                    np.testing.assert_allclose(t['kosti_R'][noha], np.eye(3), atol=1e-12)
                # Strana 1 na +x, předek na +z, střed kyčlí v z = 0, počátek mezi kotníky.
                self.assertGreater(k['rameno1'][0], 0.1)
                self.assertLess(k['rameno-1'][0], -0.1)
                self.assertGreater(k['oko1'][2], k['krk'][2])
                self.assertAlmostEqual(k['kycel1'][2] + k['kycel-1'][2], 0.0, delta=1e-9)
                self.assertAlmostEqual(k['kotnik1'][0] + k['kotnik-1'][0], 0.0, delta=1e-9)
                self.assertGreater(t['dlan_normala'][0], 0.9)  # pravá dlaň (−x) míří k tělu
                self.assertEqual(set(k), KOSTRA_HRY)

    def test_klouby_sedi_na_hlavy_kosti_prepozovane_site(self):
        """Soulad dopředné kinematiky kostí se skinningem sítě. Tuze vázané klouby dají přesně 0, proto
        polohu kostí nezávisle ověřují test_hlavy_kosti_vychoziho_cloveka_podle_rigu a
        test_klouby_lezi_uvnitr_kuze."""
        for jmeno in self.typy:
            t, k = self.tela[jmeno], self.kostra(jmeno)
            hlavy, _ = telo.body_kosti(self.rig, t['hm08'])
            with self.subTest(typ=jmeno):
                for bod, kost in telo.BODY_KOSTRY:
                    self.assertLessEqual(np.linalg.norm(k[bod] - hlavy[self.rig.index(kost)]), 0.005, bod)
                for bod, skupina in telo.OCI:
                    stred = t['hm08'][self.podklady.skupiny[skupina]].mean(axis=0)
                    self.assertLessEqual(np.linalg.norm(k[bod] - stred), 0.005, bod)
                np.testing.assert_allclose(t['kosti_hlavy'], hlavy, atol=0.005)

    def test_hlavy_kosti_vychoziho_cloveka_podle_rigu(self):
        """Nezávislá kontrola tvaru a rigu: výchozí člověk MakeHuman (všechna makra 0,5, rasa po třetinách)
        má hlavy kostí tam, kde je rig.game_engine.json uvádí v default_position (Blender x, y, z → hra
        x, z, −y). Ověří skládání makro targetů, středy krychlí kloubů a převod os."""
        makro = dict.fromkeys(('gender', 'age', 'muscle', 'weight', 'height', 'proportions', 'cupsize',
                               'firmness'), 0.5)
        v, _ = self.podklady.targety.aplikuj(self.podklady.sit.v, telo.makro_targety(makro))
        hlavy, konce = telo.body_kosti(self.rig, v * telo.DECIMETR)
        rig = telo.nacti_json(ROZBALENO / telo.MPFB / 'rigs' / 'standard' / 'rig.game_engine.json')

        def hra(bod):
            x, y, z = bod['default_position']
            return [x, z, -y]

        for j, kost in enumerate(self.rig.jmena):
            with self.subTest(kost=kost):
                self.assertLess(np.linalg.norm(hlavy[j] - hra(rig[kost]['head'])), 1e-4)
                if kost != 'Root':  # konec kořene má rig jinde (1,8 mm); kořen se nepózuje
                    self.assertLess(np.linalg.norm(konce[j] - hra(rig[kost]['tail'])), 1e-4)
        # Bez targetů by se hlavy kostí lišily o desítky milimetrů: kontrola je citlivá.
        hlavy0, _ = telo.body_kosti(self.rig, self.podklady.sit.v * telo.DECIMETR)
        self.assertGreater(max(np.linalg.norm(hlavy0[j] - hra(rig[kost]['head']))
                               for j, kost in enumerate(self.rig.jmena)), 0.03)

    def test_klouby_lezi_uvnitr_kuze(self):
        """Body kostry z dopředné kinematiky leží uvnitř kůže proxy přepózované skinningem (temeno na ní)."""
        for jmeno in self.typy:
            k = self.kostra(jmeno)
            for uroven in ('L0', 'L1'):
                _, kratke = self.proxy(jmeno, uroven)
                p, troj = self.tela[jmeno][uroven], self.topologie[f'{kratke}_troj']
                body = [j for j in telo.JMENA_KOSTRY if j != 'temeno']
                obtoceni = telo.cislo_obtoceni(np.array([k[j] for j in body]), p[troj[:, 0]], p[troj[:, 1]],
                                               p[troj[:, 2]])
                with self.subTest(typ=jmeno, uroven=uroven):
                    self.assertEqual([j for j, o in zip(body, obtoceni) if o < 0.9], [])
                    self.assertEqual(self.zprava['typy'][jmeno]['kontroly']['proxy'][uroven]['klouby_mimo_kuzi'], [])

    def test_ruce_se_nedotykaji_tela(self):
        """Ruka (předloktí, dlaň a prsty) není v klidové póze uvnitř těla a má od něj aspoň 3 mm."""
        for jmeno in self.typy:
            for uroven in ('L0', 'L1'):
                _, kratke = self.proxy(jmeno, uroven)
                p, troj = self.tela[jmeno][uroven], self.topologie[f'{kratke}_troj']
                dil = self.topologie[f'{kratke}_dil']
                odstup = [telo.odstup_ruky(p, troj, dil, s) for s in (1, -1)]
                with self.subTest(typ=jmeno, uroven=uroven):
                    self.assertGreaterEqual(min(odstup), 0.003, odstup)
                    np.testing.assert_allclose(
                        self.zprava['typy'][jmeno]['kontroly']['proxy'][uroven]['odstup_ruky'], odstup, atol=1e-6)

    def test_kvadry_dilu_obsahuji_aspon_90_procent_vrcholu(self):
        for jmeno in self.typy:
            t = self.tela[jmeno]
            _, kratke = self.proxy(jmeno, 'L0')
            podil = telo.podil_v_kvadrech(t['L0'], self.topologie[f'{kratke}_dil'], t['dily_stred'],
                                          t['dily_rozmer'])
            with self.subTest(typ=jmeno):
                self.assertTrue(np.all(podil >= 0.9), dict(zip(telo.DILY, podil.round(3))))
                self.assertTrue(np.all((t['dily_faktor'] >= 0.9) & (t['dily_faktor'] <= 1.0)))
                self.assertTrue(np.all(t['dily_rozmer'] > 0.02))

    def test_vahy_u8_maji_soucet_255_a_nejvys_ctyri_vlivy(self):
        for cele in telo.VSECHNY_PROXY:
            kratke = sestav.kratke_jmeno(cele)
            kosti, vahy = self.topologie[f'{kratke}_kosti'], self.topologie[f'{kratke}_vahy']
            with self.subTest(proxy=cele):
                self.assertEqual((kosti.dtype, vahy.dtype), (np.uint8, np.uint8))
                self.assertEqual(vahy.shape, (self.podklady.proxy[cele].pocet_vrcholu, 4))
                self.assertTrue(np.all(vahy.astype(int).sum(axis=1) == 255))
                self.assertTrue(np.all((vahy > 0).sum(axis=1) <= 4))
                self.assertTrue(np.all(kosti < len(telo.DILY)))
                W11 = self.topologie[f'{kratke}_vahy11']
                np.testing.assert_allclose(W11.sum(axis=1), 1.0)
                odchylka = telo.rozbal_vahy(kosti, vahy, len(telo.DILY)) - telo.orizni_vahy(W11)
                self.assertLess(np.abs(odchylka).max(), 1 / 255 + 1e-12)

    def test_ramena_nemaji_prevracene_trojuhelniky(self):
        for jmeno in self.typy:
            t = self.tela[jmeno]
            for uroven in ('L0', 'L1'):
                cele, kratke = self.proxy(jmeno, uroven)
                troj, W = self.topologie[f'{kratke}_troj'], self.vahy_rigu[cele]
                maska = telo.maska_ramen(self.rig, W, troj)
                with self.subTest(typ=jmeno, uroven=uroven):
                    self.assertGreater(maska.sum(), 50)
                    spatne = telo.prevracene(t[f'{uroven}_a'], t[uroven], troj, W, t['kosti_R'], maska)
                    self.assertEqual(spatne.tolist(), [])

    def test_uv_proxy_odpovida_kuzi(self):
        uv_kuze = self.podklady.sit.uv_vrcholu()
        for cele in telo.VSECHNY_PROXY:
            kratke = sestav.kratke_jmeno(cele)
            proxy = self.podklady.proxy[cele]
            with self.subTest(proxy=cele):
                self.assertLessEqual(float(np.median(telo.chyba_uv(proxy, uv_kuze))), 0.006)
                np.testing.assert_array_equal(self.topologie[f'{kratke}_uv'], proxy.uv)
                troj = self.topologie[f'{kratke}_troj']
                self.assertEqual(len(troj), 2 * len(proxy.velikosti_sten))
                # Každý čtyřúhelník pokrývají právě jeho dva trojúhelníky (žádný roh se neztratí).
                for q, r in zip(proxy.steny.reshape(-1, 4), troj.reshape(-1, 2, 3)):
                    self.assertEqual(set(r.ravel().tolist()), set(q.tolist()))
                self.assertTrue(np.all(self.topologie[f'{kratke}_troj_uv'] < len(proxy.uv)))

    def test_uv_proxy_odpovida_kuzi_i_na_svech(self):
        """Odchylka UV s ohledem na švy: velké odchylky chyba_uv jsou jen na švech UV kůže."""
        for cele in telo.VSECHNY_PROXY:
            chyba = telo.chyba_uv_svy(self.podklady.proxy[cele], self.podklady.sit)
            zprava = self.zprava['proxy'][sestav.kratke_jmeno(cele)]['uv_odchylka_svy']
            with self.subTest(proxy=cele):
                self.assertLessEqual(float(np.percentile(chyba, 95)), 0.02)
                self.assertLessEqual(float(chyba.max()), 0.06)
                self.assertAlmostEqual(zprava['p95'], float(np.percentile(chyba, 95)), places=6)

    def test_vstupy_jsou_overene_manifestem(self):
        overene = telo.otisky_manifestu(self.manifest)
        vstupy = self.zprava['vstupy']
        self.assertEqual(len(vstupy), 53)  # base.obj, 4 JSON, 3 proxy a 45 targetů
        self.assertEqual({k: overene.get(k) for k in vstupy}, vstupy)

    def test_zprava_odpovida_vystupum(self):
        self.assertEqual(self.zprava['verze'], sestav.VERZE_ZPRAVY)
        self.assertEqual(set(self.zprava['typy']), set(TABULKA))
        self.assertEqual(self.zprava['rig']['kosti'], 53)
        for jmeno, z in self.zprava['typy'].items():
            with self.subTest(typ=jmeno):
                self.assertTrue(all(telo.BEZ_SOUBORU.match(rel) for rel in z['chybejici_targety']))
                self.assertEqual(z['kontroly']['proxy']['L0']['prevracene_ramena'], 0)
                self.assertEqual(z['kuze'], self.typy[jmeno].kuze)
        for z in self.zprava['proxy'].values():
            self.assertEqual((z['vahy']['soucet_min'], z['vahy']['soucet_max']), (255, 255))
        self.assertTrue(all(len(otisk) == 64 for otisk in self.zprava['vstupy'].values()))
