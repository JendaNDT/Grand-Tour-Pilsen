"""Auta z Blenderu (E138): obsah distribuovaného GLB, rozměry, podběhy, světla a opakovatelné sestavení.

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
SCRIPT = ROOT / 'tools' / 'blender' / 'auta.py'
DISTRIBUTED = ROOT / 'public' / 'models' / 'auta.glb'
sys.path.insert(0, str(ROOT / 'tools' / 'blender'))
from glb_kanon import cti_pristup, nacti_glb  # noqa: E402

TYPY = ['hatch', 'sedan', 'kombi', 'suv', 'van', 'sport', 'pickup']
UROVNE = ['plna', 'lehka']
DOPLNKY = {'taxi': 'sedan', 'policie': 'kombi'}
SKUPINY = ['lak', 'sklo', 'cerna', 'chrom', 'stribro', 'svetlo', 'koncove', 'couvaci', 'smerovka', 'znacka']
SKUPINY += ['pneu', 'disk', 'disk-tmavy', 'reflektor', 'mlhovka', 'taxi', 'modra', 'zluta']
DILY = ['karoserie', 'kapota', 'dvere-l', 'dvere-p', 'naraznik-p', 'naraznik-z', 'kapota-vybava']
DILY += ['dvere-l-vybava', 'dvere-p-vybava', 'naraznik-p-vybava', 'naraznik-z-vybava', 'detail', 'smerovky']
# E141: víko kufru a zrcátka na konci seznamu. Lakované tělo tvoří prvních šest dílů, víko a zrcátka.
DILY += ['vika', 'zrcatko-l', 'zrcatko-p', 'vika-vybava', 'zrcatko-l-vybava', 'zrcatko-p-vybava']
TELO = DILY[:6] + ['vika', 'zrcatko-l', 'zrcatko-p']
# Délka, šířka a výška jako CAR_TYPES ve hře (Fabia s výškou 1,51 m jako dosavadní model), podvozek (ride).
ROZMERY = {
    'hatch': (3.9, 1.7, 1.51, 0.0),
    'sedan': (4.6, 1.8, 1.42, 0.0),
    'kombi': (4.7, 1.8, 1.48, 0.0),
    'suv': (4.6, 1.92, 1.72, 0.12),
    'van': (5.3, 2.0, 2.25, 0.08),
    'sport': (4.35, 1.86, 1.22, -0.05),
    'pickup': (5.2, 1.95, 1.75, 0.14),
}

# Posun linie oken proti základní výšce jako fleetDesign().belt ve hře.
PAS = {'hatch': 0.0, 'sedan': 0.0, 'kombi': 0.02, 'suv': 0.1, 'van': 0.23, 'sport': -0.025, 'pickup': 0.13}


def command(output):
    if os.environ.get('BLENDER'):
        return [os.environ['BLENDER'], '--background', '--factory-startup', '--python', str(SCRIPT), '--', '--glb', output]
    if os.environ.get('BLENDER_PYTHON'):
        return [os.environ['BLENDER_PYTHON'], str(SCRIPT), '--glb', output]
    return None


def podvozek(typ):
    """Kola jako carChassis() ve hře: poloměr, x a z středu kola."""
    delka, sirka, _, ride = ROZMERY[typ]
    return (0.37 if typ == 'van' or ride > 0.1 else 0.32), sirka / 2 - 0.12, delka / 2 - 0.82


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


class CarModelTest(unittest.TestCase):
    def test_glb_has_all_cars_wheels_and_extras_with_groups_and_parts(self):
        model = site()
        jmena = {'%s-%s' % (t, u) for t in TYPY for u in UROVNE} | {'%s-%s-kolo' % (t, u) for t in TYPY for u in UROVNE}
        jmena |= {'%s-%s' % (d, u) for d in DOPLNKY for u in UROVNE}
        self.assertEqual(set(model), jmena)
        for jmeno, sit in model.items():
            self.assertEqual(sorted(k for k in sit if k != 'indexy'), ['NORMAL', 'POSITION', 'TEXCOORD_0'], jmeno)
            for skupina, dil in sit['TEXCOORD_0']:
                self.assertTrue(0 <= skupina < len(SKUPINY), jmeno)
                if jmeno.endswith('-kolo'):
                    self.assertEqual(dil, 0, jmeno)
                elif jmeno.split('-')[0] in DOPLNKY:
                    self.assertEqual(DILY[dil], 'detail', jmeno)
                else:
                    self.assertLess(dil, len(DILY), jmeno)
            for nx, ny, nz in sit['NORMAL']:
                self.assertAlmostEqual(math.sqrt(nx * nx + ny * ny + nz * nz), 1.0, places=3, msg=jmeno)

    def test_triangle_budget_and_file_size(self):
        model = site()
        for typ in TYPY:
            for uroven, strop in (('plna', 3600), ('lehka', 1500)):
                pocet = trojuhelniky(model['%s-%s' % (typ, uroven)]) + 4 * trojuhelniky(model['%s-%s-kolo' % (typ, uroven)])
                for doplnek, zaklad in DOPLNKY.items():
                    if zaklad == typ:
                        pocet += trojuhelniky(model['%s-%s' % (doplnek, uroven)])
                self.assertLessEqual(pocet, strop, (typ, uroven))
        self.assertLess(DISTRIBUTED.stat().st_size, 700_000)

    def test_body_fits_type_dimensions_and_wheel_arches(self):
        model = site()
        for typ in TYPY:
            delka, sirka, vyska, _ = ROZMERY[typ]
            r, kolo_x, kolo_z = podvozek(typ)
            for uroven in UROVNE:
                body = model['%s-%s' % (typ, uroven)]['POSITION']
                self.assertLessEqual(max(abs(z) for _, _, z in body), delka / 2 + 0.02, (typ, uroven))
                self.assertLessEqual(max(y for _, y, _ in body), vyska + 0.02, (typ, uroven))
                self.assertGreaterEqual(min(y for _, y, _ in body), 0.15, (typ, uroven))
                # Do šířky se nepočítají zpětná zrcátka nad linií oken (pas jako fleetDesign().belt ve hře).
                pas = 0.3 + ROZMERY[typ][3] + min(0.62, vyska * 0.42) + PAS[typ]
                spodek = [abs(x) for x, y, _ in body if y < pas]
                self.assertLessEqual(max(spodek), sirka / 2 + 0.02, (typ, uroven))
                # Podběh: v pásu kola nesmí být žádný bod karoserie blíž než 3 cm od pneumatiky.
                for x, y, z in body:
                    if kolo_x - 0.1 <= abs(x) <= kolo_x + 0.1:
                        for kz in (kolo_z, -kolo_z):
                            self.assertGreaterEqual(math.hypot(y - r, z - kz), r + 0.03, (typ, uroven, x, y, z))
                kolo = model['%s-%s-kolo' % (typ, uroven)]['POSITION']
                # Vrcholy běhounu leží o půl rozdílu tětivy vně, aby průměrný poloměr byl poloměr kola.
                self.assertAlmostEqual(max(math.hypot(y, z) for _, y, z in kolo), r, delta=0.01)
                self.assertLessEqual(max(x for x, _, _ in kolo), 0.11)

    def test_every_car_has_lamps_and_indicators_on_both_sides(self):
        model = site()
        for typ in TYPY:
            delka = ROZMERY[typ][0]
            for uroven in UROVNE:
                sit = model['%s-%s' % (typ, uroven)]
                body = sit['POSITION']
                skupiny = {}
                for (x, _, z), (skupina, dil) in zip(body, sit['TEXCOORD_0']):
                    skupiny.setdefault((SKUPINY[skupina], DILY[dil]), []).append((x, z))
                for lampa, konec in (('svetlo', 1), ('koncove', -1), ('couvaci', -1)):
                    mista = skupiny[(lampa, 'detail')]
                    self.assertTrue(all(z * konec > delka / 2 - 0.6 for _, z in mista), (typ, uroven, lampa))
                    self.assertTrue(any(x > 0.3 for x, _ in mista) and any(x < -0.3 for x, _ in mista), (typ, uroven, lampa))
                smerovky = skupiny[('smerovka', 'smerovky')]
                for strana in (1, -1):
                    for konec in (1, -1):
                        self.assertTrue(any(x * strana > 0.3 and z * konec > 0 for x, z in smerovky), (typ, uroven, strana, konec))
                self.assertEqual({k[1] for k in skupiny if k[0] == 'smerovka'}, {'smerovky'})

    def test_glass_and_paint(self):
        model = site()
        for typ in TYPY:
            for uroven in UROVNE:
                skupiny = {(SKUPINY[s], DILY[d]) for s, d in model['%s-%s' % (typ, uroven)]['TEXCOORD_0']}
                self.assertIn(('sklo', 'detail'), skupiny)
                # Lakované jsou jen díly těla (karoserie, kapota, dveře, nárazníky, víko a zrcátka). Pickup víko nemá.
                telo = set(TELO) - ({'vika'} if typ == 'pickup' else set())
                self.assertEqual({d for s, d in skupiny if s == 'lak'}, telo, (typ, uroven))
                self.assertEqual({s for s, d in skupiny if d in TELO}, {'lak'}, (typ, uroven))

    def test_trunk_lid_and_mirrors_are_separate_parts(self):
        """E141: víko kufru vzadu nad nárazníkem a zrcátko na každé straně nad linií oken."""
        model = site()
        for typ in TYPY:
            delka, sirka, vyska, ride = ROZMERY[typ]
            pas = 0.3 + ride + min(0.62, vyska * 0.42) + PAS[typ]
            for uroven in UROVNE:
                sit = model['%s-%s' % (typ, uroven)]
                mista = {}
                for (x, y, z), (_, dil) in zip(sit['POSITION'], sit['TEXCOORD_0']):
                    mista.setdefault(DILY[dil], []).append((x, y, z))
                for strana, dil in ((-1, 'zrcatko-l'), (1, 'zrcatko-p')):
                    body = mista[dil]
                    self.assertTrue(all(x * strana > sirka / 2 - 0.25 for x, _, _ in body), (typ, uroven, dil))
                    self.assertTrue(all(y > pas - 0.05 and 0 < z < delka / 2 for _, y, z in body), (typ, uroven, dil))
                if typ == 'pickup':
                    self.assertNotIn('vika', mista)
                    continue
                vika = mista['vika']
                self.assertTrue(all(z < -delka / 2 + 1.3 for _, _, z in vika), (typ, uroven))
                self.assertTrue(all(y > pas - 0.1 for _, y, _ in vika), (typ, uroven))
                # Víko zabírá celou šířku zádě.
                self.assertTrue(min(x for x, _, _ in vika) < -0.5 < 0.5 < max(x for x, _, _ in vika), (typ, uroven))

    def test_blender_rebuilds_distributed_glb_byte_for_byte(self):
        with tempfile.TemporaryDirectory() as directory:
            outputs = [str(Path(directory) / f'beh-{i}.glb') for i in range(2)]
            if command(outputs[0]) is None:
                self.skipTest('Blender není k dispozici (nastav BLENDER nebo BLENDER_PYTHON)')
            for output in outputs:
                result = subprocess.run(command(output), capture_output=True, text=True, cwd=ROOT)
                self.assertEqual(result.returncode, 0, result.stdout[-2000:] + result.stderr[-2000:])
                self.assertIn('policie-plna', result.stdout)
            digests = {hashlib.sha256(Path(output).read_bytes()).hexdigest() for output in outputs}
            self.assertEqual(digests, {hashlib.sha256(DISTRIBUTED.read_bytes()).hexdigest()})


if __name__ == '__main__':
    unittest.main()
