"""Kanonický zapisovač public/models/postavy-mh.glb (E144, krok 6).

glTF 2.0 slouží jen jako kontejner, který čte vlastní čtečka hry. Pravidla zápisu:

- uzly bez transformací, jméno uzlu i sítě = klíč, jedna primitiva na síť (trojúhelníky);
- jeden buffer, každý atribut ve vlastním bufferView bez prokládání (bez byteStride) a bez sparse, začátky
  zarovnané na 4 bajty; indexy u16;
- pořadí sítí, atributů a klíčů JSON je pevné, desetinná čísla v extras jsou zaokrouhlená, takže stejné
  vstupy dají bajtově stejný soubor.

Sítě (počty vrcholů jsou po rozdělení podle UV a barevné skupiny):

- `telo-m-L0`, `telo-m-L1`, `telo-z-L0`, `telo-z-L1`: topologie těla pohlaví: TEXCOORD_0 (u16 normalizované,
  UV atlasu výchozí kůže young), JOINTS_0 (u8×4), WEIGHTS_0 (u8×4, součet přesně 255), _SKUPINA (u8×4:
  barevná skupina, díl, drsnost, příznaky);
- `tvar-<typ>-L0|L1`: POSITION i16×4 (0,1 mm, čtvrtá složka 0), NORMAL i8×4 (normalizované), pořadí vrcholů
  jako v topologii pohlaví;
- `kus-<jméno>-L0|L1|L2`: vázané kusy: _TROJ (u16, trojúhelník těla L0 referenčního pohlaví), _BARY (u16×2
  normalizované), _POSUN (i16×4, dt, db, dn po 0,01 mm), _NORMALA (i8×4, normála v místní soustavě
  trojúhelníku t, b, n) a TEXCOORD_0, JOINTS_0, WEIGHTS_0, _SKUPINA;
- `hrdina-L0|L1|L2` (výchozí varianta tricko) a `hrdina-kosile-L0|L1|L2`: pevné sítě hlavní postavy:
  POSITION f32×3, NORMAL i8×4 (normalizované; f32 by soubor zvětšilo o 90 kB nad 2,2 MB) a TEXCOORD_0,
  JOINTS_0, WEIGHTS_0, _SKUPINA;
- `telefon`: pevná síť v soustavě dlaně (POSITION f32×3, NORMAL i8×4, jen kost 11).

Extras scény: verze `mh-1`, typy (pohlaví, výška, kůže, kostra, díly), kusy (pohlaví, druh, položka, úrovně
s maskami skrytí v base64 a cíli trojúhelníků), hrdina, atlas (rozměr, otisk rozvržení, posuny variant),
kódování, licence a zdroje.
"""

import base64
import hashlib
import json
import struct

import numpy as np

from . import atlas as atlas_mh
from . import kusy as kusy_mh
from . import telo as tela_mh

VERZE = 'mh-1'
MAX_BAJTU = 2_200_000
I8, U8, I16, U16, U32, F32 = 5120, 5121, 5122, 5123, 5125, 5126
TYP_SLOZKY = {np.dtype(np.int8): I8, np.dtype(np.uint8): U8, np.dtype(np.int16): I16,
              np.dtype(np.uint16): U16, np.dtype(np.uint32): U32, np.dtype(np.float32): F32}
TYP_PRVKU = {1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4'}
KROK_POLOHY = 1e-4  # tvar typu: 0,1 mm
KROK_POSUNU = 1e-5  # posun vazby: 0,01 mm
KOST_TELEFONU = 11
# Drsnost (u8) podle barevné skupiny; neuvedené 0,85.
DRSNOST = {'kuze': 0.6, 'vlasy': 0.55, 'oci': 0.2, 'rty': 0.45, 'boty': 0.7, 'podrazka': 0.9, 'telefon': 0.3}
PRIZNAK_PRUCHOZI = 1  # vrchol nese barvu 0,5, atlas skutečnou barvu (oči)
PRIZNAK_ALFA = 2  # alfa test (vlasové karty L0)
VARIANTY_HRDINY = {'tricko': 'hrdina', 'kosile': 'hrdina-kosile'}
# Zdroj atlasu pro kusy hrdiny (pevné sítě bez čísla ostrova): podle souboru .pack.
ZDROJ_HRDINY = {'telo': 'kuze-muz-young', 'bunda': 'obleceni-casualsuit05', 'kosile': 'kosile-hrdiny',
                'dziny05': 'obleceni-casualsuit05', 'tricko': 'obleceni-casualsuit06', 'dziny': 'obleceni-casualsuit06',
                'boty': 'boty-shoes05', 'vlasy': 'vlasy-short02', 'oci': 'oci-hneda'}


class ChybaGlb(ValueError):
    """Model se nedá zapsat (rozsah kvantizace, počet vrcholů)."""


# ----------------------------------------------------------------------------- zapisovač ---

def zarovnej(n, na=4):
    return (n + na - 1) // na * na


def _cislo(x):
    hodnota = round(float(x), 6)
    return 0.0 if hodnota == 0 else hodnota


def cista_data(objekt):
    """Převede numpy hodnoty pro JSON a zaokrouhlí desetinná čísla na 6 míst (deterministický zápis)."""
    if isinstance(objekt, dict):
        return {str(k): cista_data(v) for k, v in objekt.items()}
    if isinstance(objekt, (list, tuple)):
        return [cista_data(v) for v in objekt]
    if isinstance(objekt, np.ndarray):
        return cista_data(objekt.tolist())
    if isinstance(objekt, (bool, np.bool_)):
        return bool(objekt)
    if isinstance(objekt, (int, np.integer)):
        return int(objekt)
    if isinstance(objekt, (float, np.floating)):
        if not np.isfinite(objekt):
            raise ChybaGlb('Extras obsahují NaN nebo nekonečno.')
        return _cislo(objekt)
    return objekt


def zapis_glb(site, extras):
    """Bajty GLB. site: [(jméno, [(atribut, pole (N, k), normalizované)], indexy (M,) u16 nebo None)].

    Síť bez indexů (tvary typů) sdílí indexy s topologií svého pohlaví."""
    bin_ = bytearray()
    bufferViews, accessors, meshes, nodes = [], [], [], []

    def pridej(pole, normalizovane):
        pole = np.ascontiguousarray(pole)
        if pole.dtype not in TYP_SLOZKY:
            raise ChybaGlb(f'Nepodporovaný typ {pole.dtype}.')
        while len(bin_) % 4:
            bin_.append(0)
        data = pole.astype(pole.dtype.newbyteorder('<'), copy=False).tobytes()
        bufferViews.append({'buffer': 0, 'byteOffset': len(bin_), 'byteLength': len(data)})
        bin_.extend(data)
        k = 1 if pole.ndim == 1 else pole.shape[1]
        accessor = {'bufferView': len(bufferViews) - 1, 'componentType': TYP_SLOZKY[pole.dtype],
                    'count': int(pole.shape[0]), 'type': TYP_PRVKU[k]}
        if normalizovane:
            accessor['normalized'] = True
        return accessor

    for i, (jmeno, atributy, indexy) in enumerate(site):
        attrs = {}
        for nazev, pole, normalizovane in atributy:
            accessor = pridej(pole, normalizovane)
            if nazev == 'POSITION':
                p = np.asarray(pole)[:, :3]
                accessor['min'] = [cista_data(x) for x in p.min(axis=0)]
                accessor['max'] = [cista_data(x) for x in p.max(axis=0)]
            accessors.append(accessor)
            attrs[nazev] = len(accessors) - 1
        primitiva = {'attributes': attrs}
        if indexy is not None:
            indexy = np.asarray(indexy)
            if indexy.dtype != np.uint16:
                raise ChybaGlb(f'Síť {jmeno}: indexy musejí být u16.')
            accessors.append(pridej(indexy, False))
            primitiva['indices'] = len(accessors) - 1
        primitiva['mode'] = 4
        meshes.append({'name': jmeno, 'primitives': [primitiva]})
        nodes.append({'name': jmeno, 'mesh': i})
    while len(bin_) % 4:
        bin_.append(0)
    gltf = {
        'asset': {'version': '2.0', 'generator': 'tools/postavy_mh/glb.py'},
        'scene': 0,
        'scenes': [{'nodes': list(range(len(nodes))), 'extras': cista_data(extras)}],
        'nodes': nodes,
        'meshes': meshes,
        'accessors': accessors,
        'bufferViews': bufferViews,
        'buffers': [{'byteLength': len(bin_)}],
    }
    text = json.dumps(gltf, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    text += b' ' * (zarovnej(len(text)) - len(text))
    celkem = 12 + 8 + len(text) + 8 + len(bin_)
    return (struct.pack('<III', 0x46546C67, 2, celkem) + struct.pack('<II', len(text), 0x4E4F534A) + text
            + struct.pack('<II', len(bin_), 0x004E4942) + bytes(bin_))


def precti_glb(data):
    """(JSON, BIN) z bajtů GLB s kontrolou hlavičky (pro testy a porovnání)."""
    magie, verze, delka = struct.unpack_from('<III', data, 0)
    if magie != 0x46546C67 or verze != 2 or delka != len(data):
        raise ChybaGlb('Neplatná hlavička GLB.')
    d_json, typ = struct.unpack_from('<II', data, 12)
    if typ != 0x4E4F534A:
        raise ChybaGlb('První blok GLB není JSON.')
    gltf = json.loads(data[20:20 + d_json].decode('utf-8'))
    d_bin, typ = struct.unpack_from('<II', data, 20 + d_json)
    if typ != 0x004E4942:
        raise ChybaGlb('Druhý blok GLB není BIN.')
    return gltf, data[28 + d_json:28 + d_json + d_bin]


def pole_accessoru(gltf, binarni, index):
    """Pole numpy accessoru (bez sparse a prokládání)."""
    a = gltf['accessors'][index]
    v = gltf['bufferViews'][a['bufferView']]
    typ = {I8: np.int8, U8: np.uint8, I16: np.int16, U16: np.uint16, U32: np.uint32, F32: np.float32}
    k = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
    pole = np.frombuffer(binarni, dtype=np.dtype(typ[a['componentType']]).newbyteorder('<'),
                         count=a['count'] * k, offset=v['byteOffset'] + a.get('byteOffset', 0))
    return pole.reshape(a['count'], k) if k > 1 else pole


# --------------------------------------------------------------------------- kvantizace ---

def kvantizuj(pole, krok, typ):
    info = np.iinfo(typ)
    q = np.round(np.asarray(pole, dtype=np.float64) / krok)
    if q.size and (q.min() < info.min or q.max() > info.max):
        raise ChybaGlb(f'Hodnota mimo rozsah {typ.__name__} s krokem {krok}: {q.min()}–{q.max()}.')
    return q.astype(typ)


def norm_i8(n):
    n = np.asarray(n, dtype=np.float64)
    n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    return np.clip(np.round(n * 127), -127, 127).astype(np.int8)


def doplnit4(pole, typ):
    pole = np.asarray(pole)
    return np.concatenate([pole, np.zeros((len(pole), 4 - pole.shape[1]), dtype=pole.dtype)], axis=1).astype(typ)


def uv16(uv):
    uv = np.asarray(uv, dtype=np.float64)
    if uv.size and (uv.min() < 0 or uv.max() > 1):
        raise ChybaGlb('UV atlasu mimo 0–1.')
    return np.round(uv * 65535).astype(np.uint16)


def vahy255(kosti, vahy):
    """JOINTS_0 a WEIGHTS_0 (u8×4) se součtem vah přesně 255 (ověří)."""
    kosti = np.asarray(kosti, dtype=np.uint8)
    vahy = np.asarray(vahy, dtype=np.uint8)
    if kosti.shape[1] != 4 or vahy.shape[1] != 4 or (vahy.astype(np.int64).sum(axis=1) != 255).any():
        raise ChybaGlb('Váhy musejí mít 4 vlivy se součtem 255.')
    return kosti, vahy


def drsnost(skupina):
    return int(round(255 * DRSNOST.get(kusy_mh.SKUPINY[skupina] if skupina < len(kusy_mh.SKUPINY) else '', 0.85)))


def skupina4(skupina, dil, priznaky):
    skupina = np.asarray(skupina, dtype=np.int64)
    d = np.array([drsnost(int(g)) for g in range(max(int(skupina.max(initial=0)) + 1, 1))])
    return np.stack([skupina, np.asarray(dil, dtype=np.int64), d[skupina],
                     np.broadcast_to(np.asarray(priznaky, dtype=np.int64), skupina.shape)], axis=1).astype(np.uint8)


def indexy16(troj, pocet):
    if pocet > 65535:
        raise ChybaGlb(f'Síť má {pocet} vrcholů, u16 indexy unesou 65 535.')
    return np.asarray(troj, dtype=np.int64).reshape(-1).astype(np.uint16)


def rozdel(troj, *klice_rohu):
    """Vrcholy pro GPU podle (vrchol, klíče rohů…): každá různá kombinace je vlastní vrchol, číslovaný podle
    prvního výskytu. klice_rohu: pole (T, 3) nebo (T, 3, k). Vrací (původní vrchol (V,), index rohu (V,),
    troj (T, 3))."""
    T = len(troj)
    sloupce = [np.asarray(troj, dtype=np.float64).reshape(T * 3, 1)]
    for k in klice_rohu:
        k = np.asarray(k, dtype=np.float64)
        sloupce.append(k.reshape(T * 3, -1))
    klic = np.concatenate(sloupce, axis=1)
    _, prvni, inverze = np.unique(klic, axis=0, return_index=True, return_inverse=True)
    poradi = np.argsort(prvni, kind='stable')
    cislo = np.empty(len(prvni), dtype=np.int64)
    cislo[poradi] = np.arange(len(prvni))
    roh = prvni[poradi]
    return np.asarray(troj).reshape(-1)[roh], roh, cislo[inverze.reshape(-1)].reshape(T, 3)


# ------------------------------------------------------------------------------- sítě ---

def b64(bajty):
    return base64.b64encode(np.asarray(bajty, dtype=np.uint8).tobytes()).decode('ascii')


def site_tela(tela_npz, tela, typy, obdelniky, neutralni):
    """Topologie pohlaví a tvary typů: ([sítě], {(pohlaví, úroveň): počet vrcholů})."""
    site, pocty = [], {}
    for pohlavi, zkratka in (('muz', 'm'), ('zena', 'z')):
        for uroven, proxy in (('L0', atlas_mh.PROXY_L0[pohlavi]), ('L1', atlas_mh.PROXY_L1)):
            troj = tela_npz[f'{proxy}_troj'].astype(np.int64)
            uv_rohy = tela_npz[f'{proxy}_uv'][tela_npz[f'{proxy}_troj_uv'].astype(np.int64)]
            puvodni, roh, troj_g = rozdel(troj, uv_rohy)
            uv_v = uv_rohy.reshape(-1, 2)[roh]
            uv_a, _ = atlas_mh.uv_podle_ostrovu(uv_v, troj_g, np.zeros(len(troj_g), dtype=np.int64), obdelniky,
                                                f'kuze-{pohlavi}-young', neutralni)
            kosti, vahy = vahy255(tela_npz[f'{proxy}_kosti'][puvodni], tela_npz[f'{proxy}_vahy'][puvodni])
            sk = skupina4(np.full(len(puvodni), kusy_mh.SKUPINA['kuze']), tela_npz[f'{proxy}_dil'][puvodni], 0)
            site.append((f'telo-{zkratka}-{uroven}', [('TEXCOORD_0', uv16(uv_a), True), ('JOINTS_0', kosti, False),
                                                      ('WEIGHTS_0', vahy, True), ('_SKUPINA', sk, False)],
                         indexy16(troj_g, len(puvodni))))
            pocty[pohlavi, uroven] = len(puvodni)
            for typ in typy:
                if typ.pohlavi != pohlavi or typ.id == 'hrdina':
                    continue
                P = tela[typ.id][uroven]
                N = kusy_mh.normaly_vrcholu(P, troj)
                site.append((f'tvar-{typ.id}-{uroven}', [
                    ('POSITION', doplnit4(kvantizuj(P[puvodni], KROK_POLOHY, np.int16), np.int16), False),
                    ('NORMAL', doplnit4(norm_i8(N[puvodni]), np.int8), True)], None))
    return site, pocty


def zdroj_kusu(druh, polozka):
    if druh in ('obleceni', 'boty', 'vlasy'):
        return f'{druh}-{polozka}'
    if druh == 'oci':
        return 'oci-hneda'
    return None


def sit_kusu(jmeno, uroven, d, druh, polozka, obdelniky, neutralni):
    """Vázaný kus jedné úrovně z kus-<jméno>.npz: (síť, informace o úrovni, přitažených UV)."""
    p = f'{uroven}_'
    troj = d[f'{p}troj'].astype(np.int64)
    skupina_t = d[f'{p}skupina'].astype(np.int64)
    ostrov = d[f'{p}ostrov'].astype(np.int64)
    # vrcholy rozdělené i podle barevné skupiny (obálka L2 a doplňky mají skupiny po trojúhelnících)
    puvodni, roh, troj_g = rozdel(troj, np.repeat(skupina_t[:, None], 3, axis=1))
    skupina_v = np.repeat(skupina_t, 3)[roh]
    klic = zdroj_kusu(druh, polozka)
    uv = d[f'{p}uv'][puvodni]
    if klic is None or (ostrov < 0).all():
        uv_a = np.tile(atlas_mh.stred_obdelniku(neutralni), (len(puvodni), 1))
        pritazeno = 0
    else:
        uv_a, pritazeno = atlas_mh.uv_podle_ostrovu(uv, troj_g, ostrov, obdelniky, klic, neutralni)
    bary = d[f'{p}vazba_bary'][puvodni]
    if bary.min() < -1e-9 or bary.max() > 1 + 1e-9:
        raise ChybaGlb(f'{jmeno} {uroven}: barycentrické souřadnice mimo 0–1.')
    priznaky = 0
    if druh == 'oci':
        priznaky = PRIZNAK_PRUCHOZI
    elif druh == 'vlasy' and uroven == 'L0':
        priznaky = PRIZNAK_ALFA
    kosti, vahy = vahy255(d[f'{p}kosti'][puvodni], d[f'{p}vahy'][puvodni])
    atributy = [
        ('_TROJ', d[f'{p}vazba_troj'][puvodni].astype(np.uint16), False),
        ('_BARY', np.round(np.clip(bary, 0, 1) * 65535).astype(np.uint16), True),
        ('_POSUN', doplnit4(kvantizuj(d[f'{p}vazba_posun'][puvodni], KROK_POSUNU, np.int16), np.int16), False),
        ('_NORMALA', doplnit4(norm_i8(d[f'{p}vazba_normala'][puvodni]), np.int8), True),
        ('TEXCOORD_0', uv16(uv_a), True),
        ('JOINTS_0', kosti, False),
        ('WEIGHTS_0', vahy, True),
        ('_SKUPINA', skupina4(skupina_v, d[f'{p}dil'][puvodni], priznaky), False),
    ]
    info = {'trojuhelniku': len(troj), 'vrcholu': len(puvodni)}
    for maska in ('skryti', 'skryti_bot', 'kuze_vlasy'):
        if f'{p}{maska}' in d:
            info[maska] = b64(d[f'{p}{maska}'])
            info[f'{maska}_pocet'] = int(d[f'{p}{maska}_pocet'])
    return (f'kus-{jmeno}-{uroven}', atributy, indexy16(troj_g, len(puvodni))), info, pritazeno


def pod_vlasy_hrdiny(uv_rohy, obdelniky, rastr_vlasu):
    """Trojúhelníky těla hrdiny, jejichž těžiště UV leží v neutrální oblasti kůže pod vlasy (rastr S × S)."""
    S = rastr_vlasu.shape[0]
    t = uv_rohy.mean(axis=1)
    x = np.clip(np.floor(t[:, 0] * S).astype(np.int64), 0, S - 1)
    y = np.clip(np.floor((1.0 - t[:, 1]) * S).astype(np.int64), 0, S - 1)
    return rastr_vlasu[y, x]


def sit_hrdiny(jmeno, d, uroven, obdelniky, neutralni, rastr_vlasu=None):
    """Pevná síť hrdiny jedné úrovně (všechny kusy v jedné síti): (síť, počty, přitažených UV)."""
    kusy_urovne = sorted({k.split('_')[1] for k in d if k.startswith(f'{uroven}_') and k.endswith('_troj')})
    P_vse, N_vse, uv_vse, sk_vse, dil_vse, pr_vse, kosti_vse, vahy_vse, troj_vse = [], [], [], [], [], [], [], [], []
    pocty, pritazeno, posun = {}, 0, 0
    for k in kusy_urovne:
        p = f'{uroven}_{k}_'
        P = d[f'{p}polohy']
        troj = d[f'{p}troj'].astype(np.int64)
        skupina_t = d[f'{p}skupina'].astype(np.int64).copy()
        uv_rohy = d.get(f'{p}uv_rohy')
        if uv_rohy is not None:
            klic = ZDROJ_HRDINY['kosile' if k == 'kosile' else k]
            uv_a, n = atlas_mh.uv_podle_polohy(uv_rohy, obdelniky, klic)
            pritazeno += n
            if k == 'telo' and uroven == 'L0' and rastr_vlasu is not None:
                skupina_t[pod_vlasy_hrdiny(uv_rohy, obdelniky, rastr_vlasu)] = kusy_mh.SKUPINA['vlasy']
        else:
            uv_a = np.tile(atlas_mh.stred_obdelniku(neutralni), (len(troj), 3, 1))
        N = kusy_mh.normaly_vrcholu(P, troj)
        puvodni, roh, troj_g = rozdel(troj, np.round(uv_a * 65535), np.repeat(skupina_t[:, None], 3, axis=1))
        # díl = kost s největší vahou
        kosti_k = d[f'{p}kosti'][puvodni]
        vahy_k = d[f'{p}vahy'][puvodni]
        dil = kosti_k[np.arange(len(puvodni)), np.argmax(vahy_k, axis=1)]
        priznaky = PRIZNAK_PRUCHOZI if k == 'oci' else (PRIZNAK_ALFA if (k == 'vlasy' and uroven == 'L0') else 0)
        P_vse.append(P[puvodni])
        N_vse.append(N[puvodni])
        uv_vse.append(uv_a.reshape(-1, 2)[roh])
        sk_vse.append(np.repeat(skupina_t, 3)[roh])
        dil_vse.append(dil)
        pr_vse.append(np.full(len(puvodni), priznaky))
        kosti_vse.append(kosti_k)
        vahy_vse.append(vahy_k)
        troj_vse.append(troj_g + posun)
        posun += len(puvodni)
        pocty[k] = len(troj)
    P = np.concatenate(P_vse).astype(np.float32)
    N = doplnit4(norm_i8(np.concatenate(N_vse)), np.int8)
    kosti, vahy = vahy255(np.concatenate(kosti_vse), np.concatenate(vahy_vse))
    sk = np.stack([np.concatenate(sk_vse), np.concatenate(dil_vse), np.zeros(posun, dtype=np.int64),
                   np.concatenate(pr_vse)], axis=1)
    sk[:, 2] = [drsnost(int(g)) for g in sk[:, 0]]
    atributy = [('POSITION', P, False), ('NORMAL', N, True), ('TEXCOORD_0', uv16(np.concatenate(uv_vse)), True),
                ('JOINTS_0', kosti, False), ('WEIGHTS_0', vahy, True), ('_SKUPINA', sk.astype(np.uint8), False)]
    troj = np.concatenate(troj_vse)
    return (jmeno, atributy, indexy16(troj, posun)), {'trojuhelniku': len(troj), 'vrcholu': posun, 'kusy': pocty}, \
        pritazeno


def sit_telefonu(t, neutralni):
    troj = t['troj'].astype(np.int64)
    sk = np.repeat(t['skupina'].astype(np.int64)[:, None], 3, axis=1)
    puvodni, roh, troj_g = rozdel(troj, sk)
    skupina = sk.reshape(-1)[roh]
    kosti = np.tile(np.array([KOST_TELEFONU, 0, 0, 0], dtype=np.uint8), (len(puvodni), 1))
    vahy = np.tile(np.array([255, 0, 0, 0], dtype=np.uint8), (len(puvodni), 1))
    atributy = [('POSITION', t['polohy'][puvodni].astype(np.float32), False),
                ('NORMAL', doplnit4(norm_i8(t['normaly'][puvodni]), np.int8), True),
                ('TEXCOORD_0', uv16(np.tile(atlas_mh.stred_obdelniku(neutralni), (len(puvodni), 1))), True),
                ('JOINTS_0', kosti, False), ('WEIGHTS_0', vahy, True),
                ('_SKUPINA', skupina4(skupina, np.full(len(puvodni), KOST_TELEFONU), 0), False)]
    return ('telefon', atributy, indexy16(troj_g, len(puvodni)))


def rastr_vlasu_kuze(zdroje, rozvrzeni, klic='kuze-muz-young'):
    z = next(z for z in zdroje if z.klic == klic)
    S = rozvrzeni['zdroje'][klic]['S']
    uv = z.pecet.get('vlasy')
    return atlas_mh.rastr(uv, np.ones(len(uv), dtype=np.int64), S, 0) > 0


def sestav_glb(mezi, kandidat, manifest, rozvrzeni, zdroje, vypis=print):
    """Sítě a extras z mezivýsledků a rozvržení atlasu → bajty GLB a zpráva."""
    from . import npz
    obdelniky = atlas_mh.obdelniky_z_json(rozvrzeni)
    neutralni = next(o for o in obdelniky if o.zdroj == 'neutralni')
    tela_npz = npz.nacti_npz(mezi / 'tela-topologie.npz')
    typy = tela_mh.typy_z_manifestu(manifest)
    polozky = kusy_mh.polozky_z_manifestu(manifest)
    tela, zprava_tel = {}, json.loads((mezi / 'tela-zprava.json').read_text(encoding='utf-8'))
    for typ in typy:
        d = npz.nacti_npz(mezi / f'telo-{typ.id}.npz')
        tela[typ.id] = {'L0': d['L0'], 'L1': d['L1']}
    site, _ = site_tela(tela_npz, tela, typy, obdelniky, neutralni)
    zprava = {'site': {}, 'pritazeno_uv': {}}
    kusy_extras = {}
    zprava_kusu = json.loads((mezi / 'kusy-zprava.json').read_text(encoding='utf-8'))['kusy']
    for jmeno, k in sorted(zprava_kusu.items()):
        d = npz.nacti_npz(mezi / f'kus-{jmeno}.npz')
        urovne = {}
        for uroven in kusy_mh.UROVNE:
            if f'{uroven}_troj' not in d:
                continue
            sit, info, pritazeno = sit_kusu(jmeno, uroven, d, k['druh'], k['polozka'], obdelniky, neutralni)
            site.append(sit)
            cile = polozky[k['polozka']].cile if k['polozka'] in polozky else {}
            if uroven in cile and k['druh'] != 'obalka':
                info['cil'] = cile[uroven]
            urovne[uroven] = info
            zprava['pritazeno_uv'][sit[0]] = pritazeno
        kusy_extras[jmeno] = {'pohlavi': k['pohlavi'], 'druh': k['druh'], 'polozka': k['polozka'],
                              'urovne': urovne}
        if 'boty' in k:
            kusy_extras[jmeno]['boty'] = k['boty']
    rastr = rastr_vlasu_kuze(zdroje, rozvrzeni)
    hrdina_extras = {'vychozi': 'tricko', 'varianty': {}}
    for varianta, predpona in VARIANTY_HRDINY.items():
        d = npz.nacti_npz(mezi / f'hrdina-{varianta}.npz')
        hrdina_extras['varianty'][varianta] = {}
        for uroven in kusy_mh.UROVNE:
            sit, info, pritazeno = sit_hrdiny(f'{predpona}-{uroven}', d, uroven, obdelniky, neutralni, rastr)
            site.append(sit)
            hrdina_extras['varianty'][varianta][uroven] = info
            zprava['pritazeno_uv'][sit[0]] = pritazeno
    site.append(sit_telefonu(npz.nacti_npz(mezi / 'telefon.npz'), neutralni))
    extras = {
        'verze': VERZE,
        'typy': {typ.id: {'pohlavi': typ.pohlavi, 'vyska': typ.vyska, 'kuze': typ.kuze,
                          'kostra': zprava_tel['typy'][typ.id]['kostra'],
                          'dlan_normala': zprava_tel['typy'][typ.id]['dlan_normala'],
                          'dily': {dil: {'stred': v['stred'], 'rozmer': v['rozmer']}
                                   for dil, v in zprava_tel['typy'][typ.id]['dily'].items()}}
                 for typ in typy},
        'dily': list(tela_mh.DILY) + ['telefon'],
        'skupiny': list(kusy_mh.SKUPINY),
        'kusy': kusy_extras,
        'hrdina': hrdina_extras,
        'atlas': {'sirka': rozvrzeni['sirka'], 'vyska': rozvrzeni['vyska'], 'otisk': rozvrzeni['otisk'],
                  'soubory': {k: v['sha256'] for k, v in sorted(rozvrzeni.get('soubory', {}).items())},
                  'posuny': rozvrzeni['posuny'], 'neutralni': atlas_mh.stred_obdelniku(neutralni).tolist(),
                  'kodovani': 'barva = atlas.rgb × vrchol.rgb × 2; UV vlevo nahoře, flipY = false'},
        'kodovani': {'tvar_poloha_m': KROK_POLOHY, 'posun_m': KROK_POSUNU, 'vahy_soucet': 255,
                     'skupina': ['barevna_skupina', 'dil', 'drsnost', 'priznaky'],
                     'priznaky': {'pruchozi': PRIZNAK_PRUCHOZI, 'alfa': PRIZNAK_ALFA},
                     'vazba': 'p = a + u·e1 + v·e2 + dt·t + db·b + dn·n (trojúhelník těla L0 pohlaví)'},
        'licence': 'CC0-1.0',
        'zdroje': [{'archiv': jmeno, 'nazev': a['nazev'], 'adresa': a['url'], 'sha256': a['sha256'],
                    'licence': a['licence']} for jmeno, a in sorted(manifest['archivy'].items())],
    }
    data = zapis_glb(site, extras)
    trojuhelniku = {s[0]: len(s[2]) // 3 for s in site if s[2] is not None}
    zprava['site'] = trojuhelniku
    zprava['bajtu'] = len(data)
    zprava['sha256'] = hashlib.sha256(data).hexdigest()
    zprava['siti'] = len(site)
    return data, zprava


def sestav_model(data, mezi, cil, manifest_cesta, vypis=print):
    """Krok 6, druhá část: postavy-mh.glb a postavy-mh-zprava.json v `cil` (vedle atlasu z `sestav.py atlas`)."""
    from pathlib import Path

    from . import npz
    from . import sestav as sestav_mh
    mezi, cil = Path(mezi), Path(cil)
    for faze in ('urovne', 'hrdina'):
        duvod = sestav_mh.stav_vysledku(faze, mezi, manifest_cesta)
        if duvod:
            raise kusy_mh.ChybaKusu(duvod)
    cesta = cil / 'atlas-rozvrzeni.json'
    if not cesta.is_file():
        raise kusy_mh.ChybaKusu(f'Chybí {cesta}. Nejdřív spusťte `sestav.py atlas`.')
    rozvrzeni = json.loads(cesta.read_text(encoding='utf-8'))
    zdroje, manifest, _ = atlas_mh.nacti_zdroje(data, mezi, manifest_cesta)
    if atlas_mh.otisk_rozvrzeni(atlas_mh.rozvrhni(zdroje)[1]) != rozvrzeni['otisk']:
        raise kusy_mh.ChybaKusu('Rozvržení atlasu neodpovídá mezivýsledkům. Spusťte znovu `sestav.py atlas`.')
    data_glb, zprava = sestav_glb(mezi, cil, manifest, rozvrzeni, zdroje, vypis)
    if len(data_glb) > MAX_BAJTU:
        vypis(f'Pozor: postavy-mh.glb má {len(data_glb)} B, víc než {MAX_BAJTU} B.')
    npz.zapis_atomicky(cil / 'postavy-mh.glb', data_glb)
    zprava['atlas'] = {k: rozvrzeni[k] for k in ('G', 'vyska_obsahu', 'volno_podil', 'otisk', 'soubory')}
    zprava['otisky_mezivysledku'] = {faze: json.loads((mezi / soubor).read_text(encoding='utf-8'))['otisk_sestaveni']
                                     for faze, soubor in (('urovne', 'kusy-zprava.json'),
                                                          ('hrdina', 'hrdina-zprava.json'))}
    text = json.dumps(cista_data(zprava), ensure_ascii=False, indent=1, sort_keys=True) + '\n'
    npz.zapis_atomicky(cil / 'postavy-mh-zprava.json', text.encode('utf-8'))
    vypis(f'Zapsáno do {cil}: postavy-mh.glb ({len(data_glb)} B, {zprava["siti"]} sítí), postavy-mh-zprava.json.')
    return zprava
