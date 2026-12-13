"""Hlavní postava z MakeHuman (E144, krok 5).

Hrdina má pevné sítě bez vazby: každý kus se přesně napasuje vzorcem mhclo na tělo typu `hrdina`
a přepózuje se jeho kostmi. Dvě varianty:

- `tricko` (výchozí): bunda z ostrovů UV male_casualsuit05 (15 ostrovů bundy, ostrovy košile a kalhot
  se smažou), tričko a džíny z male_casualsuit06 bez potisku (textura _dye nemá logo);
- `kosile` (náhradní): celý male_casualsuit05, tmavá košile (proužky se v textuře vyhladí).

Úrovně L0 a L1 zjednoduší Blender (stejně jako kusy chodců), skořápku vlasů L1/L2 a obálku L2 také.
Pak se v klidové póze:

1. tričko (a džíny) blíž než 3 mm k bundě nebo vně bundy posune o 2 mm dovnitř pod bundu;
2. smažou se trojúhelníky trička, košile, džínů, bot a těla, které nejsou vidět z žádného
   z 1 392 paprsků zvenku (`kusy.paprsky_zvenku`: 88 různých směrů pohledu; paprsky stejného směru
   se liší jen počátkem, proto se každý směr počítá jako hustý pravoúhlý průmět s pixelem 3 mm, tedy
   paprsek na každý pixel). K viditelným se přidá jejich okolí přes sdílené vrcholy (rezerva proti
   dírám mezi směry).

Výsledek: `hrdina-<varianta>.npz` v mezivýsledcích (sítě L0, L1, L2 po kusech s UV, skupinou, váhami)
a `hrdina-zprava.json` s počty trojúhelníků.
"""

import json
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from . import kusy as kusy_mh
from . import npz
from . import pack as packy
from . import telo as tela_mh

VARIANTY = ('tricko', 'kosile')
# Kusy hrdiny: jméno → (soubor .pack, druh, výběr skupin ze zdroje nebo None = všechny, přejmenování skupin)
KUSY = {
    'bunda': ('outfit_male_casualsuit05', 'obleceni', ('lem', 'vrsek', 'rukav'), {}),
    'kosile': ('outfit_male_casualsuit05', 'obleceni', ('tricko',), {}),
    'dziny05': ('outfit_male_casualsuit05', 'obleceni', ('kalhoty',), {}),
    'tricko': ('outfit_male_casualsuit06', 'obleceni', ('vrsek',), {'vrsek': 'tricko'}),
    'dziny': ('outfit_male_casualsuit06', 'obleceni', ('kalhoty',), {}),
    'boty': ('shoes_shoes05', 'boty', None, {}),
    'vlasy': ('hair_short02', 'vlasy', None, {}),
    'oci': ('eyes_low-poly', 'oci', None, {}),
}
POLOZKA_SOUBORU = {'outfit_male_casualsuit05': 'casualsuit05', 'outfit_male_casualsuit06': 'casualsuit06',
                   'shoes_shoes05': 'shoes05', 'hair_short02': 'short02', 'eyes_low-poly': 'oci'}
SLOZENI = {
    'tricko': ('bunda', 'tricko', 'dziny', 'boty', 'vlasy', 'oci'),
    'kosile': ('bunda', 'kosile', 'dziny05', 'boty', 'vlasy', 'oci'),
}
# Cíle zjednodušení (před mazáním neviditelných trojúhelníků)
CILE = {
    'bunda': {'L0': 1150, 'L1': 360},
    'tricko': {'L0': 900, 'L1': 220},
    'kosile': {'L0': 410, 'L1': 150},  # 430 dávalo oblečení L0 2 209 > 2 200
    'dziny': {'L0': 720, 'L1': 240},
    'dziny05': {'L0': 720, 'L1': 240},
    'boty': {'L0': 250, 'L1': 160},
    'vlasy': {'L0': 800, 'L1': 300, 'L2': 120},
    'oci': {'L0': 172, 'L1': 48},
}
OBALKA_CIL = 700
STROPY = {'L0': 6000, 'L1': 2400, 'L2': 1000}
STROP_OBLECENI = {'L0': 2200, 'L1': 750}
# Vrstvy, ze kterých se mažou neviditelné trojúhelníky (bunda, vlasy a oči zůstanou celé).
MAZAT = ('telo', 'tricko', 'kosile', 'dziny', 'dziny05', 'boty')
POD_BUNDOU = ('tricko', 'kosile', 'dziny', 'dziny05')
BLIZ_NEZ = 0.003  # tričko blíž než 3 mm k bundě
POSUN_DOVNITR = 0.002  # se posune o 2 mm dovnitř
DOSAH_POSUNU = 0.04  # vně bundy jen do 4 cm od ní (dál už to není místo pod bundou)
PIXEL_VIDITELNOSTI = {'L0': 0.003, 'L1': 0.006}
OKOLI_VIDITELNOSTI = {'L0': 1, 'L1': 1}
# Druhy kusů, jejichž trojúhelníky se otočí lícem ven (kusy.otocit_ven, stejně jako u chodců).
OTACET = ('obleceni', 'boty', 'oci')
# Na L1 (proxy741 je hrubší než síť látky) se smažou trojúhelníky těla v oblasti deleteVerts kusu, které leží
# celé pod jeho povrchem (do hloubky SKRYT_HLOUBKA): jejich střed jinak prostupuje hrubou látkou v rozkroku.
SKRYT_POD_LATKOU = ('L1',)
SKRYT_HLOUBKA = 0.03
# Obálka L2: trojúhelník s vahou kostí ruky a prstů nad touto mezí nedostane barvu kalhot (prsty u stehna).
RUKA_NE_KALHOTY = 0.5


@dataclass
class KusHrdiny:
    """Plná síť kusu napasovaná na tělo hrdiny."""

    jmeno: str
    druh: str
    polohy_a: np.ndarray
    polohy: np.ndarray
    troj: np.ndarray
    troj_uv: np.ndarray
    uv: np.ndarray
    ostrov: np.ndarray
    skupina: np.ndarray
    W53: np.ndarray
    skryte_hm08: np.ndarray


def pocet_ostrovu(polozka, skupiny):
    """Kolik ostrovů UV položky (podle tabulky v manifestu) patří do vybraných skupin."""
    return sum(1 for skupina, _ in polozka.ostrovy if skupina in skupiny)


def vyber_trojuhelniku(troj, vyber):
    """Podsíť: jen vybrané trojúhelníky, vrcholy přečíslované podle prvního použití v pořadí indexů."""
    t = troj[vyber]
    pouzite = np.unique(t)
    nove = np.full(int(troj.max()) + 1, -1, dtype=np.int64)
    nove[pouzite] = np.arange(len(pouzite))
    return pouzite, nove[t]


def kus_z_packu(jmeno, pack, polozka, rig, telo, skupiny=None, prejmenovat=None):
    """Přesné napasování kusu na tělo hrdiny (A-póza a klidová póza) a výběr ostrovů podle skupin."""
    W53 = packy.prenes_vahy(pack, rig.W)
    a = packy.napasuj(pack, telo.hm08_a / tela_mh.DECIMETR) * tela_mh.DECIMETR
    troj, troj_uv = packy.trojuhelniky(pack)
    ostrov = kusy_mh.ostrovy_uv(troj_uv, len(pack.uv))
    if polozka is not None:
        skupina = kusy_mh.skupiny_ostrovu(polozka, ostrov).astype(np.int64)
    else:
        skupina = np.full(len(troj), kusy_mh.SKUPINA['oboci'], dtype=np.int64)
    vyber = np.ones(len(troj), dtype=bool)
    if skupiny is not None:
        vyber = np.isin(skupina, [kusy_mh.SKUPINA[s] for s in skupiny])
    for stara, nova in (prejmenovat or {}).items():
        skupina[skupina == kusy_mh.SKUPINA[stara]] = kusy_mh.SKUPINA[nova]
    pouzite, t = vyber_trojuhelniku(troj, vyber)
    polohy_a = a[pouzite]
    W = W53[pouzite]
    druh = polozka.druh if polozka is not None else 'karty'
    return KusHrdiny(jmeno=jmeno, druh=druh, polohy_a=polohy_a, polohy=telo.klid(polohy_a, W), troj=t,
                     troj_uv=troj_uv[vyber], uv=pack.uv, ostrov=ostrov[vyber], skupina=skupina[vyber], W53=W,
                     skryte_hm08=np.unique(pack.skryte) if druh in ('obleceni', 'boty')
                     else np.zeros(0, dtype=np.int64))


def kus_do_npz(k):
    return {'polohy_a': k.polohy_a, 'polohy': k.polohy, 'troj': k.troj.astype(np.int32),
            'troj_uv': k.troj_uv.astype(np.int32), 'uv': k.uv, 'ostrov': k.ostrov.astype(np.int32),
            'skupina': k.skupina.astype(np.uint8), 'W53': k.W53, 'skryte_hm08': k.skryte_hm08.astype(np.int64),
            'jmeno': np.array(k.jmeno), 'druh': np.array(k.druh)}


def kus_z_npz(d):
    return KusHrdiny(jmeno=str(d['jmeno']), druh=str(d['druh']), polohy_a=d['polohy_a'], polohy=d['polohy'],
                     troj=d['troj'].astype(np.int64), troj_uv=d['troj_uv'].astype(np.int64), uv=d['uv'],
                     ostrov=d['ostrov'].astype(np.int64), skupina=d['skupina'].astype(np.int64), W53=d['W53'],
                     skryte_hm08=d['skryte_hm08'])


def nacti_hrdinu(mezi, typy):
    typ = next(t for t in typy if t.id == 'hrdina')
    return kusy_mh.nacti_telo_typu(Path(mezi) / 'telo-hrdina.npz', typ), typ


def priprav(data, mezi, manifest, polozky, podklady, overene, typy, vypis=print):
    """První fáze: kusy hrdiny přesně napasované na typ hrdina, vstup obálky a plán pro Blender."""
    mezi = Path(mezi)
    telo, _ = nacti_hrdinu(mezi, typy)
    otisky = {}
    packy_ = {}
    pocet = len(podklady.sit.v)
    kusy = {}
    for jmeno, (soubor, druh, skupiny, prejmenovat) in KUSY.items():
        if soubor not in packy_:
            packy_[soubor] = kusy_mh.nacti_pack_overeny(Path(data), soubor, overene, otisky, pocet)
        polozka = polozky[POLOZKA_SOUBORU[soubor]]
        kusy[jmeno] = kus_z_packu(jmeno, packy_[soubor], polozka, podklady.rig, telo, skupiny, prejmenovat)
        npz.uloz_npz(mezi / f'hrdina-zdroj-{jmeno}.npz', kus_do_npz(kusy[jmeno]))
    tela_npz = npz.nacti_npz(mezi / 'tela-topologie.npz')
    topo0_troj = tela_npz['male1591_troj'].astype(np.int32)
    npz.uloz_npz(mezi / 'hrdina-obalka-telo.npz', {'L0_a': telo.L0_a, 'troj': topo0_troj})
    plan = {'verze': 'hrdina-1', 'kusy': [], 'obalky': []}
    for jmeno, k in sorted(kusy.items()):
        plan['kusy'].append({'jmeno': f'hrdina-{jmeno}', 'druh': k.druh, 'cile': CILE[jmeno]})
    for varianta, slozeni in SLOZENI.items():
        obleceni = [k for k in slozeni if KUSY[k][1] == 'obleceni']
        plan['obalky'].append({'jmeno': f'hrdina-obalka-{varianta}', 'obleceni': [f'hrdina-{k}' for k in obleceni],
                               'boty': 'hrdina-boty', 'cil': OBALKA_CIL})
    plan['vstupy'] = dict(sorted(otisky.items()))
    text = json.dumps(plan, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    npz.zapis_atomicky(mezi / 'hrdina-plan.json', text.encode('utf-8'))
    for jmeno, k in sorted(kusy.items()):
        vypis(f'hrdina {jmeno:8s} {len(k.troj):6d} trojúhelníků, {int(np.unique(k.ostrov).size):3d} ostrovů UV')
    return plan, kusy, telo


# ----------------------------------------------------------------------- viditelnost ---

def smery_pohledu():
    """Různé směry 1 392 paprsků zvenku (kusy.paprsky_zvenku), zaokrouhlené a bez opakování."""
    _, smery = kusy_mh.paprsky_zvenku()
    _, prvni = np.unique(np.round(smery, 9), axis=0, return_index=True)
    return smery[np.sort(prvni)]


def viditelne(casti, smery, pixel):
    """Které trojúhelníky částí [(P, troj)] jsou v některém pravoúhlém průmětu ve směru d nejblíž
    pozorovateli (paprsek na každý pixel). Vrací seznam polí bool po částech."""
    A = np.concatenate([p for p, _ in casti])
    posuny = np.cumsum([0] + [len(p) for p, _ in casti[:-1]])
    T = np.concatenate([np.asarray(t, dtype=np.int64) + o for (_, t), o in zip(casti, posuny)])
    vid = np.zeros(len(T), dtype=bool)
    for d in smery:
        e1, e2 = kusy_mh.baze_kolma(d)
        x, y, h = A @ e1, A @ e2, -(A @ d)
        x0, y0 = x.min() - pixel, y.min() - pixel
        sirka = int(math.ceil((x.max() - x0) / pixel)) + 2
        vyska = int(math.ceil((y.max() - y0) / pixel)) + 2
        mapa = kusy_mh.id_mapa(x, y, h, T, x0, y0, pixel, sirka, vyska).ravel()
        vid[mapa[mapa >= 0]] = True
    meze = np.cumsum([0] + [len(t) for _, t in casti])
    return [vid[meze[i]:meze[i + 1]] for i in range(len(casti))]


def rozsir(troj, maska, kol=1):
    """Přidá k masce trojúhelníky, které s ní sdílejí vrchol (kol krát)."""
    maska = maska.copy()
    for _ in range(kol):
        vrcholy = np.zeros(int(troj.max()) + 1, dtype=bool)
        vrcholy[troj[maska].ravel()] = True
        maska |= vrcholy[troj].any(axis=1)
    return maska


def otoc_ven(sit, P_telo, troj_telo):
    """Otočí trojúhelníky sítě lícem ven (kusy.otocit_ven) i s rohovými UV. Vrací počet otočených."""
    otocit = kusy_mh.otocit_ven(sit.polohy, sit.troj, P_telo, troj_telo)
    sit.troj = np.where(otocit[:, None], sit.troj[:, ::-1], sit.troj)
    if sit.uv_rohy is not None:
        sit.uv_rohy = np.where(otocit[:, None, None], sit.uv_rohy[:, ::-1], sit.uv_rohy)
    return int(otocit.sum())


def telo_pod_latkou(P_telo, troj_telo, kandidati, P_kus, troj_kus, hloubka=SKRYT_HLOUBKA):
    """Kandidátní trojúhelníky těla, jejichž všechny vrcholy leží pod povrchem kusu (0 až `hloubka`)."""
    pod = np.zeros(len(troj_telo), dtype=bool)
    if not kandidati.any() or not len(troj_kus):
        return pod
    vrcholy = np.unique(troj_telo[kandidati])
    d = np.full(len(P_telo), np.inf)
    d[vrcholy] = kusy_mh.znamenkova_vzdalenost(P_telo[vrcholy], P_kus, troj_kus)
    uvnitr = (d < 0) & (d > -hloubka)
    pod[kandidati] = uvnitr[troj_telo[kandidati]].all(axis=1)
    return pod


def vaha_ruky(W53, jmena):
    """Součet vah kostí ruky a prstů (hand_*, thumb_*, … pinky_*) pro každý vrchol."""
    sloupce = [j for j, jmeno in enumerate(jmena) if jmeno.startswith(('hand_',) + tela_mh.PRSTY)]
    return W53[:, sloupce].sum(axis=1)


ZA_BUNDOU = 0.02  # bunda do 2 cm za prvním zásahem: paprsek trefil místo, které má bunda zakrývat


def prosvitani_pod_bundou(site, pocatky, smery, pod=('telo',) + POD_BUNDOU, za=ZA_BUNDOU):
    """Paprsky, které jako první trefí tělo nebo vrstvu pod bundou v místě zakrytém bundou.

    site: {kus: (P, troj)} jedné úrovně. Místo je zakryté bundou, když tentýž paprsek trefí bundu nejvýš
    `za` za prvním zásahem (tričko nebo kůže prostupuje bundou). Pohled do rozepnuté bundy na tričko
    se nepočítá: bunda je za ním až zády. Vrací pole bool po paprscích.
    """
    jmena = sorted(site)
    A = np.concatenate([site[k][0][site[k][1][:, 0]] for k in jmena])
    B = np.concatenate([site[k][0][site[k][1][:, 1]] for k in jmena])
    C = np.concatenate([site[k][0][site[k][1][:, 2]] for k in jmena])
    kus = np.concatenate([np.full(len(site[k][1]), i) for i, k in enumerate(jmena)])
    t, idx = kusy_mh.vrhni_paprsky(pocatky, smery, A, B, C)
    Pb, Tb = site['bunda']
    t_b, _ = kusy_mh.vrhni_paprsky(pocatky, smery, Pb[Tb[:, 0]], Pb[Tb[:, 1]], Pb[Tb[:, 2]])
    prvni = np.where(idx >= 0, kus[np.maximum(idx, 0)], -1)
    pod_i = [i for i, k in enumerate(jmena) if k in pod]
    return np.isin(prvni, pod_i) & np.isfinite(t_b) & (t_b - t < za)


# Husté pravoúhlé průměty pro kontrolu prosvítání (prosvitani_rastrem): 16 vodorovných a 8 šikmých směrů shora.
SMERY_RASTRU = np.array([[-math.sin(a) * math.cos(s), -math.sin(s), -math.cos(a) * math.cos(s)]
                         for s, n in ((0.0, 16), (math.radians(30), 8))
                         for a in np.linspace(0, 2 * math.pi, n, endpoint=False)])
PIXEL_RASTRU = 0.002


def prosvitani_rastrem(site, smery=SMERY_RASTRU, pixel=PIXEL_RASTRU, pod=('telo',) + POD_BUNDOU, za=ZA_BUNDOU):
    """Jako prosvitani_pod_bundou, ale paprsek na každý pixel 2 mm pravoúhlých průmětů ze směrů `smery`.

    Paprsky z kusy.paprsky_zvenku se sbíhají k ose postavy a skvrnu 1 × 4 cm u ramene minuly. Vrací body
    povrchu (N, 3) v pixelech, kde je první tělo nebo vrstva pod bundou a bunda leží nejvýš `za` za ní.
    """
    jmena = sorted(site)
    A = np.concatenate([site[k][0] for k in jmena])
    posuny = np.cumsum([0] + [len(site[k][0]) for k in jmena[:-1]])
    T = np.concatenate([np.asarray(site[k][1], dtype=np.int64) + o for k, o in zip(jmena, posuny)])
    kus = np.concatenate([np.full(len(site[k][1]), i) for i, k in enumerate(jmena)])
    pod_i = [i for i, k in enumerate(jmena) if k in pod]
    Pb, Tb = site['bunda']
    body = []
    for d in smery:
        e1, e2 = kusy_mh.baze_kolma(d)
        x, y, h = A @ e1, A @ e2, -(A @ d)
        x0, y0 = x.min() - pixel, y.min() - pixel
        sirka = int(math.ceil((x.max() - x0) / pixel)) + 2
        vyska = int(math.ceil((y.max() - y0) / pixel)) + 2
        H = kusy_mh.vyskova_mapa(x, y, h, T, x0, y0, pixel, sirka, vyska).ravel()
        idm = kusy_mh.id_mapa(x, y, h, T, x0, y0, pixel, sirka, vyska).ravel()
        H_b = kusy_mh.vyskova_mapa(Pb @ e1, Pb @ e2, -(Pb @ d), Tb, x0, y0, pixel, sirka, vyska).ravel()
        prvni = np.where(idm >= 0, kus[np.maximum(idm, 0)], -1)
        with np.errstate(invalid='ignore'):
            vadne = np.nonzero(np.isin(prvni, pod_i) & np.isfinite(H_b) & (H - H_b < za))[0]
        j, i = np.divmod(vadne, sirka)
        body.append(np.outer(x0 + (i + 0.5) * pixel, e1) + np.outer(y0 + (j + 0.5) * pixel, e2)
                    - np.outer(H[vadne], d))
    return np.concatenate(body) if body else np.zeros((0, 3))


def posun_pod_bundu(P, P_bunda, troj_bunda, P_telo, troj_telo, bliz=BLIZ_NEZ, posun=POSUN_DOVNITR,
                    dosah=DOSAH_POSUNU):
    """Vrcholy blíž než `bliz` k bundě nebo vně bundy (do `dosah`) posune pod bundu.

    Směr dovnitř je od nejbližšího bodu bundy k nejbližšímu bodu těla. Vrchol vně bundy se přesune
    na `posun` pod její povrch, vrchol pod bundou blíž než `bliz` o `posun` dál dovnitř.
    Vrací nové polohy a počet posunutých vrcholů.
    """
    P = P.copy()
    t, s, u, d = kusy_mh.nejblizsi_trojuhelniky(P, P_bunda, troj_bunda)
    tk = troj_bunda[t]
    q = (1 - s - u)[:, None] * P_bunda[tk[:, 0]] + s[:, None] * P_bunda[tk[:, 1]] + u[:, None] * P_bunda[tk[:, 2]]
    tb, sb, ub, _ = kusy_mh.nejblizsi_trojuhelniky(q, P_telo, troj_telo)
    tk = troj_telo[tb]
    b = (1 - sb - ub)[:, None] * P_telo[tk[:, 0]] + sb[:, None] * P_telo[tk[:, 1]] + ub[:, None] * P_telo[tk[:, 2]]
    dovnitr = b - q
    delka = np.linalg.norm(dovnitr, axis=1)
    dovnitr = dovnitr / np.maximum(delka, 1e-9)[:, None]
    vne = ((P - q) * dovnitr).sum(axis=1) < 0  # na straně bundy dál od těla
    hloubka = ((P - q) * dovnitr).sum(axis=1)  # kladná pod bundou
    vyber_vne = vne & (d < dosah)
    vyber_bliz = ~vne & (hloubka < bliz)
    # pod povrch, ale ne hlouběji než do poloviny mezery k tělu
    cil = np.minimum(posun, 0.5 * delka)
    P[vyber_vne] = q[vyber_vne] + dovnitr[vyber_vne] * cil[vyber_vne, None]
    P[vyber_bliz] = P[vyber_bliz] + dovnitr[vyber_bliz] * np.minimum(posun, np.maximum(0.5 * delka - hloubka,
                                                                                       0.0))[vyber_bliz, None]
    return P, int(vyber_vne.sum() + vyber_bliz.sum())


# Body uvnitř trojúhelníků (mřížka po čtvrtinách hran, 15 bodů), které hlídá posun_trojuhelniku_pod_bundu.
VZORKY_TROJ = kusy_mh.vahy_mrizky(4)
DOSAH_TROJ = 0.01  # bunda do 1 cm od bodu podél jeho normály
STROP_TROJ = 0.015  # vrchol se posune nejvýš o 15 mm
# Tělo pod bundou: stačí 1,5 mm pod povrchem bundy (vidět je jen tam, kde jí prostupuje).
BLIZ_TELA = 0.001
POSUN_TELA = 0.0015


LIMEC_NAD = 1.50  # výška (m), nad kterou posun_trojuhelniku_pod_bundu nehýbe límcem trička a košile
PREVRACENI_TROJ = 0.5  # kosinus největšího stočení trojúhelníku posunem pod bundu (60°)


def posun_trojuhelniku_pod_bundu(P, troj, P_bunda, troj_bunda, bliz=BLIZ_NEZ, posun=POSUN_DOVNITR, dosah=DOSAH_TROJ,
                                 kol=6, strop=STROP_TROJ, pevne=None):
    """Posune pod bundu i vnitřek trojúhelníků, nejen vrcholy (posun_pod_bundu).

    Hrubé tričko L1 mělo vrcholy 2 mm pod bundou, ale mezi nimi prostupovalo záhybem bundy u pravého
    ramene až o 6 mm (tmavá skvrnka na žluté bundě). Z bodu VZORKY_TROJ každého trojúhelníku se vrhne
    paprsek podél normály sítě n (síť je otočená lícem ven) od −`dosah` do +`dosah`; zasáhne-li bundu ve
    výšce h nad bodem (záporná: bod je vně bundy) a h < `bliz`, posunou se vrcholy trojúhelníku o
    `posun` − h proti n. Směr nebere normálu bundy (lem a podšívka) ani směr k tělu (u lemu vede k ruce).
    Vrchol bere největší potřebný posun, celkem nejvýš `strop`; `pevne` (bool po vrcholech) se nehýbou a stejně
    zůstanou vrcholy trojúhelníků, které by se posunem stočily o víc než 60° (PREVRACENI_TROJ).
    Vrací nové polohy a počet posunutých vrcholů.
    """
    P = np.array(P, dtype=np.float64)
    troj = np.asarray(troj, dtype=np.int64)
    if not len(troj) or not len(troj_bunda):
        return P, 0
    celkem = np.zeros(len(P))
    pohnute = np.zeros(len(P), dtype=bool)
    pevne = np.zeros(len(P), dtype=bool) if pevne is None else np.array(pevne, dtype=bool)
    ktery = np.repeat(np.arange(len(troj)), len(VZORKY_TROJ))
    A, B, C = P_bunda[troj_bunda[:, 0]], P_bunda[troj_bunda[:, 1]], P_bunda[troj_bunda[:, 2]]
    for _ in range(kol):
        N = kusy_mh.normaly_vrcholu(P, troj)
        body = np.einsum('sk,tkd->tsd', VZORKY_TROJ, P[troj]).reshape(-1, 3)
        n = np.einsum('sk,tkd->tsd', VZORKY_TROJ, N[troj]).reshape(-1, 3)
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-300)
        _, _, _, d = kusy_mh.nejblizsi_trojuhelniky(body, P_bunda, troj_bunda)
        blizko = np.nonzero(d < dosah)[0]
        if not len(blizko):
            break
        t, _ = kusy_mh.vrhni_paprsky(body[blizko] - dosah * n[blizko], n[blizko], A, B, C, davka=64)
        h = t - dosah
        vadne_b = np.isfinite(t) & (t < 2 * dosah) & (h < bliz)
        if not vadne_b.any():
            break
        vadne = blizko[vadne_b]
        potreba = posun - h[vadne_b]
        v = troj[ktery[vadne]].ravel()
        p3, n3 = np.repeat(potreba, 3), np.repeat(n[vadne], 3, axis=0)
        poradi = np.lexsort((p3, v))
        posledni = poradi[np.r_[np.nonzero(v[poradi][1:] != v[poradi][:-1])[0], len(poradi) - 1]]
        cil = v[posledni]
        hh = np.minimum(p3[posledni], strop - celkem[cil])
        for _ in range(8):
            # trojúhelník, který by se posunem převrátil nebo stočil o víc než PREVRACENI_TROJ (tenký stojáček
            # límce košile nad límcem bundy), zůstane na místě i s vrcholy
            hh[pevne[cil]] = 0.0
            Q = P.copy()
            Q[cil] -= n3[posledni] * hh[:, None]
            stara = np.cross(P[troj[:, 1]] - P[troj[:, 0]], P[troj[:, 2]] - P[troj[:, 0]])
            nova = np.cross(Q[troj[:, 1]] - Q[troj[:, 0]], Q[troj[:, 2]] - Q[troj[:, 0]])
            skalar = (stara * nova).sum(axis=1)
            mez = PREVRACENI_TROJ * np.linalg.norm(stara, axis=1) * np.linalg.norm(nova, axis=1)
            stoceno = skalar < mez
            if not stoceno.any():
                break
            pevne[troj[stoceno].ravel()] = True
        if hh.max() <= 1e-6:
            break
        P = Q
        celkem[cil] += hh
        pohnute[cil[hh > 1e-6]] = True
    return P, int(pohnute.sum())


# ------------------------------------------------------------------- druhá fáze ---

@dataclass
class Sit:
    """Pevná síť jednoho kusu hrdiny na jedné úrovni (rohové UV, skupina a ostrov po trojúhelnících)."""

    polohy: np.ndarray
    troj: np.ndarray
    uv_rohy: np.ndarray  # (T, 3, 2) nebo None
    skupina: np.ndarray  # (T,)
    W53: np.ndarray

    def vyber(self, maska):
        pouzite, t = vyber_trojuhelniku(self.troj, maska)
        return Sit(self.polohy[pouzite], t, None if self.uv_rohy is None else self.uv_rohy[maska],
                   self.skupina[maska], self.W53[pouzite])


def nacti_bpy_hrdiny(mezi, jmeno):
    cesta = Path(mezi) / f'bpy-{jmeno}.npz'
    if not cesta.is_file():
        raise kusy_mh.ChybaKusu(f'Chybí {cesta.name}. Spusťte `sestav.py hrdina` s Blenderem.')
    return npz.nacti_npz(cesta)


def sit_z_bpy(b, uroven, zdroj, telo):
    """Síť úrovně z výsledku Blenderu: skupina z ostrova zdroje, váhy z nejbližšího trojúhelníku zdroje
    v klidové póze."""
    P = b[f'{uroven}_polohy']
    troj = b[f'{uroven}_troj'].astype(np.int64)
    uv = b.get(f'{uroven}_uv')
    if f'{uroven}_ostrov' in b:
        ostrov = b[f'{uroven}_ostrov'].astype(np.int64)
        skupina_ostrova = np.zeros(int(zdroj.ostrov.max()) + 1, dtype=np.int64)
        skupina_ostrova[zdroj.ostrov] = zdroj.skupina
        skupina = skupina_ostrova[ostrov]
    else:
        skupina = np.full(len(troj), int(np.bincount(zdroj.skupina).argmax()), dtype=np.int64)
    t, s, u, _ = kusy_mh.nejblizsi_trojuhelniky(P, zdroj.polohy, zdroj.troj)
    W = kusy_mh.interpoluj(zdroj.W53, zdroj.troj, t, np.stack([s, u], axis=1))
    return Sit(P, troj, None if uv is None else uv.reshape(-1, 3, 2), skupina, W)


def obalka_z_bpy(b, telo, topo0, kusy, slozeni, jmena=None):
    """Obálka L2: Blender ji postavil v A-póze; váhy a skupiny z nejbližšího zdroje, pak klidová póza.

    S `jmena` (kosti rigu) dostanou trojúhelníky ruky místo kalhot kůži: prsty visí u stehna a hrubá obálka
    je tam s nohavicí spojená."""
    P_a = b['L2_polohy']
    troj = b['L2_troj'].astype(np.int64)
    zdroje = [(telo.L0_a, topo0.troj, topo0.W53, np.full(len(topo0.troj), kusy_mh.SKUPINA['kuze']))]
    for k in slozeni:
        if KUSY[k][1] in ('obleceni', 'boty'):
            z = kusy[k]
            zdroje.append((z.polohy_a, z.troj, z.W53, z.skupina))
    posuny = np.cumsum([0] + [len(p) for p, _, _, _ in zdroje[:-1]])
    P_z = np.concatenate([p for p, _, _, _ in zdroje])
    troj_z = np.concatenate([t + o for (_, t, _, _), o in zip(zdroje, posuny)])
    W_z = np.concatenate([w for _, _, w, _ in zdroje])
    skupina_z = np.concatenate([g for _, _, _, g in zdroje])
    t, s, u, _ = kusy_mh.nejblizsi_trojuhelniky(P_a, P_z, troj_z)
    W53 = kusy_mh.interpoluj(W_z, troj_z, t, np.stack([s, u], axis=1))
    skupina = kusy_mh.skupina_obalky(P_a, troj, P_z, troj_z, skupina_z)
    if jmena is not None:
        ruka = vaha_ruky(W53, jmena)[troj].mean(axis=1) > RUKA_NE_KALHOTY
        skupina[ruka & (skupina == kusy_mh.SKUPINA['kalhoty'])] = kusy_mh.SKUPINA['kuze']
    return Sit(telo.klid(P_a, W53), troj, None, skupina, W53)


def telo_sit(telo, topologie, tela_npz, uroven):
    topo = topologie['muz', uroven]
    proxy = 'male1591' if uroven == 'L0' else 'proxy741'
    uv = tela_npz[f'{proxy}_uv'][tela_npz[f'{proxy}_troj_uv'].astype(np.int64)]
    P = telo.L0 if uroven == 'L0' else telo.L1
    return Sit(P, topo.troj, uv, np.full(len(topo.troj), kusy_mh.SKUPINA['kuze'], dtype=np.int64), topo.W53)


def sloz_variantu(varianta, telo, topologie, tela_npz, kusy, bpy, vypis=print, jmena=None):
    """Sítě varianty po úrovních: {úroveň: {kus: Sit}} a zpráva s počty."""
    slozeni = SLOZENI[varianta]
    smery = smery_pohledu()
    vysledek, zprava = {}, {'smeru_pohledu': len(smery)}
    for uroven in ('L0', 'L1'):
        site = {'telo': telo_sit(telo, topologie, tela_npz, uroven)}
        otoceno = {}
        for k in slozeni:
            site[k] = sit_z_bpy(bpy[k], uroven, kusy[k], telo)
        posunuto = {}
        for k in slozeni:
            if k in POD_BUNDOU:
                P, n = posun_pod_bundu(site[k].polohy, site['bunda'].polohy, site['bunda'].troj,
                                       site['telo'].polohy, site['telo'].troj)
                site[k].polohy = P
                posunuto[k] = n
        # lícem ven až po posunu pod bundu (posun mění, ze které strany je trojúhelník vidět)
        for k in slozeni:
            if KUSY[k][1] in OTACET:
                otoceno[k] = otoc_ven(site[k], site['telo'].polohy, site['telo'].troj)
        # vnitřek trojúhelníků trička, kalhot a těla pod bundu (bunda už je otočená lícem ven); ruce se nehýbou
        posunuto_troj = {}
        bunda = site['bunda']
        for k in ('telo',) + tuple(k for k in slozeni if k in POD_BUNDOU):
            s = site[k]
            if k == 'telo':
                pevne = vaha_ruky(s.W53, jmena) > RUKA_NE_KALHOTY if jmena is not None else None
                s.polohy, posunuto_troj[k] = posun_trojuhelniku_pod_bundu(
                    s.polohy, s.troj, bunda.polohy, bunda.troj, bliz=BLIZ_TELA, posun=POSUN_TELA, pevne=pevne)
            else:
                # stojáček límce nad límcem bundy zůstane (posunutý dovnitř by se obrátil rubem ven)
                s.polohy, posunuto_troj[k] = posun_trojuhelniku_pod_bundu(s.polohy, s.troj, bunda.polohy, bunda.troj,
                                                                          pevne=s.polohy[:, 1] > LIMEC_NAD)
        # vlasové karty L0 jsou průhledné: nezakrývají, ale vidět jsou
        poradi = ['telo'] + list(slozeni)
        casti = [(site[k].polohy, site[k].troj) for k in poradi]
        vid = dict(zip(poradi, viditelne(casti, smery, PIXEL_VIDITELNOSTI[uroven])))
        if uroven == 'L0':
            # bez karet vlasů jako překážky (alfa test): co je pod nimi, musí zůstat
            bez_vlasu = [k for k in poradi if k != 'vlasy']
            vid2 = dict(zip(bez_vlasu, viditelne([(site[k].polohy, site[k].troj) for k in bez_vlasu], smery,
                                                 PIXEL_VIDITELNOSTI[uroven])))
            for k in bez_vlasu:
                vid[k] |= vid2[k]
        pod_latkou = np.zeros(len(site['telo'].troj), dtype=bool)
        if uroven in SKRYT_POD_LATKOU:
            topo = topologie['muz', uroven]
            for k in slozeni:
                if KUSY[k][1] == 'obleceni':
                    dv = kusy_mh.skryte_podle_deleteverts(topo.proxy, kusy[k].skryte_hm08, topo.troj)
                    pod_latkou |= telo_pod_latkou(site['telo'].polohy, site['telo'].troj, dv, site[k].polohy,
                                                  site[k].troj)
        smazano = {}
        for k in poradi:
            if k in MAZAT:
                maska = rozsir(site[k].troj, vid[k], OKOLI_VIDITELNOSTI[uroven])
                if k == 'telo':
                    maska &= ~pod_latkou
                smazano[k] = int((~maska).sum())
                site[k] = site[k].vyber(maska)
        vysledek[uroven] = site
        pocty = {k: len(s.troj) for k, s in site.items()}
        obleceni = sum(n for k, n in pocty.items() if KUSY.get(k, ('', ''))[1] == 'obleceni')
        zprava[uroven] = {'trojuhelniku': sum(pocty.values()), 'kusy': pocty, 'obleceni': obleceni,
                          'smazano_neviditelnych': smazano, 'posunuto_pod_bundu': posunuto,
                          'posunuto_trojuhelniky': posunuto_troj, 'otoceno': otoceno,
                          'telo_pod_latkou': int(pod_latkou.sum())}
        vypis(f'hrdina {varianta} {uroven}: {sum(pocty.values())} trojúhelníků ' + json.dumps(pocty))
    topo0 = topologie['muz', 'L0']
    site = {'obalka': obalka_z_bpy(bpy[f'obalka-{varianta}'], telo, topo0, kusy, slozeni, jmena),
            'vlasy': sit_z_bpy(bpy['vlasy'], 'L2', kusy['vlasy'], telo)}
    vysledek['L2'] = site
    pocty = {k: len(s.troj) for k, s in site.items()}
    zprava['L2'] = {'trojuhelniku': sum(pocty.values()), 'kusy': pocty}
    vypis(f'hrdina {varianta} L2: {sum(pocty.values())} trojúhelníků ' + json.dumps(pocty))
    for uroven, strop in STROPY.items():
        zprava[uroven]['strop'] = strop
        zprava[uroven]['v_mezich'] = zprava[uroven]['trojuhelniku'] <= strop
    for uroven, strop in STROP_OBLECENI.items():
        zprava[uroven]['strop_obleceni'] = strop
        zprava[uroven]['v_mezich'] &= zprava[uroven]['obleceni'] <= strop
    return vysledek, zprava


def pole_varianty(vysledek, jmena):
    pole = {}
    for uroven, site in sorted(vysledek.items()):
        for k, s in sorted(site.items()):
            p = f'{uroven}_{k}_'
            kosti, vahy, dil = kusy_mh.kvantizovane_vahy(s.W53, jmena)
            pole.update({f'{p}polohy': s.polohy, f'{p}troj': s.troj.astype(np.int32),
                         f'{p}skupina': s.skupina.astype(np.uint8), f'{p}kosti': kosti, f'{p}vahy': vahy})
            if s.uv_rohy is not None:
                pole[f'{p}uv_rohy'] = s.uv_rohy
    return pole
