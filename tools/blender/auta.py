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
Okna a sloupky jsou části kabiny. Světla, maska, značky, spáry a kliky jsou nálepky: obrys z pohledu
zepředu, zezadu, z boku nebo shora se promítne na karoserii a odsadí o několik milimetrů ven.

Každé auto je v GLB jedna síť typ-uroven (úrovně plna a lehka) a jedno kolo typ-uroven-kolo. Vrchol nese
v souřadnicích textury dvě celá čísla: u = barevná skupina (SKUPINY), v = díl (DILY). Barvy, drsnost,
svícení a rozsahy dílů pro poškození dopočítá hra (src/entities/car-model.js). Doplňky taxi a policie jsou
sítě taxi-uroven a policie-uroven.
"""

import argparse
import math
import os
import sys

# bpy musí být první: modul z PyPI teprve při načtení zpřístupní bmesh a mathutils.
import bpy  # isort: skip
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree

# Společný kanonický zápis GLB leží vedle skriptu; Blender při --python složku skriptu do cesty nepřidá.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_kanon import prepis_kanonicky  # noqa: E402

# Barevné skupiny ve stejném pořadí jako CAR_SLOTS v src/entities/car-model.js.
SKUPINY = [
    'lak',
    'sklo',
    'cerna',  # plast, pryž, spáry, podběhy a podvozek
    'chrom',
    'stribro',  # střešní ližiny a kryt pod nárazníkem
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
    'modra',  # pruh policie a pruh značky
    'zluta',  # pruh policie
]
SKUPINA = {nazev: i for i, nazev in enumerate(SKUPINY)}

TYPY_AUT = ['hatch', 'sedan', 'kombi', 'suv', 'van', 'sport', 'pickup']
UROVNE = ['plna', 'lehka']
# Díly auta ve stejném pořadí jako CAR_PARTS ve hře. Lakované tělo je prvních šest dílů a víko kufru se
# zrcátky (E141), díly s výbavou nesou nálepky, které při utržení odpadnou s dílem. Směrovky kreslí hra zvlášť.
DILY = [
    'karoserie',
    'kapota',
    'dvere-l',
    'dvere-p',
    'naraznik-p',
    'naraznik-z',
    'kapota-vybava',
    'dvere-l-vybava',
    'dvere-p-vybava',
    'naraznik-p-vybava',
    'naraznik-z-vybava',
    'detail',
    'smerovky',
    # E141: další odnímatelné díly na konci seznamu, aby se číslování starších dílů nezměnilo.
    'vika',
    'zrcatko-l',
    'zrcatko-p',
    'vika-vybava',
    'zrcatko-l-vybava',
    'zrcatko-p-vybava',
]
DIL = {nazev: i for i, nazev in enumerate(DILY)}
# Doplňky: taxi stojí na sedanu, policie na kombi.
DOPLNKY = {'taxi': 'sedan', 'policie': 'kombi'}
# Výšky typů ve hře (CAR_TYPES.h), podle nich hra staví majáky policie.
VYSKA_HRY = {'sedan': 1.42, 'kombi': 1.48}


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
#   zad: výška zadní hrany víka, linie: výška prolisu boku, vyduti: o kolik prolis vystupuje,
#   rameno: poloměr ramene, disk: vzor disku, maska: tvar masky chladiče, svetla: tvar světlometů,
#   koncova: tvar zadních světel.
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
        koncova='fabia',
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
        koncova='siroka',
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
        koncova='vika',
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
        koncova='vika',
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
        koncova='sloup',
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
        koncova='siroka',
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
        koncova='sloup',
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
REZ_PLNA = [0, 1, 2, 3, 5, 7, 9, 10, 11, 13]
REZ_LEHKA = [0, 2, 3, 7, 9, 11, 13]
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
#   0 pata na rameni, 1 spodní hrana okna, 2 bok okna, 3 horní hrana okna, 4 začátek zaoblení střechy,
#   5 zaoblení, 6 kraj střechy, 7 střed střechy. Mezi body 1 a 3 je boční okno, mezi body 6 a 7
#   vpředu čelní a vzadu zadní sklo, mezi body 3 a 6 sloupek.
BODU_KABINY = 8
KABINA_PLNA = list(range(BODU_KABINY))
KABINA_LEHKA = [0, 1, 3, 6, 7]


class Kabina:
    def __init__(self, t, vana):
        self.t, self.vana = t, vana
        kab, h, pas = t.kabina, t.vyska, t.pas
        mid = (kab['strecha_p'] + kab['strecha_z']) / 2
        # Výška středu střechy: nejvýš h, aby auto nepřesáhlo výšku typu.
        self.horni = krivka(
            [
                (kab['zadni'], pas + 0.004),
                (lerp(kab['zadni'], kab['strecha_z'], 0.5), lerp(pas, h, 0.64)),
                (kab['strecha_z'], h - 0.03),
                (mid, h),
                (kab['strecha_p'], h - 0.03),
                (lerp(kab['predni'], kab['strecha_p'], 0.5), lerp(pas, h, 0.58)),
                (kab['predni'], pas + 0.004),
            ]
        )

    def rez(self, z):
        t = self.t
        # Pata kabiny leží na zaoblení ramene, o kousek pod jeho povrchem.
        xr, yr10 = self.vana.rez(z)[10]
        wb, yb = xr - 0.004, yr10 - 0.01
        ytop = max(self.horni(z), yb + 0.006)
        vyska = ytop - yb
        cr = 0.03 * min(1.0, vyska / 0.25)
        yr = ytop - cr
        vb = max(0.004, yr - yb)
        rr = min(0.06, 0.35 * vb)
        wr = wb * t.v['strecha']
        y1 = yb + min(0.022, 0.2 * vb)
        y3 = yr - rr - min(0.045, 0.15 * vb)
        hrana = yr - rr

        def x_boku(y):
            f = (y - yb) / max(1e-6, hrana - yb)
            return lerp(wb, wr, f) + 0.01 * math.sin(math.pi * f) * min(1.0, vb / 0.3)

        y2 = lerp(y1, y3, 0.5)
        k45 = 1 - math.sqrt(0.5)
        return [
            (wb, yb),
            (x_boku(y1), y1),
            (x_boku(y2), y2),
            (x_boku(y3), y3),
            (wr, hrana),
            (wr - rr * k45, yr - rr * k45),
            (wr - rr, yr),
            (0.0, ytop),
        ]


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

    def ven(self, a, b, c):
        """Trojúhelník otočený lícem ve směru normál jeho vrcholů."""
        pa, pb, pc = (Vector(self.body[i]) for i in (a, b, c))
        n = Vector(self.normaly[a]) + Vector(self.normaly[b]) + Vector(self.normaly[c])
        if (pb - pa).cross(pc - pa).dot(n) < 0:
            b, c = c, b
        self.trojuhelnik(a, b, c)

    def mnohouhelnik(self, body, n, skupina, ven=None):
        """Rovinný konvexní mnohoúhelník (vějíř) s jednou normálou; ven = směr, kam má mířit líc."""
        n = Vector(n).normalized()
        a, b, c = (Vector(p) for p in body[:3])
        if (b - a).cross(c - a).dot(ven if ven is not None else n) < 0:
            body = body[::-1]
        indexy = [self.vrchol(p, n, skupina) for p in body]
        for i in range(1, len(indexy) - 1):
            self.trojuhelnik(indexy[0], indexy[i], indexy[i + 1])

    def kvadr(self, stred, rozmery, skupina, zuzeni=1.0, hladky=False, bez=()):
        """Kvádr se středem stred a rozměry (x, y, z); zuzeni zmenší horní podstavu.

        hladky: normály rohů míří od středu (oblý vzhled). bez: vynechané stěny ('dole', 'nahore').
        """
        cx, cy, cz = stred
        hx, hy, hz = (r / 2 for r in rozmery)
        dole = [(cx - hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz + hz), (cx - hx, cy - hy, cz + hz)]
        nahore = [(cx - hx * zuzeni, cy + hy, cz - hz * zuzeni), (cx + hx * zuzeni, cy + hy, cz - hz * zuzeni)]
        nahore += [(cx + hx * zuzeni, cy + hy, cz + hz * zuzeni), (cx - hx * zuzeni, cy + hy, cz + hz * zuzeni)]
        stred_v = Vector(stred)
        steny = []
        if 'dole' not in bez:
            steny.append(dole)
        if 'nahore' not in bez:
            steny.append(nahore[::-1])
        steny += [[dole[i], dole[(i + 1) % 4], nahore[(i + 1) % 4], nahore[i]] for i in range(4)]
        klic = ('kvadr', len(self.body))
        for stena in steny:
            a, b, c = (Vector(p) for p in stena[:3])
            n = (b - a).cross(c - a)
            teziste = sum((Vector(p) for p in stena), Vector()) / 4
            if n.dot(teziste - stred_v) < 0:
                n = -n
            if hladky:
                meritko = Vector((1 / max(hx, 1e-3), 1 / max(hy, 1e-3), 1 / max(hz, 1e-3)))
                body = []
                for p in stena:
                    d = Vector(p) - stred_v
                    body.append(self.vrchol(p, Vector((d.x * meritko.x, d.y * meritko.y, d.z * meritko.z)), skupina, klic=(klic, p)))
                self.ven(body[0], body[1], body[2])
                self.ven(body[0], body[2], body[3])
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


# -------------------------------------------------------------------------------------- nálepky ---


def barycentricke(p, a, b, c):
    v0, v1, v2 = b - a, c - a, p - a
    d00, d01, d11 = v0.dot(v0), v0.dot(v1), v1.dot(v1)
    d20, d21 = v2.dot(v0), v2.dot(v1)
    jmenovatel = d00 * d11 - d01 * d01
    if abs(jmenovatel) < 1e-18:
        return (1 / 3, 1 / 3, 1 / 3)
    v = (d11 * d20 - d01 * d21) / jmenovatel
    w = (d00 * d21 - d01 * d20) / jmenovatel
    return (1 - v - w, v, w)


def paprsek(pohled, a, b, strana):
    """Paprsek, kterým se bod obrysu (a, b) promítne na karoserii.

    predek a zadek: a = x, b = y; bok: a = z, b = y; shora: a = x, b = z. strana zrcadlí x.
    """
    if pohled == 'predek':
        return Vector((strana * a, b, 20.0)), Vector((0, 0, -1))
    if pohled == 'zadek':
        return Vector((strana * a, b, -20.0)), Vector((0, 0, 1))
    if pohled == 'bok':
        return Vector((strana * 20.0, b, a)), Vector((-strana, 0, 0))
    return Vector((strana * a, 20.0, b)), Vector((0, -1, 0))


class Povrch:
    """Hotová karoserie pro promítání nálepek (strom ohraničujících objemů z Blenderu)."""

    def __init__(self, kusy):
        self.body, self.normaly, self.troj = [], [], []
        for kus in kusy:
            o = len(self.body)
            self.body += [Vector(p) for p in kus.body]
            self.normaly += [Vector(n) for n in kus.normaly]
            self.troj += [(a + o, b + o, c + o) for a, b, c in kus.troj]
        self.strom = BVHTree.FromPolygons(self.body, self.troj, all_triangles=True)

    def zasah(self, start, smer):
        """Místo dopadu, normála trojúhelníku a hladká normála karoserie, nebo None."""
        poloha, normala, i, _ = self.strom.ray_cast(start, smer, 40.0)
        if poloha is None:
            return None
        a, b, c = self.troj[i]
        w = barycentricke(poloha, self.body[a], self.body[b], self.body[c])
        hladka = self.normaly[a] * w[0] + self.normaly[b] * w[1] + self.normaly[c] * w[2]
        if hladka.length < 1e-9:
            hladka = Vector(normala)
        hladka.normalize()
        plocha = Vector(normala).normalized()
        if plocha.dot(hladka) < 0:
            plocha = -plocha
        return poloha, plocha, hladka


def zaobleny(a0, b0, a1, b1, r=0.0, n_roh=2):
    """Obrys obdélníku (a0, b0)–(a1, b1) se zaoblenými rohy, proti směru hodin."""
    r = min(r, abs(a1 - a0) / 2, abs(b1 - b0) / 2)
    if r <= 0:
        return [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]
    body = []
    for ca, cb, zacatek in ((a1 - r, b0 + r, -90), (a1 - r, b1 - r, 0), (a0 + r, b1 - r, 90), (a0 + r, b0 + r, 180)):
        for i in range(n_roh + 1):
            u = math.radians(zacatek + 90 * i / n_roh)
            body.append((ca + r * math.cos(u), cb + r * math.sin(u)))
    return body


def kruh(ca, cb, r, n, ra=None):
    ra = r if ra is None else ra
    return [(ca + ra * math.cos(2 * math.pi * i / n), cb + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def trubka(kus, body, sirka, vyska, skupina):
    """Hranatá trubka (bez spodku) podél lomené čáry bodů (x, y, z), která vede podél osy z."""
    hx, hy = sirka / 2, vyska / 2
    steny = [((-hx, hy), (hx, hy), (0, 1, 0)), ((hx, hy), (hx, -hy), (1, 0, 0)), ((-hx, -hy), (-hx, hy), (-1, 0, 0))]
    for (a0, b0), (a1, b1), n in steny:
        rada = [(kus.vrchol((x + a0, y + b0, z), n, skupina), kus.vrchol((x + a1, y + b1, z), n, skupina)) for x, y, z in body]
        for (p, q), (r, s) in zip(rada, rada[1:]):
            kus.ven(p, q, s)
            kus.ven(p, s, r)
    for (x, y, z), smer in ((body[0], -1 if body[0][2] < body[-1][2] else 1), (body[-1], 1 if body[0][2] < body[-1][2] else -1)):
        celo = [(x - hx, y - hy, z), (x + hx, y - hy, z), (x + hx, y + hy, z), (x - hx, y + hy, z)]
        kus.mnohouhelnik(celo, (0, 0, smer), skupina)


# ------------------------------------------------------------------------------------------ kolo ---

# Disky: počet paprsků, šířka paprsku u náboje a u ráfku (m), barva paprsků a dna disku.
DISKY = {
    'pet': (5, 0.034, 0.05, 'disk', 'disk-tmavy'),
    'sest': (6, 0.03, 0.044, 'disk', 'disk-tmavy'),
    'deset': (10, 0.016, 0.022, 'disk', 'disk-tmavy'),
    'sedm': (7, 0.024, 0.036, 'disk', 'cerna'),
    'plech': (0, 0, 0, 'disk', 'disk'),
}


def kolo(t, plna):
    """Pneumatika s diskem. Střed v počátku, osa podél x, vnější strana míří k +x."""
    kus = Kus('kolo')
    R = t.kolo
    n = 14 if plna else 8
    paprsky, w_naboj, w_rafek, barva, dno = DISKY[t.v['disk']]

    def bod(x, r, i, posun=0.0):
        u = 2 * math.pi * (i + posun) / n
        return Vector((x, r * math.cos(u), r * math.sin(u)))

    def normala(nx, nr, i, posun=0.0):
        u = 2 * math.pi * (i + posun) / n
        return Vector((nx, nr * math.cos(u), nr * math.sin(u)))

    # Profil pneumatiky: (x, poloměr, normála x, normála do poloměru). Běhoun má v průměru poloměr kola:
    # vrcholy mnohoúhelníku leží o kousek vně, tětivy mezi nimi o kousek uvnitř.
    Rb = R / math.cos(math.pi / (2 * n))
    if plna:
        profil = [(-0.098, Rb, -0.45, 0.89), (0.098, Rb, 0.45, 0.89), (0.106, 0.8 * R, 1.0, 0.18), (0.094, 0.68 * R, 1.0, -0.1)]
    else:
        profil = [(-0.098, Rb, -0.4, 0.9), (0.098, Rb, 0.4, 0.9), (0.1, 0.68 * R, 1.0, 0.05)]
    kruhy = [[kus.vrchol(bod(x, r, i), normala(nx, nr, i), 'pneu') for i in range(n)] for x, r, nx, nr in profil]
    for a, b in zip(kruhy, kruhy[1:]):
        for i in range(n):
            j = (i + 1) % n
            kus.ven(a[i], b[i], b[j])
            kus.ven(a[i], b[j], a[j])
    # Vnitřní strana: kužel ke středu.
    stred = kus.vrchol((-0.07, 0, 0), (-1, 0, 0), 'pneu')
    vnitrni = [kus.vrchol(bod(*profil[0][:2], i), normala(-0.8, 0.6, i), 'pneu') for i in range(n)]
    for i in range(n):
        kus.ven(stred, vnitrni[(i + 1) % n], vnitrni[i])
    # Ráfek: lem od patky pneumatiky dovnitř a dno disku.
    x_dna = 0.062 if paprsky else 0.074
    if plna:
        lem = [kus.vrchol(bod(0.097, 0.665 * R, i), normala(0.9, 0.4, i), 'disk') for i in range(n)]
        hrana = [kus.vrchol(bod(0.084, 0.6 * R, i), normala(0.6, -0.8, i), 'disk') for i in range(n)]
        for i in range(n):
            j = (i + 1) % n
            kus.ven(lem[i], hrana[i], hrana[j])
            kus.ven(lem[i], hrana[j], lem[j])
        okraj = [kus.vrchol(bod(x_dna, 0.6 * R, i), (1, 0, 0), dno) for i in range(n)]
        polomer_dna = 0.6 * R
    else:
        okraj = [kus.vrchol(bod(x_dna, 0.68 * R, i), (1, 0, 0), dno if paprsky == 0 else 'disk') for i in range(n)]
        polomer_dna = 0.68 * R
    stred_dna = kus.vrchol((x_dna, 0, 0), (1, 0, 0), dno if plna else ('disk' if paprsky else dno))
    for i in range(n):
        kus.ven(stred_dna, okraj[i], okraj[(i + 1) % n])
    if not plna:
        return kus
    # Paprsky disku a středová krytka.
    x_paprsku = x_dna + 0.012
    for k in range(paprsky):
        u = 2 * math.pi * (k + 0.5) / paprsky
        smer = Vector((0, math.cos(u), math.sin(u)))
        bok = Vector((0, -math.sin(u), math.cos(u)))
        r0, r1 = 0.17 * R, polomer_dna - 0.004
        rohy = [
            Vector((x_paprsku, 0, 0)) + smer * r0 - bok * w_naboj / 2,
            Vector((x_paprsku, 0, 0)) + smer * r1 - bok * w_rafek / 2,
            Vector((x_paprsku, 0, 0)) + smer * r1 + bok * w_rafek / 2,
            Vector((x_paprsku, 0, 0)) + smer * r0 + bok * w_naboj / 2,
        ]
        kus.mnohouhelnik(rohy, (1, 0, 0), barva, ven=Vector((1, 0, 0)))
    r_krytky = (0.25 if paprsky == 0 else 0.19) * R
    krytka = [Vector((x_paprsku + 0.004, r_krytky * math.cos(2 * math.pi * i / 6), r_krytky * math.sin(2 * math.pi * i / 6))) for i in range(6)]
    kus.mnohouhelnik(krytka, (1, 0, 0), 'chrom', ven=Vector((1, 0, 0)))
    return kus


# ------------------------------------------------------------------------------------------ auto ---

# Obrysy světlometů v souřadnicích přídě: u = podíl poloviční šířky auta, v = 0 na horní hraně nárazníku,
# 1 na přední hraně kapoty. Kruhy jsou žárovky (u, v, poloměr v m), směrovka je obdélník (u0, v0, u1, v1).
SVETLOMETY = {
    'fabia': dict(
        obrys=[(0.36, 0.2), (0.5, 0.04), (0.74, 0.0), (0.9, 0.08), (0.97, 0.35), (0.95, 0.66), (0.84, 0.86), (0.66, 0.78), (0.48, 0.56), (0.37, 0.36)],
        zarovky=[(0.57, 0.3, 0.04), (0.76, 0.38, 0.036)],
        smerovka=(0.84, 0.58, 0.92, 0.74),
    ),
    'protahla': dict(
        obrys=[(0.42, 0.3), (0.55, 0.16), (0.75, 0.14), (0.9, 0.2), (0.95, 0.42), (0.9, 0.62), (0.72, 0.6), (0.52, 0.52), (0.43, 0.42)],
        zarovky=[(0.58, 0.36, 0.033), (0.75, 0.38, 0.033)],
        smerovka=(0.84, 0.26, 0.92, 0.44),
    ),
    'hranata': dict(
        obrys=[(0.5, 0.14), (0.7, 0.1), (0.9, 0.12), (0.94, 0.4), (0.92, 0.66), (0.7, 0.68), (0.5, 0.64), (0.47, 0.38)],
        zarovky=[(0.6, 0.4, 0.042), (0.79, 0.4, 0.042)],
        smerovka=(0.84, 0.16, 0.92, 0.32),
    ),
    'uzka': dict(
        obrys=[(0.48, 0.34), (0.7, 0.26), (0.9, 0.24), (0.95, 0.36), (0.9, 0.5), (0.7, 0.5), (0.5, 0.48)],
        zarovky=[(0.62, 0.39, 0.03), (0.76, 0.37, 0.03)],
        smerovka=(0.86, 0.3, 0.93, 0.42),
    ),
}

# Zadní světla v souřadnicích zádě: u jako vpředu, v = 0 na horní hraně zadního nárazníku, 1 na hraně víka.
# couvaci a smerovka jsou obdélníky (u0, v0, u1, v1) uvnitř světla.
KONCOVA = {
    'fabia': dict(
        obrys=[(0.56, 0.04), (0.94, 0.04), (0.99, 0.45), (0.97, 0.96), (0.72, 0.96), (0.58, 0.55)],
        couvaci=(0.64, 0.06, 0.76, 0.24),
        smerovka=(0.8, 0.06, 0.93, 0.26),
    ),
    'siroka': dict(
        obrys=[(0.5, 0.2), (0.88, 0.16), (0.95, 0.4), (0.93, 0.82), (0.62, 0.8), (0.5, 0.56)],
        couvaci=(0.54, 0.3, 0.64, 0.5),
        smerovka=(0.82, 0.24, 0.91, 0.44),
    ),
    'vika': dict(
        obrys=[(0.6, 0.08), (0.95, 0.06), (0.99, 0.5), (0.97, 0.96), (0.74, 0.94), (0.6, 0.5)],
        couvaci=(0.66, 0.2, 0.76, 0.38),
        smerovka=(0.8, 0.18, 0.9, 0.36),
    ),
    'sloup': dict(
        obrys=[(0.8, 0.06), (0.95, 0.06), (0.96, 0.5), (0.95, 0.94), (0.8, 0.94)],
        couvaci=(0.83, 0.1, 0.92, 0.3),
        smerovka=(0.83, 0.62, 0.92, 0.86),
    ),
}

# Podíl zadního svahu kabiny (od paty), který je ještě lakovaný: spodní část pátých dveří.
ZADNI_PANEL = {'hatch': 0.3, 'kombi': 0.25, 'suv': 0.3, 'van': 0.45, 'pickup': 0.35, 'sedan': 0.0, 'sport': 0.0}

# Konec bočního okna vzadu (z) podle typu.
OKNO_VZADU = {
    'hatch': lambda k, a: k['strecha_z'] + 0.12,
    'sedan': lambda k, a: k['strecha_z'] + 0.1,
    'kombi': lambda k, a: k['strecha_z'] + 0.05,
    'suv': lambda k, a: k['strecha_z'] + 0.08,
    'van': lambda k, a: a.sloupek,
    'sport': lambda k, a: k['strecha_z'] + 0.18,
    'pickup': lambda k, a: k['zadni'] + 0.1,
}


class Auto:
    """Všechny sítě jednoho typu v jedné úrovni podrobnosti."""

    def __init__(self, nazev, uroven):
        self.t = t = Typ(nazev)
        self.nazev = nazev
        self.plna = uroven == 'plna'
        self.uroven = uroven
        self.vana = Vana(t)
        self.kabina = Kabina(t, self.vana)
        self.kusy = {dil: Kus(dil) for dil in DILY}
        self.odsazeni = 0.004 if self.plna else 0.01
        self.odsazeni2 = 0.008 if self.plna else 0.018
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
        # Boční okna a sloupek B.
        self.okno = (OKNO_VZADU[nazev](kab, self), kab['predni'])
        self.sloupek_b = None if nazev in JEDNY_DVERE else (self.sloupek - 0.032, self.sloupek + 0.032)
        self.zadni_sklo = lerp(kab['zadni'], kab['strecha_z'], ZADNI_PANEL[nazev])
        # Výšky přídě a zádě pro nálepky.
        v = t.v
        self.W = t.polosirka + v['vyduti']
        self.y_dno_p = self.vana.prah(t.predek)
        self.y_celo_p = t.pas + v['celo_p']
        self.y_kapota_p = t.pas + v['kapota_p']
        self.y_dno_z = self.vana.prah(t.zadek)
        self.y_celo_z = t.pas + v['celo_z']
        self.y_zad = t.pas + (v['zad'] if nazev in ('sedan', 'sport', 'pickup') else 0.0)
        self._vana()
        self._kabina()
        self._cela()
        self.povrch = Povrch([kus for kus in self.kusy.values() if kus.troj])
        self._svetla()
        self._maska()
        self._znacky()
        self._zrcatka()
        self._spary()
        self._vybava_typu()
        self._kryty()
        self.kolo = kolo(t, self.plna)

    # ---------------------------------------------------------------------------- plochy karoserie

    def _stanice_vany(self):
        t, v = self.t, self.t.v
        fz, rz = t.predek, t.zadek
        z = set()
        n_roh = 4 if self.plna else 3
        for roh, konec, smer in ((v['roh_p'], fz, -1), (v['roh_z'], rz, 1)):
            for i in range(n_roh):
                z.add(konec + smer * roh * (1 - math.cos(math.pi / 2 * i / (n_roh - 1))))
        n_obl = 7 if self.plna else 5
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
        return zahust(z, 0.42 if self.plna else 0.75)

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
            # Víko kufru (u hatchbacku, kombi, SUV a dodávky horní hrana pátých dveří). Korba pickupu víko nemá.
            if k0 >= 11 and self.naraznik_z < zm < kab['zadni'] and t.nazev != 'pickup':
                return ('vika', 'lak', 'lak')
            if k1 <= 10 and self.sloupek < zm < self.dvere_p:
                return ('dvere-p' if strana > 0 else 'dvere-l', 'lak', 'lak')
            return ('karoserie', 'lak', 'lak')

        indexy = REZ_PLNA if self.plna else REZ_LEHKA
        obalka(self.kusy, self.vana, stanice, indexy, {0, BODU_REZU - 1}, prirad, 'vana')

    def v_okne(self, z):
        return self.okno[0] < z < self.okno[1]

    def v_sloupku(self, z):
        return self.sloupek_b is not None and self.sloupek_b[0] < z < self.sloupek_b[1]

    def _kabina(self):
        t = self.t
        kab = t.kabina
        z = {kab['predni'], kab['strecha_p'], kab['strecha_z'], kab['zadni'], self.okno[0], self.zadni_sklo}
        if self.sloupek_b and self.okno[0] < self.sloupek < self.okno[1]:
            z |= set(self.sloupek_b)
        n = 3 if self.plna else 2
        for i in range(1, n):
            z.add(lerp(kab['predni'], kab['strecha_p'], i / n))
            z.add(lerp(kab['zadni'], kab['strecha_z'], i / n))
        z = {h for h in z if kab['zadni'] <= h <= kab['predni']}
        stanice = zahust(z, 0.42 if self.plna else 0.8)

        def prirad(zm, k0, k1, strana):
            if self.v_okne(zm) and k1 <= 3:
                if self.v_sloupku(zm):
                    return ('detail', 'cerna', 'sloupek')
                if k0 >= 1:
                    return ('detail', 'sklo', 'okno')
                return ('detail', 'cerna', 'tesneni')
            if k0 >= 6 and zm > kab['strecha_p']:
                return ('detail', 'sklo', 'celni-sklo')
            if k0 >= 6 and self.zadni_sklo < zm < kab['strecha_z']:
                return ('detail', 'sklo', 'zadni-sklo')
            if k0 >= 6 and zm < self.zadni_sklo and t.nazev != 'pickup':
                return ('vika', 'lak', 'lak')
            return ('karoserie', 'lak', 'lak')

        indexy = KABINA_PLNA if self.plna else KABINA_LEHKA
        obalka(self.kusy, self.kabina, stanice, indexy, {BODU_KABINY - 1}, prirad, 'kabina')

    def _cela(self):
        """Svislé čelo vpředu a vzadu (konec vany): nárazník, pod ním černý spodek."""
        indexy = REZ_PLNA if self.plna else REZ_LEHKA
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

    # ------------------------------------------------------------------------------------ nálepky

    def _zasah(self, pohled, a, b, strana):
        """Zásah karoserie; zásah hluboko za čelem nebo bokem (paprsek jen olízl jinou část) neplatí."""
        zasah = self.povrch.zasah(*paprsek(pohled, a, b, strana))
        if zasah is None:
            return None
        p = zasah[0]
        if pohled == 'predek' and p.z < self.t.predek - 0.55:
            return None
        if pohled == 'zadek' and p.z > self.t.zadek + 0.4:
            return None
        if pohled == 'bok' and abs(p.x) < self.W - 0.3:
            return None
        return zasah

    def _bod(self, kus, skupina, pohled, a, b, strana, odsazeni):
        zasah = self._zasah(pohled, a, b, strana)
        if zasah is None:
            return None
        poloha, plocha, hladka = zasah
        return kus.vrchol(poloha + plocha * odsazeni, hladka, skupina)

    def _bod_k(self, kus, skupina, pohled, a, b, ca, cb, strana, odsazeni):
        """Jako _bod, ale bod, který karoserii mine, se posune k (ca, cb), až ji zasáhne."""
        i = self._bod(kus, skupina, pohled, a, b, strana, odsazeni)
        if i is not None:
            return i
        dobre, spatne = 0.0, 1.0
        for _ in range(10):
            f = (dobre + spatne) / 2
            if self._zasah(pohled, ca + (a - ca) * f, cb + (b - cb) * f, strana) is None:
                spatne = f
            else:
                dobre = f
        if dobre <= 0.0:
            return None
        return self._bod(kus, skupina, pohled, ca + (a - ca) * dobre, cb + (b - cb) * dobre, strana, odsazeni)

    def _ctyrka(self, kus, a, b, c, d):
        if None in (a, b, c, d):
            return
        kus.ven(a, b, c)
        kus.ven(a, c, d)

    def _kus(self, dil, strana):
        if callable(dil):
            dil = dil(strana)
        return self.kusy[dil]

    def nalepka(self, dil, skupina, pohled, obrys, krouzky=1, odsazeni=None, strany=(1, -1)):
        """Plocha z obrysu (hvězdicový mnohoúhelník) promítnutá na karoserii, vějíř od těžiště."""
        odsazeni = self.odsazeni if odsazeni is None else odsazeni
        ca = sum(a for a, _ in obrys) / len(obrys)
        cb = sum(b for _, b in obrys) / len(obrys)
        n = len(obrys)
        for strana in strany:
            kus = self._kus(dil, strana)
            kruhy = [[self._bod(kus, skupina, pohled, ca, cb, strana, odsazeni)]]
            for k in range(1, krouzky + 1):
                f = k / krouzky
                kruhy.append(
                    [self._bod_k(kus, skupina, pohled, ca + (a - ca) * f, cb + (b - cb) * f, ca, cb, strana, odsazeni) for a, b in obrys]
                )
            for i in range(n):
                j = (i + 1) % n
                a, b, c = kruhy[0][0], kruhy[1][i], kruhy[1][j]
                if None not in (a, b, c):
                    kus.ven(a, b, c)
                for k in range(1, krouzky):
                    self._ctyrka(kus, kruhy[k][i], kruhy[k + 1][i], kruhy[k + 1][j], kruhy[k][j])

    def pruh(self, dil, skupina, pohled, cara, sirka, odsazeni=None, strany=(1, -1), uzavrena=False, radky=1):
        """Pruh dané šířky podél lomené čáry, promítnutý na karoserii; široký pruh má víc řad bodů."""
        odsazeni = self.odsazeni if odsazeni is None else odsazeni
        n = len(cara)
        for strana in strany:
            kus = self._kus(dil, strana)
            rady = [[] for _ in range(radky + 1)]
            for i, (a, b) in enumerate(cara):
                p0 = cara[i - 1] if (i > 0 or uzavrena) else cara[i]
                p1 = cara[(i + 1) % n] if (i < n - 1 or uzavrena) else cara[i]
                ta, tb = p1[0] - p0[0], p1[1] - p0[1]
                d = math.hypot(ta, tb) or 1.0
                na, nb = -tb / d * sirka, ta / d * sirka
                for r in range(radky + 1):
                    f = 0.5 - r / radky
                    rady[r].append(self._bod(kus, skupina, pohled, a + na * f, b + nb * f, strana, odsazeni))
            for r in range(radky):
                for i in range(n if uzavrena else n - 1):
                    j = (i + 1) % n
                    self._ctyrka(kus, rady[r][i], rady[r][j], rady[r + 1][j], rady[r + 1][i])

    # Souřadnice nálepek na přídi a zádi (u = podíl poloviční šířky).
    def fp(self, u, v):
        return (u * self.W, lerp(self.y_celo_p, self.y_kapota_p, v))

    def fn(self, u, f):
        return (u * self.W, lerp(self.y_dno_p, self.y_celo_p, f))

    def zp(self, u, v):
        return (u * self.W, lerp(self.y_celo_z, self.y_zad, v))

    def zn(self, u, f):
        return (u * self.W, lerp(self.y_dno_z, self.y_celo_z, f))

    def obdelnik(self, prevod, u0, v0, u1, v1, r=0.0):
        """Obrys obdélníku v souřadnicích přídě nebo zádě převedený na metry."""
        a0, b0 = prevod(u0, v0)
        a1, b1 = prevod(u1, v1)
        return zaobleny(min(a0, a1), min(b0, b1), max(a0, a1), max(b0, b1), r, 2 if self.plna else 1)

    def smerovky(self, strana):
        return 'smerovky'

    def _svetla(self):
        plna = self.plna
        s = SVETLOMETY[self.t.v['svetla']]
        obrys = [self.fp(u, v) for u, v in s['obrys']]
        if not plna:
            obrys = obrys[::2]
        self.nalepka('detail', 'reflektor', 'predek', obrys, krouzky=2 if plna else 1)
        for u, v, r in s['zarovky'] if plna else s['zarovky'][:1]:
            a, b = self.fp(u, v)
            self.nalepka('detail', 'svetlo', 'predek', kruh(a, b, r, 8 if plna else 5), odsazeni=self.odsazeni2)
        self.nalepka(self.smerovky, 'smerovka', 'predek', self.obdelnik(self.fp, *s['smerovka']), odsazeni=self.odsazeni2)
        k = KONCOVA[self.t.v['koncova']]
        obrys = [self.zp(u, v) for u, v in k['obrys']]
        self.nalepka('detail', 'koncove', 'zadek', obrys, krouzky=2 if plna else 1)
        self.nalepka('detail', 'couvaci', 'zadek', self.obdelnik(self.zp, *k['couvaci']), odsazeni=self.odsazeni2)
        self.nalepka(self.smerovky, 'smerovka', 'zadek', self.obdelnik(self.zp, *k['smerovka']), odsazeni=self.odsazeni2)

    def _maska(self):
        plna, maska = self.plna, self.t.v['maska']
        o2 = self.odsazeni2
        if maska == 'zebra':
            obrys = [self.fp(-0.36, 0.58), self.fp(-0.3, 0.1), self.fp(0.3, 0.1), self.fp(0.36, 0.58)]
            obrys = [obrys[0], obrys[1], self.fp(0, 0.06), obrys[2], obrys[3], self.fp(0, 0.62)]
            self.nalepka('detail', 'cerna', 'predek', obrys, krouzky=2 if plna else 1, strany=(1,))
            if plna:
                self.pruh('detail', 'chrom', 'predek', obrys, 0.016, odsazeni=o2, strany=(1,), uzavrena=True)
                for u in (-0.2, -0.1, 0.0, 0.1, 0.2):
                    self.pruh('detail', 'chrom', 'predek', [self.fp(u * 0.92, 0.16), self.fp(u, 0.52)], 0.012, odsazeni=o2, strany=(1,))
        elif maska in ('pricky', 'mriz'):
            u1, v0, v1 = (0.38, 0.1, 0.5) if maska == 'pricky' else (0.43, 0.02, 0.64)
            obrys = self.obdelnik(self.fp, -u1, v0, u1, v1, 0.03)
            self.nalepka('detail', 'cerna', 'predek', obrys, krouzky=2 if plna else 1, strany=(1,))
            if plna:
                self.pruh('detail', 'chrom', 'predek', obrys, 0.018 if maska == 'mriz' else 0.012, odsazeni=o2, strany=(1,), uzavrena=True)
                for v in ([0.24, 0.37] if maska == 'pricky' else [0.18, 0.33, 0.48]):
                    self.pruh('detail', 'chrom', 'predek', [self.fp(-u1 + 0.03, v), self.fp(0, v), self.fp(u1 - 0.03, v)], 0.014, odsazeni=o2, strany=(1,))
        else:
            self.nalepka('detail', 'cerna', 'predek', self.obdelnik(self.fp, -0.28, 0.05, 0.28, 0.2, 0.02), strany=(1,))
        # Spodní sání v nárazníku.
        sani = {'plast': (0.62, 0.06, 0.46), 'mriz': (0.55, 0.12, 0.42), 'zebra': (0.5, 0.1, 0.36)}.get(maska, (0.5, 0.1, 0.36))
        u1, f0, f1 = sani
        self.nalepka('naraznik-p-vybava', 'cerna', 'predek', self.obdelnik(self.fn, -u1, f0, u1, f1, 0.03), krouzky=2 if plna else 1, strany=(1,))
        if self.nazev in ('suv', 'pickup'):
            self.nalepka('naraznik-p-vybava', 'stribro', 'predek', self.obdelnik(self.fn, -0.36, 0.0, 0.36, 0.09), odsazeni=o2, strany=(1,))
        if plna and self.nazev in ('hatch', 'kombi', 'suv', 'pickup', 'sedan'):
            a, b = self.fn(0.6 if self.nazev != 'hatch' else 0.56, 0.26 if self.nazev != 'hatch' else 0.24)
            self.nalepka('naraznik-p-vybava', 'mlhovka', 'predek', kruh(a, b, 0.032, 8), odsazeni=o2)

    def _znacky(self):
        """SPZ vpředu a vzadu s modrým pruhem EU vlevo."""
        o2 = self.odsazeni2
        konce = [('predek', 'naraznik-p-vybava', self.fn(0, 0.64)[1])]
        if self.nazev == 'hatch':
            konce.append(('zadek', 'detail', self.zp(0, 0.5)[1]))
        else:
            konce.append(('zadek', 'naraznik-z-vybava', self.zn(0, 0.62)[1]))
        for pohled, dil, y in konce:
            self.nalepka(dil, 'znacka', pohled, zaobleny(-0.26, y - 0.055, 0.26, y + 0.055), strany=(1,))
            if self.plna:
                # Pruh EU je vlevo z pohledu zepředu i zezadu: vpředu u −x auta, vzadu u +x.
                x0 = -0.258 if pohled == 'predek' else 0.222
                self.nalepka(dil, 'modra', pohled, zaobleny(x0, y - 0.05, x0 + 0.036, y + 0.05), odsazeni=o2, strany=(1,))
        if self.nazev in ('suv', 'pickup', 'van', 'sport'):
            # Spodní černý díl zadního nárazníku (u sporťáku difuzor s koncovkami výfuku).
            self.nalepka('naraznik-z-vybava', 'cerna', 'zadek', self.obdelnik(self.zn, -0.86, 0.02, 0.86, 0.3, 0.03), strany=(1,))
            if self.nazev == 'sport' and self.plna:
                for x in (-0.45, 0.45):
                    a, b = self.zn(x, 0.14)
                    self.nalepka('naraznik-z-vybava', 'chrom', 'zadek', kruh(a, b, 0.034, 8, 0.05), odsazeni=o2, strany=(1,))

    def _zrcatka(self):
        t, kab = self.t, self.t.kabina
        z = kab['predni'] - (0.2 if self.nazev != 'van' else 0.12)
        rez = self.kabina.rez(z)
        x_in = rez[1][0]
        y = t.pas + (0.065 if self.nazev != 'van' else 0.15)
        sirka, vyska, hloubka = (0.2, 0.24, 0.07) if self.nazev == 'van' else (0.17, 0.11, 0.085)
        for strana in (1, -1):
            # Levé zrcátko je na straně −x jako levé dveře (E141: odnímatelný díl).
            k = self.kusy['zrcatko-p' if strana > 0 else 'zrcatko-l']
            vybava = self.kusy['zrcatko-p-vybava' if strana > 0 else 'zrcatko-l-vybava']
            x = strana * (x_in + 0.045 + sirka / 2)
            k.kvadr((x, y, z), (sirka, vyska, hloubka), 'lak', zuzeni=0.88, hladky=self.plna, bez=('dole',) if not self.plna else ())
            if self.plna:
                vybava.kvadr((strana * (x_in + 0.025), y - 0.025, z + 0.008), (0.08, 0.04, 0.06), 'cerna')
                zz = z - hloubka / 2 - 0.002
                sklo = [(x - sirka * 0.42, y - vyska * 0.38, zz), (x + sirka * 0.42, y - vyska * 0.38, zz), (x + sirka * 0.38, y + vyska * 0.36, zz), (x - sirka * 0.38, y + vyska * 0.36, zz)]
                vybava.mnohouhelnik(sklo, (0, 0, -1), 'sklo', ven=Vector((0, 0, -1)))

    def y9(self, z):
        return self.vana.rez(z)[9][1]

    def y10(self, z):
        return self.vana.rez(z)[10][1]

    def _spary(self):
        """Spáry dveří, kapoty, víka a nárazníků, kliky a stěrače (jen plná úroveň)."""
        if not self.plna:
            return
        t, kab = self.t, self.t.kabina
        s = 0.007

        def dvere(strana):
            return 'dvere-p-vybava' if strana > 0 else 'dvere-l-vybava'

        def svisla(z, y0, y1, n=4):
            return [(z, lerp(y0, y1, i / (n - 1))) for i in range(n)]

        for z, dil in ((self.dvere_p, dvere), (self.sloupek, dvere), (self.dvere_konec, 'detail')):
            if z is None:
                continue
            self.pruh(dil, 'cerna', 'bok', svisla(z, self.vana.prah(z) + 0.012, self.y10(z) - 0.004), s)
        # Kliky dveří.
        kliky = [(self.sloupek + 0.16, dvere)]
        if self.dvere_konec is not None:
            kliky.append((self.dvere_konec + 0.16, 'detail'))
        for z, dil in kliky:
            y = self.y9(z) - 0.06
            self.nalepka(dil, 'cerna', 'bok', zaobleny(z - 0.065, y - 0.013, z + 0.065, y + 0.013, 0.01, 1))
        if self.nazev == 'van':
            z = self.sloupek - 1.05
            self.pruh('detail', 'cerna', 'bok', svisla(z, self.vana.prah(z) + 0.012, t.pas + 0.6, 5), s)
            y = self.y9(self.sloupek - 0.15) - 0.06
            self.nalepka('detail', 'cerna', 'bok', zaobleny(self.sloupek - 0.28, y - 0.013, self.sloupek - 0.15, y + 0.013, 0.01, 1))
            self.pruh('detail', 'cerna', 'zadek', [(0, self.y_celo_z + 0.02), (0, t.pas + 0.4), (0, t.vyska - 0.12)], s, strany=(1,))
        # Spáry nárazníků na boku.
        for z, dil in ((self.naraznik_p, 'naraznik-p-vybava'), (self.naraznik_z, 'naraznik-z-vybava')):
            self.pruh(dil, 'cerna', 'bok', svisla(z, self.vana.prah(z) + 0.012, self.y9(z) - 0.004, 3), s)
        # Kapota: přední hrana a boky podél ramen.
        okraj = lambda z: self.vana.rez(z)[11][0]  # noqa: E731
        zk = self.kapota_p
        xk = okraj(zk) - 0.004
        self.pruh('kapota-vybava', 'cerna', 'shora', [(-xk + 0.002, zk), (-xk / 2, zk), (0, zk), (xk / 2, zk), (xk - 0.002, zk)], s, strany=(1,))
        zs = [lerp(zk, kab['predni'] + 0.01, i / 3) for i in range(4)]
        self.pruh('kapota-vybava', 'cerna', 'shora', [(okraj(z) - 0.004, z) for z in zs], s)
        # Víko kufru nebo páté dveře.
        if self.nazev in ('sedan', 'sport'):
            zv = kab['zadni'] + 0.04
            xv = okraj(zv) - 0.03
            self.pruh('vika-vybava', 'cerna', 'shora', [(-xv, zv), (0, zv), (xv, zv)], s, strany=(1,))
            zs = [lerp(zv, t.zadek + 0.03, i / 3) for i in range(4)]
            self.pruh('vika-vybava', 'cerna', 'shora', [(okraj(z) - 0.03, z) for z in zs], s)
        else:
            y = self.y_celo_z + 0.014
            self.pruh('detail', 'cerna', 'zadek', [(-0.62 * self.W, y), (0, y), (0.62 * self.W, y)], s, strany=(1,))
        # Stěrače na čelním skle.
        zc = kab['predni'] - 0.05
        for x0 in (-0.56, 0.0):
            self.pruh('detail', 'cerna', 'shora', [(x0, zc), (x0 + 0.5, zc - 0.05)], 0.014, strany=(1,))

    def _vybava_typu(self):
        t, kab, plna = self.t, self.t.kabina, self.plna
        if self.nazev in ('kombi', 'suv'):
            # Střešní ližiny podél kraje střechy na nízkých patkách.
            z0, z1 = kab['strecha_z'] + 0.06, kab['strecha_p'] - 0.1
            n = 4 if plna else 2
            zs = [lerp(z0, z1, i / n) for i in range(n + 1)]
            d = self.kusy['detail']
            for strana in (1, -1):
                body = []
                for z in zs:
                    x, y = self.kabina.rez(z)[6]
                    body.append((strana * (x - 0.012), y + 0.034, z))
                trubka(d, body, 0.03, 0.022, 'stribro')
                if plna:
                    for (x, y, z) in (body[0], body[-1]):
                        d.kvadr((x, y - 0.024, z + (0.035 if z == z0 else -0.035)), (0.028, 0.034, 0.07), 'stribro', bez=('dole', 'nahore'))
        if self.nazev == 'sport':
            # Odtrhová hrana na víku kufru.
            z = t.zadek + 0.12
            y = self.vana.horni(z) + 0.012
            self.kusy['karoserie'].kvadr((0, y, z), (1.15, 0.028, 0.13), 'lak', zuzeni=0.92, bez=('dole',))
        if self.nazev == 'pickup':
            # Kryt korby a spára zadního čela.
            x = self.W - 0.1
            z0, z1 = t.zadek + 0.09, kab['zadni'] - 0.08
            self.nalepka('detail', 'cerna', 'shora', zaobleny(-x, z0, x, z1, 0.04, 2 if plna else 1), krouzky=2 if plna else 1, strany=(1,))
        if self.nazev in ('suv', 'pickup') and plna:
            # Černé lemy podběhů.
            for kz in (t.kolo_z, -t.kolo_z):
                y0 = self.vana.podlaha(kz) + 0.025
                u0 = math.asin(omez((y0 - t.kolo) / t.podbeh, -1, 1)) + 0.03
                r = t.podbeh + 0.028
                oblouk = [(kz + r * math.cos(u), t.kolo + r * math.sin(u)) for u in (u0 + (math.pi - 2 * u0) * i / 8 for i in range(9))]
                self.pruh('detail', 'cerna', 'bok', oblouk, 0.05)

    def _kryty(self):
        """Tmavé plochy uvnitř karoserie: ukážou se, když se díl při nehodě utrhne."""
        t, kab = self.t, self.t.kabina
        d = self.kusy['detail']
        fz, rz = t.predek, t.zadek
        # Pod kapotou.
        zk = self.kapota_p
        xk = min(self.vana.rez(zk)[11][0], self.vana.rez(kab['predni'])[11][0]) - 0.06
        yk = min(self.vana.horni(z) for z in (kab['predni'], zk, lerp(kab['predni'], zk, 0.5))) - 0.06
        d.mnohouhelnik([(-xk, yk, kab['predni']), (xk, yk, kab['predni']), (xk, yk, zk), (-xk, yk, zk)], (0, 1, 0), 'cerna')
        # Za nárazníky.
        for konec, z_celo, z_spara in ((1, fz - 0.12, self.naraznik_p), (-1, rz + 0.12, self.naraznik_z)):
            y0 = self.vana.podlaha(z_celo) + 0.02
            y1 = self.y9(z_celo) - 0.03
            x_celo = self.vana.sirka(z_celo) - 0.08
            d.mnohouhelnik([(-x_celo, y0, z_celo), (x_celo, y0, z_celo), (x_celo, y1, z_celo), (-x_celo, y1, z_celo)], (0, 0, konec), 'cerna')
            x_bok = self.vana.sirka(z_spara) - 0.08
            for strana in (1, -1):
                bok = [(strana * x_celo, y0, z_celo), (strana * x_bok, y0, z_spara), (strana * x_bok, y1, z_spara), (strana * x_celo, y1, z_celo)]
                d.mnohouhelnik(bok, (strana, 0, 0), 'cerna')
        # Za předními dveřmi.
        z0, z1 = self.sloupek + 0.02, self.dvere_p - 0.02
        x = min(self.vana.sirka(z0), self.vana.sirka(z1)) - 0.09
        y0 = max(self.vana.prah(z0), self.vana.prah(z1)) + 0.02
        y1 = min(self.y9(z0), self.y9(z1)) - 0.02
        for strana in (1, -1):
            d.mnohouhelnik([(strana * x, y0, z0), (strana * x, y0, z1), (strana * x, y1, z1), (strana * x, y1, z0)], (strana, 0, 0), 'cerna')

    def pocty(self):
        p = {dil: kus.pocet() for dil, kus in self.kusy.items()}
        p['kolo'] = self.kolo.pocet()
        return p

    def celkem(self):
        """Trojúhelníky auta se čtyřmi koly."""
        return sum(kus.pocet() for kus in self.kusy.values()) + 4 * self.kolo.pocet()


def doplnky(varianta, auto):
    """Střešní cedule a šachovnice taxi, rampa a pruhy policie. Vše v jednom kusu (detail)."""
    t, kab, plna = auto.t, auto.t.kabina, auto.plna
    kus = Kus(varianta)
    puvodni = auto.kusy['detail']
    auto.kusy['detail'] = kus
    h = VYSKA_HRY[t.nazev]
    zm = (kab['strecha_p'] + kab['strecha_z']) / 2
    strop = auto.kabina.rez(zm)[7][1]
    if varianta == 'taxi':
        kus.kvadr((0, strop + 0.016, zm), (0.55, 0.045, 0.25), 'cerna', bez=('dole',))
        kus.kvadr((0, strop + 0.038 + 0.08, zm), (0.53, 0.16, 0.22), 'taxi', zuzeni=0.84, bez=('dole',))
        if plna:
            for i in range(18):
                z = -1.0 + i * 0.105
                y = t.pas - 0.21 + (i % 2) * 0.046
                auto.nalepka('detail', 'cerna', 'bok', [(z, y), (z + 0.105, y), (z + 0.105, y + 0.046), (z, y + 0.046)])
        else:
            y = t.pas - 0.21 + 0.046
            auto.pruh('detail', 'cerna', 'bok', [(-1.0, y), (0.89, y)], 0.092, radky=2)
    else:
        kus.kvadr((0, h + 0.0475, zm), (t.sirka * 0.55, 0.105, 0.26), 'cerna', bez=('dole',))
        n = 6 if plna else 2
        for dole, vyska, skupina in ((-0.23, 0.125, 'modra'), (-0.1, 0.041, 'zluta')):
            y = t.pas + dole + vyska / 2
            cara = [(lerp(-1.52, 1.3, i / n), y) for i in range(n + 1)]
            auto.pruh('detail', skupina, 'bok', cara, vyska, radky=max(1, round(vyska / 0.03)) if plna else 2)
    auto.kusy['detail'] = puvodni
    return kus


# ------------------------------------------------------------------------------------- Blender ---


def objekt(dily, nazev, barvy=None):
    """Síť z dílů [(kus, číslo dílu)] jako objekt Blenderu: vlastní normály a skupina a díl v UV.

    Exportér glTF obrací souřadnici v (v_glTF = 1 − v_Blender), proto se ukládá v = 1 − číslo dílu.
    """
    body, normaly, skupiny, cisla, troj = [], [], [], [], []
    for kus, cislo in dily:
        o = len(body)
        body += kus.body
        normaly += kus.normaly
        skupiny += kus.skupiny
        cisla += [cislo] * len(kus.body)
        troj += [(a + o, b + o, c + o) for a, b, c in kus.troj]
    data = bpy.data.meshes.new(nazev)
    data.from_pydata([B(*p) for p in body], [], troj)
    data.validate(clean_customdata=False)
    for poly in data.polygons:
        poly.use_smooth = True
    data.normals_split_custom_set_from_vertices([B(*n) for n in normaly])
    uv = data.uv_layers.new(name='skupina_dil')
    for poly in data.polygons:
        for smycka in poly.loop_indices:
            v = data.loops[smycka].vertex_index
            uv.data[smycka].uv = (skupiny[v], 1 - cisla[v])
    obj = bpy.data.objects.new(nazev, data)
    bpy.context.scene.collection.objects.link(obj)
    if barvy:
        for skupina in SKUPINY:
            data.materials.append(material_nahledu(nazev + '-' + skupina, barvy[skupina], skupina))
        for poly in data.polygons:
            poly.material_index = skupiny[data.loops[poly.loop_start].vertex_index]
    return obj


def material_nahledu(nazev, rgb, skupina='lak'):
    mat = bpy.data.materials.new(nazev)
    mat.diffuse_color = (*rgb, 1.0)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
    drsnost = {'lak': 0.25, 'sklo': 0.06, 'chrom': 0.15, 'disk': 0.3, 'stribro': 0.3, 'reflektor': 0.2}.get(skupina, 0.7)
    bsdf.inputs['Roughness'].default_value = drsnost
    if skupina in ('chrom', 'disk', 'stribro', 'reflektor'):
        bsdf.inputs['Metallic'].default_value = 0.8
    if skupina == 'lak':
        bsdf.inputs['Coat Weight'].default_value = 0.6
    if skupina in ('svetlo', 'koncove', 'couvaci', 'smerovka'):
        bsdf.inputs['Emission Color'].default_value = (*rgb, 1.0)
        bsdf.inputs['Emission Strength'].default_value = 0.6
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
    prepis_kanonicky(cesta, cela_uv=True)


ROZESTUP = 2.8
RADA = [(n, n) for n in TYPY_AUT] + [('taxi', 'sedan'), ('policie', 'kombi')]


def ukazkova_auta(uroven='plna'):
    """Řada aut pro náhledy: všechny typy, taxi a policie vedle sebe podél osy x, přídí k +z hry."""
    objekty = []
    hotova = {}
    for i, (jmeno, typ) in enumerate(RADA):
        if typ not in hotova:
            hotova[typ] = Auto(typ, uroven)
        auto = hotova[typ]
        t = auto.t
        barvy = dict(BARVY, lak=lin(LAKY[jmeno]))
        x = (i - (len(RADA) - 1) / 2) * ROZESTUP
        dily = [(kus, DIL[d]) for d, kus in auto.kusy.items()]
        if jmeno in DOPLNKY:
            dily.append((doplnky(jmeno, auto), DIL['detail']))
        obj = objekt(dily, '%s-%s' % (jmeno, uroven), barvy)
        obj.location = B(x, 0, 0)
        objekty.append(obj)
        for k, (sx, sz) in enumerate(((1, 1), (-1, 1), (1, -1), (-1, -1))):
            kolo_obj = objekt([(auto.kolo, 0)], '%s-kolo-%d' % (jmeno, k), barvy)
            kolo_obj.location = B(x + sx * t.kolo_x, t.kolo, sz * t.kolo_z)
            if sx < 0:
                kolo_obj.rotation_euler = (0, 0, math.pi)
            objekty.append(kolo_obj)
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
    stred = (len(RADA) - 1) / 2
    for i, (jmeno, _) in enumerate(RADA):
        x = (i - stred) * ROZESTUP
        pohledy['4-%d-%s' % (i, jmeno)] = ((x + 3.6, 1.5, 5.6), (x, 0.7, 0.2), 1200, 800)
        pohledy['5-%d-%s-zadek' % (i, jmeno)] = ((x - 3.6, 1.7, -5.6), (x, 0.7, -0.2), 1200, 800)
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
    parser.add_argument('--uroven', default='plna', choices=UROVNE, help='úroveň aut v náhledech')
    return parser.parse_args(argv)


def site():
    """Všechny sítě GLB: (jméno, [(kus, číslo dílu)])."""
    vysledek = []
    for nazev in TYPY_AUT:
        for uroven in UROVNE:
            auto = Auto(nazev, uroven)
            vysledek.append(('%s-%s' % (nazev, uroven), [(kus, DIL[d]) for d, kus in auto.kusy.items()]))
            vysledek.append(('%s-%s-kolo' % (nazev, uroven), [(auto.kolo, 0)]))
            for varianta, zaklad in DOPLNKY.items():
                if zaklad == nazev:
                    vysledek.append(('%s-%s' % (varianta, uroven), [(doplnky(varianta, auto), DIL['detail'])]))
    return vysledek


def main():
    volby = argumenty()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    objekty = []
    if volby.glb:
        for jmeno, dily in site():
            objekty.append(objekt(dily, jmeno))
            print('%-24s %5d trojúhelníků' % (jmeno, sum(kus.pocet() for kus, _ in dily)))
        uloz_glb(objekty, volby.glb)
        print('GLB uložen:', volby.glb)
        for obj in objekty:
            obj.hide_render = True
            obj.hide_set(True)
    if volby.nahledy or volby.blend:
        ukazkova_auta(volby.uroven)
    if volby.nahledy:
        vybrane = volby.pohledy.split(',') if volby.pohledy else None
        vykresli_nahledy(volby.nahledy, vybrane, volby.vzorky)
    if volby.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(volby.blend))
        print('Scéna uložena:', volby.blend)


if __name__ == '__main__':
    main()
