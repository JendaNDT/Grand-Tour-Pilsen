"""Auta hry: Fabia II hráče, sedan, kombi, SUV, dodávka, sporťák a pick-up, doplňky taxi a policie (Blender 5.3).

Vlastní model projektu Grand Tour Pilsen (E138). Spuštění v Blenderu:
  blender --background --python tools/blender/auta.py -- --glb public/models/auta.glb
Spuštění s modulem bpy z PyPI (stejná verze 5.3.0):
  python3.13 tools/blender/auta.py --glb public/models/auta.glb
Volby --blend soubor.blend uloží scénu k prohlížení a --nahledy složka vykreslí náhledy.

Souřadnice: skript počítá v souřadnicích auta ve hře (x do strany, y nahoru, z dopředu, metry, počátek
na zemi pod středem auta) a do Blenderu je převádí funkcí B(): X = x, Y = −z, Z = y. Exportér glTF převádí
Blender zpět, takže hra čte souřadnice bez otáčení. Strana +x je ve hře pravá.

Rozměry, polohy a poloměry kol jsou stejné jako v src/entities/models.js (CAR_TYPES) a
src/entities/car-body.js (carChassis, cabinShape), protože podle nich počítá fyzika.

Karoserie se skládá ze dvou ploch z příčných řezů podél auta:
  vana: podlaha, podběh, práh, bok s prolisem, rameno a kapota (víko kufru),
  kabina: od ramene přes okna ke střeše, vpředu a vzadu přechází v čelní a zadní sklo.
Okna, světla, maska, spáry a pruhy jsou nálepky: kousky stejných ploch odsazené o několik milimetrů ven.

Každý vrchol nese v TEXCOORD_0 číslo barevné skupiny (SKUPINY). Barvy, drsnost a svícení dopočítá hra
(src/entities/car-model.js). Sítě se jmenují typ-uroven-dil, úrovně jsou plna a lehka.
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

# Barevné skupiny ve stejném pořadí jako CAR_SLOTS v src/entities/car-model.js.
SKUPINY = [
    'lak',
    'sklo',
    'cerna',  # plast, pryž, spáry, podběhy a podvozek
    'chrom',
    'stribro',  # střešní ližiny
    'svetlo',  # přední světlo (svítí, aLens 1)
    'koncove',  # zadní a brzdové světlo (aLens 2)
    'couvaci',  # couvací světlo (aLens 3)
    'smerovka',
    'znacka',
    'pneu',
    'disk',
    'disk-tmavy',
    'reflektor',  # vnitřek světlometu
    'mlhovka',
    'taxi',
    'modra',  # pruh policie
    'zluta',  # pruh policie
]
SKUPINA = {nazev: i for i, nazev in enumerate(SKUPINY)}

TYPY_AUT = ['hatch', 'sedan', 'kombi', 'suv', 'van', 'sport', 'pickup']
UROVNE = ['plna', 'lehka']
# Díly těla (lak) v pořadí, v jakém je hra skládá; za nimi detaily, pevná výbava, směrovky a kolo.
DILY_KAROSERIE = ['karoserie', 'kapota', 'dvere-l', 'dvere-p', 'naraznik-p', 'naraznik-z']
DILY = DILY_KAROSERIE + ['detail', 'vybava', 'smerovky', 'kolo']
DOPLNKY = {'taxi': ['cedulka'], 'policie': ['rampa', 'pruhy']}


def B(x, y, z):
    """Souřadnice hry → Blender."""
    return Vector((x, -z, y))


# ------------------------------------------------------------------------------------------ typy ---

# Rozměry typů jako CAR_TYPES ve hře (Fabia se kreslí s výškou 1,51 m jako v detailedCarGeometry).
ROZMERY = {
    'hatch': dict(delka=3.9, sirka=1.7, vyska=1.51, kapota=0.9, kufr=0.25, podvozek=0.0),
    'sedan': dict(delka=4.6, sirka=1.8, vyska=1.42, kapota=1.15, kufr=0.95, podvozek=0.0),
    'kombi': dict(delka=4.7, sirka=1.8, vyska=1.48, kapota=1.15, kufr=0.2, podvozek=0.0),
    'suv': dict(delka=4.6, sirka=1.92, vyska=1.72, kapota=1.1, kufr=0.25, podvozek=0.12),
    'van': dict(delka=5.3, sirka=2.0, vyska=2.25, kapota=0.7, kufr=0.05, podvozek=0.08),
    'sport': dict(delka=4.35, sirka=1.86, vyska=1.22, kapota=1.3, kufr=0.7, podvozek=-0.05),
    'pickup': dict(delka=5.2, sirka=1.95, vyska=1.75, kapota=1.2, kufr=1.7, podvozek=0.14),
}

# Tvar jednotlivých typů. Výšky jsou vůči linii oken (pas), délky v metrech.
#   pas: posun linie oken jako fleetDesign().belt ve hře, strecha: šířka střechy vůči šířce u oken,
#   roh_p, roh_z: poloměr zaoblení přídě a zádě v půdorysu, cumak: délka svahu přídě,
#   celo_p, celo_z: horní hrana čela nárazníku vpředu a vzadu, kapota_p: výška kapoty vpředu,
#   linie: výška prolisu boku, vyduti: o kolik prolis vystupuje, rameno: poloměr ramene,
#   disk: vzor disku, maska: tvar masky chladiče, svetla: tvar světlometů.
VZHLED = {
    'hatch': dict(
        pas=0.0,
        strecha=0.86,
        roh_p=0.3,
        roh_z=0.2,
        cumak=0.3,
        celo_p=-0.3,
        celo_z=-0.2,
        kapota_p=-0.1,
        zad=-0.02,
        linie=-0.1,
        vyduti=0.012,
        rameno=0.06,
        disk='pet',
        maska='zebra',
        svetla='fabia',
    ),
    'sedan': dict(
        pas=0.0,
        strecha=0.8,
        roh_p=0.32,
        roh_z=0.3,
        cumak=0.34,
        celo_p=-0.28,
        celo_z=-0.18,
        kapota_p=-0.1,
        zad=0.02,
        linie=-0.13,
        vyduti=0.012,
        rameno=0.07,
        disk='deset',
        maska='pricky',
        svetla='protahla',
    ),
    'kombi': dict(
        pas=0.02,
        strecha=0.86,
        roh_p=0.32,
        roh_z=0.22,
        cumak=0.32,
        celo_p=-0.3,
        celo_z=-0.2,
        kapota_p=-0.1,
        zad=-0.02,
        linie=-0.13,
        vyduti=0.012,
        rameno=0.07,
        disk='pet',
        maska='pricky',
        svetla='protahla',
    ),
    'suv': dict(
        pas=0.1,
        strecha=0.88,
        roh_p=0.34,
        roh_z=0.26,
        cumak=0.3,
        celo_p=-0.36,
        celo_z=-0.26,
        kapota_p=-0.08,
        zad=-0.02,
        linie=-0.2,
        vyduti=0.016,
        rameno=0.08,
        disk='sest',
        maska='mriz',
        svetla='hranata',
    ),
    'van': dict(
        pas=0.23,
        strecha=0.94,
        roh_p=0.3,
        roh_z=0.12,
        cumak=0.26,
        celo_p=-0.42,
        celo_z=-0.3,
        kapota_p=-0.12,
        zad=-0.02,
        linie=-0.32,
        vyduti=0.01,
        rameno=0.06,
        disk='plech',
        maska='pricky',
        svetla='hranata',
    ),
    'sport': dict(
        pas=-0.025,
        strecha=0.73,
        roh_p=0.4,
        roh_z=0.34,
        cumak=0.42,
        celo_p=-0.2,
        celo_z=-0.12,
        kapota_p=-0.1,
        zad=0.03,
        linie=-0.1,
        vyduti=0.02,
        rameno=0.08,
        disk='sedm',
        maska='plast',
        svetla='uzka',
    ),
    'pickup': dict(
        pas=0.13,
        strecha=0.89,
        roh_p=0.3,
        roh_z=0.12,
        cumak=0.28,
        celo_p=-0.38,
        celo_z=-0.24,
        kapota_p=-0.06,
        zad=0.0,
        linie=-0.2,
        vyduti=0.014,
        rameno=0.06,
        disk='sest',
        maska='mriz',
        svetla='hranata',
    ),
}
# Dodávka a sporťák mají na boku jedny dveře, ostatní typy dvoje.
JEDNY_DVERE = {'van', 'sport'}


class Typ:
    """Rozměry, podvozek a kabina typu jako carChassis() a cabinShape() ve hře."""

    def __init__(self, nazev):
        self.nazev = nazev
        r = ROZMERY[nazev]
        v = VZHLED[nazev]
        self.v = v
        self.delka, self.sirka, self.vyska = r['delka'], r['sirka'], r['vyska']
        self.predek, self.zadek = self.delka / 2, -self.delka / 2
        self.podvozek = 0.3 + r['podvozek']
        self.kolo = 0.37 if nazev == 'van' or r['podvozek'] > 0.1 else 0.32
        self.pas = self.podvozek + min(0.62, self.vyska * 0.42) + v['pas']
        self.kolo_z = self.delka / 2 - 0.82
        self.kolo_x = self.sirka / 2 - 0.12
        # Poloměr podběhu: kolo s rezervou na propružení.
        self.podbeh = self.kolo + 0.065
        self.kabina = self._kabina(r['kapota'], r['kufr'])
        # Poloviční šířka vany bez prolisu: prolis nesmí přesáhnout šířku typu.
        self.polosirka = self.sirka / 2 - v['vyduti'] - 0.003

    def _kabina(self, kapota, kufr):
        fz, rz, h, pas = self.predek, self.zadek, self.vyska, self.pas
        rise = h - pas
        base = fz - kapota
        n = self.nazev
        if n == 'van':
            return dict(predni=base, strecha_p=base - 0.55, strecha_z=rz + 0.12, zadni=rz + 0.06)
        if n == 'pickup':
            return dict(predni=base, strecha_p=base - rise * 1.05, strecha_z=base - 1.75, zadni=base - 1.85)
        if n == 'sport':
            return dict(predni=base, strecha_p=base - rise * 1.9, strecha_z=rz + kufr + rise * 1.2, zadni=rz + kufr - 0.15)
        if kufr >= 0.6:
            return dict(predni=base, strecha_p=base - rise * 1.25, strecha_z=rz + kufr + rise * 0.95, zadni=rz + kufr)
        if n == 'hatch':
            return dict(predni=base, strecha_p=base - rise * 1.34, strecha_z=rz + 0.32, zadni=rz + 0.08)
        return dict(predni=base, strecha_p=base - rise * 1.2, strecha_z=rz + 0.1 + rise * 0.22, zadni=rz + 0.07)


# ---------------------------------------------------------------------------------------- křivky ---


def krivka(body):
    """Hladká monotónní křivka (Fritsch–Carlson) přes body (z, hodnota) seřazené podle z."""
    body = sorted(body)
    zs = [b[0] for b in body]
    ys = [b[1] for b in body]
    n = len(body)
    d = [(ys[i + 1] - ys[i]) / (zs[i + 1] - zs[i]) for i in range(n - 1)]
    m = [d[0]] + [0.0 if d[i - 1] * d[i] <= 0 else (d[i - 1] + d[i]) / 2 for i in range(1, n - 1)] + [d[-1]]
    for i in range(n - 1):
        if d[i] == 0:
            m[i] = m[i + 1] = 0.0
            continue
        a, b = m[i] / d[i], m[i + 1] / d[i]
        s = a * a + b * b
        if s > 9:
            t = 3 / math.sqrt(s)
            m[i], m[i + 1] = t * a * d[i], t * b * d[i]

    def hodnota(z):
        if z <= zs[0]:
            return ys[0]
        if z >= zs[-1]:
            return ys[-1]
        i = max(k for k in range(n - 1) if zs[k] <= z)
        h = zs[i + 1] - zs[i]
        t = (z - zs[i]) / h
        h00 = 2 * t**3 - 3 * t**2 + 1
        h10 = t**3 - 2 * t**2 + t
        h01 = -2 * t**3 + 3 * t**2
        h11 = t**3 - t**2
        return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]

    return hodnota


def lerp(a, b, t):
    return a + (b - a) * t


def omez(x, a, b):
    return max(a, min(b, x))


# ------------------------------------------------------------------------------------------ vana ---

# Body příčného řezu vany (jen strana +x, zdola od středu podlahy nahoru ke středu kapoty).
#   0 střed podlahy, 1 kraj podlahy, 2 strop podběhu u vnitřní stěny, 3 začátek zaoblení prahu,
#   4 zaoblení prahu, 5 spodek boku, 6–8 bok s prolisem, 9 začátek ramene, 10 rameno,
#   11 kraj kapoty, 12 kapota, 13 střed kapoty.
BODU_REZU = 14
REZ_LEHKA = [0, 1, 2, 3, 5, 7, 9, 11, 13]
# Úseky řezu, které patří podvozku a podběhům (černý plast) a ne laku.
PODVOZEK = 3


class Vana:
    """Spodní část karoserie: plocha z příčných řezů podél celé délky auta."""

    def __init__(self, t):
        self.t = t
        v = t.v
        fz, rz, pas, kab = t.predek, t.zadek, t.pas, t.kabina
        celo_p, celo_z = pas + v['celo_p'], pas + v['celo_z']
        kapota = pas + v['kapota_p']
        predek = [
            (fz, celo_p),
            (fz - 0.05, lerp(celo_p, kapota, 0.5)),
            (fz - v['cumak'], kapota),
            (kab['predni'], pas + 0.025),
            (kab['predni'] - 0.12, pas),
        ]
        if t.nazev in ('sedan', 'sport'):
            zadek = [
                (kab['zadni'] + 0.12, pas),
                (kab['zadni'], pas + 0.025),
                (rz + 0.24, pas + v['zad']),
                (rz + 0.05, lerp(pas + v['zad'], celo_z, 0.6)),
                (rz, celo_z),
            ]
        elif t.nazev == 'pickup':
            zadek = [(kab['zadni'], pas), (rz + 0.06, pas + v['zad']), (rz, celo_z)]
        else:
            zadek = [(kab['zadni'], pas + 0.01), (rz + 0.035, lerp(pas, celo_z, 0.45)), (rz, celo_z)]
        self.horni = krivka(predek + zadek)
        jizda = t.podvozek
        self.podlaha = krivka(
            [(fz, jizda + 0.07), (fz - 0.22, jizda + 0.012), (rz + 0.22, jizda + 0.012), (rz, jizda + 0.08)]
        )

    def sirka(self, z):
        """Poloviční šířka v půdorysu: obdélník se zaoblenými rohy, mírně zúžený ke koncům."""
        t = self.t
        w = t.polosirka * (1 - 0.012 * (z / (t.delka / 2)) ** 2)
        for roh, d in ((t.v['roh_p'], z - (t.predek - t.v['roh_p'])), (t.v['roh_z'], t.zadek + t.v['roh_z'] - z)):
            if d > 0:
                w -= roh - math.sqrt(max(0.0, roh * roh - d * d))
        return w

    def prah(self, z):
        """Spodní hrana boku: nad koly sleduje oblouk podběhu."""
        t = self.t
        y = self.podlaha(z) + 0.025
        for kz in (t.kolo_z, -t.kolo_z):
            d = z - kz
            if abs(d) < t.podbeh:
                y = max(y, t.kolo + math.sqrt(t.podbeh**2 - d * d))
        return y

    def okraj_kapoty(self, z):
        return self.rez(z)[11][0]

    def rez(self, z):
        t, v = self.t, self.t.v
        w = self.sirka(z)
        yf, yt = self.podlaha(z), self.horni(z)
        ys = self.prah(z)
        rb = min(0.05, 0.3 * (yt - ys))
        rs = min(v['rameno'], 0.3 * (yt - ys))
        podil = w / t.polosirka
        b = v['vyduti'] * podil
        tuck = 0.015 * podil
        xw = max(0.05, min(t.kolo_x - 0.145, w - rb - 0.03))
        y5, y9 = ys + rb, yt - rs
        if y9 < y5 + 0.02:
            y9 = y5 + 0.02
        yc = omez(t.pas + v['linie'] + 0.015 * (t.predek - z) / t.delka, lerp(y5, y9, 0.3), lerp(y5, y9, 0.85))
        crown = 0.03 * podil
        k45 = 1 - math.sqrt(0.5)
        return [
            (0.0, yf),
            (xw, yf),
            (xw, ys),
            (w - rb, ys),
            (w - rb * k45, ys + rb * k45),
            (w, y5),
            (w + b * 0.55, lerp(y5, yc, 0.5)),
            (w + b, yc),
            (w + b * 0.5 - tuck * 0.5, lerp(yc, y9, 0.5)),
            (w - tuck, y9),
            (w - tuck - rs * k45, yt - rs * k45),
            (w - tuck - rs, yt),
            (0.5 * (w - tuck - rs), yt + crown * 0.75),
            (0.0, yt + crown),
        ]


# ---------------------------------------------------------------------------------------- kabina ---

# Body řezu kabiny (strana +x, od ramene nahoru ke středu střechy):
#   0 pata okna na kapotě, 1 bok, 2 začátek zaoblení střechy, 3 zaoblení, 4 kraj střechy,
#   5 střecha, 6 střed střechy. Vpředu a vzadu jsou body 4–6 čelní a zadní sklo.
BODU_KABINY = 7
KABINA_LEHKA = [0, 2, 4, 6]


class Kabina:
    def __init__(self, t, vana):
        self.t, self.vana = t, vana
        kab, h, pas = t.kabina, t.vyska, t.pas
        mid = (kab['strecha_p'] + kab['strecha_z']) / 2
        self.horni = krivka(
            [
                (kab['zadni'], pas + 0.004),
                (lerp(kab['zadni'], kab['strecha_z'], 0.5), lerp(pas, h, 0.64)),
                (kab['strecha_z'], h - 0.035),
                (mid, h),
                (kab['strecha_p'], h - 0.035),
                (lerp(kab['predni'], kab['strecha_p'], 0.5), lerp(pas, h, 0.58)),
                (kab['predni'], pas + 0.004),
            ]
        )

    def rez(self, z):
        t = self.t
        yb = self.vana.horni(z) - 0.012
        yr = max(self.horni(z), yb + 0.004)
        vyska = yr - yb
        wb = self.vana.okraj_kapoty(z) - 0.004
        wr = wb * t.v['strecha'] + (wb - wb * t.v['strecha']) * max(0.0, 1 - vyska / 0.12) * 0.0
        rr = min(0.06, 0.4 * vyska)
        cr = 0.035 * min(1.0, vyska / 0.15)
        k45 = 1 - math.sqrt(0.5)
        return [
            (wb, yb),
            (lerp(wb, wr, 0.42) + 0.008, yb + 0.42 * (yr - rr - yb)),
            (wr, yr - rr),
            (wr - rr * k45, yr - rr * k45),
            (wr - rr, yr),
            (0.5 * (wr - rr), yr + cr * 0.75),
            (0.0, yr + cr),
        ]


# ---------------------------------------------------------------------------------- povrch a body ---


def bod_rezu(rez, s):
    """Bod řezu pro spojitý parametr s (celé s = body řezu, mezi nimi úsečky)."""
    s = omez(s, 0, len(rez) - 1)
    i = min(int(s), len(rez) - 2)
    t = s - i
    return (lerp(rez[i][0], rez[i + 1][0], t), lerp(rez[i][1], rez[i + 1][1], t))


def bod(plocha, z, s, strana):
    x, y = bod_rezu(plocha.rez(z), s)
    return Vector((strana * x, y, z))


def normala(plocha, z, s, strana):
    """Normála plochy ven z auta (rozdíly v okolí bodu)."""
    n = len(plocha.rez(z)) - 1
    ds = 0.35
    a, b = bod(plocha, z, max(0, s - ds), 1), bod(plocha, z, min(n, s + ds), 1)
    c, d = bod(plocha, z - 0.01, s, 1), bod(plocha, z + 0.01, s, 1)
    v = (b - a).cross(d - c)
    if v.length < 1e-9:
        v = Vector((0, 1, 0))
    v.normalize()
    return Vector((v.x * strana, v.y, v.z))


# ------------------------------------------------------------------------------------------- sítě ---


class Kus:
    """Síť jednoho dílu: vrcholy s normálou a barevnou skupinou a trojúhelníky (proti směru hodin zvenku)."""

    def __init__(self, nazev):
        self.nazev = nazev
        self.body, self.normaly, self.skupiny, self.troj = [], [], [], []
        self.mapa = {}

    def vrchol(self, p, n, skupina, klic=None):
        if klic is not None and klic in self.mapa:
            return self.mapa[klic]
        n = Vector(n)
        if n.length < 1e-12:
            n = Vector((0, 1, 0))
        self.body.append(tuple(p))
        self.normaly.append(tuple(n.normalized()))
        self.skupiny.append(SKUPINA[skupina])
        i = len(self.body) - 1
        if klic is not None:
            self.mapa[klic] = i
        return i

    def trojuhelnik(self, a, b, c):
        pa, pb, pc = (Vector(self.body[i]) for i in (a, b, c))
        if (pb - pa).cross(pc - pa).length < 1e-9:
            return
        self.troj.append((a, b, c))

    def mnohouhelnik(self, body, n, skupina, ven=None):
        """Rovinný konvexní mnohoúhelník (vějíř) s jednou normálou; ven = směr, kam má mířit líc."""
        n = Vector(n).normalized()
        a, b, c = (Vector(p) for p in body[:3])
        if (b - a).cross(c - a).dot(ven if ven is not None else n) < 0:
            body = body[::-1]
        indexy = [self.vrchol(p, n, skupina) for p in body]
        for i in range(1, len(indexy) - 1):
            self.trojuhelnik(indexy[0], indexy[i], indexy[i + 1])

    def kvadr(self, stred, rozmery, skupina, zuzeni=1.0, hladky=False):
        """Kvádr se středem stred a rozměry (x, y, z); zuzeni zmenší horní podstavu."""
        cx, cy, cz = stred
        hx, hy, hz = (r / 2 for r in rozmery)
        dole = [(cx - hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz + hz), (cx - hx, cy - hy, cz + hz)]
        nahore = [(cx - hx * zuzeni, cy + hy, cz - hz * zuzeni), (cx + hx * zuzeni, cy + hy, cz - hz * zuzeni)]
        nahore += [(cx + hx * zuzeni, cy + hy, cz + hz * zuzeni), (cx - hx * zuzeni, cy + hy, cz + hz * zuzeni)]
        stred_v = Vector(stred)
        steny = [dole, nahore[::-1]] + [[dole[i], dole[(i + 1) % 4], nahore[(i + 1) % 4], nahore[i]] for i in range(4)]
        for stena in steny:
            a, b, c = (Vector(p) for p in stena[:3])
            n = (b - a).cross(c - a)
            teziste = sum((Vector(p) for p in stena), Vector()) / 4
            if n.dot(teziste - stred_v) < 0:
                n = -n
            if hladky:
                body = [self.vrchol(p, Vector(p) - stred_v, skupina, klic=('kvadr', id(steny), p)) for p in stena]
                if (Vector(stena[1]) - Vector(stena[0])).cross(Vector(stena[2]) - Vector(stena[0])).dot(n) < 0:
                    body = body[::-1]
                self.trojuhelnik(body[0], body[1], body[2])
                self.trojuhelnik(body[0], body[2], body[3])
            else:
                self.mnohouhelnik(stena, n, skupina, ven=n)

    def pocet(self):
        return len(self.troj)


def obalka(kusy, plocha, stanice, indexy, osa, prirad, oznaceni):
    """Síť plochy mezi stanicemi (z) a vybranými body řezu, pro obě strany auta.

    prirad(z_stred, k0, k1, strana) vrátí (díl, skupina, skupina vyhlazení) nebo None. Normály se počítají
    z celé plochy po skupinách vyhlazení, takže spoj dvou dílů nemá na pohled hranu.
    """
    rezy = [plocha.rez(z) for z in stanice]

    def klic(strana, i, j):
        return (0 if indexy[j] in osa else strana, i, j)

    def poloha(k):
        strana, i, j = k
        x, y = rezy[i][indexy[j]]
        return Vector(((strana or 1) * x, y, stanice[i]))

    steny = []
    for i in range(len(stanice) - 1):
        zm = (stanice[i] + stanice[i + 1]) / 2
        for j in range(len(indexy) - 1):
            for strana in (1, -1):
                vysledek = prirad(zm, indexy[j], indexy[j + 1], strana)
                if vysledek is None:
                    continue
                a, b, c, d = klic(strana, i, j), klic(strana, i + 1, j), klic(strana, i + 1, j + 1), klic(strana, i, j + 1)
                trojice = [(a, d, c), (a, c, b)] if strana > 0 else [(a, b, c), (a, c, d)]
                for t in trojice:
                    steny.append((t, vysledek))
    soucty = {}
    for t, (_, _, hlad) in steny:
        pa, pb, pc = (poloha(k) for k in t)
        n = (pb - pa).cross(pc - pa)
        for k in t:
            soucty[(hlad, k)] = soucty.get((hlad, k), Vector()) + n
    for t, (dil, skupina, hlad) in steny:
        kus = kusy[dil]
        idx = [kus.vrchol(poloha(k), soucty[(hlad, k)], skupina, klic=(oznaceni, hlad, k)) for k in t]
        kus.trojuhelnik(*idx)


def zahust(hodnoty, krok, slouceni=0.012):
    """Seřadí stanice, sloučí příliš blízké a mezery delší než krok rozdělí."""
    hodnoty = sorted(hodnoty)
    vysledek = [hodnoty[0]]
    for z in hodnoty[1:]:
        if z - vysledek[-1] > slouceni:
            vysledek.append(z)
    hotovo = [vysledek[0]]
    for z in vysledek[1:]:
        a = hotovo[-1]
        n = max(1, math.ceil((z - a) / krok - 1e-9))
        hotovo += [lerp(a, z, i / n) for i in range(1, n)]
        hotovo.append(z)
    return hotovo


# ------------------------------------------------------------------------------------------ auto ---


class Auto:
    """Všechny sítě jednoho typu v jedné úrovni podrobnosti."""

    def __init__(self, nazev, uroven):
        self.t = t = Typ(nazev)
        self.plna = uroven == 'plna'
        self.uroven = uroven
        self.vana = Vana(t)
        self.kabina = Kabina(t, self.vana)
        self.kusy = {dil: Kus(dil) for dil in DILY}
        kab = t.kabina
        # Hrany dílů poškození.
        self.naraznik_p = t.predek - 0.4
        self.naraznik_z = t.zadek + 0.4
        self.kapota_p = t.predek - t.v['cumak'] * 0.5
        self.dvere_p = min(t.kolo_z - t.podbeh - 0.06, kab['predni'] - 0.05)
        zadni_podbeh = -t.kolo_z + t.podbeh + 0.04
        if nazev == 'pickup':
            zadni_podbeh = max(zadni_podbeh, kab['zadni'] + 0.08)
        if nazev in JEDNY_DVERE:
            self.sloupek = self.dvere_p - (0.95 if nazev == 'van' else 1.2)
            self.dvere_konec = None
        else:
            self.sloupek = self.dvere_p - min(1.0, 0.56 * (self.dvere_p - zadni_podbeh))
            self.dvere_konec = zadni_podbeh
        self._vana()
        self._kabina()
        self._cela()

    # ---------------------------------------------------------------------------- plochy karoserie

    def _stanice_vany(self):
        t, v = self.t, self.t.v
        fz, rz = t.predek, t.zadek
        z = set()
        n_roh = 5 if self.plna else 3
        for roh, konec, smer in ((v['roh_p'], fz, -1), (v['roh_z'], rz, 1)):
            for i in range(n_roh):
                z.add(konec + smer * roh * (1 - math.cos(math.pi / 2 * i / (n_roh - 1))))
        n_obl = 9 if self.plna else 5
        for kz in (t.kolo_z, -t.kolo_z):
            y0 = self.vana.podlaha(kz) + 0.025
            u0 = math.asin(omez((y0 - t.kolo) / t.podbeh, -1, 1))
            for i in range(n_obl):
                u = u0 + (math.pi - 2 * u0) * i / (n_obl - 1)
                z.add(kz + t.podbeh * math.cos(u))
        kab = t.kabina
        z |= {self.naraznik_p, self.naraznik_z, self.kapota_p, kab['predni'], kab['zadni'], self.dvere_p, self.sloupek}
        z |= {fz - 0.05, fz - v['cumak'], kab['predni'] - 0.12}
        if t.nazev in ('sedan', 'sport'):
            z |= {rz + 0.24, rz + 0.05, kab['zadni'] + 0.12}
        z = {omez(h, rz, fz) for h in z}
        return zahust(z, 0.3 if self.plna else 0.6)

    def _vana(self):
        t = self.t
        stanice = self._stanice_vany()
        self.stanice = stanice
        kab = t.kabina

        def prirad(zm, k0, k1, strana):
            if k1 <= PODVOZEK:
                return ('detail', 'cerna', 'podvozek')
            if zm > self.naraznik_p and k1 <= 9:
                return ('naraznik-p', 'lak', 'lak')
            if zm < self.naraznik_z and k1 <= 9:
                return ('naraznik-z', 'lak', 'lak')
            if k0 >= 11 and kab['predni'] < zm < self.kapota_p:
                return ('kapota', 'lak', 'lak')
            if k1 <= 10 and self.sloupek < zm < self.dvere_p:
                return ('dvere-p' if strana > 0 else 'dvere-l', 'lak', 'lak')
            return ('karoserie', 'lak', 'lak')

        indexy = list(range(BODU_REZU)) if self.plna else REZ_LEHKA
        obalka(self.kusy, self.vana, stanice, indexy, {0, BODU_REZU - 1}, prirad, 'vana')

    def _kabina(self):
        t = self.t
        kab = t.kabina
        z = {kab['predni'], kab['strecha_p'], kab['strecha_z'], kab['zadni'], self.sloupek}
        n = 5 if self.plna else 2
        for i in range(1, n):
            z.add(lerp(kab['predni'], kab['strecha_p'], i / n))
            z.add(lerp(kab['zadni'], kab['strecha_z'], i / n))
        z = {h for h in z if kab['zadni'] <= h <= kab['predni']}
        stanice = zahust(z, 0.35 if self.plna else 0.7)
        indexy = list(range(BODU_KABINY)) if self.plna else KABINA_LEHKA
        obalka(
            self.kusy,
            self.kabina,
            stanice,
            indexy,
            {BODU_KABINY - 1},
            lambda zm, k0, k1, strana: ('karoserie', 'lak', 'lak'),
            'kabina',
        )

    def _cela(self):
        """Svislé čelo vpředu a vzadu (konec vany): nárazník, pod ním černý spodek."""
        indexy = list(range(BODU_REZU)) if self.plna else REZ_LEHKA
        for z, smer, naraznik in ((self.stanice[-1], 1, 'naraznik-p'), (self.stanice[0], -1, 'naraznik-z')):
            rez = self.vana.rez(z)
            n = Vector((0, 0, smer))
            for j in range(len(indexy) - 1):
                k0, k1 = indexy[j], indexy[j + 1]
                if k1 <= PODVOZEK:
                    kus, skupina = self.kusy['detail'], 'cerna'
                elif k1 <= 9:
                    kus, skupina = self.kusy[naraznik], 'lak'
                else:
                    kus, skupina = self.kusy['karoserie'], 'lak'
                (x0, y0), (x1, y1) = rez[k0], rez[k1]
                ctyri = [(-x0, y0, z), (x0, y0, z), (x1, y1, z), (-x1, y1, z)]
                idx = [kus.vrchol(p, n, skupina, klic=('celo', smer, p)) for p in ctyri]
                if smer > 0:
                    kus.trojuhelnik(idx[0], idx[1], idx[2])
                    kus.trojuhelnik(idx[0], idx[2], idx[3])
                else:
                    kus.trojuhelnik(idx[0], idx[2], idx[1])
                    kus.trojuhelnik(idx[0], idx[3], idx[2])

    def pocty(self):
        return {dil: kus.pocet() for dil, kus in self.kusy.items()}


# ------------------------------------------------------------------------------------- Blender ---


def objekt(kus, nazev, barvy=None):
    """Síť dílu jako objekt Blenderu: vlastní normály a skupina v souřadnicích textury.

    Exportér glTF obrací souřadnici v (v_glTF = 1 − v_Blender), proto se ukládá v = 1.
    """
    data = bpy.data.meshes.new(nazev)
    data.from_pydata([B(*p) for p in kus.body], [], [list(t) for t in kus.troj])
    data.validate(clean_customdata=False)
    for poly in data.polygons:
        poly.use_smooth = True
    data.normals_split_custom_set_from_vertices([B(*n) for n in kus.normaly])
    uv = data.uv_layers.new(name='skupina')
    for poly in data.polygons:
        for smycka in poly.loop_indices:
            v = data.loops[smycka].vertex_index
            uv.data[smycka].uv = (kus.skupiny[v], 1.0)
    obj = bpy.data.objects.new(nazev, data)
    bpy.context.scene.collection.objects.link(obj)
    if barvy:
        for skupina in SKUPINY:
            data.materials.append(material_nahledu(nazev + '-' + skupina, barvy[skupina], skupina))
        for poly in data.polygons:
            poly.material_index = kus.skupiny[data.loops[poly.loop_start].vertex_index]
    return obj


def material_nahledu(nazev, rgb, skupina='lak'):
    mat = bpy.data.materials.new(nazev)
    mat.diffuse_color = (*rgb, 1.0)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
    drsnost = {'lak': 0.25, 'sklo': 0.08, 'chrom': 0.2, 'disk': 0.35, 'stribro': 0.3}.get(skupina, 0.7)
    bsdf.inputs['Roughness'].default_value = drsnost
    if skupina in ('chrom', 'disk', 'stribro'):
        bsdf.inputs['Metallic'].default_value = 0.8
    if skupina == 'lak':
        bsdf.inputs['Coat Weight'].default_value = 0.6
    return mat


def lin(hex_barva):
    """Barva sRGB 0xRRGGBB → lineární RGB jako lin() ve hře."""
    out = []
    for i in (16, 8, 0):
        c = ((hex_barva >> i) & 255) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


# Barvy skupin pro náhledy (stejné jako CAR_SLOT_COLORS ve hře, lak je barva auta).
BARVY = {
    'lak': lin(0x8F1D1D),
    'sklo': lin(0x2A3947),
    'cerna': lin(0x1B1D20),
    'chrom': lin(0x8D949B),
    'stribro': lin(0xA7ADB3),
    'svetlo': (1.0, 0.93, 0.72),
    'koncove': (0.95, 0.06, 0.05),
    'couvaci': (1.0, 1.0, 1.0),
    'smerovka': (1.0, 0.38, 0.01),
    'znacka': lin(0xD8D8D0),
    'pneu': lin(0x17181A),
    'disk': lin(0xB0B5BA),
    'disk-tmavy': lin(0x3A3D40),
    'reflektor': (0.23, 0.26, 0.28),
    'mlhovka': lin(0xC8CCD0),
    'taxi': lin(0xF2C230),
    'modra': lin(0x1E56B3),
    'zluta': lin(0xD8D820),
}
# Laky ukázkových aut v náhledech.
LAKY = {
    'hatch': 0x8F1D1D,
    'sedan': 0x1F3A5F,
    'kombi': 0x3D6B4F,
    'suv': 0x9DA3A8,
    'van': 0xF2F2EF,
    'sport': 0xC8922E,
    'pickup': 0x2B2E33,
    'taxi': 0xE0B020,
    'policie': 0xDFE3E6,
}


def sestav(nazev, uroven):
    return Auto(nazev, uroven)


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


ROZESTUP = 2.8


def ukazkova_auta():
    """Řada aut pro náhledy: všechny typy, taxi a policie vedle sebe podél osy x, přídí k +z hry."""
    rada = [(n, n) for n in TYPY_AUT] + [('taxi', 'sedan'), ('policie', 'kombi')]
    objekty = []
    for i, (jmeno, typ) in enumerate(rada):
        auto = sestav(typ, 'plna')
        barvy = dict(BARVY, lak=lin(LAKY[jmeno]))
        x = (i - (len(rada) - 1) / 2) * ROZESTUP
        for dil, kus in auto.kusy.items():
            if dil in ('smerovky', 'kolo') or not kus.troj:
                continue
            obj = objekt(kus, '%s-%s' % (jmeno, dil), barvy)
            obj.location = B(x, 0, 0)
            objekty.append(obj)
    return objekty


def priprav_scenu():
    scena = bpy.context.scene
    zem = bpy.data.meshes.new('zem')
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=30)
    bm.to_mesh(zem)
    bm.free()
    zem.materials.append(material_nahledu('dlazba', (0.32, 0.31, 0.29), 'cerna'))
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
    pozadi.inputs['Strength'].default_value = 0.8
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
    kamera.data.lens = 50
    # Auta stojí v řadě podél osy x hry, přídí k +z hry.
    pohledy = {
        '1-rada-zepredu': ((-9.0, 3.2, 16.0), (0.0, 0.6, 0.0), 1600, 700),
        '2-rada-zezadu': ((9.0, 3.2, -16.0), (0.0, 0.6, 0.0), 1600, 700),
        '3-rada-shora': ((0.0, 22.0, 9.0), (0.0, 0.0, 0.0), 1600, 900),
    }
    for i, jmeno in enumerate([n for n in TYPY_AUT] + ['taxi', 'policie']):
        x = (i - 4) * ROZESTUP
        pohledy['4-%d-%s' % (i, jmeno)] = ((x + 3.6, 1.5, 5.6), (x, 0.7, 0.2), 1200, 800)
        pohledy['5-%d-%s-zadek' % (i, jmeno)] = ((x - 3.6, 1.7, -5.6), (x, 0.7, -0.2), 1200, 800)
        pohledy['6-%d-%s-bok' % (i, jmeno)] = ((x + 7.5, 1.0, 0.0), (x, 0.75, 0.0), 1200, 600)
    for nazev, (poloha, cil, sirka, vyska) in pohledy.items():
        if vybrane and not any(nazev.startswith(v) for v in vybrane):
            continue
        scena.render.resolution_x = sirka
        scena.render.resolution_y = vyska
        kamera.location = B(*poloha)
        smer = B(*cil) - B(*poloha)
        kamera.rotation_euler = smer.to_track_quat('-Z', 'Y').to_euler()
        scena.render.filepath = os.path.join(slozka, nazev + '.jpg')
        bpy.ops.render.render(write_still=True)


def argumenty():
    argv = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else sys.argv[1:]
    parser = argparse.ArgumentParser(description='Auta z Blenderu pro hru Grand Tour Pilsen.')
    parser.add_argument('--glb', help='cesta k výstupnímu GLB')
    parser.add_argument('--blend', help='uložit scénu Blenderu')
    parser.add_argument('--nahledy', help='složka pro náhledy')
    parser.add_argument('--pohledy', help='jen vybrané náhledy (začátky jmen oddělené čárkou)')
    parser.add_argument('--vzorky', type=int, default=48, help='vzorky na pixel při vykreslení náhledů')
    return parser.parse_args(argv)


def site():
    """Všechny sítě GLB: (jméno, kus)."""
    vysledek = []
    for nazev in TYPY_AUT:
        for uroven in UROVNE:
            auto = sestav(nazev, uroven)
            for dil in DILY:
                vysledek.append(('%s-%s-%s' % (nazev, uroven, dil), auto.kusy[dil]))
    return vysledek


def main():
    volby = argumenty()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    objekty = []
    if volby.glb:
        for jmeno, kus in site():
            objekty.append(objekt(kus, jmeno))
            print('%-24s %5d trojúhelníků' % (jmeno, kus.pocet()))
        uloz_glb(objekty, volby.glb)
        print('GLB uložen:', volby.glb)
        for obj in objekty:
            obj.hide_render = True
            obj.hide_set(True)
    if volby.nahledy or volby.blend:
        ukazkova_auta()
    if volby.nahledy:
        vybrane = volby.pohledy.split(',') if volby.pohledy else None
        vykresli_nahledy(volby.nahledy, vybrane, volby.vzorky)
    if volby.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(volby.blend))
        print('Scéna uložena:', volby.blend)


if __name__ == '__main__':
    main()
