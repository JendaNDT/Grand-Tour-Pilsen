"""Vozy MHD z Blenderu (E139): obsah distribuovaného GLB, rozměry, dveře, kola, cedule, interiér a opakovatelné sestavení.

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
DILY = ['karoserie', 'vnejsi', 'svetla', 'interier', 'okna', 'stropni-svetla', 'zrcatka', 'kryt-narazniku']
DILY += ['kabina-sklo', 'stanoviste', 'kabina']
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
    # Trolejbus po E140: 12,0 m a troje dveře podle výkresu výrobce (vůz z kódu má o 82 trojúhelníků víc).
    'trolejbus': {'troj': 2358, 'z': (-6.097, 6.029), 'x': 1.283, 'y': 3.33},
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
    'trolejbus': [4.88, 0.54, -4.24],
}
# Šířka otvoru, práh a horní hrana dveří; Tatra má práh podle dveří (snížený nástup uprostřed).
OTVOR = {'tram': (1.3, [0.36], 2.55), 'tatra': (1.2, [0.78, 0.36, 0.78], 2.74), 'bus': (1.2, [0.34], 2.48)}
PULSIRKA = {'tram': 1.25, 'tatra': 1.24, 'bus': 1.275, 'trolejbus': 1.275}
KOLA = {'bus': [3.3, -2.6], 'trolejbus': [3.3, -2.59]}
PODVOZKY = {'tram-predni': [0.47], 'tram-stredni': [2.79, -2.79], 'tram-zadni': [-0.47], 'tatra': [3.2, -3.2]}
# Cedule s linkou jako userData.sign ve hře (y, z, sklon, šířka; boční cedule x, y, z).
CEDULE = {
    'tram-predni': (2.66, 4.276, -0.35, 1.58, (1.259, 2.65, -0.5)),
    'tatra': (2.91, 7.25, -0.2, 1.17, None),
    'bus': (2.34, 6.0 - 0.121, -0.08, 1.65, (1.284, 2.58, 2.0)),
    'trolejbus': (2.34, 6.0 - 0.121, -0.08, 1.65, (1.284, 2.58, 2.0)),
}
# Interiér podle tram-cabin.js: délka článku, kudy hráč chodí (min, max) a řady sedadel v x = ±0,81.
DELKA = {'tram-predni': 9.4, 'tram-stredni': 10.34, 'tram-zadni': 9.4}
KLOUB = {'tram-predni': {-1}, 'tram-stredni': {-1, 1}, 'tram-zadni': {1}}
CHUZE = {
    'tram-predni': (-4.7, 3.05),
    'tram-stredni': (-5.17, 5.17),
    'tram-zadni': (-3.05, 4.7),
    'tatra': (-6.53, 6.48),
    'bus': (-5.1, 5.04),
    'trolejbus': (-5.1, 4.96),
}
RADY = {
    'tram-predni': [-1.9, -0.85, 0.2, 1.25],
    'tram-stredni': [-3.6, -2.5, -1.4, 1.4, 2.5, 3.6],
    'tram-zadni': [-1.25, -0.2, 0.85, 1.9],
    'tatra': [-4.9, -3.85, -2.8, -1.75, 1.55, 2.6, 3.65, 4.7],
    'bus': [-3.07, -1.95, 0.63, 1.76, 2.94],
}
SEDADLO_X = 0.81
# Trolejbus (E140) má sedadla jinak na každé straně: u dveří (−x) jen mezi nimi, na +x i na zadní plošině.
PO_STRANACH = {
    'trolejbus': [(-SEDADLO_X, z) for z in (-3.0, -1.9, -0.75, 1.95, 3.1)]
    + [(SEDADLO_X, z) for z in (-4.6, -3.0, -1.9, 1.95, 3.1)],
}


def sedadla(vuz):
    return PO_STRANACH.get(vuz) or [(x, z) for z in RADY[vuz] for x in (-SEDADLO_X, SEDADLO_X)]


def tyce(vuz, strana):
    """Svislé tyče na straně: 33 cm za opěradlem každého druhého sedadla od zádi."""
    zs = sorted(z for x, z in sedadla(vuz) if x * strana > 0)
    return [z - 0.33 for z in zs[::2]]

# Podlaha: tramvaje 0,36 m, autobusy 0,34 m (jako dnešní vozy); Tatra má vysokou podlahu 0,82 m
# a uprostřed snížený nástup se schodem na každé straně.
PODLAHA = {'tram': 0.36, 'bus': 0.34, 'trolejbus': 0.34}
TATRA_PODLAHA = [(-1.2, -1.0, 0.635), (-1.0, 1.0, 0.45), (1.0, 1.2, 0.635)]
# Sedák je 0,47 m nad podlahou; nad koly autobusu a trolejbusu leží na krytu kola ve výšce 1,1 m.
SEDAK = 0.47
SEDAK_NAD_KOLEM = (1.10, 0.78)
# Výška pohledu z uličky na okna (nad opěradly sedadel a pod madly).
OKNA_Y = {'tram': 1.8, 'tatra': 2.2, 'bus': 1.8, 'trolejbus': 1.8}
VYSKA_HLAVY = 1.9
TL = 0.07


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


class Steny:
    """Trojúhelníky s obalovými kvádry pro rychlé paprsky podél os."""

    def __init__(self, trojuhelniky_site):
        self.troj = [(t, tuple(min(b[i] for b in t) for i in range(3)), tuple(max(b[i] for b in t) for i in range(3))) for t in trojuhelniky_site]

    def paprsek(self, pocatek, osa, smer):
        jine = [i for i in range(3) if i != osa]
        kandidati = []
        for t, lo, hi in self.troj:
            if all(lo[i] - 1e-6 <= pocatek[i] <= hi[i] + 1e-6 for i in jine):
                if (hi[osa] - pocatek[osa]) * smer > 0 or (lo[osa] - pocatek[osa]) * smer > 0:
                    kandidati.append(t)
        vektor = tuple(float(smer) if i == osa else 0.0 for i in range(3))
        return paprsek(kandidati, pocatek, vektor)


def podlaha(vuz, z):
    if vuz == 'tatra':
        return next((y for a, b, y in TATRA_PODLAHA if a <= z <= b), 0.82)
    return PODLAHA[styl(vuz)]


def interier(vuz, skupiny=None, dily=('interier', 'okna', 'stropni-svetla')):
    sit = site()['%s-interier' % vuz]
    body, uv, indexy = sit['POSITION'], sit['TEXCOORD_0'], sit['indexy']
    vysledek = []
    for i in range(0, len(indexy), 3):
        a, b, c = indexy[i : i + 3]
        if DILY[uv[a][1]] in dily and (skupiny is None or SKUPINY[uv[a][0]] in skupiny):
            vysledek.append((tuple(body[a]), tuple(body[b]), tuple(body[c])))
    return vysledek


def rozsah_sten(vuz):
    """Kde má vnitřek boční stěny: kudy hráč chodí, u kloubu tramvaje jen po průchod."""
    lo, hi = CHUZE[vuz]
    if vuz in DELKA:
        konec = DELKA[vuz] / 2 - 0.26
        lo, hi = max(lo, -konec), min(hi, konec)
    return lo, hi


def kroky(a, b, krok):
    n = int(math.floor((b - a) / krok + 1e-9))
    return [a + i * krok for i in range(n + 1)]


class TransitModelTest(unittest.TestCase):
    def test_glb_has_every_vehicle_level_and_door_leaf_with_groups_and_parts(self):
        model = site()
        jmena = {'%s-%s' % (v, u) for v in VOZY for u in UROVNE} | {'kridlo-%s-%s' % (s, u) for s in STYLY for u in UROVNE}
        jmena |= {'%s-interier' % v for v in VOZY}
        self.assertEqual(set(model), jmena)
        for jmeno, sit in model.items():
            self.assertEqual(sorted(k for k in sit if k != 'indexy'), ['NORMAL', 'POSITION', 'TEXCOORD_0'], jmeno)
            # Vnějšek nese karoserii, vnější sklo, světla, zrcátka a kryty nárazníků (E141), v plné úrovni
            # i sklo kabiny, stanoviště a vnitřek kabiny (E147). Interiér nese vnitřek, okna, stropní světla,
            # sklo okna ve stěně kabiny tramvaje a Tatry a tu stěnu celou (kabina) a s otvorem (stanoviště).
            if jmeno.startswith('kridlo-'):
                povolene = {0}
            elif jmeno.endswith('-interier'):
                povolene = {3, 4, 5, 8, 9, 10}
            else:
                povolene = {0, 1, 2, 6, 7, 8, 9, 10} if jmeno.endswith('-plna') else {0, 1, 2, 6, 7}
            for skupina, dil in sit['TEXCOORD_0']:
                self.assertTrue(0 <= skupina < len(SKUPINY), jmeno)
                self.assertIn(dil, povolene, jmeno)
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
            # Při svezení se kreslí plný vnějšek s křídly a interiér: nejvýš 9 000 trojúhelníků.
            plny = trojuhelniky(model['%s-plna' % vuz]) + pocet_kridel(vuz) * trojuhelniky(model['kridlo-%s-plna' % styl(vuz)])
            self.assertLessEqual(plny + trojuhelniky(model['%s-interier' % vuz]), 9000, vuz)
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
                        # Do strany přečnívají jen zrcátka u kabiny (40T je obousměrná, kabiny má na obou koncích).
                        self.assertTrue(zrcatko and (z > zmax - 1.6 or (vuz == 'tram-zadni' and z < zmin + 1.6)), misto)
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
                telo = troj_dilu(model['%s-%s' % (vuz, uroven)], ('karoserie', 'vnejsi', 'kabina-sklo'))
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
                telo = troj_dilu(model['%s-%s' % (vuz, uroven)], ('karoserie', 'vnejsi', 'kabina-sklo'))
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

    def test_interior_floor_and_headroom_where_the_player_walks(self):
        for vuz in VOZY:
            steny = Steny(interier(vuz))
            lo, hi = CHUZE[vuz]
            body = [(x, z) for z in kroky(lo + 0.01, hi - 0.01, 0.2) for x in (0.0, -0.35, 0.35, -0.5, 0.5)]
            # U dveří hráč chodí až k nástupu (−x); tyč stojí 14 cm od hrany otvoru.
            sirka = OTVOR['tram' if vuz.startswith('tram-') else 'tatra' if vuz == 'tatra' else 'bus'][0]
            for zd in DVERE[vuz]:
                body += [(x, z) for z in kroky(zd - sirka / 2 + 0.22, zd + sirka / 2 - 0.22, 0.1) for x in (-0.7, -0.9) if lo <= z <= hi]
            for x, z in body:
                if vuz == 'tatra' and any(abs(z - hrana) < 0.04 for a, b, _ in TATRA_PODLAHA for hrana in (a, b)):
                    continue
                y = podlaha(vuz, z)
                misto = (vuz, x, round(z, 2))
                # Podlaha leží 3 mm pod výškou podlahy vozu, nad ní je volno aspoň 1,9 m.
                t = steny.paprsek((x, y + 1.0, z), 1, -1)
                self.assertIsNotNone(t, misto)
                self.assertAlmostEqual(y + 1.0 - t, y - 0.003, delta=0.006, msg=misto)
                t = steny.paprsek((x, y + 0.02, z), 1, 1)
                self.assertIsNotNone(t, misto)
                self.assertGreaterEqual(t + 0.02, VYSKA_HLAVY, misto)

    def test_seats_sit_at_cabin_positions_facing_forward(self):
        for vuz in VOZY:
            skupina = 'sedadlo-bus' if vuz in ('bus', 'trolejbus') else 'sedadlo'
            steny = Steny(interier(vuz, (skupina, 'cerna'), ('interier',)))
            for x, z in sedadla(vuz):
                vyska, dosah = SEDAK_NAD_KOLEM
                nad_kolem = any(abs(z - kz) < dosah for kz in KOLA.get(vuz, []))
                sedak = vyska if nad_kolem else podlaha(vuz, z) + SEDAK
                misto = (vuz, x, z)
                t = steny.paprsek((x, 2.2, z), 1, -1)
                self.assertIsNotNone(t, misto)
                self.assertAlmostEqual(2.2 - t, sedak, delta=0.01, msg=misto)
                # Opěradlo je za sedákem (sedí se čelem k +z), před ním je volno.
                t = steny.paprsek((x, sedak + 0.3, z - 0.6), 2, 1)
                self.assertIsNotNone(t, misto)
                self.assertTrue(0.2 < t < 0.45, misto + (t,))
            # Kde podle rozvržení sedadlo není (trolejbus naproti prostředním dveřím), sedák nečeká.
            for x, z in PO_STRANACH.get(vuz, []):
                naproti = (-x, z)
                if naproti not in sedadla(vuz):
                    t = steny.paprsek((-x, 2.2, z), 1, -1)
                    self.assertTrue(t is None or 2.2 - t < 0.4, (vuz, naproti, t))

    def test_interior_walls_have_windows_and_ceiling_lights(self):
        for vuz in VOZY:
            X = PULSIRKA[styl(vuz)]
            steny = Steny(interier(vuz, None, ('interier', 'okna')))
            y = OKNA_Y[styl(vuz)]
            lo, hi = rozsah_sten(vuz)
            sirka = OTVOR['tram' if vuz.startswith('tram-') else 'tatra' if vuz == 'tatra' else 'bus'][0]
            for strana in (-1, 1):
                # Tramvaj má dveře na obou bocích (na +x zavřené), ostatní vozy jen na −x.
                dvere = DVERE[vuz] if strana < 0 or vuz.startswith('tram-') else []
                sklo = 0
                vzorky = [z for z in kroky(lo + 0.05, hi - 0.05, 0.1) if all(abs(z - zd) > sirka / 2 + 0.06 for zd in dvere)]
                vzorky = [z for z in vzorky if all(abs(z - zt) > 0.04 for zt in tyce(vuz, strana))]
                for z in vzorky:
                    t = steny.paprsek((0.0, y, z), 0, strana)
                    misto = (vuz, strana, round(z, 2))
                    # Z uličky je vidět stěna vnitřku nebo sklo okna, nikdy ven mimo dveře.
                    self.assertIsNotNone(t, misto)
                    self.assertTrue(X - TL - 0.005 <= t <= X, misto + (t,))
                    sklo += t > X - 0.03
                self.assertGreater(sklo, 0.5 * len(vzorky), (vuz, strana))
            okna = {SKUPINY[s] for (s, d) in site()['%s-interier' % vuz]['TEXCOORD_0'] if DILY[d] == 'okna'}
            self.assertEqual(okna, {'sklo'}, vuz)
            # Dva pásy stropních světel pod stropem podél většiny vnitřku.
            svetla = interier(vuz, None, ('stropni-svetla',))
            self.assertTrue(svetla, vuz)
            body = [b for t in svetla for b in t]
            for strana in (-1, 1):
                pas = [b for b in body if b[0] * strana > 0]
                self.assertTrue(all(0.4 < abs(b[0]) < 0.56 for b in pas), vuz)
                self.assertGreaterEqual(min(b[1] for b in pas), podlaha(vuz, 3.0) + VYSKA_HLAVY, vuz)
                self.assertGreater(max(b[2] for b in pas) - min(b[2] for b in pas), 0.7 * (hi - lo), vuz)
            skupiny = {SKUPINY[s] for (s, d) in site()['%s-interier' % vuz]['TEXCOORD_0'] if DILY[d] == 'stropni-svetla'}
            self.assertEqual(skupiny, {'stropni'}, vuz)

    def test_interior_stays_inside_the_body(self):
        model = site()
        for vuz in VOZY:
            obal = Steny(troj_dilu(model['%s-plna' % vuz], ('karoserie', 'vnejsi', 'kabina-sklo')))
            sirka, _, vrch = OTVOR['tram' if vuz.startswith('tram-') else 'tatra' if vuz == 'tatra' else 'bus']
            body = {tuple(round(c, 4) for c in b) for t in interier(vuz) for b in t}
            kloub = KLOUB.get(vuz, set())
            krajni = {}
            for b in body:
                x, y, z = b
                # Průchod do kloubu tramvaje končí na konci článku, dál je měch (není součástí vozu).
                if any(z * konec > DELKA[vuz] / 2 - 0.3 for konec in kloub):
                    continue
                for klic, hodnota in (((0, x > 0, round(y / 0.25), round(z / 0.25)), abs(x)), ((2, z > 0, round(x / 0.25), round(y / 0.25)), abs(z)), ((1, True, round(x / 0.25), round(z / 0.25)), y)):
                    if hodnota > krajni.get(klic, (-1, None))[0]:
                        krajni[klic] = (hodnota, b)
            for (osa, kladny, _, _), (_, b) in sorted(krajni.items()):
                smer = 1 if kladny else -1
                if osa == 2 and smer in kloub:
                    continue
                # Otvor dveří na −x i jeho hrany zakryjí zavřená křídla (ověřuje test dveří).
                if osa == 0 and smer < 0 and b[1] < vrch + 0.01 and any(abs(b[2] - zd) < sirka / 2 + 0.01 for zd in DVERE[vuz]):
                    continue
                t = obal.paprsek(b, osa, smer)
                self.assertIsNotNone(t, (vuz, osa, smer, b))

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


class TransitDamagePartsTest(unittest.TestCase):
    def test_mirrors_and_bumper_covers_are_separate_outside_parts(self):
        """E141: zrcátka (po stranách nad pasem) a kryty nárazníků (dole na konci vozu) jsou samostatné díly."""
        model = site()
        # Tatra T3 nemá v modelu zrcátka ani kryt spřáhla, střední článek tramvaje nemá kabinu.
        for vuz in VOZY:
            if vuz in ('tatra', 'tram-stredni'):
                continue
            sit = model['%s-plna' % vuz]
            dily = {}
            for (skupina, dil), (x, y, z) in zip(sit['TEXCOORD_0'], sit['POSITION']):
                dily.setdefault(DILY[dil], []).append((x, y, z))
            zrcatka = dily.get('zrcatka', [])
            self.assertTrue(zrcatka, vuz)
            self.assertTrue(all(abs(x) > 1.0 and 1.9 < y < 2.75 for x, y, z in zrcatka), vuz)
            self.assertTrue(any(x < 0 for x, _, _ in zrcatka) and any(x > 0 for x, _, _ in zrcatka), vuz)
            kryt = dily.get('kryt-narazniku', [])
            self.assertTrue(kryt, vuz)
            self.assertTrue(all(y < 0.7 for _, y, _ in kryt), vuz)
            zs = [z for _, _, z in sit['POSITION']]
            self.assertTrue(all(abs(z) > max(zs) - 0.6 or abs(z) > -min(zs) - 0.6 for _, _, z in kryt), vuz)


# Stanoviště řidiče (E147). Počty z E146 (public/models/mhd.glb 31ace17f): trojúhelníky skla vnějšku plné úrovně,
# celého vnějšku plné úrovně (bez křídel) a lehké úrovně.
SKLO_E146 = {'tram-predni': 324, 'tram-stredni': 160, 'tram-zadni': 324, 'tatra': 308, 'bus': 394, 'trolejbus': 384}
VNEJSEK_E146 = {'tram-predni': 2316, 'tram-stredni': 1586, 'tram-zadni': 2278, 'tatra': 4034, 'bus': 3891, 'trolejbus': 4249}
LEHKA_E146 = {'tram-predni': 754, 'tram-stredni': 556, 'tram-zadni': 754, 'tatra': 1548, 'bus': 1164, 'trolejbus': 1396}
# Tatra má v plné úrovni pod čelním sklem výřez do kabiny: rozřezané buňky čela a rámeček skla místo plné gumy.
VYREZ_TATRY = 26
# Kabiny: konec vozu, zda v ní sedí řidič, odkud dál sahá sklo kabiny (u od středu vozu) a stěna kabiny interiéru.
KABINY = {
    'tram-predni': (1, True, 3.0, 3.29),
    'tram-zadni': (-1, False, 3.0, 3.29),
    'tatra': (1, True, 7.0, 6.72),
    'bus': (1, True, 3.9, None),
    'trolejbus': (1, True, 3.9, None),
}
STANOVISTE_STROP = 300


def dily_site(sit):
    pocty = {}
    for i in range(0, len(sit['indexy']), 3):
        dil = DILY[sit['TEXCOORD_0'][sit['indexy'][i]][1]]
        pocty[dil] = pocty.get(dil, 0) + 1
    return pocty


def doplnky():
    popis, _ = nacti_glb(DISTRIBUTED)
    return {u['name']: u.get('extras') for u in popis['nodes']}


class DriverCabTest(unittest.TestCase):
    def test_cab_glass_is_the_old_glass_in_the_same_place(self):
        model = site()
        for vuz in VOZY:
            sit = model['%s-plna' % vuz]
            sklo = [t for t in troj_dilu(sit, ('karoserie', 'vnejsi', 'kabina-sklo'))]
            skupiny = [SKUPINY[sit['TEXCOORD_0'][sit['indexy'][i]][0]] for i in range(0, len(sit['indexy']), 3) if DILY[sit['TEXCOORD_0'][sit['indexy'][i]][1]] in ('karoserie', 'vnejsi', 'kabina-sklo')]
            self.assertEqual(sum(1 for sk in skupiny if sk == 'sklo'), SKLO_E146[vuz], vuz)
            self.assertEqual(len(sklo), len(skupiny))
            # Sklo kabiny je jen sklo a leží u konce s kabinou.
            kabina = troj_dilu(sit, ('kabina-sklo',))
            sk_kabiny = {SKUPINY[s] for (s, d) in sit['TEXCOORD_0'] if DILY[d] == 'kabina-sklo'}
            if vuz not in KABINY:
                self.assertEqual(kabina, [], vuz)
                continue
            konec, _, od, _ = KABINY[vuz]
            self.assertEqual(sk_kabiny, {'sklo'}, vuz)
            body = [b for t in kabina for b in t]
            self.assertTrue(all(b[2] * konec > od for b in body), vuz)
            # Čelní sklo nad 1,9 m a boční okno u řidiče (u Tatry je okno kabiny jen v čele).
            self.assertTrue(any(b[1] > 1.9 and abs(b[0]) < 0.5 for b in body), vuz)
            if vuz != 'tatra':
                self.assertTrue(any(abs(b[0]) > PULSIRKA[styl(vuz)] - 0.01 for b in body), vuz)

    def test_outside_looks_as_before_and_light_level_is_unchanged(self):
        model = site()
        for vuz in VOZY:
            pocty = dily_site(model['%s-plna' % vuz])
            vnejsek = sum(n for d, n in pocty.items() if d not in ('stanoviste', 'kabina'))
            self.assertEqual(vnejsek, VNEJSEK_E146[vuz] + (VYREZ_TATRY if vuz == 'tatra' else 0), vuz)
            lehka = dily_site(model['%s-lehka' % vuz])
            self.assertEqual(sum(lehka.values()), LEHKA_E146[vuz], vuz)
            self.assertFalse({'kabina-sklo', 'stanoviste', 'kabina'} & set(lehka), vuz)

    def test_station_has_at_most_300_triangles_per_cab(self):
        model = site()
        for vuz in VOZY:
            pocty = dily_site(model['%s-plna' % vuz])
            stanoviste = pocty.get('stanoviste', 0) + pocty.get('kabina', 0)
            if vuz in KABINY:
                self.assertGreater(pocty.get('stanoviste', 0), 60, vuz)
                self.assertLessEqual(stanoviste, STANOVISTE_STROP, vuz)
            else:
                self.assertEqual(stanoviste, 0, vuz)

    def test_station_stays_inside_the_body_above_the_cab_floor(self):
        model = site()
        extras = doplnky()
        for vuz, (konec, _, _, _) in KABINY.items():
            sit = model['%s-plna' % vuz]
            obal = Steny(troj_dilu(sit, ('karoserie', 'vnejsi', 'kabina-sklo')))
            kabina = extras['%s-plna' % vuz]['stanoviste'][0]
            X = PULSIRKA[styl(vuz)]
            body = {tuple(round(c, 4) for c in b) for t in troj_dilu(sit, ('stanoviste', 'kabina')) for b in t}
            self.assertTrue(body, vuz)
            for b in body:
                misto = (vuz,) + b
                self.assertGreaterEqual(b[1], kabina['podlaha'] - 0.005, misto)
                self.assertLessEqual(b[1], kabina['strop'] + 0.005, misto)
                self.assertLessEqual(abs(b[0]), X - 0.05, misto)
                # Nad každým bodem je střecha, pod ním spodek vozu a před ním čelo.
                for osa, smer in ((1, 1), (1, -1), (2, konec)):
                    self.assertIsNotNone(obal.paprsek(b, osa, smer), misto + (osa, smer))

    def test_station_stays_behind_the_cab_wall_of_the_interior(self):
        # Sedačka ani pult tramvaje a Tatry nesmí prostoupit stěnou kabiny do prostoru cestujících.
        model = site()
        for vuz, (konec, _, _, stena) in KABINY.items():
            if stena is None:
                continue
            for t in troj_dilu(model['%s-plna' % vuz], ('stanoviste',)):
                for b in t:
                    self.assertGreaterEqual(b[2] * konec, stena - 0.001, (vuz,) + tuple(b))

    def test_cab_points_seat_the_driver_at_the_controls(self):
        model = site()
        extras = doplnky()
        for vuz in VOZY:
            data = extras.get('%s-plna' % vuz)
            if vuz not in KABINY:
                self.assertIsNone(data, vuz)
                continue
            konec, ridic, _, _ = KABINY[vuz]
            (kabina,) = data['stanoviste']
            self.assertEqual((kabina['konec'], kabina['ridic']), (konec, ridic), vuz)
            self.assertIsNone(extras['%s-lehka' % vuz], vuz)
            stanoviste = Steny(troj_dilu(model['%s-plna' % vuz], ('stanoviste',)))
            x, y, z = kabina['sedak']
            # Sedák: pod bodem je plocha sedáku, 45–55 cm nad podlahou kabiny, opěradlo za ním.
            t = stanoviste.paprsek((x, y + 0.3, z), 1, -1)
            self.assertIsNotNone(t, vuz)
            self.assertAlmostEqual(y + 0.3 - t, y, delta=0.01, msg=vuz)
            self.assertTrue(0.45 <= y - kabina['podlaha'] <= 0.55, vuz)
            self.assertTrue(0.1 <= konec * (z - kabina['zada']) <= 0.3, vuz)
            self.assertGreaterEqual(kabina['strop'] - y, 1.0, vuz)
            # Ruce dosáhnou z ramen (zhruba 55 cm nad sedákem) na úchopy; levá ruka je vlevo od řidiče.
            for ruka, strana in zip(kabina['ruce'], (1, -1)):
                rameno = (x + strana * konec * 0.18, y + 0.55, z - konec * 0.08)
                dosah = math.dist(rameno, ruka)
                self.assertTrue(0.3 <= dosah <= 0.65, (vuz, strana, round(dosah, 3)))
                self.assertGreater((ruka[0] - x) * strana * konec, 0.05, (vuz, strana))
                self.assertGreater(konec * (ruka[2] - z), 0.0, (vuz, strana))
            if kabina['ovladac'] == 'volant':
                stred, osa, R = kabina['volant'], kabina['osa'], kabina['polomer']
                for ruka in kabina['ruce']:
                    v = [ruka[i] - stred[i] for i in range(3)]
                    self.assertAlmostEqual(math.sqrt(sum(c * c for c in v)), R, delta=0.002, msg=vuz)
                    self.assertAlmostEqual(sum(v[i] * osa[i] for i in range(3)), 0.0, delta=0.002, msg=vuz)
                    # Úchopy jsou v horní polovině věnce („za deset minut dvě“).
                    self.assertGreater(ruka[1], stred[1], vuz)
            else:
                # Levá ruka na rukojeti páky (vrchol stanoviště do 5 cm), pravá na pultu.
                vrcholy = [b for t in troj_dilu(model['%s-plna' % vuz], ('stanoviste',)) for b in t]
                self.assertLess(min(math.dist(kabina['ruce'][0], b) for b in vrcholy), 0.05, vuz)
                px, py, pz = kabina['ruce'][1]
                t = stanoviste.paprsek((px, py + 0.2, pz), 1, -1)
                self.assertIsNotNone(t, vuz)
                self.assertAlmostEqual(py + 0.2 - t, py, delta=0.01, msg=vuz)
            # Chodidla na podlaze kabiny před sedákem.
            for noha in kabina['nohy']:
                self.assertAlmostEqual(noha[1], kabina['podlaha'], delta=0.001, msg=vuz)
                self.assertTrue(0.15 <= konec * (noha[2] - z) <= 0.45, (vuz, noha))

    def test_cab_wall_window_is_cab_glass_of_the_interior(self):
        for vuz, (konec, _, _, stena) in KABINY.items():
            sklo = interier(vuz, None, ('kabina-sklo',))
            if stena is None:
                self.assertEqual(sklo, [], vuz)
                continue
            self.assertTrue(sklo, vuz)
            for t in sklo:
                for x, y, z in t:
                    self.assertAlmostEqual(z * konec, stena - 0.008, delta=0.002, msg=vuz)
                    self.assertTrue(0.0 < x < 0.6, vuz)

    def test_cab_wall_is_whole_without_drivers_and_open_at_the_window_with_them(self):
        def plocha(t):
            (ax, ay, _), (bx, by, _), (cx, cy, _) = t
            return abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2

        def pokryva(trojuhelniky, x, y):
            def znamenko(p, q, r):
                return (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1])

            for a, b, c in trojuhelniky:
                d = [znamenko((x, y), a, b), znamenko((x, y), b, c), znamenko((x, y), c, a)]
                if not (min(d) < 0 < max(d)):
                    return True
            return False

        for vuz, (konec, _, _, stena) in KABINY.items():
            cela, s_oknem = interier(vuz, None, ('kabina',)), interier(vuz, None, ('stanoviste',))
            if stena is None:
                self.assertEqual((cela, s_oknem), ([], []), vuz)
                continue
            sklo = interier(vuz, None, ('kabina-sklo',))
            body = [p for t in sklo for p in t]
            x = sum(p[0] for p in body) / len(body)
            y = sum(p[1] for p in body) / len(body)
            okno = sum(plocha(t) for t in sklo)
            for t in cela + s_oknem:
                for _, _, z in t:
                    self.assertTrue(stena - 0.006 <= z * konec <= stena + 0.001, vuz)
            # stěna a dveře: bez řidičů zakrývají okno, s řidiči v nich je otvor velikosti okna
            self.assertTrue(pokryva(cela, x, y), vuz)
            self.assertFalse(pokryva(s_oknem, x, y), vuz)
            self.assertTrue(pokryva(s_oknem, x - 0.5, y), vuz)
            rozdil = sum(plocha(t) for t in cela) - sum(plocha(t) for t in s_oknem)
            self.assertAlmostEqual(rozdil, 2 * okno, delta=0.03 * okno, msg=vuz)

    def test_bus_partition_is_behind_the_driver_seat(self):
        extras = doplnky()
        for vuz in ('bus', 'trolejbus'):
            kabina = extras['%s-plna' % vuz]['stanoviste'][0]
            prepazka = [b for t in interier(vuz, ('stena',), ('interier',)) for b in t if b[0] > 0.19 and abs(b[1] - 1.55) < 0.01]
            self.assertTrue(prepazka, vuz)
            z = max(b[2] for b in prepazka)
            self.assertTrue(0.03 < kabina['zada'] - z < 0.35, (vuz, z))
