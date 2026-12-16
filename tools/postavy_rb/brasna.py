"""Brašna pošťáka přes rameno (E145, krok 4).

Spouští se z kořene repozitáře po sestavení postav E144 (`sestav.py tela`, `kusy` a `urovne`):

    python3 -I tools/postavy_rb/brasna.py [--data data-raw/postavy-mh/rozbaleno]
        [--mezi data-raw/postavy-mh/mezi] [--cil data-raw/postavy-rb/mezi]

Brašnu vymodeluje skript (vlastní dílo) na referenčním těle pohlaví (M2, Z2) v klidové póze nad oblečením
pošťáka (muž `casualsuit05`, žena `female_casualsuit01`, OBLECENI) a naváže ji na trojúhelníky L0 proxy
stejně jako batoh E144 (`kusy.py`):

- **schránka** (část 0, 64 trojúhelníků jako krabice batohu) visí na boku strany 1 natočená o UHEL
  od boku k zádům, aby ji nezasáhla svěšená ruka. Vnitřní stěna leží 5 mm za nejvzdálenějším bodem
  látky. Schránka patří pánvi a s tely typů se naváže znovu tak, aby se na žádném typu nedeformovala
  (tuhé přiložení jako krabice batohu);
- **popruh** (část 1) vede od přední horní hrany schránky kolem pasu, šikmo přes hrudník na rameno
  strany −1 a přes záda zpět k zadní hraně schránky. Průřez je pás 4 cm × 8 mm (PRUREZ_POPRUHU
  batohu) 6 mm nad látkou; odsun_popruhu ho pak zvedne nejméně 2 mm nad látku oblečení pošťáka
  na všech typech pohlaví (na L2 nad obálku). Vrchol popruhu patří pánvi nebo hrudníku podle
  nejbližšího trojúhelníku těla.

Povrch se hledá paprsky zvenku do trupu: tělo bez paží a hlavy a oblečení bez rukávů (svěšená ruka
by jinak zastínila bok). Rozměry jsou pro postavu 1,8 m a přepočtou se podle pasu, krku a ramen těla
jako u batohu. L0 a L1 mají stejnou síť, L2 má popruh z méně průřezů.

Kontroly na všech typech pohlaví a úrovních (meze jako batoh E144): vrcholy brašny v trupu a v látce
oblečení pošťáka mimo rukávy (popruh pod svěšenou paží zakryje paže, zanoření do paží se jen zapíše),
průnik vlasů do brašny, tuhost schránky a úseků popruhu a počty trojúhelníků složeného pošťáka
pod stropy chodce. Výstup `<cil>/kus-brasna-<pohlaví>.npz` (formát kus-*.npz E144, vstup kroku 6)
a `<cil>/brasna-zprava.json`. Opakovaný běh dá stejné bajty.
"""

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

KOREN = Path(__file__).resolve().parents[2]
# python -I nepřidá složku skriptu do cesty modulů; balíčky leží v tools/.
sys.path.insert(0, str(KOREN / 'tools'))

from postavy_mh import kusy as kusy_mh  # noqa: E402
from postavy_mh import npz  # noqa: E402
from postavy_mh import sestav  # noqa: E402

SKRIPT = Path(__file__).resolve()
MEZI_MH = KOREN / 'data-raw' / 'postavy-mh' / 'mezi'
DATA_MH = KOREN / 'data-raw' / 'postavy-mh' / 'rozbaleno'
CIL = KOREN / 'data-raw' / 'postavy-rb' / 'mezi'
VERZE = 'brasna-1'

OBLECENI = {'muz': 'casualsuit05', 'zena': 'female_casualsuit01'}
STRANA = 1  # schránka na boku strany 1 (x > 0), popruh přes rameno strany −1
# Rozměry pro postavu 1,8 m (výšky podle E137: pas 1,0 m, krk 1,46 m), šířka podle ramen jako batoh.
SIRKA, VYSKA, HLOUBKA = 0.30, 0.22, 0.08
HORNI_HRANA = 0.99  # výška horní hrany schránky (E137)
UHEL = 60.0  # natočení schránky od boku k zádům ve stupních
ODSTUP_SCHRANKY = 0.005
ODSTUP_POPRUHU = 0.006  # střed průřezu nad látkou (průřez má ±4 mm)
RAMENO_X = 0.12  # popruh přes rameno 12 cm od středu (jako batoh)
UCHYCENI = 0.85  # popruh se připíná ve 85 % poloviční šířky schránky od středu
# Hustota průřezů popruhu podle úrovně. Na L2 má pošťák obálku a skořápku vlasů 832 trojúhelníků, brašna se
# musí vejít pod strop chodce 1 000: 0,2 dá 13 průřezů a 160 trojúhelníků (pošťák 992).
PRUREZU = {'L0': 1.0, 'L1': 1.0, 'L2': 0.2}
KROK_POPRUHU = 0.05  # vzdálenost průřezů popruhu na L0 (m)
PAZE = ('paze1', 'paze-1', 'predlokti1', 'predlokti-1')

# Meze kontrol (stejné jako batoh v tests/test_postavy_mh_kusy.py). Tuhost části 1 se u brašny měří
# po úsecích popruhu (tuhost_popruhu), schránka (část 0) celá jako krabice batohu.
MEZ_HLOUBKY_MM = 6.0
MEZ_VRCHOLU = 2
MEZ_VLASU_MM = 5.0
MEZ_TUHOSTI_MM = {0: 14.5, 1: 16.0}


class ChybaBrasny(ValueError):
    """Brašna nejde postavit nebo neprošla kontrolou."""


# ----------------------------------------------------------------------------- geometrie ---

def meritka(kostra):
    """(převod výšky E137 na výšku těla, poměr ramen) jako u batohu E144."""
    pas, krk = kostra['pas'][1], kostra['krk'][1]
    k = (krk - pas) / 0.46
    s = float(np.clip(kostra['rameno1'][0] / 0.19, 0.85, 1.05))
    return (lambda y_e137: pas + (y_e137 - 1.0) * k), k, s


def osy_schranky(strana=STRANA, uhel=UHEL):
    """(ven, podél) vodorovné jednotkové vektory: ven od trupu ke schránce, podél šířky schránky dopředu."""
    a = math.radians(uhel)
    ven = np.array([strana * math.cos(a), 0.0, -math.sin(a)])
    podel = np.array([strana * math.sin(a), 0.0, math.cos(a)])
    return ven, podel


def zasahy(pocatky, smer, site):
    """První zásah paprsků z pocatky ve směru smer do kterékoli ze sítí [(P, troj)].

    Vrací (body, normály, zasaženo). Normála je interpolovaná z normál vrcholů zasaženého trojúhelníku
    (na hrubé proxy hladká) a míří proti paprsku, tedy ven z povrchu.
    """
    pocatky = np.atleast_2d(np.asarray(pocatky, dtype=np.float64))
    smery = np.broadcast_to(np.asarray(smer, dtype=np.float64), pocatky.shape).copy()
    nejblizsi = np.full(len(pocatky), np.inf)
    normaly = -smery.copy()
    for P, troj in site:
        if not len(troj):
            continue
        t, i = kusy_mh.vrhni_paprsky(pocatky, smery, P[troj[:, 0]], P[troj[:, 1]], P[troj[:, 2]])
        lepsi = t < nejblizsi
        if not lepsi.any():
            continue
        N = kusy_mh.normaly_vrcholu(P, troj)
        k = troj[i[lepsi]]
        a = P[k[:, 0]]
        v0, v1, v2 = P[k[:, 1]] - a, P[k[:, 2]] - a, pocatky[lepsi] + t[lepsi, None] * smery[lepsi] - a
        d00, d01, d11 = (v0 * v0).sum(1), (v0 * v1).sum(1), (v1 * v1).sum(1)
        d20, d21 = (v2 * v0).sum(1), (v2 * v1).sum(1)
        jmen = d00 * d11 - d01 * d01
        s = (d11 * d20 - d01 * d21) / jmen
        w = (d00 * d21 - d01 * d20) / jmen
        normaly[lepsi] = (1 - s - w)[:, None] * N[k[:, 0]] + s[:, None] * N[k[:, 1]] + w[:, None] * N[k[:, 2]]
        nejblizsi[lepsi] = t[lepsi]
    delka = np.linalg.norm(normaly, axis=1, keepdims=True)
    normaly = np.where(delka > 1e-9, normaly / np.maximum(delka, 1e-300), -smery)
    normaly = np.where(((normaly * smery).sum(axis=1) > 0)[:, None], -normaly, normaly)
    zasazeno = np.isfinite(nejblizsi)
    body = pocatky + np.where(zasazeno, nejblizsi, 0.0)[:, None] * smery
    return body, normaly, zasazeno


def schranka(sit, site, kostra, strana=STRANA):
    """Přidá do sítě schránku (64 trojúhelníků). Vrací (střed, ven, podél, poloviční rozměry, osy stěn)."""
    y, k, s = meritka(kostra)
    ven, podel = osy_schranky(strana)
    rx, ry, rz = 0.5 * SIRKA * s, 0.5 * VYSKA * k, 0.5 * HLOUBKA
    horni = y(HORNI_HRANA)
    cy = horni - ry
    stred_trupu = np.array([kostra['panev'][0], cy, kostra['panev'][2]])
    # vnitřní stěna: nejvzdálenější bod látky v mřížce přes plochu schránky + odstup
    a, b = np.meshgrid(np.linspace(-rx, rx, 9), np.linspace(-ry, ry, 7))
    body = stred_trupu + a.reshape(-1, 1) * podel + b.reshape(-1, 1) * np.array([0.0, 1.0, 0.0])
    t = kusy_mh.vnejsi_bod(body + ven, -ven, site)
    if not np.isfinite(t).any():
        raise ChybaBrasny('Paprsek nenašel bok pro schránku brašny.')
    vnejsi = float((1.0 - t[np.isfinite(t)]).max())
    stred = stred_trupu + ven * (vnejsi + ODSTUP_SCHRANKY + rz)
    uhly = 2 * math.pi * np.arange(8) / 8
    prsteny = []
    for f in (-1.0, -0.8, 0.8, 1.0):
        z = 1.0 if abs(f) < 0.99 else 0.82
        c, si = np.cos(uhly), np.sin(uhly)
        ex = 2.0 / 3.0  # superelipsa s exponentem 3 jako krabice batohu
        bx = rx * z * np.sign(c) * np.abs(c) ** ex
        bz = rz * z * np.sign(si) * np.abs(si) ** ex
        prsteny.append([sit.bod(stred + xx * podel + zz * ven + np.array([0.0, ry * f, 0.0]))
                        for xx, zz in zip(bx, bz)])
    for d, h in zip(prsteny, prsteny[1:]):
        sit.pas(d, h, 'batoh')
    sit.vicko(prsteny[0], sit.bod(stred - np.array([0.0, ry, 0.0])), 'batoh')
    sit.vicko(prsteny[-1], sit.bod(stred + np.array([0.0, ry, 0.0])), 'batoh')
    return stred, ven, podel, (rx, ry, rz), [(stred, stred)] * len(sit.troj)


def _vodorovne(phi, strana=STRANA):
    """Vodorovný jednotkový směr pod úhlem phi (stupně) od boku strany k přední straně (z > 0)."""
    a = math.radians(phi)
    return np.array([strana * math.cos(a), 0.0, math.sin(a)])


def cesta_popruhu(site, kostra, stred, ven, podel, rozmery, strana=STRANA, hustota=1.0):
    """Střednice popruhu a směry ven od těla v jejích bodech: [(bod, ven)] od přední ke zadní hraně schránky.

    Úseky: přední uchycení → kolem pasu dopředu → šikmo přes hrudník → přes rameno strany −1 → šikmo přes
    záda → zadní uchycení. Body úseků na těle leží ODSTUP_POPRUHU nad prvním zásahem paprsku zvenku.
    """
    y, _, s = meritka(kostra)
    rx, ry, rz = rozmery
    horni = stred[1] + ry
    osa = np.array([kostra['panev'][0], 0.0, kostra['panev'][2]])
    xr = -strana * RAMENO_X * s
    nahore = np.array([0.0, 1.0, 0.0])
    body = []

    def na_tele(bod, smer):
        """Bod nad látkou a normála povrchu: paprsek z bod + smer dovnitř (−smer)."""
        smer = np.asarray(smer, dtype=np.float64)
        smer = smer / np.linalg.norm(smer)
        zasah, normala, zasazeno = zasahy(np.asarray(bod)[None] + smer, -smer, site)
        if not zasazeno[0]:
            raise ChybaBrasny(f'Paprsek nenašel trup pro popruh v bodě {np.round(bod, 3).tolist()}.')
        return zasah[0] + normala[0] * ODSTUP_POPRUHU, normala[0]

    def pocet(delka):
        return max(2, int(math.ceil(delka * hustota / KROK_POPRUHU)) + 1)

    # přední uchycení na horní stěně schránky a kolem pasu dopředu
    predni = stred + podel * UCHYCENI * rx + nahore * ry
    body.append((predni, nahore))
    phi0 = math.degrees(math.atan2(predni[2] - osa[2], strana * (predni[0] - osa[0])))
    phi1 = 55.0
    y_pas = horni + 0.02
    for phi in np.linspace(phi0 + 12.0, phi1, pocet(0.25))[:]:
        d = _vodorovne(phi, strana)
        body.append(na_tele(np.array([osa[0], y_pas, osa[2]]), d))
    # šikmo přes hrudník k rameni (paprsky zepředu)
    zacatek = body[-1][0]
    y142, y13 = y(1.42), y(1.3)
    for f in np.linspace(0.0, 1.0, pocet(np.hypot(zacatek[0] - xr, y13 - zacatek[1])))[1:]:
        x = zacatek[0] + (xr - zacatek[0]) * f
        yy = zacatek[1] + (y13 - zacatek[1]) * f
        body.append(na_tele(np.array([x, yy, 0.0]), [0.0, 0.0, 1.0]))
    # přes rameno: vpředu, nahoře, vzadu (jako popruh batohu)
    vpredu = na_tele(np.array([xr, y142, 0.0]), [0.0, 0.0, 1.0])
    vzadu = na_tele(np.array([xr, y142, 0.0]), [0.0, 0.0, -1.0])
    body.append(vpredu)
    for f, smer in ((0.25, [0.0, 1.0, 1.0]), (0.5, [0.0, 1.0, 0.0]), (0.75, [0.0, 1.0, -1.0])):
        z = vpredu[0][2] + (vzadu[0][2] - vpredu[0][2]) * f
        body.append(na_tele(np.array([xr, y142 + 0.03, z]), smer))
    body.append(vzadu)
    # šikmo přes záda k zadnímu uchycení (paprsky zezadu)
    zadni = stred - podel * UCHYCENI * rx + nahore * ry
    cil = np.array([zadni[0], horni + 0.03])
    for f in np.linspace(0.0, 1.0, pocet(np.hypot(cil[0] - xr, y13 - cil[1])))[1:]:
        x = xr + (cil[0] - xr) * f
        yy = y13 + (cil[1] - y13) * f
        body.append(na_tele(np.array([x, yy, 0.0]), [0.0, 0.0, -1.0]))
    body.append((zadni, nahore))
    return [body[0]] + zvedni_tetivy(site, usad_prurezy(site, body))[1:-1] + [body[-1]]


def zvedni_tetivy(site, body, kol=4):
    """Zvedne průřezy tak, aby nad povrchem zůstal i celý úsek mezi nimi, ne jen průřezy samy.

    Rovný úsek mezi průřezy (tětiva) se na zakřiveném trupu zařízne dovnitř: při kroku 5 cm o 2 mm, na L2
    s řídkými průřezy o několik centimetrů. Ve čtvrtinách každého úseku se na střednici a na obou okrajích
    pásu najde povrch paprskem podél průměrné normály a oba konce úseku se zvednou o chybějící výšku.
    Uchycení na schránce (první a poslední bod) zůstanou.
    """
    body = [(np.array(b, dtype=np.float64), np.asarray(v, dtype=np.float64)) for b, v in body]
    pul = max(abs(dx) for dx, _ in kusy_mh.PRUREZ_POPRUHU)
    for _ in range(kol):
        zdvih = np.zeros(len(body))
        for i in range(1, len(body) - 2):
            (a, na), (b, nb) = body[i], body[i + 1]
            n = na + nb
            n /= np.linalg.norm(n)
            tecna = b - a
            tecna /= np.linalg.norm(tecna)
            bok = np.cross(n, tecna)
            vzorky = np.array([a + (b - a) * f + bok * dx for f in (0.25, 0.5, 0.75) for dx in (-pul, 0.0, pul)])
            zasah, _, zasazeno = zasahy(vzorky + n * 0.3, -n, site)
            if not zasazeno.any():
                continue
            chybi = ((zasah[zasazeno] - vzorky[zasazeno]) @ n).max() + ODSTUP_POPRUHU
            zdvih[i] = max(zdvih[i], chybi)
            zdvih[i + 1] = max(zdvih[i + 1], chybi)
        zdvih[0] = zdvih[-1] = 0.0
        if zdvih.max() <= 1e-4:
            break
        body = [(b + v * z, v) for (b, v), z in zip(body, zdvih)]
    return body


def usad_prurezy(site, body):
    """Natočí a zvedne průřezy popruhu na těle tak, aby plochý pás ležel na povrchu.

    V každém bodě se z normály a tečny střednice spočte příčný směr; paprsky na obou okrajích pásu
    najdou povrch pod nimi. Příčný směr průřezu vede spojnicí okrajových zásahů (pás se na zakřiveném
    povrchu nakloní jako skutečný popruh) a střed se zvedne tak, aby spodní stěna byla nad středem
    i nad oběma okraji nejméně ODSTUP_POPRUHU − tloušťka/2 (2 mm).
    """
    cesta = np.array([b for b, _ in body])
    pul = max(abs(dx) for dx, _ in kusy_mh.PRUREZ_POPRUHU)
    vysledek = []
    for i, (bod, normala) in enumerate(body):
        tecna = cesta[min(i + 1, len(cesta) - 1)] - cesta[max(i - 1, 0)]
        tecna /= np.linalg.norm(tecna)
        ven0 = normala - (normala @ tecna) * tecna
        ven0 /= np.linalg.norm(ven0)
        bok0 = np.cross(ven0, tecna)
        povrch = bod - normala * ODSTUP_POPRUHU
        okraje = povrch + np.array([-pul, pul])[:, None] * bok0
        zasah, _, zasazeno = zasahy(okraje + ven0 * 0.3, -ven0, site)
        okraje = np.where(zasazeno[:, None], zasah, okraje)
        bok = okraje[1] - okraje[0]
        bok -= (bok @ tecna) * tecna
        bok /= np.linalg.norm(bok)
        ven = np.cross(tecna, bok)
        if ven @ ven0 < 0:
            ven = -ven
        zdvih = max(float((q - povrch) @ ven) for q in (povrch, okraje[0], okraje[1]))
        vysledek.append((povrch + ven * (zdvih + ODSTUP_POPRUHU), ven))
    return vysledek


def popruh(sit, body):
    """Přidá do sítě popruh po průřezech PRUREZ_POPRUHU (4 vrcholy) podél střednice. Vrací osy stěn."""
    cesta = np.array([b for b, _ in body])
    osy = []
    prsteny = []
    for i, (bod, smer) in enumerate(body):
        tecna = cesta[min(i + 1, len(cesta) - 1)] - cesta[max(i - 1, 0)]
        tecna /= np.linalg.norm(tecna)
        ven = smer - (smer @ tecna) * tecna
        ven /= np.linalg.norm(ven)
        bok = np.cross(ven, tecna)
        prsteny.append([sit.bod(bod + dx * bok + dn * ven) for dx, dn in kusy_mh.PRUREZ_POPRUHU])
    for i, (d, h) in enumerate(zip(prsteny, prsteny[1:])):
        sit.pas(d, h, 'batoh')
        osy += [(cesta[i], cesta[i + 1])] * 8
    return osy


def brasna(site, kostra, strana=STRANA, hustota=1.0):
    """Brašna na referenčním těle: (P, troj, skupina, část); část 0 je schránka (64 trojúhelníků), 1 popruh."""
    sit = kusy_mh.Sit()
    stred, ven, podel, rozmery, osy = schranka(sit, site, kostra, strana)
    pocet_schranky = len(sit.troj)
    osy += popruh(sit, cesta_popruhu(site, kostra, stred, ven, podel, rozmery, strana, hustota))
    P, troj, skupina = sit.hotova(osy)
    cast = np.r_[np.zeros(pocet_schranky, dtype=np.int64), np.ones(len(troj) - pocet_schranky, dtype=np.int64)]
    return P, troj, skupina, cast


# ------------------------------------------------------------------------------ vazba ---

def trup_tela(topo0):
    """Trojúhelníky těla L0 bez paží (svěšená ruka by zastínila bok)."""
    paze = [kusy_mh.JEMNE_DILY.index(d) for d in PAZE]
    return ~np.isin(topo0.jemny_troj, paze)


def site_trupu(telo_P, topo0, latka):
    """Sítě pro paprsky: trup těla a látka oblečení bez rukávů [(P, troj)]."""
    P_o, _ = kusy_mh.umisti(latka.vazba, telo_P, topo0.troj)
    return [(telo_P, topo0.troj[trup_tela(topo0)]), (P_o, latka.troj[kusy_mh.latka_mimo_ruce(latka, topo0)])]


def dily_vrcholu(P, troj, cast, telo_P, topo0):
    """Jemný díl vrcholu: schránka pánev, popruh pánev nebo hrudník podle nejbližšího trojúhelníku těla."""
    panev, hrudnik = kusy_mh.JEMNE_DILY.index('panev'), kusy_mh.JEMNE_DILY.index('hrudnik')
    jemny = np.full(len(P), hrudnik, dtype=np.int64)
    jemny[np.unique(troj[cast == 0])] = panev
    popruh_v = np.setdiff1d(np.unique(troj[cast == 1]), np.unique(troj[cast == 0]))
    t_idx = kusy_mh.nejblizsi_trojuhelniky(P[popruh_v], telo_P, topo0.troj)[0]
    jemny[popruh_v] = np.where(topo0.jemny_troj[t_idx] == panev, panev, hrudnik)
    return jemny


def uroven_brasny(P, troj, skupina, cast, telo_ref, topo0, jmena, tela_typu):
    """Úroveň brašny navázaná na L0 proxy referenčního těla; schránka tuze na každém typu (jako batoh)."""
    jemny = dily_vrcholu(P, troj, cast, telo_ref.L0, topo0)
    kost = {kusy_mh.JEMNE_DILY.index('panev'): 'pelvis', kusy_mh.JEMNE_DILY.index('hrudnik'): 'spine_03'}
    W53 = np.zeros((len(P), len(jmena)))
    for dil, jmeno in kost.items():
        W53[jemny == dil, jmena.index(jmeno)] = 1.0
    N = kusy_mh.normaly_vrcholu(P, troj)
    u = kusy_mh._dokonci(P, N, np.zeros((len(P), 2)), troj, skupina, W53, np.full(len(P), -1, dtype=np.int64),
                         np.zeros((len(P), 2)), np.full(len(troj), -1, dtype=np.int64), telo_ref, topo0, jmena,
                         jemny=jemny)
    u.cast = cast
    v = np.unique(troj[cast == 0])
    cile = [(telo.L0, kusy_mh.tuhe_prilozeni(P[v], kusy_mh.umisti(u.vazba, telo.L0, topo0.troj)[0][v]))
            for telo in tela_typu]
    tuha = kusy_mh.svaz(P[v], N[v], jemny[v], telo_ref.L0, topo0.troj, topo0.jemny_troj, cile=cile)
    u.vazba.troj[v], u.vazba.bary[v] = tuha.troj, tuha.bary
    u.vazba.posun[v], u.vazba.normala[v] = tuha.posun, tuha.normala
    return u


# ---------------------------------------------------------------------------- kontroly ---

def v_tele(P_d, telo_P, troj_telo):
    """Vrcholy doplňku pod povrchem těla (znaménková vzdálenost pod −1 mm): (počet, nejhlubší v mm)."""
    sd = kusy_mh.znamenkova_vzdalenost(P_d, telo_P, troj_telo)
    uvnitr = sd < -0.001
    return int(uvnitr.sum()), float(-sd[uvnitr].min() * 1000) if uvnitr.any() else 0.0


def tuhost_popruhu(u, tela_typu, topo0):
    """Největší odchylka (mm) úseku popruhu (dva sousední průřezy) od tuhého přiložení na typech.

    Popruh přes celý trup se s obvodem těla typu natahuje (jako skutečný popruh), tuhý být nemůže; tvar
    pásu ale musí zůstat: každý úsek se na všech typech přiloží tuze.
    """
    prsten = kusy_mh.prsteny_popruhu(u.troj, u.cast)
    nejvic = 0.0
    for telo in tela_typu:
        P, _ = kusy_mh.umisti(u.vazba, telo.L0, topo0.troj)
        for i in range(int(prsten.max())):
            v = np.nonzero((prsten == i) | (prsten == i + 1))[0]
            nejvic = max(nejvic, float(np.linalg.norm(kusy_mh.tuhe_prilozeni(u.polohy[v], P[v]) - P[v], axis=1).max()))
    return nejvic * 1000


def vlasy_v_brasne(u, vlasy, telo, topo0, dosah=0.05):
    """Nejhlubší průnik vrcholů vlasů do brašny (mm) na typu podle znaménkové vzdálenosti (jako prunik_batohu E144).

    Počítají se jen vrcholy vlasů do dosah od povrchu brašny: popruh je pás 8 mm a vrchol vlasů daleko od něj
    má nejbližší bod na hraně pásu, kde znaménko podle jednoho trojúhelníku neplatí (vlasy na temeni by
    se jinak ohlásily 15 cm „uvnitř“ popruhu na rameni). Do schránky hluboké 8 cm se dosah 5 cm vejde celý.
    """
    P_b, _ = kusy_mh.umisti(u.vazba, telo.L0, topo0.troj)
    P_v, _ = kusy_mh.umisti(vlasy.vazba, telo.L0, topo0.troj)
    sd = kusy_mh.znamenkova_vzdalenost(P_v, P_b, u.troj)
    uvnitr = (sd < 0) & (sd > -dosah)
    return float(-sd[uvnitr].min() * 1000) if uvnitr.any() else 0.0


def kontroly(urovne, pohlavi, tela_typu, topo0, latky, vlasy):
    """Kontroly brašny jednoho pohlaví. latky {úroveň: Uroven oblečení (L2 obálka)}, vlasy {jméno: {úroveň: Uroven}}.

    Popruh vede jako u skutečné brašny mezi svěšenou paží a bokem, kde je u mužů v bundě jen 1–2 cm místa.
    Do paže se proto zanoří a paže ho tam zakryje. Meze E144 platí pro trup: tělo bez paží (`v_tele`)
    a oblečení bez rukávů (`v_latce`, normála z trupu, aby paprsek nemířil z paže do boku). Zanoření
    do paží se jen zapíše (`v_tele_s_pazemi`, celé tělo).
    """
    vysledek = {'v_tele': {}, 'v_latce': {}, 'v_tele_s_pazemi': {}, 'vlasy': {}}
    trup = topo0.troj[trup_tela(topo0)]
    for uroven, u in sorted(urovne.items()):
        latka = latky[uroven]
        latka_trupu = latka.troj[kusy_mh.latka_mimo_ruce(latka, topo0)]
        for telo in tela_typu:
            klic = f'{telo.id}_{uroven}'
            P_d, _ = kusy_mh.umisti(u.vazba, telo.L0, topo0.troj)
            n, h = v_tele(P_d, telo.L0, trup)
            vysledek['v_tele'][klic] = {'vrcholu': n, 'nejhlubsi_mm': h}
            n, h = v_tele(P_d, telo.L0, topo0.troj)
            vysledek['v_tele_s_pazemi'][klic] = {'vrcholu': n, 'nejhlubsi_mm': h}
            P_o, _ = kusy_mh.umisti(latka.vazba, telo.L0, topo0.troj)
            n, h = kusy_mh.doplnek_v_kusu(P_d, telo.L0, trup, P_o, latka_trupu)
            vysledek['v_latce'][klic] = {'vrcholu': n, 'nejhlubsi_mm': h}
        for jmeno, v in sorted(vlasy.items()):
            vysledek['vlasy'][f'{jmeno}_{uroven}'] = max(vlasy_v_brasne(u, v[uroven], telo, topo0)
                                                         for telo in tela_typu)
    # tuhost se měří na L0 jako u batohu E144; L2 má úseky popruhu 20–30 cm, jejich odchylka se jen zapíše
    vysledek['tuhost'] = {'0': kusy_mh.tuhost_casti(urovne['L0'], tela_typu, topo0)[0],
                          '1': tuhost_popruhu(urovne['L0'], tela_typu, topo0)}
    vysledek['tuhost_popruhu_urovne'] = {uroven: tuhost_popruhu(u, tela_typu, topo0)
                                         for uroven, u in sorted(urovne.items())}
    return vysledek


def chyby_kontrol(k, povolene_vlasy):
    chyby = []
    for druh in ('v_tele', 'v_latce'):
        for klic, v in k[druh].items():
            if v['vrcholu'] > MEZ_VRCHOLU or v['nejhlubsi_mm'] > MEZ_HLOUBKY_MM:
                chyby.append(f'{druh} {klic}: {v["vrcholu"]} vrcholů, {v["nejhlubsi_mm"]:.1f} mm')
    for klic, mm in k['vlasy'].items():
        if klic.rsplit('_', 1)[0] in povolene_vlasy and mm > MEZ_VLASU_MM:
            chyby.append(f'vlasy {klic}: {mm:.1f} mm')
    for c, mm in k['tuhost'].items():
        if mm > MEZ_TUHOSTI_MM[int(c)]:
            chyby.append(f'tuhost části {c}: {mm:.1f} mm')
    return chyby


def chyby_stropu(podoby):
    """Složený pošťák nad stropem chodce: ['účes úroveň: počet > strop']."""
    strop = podoby['strop']
    return [f'{vlasy} {u}: {n} trojúhelníků > {strop[u]}' for vlasy, pocty in sorted(podoby.items())
            if vlasy != 'strop' for u, n in sorted(pocty.items()) if n > strop[u]]


# --------------------------------------------------------------------------- sestavení ---

def otisk(mezi, obleceni):
    """Otisk vstupů: tento skript, kusy.py a výsledky E144, ze kterých brašna vzniká."""
    soubory = [SKRIPT, KOREN / 'tools' / 'postavy_mh' / 'kusy.py', Path(mezi) / 'tela-topologie.npz']
    soubory += sorted(Path(mezi).glob('telo-[MZ][1-6].npz'))
    for o in obleceni:
        soubory += [Path(mezi) / f'kus-{o}.npz', Path(mezi) / f'kus-obalka-{o}.npz']
    return npz.otisk_vstupu(soubory, VERZE)


def sestav_brasnu(data=DATA_MH, mezi=MEZI_MH, cil=CIL, manifest=sestav.MANIFEST, vypis=print):
    manifest_data, typy, polozky, _, podklady, tela, topologie = sestav.nacti_vstupy_kusu(data, mezi, manifest)
    jmena = list(podklady.rig.jmena)
    pravidla = manifest_data['pravidla']
    tela_pohlavi = sestav.tela_podle_pohlavi(tela)
    mezi, cil = Path(mezi), Path(cil)
    cil.mkdir(parents=True, exist_ok=True)
    zprava = {'verze': VERZE, 'otisk': otisk(mezi, sorted(OBLECENI.values())), 'brasna': {}}
    for pohlavi in kusy_mh.POHLAVI:
        ref = tela[kusy_mh.REFERENCE[pohlavi]]
        topo0 = topologie[pohlavi, 'L0']
        obleceni = OBLECENI[pohlavi]
        kus_obl = kusy_mh.kus_z_npz(npz.nacti_npz(mezi / f'kus-{obleceni}.npz'))
        obalka = kusy_mh.kus_z_npz(npz.nacti_npz(mezi / f'kus-obalka-{obleceni}.npz'))['L2']
        latky = {'L0': kus_obl['L0'], 'L1': kus_obl['L1'], 'L2': obalka}
        site = site_trupu(ref.L0, topo0, kus_obl['L0'])
        urovne = {}
        for uroven in kusy_mh.UROVNE:
            P, troj, skupina, cast = brasna(site, ref.kostra, STRANA, PRUREZU[uroven])
            u = uroven_brasny(P, troj, skupina, cast, ref, topo0, jmena, tela_pohlavi[pohlavi])
            kusy_mh.odsun_popruhu(u, [latky[uroven]], tela_pohlavi[pohlavi], ref, topo0)
            kusy_mh.masky_urovne(u, 'doplnek', uroven, np.zeros(0, dtype=np.int64), ref, topologie, pohlavi)
            if uroven != 'L2':
                kusy_mh.over_masky([u], tela_pohlavi[pohlavi], topologie, pohlavi, uroven)
            urovne[uroven] = u
        jmeno = f'brasna-{pohlavi}'
        meta = {'jmeno': jmeno, 'polozka': 'brasna', 'pohlavi': pohlavi, 'druh': 'doplnek'}
        npz.uloz_npz(cil / f'kus-{jmeno}.npz', kusy_mh.pole_kusu(urovne, jmena, meta))
        vlasy_pohlavi = sorted(p.id for p in polozky.values() if p.druh == 'vlasy' and pohlavi in p.pohlavi)
        vlasy = {v: kusy_mh.kus_z_npz(npz.nacti_npz(mezi / f'kus-{v}.npz')) for v in vlasy_pohlavi}
        k = kontroly(urovne, pohlavi, tela_pohlavi[pohlavi], topo0, latky, vlasy)
        povolene = [v for v in vlasy_pohlavi if brasna_povolena(v, pravidla)]
        podoby = pocty_postaka(pohlavi, obleceni, povolene, polozky, kus_obl, urovne, mezi, topologie)
        chyby = chyby_kontrol(k, povolene) + chyby_stropu(podoby)
        zprava['brasna'][jmeno] = {
            'obleceni': obleceni, 'vlasy': povolene,
            'trojuhelniku': {u: int(len(x.troj)) for u, x in sorted(urovne.items())},
            'kontroly': k, 'chyby': chyby, 'podoby': podoby}
        vypis(f'{jmeno}: ' + ', '.join(f'{u} {len(x.troj)}' for u, x in sorted(urovne.items()))
              + (f'; chyby: {"; ".join(chyby)}' if chyby else '; kontroly v pořádku'))
    text = json.dumps(sestav.zaokrouhli(zprava, 4), ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    npz.zapis_atomicky(cil / 'brasna-zprava.json', text.encode('utf-8'))
    chyby = [c for b in zprava['brasna'].values() for c in b['chyby']]
    if chyby:
        raise ChybaBrasny('Brašna neprošla kontrolou: ' + '; '.join(chyby))
    return zprava


def brasna_povolena(vlasy, pravidla):
    """Brašna se nenosí s účesy, se kterými se nenosí batoh (dlouhé vlasy a cop přes popruh na zádech)."""
    return vlasy not in pravidla['batoh_ne_s']


def pocty_postaka(pohlavi, obleceni, vlasy, polozky, kus_obl, urovne, mezi, topologie):
    """Trojúhelníky složeného pošťáka (L0, L1, L2) pro každý povolený účes a jejich strop."""
    boty = kusy_mh.jmeno_kusu(polozky[polozky[obleceni].boty], pohlavi)
    oci = f'oci-{pohlavi}'
    kusy = {obleceni: kus_obl, f'brasna-{pohlavi}': urovne}
    for jmeno in [boty, oci, f'obalka-{obleceni}'] + list(vlasy):
        kusy[jmeno] = kusy_mh.kus_z_npz(npz.nacti_npz(Path(mezi) / f'kus-{jmeno}.npz'))
    vysledek = {}
    for v in vlasy:
        p = kusy_mh.Podoba(typ='', pohlavi=pohlavi, obleceni=obleceni, boty=boty, vlasy=v, oci=oci,
                           doplnek=f'brasna-{pohlavi}')
        vysledek[v] = {u: n for u, (n, _) in kusy_mh.pocty_podoby(p, kusy, topologie).items()}
    vysledek['strop'] = dict(kusy_mh.STROP_CHODCE)
    return vysledek


def main(argv=None):
    parser = argparse.ArgumentParser(description='Brašna pošťáka přes rameno (E145, krok 4).')
    parser.add_argument('--data', type=Path, default=DATA_MH, help='rozbalené podklady MakeHuman (E144)')
    parser.add_argument('--mezi', type=Path, default=MEZI_MH, help='mezivýsledky postav E144')
    parser.add_argument('--cil', type=Path, default=CIL, help='složka výsledku (mimo git)')
    volby = parser.parse_args(argv)
    try:
        sestav_brasnu(volby.data, volby.mezi, volby.cil)
    except (ChybaBrasny, OSError, ValueError) as chyba:
        print(f'Chyba: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
