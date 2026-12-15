"""Převod postav Rocketbox do klidové pózy a tvaru hry (E145, krok 2).

Spouští se z kořene repozitáře:

    python3 -I tools/postavy_rb/prevod.py [--bpy-python CESTA] [--cil data-raw/postavy-rb] [--jen policista1]

S volbou `--bpy-python` (Python s modulem bpy 5.3.0) nejdřív spustí `tools/blender/postavy_rb.py --site`,
který zapíše plné a zjednodušené sítě s vahami do `<cil>/mezi/bpy-<klíč>.npz`. Bez ní použije uložené
soubory, ale jen když jejich otisk sedí s FBX, skriptem Blenderu a jeho parametry.

Pro každou postavu pak čistý Python (numpy, deterministicky):

1. Převede souřadnice Blenderu (z nahoru, postava hledí k −y) na souřadnice postavy ve hře (x do strany,
   levá strana na +x, y nahoru, předek na +z) a ověří orientaci.
2. Přepózuje postavu z A-pózy Rocketboxu do klidové pózy hry lineárním skinningem vahami 80 kostí Bip01:
   stejné cíle jako typy MakeHuman z E144 (telo.Poza): paže 7° (muž) nebo 9° (žena) od těla a 2° vpřed,
   předloktí 12° vpřed, dlaň k tělu, kotník 1 cm vně pod kyčlí, lýtko 1° dozadu, chodidla drží směr.
   Prsty zůstanou pokrčené jako v podkladu.
3. Výšku dá postava sama (nejvyšší bod sítě, s čepicí nebo přilbou), oříznutá do 1,60–1,90 m. Počátek
   je na zemi, x mezi kotníky a z ve středu kyčlí.
4. Váhy kostí sloučí do 11 dílů fyzikální postavy a kvantizuje na nejvýš 4 vlivy se součtem 255.
5. Kostru (tabulka bodů kloubů pro `character-skeleton.js`) vezme z hlav kostí v klidové póze, kvádry
   11 dílů z vrcholů L0 s převažující vahou dílu.

Výsledek: `<cil>/mezi/prevod-<klíč>.npz` a `<cil>/mezi/prevod-zprava.json` (výšky, klouby, počty
trojúhelníků, odchylka úrovní od plné sítě, natočení dlaně a podíly vrcholů v kvádrech).
"""

import argparse
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np

KOREN = Path(__file__).resolve().parents[2]
# python -I nepřidá složku skriptu do cesty modulů; balíčky leží v tools/.
sys.path.insert(0, str(KOREN / 'tools'))

from postavy_mh import npz  # noqa: E402
from postavy_mh import telo as tela  # noqa: E402
from postavy_rb import ostrovy  # noqa: E402
from postavy_rb import stahni  # noqa: E402

CIL = KOREN / 'data-raw' / 'postavy-rb'
BLENDER_SKRIPT = KOREN / 'tools' / 'blender' / 'postavy_rb.py'
UPRAVY = KOREN / 'tools' / 'postavy_rb' / 'upravy.json'
VERZE_ZPRAVY = 'rb-prevod-1'
UROVNE = ('L0', 'L1', 'L2')
STROPY = {'L0': 5000, 'L1': 2400, 'L2': 1000}
VYSKA = (1.60, 1.90)
DILY = tela.DILY
# Hra = BLENDER_NA_HRU @ Blender: x zůstane, y hry = z Blenderu, z hry (vpřed) = −y Blenderu.
BLENDER_NA_HRU = np.array([[1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, -1.0, 0.0]])
STRANY = {'L': 1, 'R': -1}  # Bip01 L … je levá strana postavy na +x = strana 1 hry
CAPKY = ('_hat', '_helmet')  # materiály pokrývek hlavy (nepočítají se do temene)


class ChybaPrevodu(ValueError):
    """Podklad nemá očekávaný tvar (kosti, orientace, váhy)."""


# ------------------------------------------------------------------------------------- kosti ---

def strana_kosti(jmeno):
    """Strana kosti Bip01 (1 levá, −1 pravá, 0 střed) a jméno bez předpony a strany."""
    if not jmeno.startswith('Bip01 '):
        raise ChybaPrevodu(f'Kost {jmeno} nepatří kostře Bip01.')
    zbytek = jmeno[len('Bip01 '):]
    if len(zbytek) > 2 and zbytek[1] == ' ' and zbytek[0] in STRANY:
        return STRANY[zbytek[0]], zbytek[2:]
    return 0, zbytek


def dil_kosti(jmeno, predci):
    """Díl fyzikální postavy (index do DILY) pro kost Bip01.

    predci: jména předků kosti. Mimika (oči, čelist, rty, obočí…) patří hlavě.
    """
    strana, zaklad = strana_kosti(jmeno)
    if zaklad == 'Pelvis':
        return DILY.index('panev')
    if zaklad in ('Spine', 'Spine1', 'Spine2', 'Clavicle'):
        return DILY.index('hrudnik')
    if zaklad in ('Neck', 'Head') or 'Bip01 Head' in predci:
        return DILY.index('hlava')
    if not strana:
        raise ChybaPrevodu(f'Kost {jmeno} nemá stranu ani díl.')
    if zaklad == 'UpperArm':
        return DILY.index(f'paze{strana}')
    if zaklad in ('Forearm', 'Hand') or zaklad.startswith('Finger'):
        return DILY.index(f'predlokti{strana}')
    if zaklad == 'Thigh':
        return DILY.index(f'stehno{strana}')
    if zaklad in ('Calf', 'Foot', 'Toe0'):
        return DILY.index(f'lytko{strana}')
    raise ChybaPrevodu(f'Kost {jmeno} nepatří k žádnému dílu.')


def predci(kosti, rodic, j):
    vysledek = []
    while rodic[j] >= 0:
        j = rodic[j]
        vysledek.append(kosti[j])
    return vysledek


def mapa_dilu(kosti, rodic):
    """Matice (B, 11): kost j patří dílu d."""
    M = np.zeros((len(kosti), len(DILY)))
    for j, jmeno in enumerate(kosti):
        M[j, dil_kosti(jmeno, predci(kosti, rodic, j))] = 1.0
    return M


def vahy_dilu(W, mapa):
    """Váhy kostí (N, B) sloučené do 11 dílů (N, 11) se součtem 1."""
    W11 = W @ mapa
    soucet = W11.sum(axis=1)
    if (soucet <= 0).any():
        raise ChybaPrevodu('Některý vrchol nemá žádnou váhu.')
    return W11 / soucet[:, None]


class Kostra:
    """Jména, rodiče a hlavy kostí (souřadnice hry) s pomocnými indexy."""

    def __init__(self, kosti, rodic, hlavy):
        self.kosti = list(kosti)
        self.rodic = np.asarray(rodic, dtype=np.int64)
        self.hlavy = np.asarray(hlavy, dtype=np.float64)
        if sorted(self.kosti) != sorted(set(self.kosti)) or len(self.rodic) != len(self.kosti):
            raise ChybaPrevodu('Kosti nejsou jedinečné nebo nesedí počet rodičů.')
        for j, r in enumerate(self.rodic):
            if r >= j:
                raise ChybaPrevodu('Rodič kosti musí být v seznamu před ní.')

    def i(self, jmeno):
        if jmeno not in self.kosti:
            raise ChybaPrevodu(f'Chybí kost {jmeno}.')
        return self.kosti.index(jmeno)

    def h(self, jmeno):
        return self.hlavy[self.i(jmeno)]

    def strana(self, s, jmeno):
        return f'Bip01 {"L" if s == 1 else "R"} {jmeno}'


def over_orientaci(k):
    """Levá strana na +x, oči před hlavou (+z), hlava nad pánví."""
    for jmeno in ('UpperArm', 'Thigh', 'Hand'):
        if k.h(k.strana(1, jmeno))[0] <= 0 or k.h(k.strana(-1, jmeno))[0] >= 0:
            raise ChybaPrevodu(f'Kost {jmeno} levé strany neleží na +x: síť nemá očekávanou orientaci.')
    if k.h('Bip01 LEye')[2] <= k.h('Bip01 Head')[2]:
        raise ChybaPrevodu('Oči neleží před hlavou (+z): síť nemá očekávanou orientaci.')
    if k.h('Bip01 Head')[1] <= k.h('Bip01 Pelvis')[1]:
        raise ChybaPrevodu('Hlava neleží nad pánví.')


def konce_kosti(k):
    """Konec každé kosti (B, 3): hlava dítěte v řetězci, u ostatních hlava + směr rodiče (nebo hlava)."""
    konce = k.hlavy.copy()
    deti = {}
    for j, r in enumerate(k.rodic):
        deti.setdefault(int(r), []).append(j)
    for s in (1, -1):
        def n(x):
            return k.strana(s, x)
        retez = [('UpperArm', 'Forearm'), ('Forearm', 'Hand'), ('Thigh', 'Calf'), ('Calf', 'Foot'),
                 ('Hand', 'Finger2'), ('Foot', 'Toe0')]
        for prst in range(5):
            retez += [(f'Finger{prst}', f'Finger{prst}1'), (f'Finger{prst}1', f'Finger{prst}2')]
        for kost, dite in retez:
            konce[k.i(n(kost))] = k.h(n(dite))
        for prst in range(5):
            # Poslední článek pokračuje směrem předchozího.
            j, p = k.i(n(f'Finger{prst}2')), k.i(n(f'Finger{prst}1'))
            konce[j] = k.hlavy[j] + (k.hlavy[j] - k.hlavy[p])
    return konce


def normala_dlane(k, hlavy, s):
    """Normála dlaně (míří na stranu dlaně) z hlav kostí ruky, jako telo.normala_dlane."""
    a = hlavy[k.i(k.strana(s, 'Finger2'))] - hlavy[k.i(k.strana(s, 'Hand'))]
    b = hlavy[k.i(k.strana(s, 'Finger1'))] - hlavy[k.i(k.strana(s, 'Finger4'))]
    n = np.cross(a, b) * s
    return n / np.linalg.norm(n)


def pozuj(k, konce, poza, stehno_ven):
    """Rotace a posuny kostí (R (B, 3, 3), t (B, 3)) klidové pózy: p' = R_j p + t_j.

    Stejné cíle jako telo.pozuj pro rig MakeHuman. Páteř, krk, hlava, mimika a klíční kosti zůstávají,
    chodidla drží natočení z A-pózy a prsty pokrčení z podkladu. Vrátí i úhel (°), o který se předloktí
    otočilo kolem své osy, aby dlaň mířila k tělu.
    """
    B = len(k.kosti)
    R = np.zeros((B, 3, 3))
    nove = np.zeros((B, 3))
    dlan = {s: normala_dlane(k, k.hlavy, s) for s in (1, -1)}
    zkrut = {}
    for j, jmeno in enumerate(k.kosti):
        r = k.rodic[j]
        if r < 0:
            Rp, nove[j] = np.eye(3), k.hlavy[j]
        else:
            Rp = R[r]
            nove[j] = Rp @ (k.hlavy[j] - k.hlavy[r]) + nove[r]
        strana, zaklad = strana_kosti(jmeno)
        smer_kosti = Rp @ (konce[j] - k.hlavy[j])
        if zaklad == 'UpperArm':
            R[j] = tela.rotace_mezi(smer_kosti, tela.smer(poza.paze_ven, poza.paze_vpred, strana)) @ Rp
        elif zaklad == 'Forearm':
            cil = tela.smer(poza.paze_ven - poza.predlokti_ven_mene, poza.predlokti_vpred, strana)
            R1 = tela.rotace_mezi(smer_kosti, cil) @ Rp
            # Dlaň k tělu: natočení kolem osy předloktí, aby normála dlaně mířila k ose těla (−strana·x).
            n = R1 @ dlan[strana]
            n = n - cil * (n @ cil)
            osa_k_telu = np.array([-strana, 0.0, 0.0])
            osa_k_telu = osa_k_telu - cil * (osa_k_telu @ cil)
            uhel = math.atan2(float(np.cross(n, osa_k_telu) @ cil), float(n @ osa_k_telu))
            zkrut[strana] = math.degrees(uhel)
            R[j] = tela.rotace_osa(cil, uhel) @ R1
        elif zaklad == 'Thigh':
            R[j] = tela.rotace_mezi(smer_kosti, tela.smer(stehno_ven[strana], 0.0, strana)) @ Rp
        elif zaklad == 'Calf':
            R[j] = tela.rotace_mezi(smer_kosti, tela.smer(0.0, poza.lytko_vpred, strana)) @ Rp
        elif zaklad in ('Foot', 'Toe0'):
            R[j] = np.eye(3)
        else:
            R[j] = Rp
    t = nove - np.einsum('jab,jb->ja', R, k.hlavy)
    return R, t, zkrut


# --------------------------------------------------------------------------------- převod postavy ---

def na_hru(P):
    return np.asarray(P, dtype=np.float64) @ BLENDER_NA_HRU.T


def bez_volnych(polohy, troj, vahy):
    """Vynechá vrcholy, které nepatří žádnému trojúhelníku (podklad i Decimate je nechávají), a přečísluje."""
    pouzite = np.unique(troj)
    novy = np.full(len(polohy), -1, dtype=np.int64)
    novy[pouzite] = np.arange(len(pouzite))
    return polohy[pouzite], novy[troj], vahy[pouzite]


def text_pravidel(klic, upravy=UPRAVY):
    """Pravidla vynechání postavy jako text (stejně jako je zapisuje Blender do otisku)."""
    pravidla = json.loads(Path(upravy).read_text(encoding='utf-8'))['vynechat'].get(klic, [])
    return json.dumps(pravidla, ensure_ascii=False, sort_keys=True)


def nacti_bpy(cesta, manifest, zdroje, klic, skript=BLENDER_SKRIPT, upravy=UPRAVY):
    """Načte bpy-<klíč>.npz a ověří, že vznikl z aktuálního FBX, pravidel vynechání, skriptu Blenderu
    a parametrů."""
    if not Path(cesta).is_file():
        raise ChybaPrevodu(f'Chybí {cesta}: spusť převod s --bpy-python.')
    z = npz.nacti_npz(cesta)
    fbx = stahni.cil_souboru(zdroje, manifest['postavy'][klic]['soubory'][0]['cesta'])
    ocekavany = npz.otisk_blenderu([fbx, Path(ostrovy.__file__)], skript,
                                   klic + '\n' + text_pravidel(klic, upravy), str(z['parametry']))
    if str(z['vstup']) != ocekavany:
        raise ChybaPrevodu(f'{cesta} je ze starších vstupů nebo jiného skriptu Blenderu: spusť s --bpy-python.')
    return z


def uhly_stehen(poza, k, konce, meritko):
    delka = {s: float(np.linalg.norm(konce[k.i(k.strana(s, 'Thigh'))] - k.h(k.strana(s, 'Thigh'))))
             for s in (1, -1)}
    return {s: math.degrees(math.asin(poza.kotnik_pod_kycli / (meritko * delka[s]))) for s in (1, -1)}


def vyrovnani(P, k, hlavy, rozsah=VYSKA):
    """Měřítko (výška oříznutá do rozsahu) a posun: zem y = 0, x mezi kotníky, střed kyčlí v z = 0."""
    zem, vrch = float(P[:, 1].min()), float(P[:, 1].max())
    vyska = vrch - zem
    meritko = min(max(vyska, rozsah[0]), rozsah[1]) / vyska
    kotniky = 0.5 * (hlavy[k.i('Bip01 L Foot')] + hlavy[k.i('Bip01 R Foot')])
    kycle = 0.5 * (hlavy[k.i('Bip01 L Thigh')] + hlavy[k.i('Bip01 R Thigh')])
    stred = np.array([kotniky[0], zem, kycle[2]])
    return meritko, -meritko * stred


def odchylka(H, U):
    """Vzdálenosti vrcholů plné sítě H od povrchu úrovně U (m): (medián, 95. percentil, maximum)."""
    A, B, C = (U['polohy'][U['troj'][:, i]] for i in range(3))
    d = tela.vzdalenost_k_trojuhelnikum(H['polohy'], A, B, C, davka=32)
    return float(np.median(d)), float(np.percentile(d, 95)), float(d.max())


def preved_postavu(z, pohlavi, materialy_capek=CAPKY):
    """Převod jedné postavy z polí bpy-<klíč>.npz. Vrátí (pole pro prevod-<klíč>.npz, zpráva)."""
    k = Kostra([str(x) for x in z['kosti']], z['rodic'], na_hru(z['hlavy']))
    over_orientaci(k)
    mapa = mapa_dilu(k.kosti, k.rodic)
    konce = konce_kosti(k)
    poza = tela.poza_pro(pohlavi)
    site = {}
    for u in ('H',) + UROVNE:
        polohy, troj, vahy = bez_volnych(na_hru(z[f'{u}_polohy']), z[f'{u}_troj'].astype(np.int64), z[f'{u}_vahy'])
        site[u] = {'polohy': polohy, 'troj': troj, 'uv': z[f'{u}_uv'],
                   'material': z[f'{u}_material'].astype(np.int64), 'vahy': vahy}
        if np.abs(site[u]['vahy'].sum(axis=1) - 1.0).max() > 1e-4:
            raise ChybaPrevodu(f'Váhy úrovně {u} nemají součet 1.')
    vyska_puvodni = float(np.ptp(site['H']['polohy'][:, 1]))

    # Úhel stehen závisí na měřítku a to (nepatrně) na úhlu stehen: několik kroků pevného bodu.
    meritko = 1.0
    for _ in range(8):
        stehno_ven = uhly_stehen(poza, k, konce, meritko)
        R, t, zkrut = pozuj(k, konce, poza, stehno_ven)
        klid = tela.lbs(site['H']['polohy'], site['H']['vahy'], R, t)
        nove, posun = vyrovnani(klid, k, tela.otoc_kosti(R, t, k.hlavy))
        hotovo = abs(nove - meritko) < 1e-13
        meritko = nove
        if hotovo:
            break
    stehno_ven = uhly_stehen(poza, k, konce, meritko)
    R, t, zkrut = pozuj(k, konce, poza, stehno_ven)
    klid = tela.lbs(site['H']['polohy'], site['H']['vahy'], R, t)
    hlavy_klid = tela.otoc_kosti(R, t, k.hlavy)
    meritko, posun = vyrovnani(klid, k, hlavy_klid)

    def ven(p):
        return meritko * p + posun

    pole = {}
    vystup = {}
    for u, s in site.items():
        P = ven(tela.lbs(s['polohy'], s['vahy'], R, t))
        W11 = vahy_dilu(s['vahy'], mapa)
        kosti, vahy = tela.kvantizuj_vahy(W11)
        vystup[u] = {'polohy': P, 'troj': s['troj'], 'W11': W11}
        pole.update({f'{u}_polohy': P, f'{u}_troj': s['troj'].astype(np.int32), f'{u}_uv': s['uv'],
                     f'{u}_material': s['material'].astype(np.int32), f'{u}_vahy11': W11,
                     f'{u}_kosti': kosti, f'{u}_vahy': vahy})
    hlavy = ven(hlavy_klid)
    kostra = {'panev': hlavy[k.i('Bip01 Pelvis')], 'pas': hlavy[k.i('Bip01 Spine')], 'krk': hlavy[k.i('Bip01 Neck')]}
    for s in (1, -1):
        for bod, kost in (('rameno', 'UpperArm'), ('loket', 'Forearm'), ('zapesti', 'Hand'), ('kycel', 'Thigh'),
                          ('koleno', 'Calf'), ('kotnik', 'Foot')):
            kostra[f'{bod}{s}'] = hlavy[k.i(k.strana(s, kost))]
    kostra['oko1'], kostra['oko-1'] = hlavy[k.i('Bip01 LEye')], hlavy[k.i('Bip01 REye')]
    jmena_materialu = [str(m) for m in z['materialy']]
    hlava_mat = [i for i, m in enumerate(jmena_materialu) if m.endswith('_head')]
    H = vystup['H']
    vrcholy_hlavy = np.unique(H['troj'][np.isin(site['H']['material'], hlava_mat)])
    kostra['temeno'] = H['polohy'][vrcholy_hlavy[np.argmax(H['polohy'][vrcholy_hlavy, 1])]]
    prsty = [hlavy[k.i(k.strana(-1, f'Finger{p}'))] for p in (1, 2, 3, 4)]
    kostra['dlan-1'] = 0.5 * (hlavy[k.i('Bip01 R Hand')] + np.mean(prsty, axis=0))
    dlan_normala = R[k.i('Bip01 R Hand')] @ normala_dlane(k, k.hlavy, -1)
    L0 = vystup['L0']
    dil = tela.dily_vrcholu(L0['W11'])
    stred, rozmer, faktor = tela.kvadry_dilu(L0['polohy'], dil)
    podil = tela.podil_v_kvadrech(L0['polohy'], dil, stred, rozmer)
    jmena_kostry = list(tela.JMENA_KOSTRY)
    pole.update({'kostra_jmena': np.array(jmena_kostry), 'kostra': np.array([kostra[j] for j in jmena_kostry]),
                 'dily_stred': stred, 'dily_rozmer': rozmer, 'dily_faktor': faktor, 'dlan_normala': dlan_normala,
                 'meritko': np.array(meritko), 'posun': posun, 'R': R, 't': t,
                 'materialy': np.array(jmena_materialu), 'textury': z['textury']})
    vyska = float(H['polohy'][:, 1].max())
    zprava = {
        'vyska_puvodni': round(vyska_puvodni, 4), 'vyska': round(vyska, 4), 'meritko': round(meritko, 6),
        'stehno_ven': {str(s): round(u, 3) for s, u in stehno_ven.items()},
        'zkrut_predlokti': {str(s): round(u, 1) for s, u in zkrut.items()},
        'kotnik_pod_kycli': {str(s): round(s * float(kostra[f'kotnik{s}'][0] - kostra[f'kycel{s}'][0]), 5)
                             for s in (1, -1)},
        'kostra': {j: np.round(kostra[j], 4).tolist() for j in jmena_kostry},
        'trojuhelniky': {u: int(len(vystup[u]['troj'])) for u in vystup},
        'vrcholy': {u: int(len(vystup[u]['polohy'])) for u in vystup},
        'materialy': {u: {jmena_materialu[i]: int(n) for i, n in
                          enumerate(np.bincount(site[u]['material'], minlength=len(jmena_materialu)))}
                      for u in site},
        'odchylka_mm': {u: [round(1000 * x, 1) for x in odchylka(vystup['H'], vystup[u])] for u in UROVNE},
        'kvadry_podil': {DILY[d]: round(float(podil[d]), 3) for d in range(len(DILY))},
        'kvadry_faktor': {DILY[d]: round(float(faktor[d]), 3) for d in range(len(DILY))},
        'nesymetrie_kostry_mm': round(1000 * max(
            float(np.abs(kostra[f'{b}1'] * [-1, 1, 1] - kostra[f'{b}-1']).max())
            for b in ('rameno', 'loket', 'zapesti', 'kycel', 'koleno', 'kotnik', 'oko')), 1),
    }
    return pole, zprava


def zpracuj(cil, manifest, jen=None, bpy_python=None, vypis=print):
    cil = Path(cil)
    zdroje, mezi = cil / 'zdroje', cil / 'mezi'
    if bpy_python is not None:
        prikaz = [str(bpy_python), '-I', str(BLENDER_SKRIPT), '--site', '--cil', str(cil)]
        if jen is not None:
            prikaz += ['--jen', jen]
        vysledek = subprocess.run(prikaz, capture_output=True, text=True)
        if vysledek.returncode != 0:
            raise ChybaPrevodu('Blender skončil chybou:\n' + vysledek.stdout[-3000:] + vysledek.stderr[-3000:])
        for radek in vysledek.stdout.splitlines():
            if ' trojúhelníků' in radek:
                vypis(radek)
    cesta_zpravy = mezi / 'prevod-zprava.json'
    zprava = {'verze': VERZE_ZPRAVY, 'revize': manifest['revize'], 'postavy': {}}
    if jen is not None and cesta_zpravy.is_file():
        zprava = json.loads(cesta_zpravy.read_text(encoding='utf-8'))
    for klic, postava in sorted(manifest['postavy'].items()):
        if jen is not None and klic != jen:
            continue
        z = nacti_bpy(mezi / f'bpy-{klic}.npz', manifest, zdroje, klic)
        pole, zprava_postavy = preved_postavu(z, postava['pohlavi'])
        pole['vstup'] = np.array(npz.otisk_vstupu([mezi / f'bpy-{klic}.npz'] + sorted(
            (KOREN / 'tools' / 'postavy_rb').glob('*.py')) + [KOREN / 'tools' / 'postavy_mh' / 'telo.py']))
        npz.uloz_npz(mezi / f'prevod-{klic}.npz', pole)
        zprava['postavy'][klic] = {'zaklad': postava['zaklad'], 'role': postava['role'], **zprava_postavy}
        p = zprava_postavy
        vypis(f'{klic}: výška {p["vyska"]:.3f} m (podklad {p["vyska_puvodni"]:.3f}), '
              f'trojúhelníky {p["trojuhelniky"]}, odchylka L0/L1/L2 p95 '
              f'{"/".join(str(p["odchylka_mm"][u][1]) for u in UROVNE)} mm, zkrut předloktí {p["zkrut_predlokti"]}')
    npz.zapis_atomicky(cesta_zpravy, (json.dumps(zprava, ensure_ascii=False, indent=2, sort_keys=True) + '\n')
                       .encode('utf-8'))
    return zprava


def main(argv=None):
    parser = argparse.ArgumentParser(description='Převod postav Rocketbox do klidové pózy hry (E145).')
    parser.add_argument('--cil', type=Path, default=CIL)
    parser.add_argument('--manifest', type=Path, default=stahni.MANIFEST)
    parser.add_argument('--bpy-python', type=Path, help='Python s modulem bpy 5.3.0 (spustí Blender)')
    parser.add_argument('--jen', help='jen jedna postava podle klíče v manifestu')
    args = parser.parse_args(argv)
    try:
        manifest = stahni.nacti_manifest(args.manifest)
        if args.jen is not None and args.jen not in manifest['postavy']:
            raise ChybaPrevodu(f'Postava {args.jen} v manifestu není.')
        zpracuj(args.cil, manifest, jen=args.jen, bpy_python=args.bpy_python)
    except (ChybaPrevodu, stahni.ChybaPodkladu, tela.ChybaDat) as chyba:
        print(f'Chyba: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
