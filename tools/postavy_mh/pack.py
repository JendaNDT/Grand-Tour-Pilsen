"""Čtení souborů .pack (formát MHP1 z balíčku ara3d-data) a napasování podle pravidel mhclo (E144).

Soubor .pack je přepis jednoho aktiva MakeHuman (tělo proxy, oblečení, boty, vlasy, oči):

    gzip( b'MHP1' | délka hlavičky u32 LE | hlavička JSON | binární pole )

Hlavička má `meta` (id, kind, vertexCount, scale, případně material) a `arrays`, seznam polí
{name, type, offset, length}. Posun je v bajtech od začátku binární části, délka v prvcích.
Pole jsou little-endian:

- refs (u32, 3 na vrchol), weights a offsets (f32, 3 na vrchol): napasování na základní síť hm08,
- faceSizes (u8), faceVerts a faceUVs (u32): mnohoúhelníky, indexy vrcholů a souřadnic UV,
- uvs (f32, 2 na souřadnici), deleteVerts (u32): vrcholy hm08 skryté pod kusem.

Soubor je nedůvěryhodný vstup. Čtení hlídá velikost po rozbalení, délku hlavičky, typy polí, meze
posunů a délek (bez přetečení a překryvů), počty prvků, rozsahy indexů a konečná čísla. Při jakékoli
závadě vyvolá ChybaPacku a nic nevrátí.
"""

import gzip
import io
import json
import struct
import zlib
from dataclasses import dataclass

import numpy as np

ZNACKA = b'MHP1'
MAX_SOUBOR = 16 * 1024 * 1024  # zabalený soubor
MAX_ROZBALENO = 64 * 1024 * 1024  # po rozbalení gzip
MAX_HLAVICKA = 1024 * 1024
MAX_VRCHOLU = 1_000_000
MAX_STRAN = 16  # nejvíc vrcholů jednoho mnohoúhelníku

# Typy polí v hlavičce → dtype numpy (vždy little-endian).
TYPY = {
    'Uint8Array': np.dtype('<u1'),
    'Uint16Array': np.dtype('<u2'),
    'Uint32Array': np.dtype('<u4'),
    'Int32Array': np.dtype('<i4'),
    'Float32Array': np.dtype('<f4'),
}
# Povinná pole a jejich typ.
POLE = {
    'refs': 'Uint32Array',
    'weights': 'Float32Array',
    'offsets': 'Float32Array',
    'faceSizes': 'Uint8Array',
    'faceVerts': 'Uint32Array',
    'faceUVs': 'Uint32Array',
    'uvs': 'Float32Array',
    'deleteVerts': 'Uint32Array',
}


class ChybaPacku(ValueError):
    """Poškozený nebo podezřelý soubor .pack."""


@dataclass(frozen=True)
class Pack:
    """Načtené aktivum: meta z hlavičky a pole jako numpy (kopie, ne pohledy do souboru)."""

    meta: dict
    refs: np.ndarray  # (N, 3) int64, indexy do základní sítě
    vahy: np.ndarray  # (N, 3) float64
    posuny: np.ndarray  # (N, 3) float64, v jednotkách základní sítě (hm08: decimetry)
    meritko: tuple  # tři trojice (v1, v2, jmenovatel) pro osy x, y, z
    velikosti_sten: np.ndarray  # (F,) int64
    steny: np.ndarray  # (Σ velikostí,) int64, indexy vrcholů
    steny_uv: np.ndarray  # (Σ velikostí,) int64, indexy do uv
    uv: np.ndarray  # (U, 2) float64
    skryte: np.ndarray  # (D,) int64, vrcholy základní sítě skryté pod kusem

    @property
    def pocet_vrcholu(self):
        return len(self.refs)


def rozbal_gzip(data, limit=MAX_ROZBALENO):
    """Rozbalí gzip a odmítne výsledek delší než limit (ochrana proti „gzip bombě“)."""
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as proud:
            raw = proud.read(limit + 1)
    except (OSError, EOFError, ValueError, zlib.error) as chyba:
        raise ChybaPacku(f'Soubor není platný gzip: {chyba}') from None
    if len(raw) > limit:
        raise ChybaPacku(f'Soubor má po rozbalení víc než {limit} B.')
    return raw


def _cele(hodnota, nazev, minimum=0, maximum=None):
    if not isinstance(hodnota, int) or isinstance(hodnota, bool):
        raise ChybaPacku(f'{nazev} není celé číslo.')
    if hodnota < minimum or (maximum is not None and hodnota > maximum):
        raise ChybaPacku(f'{nazev} = {hodnota} je mimo rozsah {minimum}…{maximum}.')
    return hodnota


def _konecne(pole, nazev):
    if not np.all(np.isfinite(pole)):
        raise ChybaPacku(f'Pole {nazev} obsahuje NaN nebo nekonečno.')


def _indexy(pole, pocet, nazev):
    """Převede indexy na int64 a ověří, že leží v 0…pocet−1."""
    pole = pole.astype(np.int64)
    if len(pole) and (pole.min() < 0 or pole.max() >= pocet):
        raise ChybaPacku(f'Pole {nazev} odkazuje mimo rozsah 0…{pocet - 1}.')
    return pole


def precti(raw, pocet_zakladnich):
    """Rozebere rozbalený obsah MHP1. pocet_zakladnich je počet vrcholů základní sítě (hm08: 19 158)."""
    _cele(pocet_zakladnich, 'Počet vrcholů základní sítě', 1, MAX_VRCHOLU)
    if len(raw) < 8 or raw[:4] != ZNACKA:
        raise ChybaPacku('Soubor nezačíná značkou MHP1.')
    delka = struct.unpack_from('<I', raw, 4)[0]
    if delka == 0 or delka > MAX_HLAVICKA or 8 + delka > len(raw):
        raise ChybaPacku(f'Hlavička má nepřípustnou délku {delka} B.')
    try:
        hlavicka = json.loads(bytes(raw[8:8 + delka]).decode('utf-8'))
    except (UnicodeDecodeError, ValueError, RecursionError) as chyba:  # RecursionError: hluboké zanoření
        raise ChybaPacku(f'Hlavička není platný JSON: {type(chyba).__name__}') from None
    if not isinstance(hlavicka, dict) or not isinstance(hlavicka.get('meta'), dict):
        raise ChybaPacku('Hlavička nemá objekt „meta“.')
    popisy = hlavicka.get('arrays')
    if not isinstance(popisy, list) or len(popisy) > 64:
        raise ChybaPacku('Hlavička nemá seznam „arrays“ (nejvýš 64 polí).')
    zacatek = 8 + delka
    data = memoryview(raw)[zacatek:]
    pole, obsazeno = {}, []
    for popis in popisy:
        if not isinstance(popis, dict) or not isinstance(popis.get('name'), str):
            raise ChybaPacku('Popis pole nemá jméno.')
        jmeno = popis['name']
        if jmeno in pole:
            raise ChybaPacku(f'Pole {jmeno} je v hlavičce dvakrát.')
        typ = TYPY.get(popis.get('type')) if isinstance(popis.get('type'), str) else None
        if typ is None:
            raise ChybaPacku(f'Pole {jmeno} má neznámý typ {popis.get("type")!r}.')
        posun = _cele(popis.get('offset'), f'Posun pole {jmeno}', 0, len(data))
        pocet = _cele(popis.get('length'), f'Délka pole {jmeno}', 0, len(data))
        bajtu = pocet * typ.itemsize
        if posun % typ.itemsize or posun + bajtu > len(data):
            raise ChybaPacku(f'Pole {jmeno} ({posun} + {bajtu} B) neleží celé v souboru o {len(data)} B.')
        obsazeno.append((posun, posun + bajtu, jmeno))
        pole[jmeno] = np.frombuffer(data, dtype=typ, count=pocet, offset=posun).copy()
    obsazeno.sort()
    for (_, konec, a), (zac, _, b) in zip(obsazeno, obsazeno[1:]):
        if zac < konec:
            raise ChybaPacku(f'Pole {a} a {b} se překrývají.')
    for jmeno, typ in POLE.items():
        if jmeno not in pole:
            raise ChybaPacku(f'Chybí pole {jmeno}.')
        if pole[jmeno].dtype != TYPY[typ]:
            raise ChybaPacku(f'Pole {jmeno} má typ {pole[jmeno].dtype}, čeká se {typ}.')
    return _sestav(hlavicka['meta'], pole, pocet_zakladnich)


def _sestav(meta, pole, pocet_zakladnich):
    n = _cele(meta.get('vertexCount'), 'Počet vrcholů (meta.vertexCount)', 1, MAX_VRCHOLU)
    for jmeno in ('refs', 'weights', 'offsets'):
        if len(pole[jmeno]) != 3 * n:
            raise ChybaPacku(f'Pole {jmeno} má {len(pole[jmeno])} prvků, čeká se 3 × {n}.')
    refs = _indexy(pole['refs'], pocet_zakladnich, 'refs').reshape(n, 3)
    vahy = pole['weights'].astype(np.float64).reshape(n, 3)
    posuny = pole['offsets'].astype(np.float64).reshape(n, 3)
    _konecne(vahy, 'weights')
    _konecne(posuny, 'offsets')
    if np.abs(vahy.sum(axis=1) - 1.0).max() > 1e-3 or np.abs(vahy).max() > 100:
        raise ChybaPacku('Váhy refs nedávají v součtu 1 nebo jsou nepřiměřeně velké.')
    if np.abs(posuny).max() > 100:
        raise ChybaPacku('Posuny jsou nepřiměřeně velké.')

    velikosti = pole['faceSizes'].astype(np.int64)
    if len(velikosti) == 0 or velikosti.min() < 3 or velikosti.max() > MAX_STRAN:
        raise ChybaPacku(f'Stěny musejí mít 3 až {MAX_STRAN} vrcholů.')
    rohu = int(velikosti.sum())
    if len(pole['faceVerts']) != rohu or len(pole['faceUVs']) != rohu:
        raise ChybaPacku('Délky faceVerts a faceUVs nesouhlasí se součtem faceSizes.')
    if len(pole['uvs']) % 2:
        raise ChybaPacku('Pole uvs nemá sudou délku.')
    uv = pole['uvs'].astype(np.float64).reshape(-1, 2)
    _konecne(uv, 'uvs')
    steny = _indexy(pole['faceVerts'], n, 'faceVerts')
    steny_uv = _indexy(pole['faceUVs'], len(uv), 'faceUVs')
    skryte = _indexy(pole['deleteVerts'], pocet_zakladnich, 'deleteVerts')

    meritko = meta.get('scale')
    if not isinstance(meritko, list) or len(meritko) != 3:
        raise ChybaPacku('meta.scale musí mít tři trojice (osy x, y, z).')
    osy = []
    for osa, trojice in zip('xyz', meritko):
        if not isinstance(trojice, list) or len(trojice) != 3:
            raise ChybaPacku(f'meta.scale pro osu {osa} není trojice.')
        v1 = _cele(trojice[0], f'Vrchol měřítka {osa}', 0, pocet_zakladnich - 1)
        v2 = _cele(trojice[1], f'Vrchol měřítka {osa}', 0, pocet_zakladnich - 1)
        jmenovatel = trojice[2]
        # Porovnání odmítne i NaN, nekonečno a obří celá čísla (math.isfinite by u nich přeteklo).
        if (not isinstance(jmenovatel, (int, float)) or isinstance(jmenovatel, bool)
                or not 1e-6 < jmenovatel < 1e6):
            raise ChybaPacku(f'Jmenovatel měřítka osy {osa} není kladné konečné číslo.')
        osy.append((v1, v2, float(jmenovatel)))
    return Pack(meta=meta, refs=refs, vahy=vahy, posuny=posuny, meritko=tuple(osy), velikosti_sten=velikosti,
                steny=steny, steny_uv=steny_uv, uv=uv, skryte=skryte)


def nacti(cesta, pocet_zakladnich):
    """Načte soubor .pack z disku (jen jako data) a ověří ho."""
    with open(cesta, 'rb') as soubor:
        data = soubor.read(MAX_SOUBOR + 1)
    if len(data) > MAX_SOUBOR:
        raise ChybaPacku(f'Soubor {cesta} je větší než {MAX_SOUBOR} B.')
    return precti(rozbal_gzip(data), pocet_zakladnich)


def meritko_os(pack, zakladni):
    """Měřítko posunů po osách podle mhclo: |zakladni[v1][osa] − zakladni[v2][osa]| / jmenovatel."""
    return np.array([abs(zakladni[v1, osa] - zakladni[v2, osa]) / jmenovatel
                     for osa, (v1, v2, jmenovatel) in enumerate(pack.meritko)], dtype=np.float64)


def napasuj(pack, zakladni):
    """Polohy vrcholů kusu na tvaru základní sítě (pravidlo mhclo z MakeHuman).

    v = Σ_k w_k · zakladni[refs_k] + posun · měřítko. zakladni je v jednotkách, ve kterých jsou zapsané
    posuny a jmenovatele měřítka (hm08: decimetry). Výsledek je ve stejných jednotkách.
    """
    zakladni = np.asarray(zakladni, dtype=np.float64)
    if zakladni.ndim != 2 or zakladni.shape[1] != 3 or len(zakladni) <= int(pack.refs.max(initial=0)):
        raise ChybaPacku('Základní síť nemá tvar (N, 3) nebo je kratší, než čekají refs.')
    return (zakladni[pack.refs] * pack.vahy[:, :, None]).sum(axis=1) + pack.posuny * meritko_os(pack, zakladni)


def prenes_vahy(pack, vahy_zakladni, prah=1e-4):
    """Váhy kostí kusu z vah základní sítě přes refs (jako MakeHuman proxy.getVertexWeights).

    Příspěvek w_k · W[refs_k, kost] se započte, jen když je větší než prah. Záporné příspěvky
    (refs s extrapolací mají záporné váhy) se tak vynechají. Výsledek je znormalizovaný na součet 1.
    Vrchol bez kladného příspěvku převezme váhy refu s největší vahou.
    """
    W = np.asarray(vahy_zakladni, dtype=np.float64)
    prispevky = pack.vahy[:, :, None] * W[pack.refs]  # (N, 3, kosti)
    prispevky = np.where(prispevky > prah, prispevky, 0.0)
    vysledek = prispevky.sum(axis=1)
    soucet = vysledek.sum(axis=1)
    prazdne = soucet <= 0
    if prazdne.any():
        hlavni = pack.refs[prazdne, np.argmax(pack.vahy[prazdne], axis=1)]
        vysledek[prazdne] = W[hlavni]
        soucet = vysledek.sum(axis=1)
    if (soucet <= 0).any():
        raise ChybaPacku('Některý vrchol kusu nemá po přenosu žádnou váhu kosti.')
    return vysledek / soucet[:, None]


def trojuhelniky(pack):
    """Rozdělí mnohoúhelníky na trojúhelníky vějířem z prvního vrcholu (pevné, na typu nezávislé pořadí).

    Stěna (a, b, c, d) dá trojúhelníky (a, b, c) a (a, c, d). Vrací (troj, troj_uv): pole (T, 3)
    indexů vrcholů a indexů UV, seřazená podle stěny a pořadí ve vějíři.
    """
    velikosti = pack.velikosti_sten
    zacatky = np.concatenate([[0], np.cumsum(velikosti)[:-1]])
    pocty = velikosti - 2
    stena = np.repeat(np.arange(len(velikosti)), pocty)
    k = np.arange(int(pocty.sum())) - np.repeat(np.cumsum(pocty) - pocty, pocty)  # pořadí ve vějíři
    z = zacatky[stena]
    rohy = np.stack([z, z + k + 1, z + k + 2], axis=1)
    return pack.steny[rohy], pack.steny_uv[rohy]
