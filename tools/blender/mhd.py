"""Vozy MHD hry: článková tramvaj (tři články), vůz Tatry, autobus a trolejbus (Blender 5.3).

Vlastní model projektu Grand Tour Pilsen (E139) podle plzeňských vozů: Škoda 40T, Tatra T3R.PLF, SOR NS 12
a trolejbus Škoda 26Tr. Barvy PMDP, bez log a názvů výrobců. Spuštění v Blenderu:
  blender --background --python tools/blender/mhd.py -- --glb public/models/mhd.glb
Spuštění s modulem bpy z PyPI (stejná verze 5.3.0):
  python3.13 tools/blender/mhd.py --glb public/models/mhd.glb
Volby --blend soubor.blend uloží scénu k prohlížení a --nahledy složka vykreslí náhledy.

Souřadnice: skript počítá v souřadnicích vozu ve hře (x do strany, y nahoru, z dopředu, metry, počátek na
zemi pod středem článku nebo vozu) a do Blenderu je převádí funkcí B(): X = x, Y = −z, Z = y. Exportér glTF
převádí Blender zpět, takže hra čte souřadnice bez otáčení. Dveře pro nástup jsou na straně −x.

Délky, šířky, výšky a polohy dveří, kol a cedulí drží hodnoty z src/game/tram-cabin.js
a src/entities/transit-models.js, podle nich hráč nastupuje, sedí a vystupuje.

Skříň vozu se skládá ze tří ploch:
  boky: rovné stěny z pásů laku, pásu oken s okny a otvorů pro dveře a kola,
  střecha: příčný profil od horní hrany boku po plochý vršek, protažený podél vozu,
  čela: řady půdorysných obrysů od spodku ke střeše (zaoblené rohy, vyklenutí, sklon čelního skla).
Světla, masky, stěrače a rámy na čele jsou nálepky: obrys z pohledu zepředu se ořízne podle trojúhelníků
čela a odsadí o několik milimetrů ven. Podvozky, kola, výbava střechy a zrcátka jsou samostatná tělesa.

Každý článek nebo vůz je v GLB síť vuz-uroven (úrovně plna a lehka), křídlo dveří síť kridlo-styl. Vrchol
nese v souřadnicích textury dvě celá čísla: u = barevná skupina (SKUPINY), v = díl (DILY). Barvy, drsnost
a svícení dopočítá hra (src/entities/transit-model.js).
"""

import argparse
import math
import os
import sys

# bpy musí být první: modul z PyPI teprve při načtení zpřístupní bmesh a mathutils.
import bpy  # isort: skip
import bmesh
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

# Společný kanonický zápis GLB leží vedle skriptu; Blender při --python složku skriptu do cesty nepřidá.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_kanon import prepis_kanonicky  # noqa: E402

# Barevné skupiny ve stejném pořadí jako TRANSIT_SLOTS v src/entities/transit-model.js.
SKUPINY = [
    'zluta',  # lak tramvají
    'cervena',  # lak autobusu
    'zelena',  # lak trolejbusu
    'bila',  # bílé pásy a bílý lak
    'seda',  # šedý pás oken Tatry
    'strecha',  # světle šedá střecha a kryty
    'sklo',  # sklo, v noci za ním svítí kabina
    'cerna',  # černý plast, rámy oken, maska čela
    'guma',  # guma, pneumatiky, měch
    'kov',  # kov podvozků, schodů a sběračů
    'vnitrek',  # tmavý vnitřek za dveřmi a stěna kabiny řidiče
    'svetlo',  # světlomet
    'koncove',  # koncové světlo
    'obrysove',  # obrysové a směrové světlo
    'podlaha',
    'sedadlo',  # sedadlo tramvaje
    'sedadlo-bus',  # sedadlo autobusu a trolejbusu
    'stena',  # světlá vnitřní stěna a strop
    'stropni',  # stropní světlo
    'disk',  # disk kola
]
SKUPINA = {nazev: i for i, nazev in enumerate(SKUPINY)}

# Díly sítě (souřadnice v). Karoserie je společná vnějšku i interiéru. Vnější díl (sklo oken a zadní
# stěna nástupních prostorů) hra kreslí jen zvenku, interiér a okna jen při svezení uvnitř.
# Zrcátka a kryty nárazníků (E141) jsou na konci, aby staré číslování zůstalo; po nárazu odpadnou.
# Stanoviště řidiče (E147): sklo kabiny (čelní sklo, boční okno u řidiče a v interiéru okno ve stěně kabiny
# tramvaje) hra kreslí průhledně, jen když jsou ve vozech řidiči, jinak patří ke karoserii. Díl stanoviste
# (sedačka, pult, volant nebo páka a v tramvajích stěny kabiny) se kreslí zvenku i při svezení, díl kabina
# (vnitřek kabiny autobusu a trolejbusu a zakrytí okna ve stěně kabiny tramvaje) jen zvenku.
DILY = ['karoserie', 'vnejsi', 'svetla', 'interier', 'okna', 'stropni-svetla', 'zrcatka', 'kryt-narazniku']
DILY += ['kabina-sklo', 'stanoviste', 'kabina']
DIL = {nazev: i for i, nazev in enumerate(DILY)}

VOZY = ['tram-predni', 'tram-stredni', 'tram-zadni', 'tatra', 'bus', 'trolejbus']
UROVNE = ['plna', 'lehka']
STYLY = ['tram', 'tatra', 'bus', 'trolejbus']


def B(x, y, z):
    """Souřadnice hry → Blender."""
    return Vector((x, -z, y))


def lerp(a, b, t):
    return a + (b - a) * t


def omez(x, a, b):
    return max(a, min(b, x))


def krivka(body):
    """Hladká monotónní křivka (Fritsch–Carlson) přes body (x, hodnota) seřazené podle x."""
    body = sorted(body)
    xs = [b[0] for b in body]
    ys = [b[1] for b in body]
    n = len(body)
    if n == 1:
        return lambda x: ys[0]
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]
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

    def hodnota(x):
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        i = max(k for k in range(n - 1) if xs[k] <= x)
        h = xs[i + 1] - xs[i]
        t = (x - xs[i]) / h
        h00 = 2 * t**3 - 3 * t**2 + 1
        h10 = t**3 - 2 * t**2 + t
        h01 = -2 * t**3 + 3 * t**2
        h11 = t**3 - t**2
        return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]

    return hodnota


# ------------------------------------------------------------------------------------------- síť ---


class Kus:
    """Síť jednoho dílu: vrcholy s normálou a barevnou skupinou a trojúhelníky (proti směru hodin zvenku)."""

    def __init__(self):
        self.body, self.normaly, self.skupiny, self.troj = [], [], [], []
        self.mapa = {}

    def vrchol(self, p, n, skupina, klic=None):
        if klic is not None and klic in self.mapa:
            return self.mapa[klic]
        n = Vector(n)
        if n.length < 1e-12:
            n = Vector((0, 1, 0))
        self.body.append(tuple(float(c) for c in p))
        self.normaly.append(tuple(n.normalized()))
        self.skupiny.append(SKUPINA[skupina])
        i = len(self.body) - 1
        if klic is not None:
            self.mapa[klic] = i
        return i

    def trojuhelnik(self, a, b, c):
        pa, pb, pc = (Vector(self.body[i]) for i in (a, b, c))
        if (pb - pa).cross(pc - pa).length < 1e-10:
            return
        self.troj.append((a, b, c))

    def ven(self, a, b, c, smer=None):
        """Trojúhelník otočený lícem ve směru smer (nebo součtu normál jeho vrcholů)."""
        pa, pb, pc = (Vector(self.body[i]) for i in (a, b, c))
        n = Vector(smer) if smer is not None else Vector(self.normaly[a]) + Vector(self.normaly[b]) + Vector(self.normaly[c])
        if (pb - pa).cross(pc - pa).dot(n) < 0:
            b, c = c, b
        self.trojuhelnik(a, b, c)

    def ctyrka(self, a, b, c, d, smer=None):
        self.ven(a, b, c, smer)
        self.ven(a, c, d, smer)

    def plocha(self, body, n, skupina, smer=None):
        """Rovinný konvexní mnohoúhelník (vějíř) s jednou normálou; smer = kam má mířit líc."""
        n = Vector(n).normalized()
        indexy = [self.vrchol(p, n, skupina) for p in body]
        for i in range(1, len(indexy) - 1):
            self.ven(indexy[0], indexy[i], indexy[i + 1], smer if smer is not None else n)

    def kvadr(self, stred, rozmery, skupina, zuzeni=1.0, bez=(), zuzeni_z=None):
        """Kvádr se středem stred a rozměry (x, y, z); zuzeni zmenší horní podstavu (zvlášť v z: zuzeni_z)."""
        cx, cy, cz = stred
        hx, hy, hz = (r / 2 for r in rozmery)
        zx, zz = zuzeni, zuzeni if zuzeni_z is None else zuzeni_z
        dole = [(cx - hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz - hz), (cx + hx, cy - hy, cz + hz), (cx - hx, cy - hy, cz + hz)]
        nahore = [(cx - hx * zx, cy + hy, cz - hz * zz), (cx + hx * zx, cy + hy, cz - hz * zz)]
        nahore += [(cx + hx * zx, cy + hy, cz + hz * zz), (cx - hx * zx, cy + hy, cz + hz * zz)]
        stred_v = Vector(stred)
        steny = []
        if 'dole' not in bez:
            steny.append(dole)
        if 'nahore' not in bez:
            steny.append(nahore)
        jmena = ['vzadu', 'vpravo', 'vpredu', 'vlevo']
        steny += [[dole[i], dole[(i + 1) % 4], nahore[(i + 1) % 4], nahore[i]] for i in range(4) if jmena[i] not in bez]
        for stena in steny:
            a, b, c = (Vector(p) for p in stena[:3])
            n = (b - a).cross(c - a)
            if n.length < 1e-12:
                a, c = Vector(stena[0]), Vector(stena[3])
                n = (b - a).cross(c - a)
            teziste = sum((Vector(p) for p in stena), Vector()) / 4
            if n.dot(teziste - stred_v) < 0:
                n = -n
            self.plocha(stena, n, skupina)

    def pocet(self):
        return len(self.troj)


def rovina(kus, ramec, smycky, skupina, odsazeni=0.0):
    """Rovinná plocha z obrysů ve 2D (první vnější, další díry) v rámci ramec = (bod(a, b), normála)."""
    bod, n = ramec
    n = Vector(n).normalized()
    smycky = [s for s in smycky if len(s) >= 3]
    if not smycky:
        return
    plosne = [[(a, b, 0.0) for a, b in s] for s in smycky]
    trojice = tessellate_polygon(plosne)
    vsechny = [p for s in smycky for p in s]
    indexy = [kus.vrchol(bod(a, b) + n * odsazeni, n, skupina) for a, b in vsechny]
    for i, j, k in trojice:
        kus.ven(indexy[i], indexy[j], indexy[k], n)


def ramec_boku(strana, x):
    """Rovina boku x = strana · x; 2D souřadnice (a, b) = (z, y)."""
    return (lambda a, b: Vector((strana * x, b, a)), (strana, 0, 0))


def zaobleny(a0, b0, a1, b1, r=0.0, n_roh=2):
    """Obrys obdélníku (a0, b0)–(a1, b1) se zaoblenými rohy, proti směru hodin."""
    r = min(r, abs(a1 - a0) / 2 - 1e-4, abs(b1 - b0) / 2 - 1e-4)
    if r <= 0 or n_roh <= 0:
        return [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]
    body = []
    for ca, cb, zacatek in ((a1 - r, b0 + r, -90), (a1 - r, b1 - r, 0), (a0 + r, b1 - r, 90), (a0 + r, b0 + r, 180)):
        for i in range(n_roh + 1):
            u = math.radians(zacatek + 90 * i / n_roh)
            body.append((ca + r * math.cos(u), cb + r * math.sin(u)))
    return body


def kruh(ca, cb, r, n, rb=None, natoceni=0.0):
    rb = r if rb is None else rb
    return [(ca + r * math.cos(2 * math.pi * i / n + natoceni), cb + rb * math.sin(2 * math.pi * i / n + natoceni)) for i in range(n)]


def zrcadlo(obrys):
    """Obrys zrcadlený přes a = 0 se zachovaným směrem obíhání."""
    return [(-a, b) for a, b in obrys][::-1]


def orez_polorovinou(poly, a, b):
    """Sutherland–Hodgman: část mnohoúhelníku vlevo od přímky a → b (ve 2D)."""

    def strana(p):
        return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])

    vysledek = []
    for i in range(len(poly)):
        p, q = poly[i - 1], poly[i]
        sp, sq = strana(p), strana(q)
        if (sp < 0) != (sq < 0):
            t = sp / (sp - sq)
            vysledek.append((lerp(p[0], q[0], t), lerp(p[1], q[1], t)))
        if sq >= 0:
            vysledek.append(q)
    return vysledek


def plocha2d(poly):
    return sum(poly[i - 1][0] * poly[i][1] - poly[i][0] * poly[i - 1][1] for i in range(len(poly))) / 2


def vycisti(poly, eps=1e-6):
    """Odstraní po sobě jdoucí shodné body."""
    vysledek = []
    for p in poly:
        if not vysledek or abs(p[0] - vysledek[-1][0]) > eps or abs(p[1] - vysledek[-1][1]) > eps:
            vysledek.append(p)
    if len(vysledek) > 1 and abs(vysledek[0][0] - vysledek[-1][0]) <= eps and abs(vysledek[0][1] - vysledek[-1][1]) <= eps:
        vysledek.pop()
    return vysledek


def rozdil(poly, konvex, eps=1e-8):
    """Mnohoúhelník poly bez konvexního obrysu konvex: seznam mnohoúhelníků (po jednom za každou hranu)."""
    if plocha2d(konvex) < 0:
        konvex = konvex[::-1]
    kousky, zbytek = [], poly
    for i in range(len(konvex)):
        a, b = konvex[i], konvex[(i + 1) % len(konvex)]
        vne = vycisti(orez_polorovinou(zbytek, b, a))
        if len(vne) >= 3 and abs(plocha2d(vne)) > eps:
            kousky.append(vne)
        zbytek = vycisti(orez_polorovinou(zbytek, a, b))
        if len(zbytek) < 3:
            break
    return kousky


def promitni(kus, body, normaly, poly, skupina, smer, odsazeni):
    """Obrys poly (x, y) uvnitř trojúhelníku body (z pohledu na čelo) jako plocha na tomto trojúhelníku."""
    (x0, y0), (x1, y1), (x2, y2) = [(p.x, p.y) for p in body]
    det = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
    if abs(det) < 1e-14:
        return
    idx = []
    for px, py in poly:
        l0 = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / det
        l1 = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / det
        l2 = 1 - l0 - l1
        p = body[0] * l0 + body[1] * l1 + body[2] * l2
        n = (normaly[0] * l0 + normaly[1] * l1 + normaly[2] * l2).normalized()
        idx.append(kus.vrchol(p + n * odsazeni, n, skupina))
    for a, b, c in tessellate_polygon([[(x, y, 0.0) for x, y in poly]]):
        kus.ven(idx[a], idx[b], idx[c], smer)


def vyriznout(kus, body, normaly, s, otvor, skupina, smer, min_sklon=0.25):
    """Trojúhelník čela bez otvoru (stejně vybrané trojúhelníky jako nalepka). False, když otvor nezasahuje."""
    ln = (body[1] - body[0]).cross(body[2] - body[0])
    if ln.dot(normaly[0] + normaly[1] + normaly[2]) < 0:
        ln = -ln
    if ln.length < 1e-12 or ln.normalized().z * s < min_sklon:
        return False
    if plocha2d(otvor) < 0:
        otvor = otvor[::-1]
    t2 = [(p.x, p.y) for p in body]
    if plocha2d(t2) < 0:
        t2 = t2[::-1]
    prunik = t2
    for a, b in zip(otvor, otvor[1:] + otvor[:1]):
        prunik = orez_polorovinou(prunik, a, b)
        if len(prunik) < 3:
            return False
    if abs(plocha2d(vycisti(prunik))) < 1e-8:
        return False
    for kousek in rozdil(t2, otvor):
        promitni(kus, body, normaly, kousek, skupina, smer, 0.0)
    return True


# ---------------------------------------------------------------------------------------- tělesa ---


def valec(kus, a, b, r, n, skupina, r2=None, konce=(True, True), hladky=True):
    """Válec (nebo komolý kužel) mezi body a a b."""
    a, b = Vector(a), Vector(b)
    r2 = r if r2 is None else r2
    osa = (b - a).normalized()
    pomocna = Vector((1, 0, 0)) if abs(osa.x) < 0.9 else Vector((0, 1, 0))
    u = osa.cross(pomocna).normalized()
    v = osa.cross(u).normalized()
    smery = [u * math.cos(2 * math.pi * i / n) + v * math.sin(2 * math.pi * i / n) for i in range(n)]
    sklon = (r - r2) / max((b - a).length, 1e-6)
    if hladky:
        dolni = [kus.vrchol(a + d * r, d + osa * sklon, skupina) for d in smery]
        horni = [kus.vrchol(b + d * r2, d + osa * sklon, skupina) for d in smery]
        for i in range(n):
            j = (i + 1) % n
            kus.ctyrka(dolni[i], dolni[j], horni[j], horni[i])
    else:
        for i in range(n):
            j = (i + 1) % n
            d = (smery[i] + smery[j]).normalized()
            kus.plocha([a + smery[i] * r, a + smery[j] * r, b + smery[j] * r2, b + smery[i] * r2], d + osa * sklon, skupina)
    for konec, stred, polomer, smer in ((konce[0], a, r, -osa), (konce[1], b, r2, osa)):
        if konec and polomer > 0:
            kus.plocha([stred + d * polomer for d in smery], smer, skupina)


def skrinka(kus, stred, rozmery, r, skupina, n=3, zkoseni=0.0):
    """Kryt na střeše: kvádr se zaoblenými horními hranami podél z a sraženými čely (zkoseni v m), bez dna."""
    cx, cy, cz = stred
    sx, sy, sz = rozmery
    hx, hz = sx / 2, sz / 2
    r = min(r, hx * 0.9, sy * 0.9)
    y0, y1 = cy - sy / 2, cy + sy / 2
    # Profil zprava doleva: bok, zaoblení, vršek, zaoblení, bok (x, y, nx, ny).
    profil = [(hx, y0, 1.0, 0.0)]
    for i in range(n + 1):
        u = math.pi / 2 * i / n
        profil.append((hx - r + r * math.cos(u), y1 - r + r * math.sin(u), math.cos(u), math.sin(u)))
    profil += [(-x, y, -nx, ny) for x, y, nx, ny in reversed(profil)]

    def bod(x, y, konec):
        z = cz + konec * (hz - zkoseni * (y - y0) / max(sy, 1e-6))
        return (cx + x, y, z)

    pred = [kus.vrchol(bod(x, y, 1), (nx, ny, 0), skupina) for x, y, nx, ny in profil]
    zad = [kus.vrchol(bod(x, y, -1), (nx, ny, 0), skupina) for x, y, nx, ny in profil]
    for i in range(len(profil) - 1):
        kus.ctyrka(zad[i], pred[i], pred[i + 1], zad[i + 1])
    obrys = vycisti([(x, y) for x, y, _, _ in profil])
    for konec in (-1, 1):
        n_c = Vector((0, zkoseni / max(sy, 1e-6) * konec * konec, konec)).normalized()
        indexy = [kus.vrchol(bod(x, y, konec), n_c, skupina) for x, y in obrys]
        for i, j, k in tessellate_polygon([[(x, y, 0.0) for x, y in obrys]]):
            kus.ven(indexy[i], indexy[j], indexy[k], n_c)


def kolo(kus, stred, r, sirka, strana, n, plna, disk='disk', pneu='guma', ocel=False):
    """Kolo s osou podél x; vnější strana míří ke strana · x. Ocelové kolo tramvaje (ocel) nemá pneumatiku."""
    cx, cy, cz = stred
    sx = strana

    def bod(x, rr, i):
        u = 2 * math.pi * i / n
        return Vector((cx + sx * x, cy + rr * math.cos(u), cz + rr * math.sin(u)))

    def normala(nx, nr, i):
        u = 2 * math.pi * i / n
        return Vector((sx * nx, nr * math.cos(u), nr * math.sin(u)))

    h = sirka / 2
    Rb = r / math.cos(math.pi / n)
    if ocel:
        profil = [(-h, Rb * 0.97, -0.3, 0.95), (h, Rb * 0.97, 0.3, 0.95), (h, 0.75 * r, 1, 0)]
        barvy = [pneu, pneu]
    elif plna:
        profil = [(-h, Rb * 0.98, -0.5, 0.87), (h * 0.85, Rb, 0.4, 0.92), (h, 0.86 * r, 1.0, 0.25), (h * 0.92, 0.68 * r, 1.0, -0.1)]
        barvy = [pneu, pneu, pneu]
    else:
        profil = [(-h, Rb, -0.4, 0.9), (h, Rb, 0.4, 0.9), (h, 0.68 * r, 1.0, 0.0)]
        barvy = [pneu, pneu]
    kruhy = []
    for k, (x, rr, nx, nr) in enumerate(profil):
        skupina = barvy[min(k, len(barvy) - 1)]
        kruhy.append([kus.vrchol(bod(x, rr, i), normala(nx, nr, i), skupina) for i in range(n)])
    for a, b in zip(kruhy, kruhy[1:]):
        for i in range(n):
            j = (i + 1) % n
            kus.ctyrka(a[i], b[i], b[j], a[j])
    x_dna = profil[-1][0] - (0.03 if plna else 0.0)
    r_dna = profil[-1][1]
    if plna and not ocel:
        # Ráfek: lem a dno disku s nábojem.
        lem = [kus.vrchol(bod(profil[-1][0], r_dna, i), normala(0.8, -0.6, i), disk) for i in range(n)]
        dno = [kus.vrchol(bod(x_dna, r_dna * 0.97, i), normala(0.6, -0.8, i), disk) for i in range(n)]
        for i in range(n):
            j = (i + 1) % n
            kus.ctyrka(lem[i], dno[i], dno[j], lem[j])
        plocha_dna = [kus.vrchol(bod(x_dna, r_dna * 0.97, i), normala(1, 0, i), disk) for i in range(n)]
        naboj = [kus.vrchol(bod(x_dna + 0.02, 0.3 * r, i), normala(1, 0, i), disk) for i in range(n)]
        for i in range(n):
            j = (i + 1) % n
            kus.ctyrka(plocha_dna[i], plocha_dna[j], naboj[j], naboj[i], Vector((sx, 0, 0)))
        stred_v = kus.vrchol((cx + sx * (x_dna + 0.05), cy, cz), (sx, 0, 0), 'cerna')
        krytka = [kus.vrchol(bod(x_dna + 0.02, 0.3 * r, i), normala(1, 0, i), 'cerna') for i in range(n)]
        for i in range(n):
            kus.ven(stred_v, krytka[i], krytka[(i + 1) % n], Vector((sx, 0, 0)))
    else:
        stred_v = kus.vrchol((cx + sx * x_dna, cy, cz), (sx, 0, 0), disk if not ocel else pneu)
        okraj = [kus.vrchol(bod(x_dna, r_dna, i), (sx, 0, 0), disk if not ocel else pneu) for i in range(n)]
        for i in range(n):
            kus.ven(stred_v, okraj[i], okraj[(i + 1) % n], Vector((sx, 0, 0)))


# ---------------------------------------------------------------------------------------- skříň ---


class Profil:
    """Příčný řez skříně nad horní hranou boku: řady (y, w) od hrany boku (w = 1) po plochý vršek střechy.

    w je podíl poloviční šířky X. Normály řad se počítají z tvaru profilu, takže bok plynule přechází
    v zaoblení střechy a to v plochý vršek.
    """

    def __init__(self, X, vrch, strecha, lehka=False):
        self.X = X
        self.vrch = vrch
        radky = [(vrch, 1.0)] + list(strecha)
        if lehka:
            # Lehká úroveň: hrana boku, každá druhá řada zaoblení a vršek.
            radky = [radky[0]] + radky[1:-1][1::2] + [radky[-1]]
        self.radky = radky
        self._w = krivka(radky)
        self.normaly = []
        for i, (y, w) in enumerate(radky):
            if i == 0:
                self.normaly.append((1.0, 0.0))
            elif i == len(radky) - 1:
                self.normaly.append((0.0, 1.0))
            else:
                (y0, w0), (y1, w1) = radky[i - 1], radky[i + 1]
                dx, dy = X * (w1 - w0), y1 - y0
                d = math.hypot(dx, dy)
                self.normaly.append((dy / d, -dx / d))

    @property
    def temeno(self):
        return self.radky[-1][0]

    def w(self, y):
        return 1.0 if y <= self.vrch else self._w(y)


class Celo:
    """Tvar čela: klíčové řady (y, zúžení, odsazení od konce, vyklenutí, poloměr rohu napříč, poloměr podél).

    Půdorys čela v jedné výšce: střed leží o odsazení za koncem vozu, čelo se k rohům vyklenuje parabolou
    o hloubce vyklenutí a přechází do eliptického rohu, který tečně navazuje na bok.
    """

    def __init__(self, klice):
        klice = sorted(klice)
        self.ys = [k[0] for k in klice]
        self.f = [krivka([(k[0], k[i]) for k in klice]) for i in range(1, 6)]

    def parametry(self, y):
        return [f(y) for f in self.f]

    def hloubka(self, y, X, w_p):
        """Vzdálenost začátku boku (konec rohu) od konce vozu."""
        w, odsazeni, B, Rx, Rz = self.parametry(y)
        _, _, phi0 = obrys_cela(X * w * w_p, B, Rx, Rz)
        return odsazeni + B + Rz * math.cos(phi0)


def obrys_cela(H, B, Rx, Rz):
    """Rozměry obrysu čela poloviční šířky H: (x konce vyklenutí, střed rohu x, úhel napojení rohu)."""
    Rx = min(Rx, H * 0.95)
    cx = H - Rx
    phi0 = 0.0
    for _ in range(12):
        xf = cx + Rx * math.sin(phi0)
        phi0 = math.atan2(2 * B * Rx, max(xf, 1e-6) * Rz) if B > 0 else 0.0
    return cx + Rx * math.sin(phi0), Rx, phi0


def body_cela(y, X, w_p, celo, n_roh, n_celo):
    """Body jedné řady čela od začátku boku (strana +x) ke středu: [(x, d, druh, t)], d = vzdálenost od konce.

    druh 'roh' (t = 1 u boku, 0 u napojení na čelo) nebo 'celo' (t = 1 u rohu, 0 uprostřed).
    """
    w, odsazeni, B, Rx, Rz = celo.parametry(y)
    H = X * w * w_p
    xf, Rx, phi0 = obrys_cela(H, B, Rx, Rz)
    cx = H - Rx
    zc = B - Rz * (1 - math.cos(phi0))
    body = []
    for k in range(n_roh + 1):
        t = 1 - k / n_roh
        phi = lerp(phi0, math.pi / 2, t)
        body.append((cx + Rx * math.sin(phi), odsazeni + zc + Rz * (1 - math.cos(phi)), 'roh', t))
    for j in range(n_celo - 1, -1, -1):
        u = j / n_celo
        body.append((u * xf, odsazeni + B * u * u, 'celo', u))
    return body


def mezi(hodnoty, krok):
    """Seřazené hodnoty doplněné tak, aby mezery nebyly delší než krok."""
    hodnoty = sorted(set(round(h, 6) for h in hodnoty))
    vysledek = [hodnoty[0]]
    for h in hodnoty[1:]:
        a = vysledek[-1]
        if h - a < 1e-4:
            continue
        n = max(1, math.ceil((h - a) / krok - 1e-9))
        vysledek += [lerp(a, h, i / n) for i in range(1, n)]
        vysledek.append(h)
    return vysledek


def fce(h):
    """Hodnota nebo funkce z → hodnota."""
    return h if callable(h) else (lambda z, h=h: h)


class Stavba:
    """Sítě jednoho článku nebo vozu v jedné úrovni podrobnosti, rozdělené na díly."""

    def __init__(self, plna):
        self.plna = plna
        self.kusy = {d: Kus() for d in DILY}
        self.facety = {1: [], -1: []}
        self.odsazeni = 0.004 if plna else 0.009
        self.n_roh = 2 if plna else 0
        self.okna = []
        self.rozvrh = {}
        # Stanoviště řidiče (E147): pomocné body kabin pro hru a sklo okna ve stěně kabiny v interiéru.
        self.stanoviste = []
        self.sklo_interieru = Kus()
        # Stěna kabiny interiéru tramvaje a Tatry s dveřmi: celá (bez řidičů, díl kabina) a s otvorem okna
        # (s řidiči, díl stanoviste), kterým je při svezení vidět řidič.
        self.stena_cela = Kus()
        self.stena_s_oknem = Kus()

    def k(self, dil='karoserie'):
        return self.kusy[dil]

    # ------------------------------------------------------------------------------- střecha ---

    def strecha(self, profil, z_zad, z_pred, barvy, temeno):
        """Zaoblení a vršek střechy mezi z_zad(i) a z_pred(i) (meze řady i), barvy = skupina mezery řad."""
        k = self.k()
        X = profil.X
        r = profil.radky
        for s in (1, -1):
            for i in range(len(r) - 1):
                (y0, w0), (y1, w1) = r[i], r[i + 1]
                n0 = (s * profil.normaly[i][0], profil.normaly[i][1], 0)
                n1 = (s * profil.normaly[i + 1][0], profil.normaly[i + 1][1], 0)
                sk = barvy[min(i, len(barvy) - 1)]
                a = k.vrchol((s * X * w0, y0, z_zad(i)), n0, sk)
                b = k.vrchol((s * X * w0, y0, z_pred(i)), n0, sk)
                c = k.vrchol((s * X * w1, y1, z_pred(i + 1)), n1, sk)
                d = k.vrchol((s * X * w1, y1, z_zad(i + 1)), n1, sk)
                k.ctyrka(a, b, c, d)
        i = len(r) - 1
        y, w = r[-1]
        k.plocha(
            [(X * w, y, z_zad(i)), (X * w, y, z_pred(i)), (-X * w, y, z_pred(i)), (-X * w, y, z_zad(i))],
            (0, 1, 0),
            temeno,
        )

    def podlaha_zespodu(self, X, y, z0, z1, skupina='cerna'):
        self.k().plocha([(X, y, z0), (X, y, z1), (-X, y, z1), (-X, y, z0)], (0, -1, 0), skupina)

    # ----------------------------------------------------------------------------------- boky ---

    def bok(self, s, X, z0, z1, pasy, pas_oken, okna=(), dvere=(), podbehy=(), zlomy=(), u_kabiny=()):
        """Rovný bok strany s mezi z0 a z1.

        pasy: [(y_spodek, y_vrch, skupina)] pod pásem oken (čísla nebo funkce z),
        pas_oken: (y_spodek, y_vrch, skupina), okna: [Okno], dvere: [(z0, z1, y0, y1)] otvory na této straně,
        podbehy: [(z osy, poloměr, y osy)] výřezy pro kola, zlomy: další z, kde se lomí meze pásů,
        u_kabiny: konce vozu (z), u kterých je kabina řidiče; sklo okna u nich patří v plné úrovni
        do dílu kabina-sklo (E147).
        """
        k = self.k()
        ramec = ramec_boku(s, X)
        pasy = [(fce(a), fce(b), sk) for a, b, sk in pasy]
        po_a, po_b, po_sk = fce(pas_oken[0]), fce(pas_oken[1]), pas_oken[2]

        def ve_dverich(z):
            return next((d for d in dvere if d[0] - 1e-6 <= z <= d[1] + 1e-6), None)

        def v_podbehu(z):
            return next((p for p in podbehy if abs(z - p[0]) <= p[1] + 1e-6), None)

        def ctverec(a, b, ya0, yb0, ya1, yb1, sk, kus=None, odsazeni=0.0):
            if max(ya1 - ya0, yb1 - yb0) <= 1e-5:
                return
            rovina(kus or k, ramec, [[(a, ya0), (b, yb0), (b, yb1), (a, ya1)]], sk, odsazeni)

        rezy = sorted({z0, z1, *zlomy, *[d[0] for d in dvere], *[d[1] for d in dvere]})
        rezy = sorted(set(rezy + [p[0] + q * p[1] for p in podbehy for q in (-1, 1)]))
        rezy = [z for z in rezy if z0 - 1e-6 <= z <= z1 + 1e-6]
        for a, b in zip(rezy, rezy[1:]):
            m = (a + b) / 2
            d, p = ve_dverich(m), v_podbehu(m)
            for ya, yb, sk in pasy:
                lo_a, lo_b, hi_a, hi_b = ya(a), ya(b), yb(a), yb(b)
                if d:
                    hi_a, hi_b = min(hi_a, d[2]), min(hi_b, d[2])
                if p:
                    lo_a, lo_b = max(lo_a, p[2] + p[1]), max(lo_b, p[2] + p[1])
                ctverec(a, b, lo_a, lo_b, hi_a, hi_b, sk)
        # Výplně nad koly: oblouk podběhu až k horní hraně výřezu, rozdělený podle pásů.
        for zc, r, yc in podbehy:
            n = 12 if self.plna else 6
            horni = yc + r
            for i in range(n):
                u0, u1 = math.pi * i / n, math.pi * (i + 1) / n
                p0 = (zc + r * math.cos(u0), yc + r * math.sin(u0))
                p1 = (zc + r * math.cos(u1), yc + r * math.sin(u1))
                kousek = [p0, p1, (p1[0], horni), (p0[0], horni)]
                for ya, yb, sk in pasy:
                    zm = (p0[0] + p1[0]) / 2
                    lo, hi = ya(zm), yb(zm)
                    cast = orez_polorovinou(kousek, (1, lo), (0, lo))
                    cast = orez_polorovinou(cast, (0, hi), (1, hi)) if cast else []
                    cast = vycisti(cast)
                    if len(cast) >= 3 and abs(plocha2d(cast)) > 1e-7:
                        rovina(k, ramec, [cast], sk)
            # Podběh: tmavý oblouk dovnitř a stěna za kolem.
            hloubka = 0.34
            vnitrni = s * (X - hloubka)
            oblouk = [(zc + (r + 0.004) * math.cos(math.pi * i / n), yc + (r + 0.004) * math.sin(math.pi * i / n)) for i in range(n + 1)]
            if self.plna:
                for (za, ya), (zb, yb) in zip(oblouk, oblouk[1:]):
                    nm = Vector((0, -(ya + yb - 2 * yc), -(za + zb - 2 * zc)))
                    k.plocha([(s * X, ya, za), (s * X, yb, zb), (vnitrni, yb, zb), (vnitrni, ya, za)], nm, 'cerna')
            stena = [(z, y) for z, y in oblouk] + [(zc - r, yc - 0.2), (zc + r, yc - 0.2)]
            stena = vycisti(stena[:1] + stena[1:])
            rovina(k, ramec_boku(s, X - hloubka), [list(reversed(stena))], 'cerna')
        # Pás oken: okna s rámem, sloupky a nadpraží dveří.
        okna = sorted(okna, key=lambda o: o.zona[0])
        rezy = sorted({z0, z1, *zlomy, *[d[0] for d in dvere], *[d[1] for d in dvere], *[o.zona[q] for o in okna for q in (0, 1)]})
        rezy = [z for z in rezy if z0 - 1e-6 <= z <= z1 + 1e-6]
        for a, b in zip(rezy, rezy[1:]):
            m = (a + b) / 2
            if any(o.zona[0] - 1e-6 <= m <= o.zona[1] + 1e-6 for o in okna):
                continue
            d = ve_dverich(m)
            lo_a, lo_b = po_a(a), po_a(b)
            if d:
                lo_a, lo_b = max(lo_a, d[3]), max(lo_b, d[3])
            ctverec(a, b, lo_a, lo_b, po_b(a), po_b(b), po_sk)
        for o in okna:
            za, zb = o.zona
            zl = [z for z in zlomy if za + 1e-6 < z < zb - 1e-6]
            vnejsi = [(z, po_a(z)) for z in [za, *zl, zb]] + [(z, po_b(z)) for z in [zb, *reversed(zl), za]]
            vnejsi = vycisti(vnejsi)
            if not self.plna:
                rovina(k, ramec, [vnejsi], po_sk)
                rovina(self.k('vnejsi'), ramec, [o.obrys(0)], 'sklo', self.odsazeni)
                continue
            rovina(k, ramec, [vnejsi, list(reversed(o.obrys(self.n_roh)))], po_sk)
            if o.ram > 0:
                rovina(k, ramec, [o.obrys(self.n_roh), list(reversed(o.obrys(self.n_roh, o.ram)))], o.ram_skupina)
                sklo = o.obrys(self.n_roh, o.ram)
            else:
                sklo = o.obrys(self.n_roh)
            kabinove = any(abs(o.zona[0] - z) < 1e-6 or abs(o.zona[1] - z) < 1e-6 for z in u_kabiny)
            rovina(self.k('kabina-sklo' if kabinove else 'vnejsi'), ramec, [sklo], 'sklo')
            for pricka in o.pricky:
                ya, yb = pricka
                rovina(self.k('vnejsi'), ramec, [zaobleny(o.za + o.ram, ya, o.zb - o.ram, yb)], o.pricka_skupina, 0.003)
            self.okna.append((s, X, o))

    # ------------------------------------------------------------------------------- dveře ---

    def nastupni_prostor(self, s, X, za, zb, y0, y1, podlaha='kov', tyc=True, hloubka=0.95, sten=0.09):
        """Ostění dveřního otvoru, práh a za ním tmavý nástupní prostor (zadní stěna jen zvenku)."""
        k, vn = self.k(), self.k('vnejsi')
        xo, xi, xz = s * X, s * (X - sten), s * (X - hloubka)
        # Ostění: boky, nadpraží a práh tloušťky stěny.
        k.plocha([(xo, y0, za), (xi, y0, za), (xi, y1, za), (xo, y1, za)], (0, 0, 1), 'cerna')
        k.plocha([(xo, y0, zb), (xi, y0, zb), (xi, y1, zb), (xo, y1, zb)], (0, 0, -1), 'cerna')
        k.plocha([(xo, y1, za), (xi, y1, za), (xi, y1, zb), (xo, y1, zb)], (0, -1, 0), 'cerna')
        k.plocha([(xo, y0, za), (xo, y0, zb), (xi, y0, zb), (xi, y0, za)], (0, 1, 0), podlaha)
        # Nástupní prostor: podlaha, boční stěny, strop a zadní stěna.
        k.plocha([(xi, y0, za), (xi, y0, zb), (xz, y0, zb), (xz, y0, za)], (0, 1, 0), 'podlaha' if self.plna else podlaha)
        vn.plocha([(xz, y0, za), (xz, y0, zb), (xz, y1, zb), (xz, y1, za)], (s, 0, 0), 'vnitrek')
        if self.plna:
            vn.plocha([(xi, y0, za), (xz, y0, za), (xz, y1, za), (xi, y1, za)], (0, 0, 1), 'vnitrek')
            vn.plocha([(xi, y0, zb), (xz, y0, zb), (xz, y1, zb), (xi, y1, zb)], (0, 0, -1), 'vnitrek')
            vn.plocha([(xi, y1, za), (xz, y1, za), (xz, y1, zb), (xi, y1, zb)], (0, -1, 0), 'stena')
            if tyc:
                zt = zb - 0.14
                valec(k, (s * (X - 0.42), y0, zt), (s * (X - 0.42), y1 - 0.05, zt), 0.02, 6, 'zluta', konce=(False, False))

    # ---------------------------------------------------------------------------------- čela ---

    def celo(self, s, profil, konec, celo, barva, rady, d_sev=None, spodek='cerna', temeno='strecha', kabina=False, otvor=None):
        """Čelo na konci z = s · konec. rady: výšky řad pod hranou střechy (meze barev a tvaru).

        Vrací vzdálenosti švu od konce pro řady profilu střechy; první z nich je šev boku (bok končí
        v z = s · (konec − d)). Funkce barva(y, druh, t) vrací skupinu buňky (druh 'sev', 'roh' nebo 'celo',
        t jako v body_cela). kabina: čelo s kabinou řidiče, jeho sklo patří v plné úrovni do dílu kabina-sklo.
        otvor: konvexní obrys (x, y) z pohledu na čelo, který se v plné úrovni z čela vyřízne (Tatra má čelní
        sklo jako nálepku a pod ním je za průhledným sklem vidět do kabiny).
        """
        X = profil.X
        n_roh = 4 if self.plna else 2
        n_celo = 4 if self.plna else 2
        vrch = profil.vrch
        ys = [y for y in rady if y < vrch - 1e-6]
        if self.plna:
            ys = mezi(ys + [vrch], 0.24)[:-1]
        ys = sorted(set(round(y, 6) for y in ys))
        radky = [(y, 1.0) for y in ys] + profil.radky
        if d_sev is None:
            d_sev = max(celo.hloubka(y, X, 1.0) for y, _ in radky if y <= vrch + 1e-6) + 0.03
        # Řady bodů zprava doleva: šev, roh, čelo, zrcadlený roh, šev.
        mrizka, druhy = [], None
        for y, w_p in radky:
            prava = body_cela(y, X, w_p, celo, n_roh, n_celo)
            dl = celo.hloubka(y, X, w_p)
            sev = (X * w_p, d_sev if y <= vrch + 1e-6 else dl, 'sev', 1.0)
            prava = [sev] + prava
            leva = [(-x, d, dr, t) for x, d, dr, t in reversed(prava[:-1])]
            rada = prava + leva
            mrizka.append([(x, y, s * (konec - d)) for x, d, _, _ in rada])
            druhy = [(dr, t) for _, _, dr, t in rada]
        nr, ns = len(mrizka), len(mrizka[0])
        # Hladké normály z plochy mřížky; šev přebírá normály boku a střechy.
        souc = [[Vector() for _ in range(ns)] for _ in range(nr)]
        for i in range(nr - 1):
            for j in range(ns - 1):
                p = [Vector(mrizka[i][j]), Vector(mrizka[i][j + 1]), Vector(mrizka[i + 1][j + 1]), Vector(mrizka[i + 1][j])]
                n = (p[2] - p[0]).cross(p[3] - p[1])
                for a, b in ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)):
                    souc[a][b] += n
        # Orientace: normály míří ven (od osy vozu).
        for i in range(nr):
            for j in range(ns):
                stred = Vector((0, mrizka[i][j][1], s * (konec - 3)))
                if souc[i][j].dot(Vector(mrizka[i][j]) - stred) < 0:
                    souc[i][j] = -souc[i][j]
        for i, (y, w_p) in enumerate(radky):
            if y <= vrch + 1e-6:
                nx, ny = 1.0, 0.0
            else:
                nx, ny = profil.normaly[profil.radky.index((y, w_p))]
            souc[i][0] = Vector((nx, ny, 0))
            souc[i][ns - 1] = Vector((-nx, ny, 0))
        k = self.k()
        facety = self.facety[s]
        for i in range(nr - 1):
            ym = (radky[i][0] + radky[i + 1][0]) / 2
            for j in range(ns - 1):
                dr_a, t_a = druhy[j]
                dr_b, t_b = druhy[j + 1]
                if 'sev' in (dr_a, dr_b):
                    dr, t = 'sev', 1.0
                elif dr_a == dr_b:
                    dr, t = dr_a, (t_a + t_b) / 2
                else:
                    dr, t = 'celo', 1.0
                sk = barva(ym, dr, t)
                kus = self.k('kabina-sklo') if kabina and self.plna and sk == 'sklo' else k
                rohy = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
                idx = [kus.vrchol(mrizka[a][b], souc[a][b], sk, klic=('celo', s, a, b, sk)) for a, b in rohy]
                pts = [Vector(mrizka[a][b]) for a, b in rohy]
                nrm = [souc[a][b].normalized() for a, b in rohy]
                ven = (pts[2] - pts[0]).cross(pts[3] - pts[1])
                if ven.dot(nrm[0] + nrm[1] + nrm[2] + nrm[3]) < 0:
                    ven = -ven
                for t3 in ((0, 1, 2), (0, 2, 3)):
                    body3, normaly3 = [pts[q] for q in t3], [nrm[q] for q in t3]
                    if not (otvor and self.plna and vyriznout(kus, body3, normaly3, s, otvor, sk, ven)):
                        kus.ven(idx[t3[0]], idx[t3[1]], idx[t3[2]], ven)
                    facety.append((body3, normaly3))
        # Spodek a vršek čela.
        for i, smer, sk in ((0, -1, spodek), (nr - 1, 1, temeno)):
            rada = mrizka[i]
            for j in range(ns // 2):
                a, b = rada[j], rada[j + 1]
                c, d = rada[ns - 2 - j], rada[ns - 1 - j]
                k.plocha([a, b, c, d], (0, smer, 0), sk)
        return [d_sev] + [celo.hloubka(y, X, w) for y, w in profil.radky[1:]]

    def nalepka(self, s, obrys, skupina, dil='karoserie', odsazeni=None, zrcadlit=False, min_sklon=0.25, bez=None):
        """Obrys (x, y) z pohledu na čelo s promítnutý na trojúhelníky čela a odsazený podél normály.

        bez: konvexní obrys, který se z nálepky vynechá (rámeček kolem průhledného skla).
        """
        odsazeni = self.odsazeni if odsazeni is None else odsazeni
        k = self.k(dil)
        obrysy = [obrys, zrcadlo(obrys)] if zrcadlit else [obrys]
        for obr in obrysy:
            if plocha2d(obr) < 0:
                obr = obr[::-1]
            xs = [p[0] for p in obr]
            ys = [p[1] for p in obr]
            meze = (min(xs), max(xs), min(ys), max(ys))
            for body, normaly in self.facety[s]:
                ln = (body[1] - body[0]).cross(body[2] - body[0])
                if ln.dot(normaly[0] + normaly[1] + normaly[2]) < 0:
                    ln = -ln
                if ln.length < 1e-12 or ln.normalized().z * s < min_sklon:
                    continue
                t2 = [(p.x, p.y) for p in body]
                if max(p[0] for p in t2) < meze[0] or min(p[0] for p in t2) > meze[1]:
                    continue
                if max(p[1] for p in t2) < meze[2] or min(p[1] for p in t2) > meze[3]:
                    continue
                poradi = [0, 1, 2] if plocha2d(t2) > 0 else [0, 2, 1]
                tri = [t2[q] for q in poradi]
                cast = obr
                for q in range(3):
                    cast = orez_polorovinou(cast, tri[q], tri[(q + 1) % 3])
                    if len(cast) < 3:
                        break
                cast = vycisti(cast)
                if len(cast) < 3 or abs(plocha2d(cast)) < 1e-8:
                    continue
                for kousek in rozdil(cast, bez) if bez else [cast]:
                    promitni(k, body, normaly, kousek, skupina, ln, odsazeni)

    def pruh(self, s, body, sirka, skupina, dil='karoserie', odsazeni=None, zrcadlit=False):
        """Úzký pruh podél lomené čáry (x, y) na čele (stěrač, lem)."""
        for (xa, ya), (xb, yb) in zip(body, body[1:]):
            d = math.hypot(xb - xa, yb - ya) or 1.0
            nx, ny = -(yb - ya) / d * sirka / 2, (xb - xa) / d * sirka / 2
            obr = [(xa - nx, ya - ny), (xb - nx, yb - ny), (xb + nx, yb + ny), (xa + nx, ya + ny)]
            self.nalepka(s, obr, skupina, dil, odsazeni, zrcadlit)


class Okno:
    """Okno v pásu oken: sklo (za, zb) × (ya, yb) se zaoblením r, rám šířky ram a zóna bočnice, kterou zabírá."""

    def __init__(self, za, zb, ya, yb, r, zona, ram=0.0, ram_skupina='cerna', pricky=(), pricka_skupina='cerna'):
        self.za, self.zb, self.ya, self.yb, self.r = za, zb, ya, yb, r
        self.zona = zona
        self.ram = ram
        self.ram_skupina = ram_skupina
        self.pricky = pricky
        self.pricka_skupina = pricka_skupina

    def obrys(self, n_roh, zmenseni=0.0):
        z = zmenseni
        return zaobleny(self.za + z, self.ya + z, self.zb - z, self.yb - z, max(0.0, self.r - z * 0.5), n_roh)


def rada_oken(z0, z1, roztec, sloupek, ya, yb, r, **dalsi):
    """Okna mezi z0 a z1 s roztečí co nejbližší zadané; sloupek je šířka tmavého pruhu mezi skly."""
    n = max(1, round((z1 - z0) / roztec))
    krok = (z1 - z0) / n
    okna = []
    for i in range(n):
        a, b = z0 + krok * i, z0 + krok * (i + 1)
        yya = ya((a + b) / 2) if callable(ya) else ya
        okna.append(Okno(a + sloupek / 2, b - sloupek / 2, yya, yb, r, (a, b), **dalsi))
    return okna


def kloub(stavba, profil, spodek, z, s, skupina='guma'):
    """Rovné čelo článku u kloubu (zakryje ho měch); jen zvenku, uvnitř jím vede průchod."""
    X = profil.X
    obrys = [(X, spodek)] + [(X * w, y) for y, w in profil.radky]
    obrys += [(-x, y) for x, y in reversed(obrys)]
    obrys = vycisti(obrys)
    rovina(stavba.k('vnejsi'), (lambda a, b: Vector((a, b, z)), (0, 0, s)), [obrys], skupina)


# --------------------------------------------------------------------------------- tramvaj 40T ---

# Rozměry jako TRAM v src/entities/transit-models.js a ARTICULATED_CABIN v src/game/tram-cabin.js.
TRAM = {
    'X': 1.25,
    'spodek': 0.26,
    'pas': 1.03,
    'parapet': 1.12,
    'vrch': 2.84,
    'strecha': [(2.99, 0.996), (3.12, 0.985), (3.23, 0.964), (3.31, 0.933), (3.365, 0.898), (3.4, 0.86)],
    'dvere': (1.3, 0.36, 2.55),
    'sklo': (1.17, 2.5),
}
CLANKY = {
    'tram-predni': {'delka': 9.4, 'dvere': [2.36, -3.25], 'podvozky': [0.47], 'predni': True},
    'tram-stredni': {'delka': 10.34, 'dvere': [0.0], 'podvozky': [2.79, -2.79], 'sberac': True},
    'tram-zadni': {'delka': 9.4, 'dvere': [3.25, -2.36], 'podvozky': [-0.47], 'zadni': True},
}
# Čelo 40T: svislý nárazník, mírně skloněné velké čelní sklo, nad ním cedule a zaoblený přechod do střechy.
# Cedule hry (userData.sign) leží těsně před sklem: y 2,48–2,84 m, z 4,34–4,21 m od středu článku.
TRAM_CELO = Celo(
    [
        (0.26, 0.9, 0.2, 0.04, 0.42, 0.38),
        (0.42, 0.955, 0.07, 0.07, 0.45, 0.46),
        (0.62, 0.985, 0.015, 0.085, 0.47, 0.52),
        (0.85, 0.995, 0.0, 0.09, 0.48, 0.55),
        (1.03, 1.0, 0.004, 0.09, 0.48, 0.56),
        (1.12, 1.0, 0.012, 0.09, 0.48, 0.57),
        (1.46, 1.0, 0.075, 0.085, 0.48, 0.57),
        (1.95, 1.0, 0.19, 0.075, 0.47, 0.53),
        (2.46, 1.0, 0.375, 0.065, 0.45, 0.47),
        (2.84, 1.0, 0.515, 0.055, 0.42, 0.4),
        (3.12, 1.0, 0.61, 0.05, 0.38, 0.33),
        (3.31, 1.0, 0.71, 0.04, 0.33, 0.27),
        (3.4, 1.0, 0.79, 0.03, 0.29, 0.22),
    ]
)
TRAM_RADY = [0.26, 0.42, 0.5, 0.62, 0.85, 1.03, 1.12, 1.46, 1.95, 2.46]


def barva_tram(y, druh, t):
    bok = druh == 'sev' or (druh == 'roh' and t > 0.75)
    if y < 0.5:
        return 'zluta' if bok else 'cerna'
    if y < 1.03:
        return 'zluta'
    if y < 1.12:
        return 'bila'
    if y < 1.46:
        return 'cerna'
    if y < 2.46:
        return 'cerna' if druh == 'sev' or (druh == 'roh' and t > 0.62) else 'sklo'
    if y < 2.84:
        return 'cerna'
    return 'zluta'


def stav_tramvaj(nazev, plna):
    """Článek tramvaje 40T: přední s kabinou, střední se sběračem nebo zadní se zadním čelem."""
    c = CLANKY[nazev]
    t = TRAM
    st = Stavba(plna)
    X, spodek, vrch = t['X'], t['spodek'], t['vrch']
    profil = Profil(X, vrch, t['strecha'], lehka=not plna)
    polovina = c['delka'] / 2
    sirka, d_spodek, d_vrch = t['dvere']
    meze = {}
    for s, cab in ((1, c.get('predni')), (-1, c.get('zadni'))):
        if cab:
            meze[s] = st.celo(s, profil, polovina, TRAM_CELO, barva_tram, TRAM_RADY, temeno='strecha', kabina=True)
            celo_svetla(st, s, plna)
        else:
            meze[s] = [0.26] * len(profil.radky)
            kloub(st, profil, spodek, s * (polovina - 0.26), s)
    z0, z1 = -(polovina - meze[-1][0]), polovina - meze[1][0]
    st.strecha(
        profil,
        lambda i: -(polovina - meze[-1][i]),
        lambda i: polovina - meze[1][i],
        ['zluta'] * (len(profil.radky) - 2) + ['strecha'],
        'strecha',
    )
    st.podlaha_zespodu(X - 0.02, spodek, z0, z1)
    pasy = [(spodek, t['pas'], 'zluta'), (t['pas'], t['parapet'], 'bila')]
    pas_oken = (t['parapet'], vrch, 'cerna')
    for s in (1, -1):
        otvory = [(z - sirka / 2, z + sirka / 2, d_spodek, d_vrch) for z in c['dvere']]
        okna = []
        zacatek = z0
        for a, b, _, _ in sorted(otvory) + [(z1, z1, 0, 0)]:
            if a - zacatek > 0.3:
                okna += rada_oken(zacatek, a, 1.63, 0.09, t['sklo'][0], t['sklo'][1], 0.07)
            zacatek = b
        u_kabiny = [z for z, cab in ((z1, c.get('predni')), (z0, c.get('zadni'))) if cab]
        st.bok(s, X, z0, z1, pasy, pas_oken, okna, otvory if s < 0 else [], u_kabiny=u_kabiny)
        for za, zb, y0, y1 in otvory:
            if s < 0:
                st.nastupni_prostor(s, X, za, zb, y0, y1, hloubka=1.0)
            else:
                for strana_kridla in (-1, 1):
                    kridlo_tram(st.k(), X, (za + zb) / 2 + strana_kridla * sirka / 4, plna, strana=1)
    for z in c['podvozky']:
        podvozek_tram(st, z, plna)
    for z in (-2.31, 2.31):
        jednotka_strechy(st, profil.temeno, z, plna)
    if c.get('sberac'):
        sberac(st, profil.temeno, 0.0, plna)
    dvere = [(z - sirka / 2, z + sirka / 2, d_spodek, d_vrch) for z in c['dvere']]
    st.rozvrh = {'X': X, 'polovina': polovina, 'z0': z0, 'z1': z1, 'dvere': {-1: dvere, 1: dvere}}
    # Plzeňská 40T je obousměrná: kabina se zrcátky je na obou koncích soupravy. Řidič sedí jen v kabině
    # předního článku (vozy jezdí vždy čelem vpřed), kabina zadního článku je prázdná.
    for konec, cab in ((1, c.get('predni')), (-1, c.get('zadni'))):
        if cab:
            zrcatka_tram(st, X, polovina, plna, konec)
            if plna:
                kabina_tramvaje(st, konec, konec > 0, polovina, z1 if konec > 0 else -z0)
    return st


def celo_svetla(st, s, plna):
    """Světlomety, obrysová světla, kryt spřáhla a stěrače na čele tramvaje (vzadu koncová světla)."""
    predek = s > 0
    lampa = 'svetlo' if predek else 'koncove'
    n = 3 if plna else 1
    # Pouzdro světlometů v černé masce: protáhlý ovál od kraje skla k rohu.
    st.nalepka(s, zaobleny(0.47, 1.2, 1.06, 1.4, 0.09, n), 'kov', odsazeni=st.odsazeni * 1.5, zrcadlit=True)
    st.nalepka(s, zaobleny(0.55, 1.255, 0.92, 1.345, 0.045, n), lampa, 'svetla', odsazeni=st.odsazeni * 3, zrcadlit=True)
    st.nalepka(s, kruh(0.99, 1.3, 0.04, 8 if plna else 5), 'obrysove', 'svetla', odsazeni=st.odsazeni * 3, zrcadlit=True)
    st.nalepka(s, kruh(0.86, 0.88, 0.035, 8 if plna else 5), 'svetlo' if predek else 'koncove', 'svetla', odsazeni=st.odsazeni * 2, zrcadlit=True)
    if not plna:
        return
    # Kryt spřáhla (odpadne po silném nárazu), číslo vozu (bez textu) a stěrače.
    st.nalepka(s, zaobleny(-0.34, 0.33, 0.34, 0.56, 0.08, 2), 'cerna', 'kryt-narazniku', odsazeni=0.008)
    st.nalepka(s, zaobleny(-0.22, 0.72, 0.22, 0.84, 0.03, 2), 'bila', odsazeni=0.006)
    if predek:
        for x in (-0.52, 0.18):
            st.pruh(s, [(x, 1.52), (x + 0.32, 2.12)], 0.022, 'cerna', odsazeni=0.012)
    else:
        st.nalepka(s, zaobleny(-0.2, 2.47, 0.2, 2.52, 0.02, 1), 'koncove', 'svetla', odsazeni=0.01)


def kridlo_tram(kus, X, zc, plna, strana=-1, posun=0.021):
    """Křídlo dveří tramvaje se středem zc: žlutý rám, velké sklo a guma na hranách (obě strany)."""
    sirka, y0, y1 = TRAM['dvere']
    s = strana
    w = sirka / 2 - 0.024
    za, zb = zc - w / 2, zc + w / 2
    xo = s * (X + posun)
    xi = s * (X + posun - 0.03)
    for x, smer, rubem in ((xo, s, False), (xi, -s, True))[: 2 if plna else 1]:
        ramec = (lambda a, b, x=x: Vector((x, b, a)), (smer, 0, 0))
        sklo = zaobleny(za + 0.07, 0.78, zb - 0.07, y1 - 0.09, 0.05, 2 if plna else 0)
        rovina(kus, ramec, [zaobleny(za, y0, zb, y1), list(reversed(sklo))], 'zluta' if not rubem else 'stena')
        rovina(kus, ramec, [sklo], 'sklo', 0.002 * (1 if not rubem else 1))
    for z, smer in ((za, -1), (zb, 1)):
        kus.plocha([(xo, y0, z), (xi, y0, z), (xi, y1, z), (xo, y1, z)], (0, 0, smer), 'guma')
    kus.plocha([(xo, y1, za), (xi, y1, za), (xi, y1, zb), (xo, y1, zb)], (0, 1, 0), 'guma')


def podvozek_tram(st, z, plna):
    """Podvozek pod článkem: rám, ocelová kola a ložiskové skříně (většinu kryje bok skříně)."""
    k = st.k()
    k.kvadr((0, 0.34, z), (1.86, 0.2, 2.3), 'cerna', bez=('nahore',))
    for x in (-1, 1):
        for dz in (-0.9, 0.9):
            kolo(k, (x * 0.72, 0.3, z + dz), 0.3, 0.12, x, 14 if plna else 8, plna, pneu='kov', ocel=True)
            if plna:
                k.kvadr((x * 0.9, 0.3, z + dz), (0.16, 0.18, 0.26), 'kov')
        if plna:
            k.kvadr((x * 0.9, 0.22, z), (0.1, 0.12, 1.5), 'cerna')


def jednotka_strechy(st, y, z, plna):
    """Kryt klimatizace na střeše s mřížkou."""
    k = st.k()
    if plna:
        skrinka(k, (0, y + 0.07, z), (1.5, 0.14, 1.66), 0.06, 'strecha', 3, 0.05)
        for x in (-0.53, -0.4, 0.4, 0.53):
            k.kvadr((x, y + 0.142, z), (0.05, 0.006, 1.1), 'cerna')
    else:
        k.kvadr((0, y + 0.07, z), (1.5, 0.14, 1.66), 'strecha', 0.94, bez=('dole',))


def sberac(st, y, z, plna, barva='kov'):
    """Polopantograf: podstavec, izolátory, dolní a horní rameno a smykadlo."""
    k = st.k()
    k.kvadr((0, y + 0.06, z + 0.15), (1.04, 0.12, 1.03), 'cerna', bez=('dole',))
    if plna:
        for x in (-0.4, 0.4):
            for dz in (-0.3, 0.6):
                valec(k, (x, y + 0.12, z + dz), (x, y + 0.22, z + dz), 0.04, 6, 'strecha', konce=(False, True))
    for x in (-0.23, 0.23):
        for ya, za, yb, zb in ((0.14, -0.41, 0.91, 0.55), (0.91, 0.55, 1.53, -0.21)):
            if plna:
                valec(k, (x, y + ya, z + za), (x, y + yb, z + zb), 0.024, 6, barva)
            else:
                _rameno(k, x, y + ya, z + za, y + yb, z + zb, barva)
    k.kvadr((0, y + 1.54, z - 0.21), (1.54, 0.04, 0.21), 'cerna', 0.94, zuzeni_z=0.9)


def _rameno(k, x, ya, za, yb, zb, barva, t=0.045):
    """Hranaté rameno ve svislé rovině x = konst."""
    d = Vector((0, yb - ya, zb - za))
    d.normalize()
    bok = Vector((0, -d.z, d.y)) * (t / 2)
    a, b = Vector((x, ya, za)), Vector((x, yb, zb))
    for sx in (-1, 1):
        k.plocha([a + bok + Vector((sx * t / 2, 0, 0)), b + bok + Vector((sx * t / 2, 0, 0)), b - bok + Vector((sx * t / 2, 0, 0)), a - bok + Vector((sx * t / 2, 0, 0))], (sx, 0, 0), barva)
    for sb in (-1, 1):
        k.plocha([a + bok * sb + Vector((-t / 2, 0, 0)), b + bok * sb + Vector((-t / 2, 0, 0)), b + bok * sb + Vector((t / 2, 0, 0)), a + bok * sb + Vector((t / 2, 0, 0))], bok * sb, barva)


def zrcatka_tram(st, X, polovina, plna, konec=1):
    """Zpětná zrcátka u kabiny na konci konec (+1 vpředu, −1 vzadu): ramínko a pouzdro."""
    k = st.k('zrcatka')
    for s in (-1, 1):
        z = konec * (polovina - 0.78)
        k.kvadr((s * (X + 0.1), 2.42, z), (0.22, 0.05, 0.06), 'cerna')
        if plna:
            skrinka(k, (s * (X + 0.18), 2.24, z + konec * 0.02), (0.13, 0.32, 0.15), 0.04, 'cerna', 2)
        else:
            k.kvadr((s * (X + 0.18), 2.24, z), (0.12, 0.32, 0.15), 'cerna')


# ------------------------------------------------------------------------ autobus a trolejbus ---

# Rozměry jako BUS a TROLLEY v src/entities/transit-models.js, dveře a kola z BUS_CABIN a TROLLEY_CABIN.
SILNICNI = {
    'bus': {
        'delka': 12.0,
        'dvere': [4.69, -0.63, -4.23],
        'kola': [3.3, -2.6],
        'lak': 'cervena',
        'pas': 0.48,
    },
    # Škoda 26Tr podle výkresu boku výrobce (E140): troje dveře, krátký převis vpředu.
    'trolejbus': {
        'delka': 12.0,
        'dvere': [4.88, 0.54, -4.24],
        'kola': [3.3, -2.59],
        'lak': 'zelena',
        'pas': 0.59,
    },
}
BUS = {
    'X': 1.275,
    'spodek': 0.28,
    'parapet': 1.07,
    'vrch': 2.73,
    'strecha': [(2.8, 0.992), (2.86, 0.972), (2.905, 0.945), (2.94, 0.905), (2.96, 0.86)],
    'dvere': (1.2, 0.34, 2.48),
    'sklo': (1.13, 2.42),
    'kolo': (0.485, 0.54),
}
# Čelo: téměř svislé, mírně skloněné čelní sklo s cedulí nahoře (userData.sign: y 2,15–2,54 m,
# 12 cm za koncem vozu), zaoblené rohy.
BUS_CELO = Celo(
    [
        (0.28, 0.93, 0.1, 0.04, 0.22, 0.22),
        (0.4, 0.985, 0.025, 0.05, 0.27, 0.27),
        (0.6, 1.0, 0.0, 0.055, 0.3, 0.3),
        (1.07, 1.0, 0.0, 0.055, 0.31, 0.31),
        (1.17, 1.0, 0.02, 0.055, 0.31, 0.31),
        (1.8, 1.0, 0.08, 0.05, 0.3, 0.29),
        (2.15, 1.0, 0.128, 0.05, 0.29, 0.27),
        (2.55, 1.0, 0.168, 0.045, 0.27, 0.25),
        (2.73, 1.0, 0.2, 0.04, 0.25, 0.22),
        (2.96, 1.0, 0.33, 0.03, 0.2, 0.15),
    ]
)
BUS_ZAD = Celo(
    [
        (0.28, 0.95, 0.07, 0.02, 0.2, 0.2),
        (0.42, 0.995, 0.012, 0.025, 0.22, 0.22),
        (1.07, 1.0, 0.0, 0.03, 0.22, 0.22),
        (1.6, 1.0, 0.01, 0.03, 0.22, 0.22),
        (2.52, 1.0, 0.05, 0.03, 0.24, 0.23),
        (2.73, 1.0, 0.09, 0.03, 0.22, 0.2),
        (2.96, 1.0, 0.19, 0.02, 0.16, 0.12),
    ]
)


def barva_bus_celo(lak, pas):
    def barva(y, druh, t):
        bok = druh == 'sev' or (druh == 'roh' and t > 0.75)
        if bok and y < 1.07:
            return lak if y < pas else 'bila'
        if y < 0.4:
            return 'cerna'
        if y < 1.07:
            return lak
        if y < 1.17:
            return 'cerna'
        if y < 2.55:
            return 'cerna' if druh == 'sev' or (druh == 'roh' and t > 0.55) else 'sklo'
        if y < 2.73:
            return 'cerna'
        return lak

    return barva


def barva_bus_zad(lak, pas):
    def barva(y, druh, t):
        bok = druh == 'sev' or (druh == 'roh' and t > 0.75)
        if bok and y < 1.07:
            return lak if y < pas else 'bila'
        if y < 0.42:
            return 'cerna'
        if y < 1.62:
            return 'bila'
        if y < 1.7:
            return 'cerna'
        if y < 2.5:
            return 'cerna' if druh == 'sev' or (druh == 'roh' and t > 0.45) else 'sklo'
        if y < 2.73:
            return 'cerna'
        return lak

    return barva


def stav_silnicni(nazev, plna):
    """Autobus SOR NS 12 nebo trolejbus 26Tr: dveře vpravo (strana −x), dvě nápravy, čelo a záď."""
    v = SILNICNI[nazev]
    t = BUS
    st = Stavba(plna)
    X, spodek, vrch = t['X'], t['spodek'], t['vrch']
    lak, pas = v['lak'], v['pas']
    profil = Profil(X, vrch, t['strecha'], lehka=not plna)
    polovina = v['delka'] / 2
    rady_p = [0.28, 0.4, 0.6, pas, 0.85, 1.07, 1.17, 1.8, 2.15, 2.55]
    rady_z = [0.28, 0.42, pas, 1.07, 1.62, 1.7, 2.1, 2.5]
    meze = {
        1: st.celo(1, profil, polovina, BUS_CELO, barva_bus_celo(lak, pas), rady_p, temeno='bila', kabina=True),
        -1: st.celo(-1, profil, polovina, BUS_ZAD, barva_bus_zad(lak, pas), rady_z, temeno='bila'),
    }
    z0, z1 = -(polovina - meze[-1][0]), polovina - meze[1][0]
    st.strecha(
        profil,
        lambda i: -(polovina - meze[-1][i]),
        lambda i: polovina - meze[1][i],
        [lak] * (len(profil.radky) - 1),
        'bila',
    )
    st.podlaha_zespodu(X - 0.02, spodek, z0, z1)
    sirka, d_spodek, d_vrch = t['dvere']
    r_kola, r_podbehu = t['kolo']
    pasy = [(spodek, pas, lak), (pas, t['parapet'], 'bila')]
    pas_oken = (t['parapet'], vrch, 'cerna')
    podbehy = [(z, r_podbehu, r_kola) for z in v['kola']]
    for s in (1, -1):
        otvory = [(z - sirka / 2, z + sirka / 2, d_spodek, d_vrch) for z in v['dvere']] if s < 0 else []
        okna = []
        zacatek = z0
        for a, b, _, _ in sorted(otvory) + [(z1, z1, 0, 0)]:
            if a - zacatek > 0.3:
                okna += rada_oken(zacatek, a, 1.55, 0.09, t['sklo'][0], t['sklo'][1], 0.06)
            zacatek = b
        # Řidič sedí vlevo vpředu (strana +x), boční okno u něj patří ke sklu kabiny.
        st.bok(s, X, z0, z1, pasy, pas_oken, okna, otvory, podbehy, u_kabiny=[z1] if s > 0 else [])
        for za, zb, y0, y1 in otvory:
            st.nastupni_prostor(s, X, za, zb, y0, y1, hloubka=0.9)
    for z in v['kola']:
        for s in (-1, 1):
            kolo(st.k(), (s * 1.0, r_kola, z), r_kola, 0.28, s, 16 if plna else 9, plna)
    if nazev == 'bus':
        vybava_autobusu(st, profil.temeno, plna)
    else:
        vybava_trolejbusu(st, profil.temeno, polovina, z0, plna)
    svetla_silnicni(st, nazev, plna)
    zrcatka_bus(st, X, polovina, plna)
    dvere = [(z - sirka / 2, z + sirka / 2, d_spodek, d_vrch) for z in v['dvere']]
    st.rozvrh = {'X': X, 'polovina': polovina, 'z0': z0, 'z1': z1, 'dvere': {-1: dvere}, 'kola': v['kola']}
    if plna:
        kabina_silnicni(st, nazev, polovina, z1, dvere)
    return st


def svetla_silnicni(st, nazev, plna):
    n = 2 if plna else 0
    o = st.odsazeni
    # Čelo: pouzdra světlometů, světlomety, směrovky a místo pro značku.
    if nazev == 'bus':
        st.nalepka(1, [(0.6, 0.62), (1.16, 0.62), (1.18, 0.98), (0.62, 0.9)], 'cerna', odsazeni=o * 1.5, zrcadlit=True)
        st.nalepka(1, [(0.0, 0.92), (0.62, 0.92), (1.12, 1.03), (1.1, 1.06), (0.6, 0.98), (0.0, 0.98)], 'bila', odsazeni=o, zrcadlit=True)
        for x in (0.75, 0.92):
            st.nalepka(1, kruh(x, 0.77, 0.06, 10 if plna else 6), 'svetlo', 'svetla', odsazeni=o * 3, zrcadlit=True)
        st.nalepka(1, zaobleny(1.04, 0.68, 1.13, 0.9, 0.02, n), 'obrysove', 'svetla', odsazeni=o * 3, zrcadlit=True)
    else:
        st.nalepka(1, [(-1.2, 1.12), (1.2, 1.12), (1.13, 0.76), (0.72, 0.71), (0.5, 0.84), (-0.5, 0.84), (-0.72, 0.71), (-1.13, 0.76)], 'bila', odsazeni=o)
        st.nalepka(1, [(0.6, 0.97), (1.13, 1.06), (1.1, 0.81), (0.75, 0.78)], 'cerna', odsazeni=o * 2, zrcadlit=True)
        st.nalepka(1, [(0.69, 0.945), (1.06, 1.01), (1.05, 0.96), (0.76, 0.9)], 'svetlo', 'svetla', odsazeni=o * 3.5, zrcadlit=True)
        st.nalepka(1, kruh(0.93, 0.865, 0.05, 10 if plna else 6), 'svetlo', 'svetla', odsazeni=o * 3.5, zrcadlit=True)
        st.nalepka(1, zaobleny(1.06, 0.82, 1.12, 0.92, 0.02, n), 'obrysove', 'svetla', odsazeni=o * 3.5, zrcadlit=True)
    # Tmavý kryt nárazníku přes celou šířku čela s místem pro značku (E141, odpadne po silném nárazu).
    st.nalepka(1, zaobleny(-1.18, 0.3, 1.18, 0.58, 0.06, n), 'cerna', 'kryt-narazniku', odsazeni=o * 1.2)
    st.nalepka(1, zaobleny(-0.24, 0.38, 0.24, 0.5, 0.01, n), 'bila', 'kryt-narazniku', odsazeni=o * 2.5)
    if plna:
        for x in (-0.62, 0.12):
            st.pruh(1, [(x, 1.24), (x + 0.42, 1.95)], 0.022, 'cerna', odsazeni=0.01)
    # Záď: sdružené svítilny v rozích, značka a mřížka motoru.
    st.nalepka(-1, zaobleny(0.86, 0.5, 1.17, 1.32, 0.05, n), 'cerna', odsazeni=o * 1.5, zrcadlit=True)
    st.nalepka(-1, zaobleny(0.9, 1.04, 1.13, 1.27, 0.03, n), 'koncove', 'svetla', odsazeni=o * 3, zrcadlit=True)
    st.nalepka(-1, zaobleny(0.9, 0.8, 1.13, 1.0, 0.03, n), 'obrysove', 'svetla', odsazeni=o * 3, zrcadlit=True)
    st.nalepka(-1, zaobleny(0.9, 0.56, 1.13, 0.76, 0.03, n), 'koncove' if plna else 'cerna', 'svetla', odsazeni=o * 3, zrcadlit=True)
    # Zadní kryt nárazníku jen v plném modelu: lehký model musí zůstat pod počtem trojúhelníků vozu z kódu.
    if plna:
        st.nalepka(-1, zaobleny(-1.18, 0.3, 1.18, 0.48, 0.05, n), 'cerna', 'kryt-narazniku', odsazeni=o * 1.2)
    st.nalepka(-1, zaobleny(-0.27, 0.52, 0.27, 0.66, 0.02, n), 'cerna', odsazeni=o * 1.5)
    st.nalepka(-1, zaobleny(-0.24, 0.54, 0.24, 0.64, 0.01, n), 'bila', odsazeni=o * 2.5)
    if plna:
        for i in range(4):
            y = 1.16 + i * 0.09
            st.nalepka(-1, zaobleny(-0.62, y, 0.62, y + 0.035, 0.012, 1), 'cerna', odsazeni=o * 1.5)
        st.nalepka(-1, zaobleny(-0.25, 2.43, 0.25, 2.47, 0.015, 1), 'koncove', 'svetla', odsazeni=o * 3)


def zrcatka_bus(st, X, polovina, plna):
    """Zrcátka „králičí uši“ před čelním sklem."""
    k = st.k('zrcatka')
    for s in (-1, 1):
        if plna:
            body = [(s * (X - 0.06), 2.66, polovina - 0.42), (s * (X + 0.06), 2.66, polovina - 0.05), (s * (X + 0.1), 2.56, polovina + 0.12)]
            for a, b in zip(body, body[1:]):
                valec(k, a, b, 0.018, 6, 'cerna', konce=(False, False))
            skrinka(k, (s * (X + 0.11), 2.36, polovina + 0.14), (0.11, 0.36, 0.17), 0.045, 'cerna', 2)
        else:
            k.kvadr((s * (X + 0.02), 2.64, polovina - 0.18), (0.05, 0.05, 0.5), 'cerna')
            k.kvadr((s * (X + 0.11), 2.36, polovina + 0.12), (0.1, 0.36, 0.16), 'cerna')


def vybava_autobusu(st, y, plna):
    k = st.k()
    if plna:
        skrinka(k, (0, y + 0.032, -1.74), (1.72, 0.064, 3.2), 0.03, 'bila', 2, 0.05)
        for z in (-2.87, -2.73, -2.59, -2.45, -2.31, -2.17):
            k.kvadr((0, y + 0.065, z), (0.9, 0.004, 0.044), 'cerna')
        k.kvadr((0, y + 0.02, 1.9), (0.7, 0.04, 0.7), 'strecha')
    else:
        k.kvadr((0, y + 0.032, -1.74), (1.72, 0.064, 3.2), 'bila', 0.97, bez=('dole',))


def vybava_trolejbusu(st, y, polovina, z0, plna):
    """Kryt trakční výzbroje, základy a tyče sběračů s lanky ke stahovačům na zádi."""
    k = st.k()
    if plna:
        skrinka(k, (0, y + 0.185, 3.02), (1.68, 0.37, 2.6), 0.09, 'bila', 3, 0.12)
        for s in (-1, 1):
            for i in range(7):
                k.kvadr((s * 0.42, y + 0.372, 2.34 + i * 0.22), (0.38, 0.006, 0.077), 'kov')
    else:
        k.kvadr((0, y + 0.185, 3.02), (1.68, 0.37, 2.6), 'bila', 0.9, bez=('dole',))
    for s in (-1, 1):
        x, hrot = s * 0.34, s * 0.43
        for z in (-0.25, 0.79):
            if plna:
                k.kvadr((x, y + 0.08, z), (0.19, 0.16, 0.19), 'cerna')
                k.kvadr((x, y + 0.14, z), (0.27, 0.045, 0.27), 'bila')
            else:
                # Lehká úroveň: patka jako jeden kvádr, aby se třetí dveře (E140) vešly do dnešního počtu.
                k.kvadr((x, y + 0.0815, z), (0.27, 0.163, 0.27), 'cerna', bez=('dole',))
        # Spodky dílů na střeše nejsou ze země vidět, lehká úroveň je vynechá.
        bez = () if plna else ('dole',)
        k.kvadr((x, y + 0.24, 0.25), (0.34, 0.13, 1.46), 'kov', 0.91, bez=bez)
        k.kvadr((x, y + 0.37, 0.52), (0.25, 0.21, 0.42), 'cerna', bez=bez)
        n = 8 if plna else 5
        valec(k, (x, y + 0.42, 0.52), (hrot, 5.36, -polovina + 0.06), 0.066, n, 'kov', r2=0.036)
        valec(k, (x, y + 0.3, -0.39), (x, y + 0.84, -0.93), 0.078, n, 'cerna', r2=0.052)
        k.kvadr((hrot, 5.39, -polovina - 0.01), (0.095, 0.09, 0.4), 'cerna', 0.78)
        naviják = s * 0.63
        k.kvadr((naviják, 1.55, -polovina), (0.31, 0.36, 0.14), 'kov', 0.88)
        if plna:
            valec(k, (hrot, 5.35, -polovina - 0.14), (naviják, 1.64, -polovina - 0.08), 0.009, 4, 'cerna', konce=(False, False))
    if plna:
        # Mřížka chlazení výzbroje vzadu na obou bocích.
        for s in (-1, 1):
            for i in range(4):
                rovina(k, ramec_boku(s, BUS['X']), [zaobleny(z0 + 0.2, 0.7 + i * 0.064, z0 + 0.62, 0.726 + i * 0.064)], 'cerna', 0.003)


def kridlo_bus(kus, X, zc, plna, styl='bus', strana=-1, posun=0.021):
    """Prosklené křídlo dveří autobusu a trolejbusu: černý rám, sklo, u autobusu dělené příčkou."""
    sirka, y0, y1 = BUS['dvere']
    s = strana
    w = sirka / 2 - 0.024
    za, zb = zc - w / 2, zc + w / 2
    xo, xi = s * (X + posun), s * (X + posun - 0.03)
    n = 2 if plna else 0
    if styl == 'bus':
        skla = [zaobleny(za + 0.05, y0 + 0.13, zb - 0.05, 1.02, 0.035, n), zaobleny(za + 0.05, 1.09, zb - 0.05, y1 - 0.07, 0.035, n)]
    else:
        skla = [zaobleny(za + 0.045, y0 + 0.18, zb - 0.045, y1 - 0.075, 0.035, n)]
    for x, smer in ((xo, s), (xi, -s))[: 2 if plna else 1]:
        ramec = (lambda a, b, x=x: Vector((x, b, a)), (smer, 0, 0))
        rovina(kus, ramec, [zaobleny(za, y0, zb, y1)] + [list(reversed(sk)) for sk in skla], 'cerna')
        for sk in skla:
            rovina(kus, ramec, [sk], 'sklo', 0.002)
        if styl != 'bus':
            rovina(kus, ramec, [zaobleny(za + 0.06, 1.18, zb - 0.06, 1.22, 0.01, n)], 'kov', 0.004)
    for z, smer in ((za, -1), (zb, 1)):
        kus.plocha([(xo, y0, z), (xi, y0, z), (xi, y1, z), (xo, y1, z)], (0, 0, smer), 'guma')
    kus.plocha([(xo, y1, za), (xi, y1, za), (xi, y1, zb), (xo, y1, zb)], (0, 1, 0), 'guma')


# ------------------------------------------------------------------------------- Tatra T3R.PLF ---

# Rozměry jako makeTatraCar v src/entities/transit-models.js a TATRA_CABIN v src/game/tram-cabin.js.
TATRA = {
    'X': 1.24,
    'delka': 15.1,
    'vrch': 2.79,
    'strecha': [(2.85, 0.994), (2.92, 0.978), (2.99, 0.945), (3.06, 0.9), (3.12, 0.845), (3.16, 0.785), (3.185, 0.715)],
    'dvere': [6.02, 0.09, -5.96],
    'schody': [0.78, 0.36, 0.78],
    'sirka_dveri': 1.2,
    'vrch_dveri': 2.74,
    'podvozky': [3.2, -3.2],
}
# Vyklenuté čelo T3: oblé v půdorysu, čelní sklo skloněné, nahoře přechází v kopuli střechy.
# Cedule hry leží nad sklem: y 2,77–3,05 m, z 7,28–7,22 m od středu vozu.
TATRA_CELO = Celo(
    [
        (0.5, 0.88, 0.17, 0.16, 0.3, 0.26),
        (0.75, 0.96, 0.06, 0.2, 0.32, 0.3),
        (0.99, 1.0, 0.015, 0.22, 0.33, 0.32),
        (1.095, 1.0, 0.0, 0.22, 0.33, 0.32),
        (1.62, 1.0, 0.0, 0.22, 0.33, 0.32),
        (1.81, 1.0, 0.03, 0.22, 0.33, 0.32),
        (2.62, 1.0, 0.27, 0.2, 0.32, 0.3),
        (2.79, 1.0, 0.3, 0.19, 0.3, 0.28),
        (2.99, 1.0, 0.34, 0.17, 0.27, 0.24),
        (3.185, 1.0, 0.49, 0.12, 0.2, 0.15),
    ]
)
TATRA_RADY = [0.5, 0.75, 0.99, 1.095, 1.31, 1.62, 1.81, 2.2, 2.62]
# Čelní sklo Tatry z pohledu na čelo (nálepka na čele). V plné úrovni je pod ním v čele otvor do kabiny.
TATRA_SKLO = [(-1.04, 1.88), (1.04, 1.88), (0.97, 2.53), (0.88, 2.61), (-0.88, 2.61), (-0.97, 2.53)]


def tatra_propad(z):
    """Pokles pásu oken a podlahy u prostředních dveří (snížený nástup)."""
    return 0.26 * omez((2.68 - abs(z)) / 1.06, 0, 1)


def tatra_spodek(z):
    """Spodní hrana boku; nad podvozky těsně pod podlahou vozu (0,82 m), aby podlaha nevyčnívala."""
    return 0.8 if 2.68 < abs(z) < 4.48 else 0.5 - tatra_propad(z) * 0.78


def barva_tatra(y, druh, t):
    if y < 0.99:
        return 'zluta'
    if y < 1.095:
        return 'bila'
    if y < 1.62:
        return 'zluta'
    if y < 2.79:
        return 'seda'
    return 'zluta' if y < 2.995 else 'strecha'


def stav_tatra(plna):
    t = TATRA
    st = Stavba(plna)
    X, vrch = t['X'], t['vrch']
    profil = Profil(X, vrch, t['strecha'], lehka=not plna)
    polovina = t['delka'] / 2
    meze = {s: st.celo(s, profil, polovina, TATRA_CELO, barva_tatra, TATRA_RADY, spodek='cerna', otvor=TATRA_SKLO if s > 0 else None) for s in (1, -1)}
    z0, z1 = -(polovina - meze[-1][0]), polovina - meze[1][0]
    barvy = ['zluta' if y1 <= 2.995 else 'strecha' for (_, _), (y1, _) in zip(profil.radky, profil.radky[1:])]
    st.strecha(profil, lambda i: -(polovina - meze[-1][i]), lambda i: polovina - meze[1][i], barvy, 'strecha')
    pruh = lambda z: 0.99 - tatra_propad(z)  # noqa: E731
    pasy = [
        (tatra_spodek, pruh, 'zluta'),
        (pruh, lambda z: pruh(z) + 0.105, 'bila'),
        (lambda z: pruh(z) + 0.105, lambda z: pruh(z) + 0.62, 'zluta'),
    ]
    pas_oken = (lambda z: pruh(z) + 0.62, vrch, 'seda')
    zlomy = [-4.48, -2.68, -1.62, 1.62, 2.68, 4.48]
    pul = t['sirka_dveri'] / 2
    for s in (1, -1):
        otvory = [(z - pul, z + pul, schod, t['vrch_dveri']) for z, schod in zip(t['dvere'], t['schody'])] if s < 0 else []
        okna = []
        zacatek = z0
        for a, b, _, _ in sorted(otvory) + [(z1, z1, 0, 0)]:
            if a - zacatek > 0.5:
                okna += rada_oken(
                    zacatek,
                    a,
                    1.6,
                    0.184,
                    lambda z: 1.72 - tatra_propad(z) * 0.55,
                    2.72,
                    0.08,
                    ram=0.045,
                    ram_skupina='guma',
                    pricky=((2.37, 2.4),),
                    pricka_skupina='strecha',
                )
            zacatek = b
        st.bok(s, X, z0, z1, pasy, pas_oken, okna, otvory, zlomy=zlomy)
        for (za, zb, schod, vrch_d), i in zip(otvory, range(3)):
            st.nastupni_prostor(s, X, za, zb, schod, vrch_d, hloubka=0.8)
            if i != 1:
                st.k().kvadr((s * (X - 0.18), schod - 0.18, (za + zb) / 2), (0.34, 0.045, zb - za - 0.09), 'kov')
                st.k().kvadr((s * (X - 0.18), (schod - 0.18 + tatra_spodek((za + zb) / 2)) / 2, (za + zb) / 2), (0.3, max(0.02, schod - 0.18 - tatra_spodek((za + zb) / 2)), zb - za - 0.12), 'cerna', bez=('nahore', 'dole'))
    spodek_skrine(st, X, z0, z1, plna)
    for z in t['podvozky']:
        st.k().kvadr((0, 0.39, z), (1.77, 0.28, 1.98), 'cerna')
        for x in (-0.75, 0.75):
            for dz in (-0.95, 0.95):
                kolo(st.k(), (x, 0.345, z + dz), 0.345, 0.14, 1 if x > 0 else -1, 14 if plna else 8, plna, pneu='kov', ocel=True)
        if plna:
            for x in (-0.95, 0.95):
                st.k().kvadr((x, 0.42, z), (0.12, 0.18, 2.1), 'cerna')
    sberac(st, profil.temeno, 3.21, plna)
    if plna:
        skrinka(st.k(), (0, profil.temeno + 0.07, 5.55), (0.93, 0.14, 0.87), 0.04, 'strecha', 2, 0.04)
        skrinka(st.k(), (0, profil.temeno + 0.085, -2.57), (1.04, 0.17, 2.24), 0.05, 'strecha', 2, 0.05)
    else:
        st.k().kvadr((0, profil.temeno + 0.07, 5.55), (0.93, 0.14, 0.87), 'strecha', 0.88, bez=('dole',))
        st.k().kvadr((0, profil.temeno + 0.085, -2.57), (1.04, 0.17, 2.24), 'strecha', 0.9, bez=('dole',))
    for s in (1, -1):
        st.k().kvadr((0, 0.62, s * (polovina + 0.08)), (0.25, 0.14, 0.76), 'kov')
        st.k().kvadr((0, 0.62, s * (polovina + 0.48)), (0.31, 0.17, 0.17), 'cerna')
    svetla_tatry(st, plna)
    for x in (-1, 1):
        st.k().kvadr((x * 1.29, 2.36, 6.82), (0.22, 0.045, 0.09), 'cerna')
        st.k().kvadr((x * 1.39, 2.24, 6.83), (0.11, 0.26, 0.1), 'cerna')
    dvere = [(z - pul, z + pul, schod, t['vrch_dveri']) for z, schod in zip(t['dvere'], t['schody'])]
    st.rozvrh = {'X': X, 'polovina': polovina, 'z0': z0, 'z1': z1, 'dvere': {-1: dvere}}
    if plna:
        kabina_tatry(st, polovina, z1)
    return st


def spodek_skrine(st, X, z0, z1, plna):
    """Spodek Tatry: dno ve třech výškách a svislé čelní stěny výřezů nad podvozky."""
    k = st.k()
    useky = [(z0, -4.48), (-4.48, -2.68), (-2.68, 2.68), (2.68, 4.48), (4.48, z1)]
    for a, b in useky:
        y = tatra_spodek((a + b) / 2)
        if abs((a + b) / 2) < 2.68:
            y = 0.5 - 0.26 * 0.78
        st.podlaha_zespodu(X - 0.02, y, a, b)
    for z in (-4.48, -2.68, 2.68, 4.48):
        smer = 1 if z in (-4.48, 2.68) else -1
        k.plocha([(X, 0.5, z), (-X, 0.5, z), (-X, 0.84, z), (X, 0.84, z)], (0, 0, smer), 'cerna')


def svetla_tatry(st, plna):
    o = st.odsazeni
    n = 16 if plna else 8
    for s in (1, -1):
        predek = s > 0
        # Vpředu v plné úrovni je pod sklem otvor do kabiny: guma je jen rámeček a sklo je díl kabina-sklo.
        kabina = predek and plna
        st.nalepka(s, [(-1.09, 1.83), (1.09, 1.83), (1.02, 2.56), (0.91, 2.65), (-0.91, 2.65), (-1.02, 2.56)] if predek else [(-0.86, 1.9), (0.86, 1.9), (0.8, 2.5), (0.7, 2.58), (-0.7, 2.58), (-0.8, 2.5)], 'guma', odsazeni=o, bez=TATRA_SKLO if kabina else None)
        st.nalepka(s, TATRA_SKLO if predek else [(-0.82, 1.94), (0.82, 1.94), (0.76, 2.47), (0.67, 2.54), (-0.67, 2.54), (-0.76, 2.47)], 'sklo', 'kabina-sklo' if kabina else 'karoserie', odsazeni=o * 2)
        st.nalepka(s, kruh(0.69, 1.31, 0.143, n), 'kov' if plna else 'cerna', odsazeni=o * 2, zrcadlit=True)
        st.nalepka(s, kruh(0.69, 1.31, 0.106 if predek else 0.075, n), 'svetlo' if predek else 'koncove', 'svetla', odsazeni=o * 3.5, zrcadlit=True)
        st.nalepka(s, kruh(1.0, 1.48, 0.035, 8 if plna else 5), 'obrysove', 'svetla', odsazeni=o * 3, zrcadlit=True)
        if predek and plna:
            st.pruh(s, [(0.36, 1.9), (0.74, 2.24)], 0.022, 'cerna', odsazeni=0.012, zrcadlit=True)


def kridlo_tatra(kus, plna):
    """Jeden díl skládacích dveří Tatry: výška 1 (hra ho natáhne na výšku dveří), šířka čtvrtiny dveří."""
    sirka = TATRA['sirka_dveri'] / 4
    if not plna:
        kus.kvadr((0, 0.5, 0), (0.045, 1, sirka - 0.009), 'zluta', bez=('dole', 'nahore'))
        for s in (-1, 1):
            rovina(kus, (lambda a, b, s=s: Vector((s * 0.0225, b, a)), (s, 0, 0)), [zaobleny(-0.073, 0.14, 0.073, 0.91)], 'sklo', 0.0015)
        return
    kus.kvadr((0, 0.5, 0), (0.037, 1, sirka - 0.009), 'guma')
    kus.kvadr((0, 0.5, 0), (0.045, 0.965, sirka - 0.032), 'zluta')
    for s in (-1, 1):
        for ya, yb in ((0.54, 0.91), (0.14, 0.49)):
            rovina(kus, (lambda a, b, s=s: Vector((s * 0.0225, b, a)), (s, 0, 0)), [zaobleny(-0.073, ya, 0.073, yb, 0.02, 2 if plna else 0)], 'sklo', 0.0015)


# -------------------------------------------------------------------------------------- interiér ---

# Vnitřní líc boční stěny leží v x = ±(X − TL); okna pro pohled zevnitř těsně za sklem boku.
TL = 0.07
SEDADLO_X = 0.81  # sedadla hry (tram-cabin.js) leží v x = ±0,81
MADLO_X = 0.55

# Vnitřek vozů. Podlaha: výška nebo pásma [(z od, z do, y)]; strop: (hrana u stěny, vrchol uprostřed);
# konce: druh čelní stěny a její z (kabina řidiče, kloub s průchodem, záď s oknem, stanoviště řidiče
# autobusu bez stěny); rady: z řad sedadel z tram-cabin.js (nebo sedadla [(x, z)] po stranách);
# podesty: podvozky pod podestou sedadel.
INTERIERY = {
    'tram-predni': {
        'podlaha': 0.36,
        'strop': (2.6, 2.75),
        'konce': {1: ('kabina', 3.29), -1: ('kloub', None)},
        'rady': [-1.9, -0.85, 0.2, 1.25],
        'podesty': [0.47],
        'sedadlo': 'sedadlo',
    },
    'tram-stredni': {
        'podlaha': 0.36,
        'strop': (2.6, 2.75),
        'konce': {1: ('kloub', None), -1: ('kloub', None)},
        'rady': [-3.6, -2.5, -1.4, 1.4, 2.5, 3.6],
        'podesty': [2.79, -2.79],
        'sedadlo': 'sedadlo',
    },
    'tram-zadni': {
        'podlaha': 0.36,
        'strop': (2.6, 2.75),
        'konce': {1: ('kloub', None), -1: ('kabina', -3.29)},
        'rady': [-1.25, -0.2, 0.85, 1.9],
        'podesty': [-0.47],
        'sedadlo': 'sedadlo',
    },
    # T3R.PLF: vysoká podlaha nad podvozky, uprostřed snížená část se dvěma schody na každé straně.
    'tatra': {
        'podlaha': [(-1.2, -1.0, 0.635), (-1.0, 1.0, 0.45), (1.0, 1.2, 0.635)],
        'vysoka': 0.82,
        'strop': (2.76, 2.98),
        'konce': {1: ('kabina', 6.72), -1: ('zad', -6.77)},
        'rady': [-4.9, -3.85, -2.8, -1.75, 1.55, 2.6, 3.65, 4.7],
        'sedadlo': 'sedadlo',
    },
    'bus': {
        'podlaha': 0.34,
        'strop': (2.52, 2.62),
        'konce': {1: ('ridic', 5.1), -1: ('zad', None)},
        # Přepážka za sedačkou řidiče (E147, do E146 byla v z = 5,1 m před palubní deskou).
        'prepazka': 4.2,
        'plosina': -5.15,
        'rady': [-3.07, -1.95, 0.63, 1.76, 2.94],
        'sedadlo': 'sedadlo-bus',
    },
    # Trolejbus má sedadla jinak na každé straně (tram-cabin.js, E140): u dveří jen mezi nimi,
    # naproti prostředním dveřím volná plocha a na druhé straně sedadlo na zadní plošině.
    'trolejbus': {
        'podlaha': 0.34,
        'strop': (2.52, 2.62),
        'konce': {1: ('ridic', 5.0), -1: ('zad', None)},
        'prepazka': 4.2,
        'plosina': -5.15,
        'sedadla': [(-SEDADLO_X, z) for z in (-3.0, -1.9, -0.75, 1.95, 3.1)]
        + [(SEDADLO_X, z) for z in (-4.6, -3.0, -1.9, 1.95, 3.1)],
        'sedadlo': 'sedadlo-bus',
    },
}
# Kryt kola uvnitř autobusu a trolejbusu: od x = 0,8 m ke stěně, nahoře nad pneumatikou a podběhem.
KRYT_KOLA = (0.8, 1.04, 0.56)


def sedadla_vozu(cfg):
    """Sedadla [(x, z)]: řady na obou stranách, nebo rozmístění po stranách (trolejbus)."""
    if 'sedadla' in cfg:
        return cfg['sedadla']
    return [(x, z) for z in cfg['rady'] for x in (-SEDADLO_X, SEDADLO_X)]


def tyce_vozu(cfg):
    """Svislé tyče [(x, z)] 33 cm za opěradlem každého druhého sedadla od zádi."""
    if 'sedadla' in cfg:
        tyce = []
        for s in (-1, 1):
            zs = sorted(z for x, z in cfg['sedadla'] if x * s > 0)
            tyce += [(s * MADLO_X, z - 0.33) for z in zs[::2]]
        return tyce
    return [(x, z - 0.33) for z in cfg['rady'][::2] for x in (-MADLO_X, MADLO_X)]


def pasma_podlahy(cfg, za, zb):
    """Pásma podlahy [(z od, z do, y)] pokrývající celý vnitřek od za do zb."""
    if not isinstance(cfg['podlaha'], list):
        return [(za, zb, cfg['podlaha'])]
    pasma, z = [], za
    for a, b, y in cfg['podlaha']:
        if a > z:
            pasma.append((z, a, cfg['vysoka']))
        pasma.append((a, b, y))
        z = b
    if zb > z:
        pasma.append((z, zb, cfg['vysoka']))
    return pasma


def vyska_podlahy(pasma, z):
    return next((y for a, b, y in pasma if a - 1e-6 <= z <= b + 1e-6), pasma[-1][2])


def profil_stropu(xs, yh, ys):
    """Příčný profil stropu zprava doleva: od hrany u stěny přes zaoblení k vrcholu a zpět."""
    prava = [(xs, yh), (xs - 0.1, yh + (ys - yh) * 0.55), (xs - 0.32, ys - 0.012), (0.0, ys)]
    return prava + [(-x, y) for x, y in reversed(prava[:-1])]


def strop(kus, profil, za, zb, skupina='stena'):
    """Strop protažený od za do zb s hladkými normálami mířícími dolů do vozu."""
    normaly = []
    for i in range(len(profil)):
        n = Vector((0.0, 0.0, 0.0))
        for j, k in ((i - 1, i), (i, i + 1)):
            if 0 <= j and k < len(profil):
                dx, dy = profil[k][0] - profil[j][0], profil[k][1] - profil[j][1]
                n += Vector((-dy, dx, 0.0)).normalized()
        normaly.append(n.normalized())
    zadni = [kus.vrchol((x, y, za), n, skupina) for (x, y), n in zip(profil, normaly)]
    predni = [kus.vrchol((x, y, zb), n, skupina) for (x, y), n in zip(profil, normaly)]
    for i in range(len(profil) - 1):
        kus.ctyrka(zadni[i], zadni[i + 1], predni[i + 1], predni[i])


def stena_s_okny(kus, s, x, a, b, y0, y1, okna, skupina='stena'):
    """Vnitřní líc boku x = s · x mezi a a b s otvory oken; okno přes okraj úseku vytvoří zářez."""
    ramec = (lambda zz, yy: Vector((s * x, yy, zz)), (-s, 0, 0))
    obrys = [(a, y0), (b, y0)]
    for o in sorted((o for o in okna if o.za < b < o.zb), key=lambda o: o.ya):
        obrys += [(b, o.ya), (o.za, o.ya), (o.za, o.yb), (b, o.yb)]
    obrys += [(b, y1), (a, y1)]
    for o in sorted((o for o in okna if o.za < a < o.zb), key=lambda o: -o.ya):
        obrys += [(a, o.yb), (o.zb, o.yb), (o.zb, o.ya), (a, o.ya)]
    diry = [list(reversed(o.obrys(1))) for o in okna if o.za >= a and o.zb <= b]
    rovina(kus, ramec, [vycisti(obrys)] + diry, skupina)


def osteni_okna(kus, s, x_vnitrni, x_sklo, obrys, skupina='stena'):
    """Ostění okna od vnitřního líce stěny ke sklu; normály míří do otvoru."""
    for (za, ya), (zb, yb) in zip(obrys, obrys[1:] + obrys[:1]):
        n = Vector((0.0, zb - za, -(yb - ya)))
        if n.length < 1e-9:
            continue
        kus.plocha([(s * x_vnitrni, ya, za), (s * x_vnitrni, yb, zb), (s * x_sklo, yb, zb), (s * x_sklo, ya, za)], n, skupina)


def deska(kus, x, w, p0, p1, tl, predni, zadni):
    """Deska šířky w (v x) od spodní hrany p0 = (y, z) k horní p1, tloušťky tl; líc predni míří k +z."""
    dy, dz = p1[0] - p0[0], p1[1] - p0[1]
    d = math.hypot(dy, dz)
    ny, nz = -dz / d, dy / d
    if nz < 0:
        ny, nz = -ny, -nz
    rohy = {}
    for sx in (-1, 1):
        for i, (py, pz) in enumerate((p0, p1)):
            for f in (-1, 1):
                rohy[(sx, i, f)] = (x + sx * w / 2, py + f * ny * tl / 2, pz + f * nz * tl / 2)
    r = rohy
    kus.plocha([r[(-1, 0, 1)], r[(1, 0, 1)], r[(1, 1, 1)], r[(-1, 1, 1)]], (0, ny, nz), predni)
    kus.plocha([r[(-1, 0, -1)], r[(1, 0, -1)], r[(1, 1, -1)], r[(-1, 1, -1)]], (0, -ny, -nz), zadni)
    kus.plocha([r[(-1, 1, -1)], r[(1, 1, -1)], r[(1, 1, 1)], r[(-1, 1, 1)]], (0, dy / d, dz / d), zadni)
    for sx in (-1, 1):
        kus.plocha([r[(sx, 0, -1)], r[(sx, 0, 1)], r[(sx, 1, 1)], r[(sx, 1, -1)]], (sx, 0, 0), zadni)


def sedadlo(kus, x, y0, z, skupina, zvyseni=0.0):
    """Sedadlo pro jednoho čelem k +z: čalouněný sedák a opěradlo na tmavé skořepině, noha a madlo."""
    s = 1 if x > 0 else -1
    y = y0 + zvyseni
    w = 0.46
    kus.kvadr((x, y + 0.44, z + 0.02), (w, 0.06, 0.42), skupina, 0.96, bez=('dole',))
    kus.kvadr((x, y + 0.395, z + 0.01), (w - 0.02, 0.03, 0.42), 'cerna', bez=('nahore',))
    deska(kus, x, w, (y + 0.45, z - 0.19), (y + 1.0, z - 0.27), 0.06, skupina, 'cerna')
    if zvyseni == 0.0:
        xn = x - s * 0.15
        valec(kus, (xn, y0, z), (xn, y + 0.38, z), 0.022, 6, 'kov', konce=(False, False))
    # Madlo na horní hraně opěradla u uličky.
    kus.kvadr((x - s * 0.17, y + 1.035, z - 0.27), (0.05, 0.05, 0.05), 'kov')


def zastavka_na_tyci(kus, x, y, z):
    """Červené tlačítko „stop“ na tyči."""
    kus.kvadr((x, y, z), (0.055, 0.075, 0.055), 'koncove')


def displej(kus, z, y):
    """Visací displej s linkou a zastávkou nad uličkou (oranžový text na obou stranách)."""
    kus.kvadr((0.0, y, z), (0.58, 0.14, 0.05), 'cerna')
    for smer in (-1, 1):
        rovina(kus, (lambda a, b, smer=smer: Vector((a, b, z + smer * 0.027)), (0, 0, smer)), [zaobleny(-0.26, y - 0.045, 0.26, y + 0.045)], 'obrysove')


def cela_stena(kus, profil, xs, y0, ze, smer, otvor=None, skupina='stena', dira=None):
    """Příčná stěna v z = ze lícem ke smer · z s obrysem vnitřku; otvor = (x0, x1, y0, y1) průchodu nebo okna,
    dira = obrys (x, y) okna uvnitř stěny."""
    obrys = [(-xs, y0)]
    if otvor and otvor[2] <= y0 + 1e-6:
        x0, x1, _, y1 = otvor
        obrys += [(x0, y0), (x0, y1), (x1, y1), (x1, y0)]
    obrys += [(xs, y0)] + profil
    diry = []
    if otvor and otvor[2] > y0 + 1e-6:
        x0, x1, oy0, oy1 = otvor
        diry.append([(x0, oy0), (x0, oy1), (x1, oy1), (x1, oy0)])
    if dira:
        diry.append(list(reversed(dira)))
    rovina(kus, (lambda a, b: Vector((a, b, ze)), (0, 0, smer)), [vycisti(obrys)] + diry, skupina)


def interier(st, vuz):
    """Vnitřek článku nebo vozu do dílů interier, okna a stropni-svetla plné stavby st."""
    cfg = INTERIERY[vuz]
    r = st.rozvrh
    X, polovina = r['X'], r['polovina']
    xs = X - TL
    k, okna_k, svetla = st.k('interier'), st.k('okna'), st.k('stropni-svetla')
    konce = {}
    for konec, (druh, z) in cfg['konce'].items():
        if z is None:
            z = konec * (polovina - 0.26) if druh == 'kloub' else (r['z1'] if konec > 0 else r['z0'])
        konce[konec] = (druh, z)
    za, zb = konce[-1][1], konce[1][1]
    if konce[1][0] == 'ridic':
        zb = r['z1']
    pasma = pasma_podlahy(cfg, za, zb)
    yh, ys = cfg['strop']
    profil = profil_stropu(xs, yh, ys)

    # Podlaha (o 3 mm níž než podlaha nástupních prostorů karoserie) a schody mezi pásmy.
    for a, b, y in pasma:
        k.plocha([(-xs, y - 0.003, a), (xs, y - 0.003, a), (xs, y - 0.003, b), (-xs, y - 0.003, b)], (0, 1, 0), 'podlaha')
    for (a0, b0, y0), (a1, b1, y1) in zip(pasma, pasma[1:]):
        smer = -1 if y1 > y0 else 1
        lo, hi = min(y0, y1), max(y0, y1)
        k.plocha([(-xs, lo, b0), (xs, lo, b0), (xs, hi, b0), (-xs, hi, b0)], (0, 0, smer), 'kov')

    # Boční stěny s okny, ostění oken a okna pro pohled ven.
    okna = {1: [], -1: []}
    for s, _, o in st.okna:
        if o.zb > za and o.za < zb:
            okna[s].append(o)
    for s in (1, -1):
        dvere = sorted(r['dvere'].get(s, []))
        # Stěna se dělí u dveří a u schodů podlahy; spodní hrana sleduje podlahu, aby nevyčnívala pod bok.
        rezy = sorted({za, zb, *[d[q] for d in dvere for q in (0, 1)], *[p[0] for p in pasma[1:]]})
        for a, b in zip(rezy, rezy[1:]):
            m = (a + b) / 2
            d = next((d for d in dvere if d[0] - 1e-6 <= m <= d[1] + 1e-6), None)
            if d:
                if yh - d[3] > 0.005:
                    k.plocha([(s * xs, d[3], a), (s * xs, d[3], b), (s * xs, yh, b), (s * xs, yh, a)], (-s, 0, 0), 'stena')
                continue
            stena_s_okny(k, s, xs, a, b, vyska_podlahy(pasma, m) - 0.01, yh, [o for o in okna[s] if o.zb > a and o.za < b])
        for o in okna[s]:
            z0, z1 = max(o.za, za), min(o.zb, zb)
            if z0 == o.za and z1 == o.zb:
                obrys = o.obrys(1)
            else:
                obrys = [(z0, o.ya), (z1, o.ya), (z1, o.yb), (z0, o.yb)]
            osteni_okna(k, s, xs, X - 0.006, obrys)
            rovina(okna_k, ramec_boku(s, X - 0.012), [obrys], 'sklo')
            for ya, yb in o.pricky:
                rovina(k, (lambda a, b, s=s: Vector((s * (X - 0.02), b, a)), (-s, 0, 0)), [[(z0, ya), (z1, ya), (z1, yb), (z0, yb)]], o.pricka_skupina)
        # Pevné dveře na protější straně (tramvaj): ostění a guma mezi křídly.
        if s > 0:
            for a, b, y0, y1 in dvere:
                for zz, n in ((a, 1), (b, -1)):
                    k.plocha([(xs, y0, zz), (X - 0.009, y0, zz), (X - 0.009, y1, zz), (xs, y1, zz)], (0, 0, n), 'cerna')
                k.plocha([(xs, y1, a), (X - 0.009, y1, a), (X - 0.009, y1, b), (xs, y1, b)], (0, -1, 0), 'cerna')
                zm = (a + b) / 2
                k.plocha([(X - 0.005, y0, zm - 0.03), (X - 0.005, y0, zm + 0.03), (X - 0.005, y1, zm + 0.03), (X - 0.005, y1, zm - 0.03)], (-1, 0, 0), 'guma')

    # Strop se dvěma pásy světel, madla na držácích a visací displeje u dveří.
    strop(k, profil, za, zb)
    za_s, zb_s = za + 0.3, zb - 0.3
    if konce[1][0] == 'ridic':
        zb_s = konce[1][1] - 0.1
    for x in (-0.48, 0.48):
        svetla.kvadr((x, ys - 0.02, (za_s + zb_s) / 2), (0.1, 0.02, zb_s - za_s), 'stropni', bez=('nahore',))
    y_madla = max(y for _, _, y in pasma) + 1.72
    n_drzaku = max(2, round((zb_s - za_s) / 2.2) + 1)
    for x in (-MADLO_X, MADLO_X):
        valec(k, (x, y_madla, za_s), (x, y_madla, zb_s), 0.017, 6, 'kov')
        for i in range(n_drzaku):
            zd = lerp(za_s + 0.1, zb_s - 0.1, i / (n_drzaku - 1))
            k.kvadr((x, (y_madla + ys) / 2, zd), (0.02, ys - y_madla, 0.02), 'kov', bez=('dole', 'nahore'))
    dvere_z = sorted({round((a + b) / 2, 4) for s in r['dvere'] for a, b, _, _ in r['dvere'][s]})
    for z in dvere_z:
        displej(k, z, ys - 0.14)
    # Tyč u druhé hrany každých dveří (u první ji má nástupní prostor karoserie).
    for a, b, y0, y1 in r['dvere'].get(-1, []):
        valec(k, (-(X - 0.42), y0, a + 0.14), (-(X - 0.42), y1 - 0.05, a + 0.14), 0.02, 6, 'zluta', konce=(False, False))

    # Sedadla na místech z tram-cabin.js; nad koly autobusu na krytu kola.
    kryty = r.get('kola', [])
    x0k, horni_k, pul_k = KRYT_KOLA
    for x, z in sedadla_vozu(cfg):
        y0 = vyska_podlahy(pasma, z)
        nad_kolem = any(abs(z - kz) < pul_k + 0.22 for kz in kryty)
        sedadlo(k, x, y0, z, cfg['sedadlo'], horni_k + 0.06 - 0.47 - y0 if nad_kolem else 0.0)
    # Svislé tyče za opěradly každé druhé řady, s tlačítkem „stop“.
    for x, zt in tyce_vozu(cfg):
        y0 = vyska_podlahy(pasma, zt)
        valec(k, (x, y0, zt), (x, y_madla, zt), 0.018, 6, 'zluta' if vuz in ('bus', 'trolejbus') else 'kov', konce=(False, False))
        zastavka_na_tyci(k, x, y0 + 1.35, zt)

    # Podesty nad podvozky tramvaje a kryty kol autobusu.
    for z in cfg.get('podesty', []):
        for s in (-1, 1):
            k.kvadr((s * (0.55 + xs) / 2, (cfg['podlaha'] + 0.66) / 2, z), (xs - 0.55, 0.66 - cfg['podlaha'], 2.4), 'stena', bez=('dole',))
    for kz in kryty:
        for s in (-1, 1):
            k.kvadr((s * (x0k + xs) / 2, (cfg['podlaha'] + horni_k) / 2, kz), (xs - x0k, horni_k - cfg['podlaha'], 2 * pul_k), 'vnitrek', bez=('dole',))

    # Konce vnitřku.
    for konec, (druh, ze) in konce.items():
        y0 = vyska_podlahy(pasma, ze) - 0.01
        if druh == 'kloub':
            cela_stena(k, profil, xs, y0, ze, -konec, (-0.9, 0.9, y0, 2.35))
            kraj = konec * polovina
            for x, n in ((-0.9, 1), (0.9, -1)):
                k.plocha([(x, y0, ze), (x, y0, kraj), (x, 2.35, kraj), (x, 2.35, ze)], (n, 0, 0), 'guma')
            k.plocha([(-0.9, 2.35, ze), (0.9, 2.35, ze), (0.9, 2.35, kraj), (-0.9, 2.35, kraj)], (0, -1, 0), 'guma')
            k.plocha([(-0.9, y0 + 0.007, ze), (0.9, y0 + 0.007, ze), (0.9, y0 + 0.007, kraj), (-0.9, y0 + 0.007, kraj)], (0, 1, 0), 'kov')
        elif druh == 'kabina':
            # Stěna kabiny a dveře do ní: bez řidičů celé, s řidiči s otvorem okna (E147).
            okno = zaobleny(0.06, y0 + 1.2, 0.55, y0 + 1.86, 0.04)
            dvere = (lambda a, b, ze=ze, konec=konec: Vector((a, b, ze - konec * 0.004)), (0, 0, -konec))
            for kus, dira in ((st.stena_cela, None), (st.stena_s_oknem, okno)):
                cela_stena(kus, profil, xs, y0, ze, -konec, dira=dira)
                rovina(kus, dvere, [zaobleny(-0.05, y0 + 0.01, 0.66, y0 + 1.96, 0.03)] + ([list(reversed(dira))] if dira else []), 'vnitrek')
            rovina(st.sklo_interieru, (lambda a, b, ze=ze, konec=konec: Vector((a, b, ze - konec * 0.008)), (0, 0, -konec)), [okno], 'sklo')
            rovina(k, (lambda a, b, ze=ze, konec=konec: Vector((a, b, ze - konec * 0.004)), (0, 0, -konec)), [zaobleny(-0.62, yh - 0.36, -0.1, yh - 0.14, 0.02)], 'cerna')
            rovina(k, (lambda a, b, ze=ze, konec=konec: Vector((a, b, ze - konec * 0.008)), (0, 0, -konec)), [zaobleny(-0.58, yh - 0.32, -0.14, yh - 0.18, 0.01)], 'obrysove')
        elif druh == 'zad':
            okno = (-0.85, 0.85, 1.55, 2.55) if vuz == 'tatra' else (-0.8, 0.8, 1.35, 2.25)
            cela_stena(k, profil, xs, y0, ze, -konec, okno)
            x0, x1, oy0, oy1 = okno
            rovina(okna_k, (lambda a, b, ze=ze, konec=konec: Vector((a, b, ze + konec * 0.01)), (0, 0, -konec)), [zaobleny(x0, oy0, x1, oy1)], 'sklo')
            if 'plosina' in cfg:
                # Vyvýšená plošina nad motorem až k místu, kam hráč dojde.
                hloubka = cfg['plosina'] - ze
                k.kvadr((0, (y0 + 0.85) / 2, ze + hloubka / 2), (2 * xs, 0.85 - y0, hloubka), 'stena', bez=('dole',))
        else:
            # Stanoviště řidiče autobusu: palubní deska, přepážka za řidičem a nadpraží čelního skla.
            zp = ze
            dvere_vpredu = max(b for _, b, _, _ in r['dvere'][-1])
            if dvere_vpredu <= zp + 0.2:
                k.kvadr((0, (y0 + 1.1) / 2, (zp + 0.2 + zb) / 2), (2 * xs, 1.1 - y0, zb - zp - 0.2), 'cerna', bez=('dole',))
            else:
                # Přední dveře trolejbusu sahají až k čelu: deska jen na straně řidiče, před dveřmi lišta.
                x_pult = -0.3
                k.kvadr(((x_pult + xs) / 2, (y0 + 1.1) / 2, (zp + 0.2 + zb) / 2), (xs - x_pult, 1.1 - y0, zb - zp - 0.2), 'cerna', bez=('dole',))
                k.kvadr(((x_pult - xs) / 2, (y0 + 1.1) / 2, (dvere_vpredu + zb) / 2), (xs + x_pult, 1.1 - y0, zb - dvere_vpredu), 'cerna', bez=('dole',))
            k.kvadr(((0.2 + xs) / 2, (y0 + 1.55) / 2, cfg['prepazka']), (xs - 0.2, 1.55 - y0, 0.03), 'stena', bez=('dole',))
            cela_stena(k, profil, xs, 2.3, zb, -1)


# ------------------------------------------------------------------- stanoviště řidiče (E147) ---

# Kabina řidiče se staví v souřadnici u = vzdálenost od středu vozu ke konci s kabinou (z = s · u).
# Zvenku je kabina vidět průhledným sklem, proto má vlastní stěny, podlahu a strop: karoserie se zevnitř
# nekreslí (jen líc) a za sklem by bylo vidět skrz vůz. Pomocné body (sedák, úchopy rukou, chodidla, podlaha
# a strop kabiny) čte hra z dat GLB (extras sítě vuz-plna) a posadí podle nich řidiče.
VNITREK_NOSU = 0.04  # odsazení stěn kabiny od vnější plochy čela


def obrys_kabiny(celo, X, ys, d_sev, xs, ins=VNITREK_NOSU, n_roh=4, n_celo=4):
    """Půdorys vnitřku nosu vozu ve výškách ys: [(x, d, druh, t)] zprava (šev boku) přes střed doleva.

    Body jsou odsazené o ins dovnitř a platí ve všech výškách ys (bere se nejužší a nejkratší čelo).
    d je vzdálenost od konce vozu, šev boku leží v d_sev a x = xs.
    """
    rady = [body_cela(y, X, 1.0, celo, n_roh, n_celo) for y in ys]
    prava = [(xs, d_sev, 'sev', 1.0)]
    for j in range(len(rady[0])):
        x = min(r[j][0] for r in rady)
        d = max(r[j][1] for r in rady)
        prava.append((min(xs, max(0.0, x - ins)) if x > 1e-9 else 0.0, d + ins, rady[0][j][2], rady[0][j][3]))
    return prava + [(-x, d, dr, t) for x, d, dr, t in reversed(prava[:-1])]


def plocha_kabiny(kus, s, obrys, konec, y, u_od, smer_y, skupina, zadni=None):
    """Vodorovná plocha ve výšce y od u_od k nosu vozu (podlaha, strop, deska); zadni = vlastní zadní hrana [(x, u)]."""
    body = [(x, konec - d) for x, d, _, _ in obrys if konec - d > u_od + 0.01]
    if len(body) < 2:
        return
    zadni = zadni or [(body[-1][0], u_od), (body[0][0], u_od)]
    obrys2 = vycisti(body + zadni)
    rovina(kus, (lambda a, b: Vector((a, y, s * b)), (0, smer_y, 0)), [obrys2], skupina)


def stena_kabiny(kus, s, xs, u_od, u_do, y0, y1, okna, dvere=(), skupina='stena'):
    """Boční stěny kabiny x = ±xs mezi u_od a u_do s otvory oken a bez úseků s dveřmi (dvere: [(z od, z do)] na straně −x)."""
    for strana in (1, -1):
        a, b = sorted((s * u_od, s * u_do))
        useky = [(a, b)]
        if strana < 0:
            for da, db in dvere:
                useky = [u for za, zb in useky for u in ((za, min(zb, da)), (max(za, db), zb)) if u[1] - u[0] > 0.02]
        for za, zb in useky:
            o = [o for st_, _, o in okna if st_ == strana and o.zb > za and o.za < zb]
            stena_s_okny(kus, strana, xs, za, zb, y0, y1, o, skupina)


def rohy_kabiny(kus, s, obrys, konec, y0, y1, t_sklo, skupina='stena'):
    """Svislé stěny podél neprosklených rohů nosu (šev a roh s t > t_sklo) od podlahy ke stropu."""
    def neprosklene(bod):
        return bod[2] == 'sev' or (bod[2] == 'roh' and bod[3] > t_sklo)

    strany = []
    prava = []
    for bod in obrys:
        if not neprosklene(bod):
            break
        prava.append(bod)
    leva = []
    for bod in reversed(obrys):
        if not neprosklene(bod):
            break
        leva.append(bod)
    strany = [prava, leva]
    for rada in strany:
        for (xa, da, _, _), (xb, db, _, _) in zip(rada, rada[1:]):
            ua, ub = konec - da, konec - db
            # Normála míří do kabiny (k ose vozu).
            nx, nu = ub - ua, -(xb - xa)
            if nx * (xa + xb) > 0:
                nx, nu = -nx, -nu
            kus.plocha([(xa, y0, s * ua), (xb, y0, s * ub), (xb, y1, s * ub), (xa, y1, s * ua)], (nx, 0, s * nu), skupina)


def zadni_stena(kus, s, xs, u, y0, y1, skupina, otvor=None):
    """Příčná stěna kabiny v u lícem do kabiny (k +u); otvor = obrys (x, y) okna."""
    smycky = [[(-xs, y0), (xs, y0), (xs, y1), (-xs, y1)]]
    if otvor:
        smycky.append(list(reversed(otvor)))
    rovina(kus, (lambda a, b: Vector((a, b, s * u)), (0, 0, s)), smycky, skupina)


# Chodidla řidiče stojí 33 cm před středem sedáku: lýtka skoro svisle, stehna mírně skloněná (E147).
NOHY = 0.33


def sedacka_ridice(kus, s, x, y0, u_zad, vyska=0.5):
    """Sedačka řidiče čelem k +u: sedák na sloupku, opěradlo skloněné o 6° dozadu a hlavová opěrka (40 trojúhelníků).

    Opěradlo a opěrka zůstávají před u_zad − 0,03, aby v krátké kabině Tatry nepronikly stěnou kabiny.
    """
    y = y0 + vyska
    w = 0.5
    zc = s * (u_zad + 0.28)
    kus.kvadr((x, y - 0.045, zc), (w, 0.09, 0.44), 'vnitrek', 0.96, bez=('dole',))
    kus.kvadr((x, (y0 + y - 0.09) / 2, zc), (0.3, y - 0.09 - y0, 0.3), 'cerna', bez=('dole', 'nahore'))
    predni, zadni = ('vnitrek', 'cerna') if s > 0 else ('cerna', 'vnitrek')
    deska(kus, x, w, (y - 0.03, s * (u_zad + 0.08)), (y + 0.6, s * (u_zad + 0.01)), 0.08, predni, zadni)
    kus.kvadr((x, y + 0.73, s * (u_zad - 0.01)), (0.3, 0.2, 0.08), 'vnitrek')
    return {'sedak': [x, y, zc], 'zada': s * (u_zad + 0.12)}


def pult_tramvaje(kus, s, obrys, konec, u0, y0, yf):
    """Šikmý pult před řidičem: zadní hrana v (u0, y0), přední hrana podél nosu ve výšce yf. Vrací výšku v u."""
    predni = [(x, konec - d) for x, d, _, _ in obrys if konec - d > u0 + 0.05]
    xb = max(abs(x) for x, _ in predni)
    u_pred = sum(u for _, u in predni) / len(predni)
    sklon = (yf - y0) / (u_pred - u0)
    n = Vector((0, 1, -s * sklon)).normalized()
    horni = [kus.vrchol((x, yf, s * u), n, 'cerna') for x, u in predni]
    dolni = [kus.vrchol((omez(x, -xb, xb), y0, s * u0), n, 'cerna') for x, _ in predni]
    for i in range(len(predni) - 1):
        kus.ctyrka(dolni[i], dolni[i + 1], horni[i + 1], horni[i], n)
    # Hrana pultu u řidiče.
    kus.plocha([(-xb, y0 - 0.06, s * u0), (xb, y0 - 0.06, s * u0), (xb, y0, s * u0), (-xb, y0, s * u0)], (0, 0, -s), 'cerna')
    return lambda u: y0 + (u - u0) * sklon


def paka(kus, s, x, u_od, u_do, y0, yh, u_paky):
    """Boční pult s jízdní pákou (pult 10 trojúhelníků, páka 22). Vrací úchop rukojeti."""
    kus.kvadr((x, (y0 + yh) / 2, s * (u_od + u_do) / 2), (0.2, yh - y0, u_do - u_od), 'cerna', bez=('dole',))
    kus.kvadr((x, yh + 0.06, s * u_paky), (0.025, 0.12, 0.025), 'kov', bez=('dole',))
    kus.kvadr((x, yh + 0.135, s * u_paky), (0.05, 0.05, 0.05), 'cerna')
    return [x, yh + 0.135, s * u_paky]


def volant(kus, stred, normala, R, r=0.018, n=8):
    """Věnec volantu (trubka s trojúhelníkovým průřezem, 48 trojúhelníků) kolem stred v rovině kolmé k normala."""
    c, nn = Vector(stred), Vector(normala).normalized()
    e1 = Vector((1, 0, 0))
    # e2 míří k hornímu (vzdálenějšímu) okraji věnce.
    e2 = e1.cross(nn).normalized()
    pruzez = [(r, 0.0), (-0.5 * r, 0.87 * r), (-0.5 * r, -0.87 * r)]
    kruhy = []
    for i in range(n):
        u = 2 * math.pi * i / n
        radial = e1 * math.cos(u) + e2 * math.sin(u)
        kruhy.append([kus.vrchol(c + radial * (R + a) + nn * b, radial * a + nn * b, 'cerna') for a, b in pruzez])
    for i in range(n):
        j = (i + 1) % n
        for q in range(3):
            w = (q + 1) % 3
            kus.ctyrka(kruhy[i][q], kruhy[j][q], kruhy[j][w], kruhy[i][w])
    return c, nn, e2


def zapis_stanoviste(st, s, ridic, sedak, ruce, nohy, y0, strop, ovladac, **dalsi):
    """Pomocné body kabiny pro hru (zaokrouhlené na mm)."""
    zaokr = lambda h: [round(c, 4) for c in h]  # noqa: E731
    zaznam = {
        'konec': s,
        'ridic': ridic,
        'sedak': zaokr(sedak['sedak']),
        'zada': round(sedak['zada'], 4),
        'ruce': [zaokr(r) for r in ruce],
        'nohy': [zaokr(n) for n in nohy],
        'podlaha': round(y0, 4),
        'strop': round(strop, 4),
        'ovladac': ovladac,
    }
    for klic, hodnota in dalsi.items():
        zaznam[klic] = zaokr(hodnota) if isinstance(hodnota, (list, tuple)) else round(hodnota, 4)
    st.stanoviste.append(zaznam)


def okna_kabiny(st, s, u_bok):
    """Okna boku, která sahají až ke konci s kabinou (jejich sklo je díl kabina-sklo)."""
    return [(strana, X, o) for strana, X, o in st.okna if abs((o.zona[1] if s > 0 else -o.zona[0]) - u_bok) < 1e-6]


def kabina_tramvaje(st, s, ridic, polovina, u_bok):
    """Kabina 40T na konci s: stěna kabiny se zakrytým oknem, pult, boční pult s pákou a sedačka uprostřed."""
    X, y0, strop = TRAM['X'], INTERIERY['tram-predni']['podlaha'], 2.6
    xs = X - TL
    u_w = abs(INTERIERY['tram-predni']['konce'][1][1])
    okna = okna_kabiny(st, s, u_bok)
    u_b = min(o.zona[0] if s > 0 else -o.zona[1] for _, _, o in okna)
    d_sev = polovina - u_bok
    obrys = obrys_kabiny(TRAM_CELO, X, [y0, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4, strop], d_sev, xs)
    vsechna = [(strana, X, o) for strana, X, o in st.okna]
    k, kz = st.k('stanoviste'), st.k('kabina')
    # Zvenku: úsek mezi začátkem okna kabiny a stěnou kabiny interiéru a zakrytí okna ve stěně.
    kz.plocha([(-xs, y0 - 0.003, s * u_b), (xs, y0 - 0.003, s * u_b), (xs, y0 - 0.003, s * u_w), (-xs, y0 - 0.003, s * u_w)], (0, 1, 0), 'podlaha')
    kz.plocha([(-xs, strop, s * u_b), (xs, strop, s * u_b), (xs, strop, s * u_w), (-xs, strop, s * u_w)], (0, -1, 0), 'stena')
    stena_kabiny(kz, s, xs, u_b, u_w, y0, strop, vsechna)
    zadni_stena(kz, s, xs, u_b, y0, strop, 'vnitrek')
    okno = zaobleny(0.06, y0 - 0.01 + 1.2, 0.55, y0 - 0.01 + 1.86, 0.04)
    rovina(kz, (lambda a, b: Vector((a, b, s * (u_w + 0.006))), (0, 0, s)), [okno], 'vnitrek')
    # Kabina: stěna s oknem, boky, rohy, podlaha a strop.
    zadni_stena(k, s, xs, u_w + 0.004, y0, strop, 'stena', okno)
    stena_kabiny(k, s, xs, u_w, u_bok, y0, strop, vsechna)
    rohy_kabiny(k, s, obrys, polovina, y0, strop, 0.62)
    plocha_kabiny(k, s, obrys, polovina, y0 - 0.003, u_w, 1, 'podlaha')
    plocha_kabiny(k, s, obrys, polovina, strop, u_w, -1, 'stena')
    # Pult, páka vlevo od řidiče (strana s · x) a sedačka.
    u_pult = 4.0
    vyska_pultu = pult_tramvaje(k, s, obrys_kabiny(TRAM_CELO, X, [1.42], d_sev, xs), polovina, u_pult, 1.06, 1.42)
    leva = paka(k, s, s * 0.48, 3.5, 3.95, y0, 0.98, 3.82)
    sedak = sedacka_ridice(k, s, 0.0, y0, u_w + 0.17)
    prava = [-s * 0.3, vyska_pultu(u_pult + 0.03), s * (u_pult + 0.03)]
    nohy = [[s * 0.13, y0, sedak['sedak'][2] + s * NOHY], [-s * 0.13, y0, sedak['sedak'][2] + s * NOHY]]
    zapis_stanoviste(st, s, ridic, sedak, [leva, prava], nohy, y0, strop, 'paka')


def kabina_tatry(st, polovina, u_bok):
    """Kabina Tatry vpředu: stěna kabiny se zakrytým oknem, pult, boční pult s pákou a sedačka uprostřed."""
    s = 1
    X, y0, strop = TATRA['X'], INTERIERY['tatra']['vysoka'], 2.72
    xs = X - TL
    u_w = INTERIERY['tatra']['konce'][1][1]
    d_sev = polovina - u_bok
    obrys = obrys_kabiny(TATRA_CELO, X, [y0, 1.1, 1.4, 1.7, 2.0, 2.3, 2.6, strop], d_sev, xs)
    k, kz = st.k('stanoviste'), st.k('kabina')
    okno = zaobleny(0.06, y0 - 0.01 + 1.2, 0.55, y0 - 0.01 + 1.86, 0.04)
    rovina(kz, (lambda a, b: Vector((a, b, u_w + 0.006)), (0, 0, 1)), [okno], 'vnitrek')
    zadni_stena(k, s, xs, u_w + 0.004, y0, strop, 'stena', okno)
    stena_kabiny(k, s, xs, u_w, u_bok, y0, strop, [])
    rohy_kabiny(k, s, obrys, polovina, y0, strop, 0.3)
    plocha_kabiny(k, s, obrys, polovina, y0 - 0.003, u_w, 1, 'podlaha')
    plocha_kabiny(k, s, obrys, polovina, strop, u_w, -1, 'stena')
    u_pult = 7.25
    vyska_pultu = pult_tramvaje(k, s, obrys_kabiny(TATRA_CELO, X, [1.6], d_sev, xs), polovina, u_pult, 1.5, 1.6)
    leva = paka(k, s, 0.45, 6.95, 7.3, y0, 1.4, 7.15)
    sedak = sedacka_ridice(k, s, 0.0, y0, u_w + 0.06, 0.47)
    prava = [-0.3, vyska_pultu(u_pult + 0.08), u_pult + 0.08]
    nohy = [[0.13, y0, sedak['sedak'][2] + NOHY], [-0.13, y0, sedak['sedak'][2] + NOHY]]
    zapis_stanoviste(st, s, True, sedak, [leva, prava], nohy, y0, strop, 'paka')


def kabina_silnicni(st, nazev, polovina, u_bok, dvere):
    """Stanoviště vlevo vpředu (strana +x): zvenku vnitřek kabiny s deskou, sedačka a volant."""
    s = 1
    X, y0, strop = BUS['X'], INTERIERY[nazev]['podlaha'], 2.58
    xs = X - TL
    d_sev = polovina - u_bok
    okna = okna_kabiny(st, s, u_bok)
    u_b = min(o.zona[0] for _, _, o in okna)
    cfg = INTERIERY[nazev]
    u_deska = cfg['konce'][1][1] + 0.2
    obrys = obrys_kabiny(BUS_CELO, X, [y0, 0.6, 0.9, 1.2, 1.5, 1.8, 2.1, 2.4, strop], d_sev, xs)
    k, kz = st.k('stanoviste'), st.k('kabina')
    # Zvenku: zadní stěna, boky s oknem u řidiče, rohy, podlaha, strop a palubní deska.
    zadni_stena(kz, s, xs, u_b, y0, strop, 'vnitrek')
    stena_kabiny(kz, s, xs, u_b, u_bok, y0, strop, okna, [(a, b) for a, b, _, _ in dvere])
    rohy_kabiny(kz, s, obrys, polovina, y0, strop, 0.55)
    kz.plocha([(-xs, y0 - 0.003, u_b), (xs, y0 - 0.003, u_b), (xs, y0 - 0.003, u_deska), (-xs, y0 - 0.003, u_deska)], (0, 1, 0), 'podlaha')
    plocha_kabiny(kz, s, obrys, polovina, strop, u_b, -1, 'stena')
    dvere_vpredu = max(b for _, b, _, _ in dvere)
    y_desky = 1.12
    obrys_desky = obrys_kabiny(BUS_CELO, X, [y_desky], d_sev, xs)
    if dvere_vpredu <= u_deska:
        plocha_kabiny(kz, s, obrys_desky, polovina, y_desky, u_deska, 1, 'cerna')
        x_desky = -xs
    else:
        # Přední dveře trolejbusu sahají až k čelu: deska jen na straně řidiče a lišta před dveřmi.
        x_desky = -0.3
        zadni = [(-xs, dvere_vpredu), (x_desky, dvere_vpredu), (x_desky, u_deska), (xs, u_deska)]
        plocha_kabiny(kz, s, obrys_desky, polovina, y_desky, u_deska, 1, 'cerna', zadni)
    kz.plocha([(x_desky, y0, u_deska), (xs, y0, u_deska), (xs, y_desky, u_deska), (x_desky, y_desky, u_deska)], (0, 0, -1), 'cerna')
    # Sedačka za volantem a volant se sloupkem do desky.
    x = 0.62
    sedak = sedacka_ridice(k, s, x, y0, cfg['prepazka'] + 0.16)
    R = 0.23
    stred, osa, e2 = volant(k, (x, 1.22, 4.92), (0, 0.82, -0.57), R)
    valec(k, stred - osa * 0.02, Vector((x, 1.0, u_deska + 0.02)), 0.028, 6, 'cerna', konce=(True, False))
    # Úchopy „za deset minut dvě“: 60° od horního bodu věnce, levá ruka na straně +x.
    ruce = [stred + (Vector((1, 0, 0)) * math.sin(math.radians(60)) * q + e2 * math.cos(math.radians(60))) * R for q in (1, -1)]
    nohy = [[x + 0.13, y0, sedak['sedak'][2] + NOHY], [x - 0.13, y0, sedak['sedak'][2] + NOHY + 0.02]]
    zapis_stanoviste(
        st, s, True, sedak, [list(r) for r in ruce], nohy, y0, strop, 'volant', volant=list(stred), osa=list(osa), polomer=R
    )


# ---------------------------------------------------------------------------------------- export ---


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


# Náhledy zevnitř: rub ploch je průhledný jako ve hře, která kreslí jen líc (FrontSide).
JEN_LIC = False


def material_nahledu(nazev, rgb, skupina):
    mat = bpy.data.materials.new(nazev)
    mat.diffuse_color = (*rgb, 1.0)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    if JEN_LIC:
        uzly, spoje = mat.node_tree.nodes, mat.node_tree.links
        vystup = next(n for n in uzly if n.type == 'OUTPUT_MATERIAL')
        smes, pruhledny, geometrie = uzly.new('ShaderNodeMixShader'), uzly.new('ShaderNodeBsdfTransparent'), uzly.new('ShaderNodeNewGeometry')
        spoje.new(geometrie.outputs['Backfacing'], smes.inputs['Fac'])
        spoje.new(bsdf.outputs['BSDF'], smes.inputs[1])
        spoje.new(pruhledny.outputs['BSDF'], smes.inputs[2])
        spoje.new(smes.outputs['Shader'], vystup.inputs['Surface'])
    bsdf.inputs['Base Color'].default_value = (*rgb, 1.0)
    drsnost = {'sklo': 0.08, 'kov': 0.35, 'disk': 0.3, 'zluta': 0.3, 'cervena': 0.3, 'zelena': 0.3, 'bila': 0.32}
    bsdf.inputs['Roughness'].default_value = drsnost.get(skupina, 0.7)
    if skupina in ('kov', 'disk'):
        bsdf.inputs['Metallic'].default_value = 0.8
    if skupina in ('zluta', 'cervena', 'zelena', 'bila', 'seda'):
        bsdf.inputs['Coat Weight'].default_value = 0.4
    if skupina in ('svetlo', 'koncove', 'obrysove', 'stropni'):
        bsdf.inputs['Emission Color'].default_value = (*rgb, 1.0)
        bsdf.inputs['Emission Strength'].default_value = 0.8
    return mat


def lin(hex_barva):
    """Barva sRGB 0xRRGGBB → lineární RGB jako lin() ve hře."""
    out = []
    for i in (16, 8, 0):
        c = ((hex_barva >> i) & 255) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


# Barvy skupin (stejné jako TRANSIT_SLOT_LOOK ve hře).
BARVY = {
    'zluta': lin(0xF2BE25),
    'cervena': lin(0xC4222A),
    'zelena': lin(0x238453),
    'bila': lin(0xE5E3DB),
    'seda': lin(0x4E606B),
    'strecha': lin(0xC3C6C5),
    'sklo': lin(0x304652),
    'cerna': lin(0x1E2328),
    'guma': lin(0x23252A),
    'kov': lin(0x7E8689),
    'vnitrek': lin(0x45494A),
    'svetlo': (1.0, 0.85, 0.6),
    'koncove': lin(0xF12827),
    'obrysove': lin(0xF4A232),
    'podlaha': lin(0x695B50),
    'sedadlo': lin(0x9E503F),
    'sedadlo-bus': lin(0x385A76),
    'stena': lin(0xD9D6CC),
    'stropni': (1.0, 0.95, 0.82),
    'disk': lin(0xA9ADB0),
}


def uloz_glb(objekty, cesta, doplnky=None):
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
    prepis_kanonicky(cesta, cela_uv=True, doplnky=doplnky)


def stav(vuz, plna):
    if vuz.startswith('tram-'):
        return stav_tramvaj(vuz, plna)
    if vuz == 'tatra':
        return stav_tatra(plna)
    return stav_silnicni(vuz, plna)


def stav_kridlo(styl, plna=True):
    """Křídlo dveří ve středu z = 0 na straně −x jako doorLeaf() v transit-models.js (Tatra: díl výšky 1).

    Plné křídlo má i vnitřní stranu (je vidět při svezení), lehké jen vnější.
    """
    kus = Kus()
    if styl == 'tram':
        kridlo_tram(kus, TRAM['X'], 0.0, plna)
    elif styl == 'tatra':
        kridlo_tatra(kus, plna)
    else:
        kridlo_bus(kus, BUS['X'], 0.0, plna, styl)
    return kus


def site():
    """Všechny sítě GLB: [(jméno, [(kus, číslo dílu)])] a pomocné body {jméno sítě: extras uzlu}."""
    vysledek, doplnky = [], {}
    # Zrcátka a kryty nárazníků (E141) a díly stanoviště (E147) na konci seznamu dílů patří k vnějšku.
    vnejsi, vnitrni = DILY[:3] + DILY[6:], DILY[3:6]
    for vuz in VOZY:
        for uroven in UROVNE:
            st = stav(vuz, uroven == 'plna')
            jmeno = '%s-%s' % (vuz, uroven)
            vysledek.append((jmeno, [(kus, DIL[d]) for d, kus in st.kusy.items() if kus.troj and d in vnejsi]))
            if st.stanoviste:
                doplnky[jmeno] = {'stanoviste': st.stanoviste}
            if uroven == 'plna':
                interier(st, vuz)
                dily = [(kus, DIL[d]) for d, kus in st.kusy.items() if kus.troj and d in vnitrni]
                if st.sklo_interieru.troj:
                    dily.append((st.sklo_interieru, DIL['kabina-sklo']))
                if st.stena_cela.troj:
                    dily += [(st.stena_cela, DIL['kabina']), (st.stena_s_oknem, DIL['stanoviste'])]
                vysledek.append(('%s-interier' % vuz, dily))
    for styl in STYLY:
        for uroven in UROVNE:
            kus = stav_kridlo(styl, uroven == 'plna')
            vysledek.append(('kridlo-%s-%s' % (styl, uroven), [(kus, 0)]))
    return vysledek, doplnky


# --------------------------------------------------------------------------------------- náhledy ---

# Ukázková souprava: vozy stojí vedle sebe podél osy x, čely k +z hry.
ROZESTUP = 4.2


def rozmisteni():
    """[(vůz, posun x, posun z)] pro náhledy."""
    return [
        ('tram-predni', 0.0, 0.0),
        ('tram-stredni', 0.0, -9.87),
        ('tram-zadni', 0.0, -19.74),
        ('tatra', ROZESTUP, -3.0),
        ('tatra', ROZESTUP, -19.2),
        ('bus', 2 * ROZESTUP, 0.0),
        ('trolejbus', 3 * ROZESTUP, 0.0),
    ]


def kridla_nahledu(vuz, dx, dz, plna):
    """Zavřená křídla dveří na místech, kam je staví setModelDoors() ve hře."""
    if vuz.startswith('tram-'):
        styl, stredy, sirka = 'tram', CLANKY[vuz]['dvere'], TRAM['dvere'][0]
    elif vuz == 'tatra':
        styl, stredy, sirka = 'tatra', TATRA['dvere'], TATRA['sirka_dveri']
    else:
        styl, stredy, sirka = vuz, SILNICNI[vuz]['dvere'], BUS['dvere'][0]
    kus = stav_kridlo(styl, plna)
    for i, z in enumerate(stredy):
        if styl == 'tatra':
            schod = TATRA['schody'][i]
            for smer in (-1, 1):
                for dil in range(2):
                    o = objekt([(kus, 0)], 'kridlo', BARVY)
                    zz = z - smer * sirka / 2 + smer * sirka / 4 * (dil + 0.5)
                    o.location = B(dx - TATRA['X'] - 0.012, schod, dz + zz)
                    o.scale = (1, 1, TATRA['vrch_dveri'] - schod)
            continue
        for smer in (-1, 1):
            o = objekt([(kus, 0)], 'kridlo', BARVY)
            o.location = B(dx, 0, dz + z + smer * sirka / 4)


def ukazkove_vozy(uroven='plna', vnitrek=False, ridici=False):
    """Vozy do náhledů. S vnitřkem jako při svezení ve hře: karoserie, světla a interiér bez vnějších skel.

    ridici: jako ve hře s řidiči (E147), stanoviště a vnitřek kabiny a sklo kabiny průhledné.
    """
    plna = uroven == 'plna' or vnitrek
    dily_nahledu = ('karoserie', 'svetla', 'interier', 'stropni-svetla', 'zrcatka', 'kryt-narazniku') if vnitrek else ('karoserie', 'vnejsi', 'svetla', 'zrcatka', 'kryt-narazniku')
    if ridici:
        dily_nahledu += ('stanoviste',) if vnitrek else ('stanoviste', 'kabina')
    elif plna:
        dily_nahledu += ('kabina-sklo',)
    for vuz, dx, dz in rozmisteni():
        st = stav(vuz, plna)
        if vnitrek:
            interier(st, vuz)
        dily = [(kus, DIL[d]) for d, kus in st.kusy.items() if kus.troj and d in dily_nahledu]
        if vnitrek and not ridici and st.sklo_interieru.troj:
            dily.append((st.sklo_interieru, DIL['kabina-sklo']))
        if vnitrek and st.stena_cela.troj:
            dily.append((st.stena_s_oknem, DIL['stanoviste']) if ridici else (st.stena_cela, DIL['kabina']))
        obj = objekt(dily, 'nahled-' + vuz, BARVY)
        obj.location = B(dx, 0, dz)
        if ridici:
            skla = [(st.k('kabina-sklo'), DIL['kabina-sklo'])] if not vnitrek else [(st.sklo_interieru, DIL['kabina-sklo'])]
            skla = [(kus, c) for kus, c in skla if kus.troj]
            if skla:
                sklo = objekt(skla, 'sklo-kabiny-' + vuz)
                sklo.data.materials.append(material_skla_kabiny())
                sklo.location = B(dx, 0, dz)
        kridla_nahledu(vuz, dx, dz, plna)


def material_skla_kabiny():
    """Průhledné tónované sklo kabiny jako ve hře (neprůhlednost 0,35)."""
    mat = bpy.data.materials.get('sklo-kabiny')
    if mat:
        return mat
    mat = material_nahledu('sklo-kabiny', BARVY['sklo'], 'sklo')
    uzly, spoje = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in uzly if n.type == 'BSDF_PRINCIPLED')
    vystup = next(n for n in uzly if n.type == 'OUTPUT_MATERIAL')
    smes, pruhledny = uzly.new('ShaderNodeMixShader'), uzly.new('ShaderNodeBsdfTransparent')
    smes.inputs['Fac'].default_value = 0.65
    spoje.new(bsdf.outputs['BSDF'], smes.inputs[1])
    spoje.new(pruhledny.outputs['BSDF'], smes.inputs[2])
    spoje.new(smes.outputs['Shader'], vystup.inputs['Surface'])
    return mat


def priprav_scenu():
    scena = bpy.context.scene
    zem = bpy.data.meshes.new('zem')
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=60)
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


POHLEDY = {
    'tram-1-cela': ((-6.5, 2.4, 12.5), (0.0, 1.6, 2.0), 1600, 900),
    'tram-2-bok': ((-26.0, 3.0, -10.0), (0.0, 1.7, -10.0), 1600, 600),
    'tram-3-zad': ((6.0, 2.4, -32.0), (0.0, 1.6, -22.0), 1600, 900),
    'tram-5-celo': ((-1.8, 1.8, 9.5), (0.0, 1.7, 4.2), 1200, 900),
    'tram-6-celo-bok': ((4.5, 1.6, 7.6), (0.0, 1.6, 3.2), 1200, 900),
    'tatra-1-cela': ((ROZESTUP - 6.0, 2.3, 11.0), (ROZESTUP, 1.7, 1.0), 1600, 900),
    'tatra-2-celo': ((ROZESTUP - 1.6, 1.8, 9.8), (ROZESTUP, 1.8, 4.6), 1200, 900),
    'tatra-3-zad': ((ROZESTUP + 5.0, 2.3, -33.0), (ROZESTUP, 1.7, -24.0), 1600, 900),
    'tatra-4-bok': ((ROZESTUP - 21.0, 2.6, -11.0), (ROZESTUP, 1.7, -11.0), 1600, 600, ROZESTUP),
    'bus-1-cela': ((2 * ROZESTUP - 6.0, 2.2, 13.0), (2 * ROZESTUP, 1.5, 2.0), 1600, 900),
    'bus-2-celo': ((2 * ROZESTUP - 1.8, 1.6, 10.5), (2 * ROZESTUP, 1.5, 5.4), 1200, 900),
    'bus-3-zad': ((2 * ROZESTUP + 5.5, 2.2, -13.0), (2 * ROZESTUP, 1.5, -3.0), 1600, 900),
    'bus-4-bok': ((2 * ROZESTUP - 17.0, 2.0, 0.0), (2 * ROZESTUP, 1.4, 0.0), 1600, 600, 2 * ROZESTUP),
    'trolejbus-1-cela': ((3 * ROZESTUP - 6.0, 2.8, 13.0), (3 * ROZESTUP, 1.8, 1.0), 1600, 900),
    'trolejbus-2-celo': ((3 * ROZESTUP + 1.8, 1.6, 10.5), (3 * ROZESTUP, 1.5, 5.3), 1200, 900),
    'trolejbus-3-zad': ((3 * ROZESTUP + 6.0, 3.0, -15.0), (3 * ROZESTUP, 2.0, -3.0), 1600, 900),
    'trolejbus-4-bok': ((3 * ROZESTUP - 19.0, 2.6, 0.0), (3 * ROZESTUP, 2.2, 0.0), 1600, 700, 3 * ROZESTUP),
    'vse-shora': ((-14.0, 26.0, 18.0), (6.0, 0.0, -6.0), 1600, 900),
    # Kabiny řidiče s průhledným sklem (volba --ridici, E147).
    'kabina-tram': ((-1.6, 1.9, 7.6), (0.0, 1.35, 3.7), 1200, 900, 0.0),
    'kabina-tram-bok': ((-3.2, 1.8, 3.4), (0.0, 1.45, 3.6), 1200, 900, 0.0),
    'kabina-tatra': ((ROZESTUP - 1.4, 2.1, 7.9), (ROZESTUP, 1.7, 3.7), 1200, 900, ROZESTUP),
    'kabina-bus': ((2 * ROZESTUP - 1.4, 1.8, 9.2), (2 * ROZESTUP + 0.4, 1.3, 4.7), 1200, 900, 2 * ROZESTUP),
    'kabina-bus-bok': ((2 * ROZESTUP + 3.4, 1.8, 4.9), (2 * ROZESTUP, 1.4, 4.7), 1200, 900, 2 * ROZESTUP),
    'kabina-trolejbus': ((3 * ROZESTUP - 1.4, 1.8, 9.2), (3 * ROZESTUP + 0.4, 1.3, 4.7), 1200, 900, 3 * ROZESTUP),
}
# Pohledy zevnitř (volba --vnitrek), oči ve výšce jako cabinCamera() ve hře.
POHLEDY_UVNITR = {
    'uvnitr-tram-predni': ((0.35, 2.1, -3.9), (0.0, 1.55, 3.29), 1600, 900),
    'uvnitr-tram-stredni': ((-0.3, 2.1, -9.87 + 4.4), (0.0, 1.4, -9.87 - 4.9), 1600, 900),
    'uvnitr-tram-sedadla': ((-0.45, 1.75, -2.9), (1.25, 1.1, -1.2), 1600, 900),
    'uvnitr-tatra': ((ROZESTUP + 0.3, 2.44, -3.0 - 6.2), (ROZESTUP, 1.7, -3.0 + 6.72), 1600, 900),
    'uvnitr-tatra-stred': ((ROZESTUP - 0.4, 2.44, -3.0 + 4.3), (ROZESTUP, 0.8, -3.0 - 1.2), 1600, 900),
    'uvnitr-bus': ((2 * ROZESTUP + 0.25, 2.1, -4.9), (2 * ROZESTUP, 1.4, 5.7), 1600, 900),
    'uvnitr-bus-zad': ((2 * ROZESTUP - 0.2, 2.1, 4.7), (2 * ROZESTUP, 1.3, -5.7), 1600, 900),
    'uvnitr-trolejbus': ((3 * ROZESTUP + 0.25, 2.1, -4.8), (3 * ROZESTUP, 1.4, 5.6), 1600, 900),
    # Řidič a stanoviště z místa cestujícího (volba --ridici, E147).
    'uvnitr-kabina-tram': ((0.35, 1.75, 2.3), (0.2, 1.6, 4.5), 1200, 900),
    'uvnitr-kabina-tatra': ((ROZESTUP + 0.35, 2.2, -3.0 + 5.6), (ROZESTUP + 0.2, 1.9, -3.0 + 7.5), 1200, 900),
    'uvnitr-kabina-bus': ((2 * ROZESTUP - 0.5, 1.75, 3.0), (2 * ROZESTUP + 0.5, 1.2, 5.3), 1200, 900),
}


def vykresli_nahledy(slozka, vybrane=None, vzorky=32, vnitrek=False):
    os.makedirs(slozka, exist_ok=True)
    kamera = priprav_scenu()
    scena = bpy.context.scene
    scena.render.engine = 'CYCLES'
    scena.cycles.samples = vzorky
    scena.render.image_settings.file_format = 'JPEG'
    scena.render.image_settings.quality = 88
    kamera.data.lens = 17 if vnitrek else 40
    for nazev, (poloha, cil, sirka, vyska, *samotny) in (POHLEDY_UVNITR if vnitrek else POHLEDY).items():
        if vybrane and not any(nazev.startswith(v) for v in vybrane):
            continue
        # Boční pohled ukáže jen jeden vůz, aby ho nezakryly sousední.
        for o in scena.objects:
            if o.type == 'MESH' and o.name != 'zem':
                o.hide_render = bool(samotny) and abs(o.location.x - samotny[0]) > 2.0
        scena.render.resolution_x = sirka
        scena.render.resolution_y = vyska
        kamera.location = B(*poloha)
        smer = B(*cil) - B(*poloha)
        kamera.rotation_euler = smer.to_track_quat('-Z', 'Y').to_euler()
        scena.render.filepath = os.path.join(slozka, nazev + '.jpg')
        bpy.ops.render.render(write_still=True)


def argumenty():
    argv = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else sys.argv[1:]
    parser = argparse.ArgumentParser(description='Vozy MHD z Blenderu pro hru Grand Tour Pilsen.')
    parser.add_argument('--glb', help='cesta k výstupnímu GLB')
    parser.add_argument('--blend', help='uložit scénu Blenderu')
    parser.add_argument('--nahledy', help='složka pro náhledy')
    parser.add_argument('--pohledy', help='jen vybrané náhledy (začátky jmen oddělené čárkou)')
    parser.add_argument('--vzorky', type=int, default=32, help='vzorky na pixel při vykreslení náhledů')
    parser.add_argument('--uroven', default='plna', choices=UROVNE, help='úroveň vozů v náhledech')
    parser.add_argument('--vnitrek', action='store_true', help='náhledy zevnitř vozů (interiér, rub ploch průhledný)')
    parser.add_argument('--ridici', action='store_true', help='náhledy se stanovištěm řidiče a průhledným sklem kabiny (E147)')
    return parser.parse_args(argv)


def main():
    global JEN_LIC
    volby = argumenty()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    objekty = []
    if volby.glb:
        vsechny, doplnky = site()
        for jmeno, dily in vsechny:
            objekty.append(objekt(dily, jmeno))
            pocty = ', '.join('%s %d' % (DILY[c], kus.pocet()) for kus, c in dily)
            print('%-22s %5d trojúhelníků (%s)' % (jmeno, sum(kus.pocet() for kus, _ in dily), pocty))
        uloz_glb(objekty, volby.glb, doplnky)
        print('GLB uložen:', volby.glb)
        for obj in objekty:
            obj.hide_render = True
            obj.hide_set(True)
    if volby.nahledy or volby.blend:
        JEN_LIC = volby.vnitrek or volby.ridici
        ukazkove_vozy(volby.uroven, volby.vnitrek, volby.ridici)
    if volby.nahledy:
        vybrane = volby.pohledy.split(',') if volby.pohledy else None
        vykresli_nahledy(volby.nahledy, vybrane, volby.vzorky, volby.vnitrek)
    if volby.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(volby.blend))
        print('Scéna uložena:', volby.blend)


if __name__ == '__main__':
    main()
