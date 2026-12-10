"""Loď, presbytář, kaple a střechy katedrály sv. Bartoloměje v Plzni, vlastní model projektu Grand Tour Pilsen
(E135, Blender 5.3). Hlavní věž je zvlášť ve skriptu vez_katedraly.py.

Spuštění v Blenderu:
  blender --background --python tools/blender/lod_katedraly.py -- --glb public/models/landmarks/lod-katedraly.glb
Spuštění s modulem bpy z PyPI (stejná verze 5.3.0):
  python3.13 tools/blender/lod_katedraly.py --glb public/models/landmarks/lod-katedraly.glb
Volby: --blend scéna.blend uloží scénu, --nahledy složka vykreslí náhledy, --atlas atlas.png použije pro
náhledy texturu katedrály (src/world/cathedral.svg převedenou na PNG), --vez vez.glb přidá do náhledů věž
z E134 a --predloha katedrala.obj přidá měřenou katedrálu (tools/blender/katedrala_predloha.mjs).

Souřadnice jsou místní souřadnice katedrály z src/world/cathedral.js: s vede podél osy lodi od západního
portálu k závěru, t napříč k jižní kapli, h je výška hry v metrech. V Blenderu je X = s, Y = −t (sever)
a Z = h. Exportér glTF zapíše (s, h, t).

Míry pocházejí z městského 3D modelu centra Plzně z roku 2024 (list -128-128.bin, otisk b9ad9ff6):
půdorysy zdí a pilířů z vodorovných řezů, výšky okapů, hřebenů a štítů z rovin střech (docs/E135.md).
Členění zdí, tvary pilířů, vikýřů, sanktusníků a fiál jsou podle fotografií z Wikimedia Commons. Okrouhlá
schodišťová věžička mezi presbytářem a lodí v měření chybí; její poloha a výška jsou odhad z fotografie.
"""

import argparse
import math
import os
import sys

# bpy musí být první: modul z PyPI teprve při načtení zpřístupní bmesh a mathutils.
import bpy  # isort: skip

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from katedrala_dily import (  # noqa: E402
    GLYF,
    Dil,
    Stena,
    inkoust,
    kamen,
    material_atlasu,
    mapa_okna,
    namir,
    obrys_okna,
    okno,
    parapet,
    priprav_nahledovou_scenu,
    tecna,
    uloz_glb,
)


# --- Terén a společné výšky ----------------------------------------------------------------------------------
def teren(s):
    """Dlažba náměstí klesá od západního průčelí (−1,65 m) k závěru presbytáře (−2,44 m)."""
    return -1.65 + (-2.44 + 1.65) * (s + 29.0) / 58.0


SPODEK = -2.9  # zdi sahají pod dlažbu, aby mezi katedrálou a terénem nevznikla škvíra

# --- Loď (síňové trojlodí) -----------------------------------------------------------------------------------
OKAP_SEVER, OKAP_JIH = 25.3, 25.1
SOKL_LOD, KORDON_LOD = -1.0, 2.75  # vrch soklu a kordonová římsa pod okny
PAS_SEVER, PAS_JIH = -1.39, 9.65  # líce pásu mezi bočními a střední střechou
VRCH_BOKU = 33.47  # boční střechy končí u pásu
OKAP_STREDU, HREBEN_T, HREBEN = 34.5, 4.17, 43.8
STRED_SEVER, STRED_JIH = -1.54, 10.04  # okapy střední střechy
STIT_VYCHOD, STIT_ZAPAD = 12.95, -20.91  # líce východního a západního štítu
VEZ_VYCHOD = -19.30  # východní líc hlavní věže

# Obvod lodi při zemi proti směru hodinových ručiček (při pohledu shora s osou t na jih): severní strana od
# věže na východ, východní stěna, jižní strana na západ, západní průčelí a zpět podél věže. Typ hrany
# začínající v bodě: z = zeď, s = skrytá zeď (za presbytářem a přístavky), p = pilíř, n = výklenek portálu,
# v = líc věže (nekreslí se).
OBVOD_LODI = [
    ((VEZ_VYCHOD, -9.27), 'z'),
    ((-13.16, -9.25), 'p'), ((-13.12, -11.29), 'p'), ((-11.59, -11.25), 'p'), ((-11.60, -9.27), 'z'),
    ((-3.69, -9.32), 'p'), ((-3.63, -11.45), 'p'), ((-2.14, -11.39), 'p'), ((-2.17, -9.33), 'z'),
    ((3.62, -9.16), 'p'), ((3.68, -11.29), 'p'), ((5.18, -11.29), 'p'), ((5.13, -9.17), 'z'),
    ((11.40, -9.19), 'p'), ((11.48, -11.34), 'p'), ((12.96, -11.28), 'p'), ((12.95, -9.23), 's'),
    ((12.86, 16.16), 'p'), ((14.26, 17.24), 'p'), ((13.46, 18.09), 'p'), ((12.28, 16.94), 'z'),
    ((4.99, 16.92), 'p'), ((4.97, 18.79), 'p'), ((3.79, 18.81), 'p'), ((3.78, 16.94), 'z'),
    ((-2.40, 17.05), 'p'), ((-2.42, 18.89), 'p'), ((-3.91, 18.92), 'p'), ((-3.98, 17.07), 'z'),
    ((-11.65, 17.17), 'p'), ((-11.73, 19.14), 'p'), ((-13.04, 19.16), 'p'), ((-13.08, 17.20), 'z'),
    ((-19.67, 17.25), 'p'), ((-19.60, 20.06), 'p'), ((-21.38, 20.13), 'p'), ((-21.47, 17.55), 'z'),
    ((-27.81, 17.60), 'p'), ((-29.97, 19.48), 'p'), ((-31.24, 18.10), 'p'), ((-29.28, 16.33), 'z'),
    ((-29.24, 10.04), 'p'), ((-31.84, 10.02), 'p'), ((-31.84, 7.91), 'p'), ((-29.13, 7.94), 'z'),
    ((-29.13, 6.84), 'n'), ((-27.87, 5.51), 'n'), ((-27.95, 3.11), 'n'), ((-28.60, 2.60), 'n'), ((-29.24, 1.80), 'z'),
    ((-29.24, 0.0), 'v'), ((VEZ_VYCHOD, 0.0), 'v'),
]  # fmt: skip

# Pilíře lodi: zadní hrana u zdi (dva body), přední hrana (dva body), ústupky [(výška, o kolik)], vrch
# šikmé stříšky vpředu a u zdi. Spodní stupeň (předstupeň) má vlastní přední hranu a sedlovou stříšku.
PILIRE_LODI = [
    dict(zad=[(-13.16, -9.25), (-11.60, -9.27)], pred=[(-13.12, -11.29), (-11.59, -11.25)]),
    dict(zad=[(-3.69, -9.32), (-2.17, -9.33)], pred=[(-3.63, -11.45), (-2.14, -11.39)]),
    dict(zad=[(3.62, -9.16), (5.13, -9.17)], pred=[(3.68, -11.29), (5.18, -11.29)]),
    dict(zad=[(11.40, -9.19), (12.95, -9.23)], pred=[(11.48, -11.34), (12.96, -11.28)]),
    dict(zad=[(12.75, 16.16), (12.28, 16.94)], pred=[(14.26, 17.24), (13.46, 18.09)]),
    dict(zad=[(4.99, 16.92), (3.78, 16.94)], pred=[(4.97, 18.79), (3.79, 18.81)]),
    dict(zad=[(-2.40, 17.05), (-3.98, 17.07)], pred=[(-2.42, 18.89), (-3.91, 18.92)]),
    dict(zad=[(-11.65, 17.17), (-13.08, 17.20)], pred=[(-11.73, 19.14), (-13.04, 19.16)]),
    dict(
        zad=[(-19.67, 17.25), (-21.47, 17.55)],
        pred=[(-19.62, 19.04), (-21.41, 19.09)],
        predstupen=([(-19.60, 20.06), (-21.38, 20.13)], 15.78, 17.62),
    ),
    dict(
        zad=[(-27.81, 17.60), (-29.28, 16.33)],
        pred=[(-29.32, 18.88), (-30.59, 17.51)],
        predstupen=([(-29.97, 19.48), (-31.24, 18.10)], 15.78, 17.62),
        vrch=(24.2, 24.9),
    ),
    dict(
        zad=[(-29.24, 10.04), (-29.13, 7.94)],
        pred=[(-30.84, 10.02), (-30.79, 7.92)],
        predstupen=([(-31.84, 10.02), (-31.84, 7.91)], 15.02, 17.62),
        vrch=(24.2, 24.9),
    ),
]
USTUPKY_LODI = [(10.1, 0.3), (17.8, 0.3)]
VRCH_PILIRE_LODI = (22.26, 24.48)

# Okna lodi: bod na zdi, spodek, výška, poloměr, kružba. Široká prostřední okna začínají nad předsíní
# a nad severním přístavkem.
OKNA_LODI = [
    ((-16.15, -9.27), 3.35, 19.55, 1.36, 'kruzba'),
    ((-7.70, -9.28), 8.6, 14.3, 1.91, 'kruzba-velka'),
    ((0.71, -9.25), 3.35, 19.55, 1.35, 'kruzba'),
    ((8.23, -9.20), 3.35, 19.55, 1.36, 'kruzba'),
    ((-16.38, 17.23), 3.35, 19.55, 1.30, 'kruzba'),
    ((-7.82, 17.12), 8.6, 14.3, 2.12, 'kruzba-velka'),
    ((0.68, 17.00), 3.35, 19.55, 1.32, 'kruzba'),
    ((8.55, 16.93), 3.35, 19.55, 1.35, 'kruzba'),
    # Nízká jižní věž: okénko v přízemí na jihu, štěrbina nad ním a okno na západě.
    ((-24.6, 17.58), 1.0, 5.4, 0.55, 'kruzba'),
    ((-24.6, 17.58), 11.6, 1.8, 0.16, 'zaluzie'),
    ((-29.28, 12.6), 2.7, 7.65, 0.75, 'kruzba'),
]
RIMSY_JIZNI_VEZE = (5.55, 15.2)

# Výklenek hlavního portálu v západním průčelí: hloubka 1,3 m, vpředu 5 m, vzadu 2,4 m.
VYKLENEK_ZADNI = 27.91
VYKLENEK_VRCH = 21.2  # pata lomeného oblouku v průčelí, vrchol ve 24,4 m

# --- Presbytář -----------------------------------------------------------------------------------------------
OKAP_PRESBYTARE, HREBEN_PRESBYTARE, HREBEN_PRESBYTARE_T, VRCHOL_ZAVERU = 22.22, 32.56, 4.11, 23.94
SOKL_VYCHOD, KORDON_PRESBYTARE = -1.5, 2.2
# Líce stěn presbytáře v pořadí od severní stěny přes pětiboký závěr k jižní (měřené konce úseků).
USEKY_PRESBYTARE = [
    ((20.51, -1.44), (23.42, -1.46)),
    ((24.41, -1.47), (26.63, -0.57)),
    ((27.46, 0.01), (28.80, 2.03)),
    ((29.07, 2.98), (29.05, 5.37)),
    ((28.85, 6.30), (27.24, 8.30)),
    ((26.37, 8.81), (24.09, 9.55)),
    ((23.09, 9.83), (20.85, 9.84)),
]
PILIRE_PRESBYTARE = [
    dict(zad=[(23.42, -1.47), (24.42, -1.47)], pred=[(23.48, -3.49), (24.47, -3.47)]),
    dict(zad=[(26.63, -0.57), (27.47, 0.01)], pred=[(27.87, -2.07), (28.63, -1.54)]),
    dict(zad=[(28.80, 2.03), (29.06, 2.99)], pred=[(30.66, 1.51), (30.95, 2.47)]),
    dict(zad=[(29.05, 5.37), (28.85, 6.30)], pred=[(31.12, 6.18), (30.94, 7.02)]),
    dict(zad=[(27.25, 8.31), (26.36, 8.82)], pred=[(28.34, 9.79), (27.57, 10.47)]),
    dict(zad=[(24.08, 9.55), (23.10, 9.83)], pred=[(24.11, 11.45), (23.04, 11.48)]),
]
USTUPKY_PRESBYTARE = [(8.0, 0.25), (15.0, 0.25)]
VRCH_PILIRE_PRESBYTARE = (20.10, 21.42)

# --- Šternberská kaple, sakristie a přístavky ------------------------------------------------------------------
KAPLE_HREBEN_T, KAPLE_HREBEN, KAPLE_OKAP, KAPLE_U_ZDI = 12.83, 17.12, 10.44, 12.78
KAPLE_ZACATEK_HREBENE, KAPLE_KONEC_HREBENE = 15.0, 19.16  # valba k lodi na západě i nad závěrem kaple
# Obvod kaple od jihozápadního pilíře lodi k presbytáři (jižní, jihovýchodní a východní stěna a nároží).
OBVOD_KAPLE = [(13.9, 16.9), (18.55, 16.92), (19.44, 16.58), (21.24, 14.88), (21.54, 14.10), (21.61, 11.69), (23.06, 11.02), (23.10, 9.83)]
PILIRE_KAPLE = [
    dict(zad=[(21.55, 14.10), (21.25, 14.89)], pred=[(23.00, 14.62), (22.64, 15.42)]),
    dict(zad=[(19.44, 16.58), (18.55, 16.94)], pred=[(19.99, 17.97), (19.20, 18.29)]),
    dict(zad=[(16.16, 16.88), (15.53, 16.88)], pred=[(16.13, 18.38), (15.23, 18.40)]),
]
SAKRISTIE_OKAP, SAKRISTIE_VRCH = 12.98, 20.24
OBVOD_SAKRISTIE = [(12.95, -9.23), (20.35, -9.01), (21.39, -8.19), (20.53, -1.46)]
# Nárožní pilíř sakristie má tvar L: severní a východní rameno kolem trojbokého jádra.
PILIRE_SAKRISTIE = [
    dict(zad=[(20.35, -9.01), (21.57, -9.25)], pred=[(20.67, -10.98), (21.78, -10.90)]),
    dict(zad=[(21.57, -9.25), (21.39, -8.19)], pred=[(23.31, -9.07), (23.21, -8.02)]),
]
SOKL_SAKRISTIE = [(14.94, -9.22), (14.88, -9.57), (18.61, -9.48), (18.57, -9.12)]  # nízký blok u severní zdi
VEZICKA = (14.32, -2.96, 1.45, 24.2, 26.6)  # s, t, poloměr, okap, vrchol kuželové stříšky (odhad)
# Severní přístavek mezi dvěma pilíři lodi a jižní předsíň s trojúhelným půdorysem.
PRISTAVEK = [(-11.60, -9.27), (-11.98, -12.97), (-3.36, -12.97), (-3.69, -9.32)]
PRISTAVEK_VYSKY = (7.62, 5.92)  # u zdi lodi a na okapu
PRISTAVEK_PILIR = [(-8.20, -12.97), (-8.20, -13.48), (-7.17, -13.49), (-7.18, -12.97)]
PREDSIN = [(-11.70, 17.18), (-11.70, 19.85), (-7.61, 23.67), (-3.95, 19.85), (-3.95, 17.08)]
PREDSIN_OKAP, PREDSIN_HREBEN = 6.76, ((-7.74, 17.13), (-7.73, 18.05), 8.18)
PREDSIN_PILIRE = [(-11.94, 20.25), (-3.54, 19.67)]  # nárožní pilíře natočené o 45°, vrch 5,82 m

# --- Sanktusníky (s, t, výška hřebene, měřítko) --------------------------------------------------------------
SANKTUSNIKY = [(-3.0, HREBEN_T, HREBEN, 1.02), (20.5, HREBEN_PRESBYTARE_T, HREBEN_PRESBYTARE, 0.82)]


def argumenty():
    argv = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else sys.argv[1:]
    parser = argparse.ArgumentParser(description='Postaví loď, presbytář a kaple katedrály a uloží GLB.')
    parser.add_argument('--glb', help='cesta k výstupnímu GLB')
    parser.add_argument('--blend', help='uložit scénu Blenderu')
    parser.add_argument('--nahledy', help='složka pro náhledy')
    parser.add_argument('--atlas', help='atlas katedrály v PNG pro náhledy')
    parser.add_argument('--vez', help='GLB věže z E134 pro náhledy')
    parser.add_argument('--predloha', help='OBJ měřené katedrály pro náhledy')
    return parser.parse_args(argv)


# --- Pravidla souřadnic atlasu -------------------------------------------------------------------------------
def omez(x, a, b):
    return max(a, min(b, x))


def bridlice(p, n):
    """Břidlice jako měřené střechy v cathedral.js: pruhy podél okapu, odstín podle výšky."""
    u = tecna(n)
    delka = math.hypot(n[0], n[1]) or 1.0
    podel = p[0] * u[0] + p[1] * u[1]
    napric = (p[0] * n[0] + p[1] * n[1]) / delka
    return omez(1155 + 9.6 * podel, 808, 1532), omez(500 - 10.1 * min(p[2], 45) - 1.3 * napric, 4, 516)


def omitka(p, n):
    """Světlá omítka štítů a pásu mezi střechami."""
    u = tecna(n)
    podel = p[0] * u[0] + p[1] * u[1]
    return omez(1280 + 10 * podel, 1044, 1524), omez(614 - 4 * (p[2] - 25), 530, 620)


def med_kolem(stred, h0):
    """Měď (předsíň): pruhy kolem svislé osy ve středu, odstín podle výšky nad h0."""

    def pravidlo(p, n):
        u = tecna(n)
        podel = (p[0] - stred[0]) * u[0] + (p[1] - stred[1]) * u[1]
        return omez(920 + 18 * podel, 810, 1030), omez(1000 - 9.7 * (p[2] - h0), 530, 1020)

    return pravidlo


# --- Rovinná geometrie --------------------------------------------------------------------------------------
def plocha_obrysu(body):
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(body, body[1:] + body[:1])) / 2


def normala_hrany(a, b):
    """Vnější normála hrany obrysu obíhajícího proti směru hodinových ručiček (kladná plocha v s, t)."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    delka = math.hypot(dx, dy)
    return dy / delka, -dx / delka


def stena_ven(a, b, n=None):
    """Stěna od a k b s danou vnější normálou (výchozí: obrys proti směru hodinových ručiček)."""
    n = n or normala_hrany(a, b)
    stred = ((a[0] + b[0]) / 2 - n[0], (a[1] + b[1]) / 2 - n[1])
    return Stena(a, b, stred)


def posun_caru(body, d, uzavrena=False):
    """Posune lomenou čáru o d ven (vlevo od směru obíhání proti hodinovým ručičkám), rohy na pokos."""
    pocet = len(body)
    hrany = [(i, (i + 1) % pocet) for i in range(pocet if uzavrena else pocet - 1)]
    normaly = [normala_hrany(body[i], body[j]) for i, j in hrany]
    vysledek = []
    for k in range(pocet):
        pred = normaly[k - 1] if (uzavrena or k > 0) else None
        za = normaly[k] if (uzavrena or k < pocet - 1) else None
        if pred is None or za is None:
            n = pred or za
            vysledek.append((body[k][0] + n[0] * d, body[k][1] + n[1] * d))
            continue
        sx, sy = pred[0] + za[0], pred[1] + za[1]
        kos = 1 + pred[0] * za[0] + pred[1] * za[1]
        if kos < 0.2:  # téměř protisměrné hrany (tenký výstupek): ostrý pokos by ujel daleko
            vysledek.append((body[k][0] + za[0] * d, body[k][1] + za[1] * d))
            continue
        vysledek.append((body[k][0] + sx * d / kos, body[k][1] + sy * d / kos))
    return vysledek


def prusecik(a, b, c, d):
    """Průsečík přímek a–b a c–d v rovině s, t."""
    r = (b[0] - a[0], b[1] - a[1])
    q = (d[0] - c[0], d[1] - c[1])
    det = r[0] * q[1] - r[1] * q[0]
    k = ((c[0] - a[0]) * q[1] - (c[1] - a[1]) * q[0]) / det
    return (a[0] + r[0] * k, a[1] + r[1] * k)


def behy(obvod, typy):
    """Rozdělí uzavřený obvod na souvislé běhy hran daných typů (pro římsy). Vrací seznamy bodů."""
    pocet = len(obvod)
    vybrane = [obvod[i][1] in typy for i in range(pocet)]
    if all(vybrane):
        return [[b for b, _ in obvod] + [obvod[0][0]]]
    start = next(i for i in range(pocet) if not vybrane[i])
    vysledek, beh = [], []
    for k in range(1, pocet + 1):
        i = (start + k) % pocet
        if vybrane[i]:
            if not beh:
                beh = [obvod[i][0]]
            beh.append(obvod[(i + 1) % pocet][0])
        elif beh:
            vysledek.append(beh)
            beh = []
    if beh:
        vysledek.append(beh)
    return vysledek


# --- Složené tvary ------------------------------------------------------------------------------------------
def rimsa_podel(dil, body, h, presah, celo, svah, pravidlo=kamen, spodek=True):
    """Římsa podél lomené čáry (obíhané proti hodinovým ručičkám): spodek, čelo a šikmý vrch ke zdi."""
    venku = posun_caru(body, presah)
    for i in range(len(body) - 1):
        a, b, c, d = body[i], body[i + 1], venku[i + 1], venku[i]
        nx, ny = normala_hrany(a, b)
        if spodek:
            dil.plocha([(*a, h), (*b, h), (*c, h), (*d, h)], pravidlo, (0, 0, -1))
        dil.plocha([(*d, h), (*c, h), (*c, h + celo), (*d, h + celo)], pravidlo, (nx, ny, 0))
        dil.plocha([(*d, h + celo), (*c, h + celo), (*b, h + celo + svah), (*a, h + celo + svah)], pravidlo, (nx, ny, 1))


def rimsy_obvodu(dil, obvod, typy, vysky):
    for beh in behy(obvod, typy):
        for h, presah, celo, svah in vysky:
            rimsa_podel(dil, beh, h, presah, celo, svah)


def fiala(dil, s, t, h0, pul, drik, spice, smer=0.0):
    """Fiála: čtyřboký dřík a jehlan s makovičkou. smer natočí půdorys."""
    rohy = []
    for k in range(4):
        uhel = smer + math.pi / 4 + k * math.pi / 2
        rohy.append((s + pul * math.sqrt(2) * math.cos(uhel), t + pul * math.sqrt(2) * math.sin(uhel)))
    vrch = h0 + drik
    for i in range(4):
        a, b = rohy[i], rohy[(i + 1) % 4]
        nx, ny = (a[0] + b[0]) / 2 - s, (a[1] + b[1]) / 2 - t
        dil.plocha([(*a, h0), (*b, h0), (*b, vrch), (*a, vrch)], kamen, (nx, ny, 0))
        dil.plocha([(*a, vrch), (*b, vrch), (s, t, vrch + spice)], kamen, (nx, ny, 0.3))
    dil.soustruh(s, t, [(vrch + spice - 0.05, 0.05), (vrch + spice + 0.12, 0.09), (vrch + spice + 0.3, 0.0)], 6, kamen)


def pilir(dil, zad, pred, h0, ustupky, vrch, predstupen=None, fiala_nahore=None):
    """Opěrný pilíř: stupně ustupující k zdi, šikmé okapnice mezi nimi a sedlová stříška se štítkem.

    zad: dva body u zdi, pred: dva odpovídající body přední hrany (měřený půdorys horní části),
    ustupky: [(výška, o kolik ustoupí líc)], vrch: (výška štítku vpředu, výška u zdi),
    predstupen: (přední hrana spodního stupně, okap, hřeben jeho sedlové stříšky).
    """
    a, b = zad
    c0, d0 = pred
    osa = ((c0[0] + d0[0]) / 2 - (a[0] + b[0]) / 2, (c0[1] + d0[1]) / 2 - (a[1] + b[1]) / 2)
    hloubka = math.hypot(*osa)
    osa = (osa[0] / hloubka, osa[1] / hloubka)
    bok = (a[0] - b[0], a[1] - b[1])
    delka_boku = math.hypot(*bok)
    bok = (bok[0] / delka_boku, bok[1] / delka_boku)

    def zpet(p, o):
        return (p[0] - osa[0] * o, p[1] - osa[1] * o)

    def steny_stupne(c, d, z, k):
        dil.plocha([(*a, z), (*c, z), (*c, k), (*a, k)], kamen, (*bok, 0))
        dil.plocha([(*c, z), (*d, z), (*d, k), (*c, k)], kamen, (*osa, 0))
        dil.plocha([(*d, z), (*b, z), (*b, k), (*d, k)], kamen, (-bok[0], -bok[1], 0))

    zacatek = h0
    if predstupen:
        (c2, d2), okap, hreben = predstupen
        steny_stupne(c2, d2, h0, okap)
        # Sedlová stříška spodního stupně od líce horního stupně k vnějšímu štítku.
        stred_in, stred_out = ((c0[0] + d0[0]) / 2, (c0[1] + d0[1]) / 2), ((c2[0] + d2[0]) / 2, (c2[1] + d2[1]) / 2)
        hrb_in, hrb_out = (*stred_in, hreben), (*stred_out, hreben)
        dil.plocha([(*c0, okap), (*c2, okap), hrb_out, hrb_in], kamen, (bok[0], bok[1], 1))
        dil.plocha([(*d2, okap), (*d0, okap), hrb_in, hrb_out], kamen, (-bok[0], -bok[1], 1))
        dil.plocha([(*c2, okap), (*d2, okap), hrb_out], kamen, (*osa, 0))
        zacatek = okap
    c, d = c0, d0
    for vyska, o in ustupky:
        steny_stupne(c, d, zacatek, vyska)
        c2, d2 = zpet(c, o), zpet(d, o)
        svah = o * 1.2
        dil.plocha([(*c, vyska), (*d, vyska), (*d2, vyska + svah), (*c2, vyska + svah)], kamen, (*osa, 1))
        dil.plocha([(*a, vyska), (*c, vyska), (*c2, vyska + svah)], kamen, (*bok, 0))
        dil.plocha([(*d, vyska), (*b, vyska), (*d2, vyska + svah)], kamen, (-bok[0], -bok[1], 0))
        dil.plocha([(*a, vyska), (*c2, vyska + svah), (*a, vyska + svah)], kamen, (*bok, 0))
        dil.plocha([(*d2, vyska + svah), (*b, vyska), (*b, vyska + svah)], kamen, (-bok[0], -bok[1], 0))
        c, d, zacatek = c2, d2, vyska + svah
    vpredu, uzdi = vrch
    # Boky nejvyššího stupně končí šikmo (od štítku vpředu stoupají ke zdi), nahoře sedlová stříška.
    dil.plocha([(*a, zacatek), (*c, zacatek), (*c, vpredu), (*a, uzdi)], kamen, (*bok, 0))
    dil.plocha([(*d, zacatek), (*b, zacatek), (*b, uzdi), (*d, vpredu)], kamen, (-bok[0], -bok[1], 0))
    dil.plocha([(*c, zacatek), (*d, zacatek), (*d, vpredu), (*c, vpredu)], kamen, (*osa, 0))
    sirka = math.dist(c, d) / 2
    stred_vpredu = ((c[0] + d[0]) / 2 + osa[0] * 0.08, (c[1] + d[1]) / 2 + osa[1] * 0.08)
    stred_uzdi = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    stit = (*stred_vpredu, vpredu + sirka * 0.9)
    hrbet = (*stred_uzdi, uzdi + sirka * 0.9)
    presah = 0.08
    c_ven, d_ven = (c[0] + bok[0] * presah, c[1] + bok[1] * presah), (d[0] - bok[0] * presah, d[1] - bok[1] * presah)
    a_ven, b_ven = (a[0] + bok[0] * presah, a[1] + bok[1] * presah), (b[0] - bok[0] * presah, b[1] - bok[1] * presah)
    dil.plocha([(*c_ven, vpredu - 0.05), stit, hrbet, (*a_ven, uzdi - 0.05)], kamen, (bok[0], bok[1], 1))
    dil.plocha([(*d_ven, vpredu - 0.05), (*b_ven, uzdi - 0.05), hrbet, stit], kamen, (-bok[0], -bok[1], 1))
    dil.plocha([(*c, vpredu), (*d, vpredu), stit], kamen, (*osa, 0.2))
    if fiala_nahore:
        pul, drik, spice = fiala_nahore
        s, t = stred_vpredu[0] - osa[0] * (pul + 0.05), stred_vpredu[1] - osa[1] * (pul + 0.05)
        zaklad = vpredu + (uzdi - vpredu) * (pul + 0.05) / max(hloubka, 0.5) + sirka * 0.5
        fiala(dil, s, t, zaklad, pul, drik, spice, math.atan2(osa[1], osa[0]))


def plocha_mnohouhelniku(body):
    """Plocha rovinného mnohoúhelníku v prostoru (velikost vektorového součtu)."""
    sx = sy = sz = 0.0
    for p, q in zip(body, body[1:] + body[:1]):
        sx += p[1] * q[2] - p[2] * q[1]
        sy += p[2] * q[0] - p[0] * q[2]
        sz += p[0] * q[1] - p[1] * q[0]
    return math.sqrt(sx * sx + sy * sy + sz * sz) / 2


def slepe_okno(dil, stena, bod, dolni, vyska, r):
    """Malé okénko jen jako kresba na líci (pilíř je plný): plocha 2 cm před stěnou s glyfem kružby."""
    xs = stena.x(bod)
    mapa = mapa_okna(GLYF['kruzba'], dolni, vyska, r)
    body = [stena.bod(xs + x, h, 0.02) for x, h in obrys_okna(dolni, vyska, r)]
    dil.plocha(body, lambda p, n: mapa(stena.x(p) - xs, p[2]), stena.ven())


def zed(dil, a, b, spodek, vrch_a, vrch_b, okna, n=None, pravidlo=kamen):
    """Zeď od a k b s okny (seznam (bod, spodek, výška, poloměr, výplň, hloubka, rozevření, parapet)).

    Okno musí ležet celé ve zdi, jinak by vyplnění plochy kolem otvoru selhalo a ve zdi zůstala díra.
    """
    stena = stena_ven(a, b, n)
    diry = []
    for bod, dolni, vyska, r, vypln, hloubka, rozevreni, s_parapetem in okna:
        xs = stena.x(bod)
        okraj = r + rozevreni + 0.05
        vrch = min(vrch_a, vrch_b)
        if xs - okraj < 0 or xs + okraj > stena.delka or dolni - rozevreni < spodek or dolni + vyska + rozevreni > vrch:
            raise ValueError('Okno %s se nevejde do zdi %s–%s' % (bod, a, b))
        obrys, xs = okno(dil, stena, bod, dolni, vyska, r, hloubka, rozevreni, vypln)
        diry.append(obrys)
        if s_parapetem:
            parapet(dil, stena, xs, dolni - rozevreni, r + rozevreni + 0.1)
    obrys = [stena.bod(0, spodek), stena.bod(stena.delka, spodek), stena.bod(stena.delka, vrch_b), stena.bod(0, vrch_a)]
    plochy = dil.vypln([obrys, *diry], pravidlo, stena.ven())
    ocekavano = plocha_mnohouhelniku(obrys) - sum(plocha_mnohouhelniku(d) for d in diry)
    skutecne = sum(p.calc_area() for p in plochy)
    if abs(skutecne - ocekavano) > 1e-3 * max(ocekavano, 1.0):
        raise ValueError('Zeď %s–%s se nevyplnila (%.2f m² místo %.2f m²)' % (a, b, skutecne, ocekavano))
    return stena


def okna_na_hrane(a, b, okna, n=None):
    """Vybere okna, jejichž bod leží na hraně a–b (do 0,6 m od přímky, mezi konci)."""
    stena = stena_ven(a, b, n)
    vysledek = []
    for okno_ in okna:
        bod = okno_[0]
        x = stena.x(bod)
        vzdalenost = abs((bod[0] - a[0]) * stena.n[0] + (bod[1] - a[1]) * stena.n[1])
        if 0 < x < stena.delka and vzdalenost < 0.6:
            vysledek.append(okno_)
    return vysledek


class Strecha:
    """Rovina střechy: výška klesá se sklonem k ve vodorovném směru spad od bodu (s, t, h)."""

    def __init__(self, bod, spad, k):
        self.bod, self.k = bod, k
        delka = math.hypot(*spad)
        self.spad = (spad[0] / delka, spad[1] / delka)

    def h(self, s, t):
        return self.bod[2] - self.k * ((s - self.bod[0]) * self.spad[0] + (t - self.bod[1]) * self.spad[1])

    def p(self, s, t, nad=0.0):
        return (s, t, self.h(s, t) + nad)


def vikyr(dil, strecha, s, t, pul):
    """Vikýř s trojúhelným čelem (žaluzie) a dvěma plochami stříšky zpět na rovinu střechy."""
    spad, bok = strecha.spad, (-strecha.spad[1], strecha.spad[0])
    h = strecha.h(s, t)
    a = (s - bok[0] * pul, t - bok[1] * pul, h)
    b = (s + bok[0] * pul, t + bok[1] * pul, h)
    vrchol = (s, t, h + 1.7 * pul)
    zpet = 1.85 * pul / strecha.k
    hreben = strecha.p(s - spad[0] * zpet, t - spad[1] * zpet)

    def zaluzie(p, n):
        x = (p[0] - s) * bok[0] + (p[1] - t) * bok[1]
        return 372 + 61 * x / pul, 998 - 180 * (p[2] - h) / (1.7 * pul)

    dil.plocha([a, b, vrchol], zaluzie, (*spad, 0))
    presah = 0.06
    a2 = (a[0] - bok[0] * presah + spad[0] * presah, a[1] - bok[1] * presah + spad[1] * presah, h - 0.05)
    b2 = (b[0] + bok[0] * presah + spad[0] * presah, b[1] + bok[1] * presah + spad[1] * presah, h - 0.05)
    vrchol2 = (vrchol[0] + spad[0] * presah, vrchol[1] + spad[1] * presah, vrchol[2] + presah)
    dil.plocha([a2, vrchol2, hreben], bridlice, (-bok[0], -bok[1], 1))
    dil.plocha([vrchol2, b2, hreben], bridlice, (bok[0], bok[1], 1))


def sanktusnik(dil, s, t, h, m):
    """Sanktusník na hřebeni (profil z cathedral.js): osmiboký sokl, lucerna se sloupky, jehlan a makovice."""
    bridlice_ = inkoust('bridlice')
    dil.soustruh(s, t, [(h - 1.55 * m, 0.83 * m), (h + 0.42 * m, 0.83 * m), (h + 0.63 * m, 1.0 * m), (h + 0.75 * m, 0.87 * m)], 8, bridlice_)
    dil.plocha([(s + 0.87 * m * math.cos(k * math.pi / 4), t + 0.87 * m * math.sin(k * math.pi / 4), h + 0.75 * m) for k in range(8)], bridlice_, (0, 0, 1))
    for k in range(8):
        uhel = k * math.pi / 4
        dil.soustruh(s + 0.71 * m * math.cos(uhel), t + 0.71 * m * math.sin(uhel), [(h + 0.7 * m, 0.096 * m), (h + 2.07 * m, 0.09 * m)], 4, inkoust('zelezo'))
    dil.soustruh(s, t, [(h + 0.75 * m, 0.42 * m), (h + 2.04 * m, 0.42 * m)], 8, inkoust('stin'))
    dil.soustruh(s, t, [(h + 2.04 * m, 0.84 * m), (h + 2.26 * m, 0.94 * m), (h + 2.76 * m, 0.63 * m), (h + 5.8 * m, 0.065 * m)], 8, bridlice_)
    dil.plocha([(s + 0.84 * m * math.cos(k * math.pi / 4), t + 0.84 * m * math.sin(k * math.pi / 4), h + 2.04 * m) for k in range(8)], inkoust('stin'), (0, 0, -1))
    dil.soustruh(s, t, [(h + 5.75 * m, 0.07 * m), (h + 5.85 * m, 0.11 * m), (h + 6.1 * m, 0.1 * m), (h + 6.2 * m, 0.03 * m), (h + 6.72 * m, 0.0)], 6, inkoust('zlato'))


def strecha_plochy(dil, plochy, okap=True):
    """Plochy střechy (seznam mnohoúhelníků 3D). První hrana každé plochy je okap a dostane čelní lištu."""
    for body in plochy:
        stred = [sum(p[k] for p in body) / len(body) for k in range(3)]
        dil.plocha(body, bridlice, (0, 0, 1))
        if okap:
            a, b = body[0], body[1]
            ven = (a[0] + b[0]) / 2 - stred[0], (a[1] + b[1]) / 2 - stred[1]
            dil.plocha([a, b, (b[0], b[1], b[2] - 0.16), (a[0], a[1], a[2] - 0.16)], inkoust('bridlice'), (*ven, 0))


def obruba(dil, body, s0, s1, vyska=0.18):
    """Kamenná obruba štítu nad lomenou čarou body [(t, h)] v rovině mezi s0 a s1."""
    for (t0, h0), (t1, h1) in zip(body, body[1:]):
        dolni = [(s0, t0, h0), (s1, t0, h0), (s1, t1, h1), (s0, t1, h1)]
        horni = [(x, y, z + vyska) for x, y, z in dolni]
        dil.plocha([horni[0], horni[1], horni[2], horni[3]], kamen, (0, 0, 1))
        dil.plocha([dolni[1], dolni[2], horni[2], horni[1]], kamen, (1, 0, 0))
        dil.plocha([dolni[0], dolni[3], horni[3], horni[0]], kamen, (-1, 0, 0))


# --- Části katedrály ----------------------------------------------------------------------------------------
STRECHA_SEVER = Strecha((0.0, PAS_SEVER, VRCH_BOKU), (0, -1), (VRCH_BOKU - OKAP_SEVER) / (PAS_SEVER + 9.27))
STRECHA_JIH = Strecha((0.0, PAS_JIH, VRCH_BOKU), (0, 1), (VRCH_BOKU - OKAP_JIH) / (17.1 - PAS_JIH))
STRED_SEVERNI = Strecha((0.0, HREBEN_T, HREBEN), (0, -1), (HREBEN - OKAP_STREDU) / (HREBEN_T - STRED_SEVER))
STRED_JIZNI = Strecha((0.0, HREBEN_T, HREBEN), (0, 1), (HREBEN - OKAP_STREDU) / (STRED_JIH - HREBEN_T))
STRECHA_ZAPAD = Strecha((STIT_ZAPAD, 0.0, VRCH_BOKU), (-1, 0), 1.0)


def jizni_okap_t(s):
    """Líc jižní zdi lodi (zalomení u pilíře mezi lodí a nízkou jižní věží)."""
    if s <= -21.47:
        return 17.6
    if s <= -19.67:
        return 17.55 + (17.25 - 17.55) * (s + 21.47) / 1.8
    return 17.25 + (16.92 - 17.25) * (s + 19.67) / (12.28 + 19.67)


def strecha_lodi(dil):
    presah = 0.35
    zacatek, konec = VEZ_VYCHOD - 0.15, STIT_VYCHOD - 0.12
    # Severní boční střecha od věže k východnímu štítu.
    t_okap = -9.27 - presah
    strecha_plochy(dil, [[STRECHA_SEVER.p(zacatek, t_okap), STRECHA_SEVER.p(konec, t_okap), (konec, PAS_SEVER, VRCH_BOKU), (zacatek, PAS_SEVER, VRCH_BOKU)]])
    # Jižní boční střecha a valba nad nízkou jižní věží. Okap sleduje lomený líc jižní zdi.
    h_okap = OKAP_JIH - 0.32
    roh = (-29.28 - presah, 17.6 + presah, h_okap)
    vrch_valby = (STIT_ZAPAD, PAS_JIH, VRCH_BOKU)
    stanice = [-21.47, -19.67, konec]
    okap = [(s, jizni_okap_t(s) + presah, h_okap) for s in stanice]
    hreben = [vrch_valby, (-19.67, PAS_JIH, VRCH_BOKU), (konec, PAS_JIH, VRCH_BOKU)]
    strecha_plochy(dil, [[roh, okap[0], vrch_valby]])
    strecha_plochy(dil, [[okap[0], okap[1], hreben[1], hreben[0]], [okap[1], okap[2], hreben[2], hreben[1]]])
    strecha_plochy(dil, [[(roh[0], 0.0, h_okap), roh, vrch_valby, (STIT_ZAPAD, 0.0, VRCH_BOKU)]])
    # Pás mezi bočními a střední střechou a římsa pod okapem střední střechy.
    for t, z, n in ((PAS_SEVER, zacatek, (0, -1)), (PAS_JIH, STIT_ZAPAD, (0, 1))):
        dil.plocha([(z, t, VRCH_BOKU - 0.3), (konec, t, VRCH_BOKU - 0.3), (konec, t, OKAP_STREDU), (z, t, OKAP_STREDU)], omitka, (*n, 0))
        cara = [(z, t), (konec, t)] if n[1] < 0 else [(konec, t), (z, t)]
        rimsa_podel(dil, cara, OKAP_STREDU - 0.32, 0.12, 0.1, 0.1)
    # Střední sedlová střecha od západního po východní štít.
    z, k = STIT_ZAPAD + 0.06, konec
    sever_okap = STRED_SEVERNI.p(0, STRED_SEVER)[2]
    jih_okap = STRED_JIZNI.p(0, STRED_JIH)[2]
    strecha_plochy(
        dil,
        [
            [(z, STRED_SEVER, sever_okap), (k, STRED_SEVER, sever_okap), (k, HREBEN_T, HREBEN), (z, HREBEN_T, HREBEN)],
            [(k, STRED_JIH, jih_okap), (z, STRED_JIH, jih_okap), (z, HREBEN_T, HREBEN), (k, HREBEN_T, HREBEN)],
        ],
    )
    # Hřebenáč.
    dil.plocha([(z, HREBEN_T - 0.12, HREBEN - 0.15), (k, HREBEN_T - 0.12, HREBEN - 0.15), (k, HREBEN_T, HREBEN + 0.08), (z, HREBEN_T, HREBEN + 0.08)], inkoust('bridlice'), (0, -1, 1))
    dil.plocha([(k, HREBEN_T + 0.12, HREBEN - 0.15), (z, HREBEN_T + 0.12, HREBEN - 0.15), (z, HREBEN_T, HREBEN + 0.08), (k, HREBEN_T, HREBEN + 0.08)], inkoust('bridlice'), (0, 1, 1))
    # Vikýře: čtyři na bočních střechách a čtyři menší nahoře na každé straně (podle fotografií).
    for s in (-16.4, -8.0, 0.4, 8.6):
        vikyr(dil, STRECHA_SEVER, s, -5.5, 0.62)
        vikyr(dil, STRECHA_JIH, s, 13.45, 0.62)
        vikyr(dil, STRED_SEVERNI, s, -0.2, 0.38)
        vikyr(dil, STRED_JIZNI, s, 8.7, 0.38)
    sanktusnik(dil, *SANKTUSNIKY[0])


def stity_lodi(dil):
    """Světlé štíty: východní nad presbytářem a západní mezi věží a střední střechou."""
    atika = 0.35
    jih_t = 16.4

    def linie(t):
        if t <= PAS_SEVER:
            return STRECHA_SEVER.h(0, t)
        if t <= HREBEN_T:
            return STRED_SEVERNI.h(0, t)
        if t <= PAS_JIH:
            return STRED_JIZNI.h(0, t)
        return STRECHA_JIH.h(0, t)

    body = [(-9.23, linie(-9.23)), (PAS_SEVER, VRCH_BOKU), (PAS_SEVER, linie(PAS_SEVER + 1e-6)), (HREBEN_T, HREBEN), (PAS_JIH, linie(PAS_JIH - 1e-6)), (PAS_JIH, VRCH_BOKU), (jih_t, linie(jih_t))]
    horni = [(t, h + atika) for t, h in body]
    s = STIT_VYCHOD
    obrys = [(s, -9.23, 25.2), (s, jih_t, 25.2)] + [(s, t, h) for t, h in reversed(horni)]
    dil.plocha(obrys, omitka, (1, 0, 0))
    obruba(dil, horni, s - 0.32, s + 0.1)
    # Kamenný nástavec na vrcholu štítu (fotografie od severovýchodu).
    vrchol = HREBEN + atika + 0.18
    dil.hranol([(s - 0.3, HREBEN_T - 0.3), (s + 0.15, HREBEN_T - 0.3), (s + 0.15, HREBEN_T + 0.3), (s - 0.3, HREBEN_T + 0.3)], vrchol - 0.3, vrchol + 0.9, kamen, vicko=True)
    # Okénka ve štítu (východní průčelí podle fotografie).
    for t, h in ((6.15, 37.8), (2.5, 37.8), (2.05, 32.7), (4.15, 40.6), (6.6, 32.7)):
        dil.plocha([(s + 0.03, t - 0.2, h), (s + 0.03, t + 0.2, h), (s + 0.03, t + 0.2, h + 0.75), (s + 0.03, t - 0.2, h + 0.75)], inkoust('stin'), (1, 0, 0))
    # Západní štít nad valbou, severní konec zapuštěný do věže.
    s = STIT_ZAPAD
    zapad = [(0.0, STRED_SEVERNI.h(0, 0.0) + atika), (HREBEN_T, HREBEN + atika), (PAS_JIH, linie(PAS_JIH - 1e-6) + atika)]
    dil.plocha([(s, 0.0, VRCH_BOKU - 0.3), (s, PAS_JIH, VRCH_BOKU - 0.3)] + [(s, t, h) for t, h in reversed(zapad)], omitka, (-1, 0, 0))
    obruba(dil, zapad, s - 0.1, s + 0.32)


def lod(dil):
    obvod = OBVOD_LODI
    okna = [(bod, dolni, vyska, r, vypln, 0.55 if r > 0.5 else 0.3, 0.3 if r > 0.5 else 0.08, r > 0.5) for bod, dolni, vyska, r, vypln in OKNA_LODI]
    for i, ((a, typ), (b, _)) in enumerate(zip(obvod, obvod[1:] + obvod[:1])):
        if typ not in 'zs':
            continue
        if b[1] < -9.0 and a[1] < -9.0:
            vrch = OKAP_SEVER
        elif a[0] > 12.0 and b[0] > 12.0:
            vrch = 25.2
        elif a[0] < -21.4 and b[0] < -21.4:
            vrch = 25.08
        else:
            vrch = OKAP_JIH
        zed(dil, a, b, SPODEK, vrch, vrch, okna_na_hrane(a, b, okna))
    # Výklenek hlavního portálu: šikmá ostění, zadní stěna s portálem a oknem, lomený oblouk v průčelí.
    vyklenek(dil)
    for p in PILIRE_LODI:
        pilir(dil, p['zad'], p['pred'], SPODEK, USTUPKY_LODI, p.get('vrch', VRCH_PILIRE_LODI), p.get('predstupen'), (0.22, 1.5, 1.6))
    rimsy_obvodu(dil, obvod, 'zp', [(SPODEK, 0.14, SOKL_LOD - SPODEK, 0.16), (KORDON_LOD, 0.12, 0.14, 0.14)])
    # Římsy nízké jižní věže (jižní a západní líc a pilíře mezi nimi).
    zacatek = next(i for i, (b, _) in enumerate(obvod) if b == (-21.47, 17.55))
    konec = next(i for i, (b, _) in enumerate(obvod) if b == (-29.24, 10.04))
    beh = [b for b, _ in obvod[zacatek : konec + 1]]
    for h in RIMSY_JIZNI_VEZE:
        rimsa_podel(dil, beh, h, 0.12, 0.12, 0.16)
    # Korunní římsa pod okapem.
    rimsa_podel(dil, [(VEZ_VYCHOD - 0.2, -9.27), (STIT_VYCHOD, -9.23)], OKAP_SEVER - 0.42, 0.3, 0.18, 0.2)
    rimsa_podel(dil, [(STIT_VYCHOD - 0.5, 16.93), (-19.67, 17.25), (-21.47, 17.55), (-29.28, 17.62), (-29.28, -0.2)], OKAP_JIH - 0.42, 0.3, 0.18, 0.2)


def vyklenek(dil):
    """Hluboký výklenek hlavního portálu (měřený půdorys) s portálem, baldachýnem a velkým oknem vzadu."""
    vpredu_l, vpredu_p = (-29.24, 1.80), (-29.13, 6.84)
    zadni_l, zadni_p = (-VYKLENEK_ZADNI, 3.11), (-VYKLENEK_ZADNI, 5.51)
    stred_t = (vpredu_l[1] + vpredu_p[1]) / 2
    pul_vpredu = (vpredu_p[1] - vpredu_l[1]) / 2
    vrchol = VYKLENEK_VRCH + pul_vpredu * 1.25
    # Průčelí nad výklenkem: zeď od paty oblouku po okap s lomeným obloukem.
    prucelni = stena_ven(vpredu_l, vpredu_p, (-1, 0))
    oblouk = []
    for k in range(9):
        uhel = math.pi * k / 8
        x = -math.cos(uhel) * pul_vpredu
        oblouk.append((x, VYKLENEK_VRCH + (vrchol - VYKLENEK_VRCH) * math.sin(uhel) ** 0.7))
    xs = prucelni.delka / 2
    obrys = [
        prucelni.bod(0, VYKLENEK_VRCH),
        *[prucelni.bod(xs + x, h) for x, h in oblouk],
        prucelni.bod(prucelni.delka, VYKLENEK_VRCH),
        prucelni.bod(prucelni.delka, 25.08),
        prucelni.bod(0, 25.08),
    ]
    dil.plocha(obrys, kamen, (-1, 0, 0))
    # Šikmá ostění a zadní stěna až pod oblouk; nahoře strop výklenku.
    osteni = [vpredu_l, (-28.60, 2.60), zadni_l, zadni_p, vpredu_p]
    for a, b in zip(osteni, osteni[1:]):
        if b == zadni_p and a == zadni_l:
            continue
        n = normala_hrany(a, b)  # míří do zdi; ostění se dívá do výklenku
        dil.plocha([(*a, SPODEK), (*b, SPODEK), (*b, vrchol), (*a, vrchol)], kamen, (-n[0], -n[1], 0))
    strop = [(*p, vrchol) for p in osteni]
    dil.plocha(strop, kamen, (0, 0, -1))
    # Zadní stěna s portálem a oknem.
    zadni = stena_ven(zadni_l, zadni_p, (-1, 0))
    teren_z = teren(-VYKLENEK_ZADNI)
    portal, xs = okno(dil, zadni, (-VYKLENEK_ZADNI, stred_t), teren_z, 6.4, 0.98, 0.35, 0.18, 'dvere')
    velke, _ = okno(dil, zadni, (-VYKLENEK_ZADNI, stred_t), 9.3, 11.0, 0.98, 0.3, 0.12, 'kruzba')
    obrys = [zadni.bod(0, SPODEK), zadni.bod(zadni.delka, SPODEK), zadni.bod(zadni.delka, vrchol), zadni.bod(0, vrchol)]
    dil.vypln([obrys, portal, velke], kamen, zadni.ven())
    # Baldachýn nad portálem: kamenná stříška na konzolách.
    h = teren_z + 6.9
    rohy = [zadni.bod(xs - 1.1, h, 0.0), zadni.bod(xs + 1.1, h, 0.0), zadni.bod(xs + 0.8, h, 0.6), zadni.bod(xs - 0.8, h, 0.6)]
    dil.plocha(rohy, kamen, (0, 0, -1))
    spicka = zadni.bod(xs, h + 1.2, 0.25)
    for i in range(3):
        dil.plocha([rohy[i], rohy[i + 1], spicka], kamen, (-1, 0, 0.6))


def presbytar(dil):
    # Obrys stěn: konce úseků a rohy závěru v průsečících sousedních líců.
    useky = USEKY_PRESBYTARE
    rohy = [prusecik(*useky[i], *useky[i + 1]) for i in range(len(useky) - 1)]
    # Okna: severní pole u závěru, pět oken závěru, jižní okna nad kaplí.
    okna = []
    for a, b in useky[:6]:
        delka = math.dist(a, b)
        okna.append((((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), 2.55, 18.2, min(1.32, delka / 2 - 0.27), 'kruzba', 0.5, 0.15, True))
    okna.append(((21.85, 9.84), 13.2, 7.55, 0.9, 'kruzba', 0.4, 0.15, False))
    okna.append(((16.4, 9.80), 13.6, 7.15, 1.32, 'kruzba', 0.4, 0.2, False))
    # Obvod při zemi: zdi s pilíři v rozích závěru (proti směru hodinových ručiček: sever → východ → jih).
    obvod = [((STIT_VYCHOD - 0.1, -1.46), 's')]
    for p in PILIRE_PRESBYTARE:
        zad, pred = p['zad'], p['pred']
        obvod += [(zad[0], 'p'), (pred[0], 'p'), (pred[1], 'p'), (zad[1], 'z')]
    obvod += [((STIT_VYCHOD - 0.1, 9.83), 'v')]
    for (a, typ), (b, _) in zip(obvod, obvod[1:]):
        if typ in 'zs':
            zed(dil, a, b, SPODEK, OKAP_PRESBYTARE, OKAP_PRESBYTARE, okna_na_hrane(a, b, okna))
    for p in PILIRE_PRESBYTARE:
        pilir(dil, p['zad'], p['pred'], SPODEK, USTUPKY_PRESBYTARE, VRCH_PILIRE_PRESBYTARE)
    beh = [b for b, _ in obvod]
    rimsa_podel(dil, beh[1:-1], SPODEK, 0.14, SOKL_VYCHOD - SPODEK, 0.16, spodek=False)
    rimsa_podel(dil, beh[1:-1], KORDON_PRESBYTARE, 0.12, 0.14, 0.14)
    # Korunní římsa po obvodu stěn (bez pilířů) a střecha s valbou nad závěrem.
    linie = [(STIT_VYCHOD - 0.1, -1.46)] + rohy + [(STIT_VYCHOD - 0.1, 9.83)]
    rimsa_podel(dil, linie, OKAP_PRESBYTARE - 0.4, 0.28, 0.18, 0.18)
    presah = 0.25
    okap = posun_caru(linie, presah)
    k_sever = (HREBEN_PRESBYTARE - OKAP_PRESBYTARE) / (HREBEN_PRESBYTARE_T + 1.46)
    h_okap = OKAP_PRESBYTARE - presah * k_sever
    okap = [(STIT_VYCHOD - 0.05, okap[0][1])] + okap[1:-1] + [(STIT_VYCHOD - 0.05, okap[-1][1])]
    vrchol = (VRCHOL_ZAVERU, HREBEN_PRESBYTARE_T, HREBEN_PRESBYTARE)
    zacatek = (STIT_VYCHOD - 0.05, HREBEN_PRESBYTARE_T, HREBEN_PRESBYTARE)
    plochy = [[(*okap[0], h_okap), (*okap[1], h_okap), vrchol, zacatek]]
    for i in range(1, len(okap) - 2):
        plochy.append([(*okap[i], h_okap), (*okap[i + 1], h_okap), vrchol])
    plochy.append([(*okap[-2], h_okap), (*okap[-1], h_okap), zacatek, vrchol])
    strecha_plochy(dil, plochy)
    sever = Strecha(zacatek, (0, -1), k_sever)
    jih = Strecha(zacatek, (0, 1), (HREBEN_PRESBYTARE - OKAP_PRESBYTARE) / (9.83 - HREBEN_PRESBYTARE_T))
    for s in (16.2, 20.3):
        vikyr(dil, sever, s, 0.9, 0.4)
        vikyr(dil, jih, s, 7.3, 0.4)
    vychod = Strecha(vrchol, (1, 0), (HREBEN_PRESBYTARE - h_okap) / (okap[4][0] - VRCHOL_ZAVERU))
    vikyr(dil, vychod, 27.2, 4.15, 0.4)
    sanktusnik(dil, *SANKTUSNIKY[1])
    # Zlatý kříž na sanktusníku presbytáře.
    s, t, h, m = SANKTUSNIKY[1]
    vrsek = h + 6.72 * m
    for x0, x1, h0, h1 in ((-0.04, 0.04, vrsek - 0.2, vrsek + 0.9), (-0.3, 0.3, vrsek + 0.45, vrsek + 0.53)):
        for d in (-0.03, 0.03):
            dil.plocha([(s + d, t + x0, h0), (s + d, t + x1, h0), (s + d, t + x1, h1), (s + d, t + x0, h1)], inkoust('zlato'), (1 if d > 0 else -1, 0, 0))


def kaple(dil):
    """Šternberská kaple na jižní straně presbytáře s fiálami na pilířích."""
    # Obrys je zadaný od západu k východu po jižní straně, tedy po směru hodinových ručiček: otočit.
    # Čára vede od presbytáře přes východní a jižní stěnu k jihozápadnímu pilíři lodi.
    linie = list(reversed(OBVOD_KAPLE)) + [(STIT_VYCHOD - 0.1, 16.9)]
    okna = [
        (((21.61 + 21.54) / 2, (11.69 + 14.10) / 2), 2.35, 7.0, 0.9, 'kruzba', 0.4, 0.15, True),
        (((21.24 + 19.44) / 2, (14.88 + 16.58) / 2), 2.35, 7.0, 0.96, 'kruzba', 0.4, 0.15, True),
        (((18.55 + 16.15) / 2, (16.93 + 16.88) / 2), 2.35, 7.0, 0.96, 'kruzba', 0.4, 0.15, True),
    ]
    for a, b in zip(linie, linie[1:]):
        zed(dil, a, b, SPODEK, KAPLE_OKAP, KAPLE_OKAP, okna_na_hrane(a, b, okna))
    for p in PILIRE_KAPLE:
        pilir(dil, p['zad'], p['pred'], SPODEK, [(5.0, 0.2)], (9.38, 9.92), fiala_nahore=(0.24, 3.2, 2.2))
    rimsa_podel(dil, linie, SPODEK, 0.14, SOKL_VYCHOD - SPODEK, 0.16, spodek=False)
    rimsa_podel(dil, linie, 1.9, 0.12, 0.14, 0.14)
    rimsa_podel(dil, linie, KAPLE_OKAP - 0.38, 0.26, 0.16, 0.16)
    # Střecha podle měřených rovin: krátký hřeben, valba nad východním závěrem kaple, šikmá plocha k lodi na
    # západě a severní plocha k presbytáři. Nízký blok u pilíře presbytáře má plochou krycí desku.
    presah = 0.22
    okap = posun_caru(linie[2:], presah)
    k_jih = (KAPLE_HREBEN - KAPLE_OKAP) / (16.9 - KAPLE_HREBEN_T)
    h_okap = KAPLE_OKAP - presah * k_jih
    e = [(*p, h_okap) for p in okap]
    e[-1] = (STIT_VYCHOD - 0.05, okap[-1][1], h_okap)
    r0 = (KAPLE_ZACATEK_HREBENE, KAPLE_HREBEN_T, KAPLE_HREBEN)
    r1 = (KAPLE_KONEC_HREBENE, KAPLE_HREBEN_T, KAPLE_HREBEN)
    zed_presbytare = 9.83
    w0 = (STIT_VYCHOD - 0.05, zed_presbytare, KAPLE_U_ZDI)
    w1 = (20.85, zed_presbytare, KAPLE_U_ZDI)
    plochy = [[e[i], e[i + 1], r1] for i in range(4)]
    plochy += [[e[4], e[5], r0, r1], [e[5], e[6], r0]]
    strecha_plochy(dil, plochy)
    strecha_plochy(dil, [[r0, e[6], w0], [w0, w1, r1, r0], [w1, e[0], r1]], okap=False)
    blok = [(20.85, zed_presbytare), (23.10, zed_presbytare), (23.06, 11.02), (21.61, 11.69)]
    dil.plocha([(*p, KAPLE_OKAP) for p in blok], kamen, (0, 0, 1))
    dil.plocha([(*blok[0], KAPLE_OKAP), (*blok[3], KAPLE_OKAP), w1], kamen, (0.9, -0.4, 0))


def sakristie(dil):
    """Sakristie se pultovou střechou, nárožními pilíři s fiálami a okrouhlou schodišťovou věžičkou."""
    a, b, c, d = OBVOD_SAKRISTIE
    k = (SAKRISTIE_VRCH - SAKRISTIE_OKAP) / (9.22 - 1.46)

    def vyska(t):
        return SAKRISTIE_OKAP + k * (t + 9.22)

    okna_sever = [((15.3, -9.2), 5.4, 3.4, 0.5, 'kruzba', 0.3, 0.12, True), ((18.3, -9.12), 5.4, 3.4, 0.5, 'kruzba', 0.3, 0.12, True)]
    zed(dil, a, b, SPODEK, SAKRISTIE_OKAP, SAKRISTIE_OKAP, okna_sever)
    zed(dil, b, c, SPODEK, SAKRISTIE_OKAP, vyska(c[1]), [])
    # Dvě okna nad sebou ve východní stěně (fotografie od severovýchodu).
    bod = (c[0] + (d[0] - c[0]) * 0.47, c[1] + (d[1] - c[1]) * 0.47)
    okna_vychod = [(bod, 1.9, 2.6, 0.42, 'kruzba', 0.3, 0.1, True), (bod, 7.2, 2.9, 0.42, 'kruzba', 0.3, 0.1, True)]
    zed(dil, c, d, SPODEK, vyska(c[1]), vyska(d[1]), okna_vychod)
    dil.hranol(SOKL_SAKRISTIE, SPODEK, 4.28, kamen, vicko=True)
    linie = [a, b, c, d]
    rimsa_podel(dil, linie, SPODEK, 0.14, SOKL_VYCHOD - SPODEK, 0.16, spodek=False)
    rimsa_podel(dil, linie, 2.2, 0.12, 0.14, 0.14)
    rimsa_podel(dil, [a, b], SAKRISTIE_OKAP - 0.36, 0.24, 0.16, 0.16)
    for p in PILIRE_SAKRISTIE:
        pilir(dil, p['zad'], p['pred'], SPODEK, [(6.0, 0.2)], (11.08, 12.52), fiala_nahore=(0.22, 2.6, 1.9))
    dil.plocha([(20.35, -9.01, 12.52), (21.57, -9.25, 12.52), (21.39, -8.19, 12.52)], kamen, (0, 0, 1))
    # Okénko v čele severního ramene nárožního pilíře (měřené v cathedral.js).
    pred = PILIRE_SAKRISTIE[0]['pred']
    slepe_okno(dil, stena_ven(pred[0], pred[1], (0, -1)), ((pred[0][0] + pred[1][0]) / 2, (pred[0][1] + pred[1][1]) / 2), 2.8, 3.0, 0.34)
    presah = 0.25
    s0, s1 = STIT_VYCHOD - 0.05, c[0] + presah
    t0 = a[1] - presah
    h0 = SAKRISTIE_OKAP - presah * k
    strecha_plochy(dil, [[(s0, t0, h0), (s1, t0, h0), (d[0] + presah, d[1], SAKRISTIE_VRCH), (s0, d[1], SAKRISTIE_VRCH)]])
    # Schodišťová věžička v koutě mezi lodí a presbytářem.
    s, t, r, okap_v, vrchol_v = VEZICKA
    dil.soustruh(s, t, [(SAKRISTIE_OKAP, r), (okap_v, r)], 16, kamen)
    dil.soustruh(s, t, [(okap_v - 0.3, r + 0.12), (okap_v, r + 0.12)], 16, kamen)
    dil.soustruh(s, t, [(okap_v, r + 0.25), (vrchol_v, 0.0)], 16, bridlice)
    for h in (15.5, 19.0, 22.0):
        uhel = math.radians(30)
        x, y = s + (r + 0.01) * math.cos(uhel), t + (r + 0.01) * math.sin(uhel)
        bok = (-math.sin(uhel) * 0.1, math.cos(uhel) * 0.1)
        dil.plocha([(x - bok[0], y - bok[1], h), (x + bok[0], y + bok[1], h), (x + bok[0], y + bok[1], h + 0.9), (x - bok[0], y - bok[1], h + 0.9)], inkoust('stin'), (math.cos(uhel), math.sin(uhel), 0))


def pristavky(dil):
    """Severní přístavek mezi pilíři lodi a jižní předsíň s portálem a měděnou stříškou."""
    a, b, c, d = PRISTAVEK
    u_zdi, okap = PRISTAVEK_VYSKY
    otvory = [((s, -12.97), 0.25, 5.15, 0.55, 'zaluzie', 0.3, 0.1, False) for s in (-11.25, -8.95, -6.6, -4.35)]
    zed(dil, a, b, SPODEK, u_zdi - 0.2, okap, [], n=(-1, 0))
    zed(dil, b, c, SPODEK, okap, okap, otvory, n=(0, -1))
    zed(dil, c, d, SPODEK, okap, u_zdi - 0.2, [], n=(1, 0))
    rimsa_podel(dil, [b, c], SPODEK, 0.12, SOKL_LOD - SPODEK, 0.14, spodek=False)
    presah = 0.25
    strecha_plochy(dil, [[(c[0] + presah, c[1] - presah, okap - 0.1), (b[0] - presah, b[1] - presah, okap - 0.1), (a[0] - presah, -9.27, u_zdi), (d[0] + presah, -9.27, u_zdi)]])
    for roh, smer in ((b, -0.75 * math.pi), (c, -0.25 * math.pi)):
        x, y = roh[0] + 0.45 * math.cos(smer), roh[1] + 0.45 * math.sin(smer)
        fiala(dil, x, y, SPODEK, 0.32, okap + 0.4 - SPODEK, 1.2, smer)
    dil.hranol(PRISTAVEK_PILIR, SPODEK, okap, kamen, vicko=True)

    # Jižní předsíň: tři stěny, portál na jihovýchodě, okno na jihozápadě, měděná jehlanová stříška.
    body = PREDSIN
    okna = [
        (((body[2][0] + body[3][0]) / 2, (body[2][1] + body[3][1]) / 2), teren(-5.8) + 0.05, 5.0, 0.85, 'dvere', 0.35, 0.18, False),
        (((body[1][0] + body[2][0]) / 2, (body[1][1] + body[2][1]) / 2), 1.24, 3.65, 0.64, 'kruzba', 0.3, 0.12, True),
    ]
    obvod = list(reversed(body))  # proti směru hodinových ručiček
    for p, q in zip(obvod, obvod[1:]):
        zed(dil, p, q, SPODEK, PREDSIN_OKAP, PREDSIN_OKAP, okna_na_hrane(p, q, okna))
    rimsa_podel(dil, obvod, SPODEK, 0.12, SOKL_LOD - SPODEK, 0.14, spodek=False)
    rimsa_podel(dil, obvod, PREDSIN_OKAP - 0.32, 0.2, 0.14, 0.14)
    # Měděná stanová stříška: krátký hřeben kolmo ke zdi lodi a čtyři plochy k okapu (měřené roviny).
    presah = 0.25
    okap = posun_caru(obvod, presah)
    (s0, t0), (s1, t1), vrch = PREDSIN_HREBEN
    r0, r1 = (s0, t0, vrch), (s1, t1, vrch)
    med = med_kolem((s1, t1), PREDSIN_OKAP)
    h_okap = PREDSIN_OKAP - presah * 0.36
    e = [(*p, h_okap) for p in okap]
    for body_plochy in ([e[0], e[1], r1, r0], [e[1], e[2], r1], [e[2], e[3], r1], [e[3], e[4], r0, r1]):
        stred = [sum(p[k] for p in body_plochy) / len(body_plochy) for k in range(2)]
        dil.plocha(body_plochy, med, (stred[0] - s1, stred[1] - t1, 3))
        a_, b_ = body_plochy[0], body_plochy[1]
        dil.plocha([a_, b_, (*b_[:2], b_[2] - 0.12), (*a_[:2], a_[2] - 0.12)], inkoust('med-plna'), (stred[0] - s1, stred[1] - t1, 0))
    dil.soustruh(s1, t1, [(vrch - 0.05, 0.1), (vrch + 0.5, 0.05), (vrch + 0.62, 0.1), (vrch + 1.0, 0.0)], 6, inkoust('med-plna'))
    for (x, y), smer in zip(PREDSIN_PILIRE, (math.radians(62), math.radians(110))):
        fiala(dil, x, y, SPODEK, 0.38, 5.82 - SPODEK, 1.3, smer)


def postav(atlas=None):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    material = material_atlasu(atlas)
    dily = []
    for nazev, funkce in (
        ('lod', lod),
        ('presbytar', presbytar),
        ('pristavby', lambda d: (kaple(d), sakristie(d), pristavky(d))),
        ('strechy', lambda d: (strecha_lodi(d), stity_lodi(d))),
    ):
        dil = Dil(nazev)
        funkce(dil)
        dily.append(dil.objekt(material))
    return dily


# --- Náhledy ------------------------------------------------------------------------------------------------
def vykresli_nahledy(slozka, predloha, vez):
    os.makedirs(slozka, exist_ok=True)
    kamera = priprav_nahledovou_scenu(predloha, stred_zeme=(0.0, -4.0))
    if vez:
        bpy.ops.import_scene.gltf(filepath=os.path.abspath(vez))
        material = bpy.data.materials.get('atlas-katedraly')
        for obj in bpy.context.selected_objects:
            if obj.type == 'MESH':
                obj.data.materials.clear()
                obj.data.materials.append(material)
    scena = bpy.context.scene
    scena.render.engine = 'CYCLES'
    scena.cycles.samples = 32
    scena.render.image_settings.file_format = 'JPEG'
    scena.render.image_settings.quality = 86
    # Pohledy v Blenderu: X = s (východ), Y = −t (sever), Z nahoru.
    pohledy = {
        '1-od-jihozapadu': ((-75.0, -70.0, 30.0), (-2.0, -4.0, 20.0), 30, (1400, 900)),
        '2-od-severovychodu': ((70.0, 60.0, 22.0), (8.0, -2.0, 18.0), 30, (1400, 900)),
        '3-od-jihovychodu': ((65.0, -55.0, 14.0), (16.0, -8.0, 14.0), 32, (1400, 900)),
        '4-z-vrtulniku': ((-60.0, -80.0, 110.0), (2.0, -4.0, 18.0), 30, (1400, 900)),
        '5-od-severozapadu': ((-80.0, 55.0, 20.0), (-8.0, -2.0, 20.0), 30, (1400, 900)),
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
    print('Loď katedrály: %d dílů, %d trojúhelníků' % (len(objekty), trojuhelniky))
    if volby.glb:
        uloz_glb(objekty, volby.glb)
        print('GLB uložen:', volby.glb)
    if volby.nahledy:
        vykresli_nahledy(volby.nahledy, volby.predloha, volby.vez)
    if volby.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(volby.blend))
        print('Scéna uložena:', volby.blend)


if __name__ == '__main__':
    main()
