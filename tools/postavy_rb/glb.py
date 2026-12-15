"""Kanonický zápis public/models/postavy-profese.glb (E145, krok 6).

Kontejner glTF 2.0 zapisuje `tools/postavy_mh/glb.py` (`zapis_glb`) se stejnými pravidly jako postavy-mh.glb:
uzly bez transformací, jedna primitiva na síť, každý atribut ve vlastním bufferView, indexy u16, pevné pořadí
sítí a klíčů, zaokrouhlená čísla v extras. Stejné vstupy dají bajtově stejný soubor.

Sítě:

- `profese-<klíč>-L0|L1|L2`: pevná síť postavy v klidové póze hry. POSITION i16×4 (0,1 mm, čtvrtá složka 0,
  jako tvary typů E144), NORMAL i8×4 (normalizované), JOINTS_0 (u8×4, díly fyzikální postavy), WEIGHTS_0 (u8×4,
  součet přesně 255). L0 a L1 mají TEXCOORD_0 (u16×2 normalizované, UV atlasu profesí), L2 místo textury
  COLOR_0 (u8×4 normalizované, sRGB, alfa 255): barva vrcholu je průměr barev textury okolních trojúhelníků
  stejného materiálu (průměr ve třech rozích a těžišti jako náhledy autora, vážený plochou, lineárně).
  Vrcholy jsou seřazené podle materiálu. Rozsahy vrcholů materiálů s drsností jsou v extras, takže síť nemá
  atribut _SKUPINA: barva je celá v atlasu, příznak průchozí platí pro celou postavu a drsnost pro materiál.
  POSITION f32 a _SKUPINA by soubor zvětšily o 0,45 MB nad mez 2,0 MB.
- Dvojice stěn zády k sobě (zjednodušení tenkých dílů) zůstanou. Druhá stěna dvojice má vlastní vrcholy, aby
  normály obou stran mířily ven ze své stěny.
- `kus-brasna-muz|zena-L0|L1|L2`: brašna pošťáka jako vázaný kus E144 (`glb_mh.sit_kusu`): UV ve středu
  neutrálního obdélníku atlasu E144 a barva z palety pošťáka podle skupiny.

Extras scény: verze `rb-1`, profese (role, pohlaví, základ, výška, kostra, normála dlaně, kvádry dílů, úrovně
s počty a rozsahy materiálů), kusy (brašna jako kusy E144 s rolí posta), atlas profesí (rozměr, otisk, soubory,
neutrální blok), atlas E144 (otisk, neutrální střed brašny), kódování, licence a zdroje.
"""

import hashlib

import numpy as np

from postavy_mh import atlas as atlas_mh
from postavy_mh import glb as glb_mh
from postavy_mh import nahledy as nahledy_mh
from postavy_mh import sestav as sestav_mh
from postavy_mh import telo as tela_mh
from postavy_rb import atlas as atlas_rb

VERZE = 'rb-1'
MAX_BAJTU = 2_000_000
UROVNE = ('L0', 'L1', 'L2')
KROK_POLOHY = glb_mh.KROK_POLOHY
# Drsnost podle konce jména textury (m172_head → head); neuvedené 0,85.
DRSNOST = {'head': 0.6, 'body': 0.85, 'helmet': 0.45, 'hat': 0.8, 'equipment': 0.7, 'tools': 0.6, 'pistol': 0.5}
BARVA_BEZ_TEXTURY = nahledy_mh.na_linearni(np.array(atlas_rb.BEZ_TEXTURY[:3]) / 255.0)


def drsnost_textury(textura):
    return DRSNOST.get(textura.rsplit('_', 1)[-1], 0.85)


# ------------------------------------------------------------------------------ geometrie ---

def strany(troj):
    """Pořadí stěny mezi stěnami se stejnými třemi vrcholy (0 první, 1 druhá zády k ní, …)."""
    troj = np.asarray(troj, dtype=np.int64)
    serazene = np.sort(troj, axis=1)
    _, inverze = np.unique(serazene, axis=0, return_inverse=True)
    inverze = inverze.reshape(-1)
    strana = np.zeros(len(troj), dtype=np.int64)
    videno = {}
    for t, k in enumerate(inverze.tolist()):
        strana[t] = videno.get(k, 0)
        videno[k] = strana[t] + 1
    return strana


def normaly_rohu(P, troj, strana):
    """Normála každého rohu (T, 3, 3): součet normál stěn (vážených plochou) se stejným vrcholem a stranou.
    Roh, kde se normály vyruší, dostane normálu své stěny."""
    troj = np.asarray(troj, dtype=np.int64)
    pocet = int(strana.max(initial=0)) + 1
    klic = troj * pocet + strana[:, None]
    f = np.cross(P[troj[:, 1]] - P[troj[:, 0]], P[troj[:, 2]] - P[troj[:, 0]])
    soucet = np.zeros((len(P) * pocet, 3))
    for k in range(3):
        np.add.at(soucet, klic[:, k], f)
    n = soucet[klic]
    delka = np.linalg.norm(n, axis=2)
    slabe = delka < 1e-12
    if slabe.any():
        n[slabe] = np.broadcast_to(f[:, None, :], n.shape)[slabe]
        delka = np.linalg.norm(n, axis=2)
    n = n / np.maximum(delka, 1e-12)[..., None]
    n[np.linalg.norm(n, axis=2) < 0.5] = (0.0, 1.0, 0.0)
    return n


def barvy_sten(z, uroven, obrazy):
    """Lineární barva stěn úrovně (T, 3): průměr textury ve třech rozích a těžišti (jako náhledy autora)."""
    uv = z[f'{uroven}_uv']
    mat = z[f'{uroven}_material']
    barvy = np.tile(BARVA_BEZ_TEXTURY, (len(uv), 1))
    for i in range(len(z['textury'])):
        obr = obrazy.get(str(z['textury'][i]))
        vyber = mat == i
        if obr is None or not vyber.any():
            continue
        body = np.concatenate([uv[vyber], uv[vyber].mean(axis=1, keepdims=True)], axis=1).reshape(-1, 2)
        barvy[vyber] = sestav_mh.barvy_z_textury(obr, body).reshape(-1, 4, 3).mean(axis=1)
    return barvy


def sit_profese(postava, z, uroven, uv_atlasu=None, barvy=None):
    """Síť profese jedné úrovně: (síť pro zapis_glb, informace do extras).

    uv_atlasu (T, 3, 2) pro L0 a L1, barvy stěn (T, 3) lineárně pro L2."""
    P = np.asarray(z[f'{uroven}_polohy'], dtype=np.float64)
    troj = np.asarray(z[f'{uroven}_troj'], dtype=np.int64)
    mat = np.asarray(z[f'{uroven}_material'], dtype=np.int64)
    strana = strany(troj)
    klice = [np.repeat(mat[:, None], 3, axis=1), np.repeat(strana[:, None], 3, axis=1)]
    if uv_atlasu is not None:
        klice.insert(0, np.round(np.asarray(uv_atlasu) * 65535))
    puvodni, roh, troj_g = glb_mh.rozdel(troj, *klice)
    # vrcholy seřazené podle materiálu (stabilně), aby materiál byl souvislý rozsah
    mat_v = mat[roh // 3]
    poradi = np.argsort(mat_v, kind='stable')
    nove = np.empty(len(poradi), dtype=np.int64)
    nove[poradi] = np.arange(len(poradi))
    puvodni, roh, mat_v, troj_g = puvodni[poradi], roh[poradi], mat_v[poradi], nove[troj_g]
    N = normaly_rohu(P, troj, strana).reshape(-1, 3)[roh]
    kosti, vahy = glb_mh.vahy255(z[f'{uroven}_kosti'][puvodni], z[f'{uroven}_vahy'][puvodni])
    atributy = [('POSITION', glb_mh.doplnit4(glb_mh.kvantizuj(P[puvodni], KROK_POLOHY, np.int16), np.int16), False),
                ('NORMAL', glb_mh.doplnit4(glb_mh.norm_i8(N), np.int8), True)]
    if uv_atlasu is not None:
        atributy.append(('TEXCOORD_0', glb_mh.uv16(np.asarray(uv_atlasu).reshape(-1, 2)[roh]), True))
    else:
        atributy.append(('COLOR_0', barvy_vrcholu(troj, troj_g, barvy, P, len(puvodni)), True))
    atributy += [('JOINTS_0', kosti, False), ('WEIGHTS_0', vahy, True)]
    materialy = []
    for i in sorted(set(int(m) for m in mat_v)):
        vyber = np.nonzero(mat_v == i)[0]
        textura = str(z['textury'][i])
        materialy.append({'textura': textura, 'drsnost': drsnost_textury(textura),
                          'vrcholy': [int(vyber[0]), int(len(vyber))]})
    info = {'trojuhelniku': int(len(troj)), 'vrcholu': int(len(puvodni)), 'materialy': materialy,
            'dvojic_sten': int((strana > 0).sum())}
    return (f'profese-{postava}-{uroven}', atributy, glb_mh.indexy16(troj_g, len(puvodni))), info


def barvy_vrcholu(troj, troj_g, barvy, P, pocet):
    """COLOR_0 (u8×4, sRGB, alfa 255): průměr lineárních barev stěn u vrcholu vážený plochou stěny."""
    plocha = atlas_rb.plochy_3d(P, troj)
    vaha = np.maximum(plocha, 1e-12)
    soucet = np.zeros((pocet, 3))
    vahy = np.zeros(pocet)
    for k in range(3):
        np.add.at(soucet, troj_g[:, k], barvy * vaha[:, None])
        np.add.at(vahy, troj_g[:, k], vaha)
    lin = soucet / vahy[:, None]
    srgb = np.round(nahledy_mh.na_srgb(lin) * 255)
    return np.concatenate([srgb, np.full((pocet, 1), 255.0)], axis=1).astype(np.uint8)


# ---------------------------------------------------------------------------------- brašna ---

def neutralni_e144(extras_mh):
    """Neutrální obdélník atlasu E144 (pro sit_kusu) ze středu v extras postavy-mh.glb."""
    u, v = extras_mh['atlas']['neutralni']
    w = atlas_mh.NEUTRALNI_BLOK + 2 * atlas_mh.OKRAJ
    x = int(round(u * extras_mh['atlas']['sirka'] - w / 2))
    y = int(round(v * extras_mh['atlas']['vyska'] - w / 2))
    o = atlas_mh.Obdelnik('neutralni', 0, (), atlas_mh.NEUTRALNI_BLOK, -atlas_mh.OKRAJ, -atlas_mh.OKRAJ, w, w, x, y)
    if not np.allclose(atlas_mh.stred_obdelniku(o), [u, v], atol=1e-9):
        raise glb_mh.ChybaGlb('Neutrální střed atlasu E144 neleží na mřížce pixelů.')
    return o


def site_brasny(kusy_brasny, extras_mh):
    """Sítě a extras brašny pošťáka: kusy {jméno: npz kusu} → ([sítě], {jméno: extras kusu})."""
    neutralni = neutralni_e144(extras_mh)
    site, extras = [], {}
    for jmeno, d in sorted(kusy_brasny.items()):
        urovne = {}
        for uroven in UROVNE:
            sit, info, _ = glb_mh.sit_kusu(jmeno, uroven, d, 'doplnek', 'brasna', [neutralni], neutralni)
            site.append(sit)
            urovne[uroven] = info
        extras[jmeno] = {'pohlavi': str(d['pohlavi']), 'druh': 'doplnek', 'polozka': 'brasna', 'role': 'posta',
                         'urovne': urovne}
    return site, extras


# -------------------------------------------------------------------------------- sestavení ---

def extras_profese(postava, z, zaznam, zprava, urovne):
    jmena = [str(j) for j in z['kostra_jmena']]
    return {
        'role': zaznam['role'], 'pohlavi': zaznam['pohlavi'], 'zaklad': zaznam['zaklad'],
        'vyska': zprava['vyska'],
        'kostra': {j: np.asarray(z['kostra'])[i] for i, j in enumerate(jmena)},
        'dlan_normala': z['dlan_normala'],
        'dily': {dil: {'stred': z['dily_stred'][i], 'rozmer': z['dily_rozmer'][i]}
                 for i, dil in enumerate(tela_mh.DILY)},
        'urovne': urovne,
    }


def zdroje_extras(manifest):
    soubory = [{'cesta': s['cesta'], 'sha256': s['sha256']}
               for _, p in sorted(manifest['postavy'].items()) for s in p['soubory']]
    return [{'nazev': 'Microsoft Rocketbox', 'repozitar': manifest['repozitar'], 'revize': manifest['revize'],
             'licence': manifest['licence'], 'licence_soubor': 'licence/rocketbox-mit.txt', 'soubory': soubory}]


def sestav_glb(prevody, zpravy, manifest, atlas, kusy_brasny, extras_mh, obrazy, vypis=print):
    """Bajty GLB a zpráva.

    prevody {postava: pole převodu}, zpravy {postava: zpráva převodu (výška)}, atlas (zdroje, obdelniky, vyska,
    rozvržení se soubory), kusy_brasny {jméno: npz}, extras_mh extras postavy-mh.glb, obrazy {postava: {textura:
    RGBA u8}} pro barvy L2."""
    zdroje, obdelniky, vyska, rozvrzeni = atlas
    site, profese, zprava = [], {}, {'pritazeno_uv': {}}
    for postava, z in sorted(prevody.items()):
        urovne = {}
        for uroven in UROVNE:
            if uroven == 'L2':
                sit, info = sit_profese(postava, z, uroven, barvy=barvy_sten(z, uroven, obrazy[postava]))
            else:
                uv, pritazeno = atlas_rb.uv_urovne(zdroje, obdelniky, vyska, postava, uroven, z)
                sit, info = sit_profese(postava, z, uroven, uv_atlasu=uv)
                zprava['pritazeno_uv'][sit[0]] = pritazeno
            site.append(sit)
            urovne[uroven] = info
        profese[postava] = extras_profese(postava, z, manifest['postavy'][postava], zpravy[postava], urovne)
    site_b, kusy = site_brasny(kusy_brasny, extras_mh)
    site += site_b
    extras = {
        'verze': VERZE,
        'profese': profese,
        'dily': list(tela_mh.DILY),
        'kusy': kusy,
        'atlas': {'sirka': rozvrzeni['sirka'], 'vyska': rozvrzeni['vyska'], 'otisk': rozvrzeni['otisk'],
                  'soubory': {k: v['sha256'] for k, v in sorted(rozvrzeni.get('soubory', {}).items())},
                  'neutralni': rozvrzeni['neutralni'],
                  'kodovani': 'sRGB; barva = atlas × vrchol × 2 lineárně, vrchol L0 a L1 lineárně 0,5; '
                              'L2 barva ve vrcholech (COLOR_0) a UV neutrálního bloku; UV vlevo nahoře, flipY = false'},
        'atlas_mh': {'otisk': extras_mh['atlas']['otisk'], 'neutralni': extras_mh['atlas']['neutralni']},
        'kodovani': {'poloha_m': KROK_POLOHY, 'vahy_soucet': 255,
                     'materialy': 'vrcholy seřazené podle materiálu, rozsah [první, počet] a drsnost v extras',
                     'brasna': 'vázaný kus E144 na trojúhelnících těla L0 pohlaví, UV v atlasu E144'},
        'licence': {'profese': 'MIT', 'brasna': 'CC0-1.0'},
        'zdroje': zdroje_extras(manifest),
    }
    data = glb_mh.zapis_glb(site, extras)
    zprava['site'] = {s[0]: len(s[2]) // 3 for s in site}
    zprava['vrcholy'] = {s[0]: int(len(s[1][0][1])) for s in site}
    zprava['bajtu'] = len(data)
    zprava['sha256'] = hashlib.sha256(data).hexdigest()
    zprava['siti'] = len(site)
    if len(data) > MAX_BAJTU:
        raise glb_mh.ChybaGlb(f'postavy-profese.glb má {len(data)} B, víc než {MAX_BAJTU} B.')
    vypis(f'postavy-profese.glb: {len(data)} B, {len(site)} sítí.')
    return data, zprava
