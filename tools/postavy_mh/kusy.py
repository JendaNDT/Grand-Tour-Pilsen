"""Oblečení, boty, vlasy, oči a doplňky chodců (E144, krok 4): napasování, vazba na tělo, masky skrytí.

Čistý Python s numpy, bez Blenderu, deterministický. Soubory .pack z archivu ara3d se jen čtou jako data
a každý se před rozebráním ověří otiskem sha256 ze seznamu „soubory“ v tools/postavy-mh.json (jako telo.py).

Postup pro jeden kus (tabulka „polozky“ v manifestu):

1. Napasování vzorcem mhclo na referenční tělo pohlaví (M2, Z2) v A-póze (pack.napasuj).
2. Váhy kostí rigu z refs (pack.prenes_vahy) a přepózování do klidové pózy hry stejnými rotacemi kostí,
   měřítkem a posunem jako tělo (telo.sestav_telo). Výsledek leží na referenčním těle v klidové póze.
3. Vazba na trojúhelníky L0 proxy referenčního těla: trojúhelník stejného jemného dílu (11 dílů hry,
   chodidlo zvlášť), barycentrické souřadnice (u, v) nejbližšího bodu, posun (dt, db, dn) a normála v místní
   soustavě trojúhelníku (t ve směru první hrany, n normála, b = n × t). Hra kus položí na libovolný typ
   vzorcem p = a + u·e1 + v·e2 + dt·t + db·b + dn·n. Trojúhelník se vybere z 96 kandidátů podle těžiště
   tak, aby kus na všech typech pohlaví co nejméně uhnul od přesného napasování (svaz s cile); doplňky
   bez přesného napasování berou nejbližší z 24 kandidátů.
4. Skryté části těla: deleteVerts kusu převedené na trojúhelníky proxy L0 a L1 (skrytý je trojúhelník, jehož
   všechny tři vrcholy mají převažující ref ve skrytých) doplněné paprskovým testem. Trojúhelník, ze kterého
   všechny paprsky polokoule kolem jeho normály (64 ze 128 směrů na kouli) narazí na kus, je skrytý také.
   Pixelový test těsnou látku (rukáv 1–2 mm nad kůží) nerozliší, proto se trojúhelníky, nad kterými kus
   leží podél normály, ještě ověří přesnými paprsky (směry do 75° od normály). Kandidáti z referenčního
   těla se potom ověří zvenku na všech typech pohlaví (over_masky): trojúhelník, po jehož skrytí by byla
   z některého pohledu vidět díra, rub látky nebo látka víc než 2 cm za ním, se vrátí do kreslení; skrytý
   zůstane jen bod prostrčený látkou. Oblečení nese i masku svých bot (maska_bot): lem vysoké ponožky pod
   nohavicí se nekreslí. Kontrolu dělá diry_po_masce jinými pohledy a jinou mřížkou.
5. Trojúhelníky oblečení, bot a očí se otočí lícem ven (podle toho, ze které strany je vidět) a normály
   vrcholů se počítají až z otočených. Zdrojové sítě mají místy rub navenek; L1 je jednostranná.

Úrovně podrobnosti (zjednodušení, skořápky vlasů a obálky L2) vyrábí tools/blender/postavy_mh_urovne.py.
Tento modul je potom znovu naváže, přenese váhy, skupiny a souřadnice UV a spočítá masky (zpracuj_uroven).

Souřadnice jsou souřadnice hry (x do strany, y nahoru, z dopředu, metry), jako v telo.py.
"""

import math
import re
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import pack as packy
from . import telo as tela_mh

# Barevné skupiny v pořadí CHARACTER_SLOTS ze src/entities/character-model.js.
SKUPINY = ('kuze', 'vlasy', 'vrsek', 'rukav', 'kalhoty', 'boty', 'podrazka', 'oci', 'rty', 'oboci', 'lem',
           'pasek', 'tricko', 'vystrih', 'doplnek', 'batoh', 'belmo', 'duhovka', 'telefon', 'displej')
SKUPINA = {jmeno: i for i, jmeno in enumerate(SKUPINY)}
# Jemné díly pro vazbu: 11 dílů hry a chodidla zvlášť (kosti foot a ball patří ve hře k lýtku).
JEMNE_DILY = tela_mh.DILY + ('chodidlo1', 'chodidlo-1')
DRUHY = ('obleceni', 'boty', 'vlasy', 'oci', 'doplnek')
UROVNE = ('L0', 'L1', 'L2')
POHLAVI = ('muz', 'zena')
REFERENCE = {'muz': 'M2', 'zena': 'Z2'}
KANDIDATU = 24  # kandidátních trojúhelníků podle těžiště pro vazbu a vzdálenosti
KANDIDATU_VYBERU = 96  # kandidátů pro výběr trojúhelníku vazby podle přesného napasování (svaz s cile)
SMERU_MASKY = 128  # směrů na kouli pro paprskový test skrytí (polokoule normály jich má 64)
SKLON_PRESNY = 0.25  # přesný test skrytí: směry do 75° od normály (škvíra podél kůže se nepočítá)
DOSAH_NORMALY = 0.05  # kus nad trojúhelníkem těla podél normály nejvýš 5 cm
SMERU_ORIENTACE = 64  # směrů pro hlasování, ze které strany je trojúhelník kusu vidět
PROXY_SLOZKA = tela_mh.PROXY_SLOZKA
# Druhy, jejichž zdroj je soubor .pack (doplňky se staví v kódu).
DRUHY_PACK = ('obleceni', 'boty', 'vlasy', 'oci')
# Nejvyšší cíle trojúhelníků podle druhu a úrovně (docs/codex/E144.md, „Úrovně podrobnosti“).
STROPY_KUSU = {
    'obleceni': {'L0': 1200, 'L1': 750},
    'boty': {'L0': 300, 'L1': 160},
    'vlasy': {'L0': 800, 'L1': 300, 'L2': 120},
    'oci': {'L0': 172, 'L1': 48},
    'doplnek': {'L0': 214, 'L1': 214, 'L2': 150},
    'obalka': {'L2': 700},
}
# Stropy složené postavy chodce (celkem a viditelné tělo).
STROP_CHODCE = {'L0': 5000, 'L1': 2400, 'L2': 1000}
STROP_TELA = {'L0': 2300, 'L1': 850}
TELEFON_TROJUHELNIKU = 12


class ChybaKusu(ValueError):
    """Neplatná tabulka položek nebo data kusu."""


# ------------------------------------------------------------------------ tabulka položek ---

@dataclass(frozen=True)
class Polozka:
    """Jedna položka z tabulky „polozky“ v manifestu."""

    id: str
    druh: str
    pohlavi: tuple  # pohlaví, pro která se kus staví ('muz', 'zena' nebo obě)
    soubor: str  # jméno souboru .pack bez přípony (prázdné u doplňků)
    ostrovy: tuple  # ((skupina, počet trojúhelníků ostrova), …) v pořadí ostrovů
    cile: dict  # úroveň → cílový počet trojúhelníků
    boty: str = ''  # u oblečení: boty, které k němu patří
    ucesy: str = ''  # u vlasů: dnešní jméno účesu (modelLook)
    logo: bool = False
    popis: str = ''
    barvy: tuple = ()  # u očí: ((barva, textura), …), stejná geometrie pro všechny barvy
    duhovky: tuple = ()  # u očí: barva pro každou z 5 duhovek IRIS v src/entities/models.js


DUHOVEK = 5  # počet barev duhovky IRIS v src/entities/models.js


OSTROV = re.compile(r'^([a-z]+) ([1-9][0-9]*)$')


def over_polozky(polozky, pravidla=None):
    """Vrátí seznam chyb tabulky položek a pravidel z manifestu (prázdný = v pořádku).

    Zařazení ostrovů UV je seznam textů „skupina počet“ v pořadí ostrovů (ostrovy_uv): barevná skupina
    a počet trojúhelníků ostrova, podle kterého se při sestavení pozná změněný soubor.
    """
    if not isinstance(polozky, dict) or not polozky:
        return ['Chybí neprázdný objekt „polozky“.']
    chyby = []
    for jmeno, p in sorted(polozky.items()):
        kde = f'Položka {jmeno}'
        if not isinstance(jmeno, str) or not re.match(r'^[a-z][a-z0-9_]*$', jmeno):
            chyby.append(f'{kde}: jméno smí mít jen malá písmena, číslice a podtržítko.')
        if not isinstance(p, dict):
            chyby.append(f'{kde}: popis není objekt.')
            continue
        druh = p.get('druh')
        if druh not in DRUHY:
            chyby.append(f'{kde}: neznámý druh {druh!r}.')
            continue
        pohlavi = p.get('pohlavi')
        if (not isinstance(pohlavi, list) or not pohlavi or any(x not in POHLAVI for x in pohlavi)
                or len(set(pohlavi)) != len(pohlavi)):
            chyby.append(f'{kde}: „pohlavi“ musí být seznam z {POHLAVI}.')
        soubor = p.get('soubor', '')
        if druh in DRUHY_PACK:
            if not isinstance(soubor, str) or not re.match(r'^[a-z][a-z0-9_-]*$', soubor):
                chyby.append(f'{kde}: chybí jméno souboru .pack.')
        elif soubor:
            chyby.append(f'{kde}: doplněk se staví v kódu a nemá soubor.')
        ostrovy = p.get('ostrovy', [])
        if not isinstance(ostrovy, list) or any(
                not isinstance(o, str) or not OSTROV.match(o) or OSTROV.match(o).group(1) not in SKUPINY
                for o in ostrovy):
            chyby.append(f'{kde}: „ostrovy“ musí být seznam textů „skupina počet“.')
        elif druh in DRUHY_PACK and not ostrovy:
            chyby.append(f'{kde}: chybí zařazení ostrovů UV do skupin.')
        cile = p.get('cile')
        stropy = STROPY_KUSU[druh]
        if not isinstance(cile, dict) or set(cile) - set(UROVNE) or not cile:
            chyby.append(f'{kde}: „cile“ musí být objekt úrovní L0–L2.')
        else:
            for uroven, hodnota in cile.items():
                strop = stropy.get(uroven)
                if (not isinstance(hodnota, int) or isinstance(hodnota, bool) or hodnota <= 0
                        or (strop is not None and hodnota > strop)):
                    chyby.append(f'{kde}: cíl {uroven} = {hodnota!r} překračuje strop {strop}.')
        if druh == 'obleceni':
            boty = p.get('boty')
            if not isinstance(boty, str) or not isinstance(polozky.get(boty), dict) \
                    or polozky[boty].get('druh') != 'boty':
                chyby.append(f'{kde}: „boty“ musí odkazovat na položku druhu boty.')
            elif isinstance(pohlavi, list) and not set(pohlavi) <= set(polozky[boty].get('pohlavi') or []):
                chyby.append(f'{kde}: boty {boty} nejsou pro stejné pohlaví.')
        if druh == 'vlasy' and not isinstance(p.get('ucesy'), str):
            chyby.append(f'{kde}: vlasy musejí mít dnešní jméno účesu („ucesy“).')
        if druh == 'oci':
            barvy = p.get('barvy')
            duhovky = p.get('duhovky')
            if (not isinstance(barvy, dict) or not barvy
                    or any(not isinstance(t, str) or not re.fullmatch(r'eyes_[a-z]+\.png', t) for t in barvy.values())):
                chyby.append(f'{kde}: „barvy“ musí být objekt barva → textura eyes_*.png.')
            elif (not isinstance(duhovky, list) or len(duhovky) != DUHOVEK
                    or any(d not in barvy for d in duhovky)):
                chyby.append(f'{kde}: „duhovky“ musí přiřadit každé z {DUHOVEK} duhovek IRIS jednu z barev.')
        if not isinstance(p.get('logo', False), bool) or not isinstance(p.get('popis', ''), str):
            chyby.append(f'{kde}: „logo“ musí být true/false a „popis“ text.')
    if pravidla is not None:
        chyby += over_pravidla(pravidla, polozky)
    return chyby


def over_pravidla(pravidla, polozky):
    """Pravidla doplňků a barev pro skládání podob (krok 7)."""
    chyby = []
    if not isinstance(pravidla, dict):
        return ['Chybí objekt „pravidla“.']
    vlasy = {j for j, p in polozky.items() if isinstance(p, dict) and p.get('druh') == 'vlasy'}
    for klic in ('ksiltovka_jen_s', 'batoh_ne_s'):
        seznam = pravidla.get(klic)
        if not isinstance(seznam, list) or not seznam or not set(seznam) <= vlasy:
            chyby.append(f'Pravidlo „{klic}“ musí být neprázdný seznam položek vlasů.')
    obleceni = {j for j, p in polozky.items() if isinstance(p, dict) and p.get('druh') == 'obleceni'}
    seznam = pravidla.get('batoh_ne_s_obleceni', [])
    if not isinstance(seznam, list) or not set(seznam) <= obleceni:
        chyby.append('Pravidlo „batoh_ne_s_obleceni“ musí být seznam položek oblečení.')
    odstin = pravidla.get('zakazany_odstin')
    if not isinstance(odstin, list) or not odstin:
        chyby.append('Pravidlo „zakazany_odstin“ musí být neprázdný seznam.')
    else:
        for o in odstin:
            if (not isinstance(o, dict) or o.get('kus') not in polozky
                    or not isinstance(o.get('barva'), str) or not re.fullmatch(r'#[0-9a-f]{6}', o['barva'])
                    or not isinstance(o.get('odchylka'), (int, float)) or not 0 < o['odchylka'] < 180
                    or not isinstance(o.get('skupiny'), list) or not set(o['skupiny']) <= set(SKUPINY)):
                chyby.append('Položka pravidla „zakazany_odstin“ musí mít kus, barvu #rrggbb, odchylku a skupiny.')
    return chyby


def polozky_z_manifestu(manifest):
    """Slovník {id: Polozka} z manifestu. Neplatná tabulka vyvolá ChybaKusu."""
    polozky = manifest.get('polozky') if isinstance(manifest, dict) else None
    chyby = over_polozky(polozky, manifest.get('pravidla') if isinstance(manifest, dict) else None)
    if chyby:
        raise ChybaKusu('Tabulka položek není v pořádku:\n  ' + '\n  '.join(chyby))
    return {jmeno: Polozka(id=jmeno, druh=p['druh'], pohlavi=tuple(p['pohlavi']), soubor=p.get('soubor', ''),
                           ostrovy=tuple((OSTROV.match(o).group(1), int(OSTROV.match(o).group(2)))
                                         for o in p.get('ostrovy', [])), cile=dict(p['cile']),
                           boty=p.get('boty', ''), ucesy=p.get('ucesy', ''), logo=p.get('logo', False),
                           popis=p.get('popis', ''), barvy=tuple(sorted((p.get('barvy') or {}).items())),
                           duhovky=tuple(p.get('duhovky') or ()))
            for jmeno, p in sorted(polozky.items())}


def jmeno_kusu(polozka, pohlavi):
    """Jméno vázaného kusu: u položek pro obě pohlaví s příponou pohlaví (topologie těla se liší)."""
    return f'{polozka.id}-{pohlavi}' if len(polozka.pohlavi) > 1 else polozka.id


def odstin(barva):
    """Odstín barvy #rrggbb ve stupních (0–360)."""
    r, g, b = (int(barva[i:i + 2], 16) / 255 for i in (1, 3, 5))
    mx, mn = max(r, g, b), min(r, g, b)
    if mx == mn:
        return 0.0
    if mx == r:
        h = (g - b) / (mx - mn) % 6
    elif mx == g:
        h = (b - r) / (mx - mn) + 2
    else:
        h = (r - g) / (mx - mn) + 4
    return 60.0 * h


def rozdil_odstinu(a, b):
    d = abs(odstin(a) - odstin(b)) % 360
    return min(d, 360 - d)


def doplnek_povolen(doplnek, ucesy, pravidla, obleceni=None):
    """Smí se doplněk (None, 'ksiltovka', 'batoh') kombinovat s účesem (id položky vlasů) a oblečením?

    Batoh se nenosí s oblečením z „batoh_ne_s_obleceni“: volná bunda casualsuit05 má záda o 4 cm dál
    než ostatní oblečení a popruhy usazené podle ostatních by se do ní zanořily.
    """
    if doplnek == 'ksiltovka':
        return ucesy in pravidla['ksiltovka_jen_s']
    if doplnek == 'batoh':
        return ucesy not in pravidla['batoh_ne_s'] and obleceni not in pravidla.get('batoh_ne_s_obleceni', [])
    return doplnek is None


# --------------------------------------------------------------------------- jemné díly ---

def jemny_dil_kosti(jmeno):
    """Jemný díl (index do JEMNE_DILY) pro kost rigu game_engine: jako telo.dil_kosti, chodidlo zvlášť."""
    if jmeno.startswith(('foot_', 'ball_')):
        return JEMNE_DILY.index('chodidlo' + str(tela_mh.STRANY[jmeno[-2:]]))
    return tela_mh.dil_kosti(jmeno)


def vahy_jemnych_dilu(W, jmena):
    """Váhy kostí (N, B) sloučené do 13 jemných dílů (N, 13)."""
    W13 = np.zeros((len(W), len(JEMNE_DILY)))
    for j, jmeno in enumerate(jmena):
        W13[:, jemny_dil_kosti(jmeno)] += W[:, j]
    return W13


def jemne_dily_trojuhelniku(W13, troj):
    """Převažující jemný díl trojúhelníku podle součtu vah jeho vrcholů (při shodě nižší index)."""
    return np.argmax(W13[troj].sum(axis=1), axis=1)


# -------------------------------------------------------------------------- geometrie sítí ---

def ostrovy_uv(troj_uv, pocet_uv):
    """Ostrovy UV: komponenty souvislosti trojúhelníků přes sdílené indexy UV.

    Vrací pole (T,) s číslem ostrova. Ostrovy jsou očíslované podle prvního trojúhelníku, takže číslování
    nezávisí na pořadí slučování.
    """
    troj_uv = np.asarray(troj_uv, dtype=np.int64)
    stitek = np.arange(pocet_uv)
    while True:
        nejmensi = stitek[troj_uv].min(axis=1)
        novy = stitek.copy()
        for k in range(troj_uv.shape[1]):
            np.minimum.at(novy, troj_uv[:, k], nejmensi)
        novy = novy[novy]  # zkrácení cest
        if np.array_equal(novy, stitek):
            break
        stitek = novy
    koren = stitek[troj_uv[:, 0]]
    _, prvni = np.unique(koren, return_index=True)
    poradi = koren[np.sort(prvni)]
    cislo = np.full(pocet_uv, -1, dtype=np.int64)
    cislo[poradi] = np.arange(len(poradi))
    return cislo[koren]


def normaly_vrcholu(p, troj):
    """Normály vrcholů vážené plochou trojúhelníků (vrchol bez trojúhelníku dostane (0, 1, 0))."""
    n = np.zeros((len(p), 3))
    f = np.cross(p[troj[:, 1]] - p[troj[:, 0]], p[troj[:, 2]] - p[troj[:, 0]])
    for k in range(3):
        np.add.at(n, troj[:, k], f)
    delka = np.linalg.norm(n, axis=1)
    platna = delka > 0
    n[platna] /= delka[platna, None]
    n[~platna] = (0.0, 1.0, 0.0)
    return n


def ramec(P, troj):
    """Místní soustavy trojúhelníků: počátek a, hrany e1, e2 a ortonormální t, b, n (n = e1 × e2)."""
    a = P[troj[:, 0]]
    e1 = P[troj[:, 1]] - a
    e2 = P[troj[:, 2]] - a
    n = np.cross(e1, e2)
    n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-300)
    t = e1 / np.maximum(np.linalg.norm(e1, axis=1, keepdims=True), 1e-300)
    b = np.cross(n, t)
    return a, e1, e2, t, b, n


def nejblizsi_body(p, a, b, c):
    """Nejbližší body trojúhelníků (a, b, c) k bodům p, po dvojicích (M, 3).

    Vrací (s, u): nejbližší bod je a + s·(b − a) + u·(c − a). Oblasti vrcholů, hran a vnitřku podle
    Ericsona (Real-Time Collision Detection, 5.1.5); degenerovaný trojúhelník vrátí nejbližší z vrcholů a hran.
    """
    ab, ac, ap = b - a, c - a, p - a
    bp, cp = p - b, p - c
    d1, d2 = (ab * ap).sum(-1), (ac * ap).sum(-1)
    d3, d4 = (ab * bp).sum(-1), (ac * bp).sum(-1)
    d5, d6 = (ab * cp).sum(-1), (ac * cp).sum(-1)
    va, vb, vc = d3 * d6 - d5 * d4, d5 * d2 - d1 * d6, d1 * d4 - d3 * d2
    with np.errstate(divide='ignore', invalid='ignore'):
        jmenovatel = va + vb + vc
        s, u = vb / jmenovatel, vc / jmenovatel
        t_ab, t_ac = d1 / (d1 - d3), d2 / (d2 - d6)
        t_bc = (d4 - d3) / ((d4 - d3) + (d5 - d6))
    s = np.where(np.isfinite(s), s, 0.0)
    u = np.where(np.isfinite(u), u, 0.0)
    oblasti = (
        ((va <= 0) & (d4 - d3 >= 0) & (d5 - d6 >= 0), 1.0 - t_bc, t_bc),  # hrana BC
        ((vb <= 0) & (d2 >= 0) & (d6 <= 0), 0.0, t_ac),  # hrana AC
        ((d6 >= 0) & (d5 <= d6), 0.0, 1.0),  # vrchol C
        ((vc <= 0) & (d1 >= 0) & (d3 <= 0), t_ab, 0.0),  # hrana AB
        ((d3 >= 0) & (d4 <= d3), 1.0, 0.0),  # vrchol B
        ((d1 <= 0) & (d2 <= 0), 0.0, 0.0),  # vrchol A
    )
    for maska, s_oblast, u_oblast in oblasti:
        s = np.where(maska, s_oblast, s)
        u = np.where(maska, u_oblast, u)
    s = np.clip(np.where(np.isfinite(s), s, 0.0), 0.0, 1.0)
    u = np.clip(np.where(np.isfinite(u), u, 0.0), 0.0, 1.0 - s)
    return s, u


def kandidati(body, teziste, k=KANDIDATU, davka=256):
    """Indexy k nejbližších těžišť ke každému bodu (P, k), seřazené vzestupně podle indexu."""
    k = min(k, len(teziste))
    vysledek = np.empty((len(body), k), dtype=np.int64)
    tt = (teziste * teziste).sum(axis=1)
    for z in range(0, len(body), davka):
        b = body[z:z + davka]
        d = tt[None, :] - 2.0 * (b @ teziste.T)
        vybrane = np.argpartition(d, k - 1, axis=1)[:, :k] if k < len(teziste) else \
            np.broadcast_to(np.arange(k), (len(b), k))
        vysledek[z:z + davka] = np.sort(vybrane, axis=1)
    return vysledek


def nejblizsi_trojuhelniky(body, P, troj, maska_troj=None, skupina_bodu=None, skupina_troj=None,
                           k=KANDIDATU):
    """Nejbližší trojúhelník sítě (P, troj) ke každému bodu z k kandidátů podle těžiště.

    skupina_bodu a skupina_troj (např. jemné díly) omezí kandidáty na trojúhelníky stejné skupiny; skupina
    bez trojúhelníků dostane kandidáty ze všech. maska_troj vyřadí trojúhelníky (např. degenerované).
    Vrací (troj_index, s, u, vzdálenost). Při shodě vzdáleností vyhrává nižší index trojúhelníku.
    """
    body = np.asarray(body, dtype=np.float64)
    platne = np.ones(len(troj), dtype=bool) if maska_troj is None else np.asarray(maska_troj, dtype=bool)
    teziste = P[troj].mean(axis=1)
    vysledek_t = np.zeros(len(body), dtype=np.int64)
    vysledek_s = np.zeros(len(body))
    vysledek_u = np.zeros(len(body))
    vysledek_d = np.full(len(body), np.inf)
    if skupina_bodu is None:
        skupiny = [(np.arange(len(body)), np.nonzero(platne)[0])]
    else:
        skupiny = []
        for g in np.unique(skupina_bodu):
            mozne = np.nonzero(platne & (skupina_troj == g))[0]
            if not len(mozne):
                mozne = np.nonzero(platne)[0]
            skupiny.append((np.nonzero(skupina_bodu == g)[0], mozne))
    for idx, mozne in skupiny:
        if not len(idx):
            continue
        kand = mozne[kandidati(body[idx], teziste[mozne], k)]  # (P, K)
        tk = troj[kand]
        q = np.repeat(body[idx], kand.shape[1], axis=0)
        a, b, c = P[tk[..., 0]].reshape(-1, 3), P[tk[..., 1]].reshape(-1, 3), P[tk[..., 2]].reshape(-1, 3)
        s, u = nejblizsi_body(q, a, b, c)
        bod = a + s[:, None] * (b - a) + u[:, None] * (c - a)
        d = np.linalg.norm(q - bod, axis=1).reshape(kand.shape)
        nej = np.argmin(d, axis=1)
        radky = np.arange(len(idx))
        vysledek_t[idx] = kand[radky, nej]
        vysledek_s[idx] = s.reshape(kand.shape)[radky, nej]
        vysledek_u[idx] = u.reshape(kand.shape)[radky, nej]
        vysledek_d[idx] = d[radky, nej]
    return vysledek_t, vysledek_s, vysledek_u, vysledek_d


# --------------------------------------------------------------------------------- vazba ---

@dataclass
class Vazba:
    """Vazba vrcholů kusu na trojúhelníky těla: p = a + u·e1 + v·e2 + dt·t + db·b + dn·n."""

    troj: np.ndarray  # (N,) index trojúhelníku těla L0
    bary: np.ndarray  # (N, 2) u, v (nejbližší bod leží v trojúhelníku: u, v ≥ 0, u + v ≤ 1)
    posun: np.ndarray  # (N, 3) dt, db, dn v metrech
    normala: np.ndarray  # (N, 3) normála vrcholu v místní soustavě (t, b, n)


def svaz(polohy, normaly, jemny, P, troj, jemny_troj, k=KANDIDATU, cile=None, k_vyberu=KANDIDATU_VYBERU):
    """Naváže body (polohy, normály, jemné díly) na trojúhelníky těla P v klidové póze.

    Bez `cile` se vezme nejbližší trojúhelník stejného jemného dílu z k kandidátů podle těžiště.
    cile = [(P_typu, polohy_typu)]: z k_vyberu kandidátů stejného dílu se vybere trojúhelník, jehož vazba po umístění
    na tělo P_typu nejméně (v nejhorším typu) odchýlí bod od jeho přesného napasování polohy_typu; při shodě
    na 0,01 mm vyhrává bližší trojúhelník. Dlouhé vlasy a sukně tak nesledují natočení jediného malého
    trojúhelníku, které se na páce desítek centimetrů zvětší.
    """
    if cile is None:
        t_idx, s, u, _ = nejblizsi_trojuhelniky(polohy, P, troj, skupina_bodu=jemny, skupina_troj=jemny_troj, k=k)
    else:
        t_idx, s, u = nejlepsi_trojuhelniky(polohy, jemny, P, troj, jemny_troj, cile, k_vyberu)
    a, e1, e2, t, b, n = ramec(P, troj)
    q = a[t_idx] + s[:, None] * e1[t_idx] + u[:, None] * e2[t_idx]
    d = polohy - q
    posun = np.stack([(d * t[t_idx]).sum(1), (d * b[t_idx]).sum(1), (d * n[t_idx]).sum(1)], axis=1)
    nm = np.stack([(normaly * t[t_idx]).sum(1), (normaly * b[t_idx]).sum(1), (normaly * n[t_idx]).sum(1)], axis=1)
    return Vazba(troj=t_idx, bary=np.stack([s, u], axis=1), posun=posun, normala=nm)


def nejlepsi_trojuhelniky(body, jemny, P, troj, jemny_troj, cile, k=KANDIDATU):
    """Trojúhelník z k kandidátů stejného jemného dílu s nejmenší největší odchylkou na typech (viz svaz)."""
    body = np.asarray(body, dtype=np.float64)
    teziste = P[troj].mean(axis=1)
    a, e1, e2, t, b, n = ramec(P, troj)
    ramce = [(ramec(P_typu, troj), np.asarray(X, dtype=np.float64)) for P_typu, X in cile]
    vysledek_t = np.zeros(len(body), dtype=np.int64)
    vysledek_s = np.zeros(len(body))
    vysledek_u = np.zeros(len(body))
    for g in np.unique(jemny):
        idx = np.nonzero(jemny == g)[0]
        mozne = np.nonzero(jemny_troj == g)[0]
        if not len(mozne):
            mozne = np.arange(len(troj))
        kand = mozne[kandidati(body[idx], teziste[mozne], k)]
        K = kand.shape[1]
        kk = kand.reshape(-1)
        q = np.repeat(body[idx], K, axis=0)
        s, u = nejblizsi_body(q, a[kk], a[kk] + e1[kk], a[kk] + e2[kk])
        d = q - (a[kk] + s[:, None] * e1[kk] + u[:, None] * e2[kk])
        dt, db, dn = ((d * t[kk]).sum(1, keepdims=True), (d * b[kk]).sum(1, keepdims=True),
                      (d * n[kk]).sum(1, keepdims=True))
        chyba = np.zeros(len(kk))
        for (aT, e1T, e2T, tT, bT, nT), X in ramce:
            p = (aT[kk] + s[:, None] * e1T[kk] + u[:, None] * e2T[kk] + dt * tT[kk] + db * bT[kk] + dn * nT[kk])
            chyba = np.maximum(chyba, np.linalg.norm(p - np.repeat(X[idx], K, axis=0), axis=1))
        # shodu vzdáleností (bod nejblíž společnému vrcholu) rozhodne nižší index jako v nejblizsi_trojuhelniky
        klic = np.round(chyba / 1e-5) * 1e3 + np.round(np.linalg.norm(d, axis=1) / 1e-9) * 1e-9
        nej = np.argmin(klic.reshape(-1, K), axis=1)
        radky = np.arange(len(idx)) * K + nej
        vysledek_t[idx], vysledek_s[idx], vysledek_u[idx] = kk[radky], s[radky], u[radky]
    return vysledek_t, vysledek_s, vysledek_u


def umisti(vazba, P, troj):
    """Polohy a normály vázaného kusu na těle P (libovolný typ, stejná topologie jako při vazbě)."""
    a, e1, e2, t, b, n = ramec(P, troj)
    k = vazba.troj
    u, v = vazba.bary[:, 0:1], vazba.bary[:, 1:2]
    dt, db, dn = vazba.posun[:, 0:1], vazba.posun[:, 1:2], vazba.posun[:, 2:3]
    polohy = a[k] + u * e1[k] + v * e2[k] + dt * t[k] + db * b[k] + dn * n[k]
    nm = vazba.normala
    normaly = nm[:, 0:1] * t[k] + nm[:, 1:2] * b[k] + nm[:, 2:3] * n[k]
    normaly /= np.maximum(np.linalg.norm(normaly, axis=1, keepdims=True), 1e-300)
    return polohy, normaly


def vazba_do_npz(vazba, predpona):
    return {f'{predpona}vazba_troj': vazba.troj.astype(np.int32), f'{predpona}vazba_bary': vazba.bary,
            f'{predpona}vazba_posun': vazba.posun, f'{predpona}vazba_normala': vazba.normala}


def vazba_z_npz(data, predpona):
    return Vazba(troj=data[f'{predpona}vazba_troj'].astype(np.int64), bary=data[f'{predpona}vazba_bary'],
                 posun=data[f'{predpona}vazba_posun'], normala=data[f'{predpona}vazba_normala'])


# ---------------------------------------------------------------------- vzdálenost od těla ---

def znamenkova_vzdalenost(body, P, troj, k=KANDIDATU):
    """Znaménková vzdálenost bodů od povrchu sítě (záporná = uvnitř, pod povrchem).

    Nejbližší bod z k kandidátů podle těžiště; znaménko podle normály sítě interpolované v nejbližším bodě
    (normály vrcholů vážené plochou). Stejný postup se použije pro vazbu i pro přesné napasování.
    """
    t_idx, s, u, d = nejblizsi_trojuhelniky(body, P, troj, k=k)
    N = normaly_vrcholu(P, troj)
    tk = troj[t_idx]
    n = (1 - s - u)[:, None] * N[tk[:, 0]] + s[:, None] * N[tk[:, 1]] + u[:, None] * N[tk[:, 2]]
    a = P[tk[:, 0]]
    q = a + s[:, None] * (P[tk[:, 1]] - a) + u[:, None] * (P[tk[:, 2]] - a)
    znamenko = np.where(((body - q) * n).sum(axis=1) < 0, -1.0, 1.0)
    return znamenko * d


# ------------------------------------------------------------------------------- paprsky ---

def smery_koule(pocet):
    """Rovnoměrně rozložené jednotkové směry na kouli (Fibonacciho spirála, pevné pořadí)."""
    i = np.arange(pocet) + 0.5
    y = 1.0 - 2.0 * i / pocet
    r = np.sqrt(np.maximum(0.0, 1.0 - y * y))
    phi = math.pi * (3.0 - math.sqrt(5.0)) * i
    return np.stack([r * np.cos(phi), y, r * np.sin(phi)], axis=1)


def baze_kolma(d):
    """Dva jednotkové vektory kolmé ke směru d a k sobě."""
    pomocny = np.array([1.0, 0.0, 0.0]) if abs(d[0]) < 0.9 else np.array([0.0, 1.0, 0.0])
    e1 = np.cross(d, pomocny)
    e1 /= np.linalg.norm(e1)
    return e1, np.cross(d, e1)


def vyskova_mapa(x, y, h, troj, x0, y0, pixel, sirka, vyska):
    """Pravoúhlý průmět sítě: v každém pixelu největší výška h trojúhelníků, které jeho střed pokrývají.

    x, y, h jsou souřadnice vrcholů v rovině průmětu a výška podél směru pohledu. Prázdný pixel má −∞.
    Středy pixelů leží v x0 + (i + 0,5)·pixel. Trojúhelník pokryje i střed na své hraně (tolerance 1e-9),
    aby mezi sousedními trojúhelníky nevznikly škvíry.
    """
    mapa = np.full(sirka * vyska, -np.inf)
    pix, hodnota, _ = _vzorky_rastru(x, y, h, troj, x0, y0, pixel, sirka, vyska)
    np.maximum.at(mapa, pix, hodnota)
    return mapa.reshape(vyska, sirka)


def id_mapa(x, y, h, troj, x0, y0, pixel, sirka, vyska):
    """Jako vyskova_mapa, ale v pixelu je index trojúhelníku s největší výškou (−1 prázdný pixel).

    Při shodě výšek vyhrává nižší index.
    """
    mapa = np.full(sirka * vyska, -1, dtype=np.int64)
    pix, hodnota, kt = _vzorky_rastru(x, y, h, troj, x0, y0, pixel, sirka, vyska)
    if len(pix):
        poradi = np.lexsort((-kt, hodnota, pix))
        p = pix[poradi]
        posledni = np.r_[np.nonzero(p[1:] != p[:-1])[0], len(p) - 1]
        mapa[p[posledni]] = kt[poradi][posledni]
    return mapa.reshape(vyska, sirka)


def _vzorky_rastru(x, y, h, troj, x0, y0, pixel, sirka, vyska, bary=False):
    """Středy pixelů pokryté trojúhelníky: (index pixelu, výška v něm, index trojúhelníku).

    S bary=True vrátí navíc barycentrické souřadnice (l1, l2) středu pixelu v trojúhelníku.
    """
    px = (x - x0) / pixel - 0.5
    py = (y - y0) / pixel - 0.5
    tx, ty, th = px[troj], py[troj], h[troj]
    i0 = np.clip(np.ceil(tx.min(axis=1)), 0, sirka).astype(np.int64)
    i1 = np.clip(np.floor(tx.max(axis=1)), -1, sirka - 1).astype(np.int64)
    j0 = np.clip(np.ceil(ty.min(axis=1)), 0, vyska).astype(np.int64)
    j1 = np.clip(np.floor(ty.max(axis=1)), -1, vyska - 1).astype(np.int64)
    sir = np.maximum(i1 - i0 + 1, 0)
    vys = np.maximum(j1 - j0 + 1, 0)
    pocet = sir * vys
    celkem = int(pocet.sum())
    if not celkem:
        prazdne = (np.zeros(0, dtype=np.int64), np.zeros(0), np.zeros(0, dtype=np.int64))
        return prazdne + (np.zeros(0), np.zeros(0)) if bary else prazdne
    kt = np.repeat(np.arange(len(troj)), pocet)
    k = np.arange(celkem) - np.repeat(np.cumsum(pocet) - pocet, pocet)
    ii = i0[kt] + k % sir[kt]
    jj = j0[kt] + k // sir[kt]
    xa, ya = tx[kt, 0], ty[kt, 0]
    xb, yb = tx[kt, 1] - xa, ty[kt, 1] - ya
    xc, yc = tx[kt, 2] - xa, ty[kt, 2] - ya
    det = xb * yc - xc * yb
    platny = np.abs(det) > 1e-12
    det = np.where(platny, det, 1.0)
    rx, ry = ii - xa, jj - ya
    l1 = (rx * yc - xc * ry) / det
    l2 = (xb * ry - rx * yb) / det
    l0 = 1.0 - l1 - l2
    uvnitr = platny & (l0 >= -1e-9) & (l1 >= -1e-9) & (l2 >= -1e-9)
    hodnota = l0 * th[kt, 0] + l1 * th[kt, 1] + l2 * th[kt, 2]
    vysledek = (jj * sirka + ii)[uvnitr], hodnota[uvnitr], kt[uvnitr]
    return vysledek + (l1[uvnitr], l2[uvnitr]) if bary else vysledek


def nejblizsi_mapa(P, troj, d, x0, y0, pixel, sirka, vyska):
    """Pravoúhlý pohled ve směru d: v každém pixelu blízkost k pozorovateli (−P·d, prázdný −∞), index
    nejbližšího trojúhelníku (−1) a barycentrické souřadnice (l1, l2) středu pixelu v něm. Pole (pixelů,)."""
    e1, e2 = baze_kolma(d)
    pix, hodnota, kt, l1, l2 = _vzorky_rastru(P @ e1, P @ e2, -(P @ d), troj, x0, y0, pixel, sirka, vyska, True)
    H = np.full(sirka * vyska, -np.inf)
    idm = np.full(sirka * vyska, -1, dtype=np.int64)
    L1 = np.zeros(sirka * vyska)
    L2 = np.zeros(sirka * vyska)
    if len(pix):
        poradi = np.lexsort((-kt, hodnota, pix))
        p = pix[poradi]
        posledni = poradi[np.r_[np.nonzero(p[1:] != p[:-1])[0], len(p) - 1]]
        cil = pix[posledni]
        H[cil], idm[cil], L1[cil], L2[cil] = hodnota[posledni], kt[posledni], l1[posledni], l2[posledni]
    return H, idm, L1, L2


def zakryte_paprsky(body, normaly_bodu, P, troj, smeru=SMERU_MASKY, pixel=0.003, zvednuti=0.001, sklon=0.05):
    """Které body jsou ze všech směrů své polokoule zakryté sítí (P, troj)?

    Pro každý směr d (smery_koule) se síť pravoúhle promítne a v každém pixelu se zapamatuje nejvzdálenější
    bod sítě podél d. Paprsek z bodu (zvednutého o `zvednuti` podél normály) ve směru d narazí na síť,
    když je síť ve stejném pixelu dál podél d. Aby rozlišení nezakrylo viditelné body, platí za zakrytý jen
    bod, který zakrývají všechny pixely okolí 3 × 3. Směry, které svírají s normálou bodu úhel blízký 90°
    (n·d ≤ sklon), se vynechají. Vrací pole bool (P,) a počet použitých směrů každého bodu.
    """
    body = np.asarray(body, dtype=np.float64) + zvednuti * normaly_bodu
    zakryte = np.ones(len(body), dtype=bool)
    pouzito = np.zeros(len(body), dtype=np.int64)
    for d in smery_koule(smeru):
        radky = np.nonzero(zakryte & (normaly_bodu @ d > sklon))[0]
        if not len(radky):
            continue
        e1, e2 = baze_kolma(d)
        xs, ys, hs = P @ e1, P @ e2, P @ d
        xb, yb, hb = body[radky] @ e1, body[radky] @ e2, body[radky] @ d
        x0 = min(xs.min(), xb.min()) - 3 * pixel
        y0 = min(ys.min(), yb.min()) - 3 * pixel
        sirka = int(math.ceil((max(xs.max(), xb.max()) - x0) / pixel)) + 3
        vyska = int(math.ceil((max(ys.max(), yb.max()) - y0) / pixel)) + 3
        mapa = vyskova_mapa(xs, ys, hs, troj, x0, y0, pixel, sirka, vyska)
        # nejmenší výška v okolí 3 × 3 (prázdný pixel −∞ okolí „odkryje“)
        okoli = np.full((vyska + 2, sirka + 2), -np.inf)
        okoli[1:-1, 1:-1] = mapa
        nejmensi = np.full_like(mapa, np.inf)
        for di in range(3):
            for dj in range(3):
                nejmensi = np.minimum(nejmensi, okoli[di:di + vyska, dj:dj + sirka])
        i = np.clip(((xb - x0) / pixel).astype(np.int64), 0, sirka - 1)
        j = np.clip(((yb - y0) / pixel).astype(np.int64), 0, vyska - 1)
        zakryte[radky] = nejmensi[j, i] > hb
        pouzito[radky] += 1
    return zakryte & (pouzito > 0), pouzito


def vrhni_paprsky(pocatky, smery, A, B, C, oboustranne=None, davka=32):
    """Nejbližší zásah paprsků do trojúhelníků (Möllerův–Trumboreův test, hrubou silou).

    oboustranne: pole bool (T,); jednostranný trojúhelník paprsek zasáhne jen zepředu (d·n < 0).
    Vrací (t, index trojúhelníku): t = ∞ a index −1 bez zásahu.
    """
    e1, e2 = B - A, C - A
    n = np.cross(e1, e2)
    vysledek_t = np.full(len(pocatky), np.inf)
    vysledek_i = np.full(len(pocatky), -1, dtype=np.int64)
    if not len(A):
        return vysledek_t, vysledek_i
    obe = np.ones(len(A), dtype=bool) if oboustranne is None else np.asarray(oboustranne, dtype=bool)
    for z in range(0, len(pocatky), davka):
        o, d = pocatky[z:z + davka, None, :], smery[z:z + davka, None, :]
        pv = np.cross(d, e2[None])
        det = (e1[None] * pv).sum(-1)
        with np.errstate(divide='ignore', invalid='ignore'):
            inv = 1.0 / det
            tv = o - A[None]
            u = (tv * pv).sum(-1) * inv
            qv = np.cross(tv, e1[None])
            v = (d * qv).sum(-1) * inv
            t = (e2[None] * qv).sum(-1) * inv
            zasah = (np.abs(det) > 1e-14) & (u >= 0) & (v >= 0) & (u + v <= 1) & (t > 1e-9)
        zasah &= obe[None] | ((d * n[None]).sum(-1) < 0)
        t = np.where(zasah, t, np.inf)
        i = np.argmin(t, axis=1)
        vysledek_t[z:z + davka] = t[np.arange(len(i)), i]
        vysledek_i[z:z + davka] = np.where(np.isfinite(vysledek_t[z:z + davka]), i, -1)
    return vysledek_t, vysledek_i


def hlasy_viditelnosti(P, troj, prekazky=(), smeru=SMERU_ORIENTACE, pixel=0.004):
    """Z kolika pixelů pravoúhlých pohledů je trojúhelník sítě (P, troj) vidět zepředu a zezadu.

    Pro každý směr pohledu d (smery_koule) se síť i překážky [(P, troj)] (tělo) promítnou a v každém pixelu
    se najde trojúhelník nejblíž pozorovateli. Patří-li síti, dostane hlas „zepředu“, když jeho normála
    (podle pořadí vrcholů) míří k pozorovateli (n·d < 0), jinak „zezadu“. Vrací (zepredu, zezadu) (T,).
    """
    site = [(np.asarray(P, dtype=np.float64), np.asarray(troj, dtype=np.int64))] + list(prekazky)
    A = np.concatenate([p for p, _ in site])
    posuny = np.cumsum([0] + [len(p) for p, _ in site[:-1]])
    T = np.concatenate([np.asarray(t, dtype=np.int64) + o for (_, t), o in zip(site, posuny)])
    vlastnich = len(troj)
    n = np.cross(A[T[:vlastnich, 1]] - A[T[:vlastnich, 0]], A[T[:vlastnich, 2]] - A[T[:vlastnich, 0]])
    zepredu = np.zeros(vlastnich, dtype=np.int64)
    zezadu = np.zeros(vlastnich, dtype=np.int64)
    for d in smery_koule(smeru):
        e1, e2 = baze_kolma(d)
        x, y, h = A @ e1, A @ e2, -(A @ d)  # výška = blízkost k pozorovateli
        x0, y0 = x.min() - pixel, y.min() - pixel
        sirka = int(math.ceil((x.max() - x0) / pixel)) + 2
        vyska = int(math.ceil((y.max() - y0) / pixel)) + 2
        mapa = id_mapa(x, y, h, T, x0, y0, pixel, sirka, vyska).ravel()
        pocty = np.bincount(mapa[(mapa >= 0) & (mapa < vlastnich)], minlength=vlastnich)
        predni = n @ d < 0
        zepredu += np.where(predni, pocty, 0)
        zezadu += np.where(predni, 0, pocty)
    return zepredu, zezadu


def otocit_ven(P, troj, P_telo, troj_telo):
    """Které trojúhelníky kusu otočit, aby mířily lícem ven: rozhodne, ze které strany jsou častěji vidět
    (hlasy_viditelnosti, tělo zakrývá); trojúhelník, který vidět není, míří od nejbližšího bodu těla."""
    zepredu, zezadu = hlasy_viditelnosti(P, troj, [(P_telo, troj_telo)])
    teziste = P[troj].mean(axis=1)
    n = np.cross(P[troj[:, 1]] - P[troj[:, 0]], P[troj[:, 2]] - P[troj[:, 0]])
    t, s, u, _ = nejblizsi_trojuhelniky(teziste, P_telo, troj_telo)
    N = normaly_vrcholu(P_telo, troj_telo)
    tk = troj_telo[t]
    n_tela = (1 - s - u)[:, None] * N[tk[:, 0]] + s[:, None] * N[tk[:, 1]] + u[:, None] * N[tk[:, 2]]
    dovnitr = (n * n_tela).sum(axis=1) < 0
    return np.where(zepredu + zezadu > 0, zezadu > zepredu, dovnitr)


def paprsky_zvenku(vyska=1.8, vzdalenost=2.5):
    """1 392 paprsků zvenku k ose postavy: 24 výšek × 40 azimutů vodorovně a 2 sklony (25°, 45°)
    × 9 výšek × 24 azimutů shora (pokus riziko p8). Výšky se řídí výškou postavy (1,8 m = vzor)."""
    k = vyska / 1.8
    pocatky, smery = [], []
    for vy in np.linspace(0.08, 1.78, 24) * k:
        for az in np.linspace(0, 2 * math.pi, 40, endpoint=False):
            d = np.array([-math.sin(az), 0.0, -math.cos(az)])
            pocatky.append(np.array([0.0, vy, 0.0]) - d * vzdalenost)
            smery.append(d)
    for sklon in (25, 45):
        s = math.radians(sklon)
        for vy in np.linspace(0.3, 1.9, 9) * k:
            for az in np.linspace(0, 2 * math.pi, 24, endpoint=False):
                d = np.array([-math.sin(az) * math.cos(s), -math.sin(s), -math.cos(az) * math.cos(s)])
                pocatky.append(np.array([0.0, vy, 0.0]) - d * vzdalenost)
                smery.append(d)
    return np.array(pocatky), np.array(smery)


# ------------------------------------------------------------------------ bitové masky ---

def bitova_maska(maska):
    """Pole bool → bajty (bit i v bajtu i // 8, nejnižší bit první)."""
    return np.packbits(np.asarray(maska, dtype=bool), bitorder='little')


def z_bitove_masky(bajty, pocet):
    return np.unpackbits(np.asarray(bajty, dtype=np.uint8), bitorder='little', count=pocet).astype(bool)


def skryte_podle_deleteverts(proxy, skryte_hm08, troj):
    """Trojúhelníky proxy těla, jejichž všechny vrcholy mají převažující ref ve skrytých vrcholech hm08."""
    hlavni = proxy.refs[np.arange(proxy.pocet_vrcholu), np.argmax(proxy.vahy, axis=1)]
    skryty = np.isin(hlavni, np.asarray(skryte_hm08, dtype=np.int64))
    return skryty[troj].all(axis=1)


def zakryte_presne(body, normaly_bodu, P, troj, smeru=SMERU_MASKY, sklon=SKLON_PRESNY, zvednuti=0.001):
    """Přesný paprskový test (Möller–Trumbore) pro body, nad kterými síť leží podél normály.

    Bod je zakrytý, když paprsek podél normály narazí do DOSAH_NORMALY na rub sítě (trojúhelníky sítě
    míří lícem ven, bod je tedy uvnitř kusu) a na rub narazí i všechny paprsky ve směrech s n·d > sklon
    (směry blízko tečné roviny projdou úzkou škvírou podél kůže až k okraji rukávu, a přitom tělo z nich
    vidět není). Líc cizího kusu bod nezakrývá: strana ruky u stehna je z boku vidět. Vrací pole bool.
    """
    body = np.asarray(body, dtype=np.float64) + zvednuti * normaly_bodu
    A, B, C = P[troj[:, 0]], P[troj[:, 1]], P[troj[:, 2]]
    n_site = np.cross(B - A, C - A)
    t, i = vrhni_paprsky(body, normaly_bodu, A, B, C)
    zakryte = np.isfinite(t) & (t < DOSAH_NORMALY)
    zakryte[zakryte] = (n_site[i[zakryte]] * normaly_bodu[zakryte]).sum(axis=1) > 0
    smery = smery_koule(smeru)
    for k in np.nonzero(zakryte)[0]:
        d = smery[smery @ normaly_bodu[k] > sklon]
        t, i = vrhni_paprsky(np.broadcast_to(body[k], d.shape).copy(), d, A, B, C, davka=len(d))
        zakryte[k] = bool(np.isfinite(t).all() and ((n_site[i] * d).sum(axis=1) > 0).all())
    return zakryte


def maska_skryti(proxy, skryte_hm08, P_telo, troj_telo, P_kus, troj_kus, smeru=SMERU_MASKY):
    """Maska skrytých trojúhelníků těla pod kusem: deleteVerts doplněné paprskovým testem.

    Pixelový test (zakryte_paprsky) doplní přesný test (zakryte_presne) pro zbylé trojúhelníky.
    Vrací (maska, podle_deleteverts, podle_paprsku) jako pole bool (T,).
    """
    podle_dv = skryte_podle_deleteverts(proxy, skryte_hm08, troj_telo) if proxy is not None \
        else np.zeros(len(troj_telo), dtype=bool)
    a, e1, e2, _, _, n = ramec(P_telo, troj_telo)
    teziste = a + (e1 + e2) / 3.0
    zbyva = np.nonzero(~podle_dv)[0]
    podle_paprsku = np.zeros(len(troj_telo), dtype=bool)
    if len(zbyva) and len(troj_kus):
        zakryte, _ = zakryte_paprsky(teziste[zbyva], n[zbyva], P_kus, troj_kus, smeru=smeru)
        podle_paprsku[zbyva] = zakryte
        zbyva = np.nonzero(~podle_dv & ~podle_paprsku)[0]
        podle_paprsku[zbyva] = zakryte_presne(teziste[zbyva], n[zbyva], P_kus, troj_kus, smeru=smeru)
    return podle_dv | podle_paprsku, podle_dv, podle_paprsku


TESNE_POD = 0.003  # bod do 3 mm pod látkou na prostrčeném trojúhelníku patří k průniku (okraj prostrčeného místa)
PRUNIK_HLOUBKA = 0.015  # látka do 1,5 cm pod kůží: tělo je jí prostrčené (stejná mez jako tělo skrz oblečení)
REZERVA_MASKY = 0.02  # tělo nejvýš 2 cm před kusem kus ještě zakrývá (stejná mez jako metrika děr po masce)
# L1 se kreslí od 12 m, kde má pixel obrazovky 1080p se svislým zorným úhlem 60° asi 13 mm: menší proužek
# těla na L1 vidět není. L0 je vidět i z 2–3 m (pixel asi 3 mm).
PIXEL_OVERENI = {'L0': 0.004, 'L1': 0.012}
NAHORU_OVERENI = 0.17  # ověřují se pohledy shora a z boku, zdola nejvýš asi 10°
SMERU_DER = 48  # směrů metriky děr po masce (jiné než SMERU_MASKY ověření, aby ho kontrolovala nezávisle)
SMERU_DER_ZDOLA = 16  # z nich pohledy zdola (d_y > NAHORU_OVERENI), které ověření masek vynechává; jen do zprávy
ZAPUSTENI_BOT = 0.005  # body bot se pro test zakrytí nohavicí zapustí 5 mm pod povrch (lem ponožky)


def latka_pod(P_povrch, troj_povrchu, vyber, P_kus, troj_kus, hloubka=PRUNIK_HLOUBKA):
    """Které trojúhelníky povrchu (indexy vyber) mají pod sebou kus: paprsek z některého vrcholu nebo
    z těžiště dovnitř (proti normále povrchu) narazí do hloubky na líc kusu, kus tedy tělem prochází
    (tělo prostrčené látkou). Pod lemem rukávu nebo u otvoru látka pod kůží není. Pole bool (len(vyber),)."""
    vyber = np.asarray(vyber, dtype=np.int64)
    if not len(vyber) or not len(troj_kus):
        return np.zeros(len(vyber), dtype=bool)
    N = normaly_vrcholu(P_povrch, troj_povrchu)
    tt = troj_povrchu[vyber]
    a, e1, e2, _, _, n = ramec(P_povrch, tt)
    body = np.concatenate([P_povrch[tt[:, 0]], P_povrch[tt[:, 1]], P_povrch[tt[:, 2]], a + (e1 + e2) / 3.0])
    smery = -np.concatenate([N[tt[:, 0]], N[tt[:, 1]], N[tt[:, 2]], n])
    t, _ = vrhni_paprsky(body, smery, P_kus[troj_kus[:, 0]], P_kus[troj_kus[:, 1]], P_kus[troj_kus[:, 2]],
                         oboustranne=np.zeros(len(troj_kus), dtype=bool), davka=64)
    return (t < hloubka).reshape(4, len(vyber)).any(axis=0)


def viditelne_kandidaty(sceny, troj_povrchu, troj_kusu, kandidati, pixel, smeru=SMERU_MASKY,
                        rezerva=REZERVA_MASKY, nahoru=NAHORU_OVERENI):
    """Které kandidátní trojúhelníky povrchu (tělo nebo boty) jsou zvenku vidět aspoň na jednom typu.

    sceny: [(P povrchu, [P kusů])] pro každý typ; troj_povrchu a troj_kusu jsou společné všem typům,
    kandidati: [pole bool (T povrchu,)] pro každý kus. Pro každý směr d z smery_koule (kromě pohledů zdola
    strmějších než asi 10°, d_y > nahoru) se povrch i kus pravoúhle promítnou. Trojúhelník je vidět, když
    v některém jeho pixelu po skrytí (zakryti_po_skryti) zůstane díra, rub látky (vnitřek rukávu) nebo líc
    látky víc než rezerva za ním. Výjimkou je bod prostrčený látkou: leží vně kusu nebo nejvýš TESNE_POD pod
    ním na trojúhelníku, kterým kus prochází (latka_pod). Po jeho skrytí je vidět látka těsně u něj a obrys
    se nejvýš ztenčí o hloubku průniku; jinak by se vrátil celý trojúhelník a jeho prostrčená část by byla
    vidět skrz látku. Vrací [pole bool (T,)].
    """
    videt = [np.zeros(len(troj_povrchu), dtype=bool) for _ in kandidati]
    for P_povrch, P_kusy in sceny:
        normaly_kusu = [ramec(P, troj)[5] for P, troj in zip(P_kusy, troj_kusu)]
        pod = []
        for P, troj, k in zip(P_kusy, troj_kusu, kandidati):
            m = np.zeros(len(troj_povrchu), dtype=bool)
            m[np.nonzero(k)[0]] = latka_pod(P_povrch, troj_povrchu, np.nonzero(k)[0], P, troj)
            pod.append(m)
        for d in smery_koule(smeru):
            if d[1] > nahoru:
                continue
            e1, e2 = baze_kolma(d)
            xs = [P_povrch @ e1] + [P @ e1 for P in P_kusy]
            ys = [P_povrch @ e2] + [P @ e2 for P in P_kusy]
            x0 = min(v.min() for v in xs) - pixel
            y0 = min(v.min() for v in ys) - pixel
            sirka = int(math.ceil((max(v.max() for v in xs) - x0) / pixel)) + 2
            vyska = int(math.ceil((max(v.max() for v in ys) - y0) / pixel)) + 2
            H, idm, L1, L2 = nejblizsi_mapa(P_povrch, troj_povrchu, d, x0, y0, pixel, sirka, vyska)
            for i, (P, troj) in enumerate(zip(P_kusy, troj_kusu)):
                Hk, idk, _, _ = nejblizsi_mapa(P, troj, d, x0, y0, pixel, sirka, vyska)
                rub = (idk >= 0) & (normaly_kusu[i][np.maximum(idk, 0)] @ d > 0)
                hned, daleko = zakryti_po_skryti(H, Hk, rub, rezerva)
                pix = np.nonzero((idm >= 0) & (hned | daleko))[0]
                pix = pix[kandidati[i][idm[pix]] & ~videt[i][idm[pix]]]
                if not len(pix):
                    continue
                tt = troj_povrchu[idm[pix]]
                l1, l2 = L1[pix][:, None], L2[pix][:, None]
                body = (1 - l1 - l2) * P_povrch[tt[:, 0]] + l1 * P_povrch[tt[:, 1]] + l2 * P_povrch[tt[:, 2]]
                prostrceny = pod[i][idm[pix]] & (znamenkova_vzdalenost(body, P, troj) > -TESNE_POD)
                videt[i][idm[pix[~prostrceny]]] = True
    return [v & k for v, k in zip(videt, kandidati)]


def zakryti_po_skryti(H, Hk, rub, rezerva=REZERVA_MASKY):
    """Co je v pixelech vidět po skrytí povrchu s blízkostí H (kus má blízkost Hk, −∞ chybí; rub = kus
    ukazuje rub). Vrací (hned, daleko): hned = díra (kus chybí nebo je jen před povrchem) nebo rub kusu
    za povrchem; daleko = líc kusu víc než rezerva za povrchem."""
    za = H > Hk
    hned = za & (np.isneginf(Hk) | rub)
    daleko = za & ~hned & (H > Hk + rezerva)
    return hned, daleko


def over_masky(urovne, tela_typu, topologie, pohlavi, uroven, smeru=SMERU_MASKY):
    """Ověří masky skrytí těla kusů jedné úrovně na všech typech pohlaví (viditelne_kandidaty).

    Kandidáti z referenčního těla (deleteVerts a paprskový test těžiště) se na jiném typu mohou ukázat
    nad límcem nebo za okrajem rukávu; takové trojúhelníky se vrátí do kreslení. urovne: [Uroven]
    s maskou skryti. Doplní u.skryti_vraceno (počet vrácených) a přepočítá u.skryti_dv.
    """
    urovne = [u for u in urovne if u.skryti is not None]
    if not urovne:
        return
    topo0, topo = topologie[pohlavi, 'L0'], topologie[pohlavi, uroven]
    sceny = [(t.L0 if uroven == 'L0' else t.L1, [umisti(u.vazba, t.L0, topo0.troj)[0] for u in urovne])
             for t in tela_typu]
    videt = viditelne_kandidaty(sceny, topo.troj, [u.troj for u in urovne], [u.skryti for u in urovne],
                                PIXEL_OVERENI[uroven], smeru=smeru)
    for u, v in zip(urovne, videt):
        u.skryti = u.skryti & ~v
        u.skryti_vraceno = int(v.sum())
        if u.skryti_podle_dv is not None:
            u.skryti_dv = int((u.skryti_podle_dv & u.skryti).sum())


SMERU_NOHAVICE = 16  # vodorovných směrů testu „uvnitř nohavice“
DOSAH_NOHAVICE = 0.25  # přes celou šířku nohavice
K_VRCHOLU_BOT = 0.6  # váha vrcholu v bodech testu „uvnitř nohavice“ (těžiště má 1/3)


def kandidati_bot(P_boty, troj_boty, P_kus, troj_kus, zapusteni=ZAPUSTENI_BOT, smeru=SMERU_NOHAVICE,
                  dosah=DOSAH_NOHAVICE, k_vrcholu=K_VRCHOLU_BOT):
    """Trojúhelníky bot uvnitř nohavice: těžiště a tři body mezi těžištěm a vrcholy (váha vrcholu
    `k_vrcholu`), zapuštěné o `zapusteni` pod povrch bot, mají kus ve všech `smeru` vodorovných směrech
    do vzdálenosti `dosah` (z kterékoli strany látky).

    Lem vysoké ponožky, který nohavicí prostupuje o pár milimetrů, tak leží uvnitř; kraj boty pod lemem
    nohavice ne (ve výšce bodu nohavice není) a kraj boty víc než `zapusteni` vně nohavice také ne.
    Samotné vrcholy se nezkoušejí: dlouhý úzký trojúhelník L1 sahá od lemu ponožky až k lemu nohavice a jeho
    dolní vrchol leží právě na okraji látky. Zda z trojúhelníku něco vykukuje pod lemem, rozhodne ověření
    paprsky (viditelne_kandidaty). Svislé směry se nezkoušejí: nahoru by paprsek mezi nohou a látkou vyšel
    pasem, kde ho ve skutečnosti zastaví tělo. Vrací pole bool (T bot,).
    """
    if not len(troj_kus) or not len(troj_boty):
        return np.zeros(len(troj_boty), dtype=bool)
    A, B, C = P_kus[troj_kus[:, 0]], P_kus[troj_kus[:, 1]], P_kus[troj_kus[:, 2]]
    uhly = 2 * math.pi * (np.arange(smeru) + 0.5) / smeru
    smery = np.stack([np.cos(uhly), np.zeros(smeru), np.sin(uhly)], axis=1)
    a, e1, e2, _, _, n = ramec(P_boty, troj_boty)
    j = (1.0 - k_vrcholu) / 2.0
    bary = [(1 / 3, 1 / 3), (j, j), (k_vrcholu, j), (j, k_vrcholu)]  # (váha b, váha c)
    body = np.concatenate([a + u * e1 + v * e2 for u, v in bary]) - zapusteni * np.tile(n, (len(bary), 1))
    t, _ = vrhni_paprsky(np.repeat(body, smeru, axis=0), np.tile(smery, (len(body), 1)), A, B, C, davka=256)
    uvnitr = (t < dosah).reshape(len(body), smeru).all(axis=1)
    return uvnitr.reshape(len(bary), len(troj_boty)).all(axis=0)


def maska_bot(u_obl, u_bot, telo_ref, tela_typu, topo0, uroven, smeru=SMERU_MASKY):
    """Maska trojúhelníků bot stejné úrovně, které oblečení zakrývá (lem vysoké ponožky pod nohavicí).

    Kandidáti z referenčního těla (kandidati_bot), ověření na všech typech jako u těla
    (viditelne_kandidaty). Maska patří oblečení: tytéž boty se nosí i ke kraťasům a sukni, kde ponožka
    vidět je.
    """
    P_bot = umisti(u_bot.vazba, telo_ref.L0, topo0.troj)[0]
    P_obl = umisti(u_obl.vazba, telo_ref.L0, topo0.troj)[0]
    kandidati = kandidati_bot(P_bot, u_bot.troj, P_obl, u_obl.troj)
    if not kandidati.any():
        return kandidati
    sceny = [(umisti(u_bot.vazba, t.L0, topo0.troj)[0], [umisti(u_obl.vazba, t.L0, topo0.troj)[0]])
             for t in tela_typu]
    videt = viditelne_kandidaty(sceny, u_bot.troj, [u_obl.troj], [kandidati], PIXEL_OVERENI[uroven], smeru=smeru)
    return kandidati & ~videt[0]


# ------------------------------------------------------------------------ těla a podklady ---

@dataclass
class TeloTypu:
    """Tělo jednoho typu z mezivýsledků kroku 3 (telo-<typ>.npz)."""

    id: str
    pohlavi: str
    hm08_a: np.ndarray  # tvar v A-póze (metry, před měřítkem)
    R: np.ndarray  # (B, 3, 3) rotace kostí klidové pózy
    t: np.ndarray  # (B, 3)
    meritko: float
    posun: np.ndarray
    L0: np.ndarray  # proxy L0 v klidové póze
    L1: np.ndarray
    L0_a: np.ndarray  # proxy L0 v A-póze (před měřítkem)
    kostra: dict
    dlan_normala: np.ndarray
    vyska: float

    def klid(self, p_a, W53):
        """Polohy z A-pózy do klidové pózy hry: LBS kostmi typu, měřítko a posun (jako tělo)."""
        return self.meritko * tela_mh.lbs(p_a, W53, self.R, self.t) + self.posun


def nacti_telo_typu(cesta, typ):
    from . import npz
    d = npz.nacti_npz(cesta)
    return TeloTypu(id=typ.id, pohlavi=typ.pohlavi, hm08_a=d['hm08_a'], R=d['kosti_R'], t=d['kosti_t'],
                    meritko=float(d['meritko']), posun=d['posun'], L0=d['L0'], L1=d['L1'], L0_a=d['L0_a'],
                    kostra=dict(zip(d['kostra_jmena'].tolist(), d['kostra'])), dlan_normala=d['dlan_normala'],
                    vyska=typ.vyska)


@dataclass
class TopologieTela:
    """Topologie proxy těla jednoho pohlaví na úrovni L0 nebo L1."""

    proxy: object  # pack.Pack
    troj: np.ndarray
    W53: np.ndarray  # váhy kostí rigu přenesené přes refs
    jemny_troj: np.ndarray  # převažující jemný díl trojúhelníku


def topologie_tel(podklady, tela_npz):
    """{(pohlaví, úroveň): TopologieTela} z podkladů a tela-topologie.npz (trojúhelníky s úhlopříčkami)."""
    vysledek = {}
    for pohlavi, urovne in tela_mh.PROXY.items():
        for uroven, jmeno in urovne.items():
            proxy = podklady.proxy[jmeno]
            W53 = packy.prenes_vahy(proxy, podklady.rig.W)
            troj = tela_npz[f'{jmeno[len("body_"):]}_troj'].astype(np.int64)
            W13 = vahy_jemnych_dilu(W53, podklady.rig.jmena)
            vysledek[pohlavi, uroven] = TopologieTela(proxy=proxy, troj=troj, W53=W53,
                                                      jemny_troj=jemne_dily_trojuhelniku(W13, troj))
    return vysledek


def nacti_pack_overeny(rozbaleno, soubor, overene, otisky, pocet):
    """Načte soubor .pack z archivu ara3d. Před rozebráním ověří otisk z manifestu."""
    rel = (PROXY_SLOZKA / f'{soubor}.pack').as_posix()
    cesta = Path(rozbaleno) / rel
    if not cesta.is_file():
        raise ChybaKusu(f'Chybí soubor {rel}. Spusťte python3 -I tools/postavy_mh/stahni.py.')
    data = tela_mh._cti(cesta, packy.MAX_SOUBOR)
    otisky[rel] = tela_mh.over_otisk(rel, data, overene)
    return packy.precti(packy.rozbal_gzip(data), pocet)


# ------------------------------------------------------------------------- zdroj kusu ---

@dataclass
class Zdroj:
    """Plná síť kusu napasovaná na referenční tělo pohlaví (zdroj pro úrovně podrobnosti)."""

    jmeno: str  # jméno vázaného kusu (např. batoh-zena)
    polozka: str
    pohlavi: str
    druh: str
    polohy_a: np.ndarray  # (N, 3) A-póza referenčního těla (metry, před měřítkem)
    polohy: np.ndarray  # (N, 3) klidová póza na referenčním těle
    troj: np.ndarray  # (T, 3)
    troj_uv: np.ndarray  # (T, 3)
    uv: np.ndarray  # (U, 2)
    ostrov: np.ndarray  # (T,) číslo ostrova UV
    skupina: np.ndarray  # (T,) barevná skupina (index do SKUPINY)
    W53: np.ndarray  # (N, B) váhy kostí rigu
    skryte_hm08: np.ndarray  # (D,) deleteVerts (jen oblečení a boty)

    @property
    def normaly(self):
        return normaly_vrcholu(self.polohy, self.troj)

    def jemny(self, jmena_kosti):
        return np.argmax(vahy_jemnych_dilu(self.W53, jmena_kosti), axis=1)


def skupiny_ostrovu(polozka, ostrov):
    """Barevná skupina každého trojúhelníku podle zařazení ostrovů v manifestu (ověří počty)."""
    pocty = np.bincount(ostrov, minlength=len(polozka.ostrovy))
    cekane = [n for _, n in polozka.ostrovy]
    if len(pocty) != len(cekane) or pocty.tolist() != cekane:
        raise ChybaKusu(f'Položka {polozka.id}: ostrovy UV mají {pocty.tolist()} trojúhelníků, '
                        f'manifest čeká {cekane}.')
    skupiny = np.array([SKUPINA[s] for s, _ in polozka.ostrovy], dtype=np.uint8)
    return skupiny[ostrov]


def zdroj_z_packu(polozka, pohlavi, pack, rig, telo_ref):
    """Napasuje kus na referenční tělo pohlaví a přepózuje ho do klidové pózy."""
    W53 = packy.prenes_vahy(pack, rig.W)
    a = packy.napasuj(pack, telo_ref.hm08_a / tela_mh.DECIMETR) * tela_mh.DECIMETR
    troj, troj_uv = packy.trojuhelniky(pack)
    ostrov = ostrovy_uv(troj_uv, len(pack.uv))
    return Zdroj(jmeno=jmeno_kusu(polozka, pohlavi), polozka=polozka.id, pohlavi=pohlavi, druh=polozka.druh,
                 polohy_a=a, polohy=telo_ref.klid(a, W53), troj=troj, troj_uv=troj_uv, uv=pack.uv,
                 ostrov=ostrov, skupina=skupiny_ostrovu(polozka, ostrov), W53=W53,
                 skryte_hm08=np.unique(pack.skryte) if polozka.druh in ('obleceni', 'boty')
                 else np.zeros(0, dtype=np.int64))


def presne_napasovani(pack, W53, telo):
    """Přesné napasování mhclo na typ a přepózování jeho kostmi (reference pro kontrolu vazby)."""
    a = packy.napasuj(pack, telo.hm08_a / tela_mh.DECIMETR) * tela_mh.DECIMETR
    return telo.klid(a, W53)


def zdroj_do_npz(z):
    """Pole zdroje pro zápis (vstup Blenderu a druhé fáze)."""
    return {'polohy_a': z.polohy_a, 'polohy': z.polohy, 'troj': z.troj.astype(np.int32),
            'troj_uv': z.troj_uv.astype(np.int32), 'uv': z.uv, 'ostrov': z.ostrov.astype(np.int32),
            'skupina': z.skupina.astype(np.uint8), 'W53': z.W53, 'skryte_hm08': z.skryte_hm08.astype(np.int64),
            'jmeno': np.array(z.jmeno), 'polozka': np.array(z.polozka), 'pohlavi': np.array(z.pohlavi),
            'druh': np.array(z.druh)}


def zdroj_z_npz(d):
    return Zdroj(jmeno=str(d['jmeno']), polozka=str(d['polozka']), pohlavi=str(d['pohlavi']), druh=str(d['druh']),
                 polohy_a=d['polohy_a'], polohy=d['polohy'], troj=d['troj'].astype(np.int64),
                 troj_uv=d['troj_uv'].astype(np.int64), uv=d['uv'], ostrov=d['ostrov'].astype(np.int64),
                 skupina=d['skupina'].astype(np.int64), W53=d['W53'], skryte_hm08=d['skryte_hm08'])


# ------------------------------------------------------------------------------- doplňky ---

def vnejsi_vzdalenost(stred, smery, P, troj, daleko=1.0):
    """Vzdálenost nejvzdálenějšího povrchu sítě od středu v daných směrech (0 bez zásahu).

    Paprsek letí zvenku (stred + daleko·d) dovnitř, první zásah je vnější povrch.
    """
    smery = np.atleast_2d(smery)
    if not len(troj):
        return np.zeros(len(smery))
    A, B, C = P[troj[:, 0]], P[troj[:, 1]], P[troj[:, 2]]
    t, _ = vrhni_paprsky(np.asarray(stred) + smery * daleko, -smery, A, B, C)
    return np.where(np.isfinite(t), daleko - t, 0.0)


def vnejsi_bod(pocatky, smer, site):
    """První zásah paprsků z pocatky ve směru smer do kterékoli ze sítí [(P, troj), …] (t, ∞ bez zásahu)."""
    pocatky = np.atleast_2d(pocatky)
    smery = np.broadcast_to(np.asarray(smer, dtype=np.float64), pocatky.shape).copy()
    nejblizsi = np.full(len(pocatky), np.inf)
    for P, troj in site:
        if len(troj):
            t, _ = vrhni_paprsky(pocatky, smery, P[troj[:, 0]], P[troj[:, 1]], P[troj[:, 2]])
            nejblizsi = np.minimum(nejblizsi, t)
    return nejblizsi


class Sit:
    """Jednoduchá skládaná síť doplňku: vrcholy, trojúhelníky a skupina trojúhelníku."""

    def __init__(self):
        self.body = []
        self.troj = []
        self.skupina = []

    def bod(self, p):
        self.body.append(np.asarray(p, dtype=np.float64))
        return len(self.body) - 1

    def ctyruhelnik(self, a, b, c, d, skupina):
        self.troj += [(a, b, c), (a, c, d)]
        self.skupina += [SKUPINA[skupina]] * 2

    def trojuhelnik(self, a, b, c, skupina):
        self.troj.append((a, b, c))
        self.skupina.append(SKUPINA[skupina])

    def pas(self, dolni, horni, skupina):
        """Pás mezi dvěma uzavřenými obručemi stejné délky."""
        n = len(dolni)
        for i in range(n):
            j = (i + 1) % n
            self.ctyruhelnik(dolni[i], dolni[j], horni[j], horni[i], skupina)

    def vicko(self, obruc, stred, skupina):
        n = len(obruc)
        for i in range(n):
            self.trojuhelnik(obruc[i], obruc[(i + 1) % n], stred, skupina)

    def hotova(self, osy=None):
        """Pole (P, troj, skupina). osy (T, 2, 3): trojúhelník se otočí ven od nejbližšího bodu úsečky osy."""
        P = np.array(self.body)
        troj = np.array(self.troj, dtype=np.int64)
        skupina = np.array(self.skupina, dtype=np.int64)
        if osy is not None:
            osy = np.asarray(osy, dtype=np.float64)
            a, ab = osy[:, 0], osy[:, 1] - osy[:, 0]
            teziste = P[troj].mean(axis=1)
            t = np.clip(((teziste - a) * ab).sum(1) / np.maximum((ab * ab).sum(1), 1e-12), 0.0, 1.0)
            n = np.cross(P[troj[:, 1]] - P[troj[:, 0]], P[troj[:, 2]] - P[troj[:, 0]])
            dovnitr = (n * (teziste - a - t[:, None] * ab)).sum(axis=1) < 0
            troj[dovnitr] = troj[dovnitr][:, ::-1]
        return P, troj, skupina


# Řádky kopule kšiltovky (podíl úhlu od temene k okraji) a počet sloupců podle úrovně. L0 a L1 mají
# 214 trojúhelníků jako v E137, L2 jich má 86.
KSILTOVKA = {'L0': ((0.12, 0.3, 0.5, 0.72, 0.9, 1.0), 14, 9), 'L2': ((0.3, 0.65, 1.0), 10, 5)}
VULE_KOPULE = 0.003  # vrcholy vlasů nejméně 3 mm pod kopulí i mezi jejími vrcholy


def stred_hlavy(P, troj_hlavy, kostra):
    """Střed kopule: v ose těla 2 cm nad očima, uprostřed mezi čelem a týlem."""
    oko = (kostra['oko1'] + kostra['oko-1']) / 2
    y = oko[1] + 0.02
    zpredu = vnejsi_bod([[0.0, y, oko[2] + 1.0]], [0.0, 0.0, -1.0], [(P, troj_hlavy)])[0]
    zezadu = vnejsi_bod([[0.0, y, oko[2] - 1.0]], [0.0, 0.0, 1.0], [(P, troj_hlavy)])[0]
    if not (np.isfinite(zpredu) and np.isfinite(zezadu)):
        raise ChybaKusu('Paprsek nenašel čelo nebo týl hlavy.')
    return np.array([0.0, y, oko[2] + 0.5 * ((1.0 - zpredu) + (zezadu - 1.0))])


def ksiltovka(P, troj_hlavy, kostra, vlasy, uroven='L0'):
    """Kšiltovka podle E137 na hlavě referenčního těla v klidové póze.

    Kopule leží 14 mm nad temenem a ve vrcholech nejméně 6 mm nad všemi povolenými účesy (vlasy =
    [(P, troj)]), mezi vrcholy nejméně 3 mm (nad_vlasy); okraj 3 cm nad očima vpředu a v jejich výšce vzadu,
    spodní řada se zasune 4 mm pod kůži.
    Kšilt je plochý půlovál 85 × 75 mm skloněný dolů. Vrací (P, troj, skupina, část): část trojúhelníku
    je 0 kopule, 1 pás zasunutý pod kůži, 2 kšilt.
    """
    podily, sloupcu, obrysu = KSILTOVKA['L2' if uroven == 'L2' else 'L0']
    C = stred_hlavy(P, troj_hlavy, kostra)
    oko_y = (kostra['oko1'][1] + kostra['oko-1'][1]) / 2
    uhly = 2 * math.pi * np.arange(sloupcu) / sloupcu
    vodorovne = np.stack([np.sin(uhly), np.zeros(sloupcu), np.cos(uhly)], axis=1)
    nahoru = np.array([0.0, 1.0, 0.0])

    def smery(theta):
        return np.sin(theta)[:, None] * vodorovne + np.cos(theta)[:, None] * nahoru

    def kuze(theta):
        return vnejsi_vzdalenost(C, smery(theta), P, troj_hlavy)

    def vlas(theta, krok):
        """Nejvzdálenější vlasy v okolí směru (±půl sloupce, ±půl řady), aby je kopule nepřetla mezi vrcholy."""
        r = np.zeros(sloupcu)
        for du in (-0.5, 0.0, 0.5):
            for dt in (-0.5, 0.0, 0.5):
                u = uhly + du * 2 * math.pi / sloupcu
                th = np.maximum(theta + dt * krok, 0.0)
                d = (np.sin(th)[:, None] * np.stack([np.sin(u), np.zeros(sloupcu), np.cos(u)], axis=1)
                     + np.cos(th)[:, None] * nahoru)
                for Pv, tv in vlasy:
                    r = np.maximum(r, vnejsi_vzdalenost(C, d, Pv, tv))
        return r

    # úhel okraje každého sloupce: kůže v něm leží ve výšce dole(u) (půlením intervalu)
    dole = oko_y + 0.03 - 0.03 * (1 - np.cos(uhly)) / 2
    nizko, vysoko = np.full(sloupcu, 0.2), np.full(sloupcu, 2.6)
    for _ in range(32):
        theta = 0.5 * (nizko + vysoko)
        y = C[1] + kuze(theta) * np.cos(theta)
        nad = y > dole
        nizko = np.where(nad, theta, nizko)
        vysoko = np.where(nad, vysoko, theta)
    okraj = 0.5 * (nizko + vysoko)
    sit = Sit()
    radky = []
    for i, f in enumerate(podily):
        theta = okraj * f
        krok = okraj * (f - (podily[i - 1] if i else 0.0))
        r_k, r_v = kuze(theta), vlas(theta, krok)
        r = np.maximum(r_k + 0.014, r_v + 0.006) if f < 1 else np.maximum(r_k + 0.008, r_v + 0.004)
        # vyhlazení bez zmenšení: bod nesmí klesnout pod průměr se sousedy
        r = np.maximum(r, 0.5 * r + 0.25 * (np.roll(r, 1) + np.roll(r, -1)))
        radky.append([sit.bod(C + d * ri) for d, ri in zip(smery(theta), r)])
    zasunuti = kuze(okraj) - 0.004
    radky.append([sit.bod(C + d * ri) for d, ri in zip(smery(okraj), zasunuti)])
    vrch = C + nahoru * max(vnejsi_vzdalenost(C, nahoru, P, troj_hlavy)[0] + 0.016,
                            max(vnejsi_vzdalenost(C, nahoru, Pv, tv)[0] for Pv, tv in vlasy) + 0.006)
    for d, h in zip(radky[1:], radky):
        sit.pas(d, h, 'doplnek')
    zasunute = 2 * sloupcu  # poslední pás vede pod kůži
    sit.vicko(radky[0], sit.bod(vrch), 'doplnek')
    kopule = len(sit.troj)
    pasu = 2 * sloupcu * (len(radky) - 1)
    nad_vlasy(sit, C, np.r_[np.arange(pasu - zasunute), np.arange(pasu, kopule)], vlasy)
    # kšilt: základna na přední části kopule, okraj půlovál, špička skloněná dolů
    predek = sit.body[radky[-2][0]]
    u = math.pi * (np.arange(obrysu) / (obrysu - 1) - 0.5)
    x, dz = 0.085 * np.sin(u), 0.075 * np.cos(u)
    P_kopule, troj_kopule, _ = sit.hotova()
    z_kopule = vnejsi_bod(np.stack([x, np.full(obrysu, predek[1]), np.full(obrysu, predek[2] + 1.0)], axis=1),
                          [0.0, 0.0, -1.0], [(P_kopule, troj_kopule[:kopule])])
    z0 = np.where(np.isfinite(z_kopule), predek[2] + 1.0 - z_kopule, predek[2]) - 0.006
    horni = [sit.bod((xi, predek[1] + 0.007 - 0.075 * di, zi + di)) for xi, di, zi in zip(x, dz, z0)]
    dolni = [sit.bod((xi, predek[1] - 0.003 - 0.075 * di, zi + di)) for xi, di, zi in zip(x, dz, z0)]
    for i in range(obrysu - 1):
        sit.ctyruhelnik(horni[i], horni[i + 1], dolni[i + 1], dolni[i], 'doplnek')
    for i in range(1, obrysu - 1):
        sit.trojuhelnik(horni[0], horni[i + 1], horni[i], 'doplnek')
        sit.trojuhelnik(dolni[0], dolni[i], dolni[i + 1], 'doplnek')
    sit.ctyruhelnik(horni[-1], horni[0], dolni[0], dolni[-1], 'doplnek')
    stred_ksiltu = np.mean([sit.body[i] for i in horni + dolni], axis=0)
    osy = [(C, C)] * kopule + [(stred_ksiltu, stred_ksiltu)] * (len(sit.troj) - kopule)
    cast = np.zeros(len(sit.troj), dtype=np.int64)
    cast[pasu - zasunute:pasu] = 1
    cast[kopule:] = 2
    return (*sit.hotova(osy), cast)


def nad_vlasy(sit, C, troj_kopule, vlasy, vule=VULE_KOPULE, kol=10):
    """Odsune kopuli od středu C tak, aby všechny vrcholy vlasů ležely nejméně o vuli pod ní.

    Řádky kopule leží nad vlasy jen ve svých vrcholech a mezi nimi je tětiva trojúhelníku přetne (hrubá
    kopule L2 o 8–10 mm). Paprsek ze středu k vrcholu vlasů, který narazí na kopuli dřív, odsune vrcholy
    zasaženého trojúhelníku ven podél jejich směru od středu.
    """
    troj_kopule = np.asarray(troj_kopule, dtype=np.int64)
    for _ in range(kol):
        P = np.array(sit.body)
        T = np.array(sit.troj, dtype=np.int64)[troj_kopule]
        potreba = np.zeros(len(P))
        for Pv, _ in vlasy:
            d = Pv - C
            r = np.linalg.norm(d, axis=1)
            t, i = vrhni_paprsky(np.broadcast_to(C, d.shape).copy(), d / np.maximum(r[:, None], 1e-12),
                                 P[T[:, 0]], P[T[:, 1]], P[T[:, 2]], davka=256)
            hloubka = r - t + vule
            pres = np.isfinite(t) & (hloubka > 1e-6)
            for k in range(3):
                np.maximum.at(potreba, T[i[pres], k], hloubka[pres])
        if potreba.max() <= 1e-6:
            return
        for v in np.nonzero(potreba)[0]:
            smer = P[v] - C
            sit.body[v] = P[v] + smer * (potreba[v] / np.linalg.norm(smer))


# Průřez popruhu batohu (posun do strany, posun ven od těla): pás 4 cm × 8 mm. Vrcholy kvádru jsou v síti
# batohu první, za nimi popruhy po průřezech (prsteny_popruhu).
PRUREZ_POPRUHU = ((-0.02, -0.004), (0.02, -0.004), (0.02, 0.004), (-0.02, 0.004))


def prsteny_popruhu(troj, cast):
    """Index průřezu popruhu pro každý vrchol sítě batohu (−1 kvádr)."""
    kvadr = np.unique(troj[cast == 0])
    pocet = int(troj.max()) + 1
    if not np.array_equal(kvadr, np.arange(len(kvadr))):
        raise ChybaKusu('Batoh nemá vrcholy kvádru na začátku sítě.')
    prsten = np.full(pocet, -1, dtype=np.int64)
    prsten[len(kvadr):] = (np.arange(len(kvadr), pocet) - len(kvadr)) // len(PRUREZ_POPRUHU)
    return prsten


def batoh(varianty, kostra, pohlavi):
    """Batoh podle E137 na zádech referenčního těla v klidové póze.

    varianty: seznam obrysů, každý je seznam sítí [(P, troj)] (tělo s jedním oblečením pohlaví, se kterým
    se batoh smí nosit). Výšky z E137 (postava 1,8 m: pas 1,0, krk 1,46) se přepočtou podle pasu a krku
    těla, šířky podle ramen. Přední stěna batohu leží 5 mm za zády a popruhy 6 mm nad oblečením, obojí
    podle mediánu variant; nad silnější oblečení a látku L1 popruhy odsune druhá fáze (odsun_popruhu).
    Volná bunda casualsuit05 (záda o 4 cm dál) se s batohem nenosí (pravidlo batoh_ne_s_obleceni).
    Vrací (P, troj, skupina, část): část 0 je kvádr (64 trojúhelníků), 1 popruhy.
    """
    pas, krk = kostra['pas'][1], kostra['krk'][1]

    def y(y_e137):
        return pas + (y_e137 - 1.0) * (krk - pas) / 0.46

    k = (krk - pas) / 0.46
    s = float(np.clip(kostra['rameno1'][0] / 0.19, 0.85, 1.05))

    def median(pocatky, smer):
        t = np.stack([vnejsi_bod(pocatky, smer, site) for site in varianty])
        t = np.where(np.isfinite(t), t, np.nan)
        hotove = np.isfinite(t).any(axis=0)
        vysledek = np.full(len(pocatky), np.inf)
        vysledek[hotove] = np.nanmedian(t[:, hotove], axis=0)
        return vysledek

    def zada(x, yy):
        return -1.0 + median(np.stack([x, yy, np.full(len(x), -1.0)], axis=1), [0.0, 0.0, 1.0])

    def predek(x, yy):
        return 1.0 - median(np.stack([x, yy, np.full(len(x), 1.0)], axis=1), [0.0, 0.0, -1.0])

    def shora(x, z):
        return 3.0 - median(np.array([[x, 3.0, z]]), [0.0, -1.0, 0.0])[0]

    rx, ry, rz = 0.15 * s, 0.18 * k, 0.06
    cy = y(1.19)
    xs, ys = np.meshgrid(np.linspace(-rx, rx, 5), np.linspace(cy - ry, cy + ry, 7))
    zad = zada(xs.ravel(), ys.ravel())
    zad = zad[np.isfinite(zad)]
    cz = zad.min() - 0.005 - rz
    sit = Sit()
    uhly = 2 * math.pi * np.arange(8) / 8
    prsteny = []
    for f in (-1.0, -0.8, 0.8, 1.0):
        z = 1.0 if abs(f) < 0.99 else 0.82
        c, si = np.cos(uhly), np.sin(uhly)
        ex = 2.0 / 3.0  # superelipsa s exponentem 3
        bx = rx * z * np.sign(c) * np.abs(c) ** ex
        bz = rz * z * np.sign(si) * np.abs(si) ** ex
        prsteny.append([sit.bod((xx, cy + ry * f, cz + zz)) for xx, zz in zip(bx, bz)])
    for d, h in zip(prsteny, prsteny[1:]):
        sit.pas(d, h, 'batoh')
    sit.vicko(prsteny[0], sit.bod((0.0, cy - ry, cz)), 'batoh')
    sit.vicko(prsteny[-1], sit.bod((0.0, cy + ry, cz)), 'batoh')
    stred = np.array([0.0, cy, cz])
    osy = [(stred, stred)] * len(sit.troj)
    for strana in (1, -1):
        x = 0.12 * s * strana  # E137 má 0,1 m; o 2 cm dál od krku popruh nevede přes límec
        y13, y142, y12 = y(1.3), y(1.42), y(1.2)
        # popruh je plochý pás 4 cm: vzdálenost od těla se bere z nejvzdálenějšího z jeho okrajů a středu
        okraje = x + np.array([-0.02, 0.0, 0.02])
        zz = zada(np.repeat(okraje[None], 2, axis=0).ravel(), np.repeat([y13, y142], 3)).reshape(2, 3).min(axis=1)
        zp = predek(np.repeat(okraje[None], 3, axis=0).ravel(),
                    np.repeat([y142, y13, y12], 3)).reshape(3, 3).max(axis=1)
        zstred = 0.5 * (zz[1] + zp[0])
        cesta = np.array([(x, y13, zz[0] - 0.006), (x, y142, zz[1] - 0.006), (x, shora(x, zstred) + 0.006, zstred),
                          (x, y142, zp[0] + 0.006), (x, y13, zp[1] + 0.006), (x, y12, zp[2] + 0.006)])
        if not np.all(np.isfinite(cesta)):
            raise ChybaKusu('Paprsek nenašel záda, hrudník nebo rameno pro popruh batohu.')
        prsteny = []
        for i in range(len(cesta)):
            # průřez popruhu: 4 cm do strany, 8 mm kolmo k tělu
            tecna = cesta[min(i + 1, len(cesta) - 1)] - cesta[max(i - 1, 0)]
            tecna /= np.linalg.norm(tecna)
            bok = np.array([1.0, 0.0, 0.0])
            ven = np.cross(tecna, bok)
            prsteny.append([sit.bod(cesta[i] + dx * bok + dn * ven) for dx, dn in PRUREZ_POPRUHU])
        for i, (d, h) in enumerate(zip(prsteny, prsteny[1:])):
            sit.pas(d, h, 'batoh')
            osy += [(cesta[i], cesta[i + 1])] * 8
    cast = np.r_[np.zeros(64, dtype=np.int64), np.ones(len(sit.troj) - 64, dtype=np.int64)]
    return (*sit.hotova(osy), cast)


def soustava_dlane(kostra, dlan_normala):
    """Soustava dlaně pravé ruky: počátek kostra 'dlan-1', y ke konečkům prstů, x normála dlaně, z = x × y."""
    y = kostra['dlan-1'] - kostra['zapesti-1']
    y = y / np.linalg.norm(y)
    x = dlan_normala - (dlan_normala @ y) * y
    x = x / np.linalg.norm(x)
    return kostra['dlan-1'], np.stack([x, y, np.cross(x, y)])


TELEFON_POLOMERY = (0.0045, 0.06, 0.031)  # tloušťka, délka (ke konečkům prstů), šířka v metrech


def telefon(P, troj, kostra, dlan_normala):
    """Telefon v pravé dlani: pevná síť v soustavě dlaně (kost 11), 12 trojúhelníků, 24 vrcholů.

    Zadní stěna leží 2 mm pod kůží dlaně (telefon se do dlaně opře), displej (skupina displej) je stěna
    +x, tedy odvrácená od dlaně. Střed je 3 cm od středu dlaně ke konečkům prstů. Vrací (polohy, normály,
    troj, skupina) v soustavě dlaně.
    """
    pocatek, osy = soustava_dlane(kostra, dlan_normala)
    kuze = vnejsi_bod([pocatek], osy[0], [(P, troj)])[0]
    if not np.isfinite(kuze) or kuze > 0.06:
        raise ChybaKusu('Paprsek z dlaně nenašel kůži dlaně.')
    r = np.array(TELEFON_POLOMERY)
    stred = np.array([kuze + r[0] - 0.002, 0.03, 0.0])
    polohy, normaly, trojuhelniky, skupina = [], [], [], []
    for osa in range(3):
        for znamenko in (1.0, -1.0):
            n = np.zeros(3)
            n[osa] = znamenko
            u, v = np.roll(np.eye(3), -osa, axis=0)[1:] * r[[(osa + 1) % 3, (osa + 2) % 3]][:, None]
            if znamenko < 0:
                u, v = v, u
            zaklad = len(polohy)
            for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                polohy.append(stred + n * r[osa] + a * u + b * v)
                normaly.append(n)
            trojuhelniky += [(zaklad, zaklad + 1, zaklad + 2), (zaklad, zaklad + 2, zaklad + 3)]
            skupina += [SKUPINA['displej' if (osa == 0 and znamenko > 0) else 'telefon']] * 2
    return np.array(polohy), np.array(normaly), np.array(trojuhelniky, dtype=np.int64), np.array(skupina)


# ------------------------------------------------------------------- první fáze (zdroje) ---

def nacti_tela(cesta, typy):
    """{id typu: TeloTypu} z mezivýsledků kroku 3."""
    return {t.id: nacti_telo_typu(Path(cesta) / f'telo-{t.id}.npz', t) for t in typy if t.id != 'hrdina'}


def troj_dilu(topo, dil):
    """Trojúhelníky těla, jejichž převažující jemný díl je dil."""
    return topo.troj[topo.jemny_troj == JEMNE_DILY.index(dil)]


def sestav_zdroje(podklady, rozbaleno, polozky, pravidla, tela, topologie, overene, otisky):
    """První fáze: zdroje všech kusů na referenčních tělech, doplňky a telefon.

    Vrací (zdroje {jméno: Zdroj}, doplňky {jméno: {úroveň: (P, troj, skupina)}}, telefon).
    """
    zdroje = {}
    pocet = len(podklady.sit.v)
    for p in polozky.values():
        if p.druh not in DRUHY_PACK:
            continue
        pack = nacti_pack_overeny(rozbaleno, p.soubor, overene, otisky, pocet)
        for pohlavi in p.pohlavi:
            z = zdroj_z_packu(p, pohlavi, pack, podklady.rig, tela[REFERENCE[pohlavi]])
            zdroje[z.jmeno] = z
    doplnky = {}
    for p in polozky.values():
        if p.druh != 'doplnek':
            continue
        for pohlavi in p.pohlavi:
            ref = tela[REFERENCE[pohlavi]]
            topo = topologie[pohlavi, 'L0']
            if p.id == 'ksiltovka':
                vlasy = [(z.polohy, z.troj) for z in zdroje.values()
                         if z.druh == 'vlasy' and z.pohlavi == pohlavi and z.polozka in pravidla['ksiltovka_jen_s']]
                hlava = troj_dilu(topo, 'hlava')
                doplnky[jmeno_kusu(p, pohlavi)] = {u: ksiltovka(ref.L0, hlava, ref.kostra, vlasy, u) for u in UROVNE}
            elif p.id == 'batoh':
                varianty = [[(ref.L0, topo.troj), (z.polohy, z.troj)] for _, z in sorted(zdroje.items())
                            if z.druh == 'obleceni' and z.pohlavi == pohlavi
                            and doplnek_povolen('batoh', None, pravidla, z.polozka)]
                sit = batoh(varianty, ref.kostra, pohlavi)
                doplnky[jmeno_kusu(p, pohlavi)] = {u: sit for u in UROVNE}
            else:
                raise ChybaKusu(f'Doplněk {p.id} neumím postavit.')
    ref = tela[REFERENCE['muz']]
    tel = telefon(ref.L0, topologie['muz', 'L0'].troj, ref.kostra, ref.dlan_normala)
    return zdroje, doplnky, tel


# ----------------------------------------------------------------- druhá fáze (úrovně) ---

VRSTVY = ('nic', 'telo', 'obleceni', 'boty', 'vlasy', 'oci', 'doplnek', 'obalka')
VRSTVA = {jmeno: i for i, jmeno in enumerate(VRSTVY)}
DIL_DOPLNKU = {'ksiltovka': 'hlava', 'batoh': 'hrudnik'}
# Které úrovně kusu skrývají tělo pod sebou (vlasové karty L0 jsou průhledné, obálka L2 tělo nahrazuje).
# Skořápka vlasů L1 (Solidify a voxelový Remesh v Blenderu) se přitáhne na nejvýš 2 mm od karet: jinak
# přesahuje karty o 5–9 mm, zakrývá kus obličeje a krku a kšiltovka by do ní zasahovala.
SKORAPKA_ODSTUP = 0.002
# Nohavice a lem oblečení nejméně 5 mm nad botami včetně vysokých ponožek (shoes06): s 3 mm
# ponožky u silnějších typů žen místy prosvítaly džíny a legínami.
ODSTUP_OD_BOT = 0.005
NAD_LEMEM = 0.04  # kraj boty smí přes nohavici sahat až 4 cm nad nejnižší bod nohavice (zdroj: do 3,2 cm)
# Oblečení a boty L1 nejméně 3 mm nad tělem L1 (proxy741) každého typu: hrubší proxy vystupuje v bocích,
# lýtkách a kotnících z látky napasované na L0 a na L1 by tělo prosvítalo (legíny, kraťasy, boty).
# Hlouběji než 25 mm se neodsouvá (vnitřní vrstvy a záhyby, které vidět nejsou).
ODSTUP_L1 = 0.003
DOSAH_L1 = 0.025
# Látka pod rukama (kalhoty, lem saka) nejméně 2,5 mm pod rukou každého typu: starší typy mají ruce blíž
# stehnům a konečky prstů by zajely do kalhot. Látka zůstane nejméně 1 mm nad tělem. Se 2 mm zůstala ruka
# v saku elegantsuit01 na M5 3,10 mm pod látkou (pozdější odsun nad tělo ji o 0,3 mm vrátí, kontrola počítá
# vzdálenost od trojúhelníků, odsun od vrcholů); s 2,5 mm 2,71 mm (mez 3 mm). Se 3 mm (2,33 mm) by ale
# stažený lem saka casualsuit05 zajel 0,52 mm do předloktí M5 (s 2,5 mm 0,46 mm, kontrola počítá od 0,5 mm).
# Větší poloměr ani větší odstup od těla nepomáhá.
ODSTUP_RUKOU = 0.0025
POLOMER_RUKOU = 0.03
# Popruhy batohu nejméně 2 mm nad látkou každého oblečení, se kterým se batoh nosí (odsun_popruhu).
ODSTUP_POPRUHU = 0.002
MASKY = {'obleceni': ('L0', 'L1'), 'boty': ('L0', 'L1'), 'doplnek': ('L0', 'L1'), 'vlasy': ('L1',), 'oci': ()}
# Druhy, jejichž trojúhelníky se otočí lícem ven (karty vlasů jsou oboustranné, skořápky a obálky uzavřené).
OTACET = ('obleceni', 'boty', 'oci')
# Části doplňků, které se navážou skoro tuze (kvádr batohu); kšiltovka a popruhy sledují tělo.
TUHE_CASTI = {'batoh': (0,)}


@dataclass
class Uroven:
    """Jedna úroveň vázaného kusu na referenčním těle v klidové póze (vrcholy rozdělené podle UV)."""

    polohy: np.ndarray  # (V, 3)
    normaly: np.ndarray  # (V, 3)
    uv: np.ndarray  # (V, 2)
    troj: np.ndarray  # (T, 3)
    skupina: np.ndarray  # (T,)
    W53: np.ndarray  # (V, B)
    vazba: Vazba
    zdroj_troj: np.ndarray  # (V,) nejbližší trojúhelník zdroje (−1 u doplňků a obálek)
    zdroj_bary: np.ndarray  # (V, 2)
    ostrov: np.ndarray  # (T,) ostrov UV zdroje (−1 bez textury)
    skryti: np.ndarray = None  # (T těla,) bool, maska skrytých trojúhelníků těla stejné úrovně
    skryti_dv: int = 0  # z toho podle deleteVerts
    skryti_podle_dv: np.ndarray = None  # (T těla,) kandidáti podle deleteVerts (jen v paměti)
    skryti_kandidati: np.ndarray = None  # (T těla,) kandidáti masky před ověřením na typech (jen v paměti)
    skryti_vraceno: int = 0  # kandidátů vrácených ověřením na všech typech (over_masky)
    skryti_bot: np.ndarray = None  # (T bot,) u oblečení: trojúhelníky jeho bot stejné úrovně pod nohavicí
    cast: np.ndarray = None  # (T,) část doplňku
    otoceno: np.ndarray = None  # (T,) bool, trojúhelník otočený lícem ven proti Blenderu (jen v paměti)
    kuze_vlasy: np.ndarray = None  # (T těla L0,) u vlasů L0: kůže hlavy pod vlasy, kreslí se barvou vlasů


def rozdel_podle_uv(troj, uv_rohy):
    """Vrcholy pro GPU: každá dvojice (vrchol, UV) dostane vlastní vrchol, číslovaný podle prvního výskytu.

    Vrací (původní index vrcholu (V,), uv (V, 2), troj (T, 3)).
    """
    rohy = troj.reshape(-1)
    uv = np.asarray(uv_rohy, dtype=np.float64).reshape(-1, 2)
    klic = np.concatenate([rohy[:, None].astype(np.float64), uv], axis=1)
    _, prvni, inverze = np.unique(klic, axis=0, return_index=True, return_inverse=True)
    poradi = np.argsort(prvni, kind='stable')
    cislo = np.empty(len(poradi), dtype=np.int64)
    cislo[poradi] = np.arange(len(poradi))
    nove = cislo[inverze.reshape(-1)].reshape(troj.shape)
    vybrane = np.sort(prvni)
    return rohy[vybrane], uv[vybrane], nove


def interpoluj(hodnoty, troj, t, bary):
    """Hodnoty vrcholů (N, …) interpolované v bodech (trojúhelník t, barycentrické (s, u))."""
    tk = troj[t]
    s, u = bary[:, 0:1], bary[:, 1:2]
    h = hodnoty if hodnoty.ndim == 2 else hodnoty[:, None]
    vysledek = (1 - s - u) * h[tk[:, 0]] + s * h[tk[:, 1]] + u * h[tk[:, 2]]
    return vysledek if hodnoty.ndim == 2 else vysledek[:, 0]


def prvni_ostrov_vrcholu(troj, ostrov, pocet):
    """Ostrov každého vrcholu podle jeho prvního rohu."""
    vysledek = np.full(pocet, -1, dtype=np.int64)
    rohy = troj.reshape(-1)
    poradi = np.argsort(rohy, kind='stable')
    _, prvni = np.unique(rohy[poradi], return_index=True)
    vysledek[rohy[poradi][prvni]] = np.repeat(ostrov, 3)[poradi][prvni]
    return vysledek


def plochy_uv(uv_troj):
    """Znaménková plocha trojúhelníků v UV (T, 3, 2)."""
    a = uv_troj[:, 1] - uv_troj[:, 0]
    b = uv_troj[:, 2] - uv_troj[:, 0]
    return 0.5 * (a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0])


def znamenka_uv(z, polohy, troj, ostrov, otoceno=None):
    """Orientace UV, kterou má mít každý trojúhelník úrovně: orientace nejbližšího trojúhelníku zdroje
    (k těžišti) ve stejném ostrově. Ostrov může obsahovat zrcadlené karty vlasů, proto ne jedno znaménko
    na ostrov. Trojúhelník otočený lícem ven (otoceno, viz otocit_ven) má i orientaci UV opačnou."""
    teziste = polohy[troj].mean(axis=1)
    t, _, _, _ = nejblizsi_trojuhelniky(teziste, z.polohy, z.troj, skupina_bodu=ostrov, skupina_troj=z.ostrov)
    znamenko = np.sign(plochy_uv(z.uv[z.troj_uv[t]]))
    if otoceno is not None:
        znamenko = np.where(otoceno, -znamenko, znamenko)
    return np.where(znamenko == 0, 1.0, znamenko)


def prevracene_uv(uv, troj, znamenko):
    """(převrácené, degenerované): trojúhelníky s orientací UV opačnou než znamenko (viz znamenka_uv)."""
    plocha = plochy_uv(uv[troj])
    degenerovane = np.abs(plocha) <= 1e-12
    return (~degenerovane) & (plocha * znamenko < 0), degenerovane


def _troj_vrcholu(troj, pocet):
    """Trojúhelníky u každého vrcholu jako CSR (začátky (V + 1,), indexy trojúhelníků)."""
    rohy = troj.reshape(-1)
    poradi = np.argsort(rohy, kind='stable')
    zacatky = np.concatenate([[0], np.cumsum(np.bincount(rohy, minlength=pocet))])
    return zacatky, poradi // 3


def oprav_uv(uv, troj, znamenko, nahradni=(), max_kol=40):
    """Opraví převrácené a degenerované trojúhelníky UV posunem jejich vrcholů.

    Decimate interpoluje UV při slučování hran a výjimečně trojúhelník v UV převrátí. Pro každý vrchol
    takového trojúhelníku (v pořadí indexů) se zkusí náhradní UV (např. průmět na zdroj), průměr sousedů
    a body mezi nimi; vezme se první poloha s nejmenším počtem špatných trojúhelníků kolem vrcholu, jen
    když počet klesne. Celkový počet tak jen klesá. Vrací opravené UV.
    """
    uv = np.array(uv, dtype=np.float64)
    zacatky, kolem = _troj_vrcholu(troj, len(uv))
    nahradni = [np.asarray(n, dtype=np.float64) for n in nahradni]

    def hodnoceni(v, poloha):
        tt = kolem[zacatky[v]:zacatky[v + 1]]
        rohy = uv[troj[tt]]
        rohy[troj[tt] == v] = poloha
        return int((plochy_uv(rohy) * znamenko[tt] <= 1e-12).sum())

    for _ in range(max_kol):
        spatne = plochy_uv(uv[troj]) * znamenko <= 1e-12
        if not spatne.any():
            break
        zmena = False
        for v in np.unique(troj[spatne]):
            tt = kolem[zacatky[v]:zacatky[v + 1]]
            sousede = np.unique(troj[tt])
            stred = uv[sousede[sousede != v]].mean(axis=0)
            kandidati_uv = [n[v] for n in nahradni] + [stred]
            kandidati_uv += [uv[v] + f * (stred - uv[v]) for f in (0.25, 0.5, 0.75)]
            kandidati_uv += [n[v] + 0.5 * (stred - n[v]) for n in nahradni]
            for t in tt:
                jine = troj[t][troj[t] != v]
                if len(jine) != 2:
                    continue
                kandidati_uv.append(uv[jine].mean(axis=0) * 0.9 + stred * 0.1)
                # zrcadlení přes protější hranu: osamělý trojúhelník (karta vlasů) se jen málo posune
                a, b = uv[jine]
                smer = (b - a) / max(np.linalg.norm(b - a), 1e-30)
                pata = a + np.dot(uv[v] - a, smer) * smer
                kandidati_uv.append(2.0 * pata - uv[v])
            nyni = hodnoceni(v, uv[v])
            nejlepsi = min((hodnoceni(v, k), i) for i, k in enumerate(kandidati_uv))
            if nejlepsi[0] < nyni:
                uv[v] = kandidati_uv[nejlepsi[1]]
                zmena = True
        if not zmena:
            break
    return uv


def hrany_site(troj):
    """(okrajové, nevariété): počet hran s jedním a s více než dvěma trojúhelníky."""
    hrany = np.sort(np.concatenate([troj[:, [0, 1]], troj[:, [1, 2]], troj[:, [2, 0]]]), axis=1)
    _, pocty = np.unique(hrany, axis=0, return_counts=True)
    return int((pocty == 1).sum()), int((pocty > 2).sum())


def _dokonci(polohy, normaly, uv, troj, skupina, W53, zdroj_troj, zdroj_bary, ostrov, telo_ref, topo, jmena,
             jemny=None, cile=None):
    if jemny is None:
        jemny = np.argmax(vahy_jemnych_dilu(W53, jmena), axis=1)
    vazba = svaz(polohy, normaly, jemny, telo_ref.L0, topo.troj, topo.jemny_troj, cile=cile)
    return Uroven(polohy=polohy, normaly=normaly, uv=uv, troj=troj, skupina=skupina, W53=W53, vazba=vazba,
                  zdroj_troj=zdroj_troj, zdroj_bary=zdroj_bary, ostrov=ostrov)


def odsun_od(polohy, normaly, P_prekazka, troj_prekazka, odstup=ODSTUP_OD_BOT, dosah=0.03):
    """Posune body, které leží v překážce nebo blíž než odstup nad ní (do hloubky dosah), po jejich normále
    na odstup nad její povrch. Vrací (nové polohy, velikost posunu)."""
    d = znamenkova_vzdalenost(polohy, P_prekazka, troj_prekazka)
    posun = np.where((d < odstup) & (d > -dosah), odstup - d, 0.0)
    return polohy + posun[:, None] * normaly, posun


def odsun_nad_body(polohy, normaly, troj, puvodni, body, odstup=ODSTUP_OD_BOT, dosah=0.03, nad=NAD_LEMEM,
                   kol=2):
    """Zvedne kus nad body překážky, které jím prostupují mezi jeho vrcholy (lem vysoké ponožky v nohavici).

    odsun_od hlídá jen vrcholy kusu; ostrý vrchol lemu ponožky ale může látkou projít uprostřed jejího
    trojúhelníku. Pro body výš než `nad` nad nejnižším bodem kusu (lem nohavice zůstane), které leží vně
    kusu nebo méně než `odstup` pod ním (do vzdálenosti `dosah`), posune vrcholy nejbližšího trojúhelníku
    kusu po jejich normále tak, aby bod ležel `odstup` pod povrchem. Vrcholy se stejným původním vrcholem
    (`puvodni`, švy UV) dostanou stejný posun. Vrací (nové polohy, celkový posun vrcholů).
    """
    celkem = np.zeros(len(polohy))
    body = body[body[:, 1] > polohy[:, 1].min() + nad]
    if not len(body):
        return polohy, celkem
    for _ in range(kol):
        t_idx = nejblizsi_trojuhelniky(body, polohy, troj)[0]
        d = znamenkova_vzdalenost(body, polohy, troj)
        potreba = np.where((d > -odstup) & (d < dosah), d + odstup, 0.0)
        if potreba.max() <= 1e-5:
            break
        posun_p = np.zeros(puvodni.max() + 1)
        np.maximum.at(posun_p, puvodni[troj[t_idx]].ravel(), np.repeat(potreba, 3))
        posun = posun_p[puvodni]
        polohy = polohy + posun[:, None] * normaly
        celkem += posun
    return polohy, celkem


def sjednot_vazbu_svu(vazba, puvodni):
    """Vrcholy rozdělené na švech UV (stejný původní vrchol z Blenderu) dostanou vazbu prvního z nich.

    Kopie vrcholu na švu mají na referenčním těle stejnou polohu, ale každá se navázala zvlášť (jiný ostrov UV,
    jiný jemný díl, jiný trojúhelník z kandidátů svaz). Na ostatních typech a po odsunech podél normály
    trojúhelníku vazby se pak rozešly a šev se otevřel: rukáv ženského obleku měl na L1 podél paže škvíru
    až 4 cm, kterou byla vidět kůže. Se společnou vazbou leží kopie na každém typu v jednom bodě a odsuny
    (odsun_vazby, odsun_nad_telo, odsun_od_rukou) je posunou stejně. Mění vazbu na místě, vrací počet
    přenavázaných vrcholů.
    """
    puvodni = np.asarray(puvodni, dtype=np.int64)
    _, prvni, skupina = np.unique(puvodni, return_index=True, return_inverse=True)
    vzor = prvni[skupina.reshape(-1)]
    zmeneno = int((vzor != np.arange(len(puvodni))).sum())
    vazba.troj = vazba.troj[vzor]
    vazba.bary = vazba.bary[vzor]
    vazba.posun = vazba.posun[vzor]
    vazba.normala = vazba.normala[vzor]
    return zmeneno


def odsun_vazby(u, posun, telo_ref, topo0):
    """Posune vrcholy úrovně o posun (m) podél normály trojúhelníku vazby (kladný ven od těla) a přepočítá
    jejich polohy na referenčním těle. Na každém typu se vrchol posune podél normály jeho trojúhelníku."""
    u.vazba.posun[:, 2] += posun
    u.polohy, _ = umisti(u.vazba, telo_ref.L0, topo0.troj)


def odsun_od_tel_l1(u, tela_typu, telo_ref, topo0, topo1, odstup=ODSTUP_L1, dosah=DOSAH_L1, kol=3):
    """Odsune oblečení nebo boty L1 nad tělo L1 (proxy741) všech typů pohlaví. Vrací největší posun (m)."""
    celkem = np.zeros(len(u.polohy))
    for _ in range(kol):
        potreba = np.zeros(len(u.polohy))
        for telo in tela_typu:
            P, _ = umisti(u.vazba, telo.L0, topo0.troj)
            d = znamenkova_vzdalenost(P, telo.L1, topo1.troj)
            potreba = np.maximum(potreba, np.where((d < odstup) & (d > -dosah), odstup - d, 0.0))
        if potreba.max() <= 1e-5:
            break
        odsun_vazby(u, potreba, telo_ref, topo0)
        celkem += potreba
    return float(celkem.max())


def skupiny_poloh(polohy):
    """Index skupiny vrcholů se stejnou polohou (vrcholy rozdělené na švech UV) pro každý vrchol."""
    _, skupina = np.unique(np.round(polohy, 7), axis=0, return_inverse=True)
    return skupina.reshape(-1)


# Vrcholy, středy hran a těžiště trojúhelníku.
VAHY_BODU_TROJ = np.array([[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0], [0.5, 0.5, 0.0], [0.0, 0.5, 0.5],
                           [0.5, 0.0, 0.5], [1 / 3, 1 / 3, 1 / 3]])


def vahy_mrizky(n):
    """Barycentrické váhy bodů mřížky (i/n, j/n, k/n), i + j + k = n: (n + 1)(n + 2)/2 bodů."""
    return np.array([[i / n, j / n, (n - i - j) / n] for i in range(n + 1) for j in range(n + 1 - i)])


# Body těla, nad kterými se látka zvedá (odsun_nad_telo): mřížka po šestinách hran (28 bodů). Trojúhelníky
# proxy L0 mají u kolen hrany přes 10 cm a hřeben těla mezi vrcholy a středy hran prostrčil údolí látky.
VAHY_ODSUNU = vahy_mrizky(6)
# Látka nejméně 1 mm nad skrytým tělem každého typu (jako odsun_od_rukou). Větší odstup by odsouval i látku,
# kterou tělo neprostupuje, a pod lemy by vznikaly škvíry, kterými je kůže vidět (víc vráceného těla).
ODSTUP_NAD_TELEM = 0.001
# Látka se na L0 odsune nejvýš o 20 mm: paže silného typu M5 prostupuje rukávem v podpaží až o 15 mm. Na L1 stačí
# 6 mm (zářez kůže L1 skrz legíny na boku zmizí); větší odsun hrubé látky L1 vystrkuje obrys nad L0
# (neshoda úrovní) a pod lemy otvírá škvíry, kterými je vidět víc těla.
MAX_NAD_TELEM = {'L0': 0.02, 'L1': 0.006}
# Volná halenka female_elegantsuit01 se na L1 smí odsunout jako na L0: tělo silných typů jí v podpaží prostupovalo
# o víc než 6 mm (tmavé tečky na L1, krok 10). Neshoda úrovní halenky se tím nezmění; u přiléhavých legín
# (female_casualsuit01, female_sportsuit01) by stejný strop vystrčil obrys L1 nad L0 (neshoda až 3,15 %).
MAX_NAD_TELEM_KUSU = {'female_elegantsuit01': {'L1': 0.02}}
MAX_NAD_TELEM_BOT = 0.012  # větší odsun bot otvírá škvíru u kotníku a vrací do kreslení víc těla
KOL_NAD_TELEM = 4
# U bot se neberou body s normálou těla dolů: chodidlo a spodek boků nohy leží v podrážce a zvenku nejsou
# vidět; jejich odsun jen rozšiřoval obrys bot L0 proti L1 (neshoda úrovní).
CHODIDLO_DOLU = 0.0


def se_sousedy(troj, maska, kol=1):
    """Maska trojúhelníků rozšířená o trojúhelníky, které s ní sdílejí vrchol (kol krát)."""
    maska = np.asarray(maska, dtype=bool).copy()
    if not maska.any():
        return maska
    for _ in range(kol):
        vrcholy = np.zeros(int(troj.max()) + 1, dtype=bool)
        vrcholy[troj[maska].ravel()] = True
        maska |= vrcholy[troj].any(axis=1)
    return maska


def odsun_nad_telo(u, kandidati, tela_typu, telo_ref, topo0, troj_tela, uroven, odstup=ODSTUP_NAD_TELEM,
                   dosah=PRUNIK_HLOUBKA, strop=None, dolu=None, kol=KOL_NAD_TELEM, jen_lic=False):
    """Odsune látku z kandidátů masky těla na všech typech pohlaví, aby jí tělo nikde neprostupovalo.

    Kandidáti (trojúhelníky těla úrovně, které kus na referenčním těle zakrývá) mají na jiném typu vrchol
    nebo hranu nad látkou (kolena v legínách, boky, podpaží). Ověření masky by takový trojúhelník vrátilo
    do kreslení a jeho prostrčená část by byla vidět skrz látku. Z bodu `odstup` nad každým bodem
    VAHY_ODSUNU kandidáta se vrhne paprsek proti normále těla n; když do `odstup` + `dosah` narazí na látku
    (z kterékoli strany, normála m), látka leží níž než `odstup` nad bodem a chybí jí výška
    h = odstup·(1 − c) + t·c kolmo k látce, c = |n·m|. Vrcholy zasaženého trojúhelníku se posunou o h ve směru
    n (posun vazby ve vlastní soustavě trojúhelníku typu). Směr bere normálu těla, ne normálu vazby: látka
    pod paží navázaná na trup by se po normále trupu zanořila do paže ještě víc. Každý vrchol (a vrcholy se
    stejnou polohou) dostane posun s největším h přes body a typy, celkem nejvýš `strop` (výchozí
    MAX_NAD_TELEM úrovně). Bod za lemem
    rukávu nebo nohavice látku pod sebou nemá a nic neposune. Body s normálou těla y < `dolu` se neberou.
    S `jen_lic` (boty) se počítá jen zásah líce: oboustranný paprsek z prstů v otvoru boty trefil
    podrážku zevnitř a odsun ji zvedal do chodidla.
    Vrací největší posun (m).
    """
    if kandidati is None or not kandidati.any():
        return 0.0
    if strop is None:
        strop = MAX_NAD_TELEM[uroven]
    tt = troj_tela[kandidati]
    skupina = skupiny_poloh(u.polohy)
    # uzavřené boty jen zvenku: paprsek, který zasáhne rub (podrážku zevnitř), vychází z bodu uvnitř boty
    strany = np.zeros(len(u.troj), dtype=bool) if jen_lic else None
    celkem = np.zeros(len(u.polohy))
    for _ in range(kol):
        nej_h = np.zeros(skupina.max() + 1)
        nej_posun = np.zeros((skupina.max() + 1, 3))
        for telo in tela_typu:
            P_t = telo.L0 if uroven == 'L0' else telo.L1
            N_t = normaly_vrcholu(P_t, troj_tela)
            body = np.einsum('sk,tkd->tsd', VAHY_ODSUNU, P_t[tt]).reshape(-1, 3)
            n = np.einsum('sk,tkd->tsd', VAHY_ODSUNU, N_t[tt]).reshape(-1, 3)
            n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-300)
            if dolu is not None:
                body, n = body[n[:, 1] >= dolu], n[n[:, 1] >= dolu]
            P, _ = umisti(u.vazba, telo.L0, topo0.troj)
            t, i = vrhni_paprsky(body + odstup * n, -n, P[u.troj[:, 0]], P[u.troj[:, 1]], P[u.troj[:, 2]],
                                 oboustranne=strany, davka=64)
            ber = np.nonzero(np.isfinite(t) & (t < odstup + dosah))[0]
            if not len(ber):
                continue
            c = np.abs((n[ber] * ramec(P, u.troj[i[ber]])[5]).sum(axis=1))
            h = odstup * (1.0 - c) + t[ber] * c
            # řádky (vrchol látky, h, směr n v soustavě trojúhelníku vazby vrcholu na tomto typu)
            v = u.troj[i[ber]].ravel()
            h3, n3 = np.repeat(h, 3), np.repeat(n[ber], 3, axis=0)
            _, _, _, tv, bv, nv = ramec(telo.L0, topo0.troj[u.vazba.troj[v]])
            mistni = np.stack([(n3 * tv).sum(axis=1), (n3 * bv).sum(axis=1), (n3 * nv).sum(axis=1)], axis=1)
            g = skupina[v]
            poradi = np.lexsort((h3, g))
            posledni = poradi[np.r_[np.nonzero(g[poradi][1:] != g[poradi][:-1])[0], len(poradi) - 1]]
            lepsi = h3[posledni] > nej_h[g[posledni]]
            nej_h[g[posledni[lepsi]]] = h3[posledni[lepsi]]
            nej_posun[g[posledni[lepsi]]] = h3[posledni[lepsi], None] * mistni[posledni[lepsi]]
        h = np.minimum(nej_h[skupina], strop - celkem)
        if h.max() <= 1e-5:
            break
        posun = nej_posun[skupina] * (h / np.maximum(nej_h[skupina], 1e-300))[:, None]
        u.vazba.posun = u.vazba.posun + posun
        u.polohy, _ = umisti(u.vazba, telo_ref.L0, topo0.troj)
        celkem += h
    return float(celkem.max())


def body_rukou(telo, topo0, jmena):
    """Vrcholy těla L0 typu na rukou: díl předloktí pod zápěstím."""
    dily = np.argmax(vahy_jemnych_dilu(topo0.W53, jmena), axis=1)
    ruka = np.isin(dily, [JEMNE_DILY.index('predlokti1'), JEMNE_DILY.index('predlokti-1')])
    return ruka & (telo.L0[:, 1] < max(telo.kostra['zapesti1'][1], telo.kostra['zapesti-1'][1]))


def odsun_od_rukou(u, tela_typu, telo_ref, topo0, jmena, odstup=ODSTUP_RUKOU, polomer=POLOMER_RUKOU,
                   dosah=0.04, kol=3, davka=256):
    """Stáhne látku pod rukama k tělu, aby ruce žádného typu nebyly uvnitř kalhot nebo lemu saka.

    Látka jsou vrcholy navázané na trojúhelníky trupu a nohou (rukávy ne). Pro vrchol látky c s normálou
    trojúhelníku vazby n se hledají vrcholy ruky h do vzdálenosti polomer od přímky c + s·n, které leží pod
    látkou nebo méně než odstup nad ní (−dosah < s = (h − c)·n < odstup). Vrchol se stáhne o odstup − s
    na nejhorším typu, ale látka zůstane nejméně 1 mm nad trupem a nohama L0 každého typu (bez paží: látka
    uvnitř ruky by jinak měla zápornou vzdálenost a nesměla by se hnout). Vrací největší stažení (m).
    """
    paze = [JEMNE_DILY.index(d) for d in ('paze1', 'paze-1', 'predlokti1', 'predlokti-1')]
    idx = np.nonzero(~np.isin(topo0.jemny_troj[u.vazba.troj], paze))[0]
    troj_trupu = topo0.troj[~np.isin(topo0.jemny_troj, paze)]
    celkem = np.zeros(len(u.polohy))
    for _ in range(kol):
        potreba = np.zeros(len(u.polohy))
        dovoleno = np.full(len(u.polohy), np.inf)
        for telo in tela_typu:
            H = telo.L0[body_rukou(telo, topo0, jmena)]
            P, _ = umisti(u.vazba, telo.L0, topo0.troj)
            n = ramec(telo.L0, topo0.troj)[5][u.vazba.troj]
            for z in range(0, len(idx), davka):
                i = idx[z:z + davka]
                d = H[None, :, :] - P[i][:, None, :]
                s = (d * n[i][:, None, :]).sum(axis=2)
                bok = np.linalg.norm(d - s[..., None] * n[i][:, None, :], axis=2)
                pod = (bok < polomer) & (s < odstup) & (s > -dosah)
                potreba[i] = np.maximum(potreba[i], np.where(pod, odstup - s, 0.0).max(axis=1, initial=0.0))
            nad_telem = znamenkova_vzdalenost(P, telo.L0, troj_trupu)
            dovoleno = np.minimum(dovoleno, np.maximum(nad_telem - 0.001, 0.0))
        potreba = np.minimum(potreba, dovoleno)
        if potreba.max() <= 1e-5:
            break
        odsun_vazby(u, -potreba, telo_ref, topo0)
        celkem += potreba
    return float(celkem.max())


def uroven_kusu(z, polozka, uroven, bpy_pole, telo_ref, topo, jmena, presne=None, prekazka=None, tela_typu=None,
                topo1=None):
    """Úroveň kusu z výsledku Blenderu: rozdělení podle UV, mapování na zdroj, váhy, skupiny a vazba.

    Souřadnice UV zůstanou z interpolace Blenderu (průmět na nejbližší bod zdroje převrací trojúhelníky
    v UV řádově častěji); několik převrácených opraví oprav_uv. Trojúhelníky oblečení, bot a očí se nejdřív
    otočí lícem ven (otocit_ven, příznak u.otoceno). presne = [(P_typu, přesné polohy zdroje na typu)]
    pro výběr trojúhelníku vazby (svaz). prekazka = (P, troj) bot stejné úrovně, se kterými se oblečení nosí:
    nohavice se od nich odsunou (odsun_od a odsun_nad_body), aby jimi neprosvítaly vysoké ponožky.
    tela_typu (těla typů pohlaví) a topo1 (topologie L1) zapnou u oblečení a bot odsun od těla L1
    (odsun_od_tel_l1) a u oblečení odsun od rukou na L0 (odsun_od_rukou).

    Skořápka vlasů (L1 a L2) nemá texturu: UV z nejbližších bodů karet přeskakovaly mezi ostrovy a vzorkovaly
    průhledné mezery mezi prameny. Barvu dá paleta jako obálce L2 (ostrov −1, UV 0).
    """
    P = bpy_pole[f'{uroven}_polohy']
    troj = bpy_pole[f'{uroven}_troj'].astype(np.int64)
    if f'{uroven}_uv' in bpy_pole:
        ostrov = bpy_pole[f'{uroven}_ostrov'].astype(np.int64)
        uv_rohy = np.asarray(bpy_pole[f'{uroven}_uv'], dtype=np.float64).reshape(len(troj), 3, 2)
        otocit = otocit_ven(P, troj, telo_ref.L0, topo.troj) if z.druh in OTACET else np.zeros(len(troj), bool)
        troj = np.where(otocit[:, None], troj[:, ::-1], troj)
        uv_rohy = np.where(otocit[:, None, None], uv_rohy[:, ::-1], uv_rohy)
        N = normaly_vrcholu(P, troj)
        puvodni, uv, troj_g = rozdel_podle_uv(troj, uv_rohy)
        polohy, normaly = P[puvodni], N[puvodni]
        ostrov_v = prvni_ostrov_vrcholu(troj_g, ostrov, len(polohy))
        t, s, w, _ = nejblizsi_trojuhelniky(polohy, z.polohy, z.troj, skupina_bodu=ostrov_v, skupina_troj=z.ostrov)
        prumet = interpoluj(z.uv, z.troj_uv, t, np.stack([s, w], axis=1))
        uv = oprav_uv(uv, troj_g, znamenka_uv(z, polohy, troj_g, ostrov, otocit), [prumet])
        skupiny = np.array([SKUPINA[g] for g, _ in polozka.ostrovy], dtype=np.int64)
        skupina = skupiny[ostrov]
    else:
        # skořápka vlasů: jedna skupina bez textury; na L1 se přitáhne ke kartám
        troj_g = troj
        puvodni = np.arange(len(P))
        t, s, w, d = nejblizsi_trojuhelniky(P, z.polohy, z.troj)
        bary = np.stack([s, w], axis=1)
        if uroven == 'L1':
            q = interpoluj(z.polohy, z.troj, t, bary)
            P = q + (P - q) * np.minimum(1.0, SKORAPKA_ODSTUP / np.maximum(d, 1e-12))[:, None]
        polohy, normaly = P, normaly_vrcholu(P, troj)
        uv = np.zeros((len(polohy), 2))
        ostrov = np.full(len(troj_g), -1, dtype=np.int64)
        skupina = np.full(len(troj_g), SKUPINA['vlasy'], dtype=np.int64)
        otocit = None
    bary = np.stack([s, w], axis=1)
    if prekazka is not None:
        polohy, _ = odsun_od(polohy, normaly, *prekazka)
        polohy, _ = odsun_nad_body(polohy, normaly, troj_g, puvodni, prekazka[0])
    W53 = interpoluj(z.W53, z.troj, t, bary)
    cile = None
    if presne is not None:
        posun = polohy - interpoluj(z.polohy, z.troj, t, bary)
        cile = [(P_typu, interpoluj(X, z.troj, t, bary) + posun) for P_typu, X in presne]
    u = _dokonci(polohy, normaly, uv, troj_g, skupina, W53, t, bary, ostrov, telo_ref, topo, jmena, cile=cile)
    sjednot_vazbu_svu(u.vazba, puvodni)
    u.otoceno = otocit
    if tela_typu and uroven == 'L1' and topo1 is not None and z.druh in ('obleceni', 'boty'):
        odsun_od_tel_l1(u, tela_typu, telo_ref, topo, topo1)
    if tela_typu and uroven == 'L0' and z.druh == 'obleceni':
        odsun_od_rukou(u, tela_typu, telo_ref, topo, jmena)
    return u


def doorientuj(u, telo_ref, topo0):
    """Otočí lícem ven trojúhelníky, které po odsunech (od rukou, nad tělo, od bot) míří rubem ven.

    uroven_kusu otáčí podle geometrie z Blenderu; odsun o několik milimetrů ale vytlačí třeba vnitřní lem
    manžety casualsuit03 nad vnější vrstvu a z rozparku rukávu je pak vidět rub. Hlasuje se znovu nad
    konečnými polohami (otocit_ven) a příznak u.otoceno se upraví, aby kontrola UV čekala opačnou
    orientaci. Vrací počet otočených trojúhelníků.
    """
    otocit = otocit_ven(u.polohy, u.troj, telo_ref.L0, topo0.troj)
    u.troj = np.where(otocit[:, None], u.troj[:, ::-1], u.troj)
    u.otoceno = otocit if u.otoceno is None else u.otoceno ^ otocit
    return int(otocit.sum())


def tuhe_prilozeni(X, Y):
    """Body X po nejlepším tuhém přiložení (otočení a posun, Kabschův postup) na body Y."""
    cx, cy = X.mean(axis=0), Y.mean(axis=0)
    U, _, Vt = np.linalg.svd((X - cx).T @ (Y - cy))
    znamenko = np.sign(np.linalg.det(Vt.T @ U.T))
    R = Vt.T @ np.diag([1.0, 1.0, znamenko]) @ U.T
    return (X - cx) @ R.T + cy


def uroven_doplnku(jmeno, P, troj, skupina, cast, telo_ref, topo, rig_jmena, tela_typu=None):
    """Doplněk: celý patří jednomu dílu (kšiltovka hlavě, batoh hrudníku), bez textury.

    Tuhé části (TUHE_CASTI, kvádr batohu) se s tela_typu navážou znovu: cílem na každém typu je kvádr tuze
    přiložený na polohu z prvního navázání (svaz s cile). Batoh tak sleduje záda, ale nedeformuje se
    do klínu (každý vrchol by jinak sledoval jiný trojúhelník zad).
    """
    dil = DIL_DOPLNKU[jmeno.split('-')[0]]
    W53 = np.zeros((len(P), len(rig_jmena)))
    kost = {'hlava': 'head', 'hrudnik': 'spine_03'}[dil]
    W53[:, rig_jmena.index(kost)] = 1.0
    jemny = np.full(len(P), JEMNE_DILY.index(dil), dtype=np.int64)
    u = _dokonci(P, normaly_vrcholu(P, troj), np.zeros((len(P), 2)), troj, skupina, W53,
                 np.full(len(P), -1, dtype=np.int64), np.zeros((len(P), 2)), np.full(len(troj), -1, dtype=np.int64),
                 telo_ref, topo, rig_jmena, jemny=jemny)
    u.cast = cast
    for c in TUHE_CASTI.get(jmeno.split('-')[0], ()) if tela_typu else ():
        v = np.unique(troj[cast == c])
        cile = [(telo.L0, tuhe_prilozeni(P[v], umisti(u.vazba, telo.L0, topo.troj)[0][v])) for telo in tela_typu]
        tuha = svaz(P[v], u.normaly[v], jemny[v], telo_ref.L0, topo.troj, topo.jemny_troj, cile=cile)
        u.vazba.troj[v], u.vazba.bary[v] = tuha.troj, tuha.bary
        u.vazba.posun[v], u.vazba.normala[v] = tuha.posun, tuha.normala
    return u


# Body trojúhelníku obálky pro hlasování o skupině: VAHY_BODU_TROJ a tři body mezi těžištěm a vrcholy.
VAHY_HLASU_OBALKY = np.vstack([VAHY_BODU_TROJ, [[2 / 3, 1 / 6, 1 / 6], [1 / 6, 2 / 3, 1 / 6], [1 / 6, 1 / 6, 2 / 3]]])


def skupina_obalky(P, troj, P_z, troj_z, skupina_z, vahy=VAHY_HLASU_OBALKY):
    """Skupina trojúhelníků obálky L2 hlasováním bodů `vahy`: každý bod dá hlas skupině nejbližšího
    trojúhelníku zdrojů, hlas kůže platí napůl. Vyhraje skupina s nejvíc hlasy. Dlouhý trojúhelník u okraje
    látky (pas, lem trička) dostane látku, i když na kůži leží jeho těžiště a většina bodů: hrubá obálka
    stojí u pasu i 5 cm od těla a nejbližší zdroj je tam nejistý. Klíny kůže na látce byly vidět i ze 40 m,
    o kousek delší látka na hrubé obálce nevadí."""
    body = np.einsum('sk,tkd->tsd', vahy, P[troj]).reshape(-1, 3)
    t_g, _, _, _ = nejblizsi_trojuhelniky(body, P_z, troj_z)
    hlasy = np.zeros((len(troj), len(SKUPINY)))
    np.add.at(hlasy, (np.repeat(np.arange(len(troj)), len(vahy)), skupina_z[t_g]), 1.0)
    hlasy[:, SKUPINA['kuze']] *= 0.5
    return np.argmax(hlasy, axis=1).astype(np.int64)


def uroven_obalky(bpy_pole, telo_ref, topo, zdroje_a, jmena):
    """Obálka L2: váhy a skupiny z nejbližšího zdroje v A-póze, přepózování a vazba.

    zdroje_a: [(P_a, troj, W53, skupina trojúhelníků)] (tělo, oblečení, boty) v A-póze. Skupinu trojúhelníku
    určí skupina_obalky.
    """
    P_a = bpy_pole['L2_polohy']
    troj = bpy_pole['L2_troj'].astype(np.int64)
    posuny = np.cumsum([0] + [len(p) for p, _, _, _ in zdroje_a[:-1]])
    P_z = np.concatenate([p for p, _, _, _ in zdroje_a])
    troj_z = np.concatenate([t + o for (_, t, _, _), o in zip(zdroje_a, posuny)])
    W_z = np.concatenate([w for _, _, w, _ in zdroje_a])
    skupina_z = np.concatenate([g for _, _, _, g in zdroje_a])
    t, s, u, _ = nejblizsi_trojuhelniky(P_a, P_z, troj_z)
    bary = np.stack([s, u], axis=1)
    W53 = interpoluj(W_z, troj_z, t, bary)
    polohy = telo_ref.klid(P_a, W53)
    return _dokonci(polohy, normaly_vrcholu(polohy, troj), np.zeros((len(polohy), 2)), troj,
                    skupina_obalky(P_a, troj, P_z, troj_z, skupina_z), W53,
                    np.full(len(polohy), -1, dtype=np.int64), np.zeros((len(polohy), 2)),
                    np.full(len(troj), -1, dtype=np.int64), telo_ref, topo, jmena)


DOSAH_VLASU = 0.04  # skořápka vlasů L1 nejvýš 4 cm nad kůží hlavy


def kuze_pod_vlasy(P_telo, troj_telo, jemny_troj, P_skorapka, troj_skorapka, oci_y, dosah=DOSAH_VLASU):
    """Trojúhelníky kůže hlavy pod vlasy: paprsek z těžiště podél normály trefí skořápku vlasů L1 do `dosah`.

    Karty vlasů L0 jsou průhledné a mezi prameny (třeba na temeni short03) prosvítá růžová kůže. Skořápka L1
    mezery nemá, proto určí kůži, která se kreslí barvou vlasů (maska kůže). Obličej pod úrovní 2 cm nad očima
    (`oci_y`) se nepočítá, pokud nemíří dozadu: vlasy visící vedle tváře by ji jinak obarvily.
    Vrací pole bool (T těla,).
    """
    a, e1, e2, _, _, n = ramec(P_telo, troj_telo)
    teziste = a + (e1 + e2) / 3.0
    hlava = (np.asarray(jemny_troj) == JEMNE_DILY.index('hlava')) & ((teziste[:, 1] > oci_y + 0.02) | (n[:, 2] < -0.3))
    maska = np.zeros(len(troj_telo), dtype=bool)
    idx = np.nonzero(hlava)[0]
    if not len(idx) or not len(troj_skorapka):
        return maska
    pocatky = teziste[idx] + 0.001 * n[idx]
    S = P_skorapka[troj_skorapka]
    t, _ = vrhni_paprsky(pocatky, n[idx], S[:, 0], S[:, 1], S[:, 2])
    maska[idx] = np.isfinite(t) & (t < dosah)
    return maska


def masky_urovne(u, druh, uroven, skryte_hm08, telo_ref, topologie, pohlavi):
    """Doplní kandidáty masky skrytých trojúhelníků těla stejné úrovně (jen kusy, které tělo zakrývají).

    Kandidáty z referenčního těla potom ověří over_masky na všech typech pohlaví.
    """
    if uroven not in MASKY.get(druh, ()):
        return
    topo = topologie[pohlavi, uroven]
    P_telo = telo_ref.L0 if uroven == 'L0' else telo_ref.L1
    maska, dv, _ = maska_skryti(topo.proxy, skryte_hm08, P_telo, topo.troj, u.polohy, u.troj)
    u.skryti, u.skryti_dv, u.skryti_podle_dv, u.skryti_kandidati = maska, int(dv.sum()), dv, maska.copy()


def kvantizovane_vahy(W53, jmena):
    W11 = tela_mh.vahy_dilu(W53, jmena)
    kosti, vahy = tela_mh.kvantizuj_vahy(W11)
    return kosti, vahy, np.argmax(W11, axis=1).astype(np.uint8)


def pole_kusu(urovne, jmena, meta):
    """Pole souboru kus-<jméno>.npz: pro každou úroveň geometrie, váhy, skupiny, vazba a masky (tělo,
    u oblečení i jeho boty)."""
    pole = {k: np.array(v) for k, v in meta.items()}
    for uroven, u in sorted(urovne.items()):
        p = f'{uroven}_'
        kosti, vahy, dil = kvantizovane_vahy(u.W53, jmena)
        pole.update({f'{p}polohy': u.polohy, f'{p}normaly': u.normaly, f'{p}uv': u.uv,
                     f'{p}troj': u.troj.astype(np.int32), f'{p}skupina': u.skupina.astype(np.uint8),
                     f'{p}kosti': kosti, f'{p}vahy': vahy, f'{p}dil': dil,
                     f'{p}zdroj_troj': u.zdroj_troj.astype(np.int32), f'{p}zdroj_bary': u.zdroj_bary,
                     f'{p}ostrov': u.ostrov.astype(np.int32)})
        pole.update(vazba_do_npz(u.vazba, p))
        if u.skryti is not None:
            pole[f'{p}skryti'] = bitova_maska(u.skryti)
            pole[f'{p}skryti_pocet'] = np.array(len(u.skryti), dtype=np.int64)
        if u.skryti_bot is not None:
            pole[f'{p}skryti_bot'] = bitova_maska(u.skryti_bot)
            pole[f'{p}skryti_bot_pocet'] = np.array(len(u.skryti_bot), dtype=np.int64)
        if u.cast is not None:
            pole[f'{p}cast'] = u.cast.astype(np.uint8)
        if u.kuze_vlasy is not None:
            pole[f'{p}kuze_vlasy'] = bitova_maska(u.kuze_vlasy)
            pole[f'{p}kuze_vlasy_pocet'] = np.array(len(u.kuze_vlasy), dtype=np.int64)
    return pole


def kus_z_npz(d):
    """{úroveň: Uroven} z kus-<jméno>.npz (váhy W53 se nečtou, jen vazba, geometrie a masky)."""
    urovne = {}
    for uroven in UROVNE:
        p = f'{uroven}_'
        if f'{p}troj' not in d:
            continue
        skryti = skryti_bot = kuze_vlasy = None
        if f'{p}kuze_vlasy' in d:
            kuze_vlasy = z_bitove_masky(d[f'{p}kuze_vlasy'], int(d[f'{p}kuze_vlasy_pocet']))
        if f'{p}skryti' in d:
            skryti = z_bitove_masky(d[f'{p}skryti'], int(d[f'{p}skryti_pocet']))
        if f'{p}skryti_bot' in d:
            skryti_bot = z_bitove_masky(d[f'{p}skryti_bot'], int(d[f'{p}skryti_bot_pocet']))
        urovne[uroven] = Uroven(polohy=d[f'{p}polohy'], normaly=d[f'{p}normaly'], uv=d[f'{p}uv'],
                                troj=d[f'{p}troj'].astype(np.int64), skupina=d[f'{p}skupina'].astype(np.int64),
                                W53=None, vazba=vazba_z_npz(d, p), zdroj_troj=d[f'{p}zdroj_troj'].astype(np.int64),
                                zdroj_bary=d[f'{p}zdroj_bary'], ostrov=d[f'{p}ostrov'].astype(np.int64),
                                skryti=skryti, skryti_bot=skryti_bot, cast=d.get(f'{p}cast'), kuze_vlasy=kuze_vlasy)
    return urovne


# --------------------------------------------------------------- skládání a kontroly ---

@dataclass(frozen=True)
class Podoba:
    """Složení chodce pro kontroly: typ a jména vázaných kusů."""

    typ: str
    pohlavi: str
    obleceni: str
    boty: str
    vlasy: str
    oci: str
    doplnek: str = ''  # jméno vázaného doplňku nebo ''


def kusy_podoby(p):
    return [k for k in (p.obleceni, p.boty, p.vlasy, p.oci, p.doplnek) if k]


def podoby_pro_kontrolu(typy, polozky, pravidla, na_typ=2):
    """Deterministický výběr podob: každý typ na_typ×, oblečení, účesy a doplňky se střídají dokola."""
    podoby = []
    for pohlavi in POHLAVI:
        obleceni = [p for p in polozky.values() if p.druh == 'obleceni' and pohlavi in p.pohlavi]
        vlasy = [p for p in polozky.values() if p.druh == 'vlasy' and pohlavi in p.pohlavi]
        doplnky = [None] + [p for p in polozky.values() if p.druh == 'doplnek' and pohlavi in p.pohlavi]
        oci = next(p for p in polozky.values() if p.druh == 'oci' and pohlavi in p.pohlavi)
        i = 0
        for typ in [t for t in typy if t.pohlavi == pohlavi and t.id != 'hrdina']:
            for _ in range(na_typ):
                o = obleceni[i % len(obleceni)]
                v = vlasy[(i + i // len(obleceni)) % len(vlasy)]  # po každém kole oblečení jiné účesy
                d = doplnky[i % len(doplnky)]
                if d is not None and not doplnek_povolen(d.id, v.id, pravidla, o.id):
                    d = None
                podoby.append(Podoba(typ=typ.id, pohlavi=pohlavi, obleceni=jmeno_kusu(o, pohlavi),
                                     boty=jmeno_kusu(polozky[o.boty], pohlavi), vlasy=jmeno_kusu(v, pohlavi),
                                     oci=jmeno_kusu(oci, pohlavi), doplnek=jmeno_kusu(d, pohlavi) if d else ''))
                i += 1
    return podoby


def vsechny_podoby(polozky, pravidla):
    """Všechny povolené kombinace oblečení × účes × doplněk podle pohlaví (bez typu)."""
    vysledek = []
    for pohlavi in POHLAVI:
        oci = next(p for p in polozky.values() if p.druh == 'oci' and pohlavi in p.pohlavi)
        for o in [p for p in polozky.values() if p.druh == 'obleceni' and pohlavi in p.pohlavi]:
            for v in [p for p in polozky.values() if p.druh == 'vlasy' and pohlavi in p.pohlavi]:
                for d in [None] + [p for p in polozky.values() if p.druh == 'doplnek' and pohlavi in p.pohlavi]:
                    if d is not None and not doplnek_povolen(d.id, v.id, pravidla, o.id):
                        continue
                    vysledek.append(Podoba(typ='', pohlavi=pohlavi, obleceni=jmeno_kusu(o, pohlavi),
                                           boty=jmeno_kusu(polozky[o.boty], pohlavi),
                                           vlasy=jmeno_kusu(v, pohlavi), oci=jmeno_kusu(oci, pohlavi),
                                           doplnek=jmeno_kusu(d, pohlavi) if d else ''))
    return vysledek


def skryte_telo(podoba, uroven, kusy, pocet):
    """Sjednocení masek skrytí všech kusů podoby na úrovni L0 nebo L1."""
    skryte = np.zeros(pocet, dtype=bool)
    for k in kusy_podoby(podoba):
        u = kusy[k].get(uroven)
        if u is not None and u.skryti is not None:
            skryte |= u.skryti
    return skryte


def skryte_boty(podoba, uroven, kusy):
    """Maska trojúhelníků bot podoby, které zakrývá její oblečení (pole bool, bez masky samé False)."""
    pocet = len(kusy[podoba.boty][uroven].troj)
    u = kusy[podoba.obleceni].get(uroven)
    maska = getattr(u, 'skryti_bot', None)  # kus bez masky bot (i sestavený mimo sestav_urovne)
    if maska is None:
        return np.zeros(pocet, dtype=bool)
    return maska


def pocty_podoby(podoba, kusy, topologie):
    """Trojúhelníky složené podoby po úrovních včetně telefonu: {úroveň: (celkem, viditelné tělo)}."""
    vysledek = {}
    for uroven in ('L0', 'L1'):
        troj = topologie[podoba.pohlavi, uroven].troj
        telo = int((~skryte_telo(podoba, uroven, kusy, len(troj))).sum())
        celkem = (telo + sum(len(kusy[k][uroven].troj) for k in kusy_podoby(podoba)) + TELEFON_TROJUHELNIKU
                  - int(skryte_boty(podoba, uroven, kusy).sum()))
        vysledek[uroven] = (celkem, telo)
    l2 = [f'obalka-{podoba.obleceni}', podoba.vlasy] + ([podoba.doplnek] if podoba.doplnek else [])
    vysledek['L2'] = (sum(len(kusy[k]['L2'].troj) for k in l2) + TELEFON_TROJUHELNIKU, 0)
    return vysledek


def vrstva_kusu(jmeno, druhy):
    return VRSTVA[druhy[jmeno]]


def sloz(podoba, uroven, telo, topologie, kusy, druhy, masky=True):
    """Složená postava pro paprskový test: [(P, troj, vrstva, oboustranné)].

    Jako materiál ve hře: tělo je jednostranné, kusy na L0 oboustranné (oblečení je jedna vrstva látky
    a karty vlasů), na L1 a L2 vše jednostranné. S masky=False celé tělo a celé boty (pro metriku děr).
    """
    topo0 = topologie[podoba.pohlavi, 'L0']
    casti = []
    if uroven == 'L2':
        jmena = [f'obalka-{podoba.obleceni}', podoba.vlasy] + ([podoba.doplnek] if podoba.doplnek else [])
    else:
        topo = topologie[podoba.pohlavi, uroven]
        P_telo = telo.L0 if uroven == 'L0' else telo.L1
        skryte = skryte_telo(podoba, uroven, kusy, len(topo.troj)) if masky else np.zeros(len(topo.troj), bool)
        casti.append((P_telo, topo.troj[~skryte], VRSTVA['telo'], False))
        jmena = kusy_podoby(podoba)
    for k in jmena:
        u = kusy[k][uroven]
        P, _ = umisti(u.vazba, telo.L0, topo0.troj)
        troj = u.troj
        if masky and k == podoba.boty and uroven != 'L2':
            troj = troj[~skryte_boty(podoba, uroven, kusy)]
        casti.append((P, troj, vrstva_kusu(k, druhy), uroven == 'L0'))
    return casti


def obraz_paprsku(casti, pocatky, smery, vzdalenost=False, zasahy=False):
    """Vrstva prvního zásahu každého paprsku (0 = nic); s vzdalenost=True i vzdálenost zásahu (∞ = nic),
    se zasahy=True navíc index části a trojúhelníku v ní (−1 bez zásahu)."""
    A = np.concatenate([P[t[:, 0]] for P, t, _, _ in casti])
    B = np.concatenate([P[t[:, 1]] for P, t, _, _ in casti])
    C = np.concatenate([P[t[:, 2]] for P, t, _, _ in casti])
    vrstva = np.concatenate([np.full(len(t), v) for _, t, v, _ in casti])
    obe = np.concatenate([np.full(len(t), o) for _, t, _, o in casti])
    t, idx = vrhni_paprsky(pocatky, smery, A, B, C, oboustranne=obe)
    obraz = np.where(idx >= 0, vrstva[np.maximum(idx, 0)], 0)
    if not zasahy:
        return (obraz, t) if vzdalenost else obraz
    zacatky = np.cumsum([0] + [len(c[1]) for c in casti])
    cast = np.where(idx >= 0, np.searchsorted(zacatky, idx, side='right') - 1, -1)
    troj = np.where(idx >= 0, idx - zacatky[np.maximum(cast, 0)], -1)
    return obraz, t, cast, troj


VNEJSI = (VRSTVA['obleceni'], VRSTVA['boty'], VRSTVA['vlasy'], VRSTVA['doplnek'])
OBRYS_TELA = 0.01  # tělo o 1 cm blíž než zásah druhé úrovně: rozdíl obrysu proxy, ne kusu


# Tělo v látce (telo_v_latce): pravoúhlé průměty ze 16 vodorovných a 8 šikmých směrů shora, pixel 2 mm, okolí
# 5 × 5 pixelů (1 cm), z něhož aspoň 75 % zabírá látka.
SMERY_V_LATCE = np.array([[-math.sin(a) * math.cos(s), -math.sin(s), -math.cos(a) * math.cos(s)]
                          for s, n in ((0.0, 16), (math.radians(30), 8))
                          for a in np.linspace(0, 2 * math.pi, n, endpoint=False)])
PIXEL_V_LATCE = 0.002
OKOLI_V_LATCE = 2
PODIL_V_LATCE = 0.75


def soucet_okna(maska, r):
    """Počet pravdivých pixelů v okně (2r + 1) × (2r + 1) kolem každého pixelu (mimo obraz se počítá 0)."""
    c = np.pad(maska.astype(np.int32), r).cumsum(axis=0).cumsum(axis=1)
    c = np.pad(c, ((1, 0), (1, 0)))
    n = 2 * r + 1
    return c[n:, n:] - c[:-n, n:] - c[n:, :-n] + c[:-n, :-n]


def telo_v_latce(podoba, uroven, telo, topologie, kusy, druhy, smery=SMERY_V_LATCE, pixel=PIXEL_V_LATCE,
                 okoli=OKOLI_V_LATCE, podil=PODIL_V_LATCE):
    """Tmavé tečky kůže uprostřed látky: pixely průmětu, kde je první kreslené tělo a okolí (2·okoli + 1)²
    pixelů z aspoň `podil` zabírá oblečení. Kůže ve výstřihu nebo za lemem sousedí s volnou kůží nebo pozadím
    a podíl nesplní (zbude jen špička výstřihu). Vrací počet pixelů přes všechny směry."""
    casti = sloz(podoba, uroven, telo, topologie, kusy, druhy)
    A = np.concatenate([P for P, _, _, _ in casti])
    posuny = np.cumsum([0] + [len(P) for P, _, _, _ in casti[:-1]])
    T = np.concatenate([t + o for (_, t, _, _), o in zip(casti, posuny)])
    vrstva = np.concatenate([np.full(len(t), v) for _, t, v, _ in casti])
    pocet = 0
    for d in smery:
        e1, e2 = baze_kolma(d)
        x, y, h = A @ e1, A @ e2, -(A @ d)
        x0, y0 = x.min() - pixel, y.min() - pixel
        sirka = int(math.ceil((x.max() - x0) / pixel)) + 2
        vyska = int(math.ceil((y.max() - y0) / pixel)) + 2
        idm = id_mapa(x, y, h, T, x0, y0, pixel, sirka, vyska)
        prvni = np.where(idm >= 0, vrstva[np.maximum(idm, 0)], -1)
        latka = soucet_okna(prvni == VRSTVA['obleceni'], okoli) / (2 * okoli + 1) ** 2
        pocet += int(((prvni == VRSTVA['telo']) & (latka >= podil)).sum())
    return pocet


def porovnej_urovne(podoba, telo, topologie, kusy, druhy):
    """Paprsky 1 392 směrů: L1 proti L0 (neshoda vrstvy, prosvítání těla) a L2 proti L0 (silueta).

    - L1_neshoda: všechny paprsky s jinou první vrstvou.
    - L1_prosvitani: L0 ukazuje kus a L1 kůži v místě, které kusy na L0 zakrývají (nejbližší trojúhelník
      těla L0 je skrytý). L1_kuze_misto_kusu počítá i kůži jinde (ruce, brada, obličej pod kartami vlasů).
    - L1_neshoda_kusu: aspoň na jedné úrovni je první vrstvou kus, kromě rozdílu obrysu těla: tělo jedné
      úrovně leží o OBRYS_TELA blíž než první zásah druhé (ruka proxy741 před kalhotami, brada nad límcem)
      a nejde o prosvítání. Ten počítá L1_obrys_tela; obrys holého těla je vlastnost proxy741 z kroku 3
      a měří ho L1_neshoda_holeho_tela.
    """
    pocatky, smery = paprsky_zvenku(telo.vyska)
    obrazy = {u: obraz_paprsku(sloz(podoba, u, telo, topologie, kusy, druhy), pocatky, smery, True) for u in UROVNE}
    (l0, t0), (l1, t1), (l2, _) = obrazy['L0'], obrazy['L1'], obrazy['L2']
    zasah01 = (l0 > 0) | (l1 > 0)
    zasah02 = (l0 > 0) | (l2 > 0)
    topo0 = topologie[podoba.pohlavi, 'L0']
    kuze = np.isin(l0, VNEJSI) & (l1 == VRSTVA['telo'])
    prosvita = np.zeros(len(l0), dtype=bool)
    if kuze.any():
        bod = pocatky[kuze] + smery[kuze] * t1[kuze, None]
        nejblizsi, _, _, _ = nejblizsi_trojuhelniky(bod, telo.L0, topo0.troj)
        prosvita[kuze] = skryte_telo(podoba, 'L0', kusy, len(topo0.troj))[nejblizsi]
    with np.errstate(invalid='ignore'):
        obrys = (((l0 == VRSTVA['telo']) & (t0 < t1 - OBRYS_TELA))
                 | ((l1 == VRSTVA['telo']) & (t1 < t0 - OBRYS_TELA) & ~prosvita))
    kusu = (l0 != l1) & (np.isin(l0, VNEJSI) | np.isin(l1, VNEJSI))
    # srovnávací hodnota: holé tělo L0 proti holému tělu L1 (proxy z kroku 3) stejnými paprsky
    hole = [obraz_paprsku([(P, topologie[podoba.pohlavi, u].troj, VRSTVA['telo'], False)], pocatky, smery)
            for u, P in (('L0', telo.L0), ('L1', telo.L1))]
    zasah_hole = (hole[0] > 0) | (hole[1] > 0)
    n01 = max(zasah01.sum(), 1)
    return {
        'paprsku': len(pocatky),
        'L1_neshoda': float(((l0 != l1) & zasah01).sum() / n01),
        'L1_neshoda_kusu': float((kusu & ~obrys).sum() / n01),
        'L1_obrys_tela': float((kusu & obrys).sum() / n01),
        'L1_prosvitani': float(prosvita.sum() / n01),
        'L1_kuze_misto_kusu': float(kuze.sum() / n01),
        'L2_silueta': float((((l0 > 0) != (l2 > 0)) & zasah02).sum() / max(zasah02.sum(), 1)),
        'L1_neshoda_holeho_tela': float(((hole[0] != hole[1]) & zasah_hole).sum() / max(zasah_hole.sum(), 1)),
    }


def _prvni_zasahy(casti, d, x0, y0, pixel, sirka, vyska):
    """Pravoúhlý pohled ve směru d na složenou postavu: v každém pixelu blízkost prvního zásahu (−∞ nic),
    index části (−1), trojúhelník a barycentrické souřadnice zásahu a zda kus ukazuje rub (normála
    trojúhelníku po směru pohledu; tělo nikdy)."""
    n = sirka * vyska
    H, cast, troj_z = np.full(n, -np.inf), np.full(n, -1, dtype=np.int64), np.full(n, -1, dtype=np.int64)
    L1, L2, rub = np.zeros(n), np.zeros(n), np.zeros(n, dtype=bool)
    for i, (P, troj, v, _) in enumerate(casti):
        if not len(troj):
            continue
        Hc, idc, l1, l2 = nejblizsi_mapa(P, troj, d, x0, y0, pixel, sirka, vyska)
        blize = Hc > H
        H[blize], cast[blize], troj_z[blize], L1[blize], L2[blize] = Hc[blize], i, idc[blize], l1[blize], l2[blize]
        rub[blize] = False if v == VRSTVA['telo'] else (ramec(P, troj[idc[blize]])[5] @ d > 0)
    return H, cast, troj_z, L1, L2, rub


def diry_po_masce(podoba, telo, topologie, kusy, druhy, prah=REZERVA_MASKY, smeru=SMERU_DER, nahoru=NAHORU_OVERENI,
                  zdola=SMERU_DER_ZDOLA):
    """Pravoúhlé pohledy na L0 a L1 (smery_koule(smeru) bez strmých pohledů zdola, pixel jako ověření masek,
    ale jiné směry a jiná mřížka): složení s maskami proti složení bez masek (celé tělo a celé boty).

    Díra: pixel, kde je bez masek první zásah tělo (nebo boty) a s maskami nic, rub kusu (vnitřek rukávu
    za skrytou kůží; na L0 se rub kreslí a byl by vidět jako tmavý zub, na L1 je to průhled) nebo líc kusu
    víc než prah (2 cm, rezerva ověření masek) dál. Nepočítá se bod prostrčený kusem, jehož maska ho skrývá
    (vně kusu nebo nejvýš TESNE_POD pod ním na trojúhelníku, kterým kus prochází, latka_pod: tělo nebo lem
    ponožky skrz látku, po skrytí je vidět látka u něj; průnik).
    Pohledy zdola strmější než nahoru (smery_koule(zdola)) ověření masek vynechává (kamera bývá nad chodcem);
    počítají se zvlášť do 'diry_zdola' a 'pixelu_zdola', aby díry viditelné jen zespodu nezůstaly skryté.
    Vrací {úroveň: {'diry', 'diry_rub', 'pruniky', 'pixelu_na_telo', 'smeru', 'diry_zdola', 'pixelu_zdola'}}
    (počty pixelů).
    """
    topo0 = topologie[podoba.pohlavi, 'L0']
    vysledek = {}
    for uroven in ('L0', 'L1'):
        s_maskami = sloz(podoba, uroven, telo, topologie, kusy, druhy)
        bez = sloz(podoba, uroven, telo, topologie, kusy, druhy, masky=False)
        P_vse = np.concatenate([P[np.unique(t)] for P, t, _, _ in bez if len(t)])
        pixel = PIXEL_OVERENI[uroven]
        maskujici = []  # (P kusu, troj kusu, maska těla, maska bot)
        for k in kusy_podoby(podoba):
            u = kusy[k][uroven]
            maska_bot = getattr(u, 'skryti_bot', None)
            if u.skryti is not None or maska_bot is not None:
                maskujici.append((umisti(u.vazba, telo.L0, topo0.troj)[0], u.troj, u.skryti, maska_bot))
        diry = diry_rub = pruniky = na_telo = pouzito = diry_zdola = na_telo_zdola = 0
        pohledy = ([(d, False) for d in smery_koule(smeru) if d[1] <= nahoru]
                   + [(d, True) for d in smery_koule(zdola) if d[1] > nahoru])
        for d, zespodu in pohledy:
            e1, e2 = baze_kolma(d)
            x, y = P_vse @ e1, P_vse @ e2
            x0, y0 = x.min() - pixel, y.min() - pixel
            sirka = int(math.ceil((x.max() - x0) / pixel)) + 2
            vyska = int(math.ceil((y.max() - y0) / pixel)) + 2
            Hb, cb, tb, l1_b, l2_b, _ = _prvni_zasahy(bez, d, x0, y0, pixel, sirka, vyska)
            Hm, _, _, _, _, rub = _prvni_zasahy(s_maskami, d, x0, y0, pixel, sirka, vyska)
            vrstva_b = np.array([v for _, _, v, _ in bez])[np.maximum(cb, 0)]
            zakryvatelne = (cb >= 0) & np.isin(vrstva_b, (VRSTVA['telo'], VRSTVA['boty']))
            hned, daleko = zakryti_po_skryti(Hb, Hm, rub, prah)
            hned &= zakryvatelne
            daleko &= zakryvatelne
            prunik = np.zeros(len(Hb), dtype=bool)
            radky = np.nonzero(hned | daleko)[0]
            if len(radky):
                na_tele = vrstva_b[radky] == VRSTVA['telo']
                bod = np.zeros((len(radky), 3))
                for c in np.unique(cb[radky]):
                    k = np.nonzero(cb[radky] == c)[0]
                    P_c, troj_c = bez[c][0], bez[c][1]
                    tt = troj_c[tb[radky[k]]]
                    l1, l2 = l1_b[radky[k]][:, None], l2_b[radky[k]][:, None]
                    bod[k] = (1 - l1 - l2) * P_c[tt[:, 0]] + l1 * P_c[tt[:, 1]] + l2 * P_c[tt[:, 2]]
                for P_k, troj_k, maska_tela, maska_bot in maskujici:
                    ji_skryva = np.zeros(len(radky), dtype=bool)
                    if maska_tela is not None:
                        ji_skryva |= na_tele & maska_tela[np.where(na_tele, tb[radky], 0)]
                    if maska_bot is not None:
                        ji_skryva |= ~na_tele & maska_bot[np.where(~na_tele, tb[radky], 0)]
                    k = np.nonzero(ji_skryva)[0]
                    if not len(k):
                        continue
                    for c in np.unique(cb[radky[k]]):
                        kc = k[cb[radky[k]] == c]
                        troj_u, zpet = np.unique(tb[radky[kc]], return_inverse=True)
                        pod = latka_pod(bez[c][0], bez[c][1], troj_u, P_k, troj_k)[zpet.ravel()]
                        vne = znamenkova_vzdalenost(bod[kc], P_k, troj_k) > -TESNE_POD
                        prunik[radky[kc[pod & vne]]] = True
            dira = (hned | daleko) & ~prunik
            if zespodu:
                diry_zdola += int(dira.sum())
                na_telo_zdola += int(zakryvatelne.sum())
                continue
            diry += int(dira.sum())
            diry_rub += int((dira & rub).sum())
            pruniky += int(prunik.sum())
            na_telo += int(zakryvatelne.sum())
            pouzito += 1
        vysledek[uroven] = {'diry': diry, 'diry_rub': diry_rub, 'pruniky': pruniky, 'pixelu_na_telo': na_telo,
                            'smeru': pouzito, 'diry_zdola': diry_zdola, 'pixelu_zdola': na_telo_zdola}
    return vysledek


ZA_BOTOU = 0.015  # látka do 15 mm za zásahem boty: bota prosvítá látkou


def boty_skrz_nohavici(u_obl, u_bot, telo, topo0, uroven, nad=NAD_LEMEM, za=ZA_BOTOU):
    """Paprsky 1 392 směrů, které nad lemem nohavice (nejnižší bod oblečení + nad) trefí nejdřív botu,
    ačkoli do `za` za ní leží látka: ponožka nebo bota prosvítá nohavicí. Boty bez trojúhelníků, které
    oblečení skrývá (skryti_bot). Vrací (počet paprsků, nejvyšší výška zásahu v m)."""
    pocatky, smery = paprsky_zvenku(telo.vyska)
    P_o, _ = umisti(u_obl.vazba, telo.L0, topo0.troj)
    P_b, _ = umisti(u_bot.vazba, telo.L0, topo0.troj)
    troj_b = u_bot.troj if u_obl.skryti_bot is None else u_bot.troj[~u_obl.skryti_bot]
    obe = uroven == 'L0'
    latka = [(P_o, u_obl.troj, VRSTVA['obleceni'], obe)]
    a, ta = obraz_paprsku(latka + [(P_b, troj_b, VRSTVA['boty'], obe)], pocatky, smery, True)
    b, tb = obraz_paprsku(latka, pocatky, smery, True)
    with np.errstate(invalid='ignore'):
        skrz = (a == VRSTVA['boty']) & (b == VRSTVA['obleceni']) & (tb - ta <= za)
    vyska = pocatky[:, 1] + smery[:, 1] * np.where(np.isfinite(ta), ta, 0.0)
    skrz &= vyska > P_o[:, 1].min() + nad
    return int(skrz.sum()), float(vyska[skrz].max()) if skrz.any() else 0.0


ZA_LATKOU = 0.015  # líc látky do 15 mm za tělem: tělo látkou prostupuje (stejná mez jako tělo skrz oblečení)
PIXEL_PRUNIKU = 0.003


def smery_pruniku():
    """Směry pohledu metriky kůže skrz látku: 8 vodorovných a 4 shora pod 35° (pootočené od os těla)."""
    smery = []
    for k in range(8):
        a = math.radians(22.5 + 45 * k + 7)
        smery.append((math.sin(a), 0.0, math.cos(a)))
    for k in range(4):
        a = math.radians(45 + 90 * k + 7)
        c, s = math.cos(math.radians(35)), math.sin(math.radians(35))
        smery.append((c * math.sin(a), -s, c * math.cos(a)))
    return np.array(smery)


def kuze_skrz_latku(u, telo, topologie, pohlavi, uroven, kandidati, za=ZA_LATKOU, pixel=PIXEL_PRUNIKU):
    """Pixely pravoúhlých pohledů (smery_pruniku), kde je první zásah trojúhelník těla vrácený ověřením
    masky (kandidát kusu u, který se kreslí), do `za` za ním leží líc kusu a látka je i pod kůží v tom bodě
    (paprsek z bodu proti normále těla narazí do `za` na líc kusu): kůže prostupuje látkou a je vidět skrz
    ni (kolena v legínách). Vrácený trojúhelník smí být vidět jen škvírou u lemu, kde pod ním látka není
    nebo je vidět její rub; tenké místo těla u obrysu (rameno před ramínkem) látku pod kůží nemá. Ostatní
    kůže se nepočítá: paže visí u trupu blíž než 15 mm a lemy látky leží na kůži. kandidati: maska kusu
    před ověřením na typech. Vrací (počet pixelů, nejvyšší výška zásahu v m).
    """
    topo, topo0 = topologie[pohlavi, uroven], topologie[pohlavi, 'L0']
    P_t = telo.L0 if uroven == 'L0' else telo.L1
    viditelne = np.nonzero(~u.skryti)[0]
    pocitat = kandidati[viditelne]
    if not pocitat.any():
        return 0, 0.0
    P_k, _ = umisti(u.vazba, telo.L0, topo0.troj)
    N_t = normaly_vrcholu(P_t, topo.troj)
    A = (P_k[u.troj[:, 0]], P_k[u.troj[:, 1]], P_k[u.troj[:, 2]])
    jednostranne = np.zeros(len(u.troj), dtype=bool)
    telo_c = [(P_t, topo.troj[viditelne], VRSTVA['telo'], False)]
    kus_c = [(P_k, u.troj, VRSTVA['obleceni'], uroven == 'L0')]
    P_vse = np.concatenate([P_t, P_k])
    pocet, vyska = 0, 0.0
    for d in smery_pruniku():
        e1, e2 = baze_kolma(d)
        x, y = P_vse @ e1, P_vse @ e2
        x0, y0 = x.min() - pixel, y.min() - pixel
        sirka = int(math.ceil((x.max() - x0) / pixel)) + 2
        vys = int(math.ceil((y.max() - y0) / pixel)) + 2
        H, cast, tz, l1, l2, _ = _prvni_zasahy(telo_c + kus_c, d, x0, y0, pixel, sirka, vys)
        Hk, ck, _, _, _, rub = _prvni_zasahy(kus_c, d, x0, y0, pixel, sirka, vys)
        with np.errstate(invalid='ignore'):
            skrz = (cast == 0) & (ck == 0) & ~rub & (H - Hk <= za)
        k = np.nonzero(skrz)[0]
        k = k[pocitat[tz[k]]]
        if not len(k):
            continue
        tt = topo.troj[viditelne[tz[k]]]
        w = np.stack([1 - l1[k] - l2[k], l1[k], l2[k]], axis=1)
        b = np.einsum('pk,pkd->pd', w, P_t[tt])
        n = np.einsum('pk,pkd->pd', w, N_t[tt])
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-300)
        t, _ = vrhni_paprsky(b + 1e-4 * n, -n, *A, oboustranne=jednostranne, davka=64)
        pod = t < za
        pocet += int(pod.sum())
        if pod.any():
            vyska = max(vyska, float(b[pod, 1].max()))
    return pocet, vyska


def kontrola_vazby(z, pack, urovne, tela, topo0):
    """Vazba proti přesnému napasování pro každý typ pohlaví a úroveň s mapováním na zdroj.

    Vrací {typ: {úroveň: {p50, p95, p99, max (mm), pod_2mm, pod_2mm_presne}}}.
    """
    vysledek = {}
    for typ, telo in sorted(tela.items()):
        if telo.pohlavi != z.pohlavi:
            continue
        presne = presne_napasovani(pack, z.W53, telo)
        radek = {}
        for uroven, u in sorted(urovne.items()):
            # přesná poloha bodu zdroje, na který se vrchol úrovně mapuje, a k ní odchylka zjednodušení
            posun = u.polohy - interpoluj(z.polohy, z.troj, u.zdroj_troj, u.zdroj_bary)
            cil = interpoluj(presne, z.troj, u.zdroj_troj, u.zdroj_bary) + posun
            polohy, _ = umisti(u.vazba, telo.L0, topo0.troj)
            chyba = np.linalg.norm(polohy - cil, axis=1) * 1000
            radek[uroven] = {
                'p50': float(np.percentile(chyba, 50)), 'p95': float(np.percentile(chyba, 95)),
                'p99': float(np.percentile(chyba, 99)), 'max': float(chyba.max()),
                'pod_2mm': int((znamenkova_vzdalenost(polohy, telo.L0, topo0.troj) < -0.002).sum()),
                'pod_2mm_presne': int((znamenkova_vzdalenost(cil, telo.L0, topo0.troj) < -0.002).sum()),
            }
        vysledek[typ] = radek
    return vysledek


def prunik_ksiltovky(ksilt, vlasy, telo, topo0):
    """Nejhlubší průnik vrcholů vlasů kopulí kšiltovky (mm) na typu; paprsky ze středu hlavy.

    Kšilt (část 2) se neměří: leží před čelem pod úrovní ofiny, takže paprsek ze středu hlavy
    k vlasům nad ním kšilt protne, aniž by se vlasy a kšilt prolínaly."""
    P_k, _ = umisti(ksilt.vazba, telo.L0, topo0.troj)
    kopule = ksilt.troj[ksilt.cast == 0]
    C = stred_hlavy(telo.L0, topo0.troj[topo0.jemny_troj == JEMNE_DILY.index('hlava')], telo.kostra)
    P_v, _ = umisti(vlasy.vazba, telo.L0, topo0.troj)
    d = P_v - C
    r = np.linalg.norm(d, axis=1)
    smery = d / np.maximum(r[:, None], 1e-12)
    t, _ = vrhni_paprsky(np.broadcast_to(C, P_v.shape).copy(), smery, P_k[kopule[:, 0]], P_k[kopule[:, 1]],
                         P_k[kopule[:, 2]], davka=256)
    hloubka = np.where(np.isfinite(t), r - t, -np.inf)
    return float(max(hloubka.max(), 0.0) * 1000)


def prunik_batohu(batoh_u, vlasy, telo, topo0):
    """Nejhlubší průnik vrcholů vlasů do batohu (mm) na typu podle znaménkové vzdálenosti."""
    P_b, _ = umisti(batoh_u.vazba, telo.L0, topo0.troj)
    P_v, _ = umisti(vlasy.vazba, telo.L0, topo0.troj)
    blizko = np.linalg.norm(P_v[:, None, :] - P_b.mean(axis=0)[None, None, :], axis=2)[:, 0] < 0.6
    if not blizko.any():
        return 0.0
    sd = znamenkova_vzdalenost(P_v[blizko], P_b, batoh_u.troj)
    return float(max(-sd.min(), 0.0) * 1000)


def latka_mimo_ruce(u, topo0):
    """Trojúhelníky oblečení, které nejsou rukáv: skupina není rukav a žádný vrchol není navázaný na paži."""
    paze = [JEMNE_DILY.index(d) for d in ('paze1', 'paze-1', 'predlokti1', 'predlokti-1')]
    na_pazi = np.isin(topo0.jemny_troj[u.vazba.troj], paze)
    return (u.skupina != SKUPINA['rukav']) & ~na_pazi[u.troj].any(axis=1)


def ruce_v_kalhotach(telo, topo0, obleceni, jmena, dosah=0.03):
    """Ruce (vrcholy dílu předloktí pod zápěstím) uvnitř látky trupu a nohou (kalhoty, sukně, lem saka).

    Znaménková vzdálenost podle trojúhelníků látky otočených lícem ven; počítají se jen vrcholy ruky
    do hloubky dosah (vzdálenější nejbližší bod leží jinde na postavě). Vrací (počet pod 1 mm, nejhlubší v mm).
    """
    P_o, _ = umisti(obleceni.vazba, telo.L0, topo0.troj)
    latka = obleceni.troj[latka_mimo_ruce(obleceni, topo0)]
    if not len(latka):
        return 0, 0.0
    sd = znamenkova_vzdalenost(telo.L0[body_rukou(telo, topo0, jmena)], P_o, latka)
    uvnitr = (sd < -0.001) & (sd > -dosah)
    return int(uvnitr.sum()), float(-sd[uvnitr].min() * 1000) if uvnitr.any() else 0.0


def telo_skrz_kus(telo_P, troj_telo, skryte, P_kus, troj_kus, hloubka=0.015):
    """Viditelné vrcholy těla, pod kterými do hloubky leží kus: tělo látkou proniklo ven.

    Paprsek z bodu hloubka pod kůží podél normály těla narazí na kus dřív, než dojde ke kůži. Vrací
    (počet, nejhlubší v mm). Okraje rukávů a límců zasunuté pod kůži se počítají také (do 1,5 cm).
    """
    viditelne = np.unique(troj_telo[~skryte])
    N = normaly_vrcholu(telo_P, troj_telo)
    b, n = telo_P[viditelne], N[viditelne]
    t, _ = vrhni_paprsky(b - n * hloubka, n, P_kus[troj_kus[:, 0]], P_kus[troj_kus[:, 1]], P_kus[troj_kus[:, 2]],
                         davka=64)
    skrz = np.isfinite(t) & (t < hloubka - 0.0005)
    return int(skrz.sum()), float((hloubka - t[skrz]).max() * 1000) if skrz.any() else 0.0


def hloubka_pod_kusem(P_d, telo_P, troj_telo, P_kus, troj_kus):
    """Vzdálenost, ve které paprsek z bodu podél normály těla v nejbližším bodě narazí na kus (∞ bez zásahu):
    bod doplňku pod látkou ji má konečnou."""
    t_idx, s, w, _ = nejblizsi_trojuhelniky(P_d, telo_P, troj_telo)
    N = normaly_vrcholu(telo_P, troj_telo)
    tk = troj_telo[t_idx]
    n = (1 - s - w)[:, None] * N[tk[:, 0]] + s[:, None] * N[tk[:, 1]] + w[:, None] * N[tk[:, 2]]
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-300)
    t, _ = vrhni_paprsky(P_d, n, P_kus[troj_kus[:, 0]], P_kus[troj_kus[:, 1]], P_kus[troj_kus[:, 2]], davka=64)
    return t


def doplnek_v_kusu(P_d, telo_P, troj_telo, P_kus, troj_kus, dosah=0.05):
    """Vrcholy doplňku uvnitř kusu (popruh nebo kvádr batohu pod látkou): paprsek z vrcholu podél normály
    těla v nejbližším bodě narazí na kus do dosahu. Vrací (počet pod 1 mm, nejhlubší v mm)."""
    t = hloubka_pod_kusem(P_d, telo_P, troj_telo, P_kus, troj_kus)
    uvnitr = np.isfinite(t) & (t < dosah) & (t > 0.001)
    return int(uvnitr.sum()), float(t[uvnitr].max() * 1000) if uvnitr.any() else 0.0


def odsun_popruhu(u, latky, tela_typu, telo_ref, topo0, odstup=ODSTUP_POPRUHU, dosah=0.02, kol=3):
    """Popruhy batohu nad látku všech oblečení, se kterými se batoh nosí (latky = [Uroven] stejné úrovně).

    Popruh se staví 6 mm nad mediánem oblečení (batoh), takže do silnějšího oblečení a do látky L1
    odsunuté od těla L1 se zanoří až o 10 mm. Každý průřez popruhu se posune podél normály trojúhelníků
    vazby tak, aby všechny jeho vrcholy ležely v tomto směru nejméně odstup nad každou látkou na každém
    typu (zanoření hlubší než dosah se nebere: paprsek tam narazil na jiný kus látky). Vrací největší
    posun (m).
    """
    prsten = prsteny_popruhu(u.troj, u.cast)
    popruh = np.nonzero(prsten >= 0)[0]
    celkem = np.zeros(len(u.polohy))
    for _ in range(kol):
        potreba = np.zeros(len(u.polohy))
        for telo in tela_typu:
            P_d, _ = umisti(u.vazba, telo.L0, topo0.troj)
            n = ramec(telo.L0, topo0.troj)[5][u.vazba.troj[popruh]]
            for latka in latky:
                P_o, _ = umisti(latka.vazba, telo.L0, topo0.troj)
                A, B, C = P_o[latka.troj[:, 0]], P_o[latka.troj[:, 1]], P_o[latka.troj[:, 2]]
                t, _ = vrhni_paprsky(P_d[popruh], n, A, B, C, davka=64)
                pod = np.isfinite(t) & (t < dosah)
                potreba[popruh] = np.maximum(potreba[popruh], np.where(pod, t + odstup, 0.0))
        na_prsten = np.zeros(int(prsten.max()) + 1)
        np.maximum.at(na_prsten, prsten[popruh], potreba[popruh])
        potreba[popruh] = na_prsten[prsten[popruh]]
        if potreba.max() <= 1e-5:
            break
        odsun_vazby(u, potreba, telo_ref, topo0)
        celkem += potreba
    return float(celkem.max())


def tuhost_casti(u, tela_typu, topo0):
    """Největší odchylka (mm) částí doplňku od jejich tuhého přiložení na typech: {část: mm}."""
    vysledek = {}
    for c in np.unique(u.cast):
        v = np.unique(u.troj[u.cast == c])
        nejvic = 0.0
        for telo in tela_typu:
            P, _ = umisti(u.vazba, telo.L0, topo0.troj)
            nejvic = max(nejvic, float(np.linalg.norm(tuhe_prilozeni(u.polohy[v], P[v]) - P[v], axis=1).max()))
        vysledek[int(c)] = nejvic * 1000
    return vysledek
