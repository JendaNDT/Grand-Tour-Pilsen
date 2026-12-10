"""Vozy MHD z Blenderu (E139): obsah distribuovaného GLB, rozměry, dveře, kola, cedule a opakovatelné sestavení.

Kontrola obsahu stačí s čistým Pythonem. Sestavení potřebuje Blender 5.3: proměnná BLENDER (cesta
k programu blender) nebo BLENDER_PYTHON (Python s modulem bpy 5.3.0 z PyPI). Bez nich se přeskočí.
"""

import hashlib
import math
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'tools' / 'blender' / 'mhd.py'
DISTRIBUTED = ROOT / 'public' / 'models' / 'mhd.glb'
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
from glb_kanon import cti_pristup, nacti_glb  # noqa: E402

VOZY = ['tram-predni', 'tram-stredni', 'tram-zadni', 'tatra', 'bus', 'trolejbus']
UROVNE = ['plna', 'lehka']
STYLY = ['tram', 'tatra', 'bus', 'trolejbus']
SKUPINY = ['zluta', 'cervena', 'zelena', 'bila', 'seda', 'strecha', 'sklo', 'cerna', 'guma', 'kov', 'vnitrek']
SKUPINY += ['svetlo', 'koncove', 'obrysove', 'podlaha', 'sedadlo', 'sedadlo-bus', 'stena', 'stropni', 'disk']
DILY = ['karoserie', 'vnejsi', 'svetla', 'interier', 'okna', 'stropni-svetla']
LAK = {'tram-predni': 'zluta', 'tram-stredni': 'zluta', 'tram-zadni': 'zluta', 'tatra': 'zluta'}
LAK |= {'bus': 'cervena', 'trolejbus': 'zelena'}

# Dnešní vozy z kódu (src/entities/transit-models.js po E138): trojúhelníky vnějšku s křídly dveří, délka
# (z), polovina šířky pod zrcátky (do výšky 1,9 m) a výška bez sběrače a tyčí. Zjištěno v E139, krok 1 a 2.
DNES = {
    'tram-predni': {'troj': 954, 'z': (-4.44, 4.722), 'x': 1.279, 'y': 3.542},
    'tram-stredni': {'troj': 1004, 'z': (-4.91, 4.91), 'x': 1.279, 'y': 3.542},
    'tram-zadni': {'troj': 954, 'z': (-4.722, 4.44), 'x': 1.279, 'y': 3.542},
    'tatra': {'troj': 2328, 'z': (-8.115, 8.115), 'x': 1.253, 'y': 3.33},
    'bus': {'troj': 1326, 'z': (-6.018, 6.031), 'x': 1.278, 'y': 3.003},
    'trolejbus': {'troj': 2276, 'z': (-5.997, 5.929), 'x': 1.283, 'y': 3.33},
}
# Výjimky z výšky: sběrač (pásmo z) a tyče trolejbusu (pásmo |x|).
SBERAC = {'tram-stredni': (-0.7, 0.9), 'tatra': (2.5, 4.1)}
TYCE_X = 0.75
TOLERANCE = 0.03

# Dveře, kola a sedadla z src/game/tram-cabin.js (polohy) a transit-models.js (rozměry otvorů).
DVERE = {
    'tram-predni': [2.36, -3.25],
    'tram-stredni': [0.0],
    'tram-zadni': [3.25, -2.36],
    'tatra': [6.02, 0.09, -5.96],
    'bus': [4.69, -0.63, -4.23],
    'trolejbus': [3.9, -1.5],
}
# Šířka otvoru, práh a horní hrana dveří; Tatra má práh podle dveří (snížený nástup uprostřed).
OTVOR = {'tram': (1.3, [0.36], 2.55), 'tatra': (1.2, [0.78, 0.36, 0.78], 2.74), 'bus': (1.2, [0.34], 2.48)}
PULSIRKA = {'tram': 1.25, 'tatra': 1.24, 'bus': 1.275, 'trolejbus': 1.275}
KOLA = {'bus': [3.3, -2.6], 'trolejbus': [2.52, -3.36]}
PODVOZKY = {'tram-predni': [0.47], 'tram-stredni': [2.79, -2.79], 'tram-zadni': [-0.47], 'tatra': [3.2, -3.2]}
# Cedule s linkou jako userData.sign ve hře (y, z, sklon, šířka; boční cedule x, y, z).
CEDULE = {
    'tram-predni': (2.66, 4.276, -0.35, 1.58, (1.259, 2.65, -0.5)),
    'tatra': (2.91, 7.25, -0.2, 1.17, None),
    'bus': (2.34, 6.0 - 0.121, -0.08, 1.65, (1.284, 2.58, 2.0)),
    'trolejbus': (2.34, 5.9 - 0.121, -0.08, 1.65, (1.284, 2.58, 2.0)),
}


def command(output):
    if os.environ.get('BLENDER'):
        return [os.environ['BLENDER'], '--background', '--factory-startup', '--python', str(SCRIPT), '--', '--glb', output]
    if os.environ.get('BLENDER_PYTHON'):
        return [os.environ['BLENDER_PYTHON'], str(SCRIPT), '--glb', output]
    return None


def styl(vuz):
    return 'tram' if vuz.startswith('tram-') else vuz


_MODEL = None


def site():
    global _MODEL
    if _MODEL is None:
        popis, binarni = nacti_glb(DISTRIBUTED)
        _MODEL = {}
        for uzel in popis['nodes']:
            cast = popis['meshes'][uzel['mesh']]['primitives'][0]
            atributy = {jmeno: cti_pristup(popis, binarni, index) for jmeno, index in cast['attributes'].items()}
            atributy['indexy'] = cti_pristup(popis, binarni, cast['indices'])
            _MODEL[uzel['name']] = atributy
    return _MODEL


def trojuhelniky(sit):
    return len(sit['indexy']) // 3


def pocet_kridel(vuz):
    return len(DVERE[vuz]) * (4 if vuz == 'tatra' else 2)


def troj_dilu(sit, dily, posun=(0.0, 0.0, 0.0), meritko_y=1.0):
    """Trojúhelníky sítě z vybraných dílů (podle dílu prvního vrcholu), posunuté jako ve hře."""
    body, uv, indexy = sit['POSITION'], sit['TEXCOORD_0'], sit['indexy']
    vysledek = []
    for i in range(0, len(indexy), 3):
        a, b, c = indexy[i : i + 3]
        if DILY[uv[a][1]] not in dily:
            continue
        vysledek.append(tuple((p[0] + posun[0], p[1] * meritko_y + posun[1], p[2] + posun[2]) for p in (body[a], body[b], body[c])))
    return vysledek


def kridla_zavrena(vuz, uroven):
    """Zavřená křídla na místech, kam je staví setModelDoors() ve hře."""
    model = site()
    vysledek = []
    if vuz == 'tatra':
        sit = model['kridlo-tatra-%s' % uroven]
        sirka, schody, vrch = OTVOR['tatra']
        for z, schod in zip(DVERE[vuz], schody):
            for smer in (-1, 1):
                for dil in range(2):
                    zz = z - smer * sirka / 2 + smer * sirka / 4 * (dil + 0.5)
                    vysledek += troj_dilu(sit, DILY, (-1.24 - 0.012, schod, zz), vrch - schod)
        return vysledek
    sit = model['kridlo-%s-%s' % (styl(vuz), uroven)]
    sirka = OTVOR['tram' if vuz.startswith('tram-') else 'bus'][0]
    for z in DVERE[vuz]:
        for smer in (-1, 1):
            vysledek += troj_dilu(sit, DILY, (0.0, 0.0, z + smer * sirka / 4))
    return vysledek


def paprsek(trojuhelniky_site, pocatek, smer):
    """Vzdálenost k nejbližšímu průsečíku paprsku s trojúhelníky (Möller–Trumbore), nebo None."""
    nejblizsi = None
    for a, b, c in trojuhelniky_site:
        e1 = [b[i] - a[i] for i in range(3)]
        e2 = [c[i] - a[i] for i in range(3)]
        p = [smer[1] * e2[2] - smer[2] * e2[1], smer[2] * e2[0] - smer[0] * e2[2], smer[0] * e2[1] - smer[1] * e2[0]]
        det = sum(e1[i] * p[i] for i in range(3))
        if abs(det) < 1e-12:
            continue
        t0 = [pocatek[i] - a[i] for i in range(3)]
        u = sum(t0[i] * p[i] for i in range(3)) / det
        if u < 0 or u > 1:
            continue
        q = [t0[1] * e1[2] - t0[2] * e1[1], t0[2] * e1[0] - t0[0] * e1[2], t0[0] * e1[1] - t0[1] * e1[0]]
        v = sum(smer[i] * q[i] for i in range(3)) / det
        if v < 0 or u + v > 1:
            continue
        t = sum(e2[i] * q[i] for i in range(3)) / det
        if t > 1e-6 and (nejblizsi is None or t < nejblizsi):
            nejblizsi = t
    return nejblizsi


class TransitModelTest(unittest.TestCase):
    def test_glb_has_every_vehicle_level_and_door_leaf_with_groups_and_parts(self):
        model = site()
        jmena = {'%s-%s' % (v, u) for v in VOZY for u in UROVNE} | {'kridlo-%s-%s' % (s, u) for s in STYLY for u in UROVNE}
        self.assertEqual(set(model), jmena)
        for jmeno, sit in model.items():
            self.assertEqual(sorted(k for k in sit if k != 'indexy'), ['NORMAL', 'POSITION', 'TEXCOORD_0'], jmeno)
            for skupina, dil in sit['TEXCOORD_0']:
                self.assertTrue(0 <= skupina < len(SKUPINY), jmeno)
                self.assertTrue(0 <= dil < len(DILY), jmeno)
                if jmeno.startswith('kridlo-'):
                    self.assertEqual(dil, 0, jmeno)
            for nx, ny, nz in sit['NORMAL']:
                self.assertAlmostEqual(math.sqrt(nx * nx + ny * ny + nz * nz), 1.0, places=3, msg=jmeno)

    def test_triangle_budget_and_file_size(self):
        model = site()
        for vuz in VOZY:
            strop = 3500 if vuz.startswith('tram-') else 5000
            for uroven, limit in (('plna', strop), ('lehka', DNES[vuz]['troj'])):
                kridlo = trojuhelniky(model['kridlo-%s-%s' % (styl(vuz), uroven)])
                pocet = trojuhelniky(model['%s-%s' % (vuz, uroven)]) + pocet_kridel(vuz) * kridlo
                self.assertLessEqual(pocet, limit, (vuz, uroven))
        self.assertLess(DISTRIBUTED.stat().st_size, 1_500_000)

    def test_body_fits_todays_length_width_and_height(self):
        model = site()
        for vuz in VOZY:
            dnes = DNES[vuz]
            zmin, zmax = dnes['z']
            for uroven in UROVNE:
                for x, y, z in model['%s-%s' % (vuz, uroven)]['POSITION']:
                    misto = (vuz, uroven, round(x, 3), round(y, 3), round(z, 3))
                    zrcatko = 1.9 < y < 2.75 and abs(x) > 1.0
                    tyc = vuz == 'trolejbus' and y > dnes['y'] + TOLERANCE and abs(x) <= TYCE_X
                    sberac = vuz in SBERAC and SBERAC[vuz][0] < z < SBERAC[vuz][1] and abs(x) < 0.8
                    if y < 1.9:
                        self.assertLessEqual(abs(x), dnes['x'] + TOLERANCE, misto)
                    elif abs(x) > dnes['x'] + TOLERANCE:
                        # Do strany přečnívají jen zrcátka u čela.
                        self.assertTrue(zrcatko and z > zmax - 1.6, misto)
                    if not (zmin - TOLERANCE <= z <= zmax + TOLERANCE):
                        self.assertTrue(zrcatko or tyc, misto)
                    if y > dnes['y'] + TOLERANCE:
                        self.assertTrue(tyc or sberac, misto)
                    self.assertGreaterEqual(y, -0.02, misto)

    def test_door_openings_sit_at_cabin_positions_and_closed_leaves_cover_them(self):
        model = site()
        for vuz in VOZY:
            sirka, schody, vrch = OTVOR['tram' if vuz.startswith('tram-') else 'tatra' if vuz == 'tatra' else 'bus']
            X = PULSIRKA[styl(vuz)]
            for uroven in UROVNE:
                telo = troj_dilu(model['%s-%s' % (vuz, uroven)], ('karoserie', 'vnejsi'))
                kridla = kridla_zavrena(vuz, uroven)
                for i, z in enumerate(DVERE[vuz]):
                    schod = schody[i] if len(schody) > 1 else schody[0]
                    # Paprsky míjejí spáry mezi křídly (u Tatry po 30 cm).
                    for dz in (-0.5, -0.2, -0.07, 0.07, 0.2, 0.5):
                        for y in (schod + 0.15, (schod + vrch) / 2, vrch - 0.12):
                            pocatek = (-X - 1.0, y, z + dz)
                            misto = (vuz, uroven, z, dz, y)
                            # Otvor: zvenku je až zadní stěna nástupního prostoru nebo tyč uvnitř vozu.
                            t = paprsek(telo, pocatek, (1.0, 0.0, 0.0))
                            self.assertTrue(t is None or t > 1.0 + 0.06, misto + (t,))
                            # Zavřené křídlo leží v rovině boku a otvor zakryje.
                            t = paprsek(kridla, pocatek, (1.0, 0.0, 0.0))
                            self.assertIsNotNone(t, misto)
                            self.assertAlmostEqual(t, 1.0 - 0.021, delta=0.02, msg=misto)
                    # Kus vedle dveří je plný bok vozu.
                    for dz in (-sirka / 2 - 0.12, sirka / 2 + 0.12):
                        t = paprsek(telo, (-X - 1.0, (schod + vrch) / 2, z + dz), (1.0, 0.0, 0.0))
                        self.assertIsNotNone(t, (vuz, uroven, z, dz))
                        self.assertLess(t, 1.0 + 0.08, (vuz, uroven, z, dz))

    def test_wheels_and_bogies_sit_at_cabin_positions(self):
        model = site()
        for vuz in VOZY:
            for uroven in UROVNE:
                sit = model['%s-%s' % (vuz, uroven)]
                kola = [(x, y, z) for (x, y, z), (s, _) in zip(sit['POSITION'], sit['TEXCOORD_0']) if SKUPINY[s] in ('guma', 'disk', 'kov') and y < 1.1]
                if vuz in KOLA:
                    for strana in (-1, 1):
                        for kz in KOLA[vuz]:
                            pneu = [(y, z) for x, y, z in kola if x * strana > 0.8 and abs(z - kz) < 0.7]
                            self.assertTrue(pneu, (vuz, uroven, strana, kz))
                            stred_z = (min(z for _, z in pneu) + max(z for _, z in pneu)) / 2
                            self.assertAlmostEqual(stred_z, kz, delta=0.03, msg=(vuz, uroven, strana, kz))
                            # Vrcholy běhounu leží o půl rozdílu tětivy vně (lehká úroveň má méně stran).
                            self.assertAlmostEqual(max(y for y, _ in pneu), 0.97, delta=0.04, msg=(vuz, uroven, kz))
                            self.assertLessEqual(min(y for y, _ in pneu), 0.01, (vuz, uroven, kz))
                else:
                    for pz in PODVOZKY[vuz]:
                        for strana in (-1, 1):
                            # Kola podvozku jsou v pásu 0,55–1 m od osy vozu, schody a prahy dál.
                            kolo = [z for x, y, z in kola if 0.55 < x * strana < 1.0 and y < 0.7 and abs(z - pz) < 1.4]
                            self.assertTrue(kolo, (vuz, uroven, pz, strana))
                            self.assertAlmostEqual((min(kolo) + max(kolo)) / 2, pz, delta=0.03, msg=(vuz, uroven, pz))

    def test_line_signs_sit_just_in_front_of_the_body(self):
        model = site()
        for vuz, (y, z, sklon, sirka, bok) in CEDULE.items():
            for uroven in UROVNE:
                telo = troj_dilu(model['%s-%s' % (vuz, uroven)], ('karoserie', 'vnejsi'))
                vyska = 0.5 * sirka / 2.1
                normala = (0.0, -math.sin(sklon), math.cos(sklon))
                for u in (-0.45, 0.0, 0.45):
                    for v in (-0.4, 0.0, 0.4):
                        bod = (u * sirka, y + v * vyska * math.cos(sklon), z + v * vyska * math.sin(sklon))
                        # Před cedulí nic není a těsně za ní je čelo vozu.
                        pred = paprsek(telo, bod, normala)
                        self.assertIsNone(pred, (vuz, uroven, u, v, pred))
                        za = paprsek(telo, bod, tuple(-c for c in normala))
                        self.assertIsNotNone(za, (vuz, uroven, u, v))
                        self.assertLess(za, 0.08 if uroven == 'plna' else 0.1, (vuz, uroven, u, v))
                if bok is None:
                    continue
                bx, by, bz = bok
                for strana in (-1, 1):
                    for u in (-0.45, 0.0, 0.45):
                        for v in (-0.4, 0.0, 0.4):
                            bod = (strana * bx, by + v * 0.19, bz + u * 1.09)
                            self.assertIsNone(paprsek(telo, bod, (strana, 0.0, 0.0)), (vuz, uroven, strana, u, v))
                            za = paprsek(telo, bod, (-strana, 0.0, 0.0))
                            self.assertIsNotNone(za, (vuz, uroven, strana, u, v))
                            self.assertLess(za, 0.04, (vuz, uroven, strana, u, v))

    def test_lamps_glow_at_both_ends_and_both_sides(self):
        model = site()
        for vuz in VOZY:
            celo = vuz in ('tram-predni', 'tatra', 'bus', 'trolejbus')
            zad = vuz in ('tram-zadni', 'tatra', 'bus', 'trolejbus')
            zmin, zmax = DNES[vuz]['z']
            for uroven in UROVNE:
                sit = model['%s-%s' % (vuz, uroven)]
                svetla = {}
                for (x, _, z), (s, d) in zip(sit['POSITION'], sit['TEXCOORD_0']):
                    if SKUPINY[s] in ('svetlo', 'koncove', 'obrysove'):
                        # Svítí jen díl světel, který hra kreslí materiálem lampMat.
                        self.assertEqual(DILY[d], 'svetla', (vuz, uroven))
                        svetla.setdefault(SKUPINY[s], []).append((x, z))
                    if DILY[d] == 'svetla':
                        self.assertIn(SKUPINY[s], ('svetlo', 'koncove', 'obrysove', 'cerna'), (vuz, uroven))
                if not (celo or zad):
                    self.assertEqual(svetla, {}, vuz)
                    continue
                for lampa, konec, ma in (('svetlo', zmax, celo), ('koncove', zmin, zad)):
                    if not ma:
                        self.assertNotIn(lampa, svetla, (vuz, uroven))
                        continue
                    mista = svetla[lampa]
                    self.assertTrue(all(abs(z - konec) < 1.0 for _, z in mista), (vuz, uroven, lampa))
                    self.assertTrue(any(x > 0.4 for x, _ in mista) and any(x < -0.4 for x, _ in mista), (vuz, uroven, lampa))

    def test_paint_glass_and_door_leaves(self):
        model = site()
        for vuz in VOZY:
            for uroven in UROVNE:
                skupiny = {(SKUPINY[s], DILY[d]) for s, d in model['%s-%s' % (vuz, uroven)]['TEXCOORD_0']}
                self.assertIn((LAK[vuz], 'karoserie'), skupiny, (vuz, uroven))
                self.assertIn(('sklo', 'vnejsi'), skupiny, (vuz, uroven))
                self.assertIn(('sklo', 'karoserie'), skupiny, (vuz, uroven))
                # Cizí lak na voze není. Žluté jsou v autobusech jen tyče u dveří.
                for lak in {'cervena', 'zelena'} - {LAK[vuz]}:
                    self.assertNotIn(lak, {s for s, _ in skupiny}, (vuz, uroven))
        for styl_kridla in STYLY:
            for uroven in UROVNE:
                sit = model['kridlo-%s-%s' % (styl_kridla, uroven)]
                skupiny = {SKUPINY[s] for s, _ in sit['TEXCOORD_0']}
                self.assertIn('sklo', skupiny, (styl_kridla, uroven))
                xs = [x for x, _, _ in sit['POSITION']]
                ys = [y for _, y, _ in sit['POSITION']]
                zs = [z for _, _, z in sit['POSITION']]
                if styl_kridla == 'tatra':
                    # Skládací křídlo jednotkové výšky, hra ho natáhne od prahu k horní hraně dveří.
                    self.assertAlmostEqual(min(ys), 0.0, delta=0.005)
                    self.assertAlmostEqual(max(ys), 1.0, delta=0.005)
                    self.assertLessEqual(max(abs(z) for z in zs), 0.15)
                    continue
                sirka, (prah,), vrch = OTVOR['tram' if styl_kridla == 'tram' else 'bus']
                self.assertAlmostEqual(min(ys), prah, delta=0.005, msg=styl_kridla)
                self.assertAlmostEqual(max(ys), vrch, delta=0.005, msg=styl_kridla)
                self.assertAlmostEqual(max(zs) - min(zs), sirka / 2 - 0.024, delta=0.005, msg=styl_kridla)
                # Vnější líc leží jako dnešní křídlo 2,1 cm vně boku.
                self.assertAlmostEqual(min(xs), -(PULSIRKA[styl_kridla] + 0.021), delta=0.005, msg=styl_kridla)

    def test_blender_rebuilds_distributed_glb_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as directory:
            outputs = [str(Path(directory) / f'beh-{i}.glb') for i in range(2)]
            if command(outputs[0]) is None:
                self.skipTest('Blender není k dispozici (nastav BLENDER nebo BLENDER_PYTHON)')
            for output in outputs:
                result = subprocess.run(command(output), capture_output=True, text=True, cwd=ROOT)
                self.assertEqual(result.returncode, 0, result.stdout[-2000:] + result.stderr[-2000:])
                self.assertIn('kridlo-trolejbus-lehka', result.stdout)
            digests = {hashlib.sha256(Path(output).read_bytes()).hexdigest() for output in outputs}
            self.assertEqual(digests, {hashlib.sha256(DISTRIBUTED.read_bytes()).hexdigest()})


if __name__ == '__main__':
    unittest.main()
