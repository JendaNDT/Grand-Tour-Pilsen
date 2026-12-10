"""Postavy hry: tělo muže, ženy a hlavní postavy, účesy, kšiltovka a batoh (Blender 5.3).

Vlastní model projektu Grand Tour Pilsen. Spuštění v Blenderu:
  blender --background --python tools/blender/postavy.py -- --glb public/models/postavy.glb
Spuštění s modulem bpy z PyPI (stejná verze 5.3.0):
  python3.13 tools/blender/postavy.py --glb public/models/postavy.glb
Volby --blend soubor.blend uloží scénu k prohlížení a --nahledy složka vykreslí náhledy.

Souřadnice: skript počítá v souřadnicích hry (x do strany, y nahoru, z dopředu, metry, počátek na zemi
mezi chodidly) a do Blenderu je převádí funkcí B(): X = x, Y = −z, Z = y. Postava se v Blenderu dívá na −Y.
Exportér glTF převádí Blender zpět (x, y, z hry), takže hra čte souřadnice bez otáčení.

Postava stojí ve výchozí poloze fyzikální postavy (src/physics/ragdoll.js): kyčle v x = ±0,12 a výšce
0,84 m, kolena ve 0,44 m, pas v 1,0 m, krk v 1,46 m, ramena v 1,42 m a lokty ve 1,145 m. Paže visí
blíž k tělu než klouby ramen, stejně jako u stylizované postavy (ARM_INSET v character-shape.js).

Každý vrchol nese v souřadnicích textury dvě celá čísla: u = barevná skupina (SKUPINY), v = díl fyzikální
postavy (DILY). Barvy podle skupin a váhy kloubů podle dílů dopočítá hra (src/entities/character-model.js).
"""

import argparse
import math
import os
import sys

# bpy musí být první: modul z PyPI teprve při načtení zpřístupní bmesh a mathutils.
import bpy  # isort: skip
import bmesh
from mathutils import Vector

# Společný kanonický zápis GLB leží vedle skriptu; Blender při --python složku skriptu do cesty nepřidá.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_kanon import prepis_kanonicky  # noqa: E402

# Díly ve stejném pořadí jako parts v src/physics/ragdoll.js.
DILY = [
    'panev',
    'hrudnik',
    'hlava',
    'paze1',
    'predlokti1',
    'stehno1',
    'lytko1',
    'paze-1',
    'predlokti-1',
    'stehno-1',
    'lytko-1',
]
# Barevné skupiny. Hra je obarví podle podoby chodce (src/entities/character-model.js).
SKUPINY = [
    'kuze',  # pleť
    'vlasy',
    'vrsek',  # tričko, halenka, bunda
    'rukav',  # paže a předloktí pod krátkým rukávem: pleť, nebo barva vršku
    'kalhoty',
    'boty',
    'podrazka',
    'oci',
    'rty',
    'oboci',
    'lem',  # límec, léga, manžety, lem bundy
    'pasek',
    'tricko',  # tričko pod bundou hlavní postavy, u chodců barva vršku
    'vystrih',  # výstřih: u halenek pleť, jinak barva vršku
    'doplnek',  # kšiltovka
    'batoh',
    'belmo',  # bělmo očí (E137)
    'duhovka',  # duhovka; zornice a linka víček mají skupinu oci
    'telefon',  # tělo telefonu
    'displej',
]
SKUPINA = {nazev: i for i, nazev in enumerate(SKUPINY)}
DIL = {nazev: i for i, nazev in enumerate(DILY)}
# Kosti: díly fyzikální postavy a pomocná kost telefonu v pravé dlani (hra ji mimo použití zmenší na nulu).
KOSTI = DILY + ['telefon']
KOST = {nazev: i for i, nazev in enumerate(KOSTI)}

# Ramena fyzikální postavy jsou 0,3 m od osy těla; paže se kreslí blíž k trupu (ARM_INSET = 0,07 m).
RAMENO_X = 0.3
PAZE_X = {'muz': 0.232, 'zena': 0.212, 'hrdina': 0.236}


def B(x, y, z):
    """Souřadnice hry (x do strany, y nahoru, z dopředu) → Blender (X, Y dozadu, Z nahoru)."""
    return Vector((x, -z, y))


def argumenty():
    argv = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else sys.argv[1:]
    parser = argparse.ArgumentParser(description='Postaví modely postav a uloží GLB.')
    parser.add_argument('--glb', help='cesta k výstupnímu GLB')
    parser.add_argument('--blend', help='uložit scénu Blenderu')
    parser.add_argument('--nahledy', help='složka pro náhledy')
    parser.add_argument('--pohledy', help='jen vybrané náhledy, např. 5-obliceje-a,5-obliceje-b')
    parser.add_argument('--vzorky', type=int, default=48, help='vzorky Cycles na pixel (méně = rychlejší náhled)')
    return parser.parse_args(argv)


# ------------------------------------------------------------------------------------------ sítě ---


class Sit:
    """Síť v bmesh; každá stěna nese díl fyzikální postavy a barevnou skupinu."""

    def __init__(self, nazev):
        self.nazev = nazev
        self.bm = bmesh.new()
        self.dil = self.bm.faces.layers.int.new('dil')
        self.skupina = self.bm.faces.layers.int.new('skupina')
        # váhy kloubů: hlavní kost, vedlejší kost (obě o jedna vyšší, 0 = dosud nezadáno) a váha vedlejší
        self.kost_a = self.bm.verts.layers.int.new('kost_a')
        self.kost_b = self.bm.verts.layers.int.new('kost_b')
        self.vaha_b = self.bm.verts.layers.float.new('vaha_b')

    def bod(self, x, y, z):
        return self.bm.verts.new(B(x, y, z))

    def vahy(self, vrcholy, a, b=None, vaha=0.0):
        """Vrcholy patří kosti a, s podílem vaha kosti b (kosti zadané jménem dílu)."""
        for v in vrcholy:
            v[self.kost_a] = KOST[a] + 1
            v[self.kost_b] = KOST[b if b else a] + 1
            v[self.vaha_b] = vaha if b else 0.0

    def doplnit_vahy(self):
        """Vrcholy bez zadané váhy patří celé dílu první přilehlé stěny."""
        for v in self.bm.verts:
            if v[self.kost_a] == 0:
                dil = v.link_faces[0][self.dil] + 1
                v[self.kost_a] = v[self.kost_b] = dil
                v[self.vaha_b] = 0.0

    def stena(self, vrcholy, dil, skupina):
        """Stěna z vrcholů zadaných proti směru hodinových ručiček při pohledu zvenku."""
        stena = self.bm.faces.new(vrcholy)
        stena[self.dil] = DIL[dil] if isinstance(dil, str) else dil
        stena[self.skupina] = SKUPINA[skupina] if isinstance(skupina, str) else skupina
        stena.smooth = True
        return stena

    def stena_ven(self, vrcholy, stred, dil, skupina):
        """Stěna konvexního tělesa otočená ven od bodu stred (souřadnice Blenderu)."""
        a, b, c = (v.co for v in vrcholy[:3])
        teziste = sum((v.co for v in vrcholy), Vector()) / len(vrcholy)
        if (b - a).cross(c - a).dot(teziste - stred) < 0:
            vrcholy = vrcholy[::-1]
        return self.stena(vrcholy, dil, skupina)

    def pas(self, dolni, horni, dil, skupina, uzavrit=True, rozdelit=False):
        """Čtyřúhelníky mezi dvěma obručemi se stejným počtem bodů (obě ve stejném směru obíhání).

        dil a skupina mohou být funkce indexu stěny. rozdelit = každý zborcený čtyřúhelník rozdělí
        na dva trojúhelníky podél té úhlopříčky, u které se trojúhelníky méně přehnou (napojení paže).
        """
        n = len(dolni)
        for i in range(n if uzavrit else n - 1):
            j = (i + 1) % n
            ctyri = (dolni[i], dolni[j], horni[j], horni[i])
            d = dil(i) if callable(dil) else dil
            s = skupina(i) if callable(skupina) else skupina
            if not rozdelit:
                self.stena(ctyri, d, s)
                continue
            a, b, c, e = (v.co for v in ctyri)
            souhlas_ac = (b - a).cross(c - a).normalized().dot((c - a).cross(e - a).normalized())
            souhlas_bd = (b - a).cross(e - a).normalized().dot((c - b).cross(e - b).normalized())
            if souhlas_ac >= souhlas_bd:
                self.stena(ctyri[:3], d, s)
                self.stena((ctyri[0], ctyri[2], ctyri[3]), d, s)
            else:
                self.stena((ctyri[0], ctyri[1], ctyri[3]), d, s)
                self.stena(ctyri[1:], d, s)

    def vicko(self, obruc, stred, dil, skupina, dolu=False):
        """Uzavře obruč vějířem kolem bodu stred (dolu = víčko na spodním konci)."""
        n = len(obruc)
        for i in range(n):
            j = (i + 1) % n
            self.stena((obruc[j], obruc[i], stred) if dolu else (obruc[i], obruc[j], stred), dil, skupina)

    def trojuhelniky(self):
        return sum(len(f.verts) - 2 for f in self.bm.faces)

    def pridej(self, jina):
        """Připojí jinou síť (vrcholy se nesdílejí)."""
        mapa = {}
        for v in jina.bm.verts:
            novy = self.bm.verts.new(v.co)
            novy[self.kost_a] = v[jina.kost_a]
            novy[self.kost_b] = v[jina.kost_b]
            novy[self.vaha_b] = v[jina.vaha_b]
            mapa[v] = novy
        for f in jina.bm.faces:
            nova = self.bm.faces.new([mapa[v] for v in f.verts])
            nova[self.dil] = f[jina.dil]
            nova[self.skupina] = f[jina.skupina]
            nova.smooth = f.smooth
        jina.bm.free()


def obruc(sit, body):
    return [sit.bod(*b) for b in body]


def elipsa(cx, y, cz, rx, rzf, rzb, uhly, exponent=2.0):
    """Body obruče ve výšce y kolem osy (cx, cz). Úhel 0 míří dopředu (+z), π/2 do +x."""
    body = []
    for u in uhly:
        s, c = math.sin(u), math.cos(u)
        e = 2.0 / exponent
        x = cx + rx * math.copysign(abs(s) ** e, s)
        z = cz + (rzf if c >= 0 else rzb) * math.copysign(abs(c) ** e, c)
        body.append((x, y, z))
    return body


# ------------------------------------------------------------------------------------------- tělo ---

N_TRUP = 16
UHLY_TRUPU = [2 * math.pi * k / N_TRUP for k in range(N_TRUP)]
# Obruče trupu zdola nahoru: výška, poloviční šířka, hloubka vpředu a vzadu, posun dopředu, hranatost.
TRUP = {
    'muz': [
        (0.8, 0.183, 0.094, 0.104, 0.0, 2.3),
        (0.87, 0.19, 0.1, 0.116, 0.0, 2.3),
        (0.935, 0.186, 0.1, 0.112, 0.0, 2.3),
        (0.975, 0.181, 0.101, 0.104, 0.0, 2.4),
        (1.04, 0.173, 0.105, 0.098, 0.002, 2.4),
        (1.12, 0.181, 0.112, 0.103, 0.004, 2.4),
        (1.2, 0.193, 0.121, 0.107, 0.006, 2.5),
        (1.27, 0.197, 0.121, 0.109, 0.004, 2.6),
        (1.31, 0.196, 0.114, 0.109, 0.0, 2.8),
        (1.37, 0.192, 0.1, 0.104, -0.004, 2.7),
        (1.425, 0.176, 0.08, 0.09, -0.008, 2.5),
        (1.455, 0.12, 0.07, 0.077, -0.012, 2.3),
        (1.475, 0.07, 0.063, 0.067, -0.012, 2.0),
        (1.62, 0.06, 0.054, 0.054, 0.0, 2.0),
    ],
    'zena': [
        (0.8, 0.195, 0.094, 0.112, 0.0, 2.3),
        (0.87, 0.207, 0.098, 0.134, -0.004, 2.3),
        (0.935, 0.196, 0.096, 0.12, -0.002, 2.3),
        (0.975, 0.176, 0.092, 0.104, 0.0, 2.3),
        (1.04, 0.145, 0.088, 0.088, 0.0, 2.2),
        (1.12, 0.152, 0.094, 0.092, 0.002, 2.2),
        (1.2, 0.164, 0.108, 0.098, 0.004, 2.3),
        (1.27, 0.168, 0.106, 0.098, 0.002, 2.4),
        (1.31, 0.168, 0.1, 0.098, 0.0, 2.5),
        (1.37, 0.164, 0.09, 0.094, -0.004, 2.5),
        (1.425, 0.152, 0.072, 0.082, -0.008, 2.4),
        (1.455, 0.104, 0.062, 0.068, -0.012, 2.2),
        (1.475, 0.06, 0.054, 0.058, -0.012, 2.0),
        (1.62, 0.052, 0.047, 0.047, 0.0, 2.0),
    ],
}
TRUP['hrdina'] = [(y, rx * 1.04, f * 1.08, b * 1.06, cz, e) for y, rx, f, b, cz, e in TRUP['muz']]
# Index obručí pro podpaží, střed ramene a vršek ramene (otvor pro paži).
PODPAZI, RAMENO_STRED, RAMENO_VRCH = 8, 9, 10
# Prsa ženy: vyboulení dopředu kolem x = ±0,085 v obručích 1,12–1,31.
PRSA = {1.12: 0.006, 1.2: 0.028, 1.27: 0.02, 1.31: 0.006}


def body_trupu(druh, prsten):
    y, rx, rzf, rzb, cz, exponent = prsten
    body = elipsa(0.0, y, cz, rx, rzf, rzb, UHLY_TRUPU, exponent)
    if druh == 'zena' and y in PRSA:
        body = [(x, y, z + PRSA[y] * math.exp(-(((abs(x) - 0.085) / 0.05) ** 2)) * (z > 0)) for x, y, z in body]
    return body
# Paže (+x) od otvoru v trupu k zápěstí: výška středu, posun ven od osy paže, sklon obruče (0 = obruč
# míří ven, 90° = dolů), poloměr ven/dovnitř a dopředu/dozadu. Pro ženu se poloměry zmenší.
PAZE = [
    (1.365, -0.014, 45, 0.062, 0.066),
    (1.295, 0.0, 80, 0.058, 0.064),
    (1.235, 0.002, 90, 0.054, 0.059),
    (1.145, 0.002, 90, 0.045, 0.05),
    (1.065, 0.002, 90, 0.048, 0.054),
    (0.97, 0.002, 90, 0.04, 0.047),
    (0.885, 0.002, 90, 0.031, 0.038),
]
RUKAV_KRATKY = 1.235  # krátký rukáv končí v této výšce
LOKET = 1.145
UHLY_PAZE = [math.radians(135 + 45 * j) for j in range(8)]

# Nohy od rozkroku ke kotníku: výška, poloměr do strany, dopředu, dozadu, posun dopředu.
NOHA = {
    'muz': [
        (0.74, 0.088, 0.09, 0.1, 0.0),
        (0.64, 0.084, 0.086, 0.09, 0.004),
        (0.54, 0.074, 0.076, 0.076, 0.006),
        (0.5, 0.066, 0.068, 0.066, 0.008),
        (0.44, 0.062, 0.066, 0.062, 0.008),
        (0.36, 0.062, 0.062, 0.068, 0.002),
        (0.28, 0.063, 0.06, 0.07, 0.0),
        (0.19, 0.058, 0.056, 0.062, 0.0),
        (0.11, 0.056, 0.056, 0.058, 0.002),
    ],
    'zena': [
        (0.74, 0.094, 0.09, 0.106, -0.004),
        (0.64, 0.086, 0.086, 0.094, 0.0),
        (0.54, 0.072, 0.074, 0.076, 0.004),
        (0.5, 0.06, 0.062, 0.06, 0.006),
        (0.44, 0.056, 0.06, 0.056, 0.006),
        (0.36, 0.056, 0.054, 0.066, 0.0),
        (0.28, 0.057, 0.052, 0.068, -0.004),
        (0.19, 0.046, 0.046, 0.052, -0.002),
        (0.11, 0.04, 0.042, 0.044, 0.0),
    ],
}
NOHA['hrdina'] = [(y, rx * 1.06, f * 1.06, b * 1.04, cz) for y, rx, f, b, cz in NOHA['muz']]
KOLENO = 0.44
# Váhy kloubů po obručích (hlavní kost, vedlejší kost, váha vedlejší). Klouby leží v ragdoll.js: pas 1,0 m,
# krk 1,46 m, ramena 1,42 m, lokty 1,145 m, kyčle 0,84 m a kolena 0,44 m.
VAHY_PASU = {2: 0.1, 3: 0.35, 4: 0.7, 5: 0.92}  # obruč trupu → podíl hrudníku
VAHY_KYCLI = [(0, 0.45), (1, 0.12)]  # obruč trupu, podíl stehna na své straně
VAHY_PAZE = [
    ('paze', 'hrudnik', 0.25),
    ('paze', 'hrudnik', 0.05),
    ('paze', 'predlokti', 0.08),
    ('predlokti', 'paze', 0.5),
    ('predlokti', 'paze', 0.1),
    ('predlokti', None, 0.0),
    ('predlokti', None, 0.0),
]
VAHY_NOHY = [
    ('stehno', 'panev', 0.25),
    ('stehno', None, 0.0),
    ('stehno', None, 0.0),
    ('stehno', 'lytko', 0.15),
    ('lytko', 'stehno', 0.5),
    ('lytko', 'stehno', 0.1),
    ('lytko', None, 0.0),
    ('lytko', None, 0.0),
    ('lytko', None, 0.0),
]
ROZKROK = [(-0.046, 0.776), (0.0, 0.766), (0.042, 0.776)]  # (z, y) bodů rozkroku zezadu dopředu


def skupina_trupu(druh, pas, sloupec):
    """Barevná skupina stěny trupu v pásu mezi obručemi pas a pas + 1 ve sloupci sloupec."""
    vpredu = sloupec in (15, 0)
    if pas <= 1:
        return 'kalhoty'
    if pas == 2:
        return 'lem' if druh == 'hrdina' else 'pasek'
    if pas == 12:
        return 'kuze'
    if druh == 'hrdina' and vpredu and 3 <= pas <= 10:
        return 'tricko'  # rozepnutá bunda
    # výstřih do V: dva sloupce uprostřed v pásu 9, čtyři v pásech 10 a 11
    if (pas == 9 and vpredu) or (pas in (10, 11) and sloupec in (14, 15, 0, 1)):
        return 'vystrih'
    if pas == 11:
        return 'lem'
    return 'vrsek'


def dil_trupu(pas):
    return 'panev' if pas <= 2 else 'hlava' if pas == 12 else 'hrudnik'


def telo(druh):
    """Souvislé tělo: trup s krkem, paže do zápěstí a nohy do kotníků."""
    sit = Sit(druh)
    zena = druh == 'zena'
    prsteny = [obruc(sit, body_trupu(druh, p)) for p in TRUP[druh]]
    otvory = {1: (3, 4), -1: (11, 12)}
    for pas in range(len(prsteny) - 1):
        for sloupec in range(N_TRUP):
            if pas in (PODPAZI, RAMENO_STRED) and any(sloupec in otvory[s] for s in otvory):
                continue
            j = (sloupec + 1) % N_TRUP
            d, h = prsteny[pas], prsteny[pas + 1]
            sit.stena((d[sloupec], d[j], h[j], h[sloupec]), dil_trupu(pas), skupina_trupu(druh, pas, sloupec))
    krk = prsteny[-1]
    vrch = TRUP[druh][-1]
    sit.vicko(krk, sit.bod(0.0, vrch[0] + 0.01, vrch[4]), 'hlava', 'kuze')
    # váhy trupu: pas plynule mezi pánví a hrudníkem, krk mezi hrudníkem a hlavou, kyčle k stehnům
    for r, prsten in enumerate(prsteny):
        if r in VAHY_PASU:
            w = VAHY_PASU[r]
            sit.vahy(prsten, *(('panev', 'hrudnik', w) if w < 0.5 else ('hrudnik', 'panev', 1 - w)))
        elif r == len(prsteny) - 2:
            sit.vahy(prsten, 'hrudnik', 'hlava', 0.35)
        elif r == len(prsteny) - 1:
            sit.vahy(prsten, 'hlava')
        else:
            sit.vahy(prsten, 'panev' if r < min(VAHY_PASU) else 'hrudnik')
    for r, w in VAHY_KYCLI:
        for v in prsteny[r]:
            if abs(v.co.x) > 1e-4:
                sit.vahy([v], 'panev', 'stehno1' if v.co.x > 0 else 'stehno-1', w)
    # paže
    px = PAZE_X[druh]
    meritko = 0.9 if zena else 1.06 if druh == 'hrdina' else 1.0
    for s in (1, -1):
        k3, k4, k5 = (3, 4, 5) if s == 1 else (13, 12, 11)
        a, m, v = prsteny[PODPAZI], prsteny[RAMENO_STRED], prsteny[RAMENO_VRCH]
        otvor = [a[k3], a[k4], a[k5], m[k5], v[k5], v[k4], v[k3], m[k3]]
        paze = 'paze' + str(s)
        k2, k6 = (2, 6) if s == 1 else (14, 10)
        okoli = [prsteny[PODPAZI - 1][k] for k in (k3, k4, k5)] + [prsteny[RAMENO_VRCH + 1][k] for k in (k3, k4, k5)]
        okoli += [prsteny[r][k] for r in (PODPAZI, RAMENO_STRED, RAMENO_VRCH) for k in (k2, k6)]
        sit.vahy(okoli, 'hrudnik', paze, 0.12)
        sit.vahy(otvor, 'hrudnik', paze, 0.4)
        predchozi = otvor
        for i, (y, posun, sklon, ru, rw) in enumerate(PAZE):
            alfa = math.radians(sklon)
            u = Vector((math.sin(alfa), math.cos(alfa), 0.0))
            w = Vector((0.0, 0.0, 1.0))
            # užší ženská paže by první obručí v podpaží zajela do trupu, proto začíná o kousek dál od osy
            stred = Vector((px + posun + (0.008 if zena and i == 0 else 0.0), y, 0.0))
            body = []
            for f in UHLY_PAZE:
                b = stred + u * (ru * meritko * math.cos(f)) + w * (rw * meritko * math.sin(f))
                body.append((s * b.x, b.y, b.z))
            nova = obruc(sit, body)
            a, b, w = VAHY_PAZE[i]
            sit.vahy(nova, a + str(s), b and (b if b == 'hrudnik' else b + str(s)), w)
            horni = PAZE[i - 1][0] if i else 1.42
            dil = ('paze' if (y + horni) / 2 >= LOKET else 'predlokti') + str(s)
            if i == 0:
                dil = 'hrudnik'  # napojení paže vychází z otvoru v trupu, proto patří k hrudníku
            if (y + horni) / 2 >= RUKAV_KRATKY:
                skupina = 'vrsek'
            elif druh == 'hrdina' and i == len(PAZE) - 1:
                skupina = 'lem'  # manžeta bundy
            else:
                skupina = 'rukav'
            if s == 1:
                sit.pas(nova, predchozi, dil, skupina, rozdelit=i == 0)
            else:
                sit.pas(predchozi, nova, dil, skupina, rozdelit=i == 0)
            predchozi = nova
        y = PAZE[-1][0]
        konec = sit.bod(s * (px + PAZE[-1][1]), y - 0.012, 0.0)
        sit.vahy([konec], 'predlokti' + str(s))
        sit.vicko(predchozi, konec, 'predlokti' + str(s), 'rukav', dolu=s == 1)
    # nohy
    dno = prsteny[0]
    for s in (1, -1):
        rozkrok = [sit.bod(0.0, y, z) for z, y in ROZKROK]
        sit.vahy(rozkrok, 'stehno1', 'stehno-1', 0.5)
        if s == 1:
            smycka = [dno[k] for k in range(9)] + rozkrok
        else:
            smycka = [dno[k % N_TRUP] for k in range(8, 17)] + rozkrok[::-1]
        cx = 0.12 * s
        uhly = [math.atan2(s * (v.co.x - cx), -v.co.y) for v in smycka]
        predchozi = smycka
        for i, (y, rx, rzf, rzb, cz) in enumerate(NOHA[druh]):
            body = []
            for u in uhly:
                sn, cs = math.sin(u), math.cos(u)
                body.append((cx + s * rx * sn, y, cz + (rzf if cs >= 0 else rzb) * cs))
            nova = obruc(sit, body)
            a, b, w = VAHY_NOHY[i]
            sit.vahy(nova, a + str(s), b and (b if b == 'panev' else b + str(s)), w)
            horni = sit_y(predchozi)
            dil = ('stehno' if (y + horni) / 2 >= KOLENO else 'lytko') + str(s)
            sit.pas(nova, predchozi, dil, 'kalhoty')
            predchozi = nova
        konec = sit.bod(cx, NOHA[druh][-1][0] - 0.03, NOHA[druh][-1][4])
        sit.vahy([konec], 'lytko' + str(s))
        sit.vicko(predchozi, konec, 'lytko' + str(s), 'kalhoty', dolu=True)
    # rozkrok sdílí obě nohy: body se vytvořily dvakrát, sloučí se
    bmesh.ops.remove_doubles(sit.bm, verts=sit.bm.verts, dist=1e-6)
    volne = [v for v in sit.bm.verts if not v.link_faces]
    bmesh.ops.delete(sit.bm, geom=volne, context='VERTS')
    bmesh.ops.recalc_face_normals(sit.bm, faces=sit.bm.faces)
    return sit


def sit_y(obruc_bodu):
    return sum(v.co.z for v in obruc_bodu) / len(obruc_bodu)


# ------------------------------------------------------------------------------------------ hlava ---

# Hlava zdola nahoru: výška, poloviční šířka, hloubka vpředu a vzadu, posun dopředu.
HLAVA = {
    'muz': [
        (1.52, 0.03, 0.02, 0.03, 0.058),
        (1.535, 0.056, 0.034, 0.06, 0.05),
        (1.56, 0.076, 0.05, 0.085, 0.035),
        (1.6, 0.09, 0.07, 0.097, 0.02),
        (1.64, 0.098, 0.086, 0.104, 0.01),
        (1.68, 0.103, 0.094, 0.11, 0.003),
        (1.72, 0.101, 0.09, 0.11, -0.002),
        (1.75, 0.09, 0.075, 0.1, -0.006),
        (1.775, 0.066, 0.05, 0.076, -0.01),
        (1.79, 0.034, 0.022, 0.038, -0.012),
    ],
    'zena': [
        (1.525, 0.027, 0.018, 0.027, 0.054),
        (1.54, 0.051, 0.031, 0.056, 0.046),
        (1.565, 0.07, 0.046, 0.08, 0.032),
        (1.6, 0.085, 0.066, 0.092, 0.019),
        (1.64, 0.094, 0.082, 0.1, 0.01),
        (1.68, 0.099, 0.09, 0.106, 0.003),
        (1.72, 0.097, 0.086, 0.106, -0.002),
        (1.75, 0.087, 0.072, 0.097, -0.006),
        (1.772, 0.064, 0.05, 0.074, -0.01),
        (1.786, 0.033, 0.022, 0.037, -0.012),
    ],
}
HLAVA['hrdina'] = HLAVA['muz']
N_HLAVA = 12
# Hlava, vlasy a kšiltovka se kreslí o 5 % větší kolem brady, aby byl obličej ve hře lépe čitelný.
ZVETSENI_HLAVY = 1.05
STRED_ZVETSENI = (0.0, 1.5, 0.02)
UHLY_HLAVY = [2 * math.pi * k / N_HLAVA for k in range(N_HLAVA)]
OCI_Y = 1.675


def rez_hlavy(druh, y):
    """Parametry řezu hlavy ve výšce y (lineárně mezi řádky tabulky)."""
    radky = HLAVA[druh]
    y = min(max(y, radky[0][0]), radky[-1][0])
    for a, b in zip(radky, radky[1:]):
        if a[0] <= y <= b[0]:
            t = (y - a[0]) / (b[0] - a[0])
            return tuple(a[i] + (b[i] - a[i]) * t for i in range(1, 5))
    return radky[-1][1:]


def povrch_hlavy(druh, x, y, vpredu=True):
    """Bod na povrchu hlavy ve výšce y a vzdálenosti x od osy, vpředu nebo vzadu."""
    rx, rzf, rzb, cz = rez_hlavy(druh, y)
    s = max(-1.0, min(1.0, x / rx))
    c = math.sqrt(1 - s * s)
    return (x, y, cz + (rzf * c if vpredu else -rzb * c))


def elipsoid(sit, stred, polomery, dil, skupina, useky=8, pasy=5, hladky=True):
    """Elipsoid se středem a poloměry (x, y, z) v souřadnicích hry."""
    cx, cy, cz = stred
    rx, ry, rz = polomery
    prsteny = []
    for i in range(1, pasy):
        v = math.pi * i / pasy
        body = []
        for k in range(useky):
            u = 2 * math.pi * k / useky
            body.append((cx + rx * math.sin(v) * math.sin(u), cy - ry * math.cos(v), cz + rz * math.sin(v) * math.cos(u)))
        prsteny.append(obruc(sit, body))
    for d, h in zip(prsteny, prsteny[1:]):
        sit.pas(d, h, dil, skupina)
    sit.vicko(prsteny[0], sit.bod(cx, cy - ry, cz), dil, skupina, dolu=True)
    sit.vicko(prsteny[-1], sit.bod(cx, cy + ry, cz), dil, skupina)
    if not hladky:
        for f in sit.bm.faces[-useky * pasy :]:
            f.smooth = False


def povrch_site(druh, x, y):
    """Bod přední strany hlavy, jak ji tvoří síť: mezi body obručí je povrch rovný, proto o něco plošší
    než elipsa v povrch_hlavy. Prvky obličeje se tak nevznášejí nad tváří ani se do ní nezanořují."""
    rx, rzf, rzb, cz = rez_hlavy(druh, y)
    body = sorted((b for b in elipsa(0.0, y, cz, rx, rzf, rzb, UHLY_HLAVY) if b[2] >= cz - 1e-9), key=lambda b: b[0])
    for a, b in zip(body, body[1:]):
        if a[0] <= x <= b[0]:
            t = (x - a[0]) / (b[0] - a[0])
            return Vector((x, y, a[2] + (b[2] - a[2]) * t))
    return Vector(povrch_hlavy(druh, x, y))


def normala_site(druh, x, y, krok=0.004):
    """Vnější normála přední strany hlavy v bodě (x, y) z rozdílů sousedních bodů povrchu."""
    tx = povrch_site(druh, x + krok, y) - povrch_site(druh, x - krok, y)
    ty = povrch_site(druh, x, y + krok) - povrch_site(druh, x, y - krok)
    return tx.cross(ty).normalized()


def pasek_na_tvari(sit, druh, stanice, skupina, zanoreni=0.0012):
    """Pásek na tváři (obočí, rty): stanice = [(x, y dole, y nahoře, vystoupení hřbetu)] s rostoucím x.

    Průřez je trojúhelník: spodní a horní okraj leží těsně pod povrchem, hřbet uprostřed vystupuje.
    Zadní stěna by ležela uvnitř hlavy, proto chybí; konce uzavírají trojúhelníky.
    """
    trojice = []
    for x, dole, nahore, vystoupeni in stanice:
        stred = (dole + nahore) / 2
        n = normala_site(druh, x, stred)
        body = (
            povrch_site(druh, x, dole) - n * zanoreni,
            povrch_site(druh, x, stred) + n * vystoupeni,
            povrch_site(druh, x, nahore) - n * zanoreni,
        )
        trojice.append([sit.bod(*b) for b in body])
    for a, b in zip(trojice, trojice[1:]):
        sit.stena((a[0], b[0], b[1], a[1]), 'hlava', skupina)
        sit.stena((a[1], b[1], b[2], a[2]), 'hlava', skupina)
    sit.stena(trojice[0], 'hlava', skupina)
    sit.stena(trojice[-1][::-1], 'hlava', skupina)


def oko(sit, druh, s):
    """Oko: mandlové bělmo natočené podle tváře, tmavé horní víčko, osmiúhelníková duhovka se zornicí.

    Bělmo je zploštělý elipsoid s osou do strany (koutky jsou jeho špičky). Obruče mají šest bodů,
    dva z nich ohraničují plochou přední stěnu, na které leží duhovka; horní stěny jsou tmavé víčko.
    """
    zena = druh == 'zena'
    rx, ry, rz = (0.0142, 0.0118, 0.0065) if zena else (0.014, 0.011, 0.0065)
    x0 = s * 0.036
    n = normala_site(druh, x0, OCI_Y)
    uhel = math.atan2(n.x, n.z)  # natočení kolem svislé osy podle sklonu tváře
    osa_x = Vector((math.cos(uhel), 0.0, -math.sin(uhel)))
    osa_z = Vector((math.sin(uhel), 0.0, math.cos(uhel)))
    uhly = [math.radians(u) for u in (40, 90, 140, 220, 270, 320)]  # 0° dopředu, 90° nahoru
    predek = rz * 0.866 * math.cos(uhly[0])  # přední stěna od středu
    stred = povrch_site(druh, x0, OCI_Y) + osa_z * (0.003 - predek)

    def bod(lx, ly, lz):
        return sit.bod(*(stred + osa_x * lx + Vector((0.0, ly, 0.0)) + osa_z * lz))

    obruce = [[bod(lx, ry * 0.866 * math.sin(u), rz * 0.866 * math.cos(u)) for u in uhly] for lx in (-0.5 * rx, 0.5 * rx)]
    spicky = (bod(-rx, 0.0, 0.0), bod(rx, 0.0, 0.0))
    stred_bm = B(*stred)
    for k in range(6):
        j = (k + 1) % 6
        skupina = 'oci' if k in (0, 1) else 'belmo'  # horní stěny od 40° do 140°: víčko s řasami
        sit.stena_ven((obruce[0][k], obruce[0][j], obruce[1][j], obruce[1][k]), stred_bm, 'hlava', skupina)
        for obruc_konce, spicka in zip(obruce, spicky):
            sit.stena_ven((obruc_konce[k], obruc_konce[j], spicka), stred_bm, 'hlava', skupina)
    # duhovka a zornice těsně před plochou přední stěnou, nahoře se dotýkají víčka
    horni_okraj = ry * 0.866 * math.sin(uhly[0])
    polomer = 0.0058 if zena else 0.0056
    vyska = horni_okraj - polomer - 0.0003
    lz = predek + 0.0004
    uhly = [math.radians(22.5 + 45 * k) for k in range(8)]
    kruhy = [[bod(r * math.cos(u), vyska + r * math.sin(u), lz) for u in uhly] for r in (0.0024, polomer)]
    zornice = bod(0.0, vyska, lz)
    for k in range(8):
        j = (k + 1) % 8
        sit.stena((zornice, kruhy[0][k], kruhy[0][j]), 'hlava', 'oci')
        sit.stena((kruhy[0][k], kruhy[1][k], kruhy[1][j], kruhy[0][j]), 'hlava', 'duhovka')


# Nos shora dolů: výška, poloviční šířka a vystoupení nad tvář (muž; žena má nos o 15 % menší).
NOS = [(1.688, 0.0055, 0.0), (1.67, 0.006, 0.0045), (1.654, 0.0075, 0.0095), (1.642, 0.0105, 0.017), (1.632, 0.011, 0.01)]


def nos(sit, druh):
    """Zaoblený nos: půlkruhové obruče na tváři, kořen se noří do čela, boky křídel do tváří."""
    m = 0.85 if druh == 'zena' else 1.0
    zanoreni = 0.0015
    uhly = [math.radians(a) for a in (-90, -45, 0, 45, 90)]
    prsteny = []
    for y, sirka, vystoupeni in NOS:
        body = []
        for u in uhly:
            x = sirka * m * math.sin(u)
            z = povrch_site(druh, x, y).z - zanoreni + (vystoupeni * m + zanoreni) * math.cos(u)
            body.append(sit.bod(x, y, z))
        prsteny.append(body)
    for horni, dolni in zip(prsteny, prsteny[1:]):
        sit.pas(dolni, horni, 'hlava', 'kuze', uzavrit=False)
    # spodek nosu: vějíř ke středu nad horním rtem
    y = NOS[-1][0] - 0.004
    stred = sit.bod(0.0, y, povrch_site(druh, 0.0, y).z + 0.002)
    dolni = prsteny[-1]
    for i in range(len(dolni) - 1):
        sit.stena((dolni[i + 1], dolni[i], stred), 'hlava', 'kuze')


def usta(sit, druh):
    """Horní a dolní ret. Linie úst se ke koutkům zvedá do lehkého úsměvu."""
    zena = druh == 'zena'
    sirka = 0.022 if zena else 0.023
    linie = 1.606
    horni, dolni = [], []
    for t in (-1.0, -0.5, 0.0, 0.5, 1.0):
        x = sirka * t
        y = linie + 0.0028 * t * t
        k = 1 - t * t  # u koutků se rty ztenčují
        horni.append((x, y, y + (0.0015 + (0.005 if zena else 0.004) * k), 0.0006 + (0.0024 if zena else 0.002) * k))
        dolni.append((x, y - (0.0015 + (0.0065 if zena else 0.0055) * k), y, 0.0006 + (0.003 if zena else 0.0026) * k))
    pasek_na_tvari(sit, druh, horni, 'rty')
    pasek_na_tvari(sit, druh, dolni, 'rty')


def oboci(sit, druh, s):
    """Klenuté obočí, u kořene nosu silnější, k vnějšímu konci se zužuje."""
    tenci = 0.8 if druh == 'zena' else 1.0
    stanice = []
    for t, dy, vyska, vystoupeni in (
        (0.0, 0.025, 0.0078, 0.0026),
        (0.25, 0.0315, 0.0072, 0.0026),
        (0.5, 0.0338, 0.0062, 0.0023),
        (0.75, 0.0322, 0.0048, 0.0018),
        (1.0, 0.0265, 0.0026, 0.0009),
    ):
        x = s * (0.019 + 0.041 * t)
        y = OCI_Y + dy
        v = vyska * tenci
        stanice.append((x, y - v / 2, y + v / 2, vystoupeni))
    pasek_na_tvari(sit, druh, sorted(stanice), 'oboci')


def hlava(druh):
    """Hlava s obličejem: oči, obočí, nos, ústa a uši. Krk patří k tělu.

    Temeno nad 1,75 m kryjí vlasy u všech účesů (nejvyšší linie vlasů je 1,742 m), proto hlava končí
    nízkým kuželem z obruče 1,75 m a ušetří dvě obruče.
    """
    sit = Sit('hlava-' + druh)
    radky = HLAVA[druh][:-2]
    prsteny = [obruc(sit, elipsa(0.0, y, cz, rx, rzf, rzb, UHLY_HLAVY)) for y, rx, rzf, rzb, cz in radky]
    for d, h in zip(prsteny, prsteny[1:]):
        sit.pas(d, h, 'hlava', 'kuze')
    dno, vrch = radky[0], HLAVA[druh][-1]
    sit.vicko(prsteny[0], sit.bod(0.0, dno[0] - 0.006, dno[4] + 0.004), 'hlava', 'kuze', dolu=True)
    sit.vicko(prsteny[-1], sit.bod(0.0, vrch[0], vrch[4]), 'hlava', 'kuze')
    for s in (1, -1):
        oko(sit, druh, s)
        oboci(sit, druh, s)
        rx = rez_hlavy(druh, 1.665)[0]
        elipsoid(sit, (s * (rx - 0.002), 1.66, -0.008), (0.012, 0.03, 0.02), 'hlava', 'kuze', 4, 3)
    nos(sit, druh)
    usta(sit, druh)
    return sit


# ---------------------------------------------------------------------------------- ruce a boty ---

RUKA = [(0.0, 0.021, 0.034, 0.0), (0.035, 0.024, 0.042, 0.0), (0.07, 0.022, 0.046, -0.004), (0.105, 0.018, 0.041, -0.009)]
RUKA_KONEC = 0.135


def ruka(sit, druh, s):
    """Dlaň s prsty a palcem visící ze zápěstí, dlaň míří k tělu."""
    px = PAZE_X[druh] + PAZE[-1][1]
    y0 = PAZE[-1][0] + 0.005
    m = 0.92 if druh == 'zena' else 1.0
    uhly = [2 * math.pi * k / 6 for k in range(6)]
    prsteny = []
    for dolu, rx, rz, posun in RUKA:
        body = elipsa(s * (px + posun * m), y0 - dolu * m, 0.004, rx * m, rz * m, rz * m, uhly)
        if s == -1:
            body = body[::-1]
        prsteny.append(obruc(sit, body))
    dil = 'predlokti' + str(s)
    for d, h in zip(prsteny, prsteny[1:]):
        sit.pas(h, d, dil, 'kuze')
    sit.vicko(prsteny[0], sit.bod(s * px, y0 + 0.01, 0.004), dil, 'kuze')
    sit.vicko(prsteny[-1], sit.bod(s * (px - 0.012 * m), y0 - RUKA_KONEC * m, 0.004), dil, 'kuze', dolu=True)
    elipsoid(sit, (s * (px - 0.008 * m), y0 - 0.055 * m, 0.04 * m), (0.011 * m, 0.03 * m, 0.012 * m), dil, 'kuze', 6, 4)


BOTA = [(-0.075, 0.03, 0.06), (-0.062, 0.045, 0.088), (-0.02, 0.05, 0.102), (0.04, 0.052, 0.086), (0.1, 0.051, 0.066), (0.15, 0.047, 0.056), (0.183, 0.036, 0.046)]
BOTA_SPICKA = 0.197
PODRAZKA = 0.024


def bota(sit, druh, s):
    """Bota od paty ke špičce; spodek je rovný, podrážka je vlastní barevná skupina."""
    m = 0.9 if druh == 'zena' else 1.04 if druh == 'hrdina' else 1.0
    cx = 0.12 * s
    uhly = [2 * math.pi * k / 6 for k in range(6)]
    prsteny = []
    for z, rx, vyska in BOTA:
        body = []
        for u in uhly:
            sn, cs = math.sin(u), math.cos(u)
            e = 2.0 / 3.0
            x = cx + s * rx * m * math.copysign(abs(sn) ** e, sn)
            y = max(0.0, vyska / 2 + vyska / 2 * math.copysign(abs(cs) ** e, cs))
            body.append((x, y, z * m))
        prsteny.append(obruc(sit, body))
    dil = 'lytko' + str(s)

    def skupina_boty(d, h):
        n = len(d)
        return lambda i: 'podrazka' if max(d[i].co.z, d[(i + 1) % n].co.z, h[i].co.z, h[(i + 1) % n].co.z) < PODRAZKA else 'boty'

    for d, h in zip(prsteny, prsteny[1:]):
        if s == 1:
            sit.pas(d, h, dil, skupina_boty(d, h))
        else:
            sit.pas(h, d, dil, skupina_boty(h, d))
    sit.vicko(prsteny[0], sit.bod(cx, 0.03, BOTA[0][0] * m - 0.006), dil, 'boty', dolu=s == 1)
    sit.vicko(prsteny[-1], sit.bod(cx, 0.022, BOTA_SPICKA * m), dil, 'boty', dolu=s == -1)


# ------------------------------------------------------------------------------------------ vlasy ---

N_VLASY = 14
UHLY_VLASU = [2 * math.pi * k / N_VLASY for k in range(N_VLASY)]
STRED_HLAVY_Y = 1.665
# Linie vlasů: (úhel od čela ve stupních, výška). Mezi body se prokládá lineárně, souměrně na obě strany.
LINIE = {
    'kratke': [(0, 1.738), (40, 1.728), (70, 1.7), (95, 1.69), (125, 1.625), (180, 1.59)],
    'nakratko': [(0, 1.742), (40, 1.732), (70, 1.705), (95, 1.695), (125, 1.63), (180, 1.595)],
    'pesinka': [(0, 1.736), (40, 1.726), (70, 1.698), (95, 1.69), (125, 1.62), (180, 1.585)],
    'hrdina': [(0, 1.722), (40, 1.72), (70, 1.7), (95, 1.69), (125, 1.62), (180, 1.585)],
    'dlouhe': [(0, 1.735), (35, 1.725), (55, 1.64), (80, 1.5), (110, 1.46), (180, 1.44)],
    'culik': [(0, 1.738), (40, 1.728), (70, 1.69), (95, 1.665), (125, 1.615), (180, 1.59)],
    'drdol': [(0, 1.738), (40, 1.728), (70, 1.69), (95, 1.665), (125, 1.615), (180, 1.59)],
    'mikado': [(0, 1.712), (30, 1.708), (55, 1.62), (80, 1.565), (180, 1.565)],
}
VLASY_MUZE = ['kratke', 'nakratko', 'pesinka']
VLASY_ZENY = ['dlouhe', 'culik', 'drdol', 'mikado']


def linie(styl, uhel):
    body = LINIE[styl]
    u = math.degrees(abs(math.atan2(math.sin(uhel), math.cos(uhel))))
    for (a, ya), (b, yb) in zip(body, body[1:]):
        if a <= u <= b:
            return ya + (yb - ya) * (u - a) / (b - a)
    return body[-1][1]


def tloustka(styl, uhel, y):
    """Tloušťka vlasů nad hlavou v místě (úhel, výška)."""
    vpredu = max(0.0, math.cos(uhel))
    nahore = max(0.0, min(1.0, (y - 1.68) / 0.11))
    if styl == 'nakratko':
        return 0.005
    if styl == 'kratke':
        return 0.009 + 0.011 * nahore + 0.006 * vpredu * nahore
    if styl == 'pesinka':
        return 0.01 + 0.014 * nahore + 0.01 * vpredu * nahore + 0.006 * max(0.0, math.sin(uhel)) * nahore
    if styl == 'hrdina':
        # rozcuchaná ofina: čupřiny střídavě vyšší a nižší
        return 0.012 + 0.016 * nahore + 0.014 * vpredu + 0.006 * nahore * (1 + math.cos(5 * uhel))
    if styl in ('culik', 'drdol'):
        return 0.007 + 0.006 * nahore
    return 0.012 + 0.01 * nahore  # dlouhé a mikádo


def povrch_pro_vlasy(druh, uhel, y):
    """Bod hlavy pod vlasy. Pod nejširším místem hlavy padají vlasy svisle dolů."""
    y_rezu = max(y, 1.66) if y < 1.66 else y
    rx, rzf, rzb, cz = rez_hlavy(druh, y_rezu)
    s, c = math.sin(uhel), math.cos(uhel)
    x, z = rx * s, cz + (rzf if c >= 0 else rzb) * c
    # normála elipsoidu, který hlavu přibližně obaluje
    n = Vector((x / 0.104**2, (y_rezu - STRED_HLAVY_Y) / 0.13**2, (z - cz) / 0.11**2))
    if y < 1.66:
        n.y = 0.0
    return Vector((x, y, z)), n.normalized()


def vlasy(druh, styl):
    """Vlasy jako slupka nad hlavou, spodní okraj se zasouvá pod povrch hlavy."""
    sit = Sit('vlasy-' + styl)
    vrch = HLAVA[druh][-1][0] + 0.006
    podily = [0.1, 0.25, 0.42, 0.6, 0.76, 0.9, 1.0]
    sloupce = []
    for u in UHLY_VLASU:
        dole = linie(styl, u)
        sloupec = []
        for f in podily:
            y = vrch - (vrch - dole) * f
            bod, n = povrch_pro_vlasy(druh, u, y)
            t = tloustka(styl, u, y) if f < 1 else 0.004
            sloupec.append(bod + n * t)
        bod, n = povrch_pro_vlasy(druh, u, dole - 0.004)
        sloupec.append(bod - n * 0.004)
        sloupce.append(sloupec)
    radky = [obruc(sit, [tuple(sloupce[k][r]) for k in range(N_VLASY)]) for r in range(len(podily) + 1)]
    for d, h in zip(radky[1:], radky):
        sit.pas(d, h, 'hlava', 'vlasy')
    t = tloustka(styl, 0.0, vrch)
    sit.vicko(radky[0], sit.bod(0.0, vrch + t, HLAVA[druh][-1][4]), 'hlava', 'vlasy')
    if styl == 'culik':
        # gumička a ohon visící z týla
        elipsoid(sit, (0.0, 1.705, -0.118), (0.022, 0.016, 0.016), 'hlava', 'vlasy', 6, 3)
        ohon = [(1.7, -0.128, 0.028), (1.64, -0.14, 0.034), (1.57, -0.136, 0.03), (1.52, -0.126, 0.018)]
        prsteny = [obruc(sit, elipsa(0.0, y, z, r, r, r, [2 * math.pi * k / 6 for k in range(6)])) for y, z, r in ohon]
        for d, h in zip(prsteny[1:], prsteny):
            sit.pas(d, h, 'hlava', 'vlasy')
        sit.vicko(prsteny[0], sit.bod(0.0, 1.71, -0.124), 'hlava', 'vlasy')
        sit.vicko(prsteny[-1], sit.bod(0.0, 1.5, -0.118), 'hlava', 'vlasy', dolu=True)
    if styl == 'drdol':
        elipsoid(sit, (0.0, 1.755, -0.11), (0.044, 0.04, 0.04), 'hlava', 'vlasy', 8, 5)
    bmesh.ops.recalc_face_normals(sit.bm, faces=sit.bm.faces)
    return zvetsi_hlavu(sit)


# --------------------------------------------------------------------------------------- doplňky ---


def ksiltovka(druh):
    """Kšiltovka: kopule nad vlasy a kšilt nad čelem."""
    sit = Sit('ksiltovka-' + druh)
    vrch = HLAVA[druh][-1][0] + 0.006
    podily = [0.12, 0.3, 0.5, 0.72, 0.9, 1.0]
    sloupce = []
    for u in UHLY_VLASU:
        dole = 1.705 - 0.03 * (1 - math.cos(u)) / 2
        sloupec = []
        for f in podily:
            y = vrch - (vrch - dole) * f
            bod, n = povrch_pro_vlasy(druh, u, y)
            sloupec.append(bod + n * (0.026 if f < 1 else 0.012))
        bod, n = povrch_pro_vlasy(druh, u, dole)
        sloupec.append(bod - n * 0.004)
        sloupce.append(sloupec)
    radky = [obruc(sit, [tuple(sloupce[k][r]) for k in range(N_VLASY)]) for r in range(len(podily) + 1)]
    for d, h in zip(radky[1:], radky):
        sit.pas(d, h, 'hlava', 'doplnek')
    sit.vicko(radky[0], sit.bod(0.0, vrch + 0.028, HLAVA[druh][-1][4]), 'hlava', 'doplnek')
    # kšilt: plochý půlovál před čelem, mírně skloněný dolů
    _, _, cz = povrch_hlavy(druh, 0.0, 1.705)
    obrys = []
    for k in range(9):
        u = math.pi * (k / 8 - 0.5)
        obrys.append((0.085 * math.sin(u), 0.075 * math.cos(u)))
    horni = [sit.bod(x, 1.712 - 0.25 * dz * 0.3, cz + 0.004 + dz) for x, dz in obrys]
    dolni = [sit.bod(x, 1.702 - 0.25 * dz * 0.3, cz + 0.004 + dz) for x, dz in obrys]
    for i in range(8):
        sit.stena((horni[i], horni[i + 1], dolni[i + 1], dolni[i]), 'hlava', 'doplnek')
    for i in range(1, 8):
        sit.stena((horni[0], horni[i + 1], horni[i]), 'hlava', 'doplnek')
        sit.stena((dolni[0], dolni[i], dolni[i + 1]), 'hlava', 'doplnek')
    sit.stena((horni[8], horni[0], dolni[0], dolni[8]), 'hlava', 'doplnek')
    bmesh.ops.recalc_face_normals(sit.bm, faces=sit.bm.faces)
    return zvetsi_hlavu(sit)


def zaobleny_kvadr(sit, stred, polomery, dil, skupina, useky=8, pasy=(-1.0, -0.8, 0.8, 1.0), exponent=3.0):
    """Kvádr se zaoblenými hranami: obruče superelipsy ve výškách pasy (podíl poloviční výšky)."""
    cx, cy, cz = stred
    rx, ry, rz = polomery
    uhly = [2 * math.pi * k / useky for k in range(useky)]
    prsteny = []
    for f in pasy:
        zuzeni = 1.0 if abs(f) < 0.99 else 0.82
        prsteny.append(obruc(sit, elipsa(cx, cy + ry * f, cz, rx * zuzeni, rz * zuzeni, rz * zuzeni, uhly, exponent)))
    for d, h in zip(prsteny, prsteny[1:]):
        sit.pas(d, h, dil, skupina)
    sit.vicko(prsteny[0], sit.bod(cx, cy - ry, cz), dil, skupina, dolu=True)
    sit.vicko(prsteny[-1], sit.bod(cx, cy + ry, cz), dil, skupina)


def povrch_trupu(druh, x, y, vpredu):
    """Bod povrchu trupu ve výšce y a vzdálenosti x od osy (vpředu nebo vzadu), mezi obručemi lineárně."""
    radky = TRUP[druh]
    for a, b in zip(radky, radky[1:]):
        if a[0] <= y <= b[0]:
            t = (y - a[0]) / (b[0] - a[0])
            rx, rzf, rzb, cz, e = (a[i] + (b[i] - a[i]) * t for i in range(1, 6))
            s = min(1.0, abs(x) / rx)
            c = (1 - s**e) ** (1 / e)
            z = cz + (rzf * c if vpredu else -rzb * c)
            if druh == 'zena' and vpredu:
                klice = sorted(PRSA)
                prsa = sum(
                    PRSA[k0] + (PRSA[k1] - PRSA[k0]) * (y - k0) / (k1 - k0)
                    for k0, k1 in zip(klice, klice[1:])
                    if k0 <= y <= k1
                )
                z += prsa * math.exp(-(((abs(x) - 0.085) / 0.05) ** 2))
            return z
    raise ValueError(y)


def batoh(druh):
    """Batoh na zádech se dvěma popruhy přes ramena."""
    sit = Sit('batoh-' + druh)
    zada = povrch_trupu(druh, 0.0, 1.2, False)
    zaobleny_kvadr(sit, (0.0, 1.19, zada - 0.06), (0.15, 0.18, 0.06), 'hrudnik', 'batoh')
    for s in (1, -1):
        x = 0.1 * s
        cesta = [
            (1.3, povrch_trupu(druh, x, 1.3, False) - 0.008),
            (1.42, povrch_trupu(druh, x, 1.42, False) - 0.008),
            (1.472, -0.012),
            (1.42, povrch_trupu(druh, x, 1.42, True) + 0.008),
            (1.3, povrch_trupu(druh, x, 1.3, True) + 0.008),
            (1.2, povrch_trupu(druh, x, 1.2, True) + 0.008),
        ]
        prsteny = []
        for i, (y, z) in enumerate(cesta):
            # průřez popruhu: 4 cm do strany, 8 mm od těla ven (vzadu dozadu, vpředu dopředu, nahoře nahoru)
            body = []
            for dx, dn in ((-0.02, -0.004), (0.02, -0.004), (0.02, 0.004), (-0.02, 0.004)):
                if i == 2:
                    body.append((x + dx, y + dn, z))
                else:
                    body.append((x + dx, y, z + dn * math.copysign(1.0, z)))
            prsteny.append(obruc(sit, body))
        for d, h in zip(prsteny, prsteny[1:]):
            sit.pas(d, h, 'hrudnik', 'batoh')
    bmesh.ops.recalc_face_normals(sit.bm, faces=sit.bm.faces)
    return sit


def telefon(druh):
    """Telefon v pravé dlani (strana −1) displejem k tělu, horním koncem ke konečkům prstů.

    Všechny vrcholy patří pomocné kosti telefon. Hra ji umístí do středu telefonu (střed jeho kvádru)
    a mimo použití ji zmenší na nulu.
    """
    sit = Sit('telefon-' + druh)
    m = 0.92 if druh == 'zena' else 1.0
    px = PAZE_X[druh] + PAZE[-1][1]
    y0 = PAZE[-1][0] + 0.005
    _, rx, _, posun = RUKA[2]
    dlan = -px + (-posun + rx) * m  # vnitřní strana pravé dlaně (k ose těla)
    stred = Vector((dlan + 0.0025, y0 - 0.11 * m, 0.004))
    polomery = Vector((0.0045, 0.06 * m, 0.031 * m))
    rohy = {}
    for i in (-1, 1):
        for j in (-1, 1):
            for k in (-1, 1):
                b = stred + Vector((i * polomery.x, j * polomery.y, k * polomery.z))
                rohy[i, j, k] = sit.bod(*b)
    steny = [
        ((1, -1, -1), (1, 1, -1), (1, 1, 1), (1, -1, 1)),
        ((-1, -1, -1), (-1, -1, 1), (-1, 1, 1), (-1, 1, -1)),
        ((-1, 1, -1), (-1, 1, 1), (1, 1, 1), (1, 1, -1)),
        ((-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)),
        ((-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)),
        ((-1, -1, -1), (-1, 1, -1), (1, 1, -1), (1, -1, -1)),
    ]
    for rohy_steny in steny:
        stena = sit.stena([rohy[r] for r in rohy_steny], 'predlokti-1', 'telefon')
        stena.smooth = False
    bmesh.ops.recalc_face_normals(sit.bm, faces=sit.bm.faces)
    for stena in sit.bm.faces:
        if stena.normal.x > 0.9:
            stena[sit.skupina] = SKUPINA['displej']
    sit.vahy(sit.bm.verts, 'telefon')
    return sit


def limec_bundy(druh):
    """Stojáček bundy hlavní postavy."""
    sit = Sit('limec')
    uhly = [2 * math.pi * k / 12 for k in range(12)]
    prsten = [(1.452, 0.082, 0.076), (1.468, 0.08, 0.072), (1.505, 0.078, 0.07), (1.5, 0.068, 0.062), (1.462, 0.07, 0.064)]
    prsteny = [obruc(sit, elipsa(0.0, y, -0.012, rx, rz, rz, uhly)) for y, rx, rz in prsten]
    for i in range(len(prsteny)):
        sit.pas(prsteny[i], prsteny[(i + 1) % len(prsteny)], 'hrudnik', 'lem')
    bmesh.ops.recalc_face_normals(sit.bm, faces=sit.bm.faces)
    return sit


def zvetsi_hlavu(sit):
    """Zvětší síť hlavy, vlasů nebo kšiltovky o ZVETSENI_HLAVY kolem STRED_ZVETSENI."""
    stred = B(*STRED_ZVETSENI)
    for v in sit.bm.verts:
        v.co = stred + (v.co - stred) * ZVETSENI_HLAVY
    return sit


def postava(druh):
    """Tělo, hlava, ruce a boty jedné postavy v jedné síti."""
    sit = telo(druh)
    sit.pridej(zvetsi_hlavu(hlava(druh)))
    doplnky = Sit('doplnky')
    for s in (1, -1):
        ruka(doplnky, druh, s)
        bota(doplnky, druh, s)
    bmesh.ops.recalc_face_normals(doplnky.bm, faces=doplnky.bm.faces)
    sit.pridej(doplnky)
    if druh == 'hrdina':
        sit.pridej(limec_bundy(druh))
    return sit


def objekt(sit, barvy=None):
    """Převede síť na objekt Blenderu s dvěma vrstvami souřadnic textury.

    TEXCOORD_0 = (barevná skupina, díl stěny), TEXCOORD_1 = (16 · hlavní kost + vedlejší kost, váha vedlejší).
    Exportér glTF obrací souřadnici v (v_glTF = 1 − v_Blender), proto se v ukládá jako 1 − hodnota.
    barvy = slovník skupina → RGB pro náhled (materiál podle skupiny); do GLB se materiály neukládají.
    """
    sit.doplnit_vahy()
    data = bpy.data.meshes.new(sit.nazev)
    sit.bm.to_mesh(data)
    sit.bm.free()
    dily = data.attributes['dil'].data
    skupiny = data.attributes['skupina'].data
    kost_a = data.attributes['kost_a'].data
    kost_b = data.attributes['kost_b'].data
    vaha_b = data.attributes['vaha_b'].data
    uv0 = data.uv_layers.new(name='skupina_dil')
    uv1 = data.uv_layers.new(name='kosti')
    for poly in data.polygons:
        for smycka in poly.loop_indices:
            v = data.loops[smycka].vertex_index
            uv0.data[smycka].uv = (skupiny[poly.index].value, 1 - dily[poly.index].value)
            kosti = (kost_a[v].value - 1) * 16 + kost_b[v].value - 1
            uv1.data[smycka].uv = (kosti, 1 - vaha_b[v].value)
    obj = bpy.data.objects.new(sit.nazev, data)
    bpy.context.scene.collection.objects.link(obj)
    if barvy:
        for nazev in SKUPINY:
            data.materials.append(material_nahledu(sit.nazev + '-' + nazev, barvy.get(nazev, (1, 0, 1))))
        for poly in data.polygons:
            poly.material_index = skupiny[poly.index].value
    return obj


def material_nahledu(nazev, rgb):
    mat = bpy.data.materials.new(nazev)
    mat.diffuse_color = (*rgb, 1.0)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
    bsdf.inputs['Roughness'].default_value = 0.85
    return mat


def site():
    """Sítě v GLB. Hra skládá postavu z těla, účesu a případně kšiltovky nebo batohu."""
    vysledek = [postava(druh) for druh in ('muz', 'zena', 'hrdina')]
    vysledek += [vlasy('muz', styl) for styl in VLASY_MUZE]
    vysledek += [vlasy('zena', styl) for styl in VLASY_ZENY]
    vysledek.append(vlasy('hrdina', 'hrdina'))
    vysledek += [ksiltovka('muz'), ksiltovka('zena'), batoh('muz'), batoh('zena')]
    vysledek += [telefon('muz'), telefon('zena')]
    return vysledek


def uloz_glb(objekty, cesta):
    os.makedirs(os.path.dirname(os.path.abspath(cesta)), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objekty:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=cesta,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials='NONE',
        export_attributes=False,
        export_cameras=False,
        export_lights=False,
        export_extras=False,
    )
    prepis_kanonicky(cesta)


# ---------------------------------------------------------------------------------------- náhledy ---


def lin(hex_barva):
    """Barva sRGB 0xRRGGBB → lineární RGB jako lin() ve hře."""
    out = []
    for i in (16, 8, 0):
        c = ((hex_barva >> i) & 255) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def barvy_postavy(
    kuze, vlasy_barva, vrsek, kalhoty, boty, podrazka, rukav=None, lem=None, vystrih=None, tricko=None, duhovka=0x5A3A22
):
    return {
        'kuze': lin(kuze),
        'vlasy': lin(vlasy_barva),
        'vrsek': lin(vrsek),
        'rukav': lin(rukav if rukav is not None else vrsek),
        'kalhoty': lin(kalhoty),
        'boty': lin(boty),
        'podrazka': lin(podrazka),
        'oci': lin(0x141416),
        'rty': tuple(c * 0.75 for c in lin(0xC0645A)),
        'oboci': tuple(c * 0.8 for c in lin(vlasy_barva)),
        'lem': lin(lem if lem is not None else vrsek),
        'pasek': lin(0x2A211B),
        'tricko': lin(tricko if tricko is not None else vrsek),
        'vystrih': lin(vystrih if vystrih is not None else vrsek),
        'doplnek': lin(0xB23A2E),
        'batoh': lin(0x34464A),
        'belmo': lin(0xE6E2DA),
        'duhovka': lin(duhovka),
        'telefon': lin(0x1C1D21),
        'displej': lin(0x8FB4D8),
    }


# Ukázkové postavy pro náhledy: (tělo, účes, doplněk, barvy). Barvy odpovídají paletám ve hře.
UKAZKY = [
    (
        'muz',
        'kratke',
        None,
        barvy_postavy(0xE8B98F, 0x30251E, 0x3D6FB0, 0x2B3A55, 0xE9E7E2, 0xD8D4CC, rukav=0xE8B98F, duhovka=0x4A7AA8),
    ),
    (
        'zena',
        'dlouhe',
        None,
        barvy_postavy(0xF0C9A5, 0x725237, 0xB23A2E, 0x1F2933, 0x1E1F22, 0x2A2A2A, vystrih=0xF0C9A5, duhovka=0x5C7A45),
    ),
    ('muz', 'pesinka', 'batoh', barvy_postavy(0xC68A5C, 0x141210, 0x4F8A4B, 0x3A3A3A, 0x6B4A32, 0x2C241D)),
    ('zena', 'culik', None, barvy_postavy(0xD9A577, 0x141210, 0xE6C84A, 0x2B3A55, 0xE9E7E2, 0xD8D4CC, rukav=0xD9A577)),
    (
        'hrdina',
        'hrdina',
        None,
        barvy_postavy(0xE8B98F, 0x725237, 0xF2B632, 0x2C3E5C, 0xF4F2EE, 0x2A2A2A, lem=0x2B2F33, tricko=0x3A3F45),
    ),
    ('muz', 'nakratko', 'ksiltovka', barvy_postavy(0x9C6B46, 0x30251E, 0xF2F2F2, 0x5A4A3A, 0x1E1F22, 0x2A2A2A, lem=0xD8D0C0)),
    ('zena', 'drdol', 'batoh', barvy_postavy(0xE8B98F, 0xC6AC7D, 0x6B3FA0, 0x6A6F75, 0x2B4A7A, 0xE0DDD5, duhovka=0x7A8288)),
    ('zena', 'mikado', None, barvy_postavy(0x6E4A32, 0x141210, 0xD9822B, 0x222A33, 0x6B4A32, 0x2C241D, rukav=0x6E4A32)),
]


def ukazkove_postavy():
    objekty = []
    for i, (druh, styl, doplnek, barvy) in enumerate(UKAZKY):
        sit = postava(druh)
        sit.pridej(vlasy(druh, styl))
        if doplnek == 'ksiltovka':
            sit.pridej(ksiltovka(druh))
        elif doplnek == 'batoh':
            sit.pridej(batoh(druh))
        sit.nazev = 'ukazka-%d-%s-%s' % (i + 1, druh, styl)
        obj = objekt(sit, barvy)
        obj.location.x = (i - (len(UKAZKY) - 1) / 2) * 0.62
        objekty.append(obj)
    return objekty


def priprav_scenu():
    scena = bpy.context.scene
    zem = bpy.data.meshes.new('zem')
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=8)
    bm.to_mesh(zem)
    bm.free()
    zem.materials.append(material_nahledu('dlazba', (0.32, 0.31, 0.29)))
    scena.collection.objects.link(bpy.data.objects.new('zem', zem))
    slunce = bpy.data.objects.new('slunce', bpy.data.lights.new('slunce', 'SUN'))
    slunce.data.energy = 3.0
    slunce.data.angle = math.radians(4)
    slunce.rotation_euler = (math.radians(48), 0, math.radians(-30))
    scena.collection.objects.link(slunce)
    svet = bpy.data.worlds.new('obloha')
    if svet.node_tree is None:
        svet.use_nodes = True
    pozadi = next(n for n in svet.node_tree.nodes if n.type == 'BACKGROUND')
    pozadi.inputs['Color'].default_value = (0.55, 0.65, 0.8, 1.0)
    pozadi.inputs['Strength'].default_value = 0.7
    scena.world = svet
    scena.view_settings.view_transform = 'Standard'
    kamera = bpy.data.objects.new('kamera', bpy.data.cameras.new('kamera'))
    scena.collection.objects.link(kamera)
    scena.camera = kamera
    return kamera


def vykresli_nahledy(slozka, vybrane=None, vzorky=48):
    os.makedirs(slozka, exist_ok=True)
    kamera = priprav_scenu()
    scena = bpy.context.scene
    scena.render.engine = 'CYCLES'
    scena.cycles.samples = vzorky
    scena.render.image_settings.file_format = 'JPEG'
    scena.render.image_settings.quality = 90
    kamera.data.lens = 85
    pohledy = {
        '1-zepredu': ((0.0, -13.0, 1.2), (0.0, 0.0, 0.9), 1600, 700),
        '2-zezadu': ((0.0, 13.0, 1.2), (0.0, 0.0, 0.9), 1600, 700),
        '3-sikmo': ((7.5, -10.5, 2.4), (0.0, 0.0, 0.85), 1600, 800),
        '4-hlavy': ((0.0, -6.0, 1.75), (0.0, 0.0, 1.62), 1600, 420),
    }
    # obličeje zblízka po dvou postavách (postavy stojí po 0,62 m)
    for i, pismeno in enumerate('abcd'):
        x = (2 * i + 0.5 - (len(UKAZKY) - 1) / 2) * 0.62
        pohledy['5-obliceje-' + pismeno] = ((x, -2.9, 1.68), (x, 0.0, 1.645), 1600, 600)
    for nazev, (poloha, cil, sirka, vyska) in pohledy.items():
        if vybrane and nazev not in vybrane:
            continue
        scena.render.resolution_x = sirka
        scena.render.resolution_y = vyska
        kamera.location = poloha
        smer = Vector(cil) - Vector(poloha)
        kamera.rotation_euler = smer.to_track_quat('-Z', 'Y').to_euler()
        scena.render.filepath = os.path.join(slozka, nazev + '.jpg')
        bpy.ops.render.render(write_still=True)


def main():
    volby = argumenty()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    objekty = []
    for sit in site():
        pocet = sit.trojuhelniky()
        objekty.append(objekt(sit))
        print('%-16s %5d trojúhelníků' % (objekty[-1].name, pocet))
    if volby.glb:
        uloz_glb(objekty, volby.glb)
        print('GLB uložen:', volby.glb)
    if volby.nahledy or volby.blend:
        for obj in objekty:
            obj.hide_render = True
            obj.hide_set(True)
        ukazkove_postavy()
    if volby.nahledy:
        vybrane = set(volby.pohledy.split(',')) if volby.pohledy else None
        vykresli_nahledy(volby.nahledy, vybrane, volby.vzorky)
    if volby.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(volby.blend))
        print('Scéna uložena:', volby.blend)


if __name__ == '__main__':
    main()
