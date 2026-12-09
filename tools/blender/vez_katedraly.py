"""Hlavní věž katedrály sv. Bartoloměje v Plzni, vlastní model projektu Grand Tour Pilsen (Blender 5.3).

Spuštění v Blenderu:
  blender --background --python tools/blender/vez_katedraly.py -- --glb public/models/landmarks/vez-katedraly.glb
Spuštění s modulem bpy z PyPI (stejná verze 5.3.0):
  python3.13 tools/blender/vez_katedraly.py --glb public/models/landmarks/vez-katedraly.glb
Volby: --blend scéna.blend uloží scénu, --nahledy složka vykreslí náhledy, --atlas atlas.png použije pro
náhledy texturu katedrály (src/world/cathedral.svg převedenou na PNG) a --predloha katedrala.obj přidá
do scény měřenou katedrálu bez věže (tools/blender/katedrala_predloha.mjs).

Souřadnice jsou místní souřadnice katedrály z src/world/cathedral.js: s vede podél osy lodi od západního
portálu k závěru, t napříč k jižní kapli, h je výška hry v metrech. V Blenderu je X = s, Y = −t (sever)
a Z = h, takže model leží na skutečném místě a hra ho nemusí posouvat. Exportér glTF zapíše (s, h, t).

Míry pocházejí z městského 3D modelu centra Plzně z roku 2024 (list -128-128.bin, otisk b9ad9ff6):
půdorys dříku a pilířů, zděná část do 56,26 m, ustoupené patro ochozu do 59,2 m, osmiboká špice od 61,88 m
s vrcholem ve 100,70 m a štítky s vrcholem v 70,32 m. Tvary oken, vlysu, zábradlí a štítků jsou podle
fotografií z Wikimedia Commons (viz docs/E134.md).

Každá ploška dostane souřadnice v atlasu katedrály (1536 × 1024 px) stejným pravidlem, jakým hra kreslí
měřenou loď. Kámen, měď a okna proto na věži navazují na zbytek katedrály.
"""

import argparse
import math
import os
import sys

# bpy musí být první: modul z PyPI teprve při načtení zpřístupní bmesh a mathutils.
import bpy  # isort: skip
import bmesh
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from glb_kanon import prepis_kanonicky  # noqa: E402

# --- Míry z městského modelu (místní souřadnice s, t; výšky h) -------------------------------------------
# Dřík: západní stěna, zkosený severozápadní roh, severní, východní a jižní stěna.
DRIK = [(-29.26, -7.93), (-27.70, -9.52), (-19.30, -9.52), (-19.30, 0.24), (-29.26, 0.24)]
PATA = -1.95  # kousek pod dlažbou, aby mezi věží a terénem nevznikla škvíra
RIMSY = [5.55, 15.2, 25.6, 34.8, 42.82]
# Pilíře: diagonální na severozápadním rohu, severní, západní a jižní (měřené půdorysy horní části).
PILIRE = [
    [(-30.6, -9.3), (-29.1, -10.8), (-27.7, -9.4), (-29.2, -7.9)],
    [(-21.7, -10.8), (-19.4, -10.8), (-19.3, -9.5), (-21.6, -9.5)],
    [(-30.4, -1.9), (-29.2, -1.9), (-29.2, 0.2), (-30.4, 0.2)],
    [(-21.5, 0.1), (-19.5, 0.1), (-19.5, 1.2), (-21.4, 1.2)],
]
# Spodní stupeň tří volných pilířů vystupuje o 1,3–1,4 m dál a končí sedlovou stříškou (vnější rohy).
PREDSTUPNE = {
    0: [(-31.46, -10.20), (-29.94, -11.69)],
    1: [(-21.69, -12.05), (-19.37, -12.13)],
    2: [(-31.81, -1.93), (-31.83, 0.22)],
}
OKAP_PREDSTUPNE, HREBEN_PREDSTUPNE = 15.02, 17.62
PILIR_PRED, PILIR_ZAD = 51.5, 52.8  # šikmá stříška pilíře
DESKA, OCHOZ = 55.9, 56.26  # spodek desky ochozu a podlaha ochozu (vrch zděné části)
PRESAH_OCHOZU = 0.4
ZABRADLI = 57.45
VNITRNI = [(-28.47, -8.68), (-20.51, -8.68), (-20.51, -0.63), (-28.47, -0.63)]
PATRO = 59.2
OSA = (-24.41, -4.74)
PATA_SPICE, R_SPICE, VRCHOL = 61.88, 3.4, 100.70
STITEK = 70.32
# Ciferníky kreslí hra (cathedral.js); model kolem nich dělá kamenný rám. Středy na stěnách sever,
# východ, jih, západ.
CIFERNIKY = [(1, (-24.55, -9.52)), (2, (-19.30, -4.69)), (3, (-24.42, 0.24)), (4, (-29.26, -4.66))]
CIFERNIK_H, CIFERNIK_PUL = 53.38, 2.03

# --- Atlas katedrály (pixely v cathedral.svg, 1536 × 1024) ----------------------------------------------
INKOUST = {
    'okapnice': 0,
    'svetly': 1,
    'stin': 2,
    'bridlice': 3,
    'med-plna': 5,
    'zlato': 6,
    'zelezo': 7,
}
GLYF = {'kruzba': 70, 'zaluzie': 372}


def argumenty():
    argv = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else sys.argv[1:]
    parser = argparse.ArgumentParser(description='Postaví věž katedrály a uloží GLB.')
    parser.add_argument('--glb', help='cesta k výstupnímu GLB')
    parser.add_argument('--blend', help='uložit scénu Blenderu')
    parser.add_argument('--nahledy', help='složka pro náhledy')
    parser.add_argument('--atlas', help='atlas katedrály v PNG pro náhledy')
    parser.add_argument('--predloha', help='OBJ měřené katedrály bez věže pro náhledy')
    return parser.parse_args(argv)


# --- Pravidla souřadnic atlasu (bod p a normála n v místních souřadnicích s, t, h) ----------------------
def tecna(n):
    delka = math.hypot(n[0], n[1]) or 1.0
    return (-n[1] / delka, n[0] / delka)


def kamen(p, n):
    if abs(n[2]) > 0.75:
        return 392 + 10.4 * p[0], 400 + 10.4 * p[1]
    u = tecna(n)
    return 392 + 10.4 * (p[0] * u[0] + p[1] * u[1]), 680 - 10.4 * p[2]


def med(p, n):
    u = tecna(n)
    podel = (p[0] - OSA[0]) * u[0] + (p[1] - OSA[1]) * u[1]
    return 920 + 18 * podel, 983 - 9.7 * (p[2] - 56)


def inkoust(nazev):
    bod = (1257 + INKOUST[nazev] * 27, 817)
    return lambda p, n: bod


# --- Rovinná geometrie ------------------------------------------------------------------------------------
def odsad(obrys, d):
    """Odsadí konvexní mnohoúhelník o d ven (přímky stran posunuté o d a protnuté)."""
    stred = (sum(x for x, _ in obrys) / len(obrys), sum(y for _, y in obrys) / len(obrys))
    primky = []
    for i, a in enumerate(obrys):
        b = obrys[(i + 1) % len(obrys)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        delka = math.hypot(dx, dy)
        nx, ny = dy / delka, -dx / delka
        if (a[0] - stred[0]) * nx + (a[1] - stred[1]) * ny < 0:
            nx, ny = -nx, -ny
        primky.append(((a[0] + nx * d, a[1] + ny * d), (dx, dy)))
    vysledek = []
    for i in range(len(obrys)):
        (p1, d1), (p2, d2) = primky[i - 1], primky[i]
        det = d1[0] * d2[1] - d1[1] * d2[0]
        k = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / det
        vysledek.append((p1[0] + d1[0] * k, p1[1] + d1[1] * k))
    return vysledek


def tez(obrys):
    return (sum(x for x, _ in obrys) / len(obrys), sum(y for _, y in obrys) / len(obrys))


def vnejsi_normala(a, b, stred):
    dx, dy = b[0] - a[0], b[1] - a[1]
    delka = math.hypot(dx, dy)
    nx, ny = dy / delka, -dx / delka
    if (a[0] - stred[0]) * nx + (a[1] - stred[1]) * ny < 0:
        nx, ny = -nx, -ny
    return nx, ny


class Stena:
    """Svislá rovina od bodu a k bodu b s vnější normálou n. Bod (x, h, d): x podél, d ven ze stěny."""

    def __init__(self, a, b, stred):
        self.a = a
        delka = math.hypot(b[0] - a[0], b[1] - a[1])
        self.delka = delka
        self.u = ((b[0] - a[0]) / delka, (b[1] - a[1]) / delka)
        self.n = vnejsi_normala(a, b, stred)

    def bod(self, x, h, d=0.0):
        return (
            self.a[0] + self.u[0] * x + self.n[0] * d,
            self.a[1] + self.u[1] * x + self.n[1] * d,
            h,
        )

    def x(self, bod):
        return (bod[0] - self.a[0]) * self.u[0] + (bod[1] - self.a[1]) * self.u[1]

    def ven(self):
        return (self.n[0], self.n[1], 0.0)


def obrys_okna(dolni, vyska, r, odsazeni=0.0, tvar='lomeny'):
    """Obrys okna jako v cathedral.js: svislé ostění a lomený oblouk (nebo půlkruh). Body (x, h) kolem."""
    if tvar == 'lomeny':
        vzestup = min(r * 1.78, vyska * 0.36)
        useky = 6 if r > 1.8 else 4
        rr, pata, koruna = r + odsazeni, dolni - odsazeni, vzestup + odsazeni
        patka_oblouku = dolni + vyska - vzestup
        rady = [(rr, pata), (rr, patka_oblouku)]
        for i in range(1, useky + 1):
            t = i / useky
            rady.append((rr * (math.sqrt(4 - 3 * t * t) - 1), patka_oblouku + koruna * t))
    else:
        rr, pata = r + odsazeni, dolni - odsazeni
        patka_oblouku = dolni + vyska - r
        rady = [(rr, pata), (rr, patka_oblouku)]
        for i in range(1, 5):
            uhel = i * math.pi / 8
            rady.append((rr * math.cos(uhel), patka_oblouku + rr * math.sin(uhel)))
    leva = [(-w, h) for w, h in rady]
    prava = [(w, h) for w, h in reversed(rady[:-1])]
    return leva + prava


def mapa_okna(glyf, dolni, vyska, r):
    """Souřadnice glyfu okna v atlasu stejně jako opening() v cathedral.js."""
    vzestup = min(r * 1.78, vyska * 0.36)
    patka_oblouku = dolni + vyska - vzestup

    def mapa(x, h):
        if h <= patka_oblouku:
            y = 998 + (818 - 998) * (h - dolni) / (patka_oblouku - dolni)
        else:
            y = 818 - 84 * min(1.0, (h - patka_oblouku) / vzestup)
        return glyf + (x / r) * 61, y

    return mapa


# --- Stavba sítě --------------------------------------------------------------------------------------------
def do_blenderu(p):
    return Vector((p[0], -p[1], p[2]))


class Dil:
    """Jeden objekt Blenderu. Každá ploška si pamatuje pravidlo pro souřadnice atlasu."""

    def __init__(self, nazev):
        self.nazev = nazev
        self.bm = bmesh.new()
        self.vrstva = self.bm.faces.layers.int.new('pravidlo')
        self.pravidla = []

    def _pravidlo(self, pravidlo):
        self.pravidla.append(pravidlo)
        return len(self.pravidla) - 1

    def _otoc(self, plocha, ven):
        plocha.normal_update()
        if ven is not None and plocha.normal.dot(do_blenderu(ven)) < 0:
            plocha.normal_flip()

    def plocha(self, body, pravidlo, ven=None):
        vrcholy = [self.bm.verts.new(do_blenderu(p)) for p in body]
        plocha = self.bm.faces.new(vrcholy)
        plocha[self.vrstva] = self._pravidlo(pravidlo)
        plocha.smooth = False
        self._otoc(plocha, ven)
        return plocha

    def vypln(self, smycky, pravidlo, ven):
        """Vyplní vnější smyčku trojúhelníky, vnitřní smyčky zůstanou jako otvory."""
        hrany = []
        for smycka in smycky:
            vrcholy = [self.bm.verts.new(do_blenderu(p)) for p in smycka]
            for i, v in enumerate(vrcholy):
                hrany.append(self.bm.edges.new((v, vrcholy[(i + 1) % len(vrcholy)])))
        vysledek = bmesh.ops.triangle_fill(self.bm, use_beauty=True, use_dissolve=False, edges=hrany)
        index = self._pravidlo(pravidlo)
        for prvek in vysledek['geom']:
            if isinstance(prvek, bmesh.types.BMFace):
                prvek[self.vrstva] = index
                prvek.smooth = False
                self._otoc(prvek, ven)

    def objekt(self, material):
        bm = self.bm
        uv = bm.loops.layers.uv.new('atlas')
        for plocha in bm.faces:
            plocha.normal_update()
            n = (plocha.normal.x, -plocha.normal.y, plocha.normal.z)
            pravidlo = self.pravidla[plocha[self.vrstva]]
            for smycka in plocha.loops:
                co = smycka.vert.co
                x, y = pravidlo((co.x, -co.y, co.z), n)
                smycka[uv].uv = (x / 1536, 1 - y / 1024)
        sit = bpy.data.meshes.new(self.nazev)
        bm.to_mesh(sit)
        bm.free()
        sit.materials.append(material)
        obj = bpy.data.objects.new(self.nazev, sit)
        bpy.context.scene.collection.objects.link(obj)
        return obj

    # Složené tvary ---------------------------------------------------------------------------------------
    def hranol(self, obrys, h0, h1, pravidlo, vynech=None, vicko=False):
        stred = tez(obrys)
        for i, a in enumerate(obrys):
            if vynech is not None and i == vynech:
                continue
            b = obrys[(i + 1) % len(obrys)]
            nx, ny = vnejsi_normala(a, b, stred)
            self.plocha([(*a, h0), (*b, h0), (*b, h1), (*a, h1)], pravidlo, (nx, ny, 0))
        if vicko:
            self.plocha([(*p, h1) for p in obrys], pravidlo, (0, 0, 1))

    def rimsa(self, obrys, h, presah, celo, svah, pravidlo):
        """Okapnice kolem obrysu: spodek, svislé čelo a šikmý vrch zpět ke stěně."""
        venku = odsad(obrys, presah)
        stred = tez(obrys)
        for i in range(len(obrys)):
            j = (i + 1) % len(obrys)
            a, b, c, d = obrys[i], obrys[j], venku[j], venku[i]
            nx, ny = vnejsi_normala(a, b, stred)
            if celo > 0:
                self.plocha([(*a, h), (*b, h), (*c, h), (*d, h)], pravidlo, (0, 0, -1))
                self.plocha([(*d, h), (*c, h), (*c, h + celo), (*d, h + celo)], pravidlo, (nx, ny, 0))
            self.plocha([(*d, h + celo), (*c, h + celo), (*b, h + celo + svah), (*a, h + celo + svah)], pravidlo, (nx, ny, 1))

    def soustruh(self, s, t, profil, strany, pravidlo):
        """Rotační tvar kolem svislé osy: profil [(h, r), ...]."""
        for j in range(1, len(profil)):
            (h0, r0), (h1, r1) = profil[j - 1], profil[j]
            for i in range(strany):
                a0, a1 = 2 * math.pi * i / strany, 2 * math.pi * (i + 1) / strany
                body = [
                    (s + r0 * math.cos(a0), t + r0 * math.sin(a0), h0),
                    (s + r0 * math.cos(a1), t + r0 * math.sin(a1), h0),
                    (s + r1 * math.cos(a1), t + r1 * math.sin(a1), h1),
                    (s + r1 * math.cos(a0), t + r1 * math.sin(a0), h1),
                ]
                if r1 < 1e-6:
                    body = body[:3]
                elif r0 < 1e-6:
                    body = [body[0], body[2], body[3]]
                stred = (a0 + a1) / 2
                self.plocha(body, pravidlo, (math.cos(stred), math.sin(stred), 0.2))

    def pasek(self, a, b, sirka, pravidlo, ven):
        """Tenký pásek mezi body a, b (tyč zábradlí). Široký ve směru kolmém k a–b v rovině stěny."""
        smer = Vector(b) - Vector(a)
        kolmo = smer.cross(Vector(ven)).normalized() * (sirka / 2)
        body = [tuple(Vector(a) - kolmo), tuple(Vector(b) - kolmo), tuple(Vector(b) + kolmo), tuple(Vector(a) + kolmo)]
        self.plocha(body, pravidlo, ven)


# --- Části věže ---------------------------------------------------------------------------------------------
def okno(dil, stena, stred, dolni, vyska, r, hloubka, rozevreni, vypln, tvar='lomeny'):
    """Otvor zapuštěný do stěny: dvoustupňové ostění, výplň vzadu. Vrací vnější obrys pro díru ve stěně."""
    xs = stena.x(stred)
    kroky = [(rozevreni, 0.0), (rozevreni * 0.45, -hloubka * 0.45), (0.0, -hloubka)]
    obrysy = [[(xs + x, h, d) for x, h in obrys_okna(dolni, vyska, r, o, tvar)] for o, d in kroky]
    for prvni, druhy in zip(obrysy, obrysy[1:]):
        for i in range(len(prvni)):
            j = (i + 1) % len(prvni)
            body = [stena.bod(*prvni[i]), stena.bod(*prvni[j]), stena.bod(*druhy[j]), stena.bod(*druhy[i])]
            # Ostění míří do středu otvoru; normála ploch se srovná podle směru dovnitř.
            sx = sum(p[0] for p in body) / 4 - stena.bod(xs, 0)[0]
            sy = sum(p[1] for p in body) / 4 - stena.bod(xs, 0)[1]
            ven_x = -(sx * stena.u[0] + sy * stena.u[1])
            ven = (stena.u[0] * ven_x, stena.u[1] * ven_x, dolni + vyska / 2 - sum(p[2] for p in body) / 4)
            dil.plocha(body, kamen, ven)
    zadni = [stena.bod(x, h, d) for x, h, d in obrysy[-1]]
    if callable(vypln):
        pravidlo = vypln
    else:
        mapa = mapa_okna(GLYF[vypln], dolni, vyska, r)

        def pravidlo(p, n):
            return mapa(stena.x(p) - xs, p[2])

    dil.plocha(zadni, pravidlo, stena.ven())
    return [(stena.bod(x, h)[0], stena.bod(x, h)[1], h) for x, h, _ in obrysy[0]], xs


def parapet(dil, stena, xs, dolni, sirka):
    """Šikmý parapet pod oknem."""
    x0, x1 = xs - sirka, xs + sirka
    body = [stena.bod(x0, dolni, 0.0), stena.bod(x1, dolni, 0.0), stena.bod(x1, dolni - 0.05, 0.16), stena.bod(x0, dolni - 0.05, 0.16)]
    dil.plocha(body, kamen, (*stena.n, 1))
    dil.plocha(
        [stena.bod(x0, dolni - 0.05, 0.16), stena.bod(x1, dolni - 0.05, 0.16), stena.bod(x1, dolni - 0.2, 0.16), stena.bod(x0, dolni - 0.2, 0.16)],
        kamen,
        stena.ven(),
    )
    dil.plocha(
        [stena.bod(x0, dolni - 0.2, 0.16), stena.bod(x1, dolni - 0.2, 0.16), stena.bod(x1, dolni - 0.2, 0.0), stena.bod(x0, dolni - 0.2, 0.0)],
        kamen,
        (0, 0, -1),
    )


def kapnik(dil, stena, xs, obrys_vnejsi):
    """Kamenná obruba (kapnice) nad obloukem okna."""
    oblouk = [b for b in obrys_vnejsi if b[1] > obrys_vnejsi[1][1] - 1e-6]
    # Obruba sleduje oblouk ve vzdálenosti 0,05–0,2 m.
    stred_h = oblouk[0][1]
    body_in, body_out = [], []
    for x, h in oblouk:
        v = Vector((x, max(h - stred_h, 0.0) + 0.6))
        v.normalize()
        body_in.append((xs + x + v.x * 0.05, h + v.y * 0.05))
        body_out.append((xs + x + v.x * 0.2, h + v.y * 0.2))
    for i in range(len(body_in) - 1):
        a, b = body_in[i], body_in[i + 1]
        c, d = body_out[i + 1], body_out[i]
        dil.plocha([stena.bod(*a, 0.1), stena.bod(*b, 0.1), stena.bod(*c, 0.1), stena.bod(*d, 0.1)], kamen, stena.ven())
        dil.plocha([stena.bod(*d, 0.0), stena.bod(*c, 0.0), stena.bod(*c, 0.1), stena.bod(*d, 0.1)], kamen, (0, 0, 1))
        dil.plocha([stena.bod(*a, 0.0), stena.bod(*b, 0.0), stena.bod(*b, 0.1), stena.bod(*a, 0.1)], kamen, (0, 0, -1))


def drik(dil):
    stred = tez(DRIK)
    steny = [Stena(DRIK[i], DRIK[(i + 1) % len(DRIK)], stred) for i in range(len(DRIK))]
    zapad, sever, vychod, jih = steny[4], steny[1], steny[2], steny[3]
    otvory = {i: [] for i in range(len(steny))}

    def pridej(index, stred_okna, dolni, vyska, r, hloubka, rozevreni, vypln, s_parapetem=False, s_kapnikem=False):
        stena = steny[index]
        obrys, xs = okno(dil, stena, stred_okna, dolni, vyska, r, hloubka, rozevreni, vypln)
        otvory[index].append(obrys)
        if s_parapetem:
            parapet(dil, stena, xs, dolni - rozevreni, r + rozevreni + 0.12)
        if s_kapnikem:
            kapnik(dil, stena, xs, obrys_okna(dolni, vyska, r, rozevreni))

    # Západní okno v přízemí, štěrbiny schodiště a okna zvonice pod ciferníky.
    pridej(4, (-29.26, -4.65), 2.8, 7.4, 0.83, 0.5, 0.2, 'kruzba', s_parapetem=True)
    for h in (16.6, 26.7, 35.9):
        pridej(4, (-29.26, -4.66), h, 1.85, 0.18, 0.3, 0.08, 'zaluzie')
        pridej(1, (-24.55, -9.52), h, 1.85, 0.18, 0.3, 0.08, 'zaluzie')
    for index, bod in CIFERNIKY:
        pridej(index, bod, 43.45, 6.66, 1.2, 0.6, 0.22, 'zaluzie', s_parapetem=True, s_kapnikem=True)

    for i, stena in enumerate(steny):
        obrys = [stena.bod(0, PATA), stena.bod(stena.delka, PATA), stena.bod(stena.delka, OCHOZ), stena.bod(0, OCHOZ)]
        dil.vypln([obrys, *otvory[i]], kamen, stena.ven())
    for h in RIMSY:
        dil.rimsa(DRIK, h, 0.14, 0.12, 0.2, kamen)

    # Kamenné rámy ciferníků. Ciferník hra kreslí 0,16 m před stěnou, rám vystupuje o 0,2 m.
    for index, bod in CIFERNIKY:
        stena = steny[index]
        xs = stena.x(bod)
        vnitrni, vnejsi, hloubka = CIFERNIK_PUL + 0.03, CIFERNIK_PUL + 0.3, 0.2
        ctverec = lambda r, d: [  # noqa: E731
            stena.bod(xs - r, CIFERNIK_H - r, d),
            stena.bod(xs + r, CIFERNIK_H - r, d),
            stena.bod(xs + r, CIFERNIK_H + r, d),
            stena.bod(xs - r, CIFERNIK_H + r, d),
        ]
        dil.vypln([ctverec(vnejsi, hloubka), ctverec(vnitrni, hloubka)], kamen, stena.ven())
        venku, uvnitr, za_venku, za_uvnitr = ctverec(vnejsi, hloubka), ctverec(vnitrni, hloubka), ctverec(vnejsi, 0), ctverec(vnitrni, 0)
        for i in range(4):
            j = (i + 1) % 4
            stred_hrany = [(venku[i][k] + venku[j][k]) / 2 for k in range(3)]
            smer = (stred_hrany[0] - bod[0], stred_hrany[1] - bod[1], stred_hrany[2] - CIFERNIK_H)
            dil.plocha([za_venku[i], za_venku[j], venku[j], venku[i]], kamen, smer)
            dil.plocha([za_uvnitr[i], za_uvnitr[j], uvnitr[j], uvnitr[i]], kamen, tuple(-c for c in smer))

    # Pilíře: spodní stupeň se sedlovou stříškou, horní stupeň s okapnicemi a šikmá stříška nahoře.
    for k, pilir in enumerate(PILIRE):
        zadni = min(range(4), key=lambda i: vzdalenost_k_driku(pilir[i], pilir[(i + 1) % 4]))
        predni = (zadni + 2) % 4
        if k in PREDSTUPNE:
            a, b = pilir[predni], pilir[(predni + 1) % 4]
            a2, b2 = sorted(PREDSTUPNE[k], key=lambda p: math.dist(p, a))
            spodni = list(pilir)
            spodni[predni], spodni[(predni + 1) % 4] = a2, b2
            dil.hranol(spodni, PATA, OKAP_PREDSTUPNE, kamen, vynech=zadni)
            dil.rimsa(spodni, 5.55, 0.1, 0.1, 0.15, kamen)
            predstupen_stresni(dil, a, b, a2, b2)
            dil.hranol(pilir, OKAP_PREDSTUPNE, PILIR_PRED, kamen, vynech=zadni)
        else:
            dil.hranol(pilir, PATA, PILIR_PRED, kamen, vynech=zadni)
            dil.rimsa(pilir, 5.55, 0.1, 0.1, 0.15, kamen)
        for h in (25.6, 34.8, 42.82):
            dil.rimsa(pilir, h, 0.1, 0.1, 0.15, kamen)
        vysky = {}
        for i in range(4):
            vysky[i] = PILIR_PRED if i in (predni, (predni + 1) % 4) else PILIR_ZAD
        stred = tez(pilir)
        for i in range(4):
            j = (i + 1) % 4
            if i == zadni or vysky[i] == vysky[j] == PILIR_PRED:
                continue
            nx, ny = vnejsi_normala(pilir[i], pilir[j], stred)
            body = [(*pilir[i], PILIR_PRED), (*pilir[j], PILIR_PRED), (*pilir[j], vysky[j]), (*pilir[i], vysky[i])]
            if vysky[i] == PILIR_PRED:
                body = [body[0], body[1], body[2]]
            elif vysky[j] == PILIR_PRED:
                body = [body[0], body[1], body[3]]
            dil.plocha(body, kamen, (nx, ny, 0))
        a, b = pilir[predni], pilir[(predni + 1) % 4]
        nx, ny = vnejsi_normala(a, b, stred)
        dil.plocha([(*p, vysky[i]) for i, p in enumerate(pilir)], kamen, (nx, ny, 1.2))


def predstupen_stresni(dil, a, b, a2, b2):
    """Sedlová stříška spodního stupně: hřeben od líce horního pilíře k vnějšímu štítku."""
    presah = 0.1
    smer = Vector((a2[0] - a[0], a2[1] - a[1], 0)).normalized()
    bok = Vector((a2[0] - b2[0], a2[1] - b2[1], 0)).normalized()

    def posun(p, h, ven, do_boku):
        return (p[0] + smer.x * ven + bok.x * do_boku, p[1] + smer.y * ven + bok.y * do_boku, h)

    okap = OKAP_PREDSTUPNE - 0.06
    ha, hb = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), ((a2[0] + b2[0]) / 2, (a2[1] + b2[1]) / 2)
    vnitrni, vnejsi = posun(ha, HREBEN_PREDSTUPNE, 0, 0), posun(hb, HREBEN_PREDSTUPNE, presah, 0)
    for roh, roh2, strana in ((a, a2, 1), (b, b2, -1)):
        dil.plocha(
            [posun(roh, okap, 0, presah * strana), posun(roh2, okap, presah, presah * strana), vnejsi, vnitrni],
            kamen,
            (bok.x * strana, bok.y * strana, 1.0),
        )
    dil.plocha([(*a2, OKAP_PREDSTUPNE), (*b2, OKAP_PREDSTUPNE), (*hb, HREBEN_PREDSTUPNE)], kamen, (smer.x, smer.y, 0))


def vzdalenost_k_driku(a, b):
    stred = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    nejmensi = float('inf')
    for i, p in enumerate(DRIK):
        q = DRIK[(i + 1) % len(DRIK)]
        dx, dy = q[0] - p[0], q[1] - p[1]
        k = max(0.0, min(1.0, ((stred[0] - p[0]) * dx + (stred[1] - p[1]) * dy) / (dx * dx + dy * dy)))
        nejmensi = min(nejmensi, math.hypot(stred[0] - p[0] - k * dx, stred[1] - p[1] - k * dy))
    return nejmensi


def ochoz(dil):
    venku = odsad(DRIK, PRESAH_OCHOZU)
    stred = tez(DRIK)
    # Deska ochozu: spodek, čelo a podlaha kolem ustoupeného patra.
    for i in range(len(DRIK)):
        j = (i + 1) % len(DRIK)
        nx, ny = vnejsi_normala(DRIK[i], DRIK[j], stred)
        dil.plocha([(*DRIK[i], DESKA), (*DRIK[j], DESKA), (*venku[j], DESKA), (*venku[i], DESKA)], kamen, (0, 0, -1))
        dil.plocha([(*venku[i], DESKA), (*venku[j], DESKA), (*venku[j], OCHOZ), (*venku[i], OCHOZ)], kamen, (nx, ny, 0))
    dil.vypln([[(*p, OCHOZ) for p in venku], [(*p, OCHOZ) for p in VNITRNI]], kamen, (0, 0, 1))

    # Obloučkový vlys: krakorce pod deskou zhruba po 0,9 m.
    for i in range(len(DRIK)):
        stena = Stena(DRIK[i], DRIK[(i + 1) % len(DRIK)], stred)
        pocet = max(1, round(stena.delka / 0.9))
        for k in range(pocet):
            x = (k + 0.5) * stena.delka / pocet
            w, spodek = 0.11, DESKA - 0.55
            dil.plocha([stena.bod(x - w, spodek, 0.06), stena.bod(x + w, spodek, 0.06), stena.bod(x + w, DESKA, 0.36), stena.bod(x - w, DESKA, 0.36)], kamen, (*stena.n, -0.6))
            for strana in (-w, w):
                dil.plocha(
                    [stena.bod(x + strana, spodek, 0.0), stena.bod(x + strana, spodek, 0.06), stena.bod(x + strana, DESKA, 0.36), stena.bod(x + strana, DESKA, 0.0)],
                    kamen,
                    (stena.u[0] * strana, stena.u[1] * strana, 0),
                )
            dil.plocha([stena.bod(x - w, spodek, 0.0), stena.bod(x + w, spodek, 0.0), stena.bod(x + w, spodek, 0.06), stena.bod(x - w, spodek, 0.06)], kamen, (0, 0, -1))

    # Litinové zábradlí: sloupky, horní a spodní madlo a výplň z kosočtverců a křížů.
    zelezo = inkoust('zelezo')
    linie = odsad(DRIK, PRESAH_OCHOZU - 0.06)
    for i in range(len(linie)):
        stena = Stena(linie[i], linie[(i + 1) % len(linie)], stred)
        pole = max(1, math.ceil(stena.delka / 1.05))
        ven = stena.ven()
        for k in range(pole + 1):
            x = k * stena.delka / pole
            if k < pole:
                sloupek = [stena.bod(x - 0.035, 0, -0.035), stena.bod(x + 0.035, 0, -0.035), stena.bod(x + 0.035, 0, 0.035), stena.bod(x - 0.035, 0, 0.035)]
                sloupek = [(p[0], p[1]) for p in sloupek]
                dil.hranol(sloupek, OCHOZ, ZABRADLI, zelezo, vicko=True)
            if k == pole:
                continue
            x1 = (k + 1) * stena.delka / pole
            dolni, horni = OCHOZ + 0.1, ZABRADLI - 0.09
            stredni = (dolni + horni) / 2
            xm = (x + x1) / 2
            for a, b in (
                ((x, dolni), (x1, horni)),
                ((x, horni), (x1, dolni)),
                ((x, stredni), (xm, horni)),
                ((xm, horni), (x1, stredni)),
                ((x1, stredni), (xm, dolni)),
                ((xm, dolni), (x, stredni)),
            ):
                dil.pasek(stena.bod(a[0], a[1]), stena.bod(b[0], b[1]), 0.035, zelezo, ven)
        for h0, h1 in ((OCHOZ + 0.04, OCHOZ + 0.1), (ZABRADLI - 0.09, ZABRADLI)):
            for d in (-0.03, 0.03):
                dil.plocha([stena.bod(0, h0, d), stena.bod(stena.delka, h0, d), stena.bod(stena.delka, h1, d), stena.bod(0, h1, d)], zelezo, ven if d > 0 else tuple(-c for c in ven))
            for h, smer in ((h0, -1), (h1, 1)):
                dil.plocha([stena.bod(0, h, -0.03), stena.bod(stena.delka, h, -0.03), stena.bod(stena.delka, h, 0.03), stena.bod(0, h, 0.03)], zelezo, (0, 0, smer))

    # Ustoupené patro s okny, římsa a podhled.
    stred_v = tez(VNITRNI)
    for i in range(4):
        stena = Stena(VNITRNI[i], VNITRNI[(i + 1) % 4], stred_v)
        xs = stena.delka / 2
        bod = stena.bod(xs, 0)
        obrys, _ = okno(dil, stena, bod, 56.85, 1.55, 0.42, 0.25, 0.06, inkoust('zelezo'), tvar='pulkruh')
        for x0, x1, h0, h1 in ((-0.03, 0.03, 56.85, 58.4), (-0.42, 0.42, 57.75, 57.81)):
            dil.plocha([stena.bod(xs + x0, h0, -0.2), stena.bod(xs + x1, h0, -0.2), stena.bod(xs + x1, h1, -0.2), stena.bod(xs + x0, h1, -0.2)], inkoust('svetly'), stena.ven())
        obrys_steny = [stena.bod(0, OCHOZ), stena.bod(stena.delka, OCHOZ), stena.bod(stena.delka, PATRO), stena.bod(0, PATRO)]
        dil.vypln([obrys_steny, obrys], kamen, stena.ven())
    dil.rimsa(VNITRNI, PATRO - 0.42, 0.18, 0.14, 0.23, kamen)
    okap = odsad(VNITRNI, 0.35)
    for i in range(4):
        j = (i + 1) % 4
        dil.plocha([(*VNITRNI[i], PATRO - 0.05), (*VNITRNI[j], PATRO - 0.05), (*okap[j], PATRO - 0.05), (*okap[i], PATRO - 0.05)], inkoust('stin'), (0, 0, -1))


def spice(dil):
    okap = odsad(VNITRNI, 0.35)
    s0, t0 = OSA
    osmiuhelnik = [
        (s0 + R_SPICE * math.cos(math.radians(22.5 + 45 * k)), t0 + R_SPICE * math.sin(math.radians(22.5 + 45 * k)))
        for k in range(8)
    ]
    # Měděný přechod ze čtverce patra na osmiboký jehlan: čtyři lichoběžníky a čtyři trojúhelníky v rozích.
    def uhel(bod):
        return math.atan2(bod[1] - t0, bod[0] - s0)

    for i in range(4):
        roh = okap[i]
        dalsi = okap[(i + 1) % 4]
        a_roh, a_dalsi = uhel(roh), uhel(dalsi)
        # Vrcholy osmiúhelníku mezi úhly rohů (nejbližší dva podél strany).
        podle_uhlu = sorted(osmiuhelnik, key=lambda p: ((uhel(p) - a_roh) % (2 * math.pi)))
        mezi = [p for p in podle_uhlu if ((uhel(p) - a_roh) % (2 * math.pi)) < ((a_dalsi - a_roh) % (2 * math.pi))]
        prvni, druhy = mezi[0], mezi[-1]
        stred_strany = ((roh[0] + dalsi[0]) / 2 - s0, (roh[1] + dalsi[1]) / 2 - t0, 0.6)
        dil.plocha([(*roh, PATRO - 0.05), (*dalsi, PATRO - 0.05), (*druhy, PATA_SPICE), (*prvni, PATA_SPICE)], med, stred_strany)
        predchozi = podle_uhlu[-1]
        dil.plocha([(*roh, PATRO - 0.05), (*prvni, PATA_SPICE), (*predchozi, PATA_SPICE)], med, (roh[0] - s0, roh[1] - t0, 0.6))

    # Osmiboký jehlan a lemování nároží.
    vrchol = (s0, t0, VRCHOL)
    for k in range(8):
        a, b = osmiuhelnik[k], osmiuhelnik[(k + 1) % 8]
        smer = math.radians(45 * k + 45)
        dil.plocha([(*a, PATA_SPICE), (*b, PATA_SPICE), vrchol], med, (math.cos(smer), math.sin(smer), 0.1))
    for k in range(8):
        a = osmiuhelnik[k]
        radial = Vector((a[0] - s0, a[1] - t0, 0)).normalized()
        bok = Vector((-radial.y, radial.x, 0)) * 0.07
        spodek, vrsek = Vector((*a, PATA_SPICE)), Vector(vrchol) + (Vector((*a, PATA_SPICE)) - Vector(vrchol)) * 0.015
        hreben = radial * 0.06
        for znamenko in (-1, 1):
            dil.plocha(
                [tuple(spodek + bok * znamenko), tuple(spodek + hreben), tuple(vrsek + hreben), tuple(vrsek + bok * znamenko)],
                med,
                tuple(radial + bok * znamenko * 10),
            )

    # Čtyři štítky na hlavních stranách s makovicemi.
    pul = R_SPICE * math.sin(math.radians(22.5))
    celo = R_SPICE * math.cos(math.radians(22.5)) + 0.04
    for k in range(4):
        smer = math.radians(90 * k)
        d = (math.cos(smer), math.sin(smer))
        e = (-math.sin(smer), math.cos(smer))

        def bod(vzdalenost, bok, h):
            return (s0 + d[0] * vzdalenost + e[0] * bok, t0 + d[1] * vzdalenost + e[1] * bok, h)

        dil.plocha([bod(celo, -pul, PATA_SPICE), bod(celo, pul, PATA_SPICE), bod(celo, 0, STITEK)], med, (*d, 0))
        zpet = celo - 2.2
        for znamenko in (-1, 1):
            presah = celo + 0.1
            dil.plocha(
                [bod(presah, znamenko * (pul + 0.06), PATA_SPICE - 0.06), bod(presah, 0, STITEK + 0.08), bod(zpet, 0, STITEK + 0.08), bod(zpet, znamenko * (pul + 0.06), PATA_SPICE - 0.06)],
                med,
                (e[0] * znamenko, e[1] * znamenko, 0.16),
            )
        spicka = bod(celo + 0.02, 0, STITEK)
        dil.soustruh(spicka[0], spicka[1], [(STITEK, 0.07), (STITEK + 0.4, 0.05), (STITEK + 0.45, 0.15), (STITEK + 0.62, 0.17), (STITEK + 0.78, 0.1), (STITEK + 1.2, 0.0)], 6, inkoust('med-plna'))

    # Makovice na vrcholu špice (profil z cathedral.js).
    dil.soustruh(s0, t0, [(VRCHOL - 0.23, 0.095), (VRCHOL + 0.04, 0.145), (VRCHOL + 0.24, 0.05), (VRCHOL + 0.81, 0.0)], 10, inkoust('zlato'))


def material_atlasu(atlas):
    mat = bpy.data.materials.new('atlas-katedraly')
    if mat.node_tree is None:
        mat.use_nodes = True
    strom = mat.node_tree
    bsdf = next(n for n in strom.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = 0.86
    if atlas:
        obraz = strom.nodes.new('ShaderNodeTexImage')
        obraz.image = bpy.data.images.load(os.path.abspath(atlas))
        obraz.interpolation = 'Linear'
        strom.links.new(obraz.outputs['Color'], bsdf.inputs['Base Color'])
    else:
        bsdf.inputs['Base Color'].default_value = (0.42, 0.36, 0.27, 1.0)
    return mat


def postav(atlas=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    material = material_atlasu(atlas)
    dily = []
    for nazev, funkce in (('drik', drik), ('ochoz', ochoz), ('spice', spice)):
        dil = Dil(nazev)
        funkce(dil)
        dily.append(dil.objekt(material))
    return dily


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
        export_normals=False,
        export_materials='NONE',
        export_cameras=False,
        export_lights=False,
        export_extras=False,
    )
    prepis_kanonicky(cesta)


# --- Náhledy ------------------------------------------------------------------------------------------------
def priprav_nahledovou_scenu(predloha):
    scena = bpy.context.scene
    if predloha:
        bpy.ops.wm.obj_import(filepath=os.path.abspath(predloha), forward_axis='Y', up_axis='Z')
        kamen_mat = bpy.data.materials.new('mereni')
        kamen_mat.diffuse_color = (0.5, 0.43, 0.33, 1)
        if kamen_mat.node_tree is None:
            kamen_mat.use_nodes = True
        bsdf = next(n for n in kamen_mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Base Color'].default_value = (0.42, 0.36, 0.28, 1.0)
        bsdf.inputs['Roughness'].default_value = 0.9
        for obj in bpy.context.selected_objects:
            obj.data.materials.append(kamen_mat)
    zem = bpy.data.meshes.new('namesti')
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=80)
    bmesh.ops.translate(bm, vec=Vector((-24.0, 0.0, -1.8)), verts=bm.verts)
    bm.to_mesh(zem)
    bm.free()
    dlazba = bpy.data.materials.new('dlazba')
    if dlazba.node_tree is None:
        dlazba.use_nodes = True
    next(n for n in dlazba.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (0.33, 0.31, 0.28, 1)
    zem.materials.append(dlazba)
    scena.collection.objects.link(bpy.data.objects.new('namesti', zem))
    slunce = bpy.data.lights.new('slunce', 'SUN')
    slunce.energy = 3.8
    slunce_obj = bpy.data.objects.new('slunce', slunce)
    slunce_obj.rotation_euler = (math.radians(52), 0, math.radians(-40))
    scena.collection.objects.link(slunce_obj)
    svet = bpy.data.worlds.new('obloha')
    if svet.node_tree is None:
        svet.use_nodes = True
    pozadi = next(n for n in svet.node_tree.nodes if n.type == 'BACKGROUND')
    pozadi.inputs['Color'].default_value = (0.5, 0.64, 0.86, 1.0)
    pozadi.inputs['Strength'].default_value = 0.9
    scena.world = svet
    kamera = bpy.data.objects.new('kamera', bpy.data.cameras.new('kamera'))
    scena.collection.objects.link(kamera)
    scena.camera = kamera
    return kamera


def namir(kamera, poloha, cil):
    kamera.location = poloha
    smer = Vector(cil) - Vector(poloha)
    kamera.rotation_euler = smer.to_track_quat('-Z', 'Y').to_euler()


def vykresli_nahledy(slozka, predloha):
    os.makedirs(slozka, exist_ok=True)
    kamera = priprav_nahledovou_scenu(predloha)
    scena = bpy.context.scene
    scena.render.engine = 'CYCLES'
    scena.cycles.samples = 32
    scena.render.image_settings.file_format = 'JPEG'
    scena.render.image_settings.quality = 86
    # Pohledy v Blenderu: X = s (východ), Y = −t (sever), Z nahoru.
    pohledy = {
        '1-od-jihozapadu': ((-62.0, -48.0, 4.0), (-24.0, 4.7, 44.0), 34, (900, 1350)),
        '2-od-severu': ((-30.0, 60.0, 6.0), (-24.0, 4.7, 46.0), 30, (900, 1350)),
        '3-ochoz-zblizka': ((-40.0, -12.0, 64.0), (-24.4, 4.7, 57.0), 40, (1200, 800)),
        '4-z-vrtulniku': ((-70.0, 45.0, 120.0), (-12.0, -4.0, 30.0), 30, (1200, 800)),
    }
    for nazev, (poloha, cil, ohnisko, (sirka, vyska)) in pohledy.items():
        namir(kamera, poloha, cil)
        kamera.data.lens = ohnisko
        scena.render.resolution_x, scena.render.resolution_y = sirka, vyska
        scena.render.filepath = os.path.join(slozka, nazev + '.jpg')
        bpy.ops.render.render(write_still=True)


def main():
    volby = argumenty()
    objekty = postav(volby.atlas)
    trojuhelniky = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objekty)
    print('Věž katedrály: %d dílů, %d trojúhelníků' % (len(objekty), trojuhelniky))
    if volby.glb:
        uloz_glb(objekty, volby.glb)
        print('GLB uložen:', volby.glb)
    if volby.nahledy:
        vykresli_nahledy(volby.nahledy, volby.predloha)
    if volby.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(volby.blend))
        print('Scéna uložena:', volby.blend)


if __name__ == '__main__':
    main()
