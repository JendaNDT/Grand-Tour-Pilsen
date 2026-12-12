"""Řízení sestavení realistických postav z dat MakeHuman (E144).

Spouští se z kořene repozitáře přes `python3 -I` (data jsou nedůvěryhodná):

    python3 -I tools/postavy_mh/sestav.py tela [--data data-raw/postavy-mh/rozbaleno]
        [--cil data-raw/postavy-mh/mezi] [--manifest tools/postavy-mh.json]

Podpříkaz `tela` (krok 3) spočítá 12 typů těl a hrdinu z tabulky „typy“ v manifestu (telo.py).
Čte jen soubory ze seznamu „soubory“ v manifestu a každý před rozebráním ověří otiskem sha256.
Do cílové složky zapíše:

- `tela-topologie.npz`: pro každou proxy (male1591, female1605, proxy741) trojúhelníky, UV, váhy
  11 dílů (float64 i kvantizované u8 se 4 vlivy a součtem 255) a převažující díl vrcholu;
- `telo-<typ>.npz`: tvar typu v A-póze, rotace a posuny kostí klidové pózy, měřítko a posun,
  hlavy kostí, proxy L0 a L1 v A-póze i ve výsledné póze, kostra typu a kvádry dílů;
- `tela-zprava.json`: výšky, klouby, počty trojúhelníků, odchylky, odstup rukou od těla a otisky vstupů.

Podpříkaz `kusy` (krok 4, první fáze, jen numpy) napasuje oblečení, boty, vlasy a oči z tabulky „polozky“
na referenční těla M2 a Z2 v klidové póze, postaví kšiltovku, batoh a telefon a zapíše `zdroj-*.npz`,
`doplnek-*.npz`, `telefon.npz`, `obalka-telo-*.npz` a plán pro Blender `kusy-plan.json`.

Podpříkaz `urovne` (krok 4, druhá fáze) spustí interpretem s modulem bpy 5.3.0 (`--bpy-python`)
tools/blender/postavy_mh_urovne.py (zjednodušení, skořápky vlasů a obálky L2 do `bpy-*.npz`), pak úrovně
naváže na L0 proxy referenčního těla, spočítá masky skrytého těla a kontroly a zapíše `kus-*.npz`
a `kusy-zprava.json`. `--bez-blenderu` použije uložené `bpy-*.npz`, `--nahledy SLOŽKA` vykreslí náhledy
chodců `chodci-*.jpg`.

Výpočty jsou ve float64, kvantizují se až v distribuovaném modelu (krok 6). Pole .npz mají pevné
pořadí a soubory jsou bajtově stejné při každém běhu na stejném stroji (npz.py). Na jiném procesoru
může OpenBLAS (násobení malých matic) nebo matematická knihovna zvolit jiné jádro a poslední bity
float64 se mohou lišit; bajtovou shodu distribuovaného modelu zajistí až kvantizace v kroku 6.
"""

import argparse
import hashlib
import io
import json
import math
import subprocess
import sys
import time
from pathlib import Path

import numpy as np

if __package__ in (None, ''):
    # python3 -I nepřidá složku skriptu do cesty modulů; balíček postavy_mh leží v tools/.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from postavy_mh import kusy as kusy_mh  # noqa: E402
from postavy_mh import npz  # noqa: E402
from postavy_mh import pack as packy  # noqa: E402
from postavy_mh import telo as tela_mh  # noqa: E402

KOREN = Path(__file__).resolve().parents[2]
MANIFEST = KOREN / 'tools' / 'postavy-mh.json'
DATA = KOREN / 'data-raw' / 'postavy-mh' / 'rozbaleno'
CIL = KOREN / 'data-raw' / 'postavy-mh' / 'mezi'
VERZE_ZPRAVY = 'tela-1'
VERZE_PLANU = 'kusy-1'
BLENDER_SKRIPT = KOREN / 'tools' / 'blender' / 'postavy_mh_urovne.py'


def kratke_jmeno(proxy):
    return proxy[len('body_'):] if proxy.startswith('body_') else proxy


def _cislo(x, mist=6):
    hodnota = round(float(x), mist)
    return 0.0 if hodnota == 0 else hodnota


def zaokrouhli(objekt, mist=6):
    """Převede numpy hodnoty na JSON a zaokrouhlí desetinná čísla (deterministický zápis)."""
    if isinstance(objekt, dict):
        return {str(k): zaokrouhli(v, mist) for k, v in objekt.items()}
    if isinstance(objekt, (list, tuple)):
        return [zaokrouhli(v, mist) for v in objekt]
    if isinstance(objekt, np.ndarray):
        return zaokrouhli(objekt.tolist(), mist)
    if isinstance(objekt, (bool, np.bool_)):
        return bool(objekt)
    if isinstance(objekt, (int, np.integer)):
        return int(objekt)
    if isinstance(objekt, (float, np.floating)):
        if not math.isfinite(objekt):
            raise ValueError('Zpráva obsahuje NaN nebo nekonečno.')
        return _cislo(objekt, mist)
    return objekt


def pole_topologie(podklady, topologie):
    pole = {
        'kosti_jmena': np.array(podklady.rig.jmena),
        'kosti_rodic': podklady.rig.rodic.astype(np.int32),
        'dily_jmena': np.array(tela_mh.DILY),
    }
    for jmeno, topo in topologie.items():
        k = kratke_jmeno(jmeno)
        pole.update({
            f'{k}_troj': topo.troj.astype(np.int32),
            f'{k}_troj_uv': topo.troj_uv.astype(np.int32),
            f'{k}_uv': topo.uv,
            f'{k}_vahy11': topo.W11,
            f'{k}_kosti': topo.kosti,
            f'{k}_vahy': topo.vahy,
            f'{k}_dil': topo.dil.astype(np.uint8),
            f'{k}_prehozene': topo.prehozene,
        })
    return pole


def pole_tela(telo):
    return {
        'hm08_a': telo.hm08_a,
        'hm08': telo.hm08,
        'kosti_hlavy_a': telo.hlavy_a,
        'kosti_konce_a': telo.konce_a,
        'kosti_R': telo.R,
        'kosti_t': telo.t,
        'kosti_hlavy': telo.hlavy,
        'kosti_konce': telo.konce,
        'meritko': np.array(telo.meritko),
        'posun': telo.posun,
        'L0_a': telo.proxy_a['L0'],
        'L1_a': telo.proxy_a['L1'],
        'L0': telo.proxy['L0'],
        'L1': telo.proxy['L1'],
        'kostra_jmena': np.array(list(telo.kostra)),
        'kostra': np.array(list(telo.kostra.values())),
        'dlan_normala': telo.dlan_normala,
        'dily_stred': telo.dily_stred,
        'dily_rozmer': telo.dily_rozmer,
        'dily_faktor': telo.dily_faktor,
    }


def zprava_proxy(podklady, topologie):
    uv_zakladni = podklady.sit.uv_vrcholu()
    vysledek = {}
    for jmeno, topo in topologie.items():
        proxy = podklady.proxy[jmeno]
        chyba = tela_mh.chyba_uv(proxy, uv_zakladni)
        svy = tela_mh.chyba_uv_svy(proxy, podklady.sit)
        q = topo.vahy.astype(np.int64)
        vlivu = (q > 0).sum(axis=1)
        orezane = tela_mh.orizni_vahy(topo.W11)
        odchylka = np.abs(tela_mh.rozbal_vahy(topo.kosti, topo.vahy, len(tela_mh.DILY)) - orezane).max()
        vysledek[kratke_jmeno(jmeno)] = {
            'vrcholu': proxy.pocet_vrcholu,
            'sten': len(proxy.velikosti_sten),
            'trojuhelniku': len(topo.troj),
            'prehozenych_uhlopricek': int(topo.prehozene.sum()),
            # Odchylka podle prvního UV vrcholu hm08 (na švech až 1) a odchylka s ohledem na švy.
            'uv_odchylka': {'median': float(np.median(chyba)), 'p95': float(np.percentile(chyba, 95)),
                            'max': float(chyba.max())},
            'uv_odchylka_svy': {'median': float(np.median(svy)), 'p95': float(np.percentile(svy, 95)),
                                'p99': float(np.percentile(svy, 99)), 'max': float(svy.max())},
            'vahy': {'soucet_min': int(q.sum(axis=1).min()), 'soucet_max': int(q.sum(axis=1).max()),
                     'vlivu_max': int(vlivu.max()),
                     'vrcholu_podle_vlivu': [int((vlivu == n).sum()) for n in range(1, 5)],
                     'odchylka_kvantizace_max': float(odchylka),
                     'ztraceno_orezem_max': float(np.abs(orezane - topo.W11).sum(axis=1).max() / 2)},
            'dily_vrcholu': {d: int((topo.dil == i).sum()) for i, d in enumerate(tela_mh.DILY)},
        }
    return vysledek


def zprava_tela(podklady, telo, topologie):
    kontrola = tela_mh.kontroly_tela(podklady, telo, topologie)
    return {
        'pohlavi': telo.typ.pohlavi,
        'makro': {'vek': telo.typ.vek, 'vaha': telo.typ.vaha, 'svaly': telo.typ.svaly},
        'vyska': telo.typ.vyska,
        'kuze': telo.typ.kuze,
        'reference': telo.typ.reference,
        'meritko': telo.meritko,
        'stehno_ven_stupne': [telo.stehno_ven[1], telo.stehno_ven[-1]],
        'targety': [[rel, vaha] for rel, vaha in telo.targety],
        'chybejici_targety': telo.chybejici_targety,
        'kostra': telo.kostra,
        'dlan_normala': telo.dlan_normala,
        'dily': {d: {'stred': telo.dily_stred[i], 'rozmer': telo.dily_rozmer[i],
                     'zmenseni': telo.dily_faktor[i], 'podil_vrcholu': kontrola['kvadry_podil'][i]}
                 for i, d in enumerate(tela_mh.DILY)},
        'kontroly': {k: v for k, v in kontrola.items() if k != 'kvadry_podil'},
    }


def sestav_tela(data, cil, manifest=MANIFEST, vypis=print):
    """Celý krok 3: načte podklady, spočítá typy a zapíše npz a zprávu. Vrátí zprávu (dict)."""
    manifest = tela_mh.nacti_json(manifest)
    typy = tela_mh.typy_z_manifestu(manifest)
    podklady = tela_mh.nacti_podklady(data, tela_mh.otisky_manifestu(manifest))
    tela, topologie = tela_mh.sestav_tela(podklady, typy)
    cil = Path(cil)
    npz.uloz_npz(cil / 'tela-topologie.npz', pole_topologie(podklady, topologie))
    for jmeno, telo in tela.items():
        npz.uloz_npz(cil / f'telo-{jmeno}.npz', pole_tela(telo))
    otisky = dict(podklady.otisky)
    otisky.update(podklady.targety.otisky)
    zprava = {
        'verze': VERZE_ZPRAVY,
        'rig': {'kosti': len(podklady.rig.jmena), 'dily': list(tela_mh.DILY)},
        'proxy': zprava_proxy(podklady, topologie),
        'typy': {jmeno: zprava_tela(podklady, telo, topologie) for jmeno, telo in tela.items()},
        'vstupy': dict(sorted(otisky.items())),
    }
    zprava = zaokrouhli(zprava)
    text = json.dumps(zprava, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    npz.zapis_atomicky(cil / 'tela-zprava.json', text.encode('utf-8'))
    for jmeno, z in zprava['typy'].items():
        k, kon = z['kostra'], z['kontroly']
        odstup = min(min(kon['proxy'][u]['odstup_ruky']) for u in ('L0', 'L1'))
        vypis(f'{jmeno:7s} {z["pohlavi"]:4s} výška {z["vyska"]:.2f} m, měřítko {z["meritko"]:.4f}, '
              f'kyčel {k["kycel1"][1]:.3f}, koleno {k["koleno1"][1]:.3f}, krk {k["krk"][1]:.3f}, '
              f'rameno ({k["rameno1"][0]:.3f}; {k["rameno1"][1]:.3f}), zápěstí z {kon["zapesti_z"][0]:.3f}, '
              f'odstup ruky {1000 * odstup:.1f} mm')
    for jmeno, z in zprava['proxy'].items():
        svy = z['uv_odchylka_svy']
        vypis(f'proxy {jmeno}: {z["trojuhelniku"]} trojúhelníků, UV medián {z["uv_odchylka"]["median"]:.4f}, '
              f'UV podle švů p95 {svy["p95"]:.4f} a max {svy["max"]:.4f}, '
              f'přehozené úhlopříčky {z["prehozenych_uhlopricek"]}')
    vypis(f'Zapsáno do {cil}: tela-topologie.npz, {len(tela)} × telo-<typ>.npz, tela-zprava.json.')
    return zprava


def plan_kusu(polozky, zdroje):
    """Plán pro Blender: kusy s cíli úrovní a obálky L2 pro každé oblečení s jeho botami."""
    kusy = []
    for jmeno, z in sorted(zdroje.items()):
        cile = polozky[z.polozka].cile
        kusy.append({'jmeno': jmeno, 'druh': z.druh, 'pohlavi': z.pohlavi, 'cile': dict(sorted(cile.items()))})
    obalky = []
    for p in polozky.values():
        if p.druh == 'obleceni':
            for pohlavi in p.pohlavi:
                obalky.append({'jmeno': f'obalka-{kusy_mh.jmeno_kusu(p, pohlavi)}', 'pohlavi': pohlavi,
                               'obleceni': kusy_mh.jmeno_kusu(p, pohlavi),
                               'boty': kusy_mh.jmeno_kusu(polozky[p.boty], pohlavi),
                               'cil': kusy_mh.STROPY_KUSU['obalka']['L2']})
    return {'verze': VERZE_PLANU, 'kusy': kusy, 'obalky': sorted(obalky, key=lambda o: o['jmeno'])}


def pole_doplnku(urovne):
    pole = {}
    for uroven, (P, troj, skupina, cast) in sorted(urovne.items()):
        pole.update({f'{uroven}_polohy': P, f'{uroven}_troj': troj.astype(np.int32),
                     f'{uroven}_skupina': skupina.astype(np.uint8), f'{uroven}_cast': cast.astype(np.uint8)})
    return pole


def nacti_vstupy_kusu(data, mezi, manifest):
    """Manifest, položky, podklady, těla typů a topologie (společné pro `kusy` a `urovne`)."""
    manifest = tela_mh.nacti_json(manifest)
    typy = tela_mh.typy_z_manifestu(manifest)
    polozky = kusy_mh.polozky_z_manifestu(manifest)
    overene = tela_mh.otisky_manifestu(manifest)
    podklady = tela_mh.nacti_podklady(data, overene)
    mezi = Path(mezi)
    if not (mezi / 'tela-topologie.npz').is_file():
        raise tela_mh.ChybaDat(f'Chybí {mezi / "tela-topologie.npz"}. Nejdřív spusťte `sestav.py tela`.')
    tela = kusy_mh.nacti_tela(mezi, typy)
    topologie = kusy_mh.topologie_tel(podklady, npz.nacti_npz(mezi / 'tela-topologie.npz'))
    return manifest, typy, polozky, overene, podklady, tela, topologie


def sestav_kusy(data, mezi, manifest=MANIFEST, vypis=print):
    """První fáze kroku 4: zdroje kusů, doplňky, telefon, vstup obálek a plán pro Blender."""
    manifest, typy, polozky, overene, podklady, tela, topologie = nacti_vstupy_kusu(data, mezi, manifest)
    otisky = {}
    zdroje, doplnky, telefon = kusy_mh.sestav_zdroje(podklady, Path(data), polozky, manifest['pravidla'], tela,
                                                     topologie, overene, otisky)
    mezi = Path(mezi)
    for jmeno, z in sorted(zdroje.items()):
        npz.uloz_npz(mezi / f'zdroj-{jmeno}.npz', kusy_mh.zdroj_do_npz(z))
    for jmeno, urovne in sorted(doplnky.items()):
        npz.uloz_npz(mezi / f'doplnek-{jmeno}.npz', pole_doplnku(urovne))
    polohy, normaly, troj, skupina = telefon
    npz.uloz_npz(mezi / 'telefon.npz', {'polohy': polohy, 'normaly': normaly, 'troj': troj.astype(np.int32),
                                        'skupina': skupina.astype(np.uint8)})
    for pohlavi, typ in kusy_mh.REFERENCE.items():
        npz.uloz_npz(mezi / f'obalka-telo-{pohlavi}.npz',
                     {'L0_a': tela[typ].L0_a, 'troj': topologie[pohlavi, 'L0'].troj.astype(np.int32)})
    plan = plan_kusu(polozky, zdroje)
    plan['vstupy'] = dict(sorted(otisky.items()))
    text = json.dumps(plan, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    npz.zapis_atomicky(mezi / 'kusy-plan.json', text.encode('utf-8'))
    for jmeno, z in sorted(zdroje.items()):
        vypis(f'{jmeno:22s} {z.druh:8s} {z.pohlavi:4s} {len(z.troj):6d} trojúhelníků, {len(z.polohy):6d} vrcholů, '
              f'{int(z.ostrov.max()) + 1:3d} ostrovů UV, skrytých vrcholů hm08 {len(z.skryte_hm08)}')
    for jmeno, urovne in sorted(doplnky.items()):
        vypis(f'{jmeno:22s} doplněk  ' + ', '.join(f'{u} {len(v[1])}' for u, v in sorted(urovne.items())))
    vypis(f'Zapsáno do {mezi}: {len(zdroje)} × zdroj-*.npz, {len(doplnky)} × doplnek-*.npz, telefon.npz, '
          f'obalka-telo-*.npz, kusy-plan.json.')
    return plan


def _statistika(hodnoty):
    hodnoty = np.asarray(hodnoty, dtype=np.float64)
    return {'min': float(hodnoty.min()), 'max': float(hodnoty.max()), 'prumer': float(hodnoty.mean())}


def zprava_urovne(z, u, uroven):
    """Počty, převrácené UV, okraje a masky (tělo, u oblečení boty) jedné úrovně kusu.

    Převrácené UV se počítají u každé úrovně s texturou; bez textury (ostrov −1) jsou obálky L2, doplňky
    a skořápky vlasů L1 a L2.
    """
    radek = {'trojuhelniku': len(u.troj), 'vrcholu': len(u.polohy),
             'skupiny': {kusy_mh.SKUPINY[g]: int(n) for g, n in enumerate(np.bincount(u.skupina, minlength=20)) if n},
             'textura': bool((u.ostrov >= 0).all()), 'posun_max_m': float(np.abs(u.vazba.posun).max())}
    okraje, nevariete = kusy_mh.hrany_site(u.troj)
    radek['okrajovych_hran'] = okraje
    radek['nevarietnich_hran'] = nevariete
    if z is not None and radek['textura']:
        znamenko = kusy_mh.znamenka_uv(z, u.polohy, u.troj, u.ostrov, u.otoceno)
        prevracene, degenerovane = kusy_mh.prevracene_uv(u.uv, u.troj, znamenko)
        radek['prevracene_uv'] = int(prevracene.sum())
        radek['degenerovane_uv'] = int(degenerovane.sum())
    if u.skryti is not None:
        radek['skryte_telo'] = {'celkem': int(u.skryti.sum()), 'podle_deleteverts': u.skryti_dv,
                                'vraceno_overenim': u.skryti_vraceno, 'z': len(u.skryti)}
    if u.skryti_bot is not None:
        radek['skryte_boty'] = {'celkem': int(u.skryti_bot.sum()), 'z': len(u.skryti_bot)}
    return radek


def nacti_bpy(mezi, jmeno, vstupy, popis, skript=BLENDER_SKRIPT):
    """Výsledek Blenderu bpy-<jméno>.npz, ověřený otiskem vstupů: zdroj-*.npz, text skriptu Blenderu,
    cíle z plánu a parametry Blenderu (pole `parametry`, npz.otisk_blenderu)."""
    cesta = Path(mezi) / f'bpy-{jmeno}.npz'
    if not cesta.is_file():
        raise kusy_mh.ChybaKusu(f'Chybí {cesta.name}. Spusťte `sestav.py urovne` bez --bez-blenderu.')
    b = npz.nacti_npz(cesta)
    if ('vstup' not in b or 'parametry' not in b
            or str(b['vstup']) != npz.otisk_blenderu(vstupy, skript, popis, str(b['parametry']))):
        raise kusy_mh.ChybaKusu(f'{cesta.name} vznikl z jiných vstupů nebo cílů, než jsou teď v {Path(mezi)}. '
                                'Spusťte `sestav.py urovne` bez --bez-blenderu.')
    return b


def tela_podle_pohlavi(tela):
    """{pohlaví: [těla typů v pořadí id]}."""
    return {pohlavi: [t for _, t in sorted(tela.items()) if t.pohlavi == pohlavi] for pohlavi in kusy_mh.POHLAVI}


def sestav_urovne(data, mezi, manifest=MANIFEST, bpy_python=None, blender=True, nahledy=None, vypis=print):
    """Druhá fáze kroku 4: Blender, úrovně kusů, obálky, masky, vazby a kontroly do kusy-zprava.json."""
    manifest, typy, polozky, overene, podklady, tela, topologie = nacti_vstupy_kusu(data, mezi, manifest)
    pravidla = manifest['pravidla']
    mezi = Path(mezi)
    plan = json.loads((mezi / 'kusy-plan.json').read_text(encoding='utf-8'))
    if plan.get('verze') != VERZE_PLANU:
        raise kusy_mh.ChybaKusu('Plán kusů je z jiné verze. Spusťte znovu `sestav.py kusy`.')
    if blender:
        prikaz = [str(bpy_python or sys.executable), '-I', str(BLENDER_SKRIPT), '--mezi', str(mezi)]
        vypis('Blender: ' + ' '.join(prikaz))
        subprocess.run(prikaz, check=True, stdout=subprocess.DEVNULL)
    jmena = list(podklady.rig.jmena)
    tela_pohlavi = tela_podle_pohlavi(tela)
    kusy, druhy, zdroje, zprava_kusu = {}, {}, {}, {}
    zacatek = time.time()
    packy_kusu = {}
    # boty před oblečením: nohavice se odsouvají od bot stejné úrovně
    for k in sorted(plan['kusy'], key=lambda k: (k['druh'] != 'boty', k['jmeno'])):
        jmeno = k['jmeno']
        z = kusy_mh.zdroj_z_npz(npz.nacti_npz(mezi / f'zdroj-{jmeno}.npz'))
        b = nacti_bpy(mezi, jmeno, [mezi / f'zdroj-{jmeno}.npz'], json.dumps(k['cile'], sort_keys=True))
        polozka = polozky[z.polozka]
        ref = tela[kusy_mh.REFERENCE[z.pohlavi]]
        pack = kusy_mh.nacti_pack_overeny(Path(data), polozka.soubor, overene, {}, len(podklady.sit.v))
        packy_kusu[jmeno] = pack
        presne = [(t.L0, kusy_mh.presne_napasovani(pack, z.W53, t)) for _, t in sorted(tela.items())
                  if t.pohlavi == z.pohlavi]
        boty = kusy_mh.jmeno_kusu(polozky[polozka.boty], z.pohlavi) if z.druh == 'obleceni' else None
        urovne = {}
        for uroven in sorted(k['cile']):
            prekazka = (kusy[boty][uroven].polohy, kusy[boty][uroven].troj) if boty else None
            u = kusy_mh.uroven_kusu(z, polozka, uroven, b, ref, topologie[z.pohlavi, 'L0'], jmena, presne,
                                    prekazka, tela_pohlavi[z.pohlavi], topologie[z.pohlavi, 'L1'])
            kusy_mh.masky_urovne(u, z.druh, uroven, z.skryte_hm08, ref, topologie, z.pohlavi)
            if z.druh == 'obleceni' or (z.druh == 'boty' and uroven == 'L0'):
                # látka nad skryté tělo všech typů, aby vrácené trojúhelníky neprostupovaly látkou. Boty L1
                # ne: kotník L1 v ponožce ze 12 m nerozeznáš a odsun by vrátil do kreslení 15 trojúhelníků
                boty_l0 = z.druh == 'boty'
                kusy_mh.odsun_nad_telo(u, u.skryti_kandidati, tela_pohlavi[z.pohlavi], ref,
                                       topologie[z.pohlavi, 'L0'], topologie[z.pohlavi, uroven].troj, uroven,
                                       strop=kusy_mh.MAX_NAD_TELEM_BOT if boty_l0 else None,
                                       dolu=kusy_mh.CHODIDLO_DOLU if boty_l0 else None, jen_lic=boty_l0)
            urovne[uroven] = u
        kusy[jmeno], druhy[jmeno], zdroje[jmeno] = urovne, z.druh, z
        vypis(f'{jmeno:22s} ' + ', '.join(f'{u} {len(v.troj)}' for u, v in sorted(urovne.items()))
              + f' ({time.time() - zacatek:.0f} s)')
    # Oblečení nese masku svých bot: lem vysoké ponožky pod nohavicí (L0 a L1).
    for jmeno, z in sorted(zdroje.items()):
        if z.druh != 'obleceni':
            continue
        boty = kusy_mh.jmeno_kusu(polozky[polozky[z.polozka].boty], z.pohlavi)
        for uroven in ('L0', 'L1'):
            kusy[jmeno][uroven].skryti_bot = kusy_mh.maska_bot(
                kusy[jmeno][uroven], kusy[boty][uroven], tela[kusy_mh.REFERENCE[z.pohlavi]],
                tela_pohlavi[z.pohlavi], topologie[z.pohlavi, 'L0'], uroven)
    # Kandidáti masek těla z referenčního těla se ověří na všech typech pohlaví.
    for pohlavi in kusy_mh.POHLAVI:
        for uroven in ('L0', 'L1'):
            kusy_mh.over_masky([kusy[j][uroven] for j, z in sorted(zdroje.items())
                                if z.pohlavi == pohlavi and uroven in kusy[j]],
                               tela_pohlavi[pohlavi], topologie, pohlavi, uroven)
    vypis(f'Masky těla a bot ověřené na všech typech ({time.time() - zacatek:.0f} s).')
    for jmeno, z in sorted(zdroje.items()):
        urovne = kusy[jmeno]
        meta = {'jmeno': jmeno, 'polozka': z.polozka, 'pohlavi': z.pohlavi, 'druh': z.druh}
        npz.uloz_npz(mezi / f'kus-{jmeno}.npz', kusy_mh.pole_kusu(urovne, jmena, meta))
        zprava_kusu[jmeno] = {'druh': z.druh, 'pohlavi': z.pohlavi, 'polozka': z.polozka,
                              'zdroj_trojuhelniku': len(z.troj),
                              'urovne': {u: zprava_urovne(z, v, u) for u, v in sorted(urovne.items())}}
    for o in plan['obalky']:
        jmeno, pohlavi = o['jmeno'], o['pohlavi']
        ref = tela[kusy_mh.REFERENCE[pohlavi]]
        topo0 = topologie[pohlavi, 'L0']
        obl, bot = zdroje[o['obleceni']], zdroje[o['boty']]
        # tělo jen tam, kde ho oblečení a boty na L0 referenčního těla zakrývají (kandidáti masek před
        # ověřením): jinak by obálka nad tenkou látkou dostala skupinu kůže. Trojúhelníky vrácené ověřením jsou
        # vidět jen škvírou u lemu nebo z jiného typu; na hrubé obálce by z nich vznikly klíny kůže na látce.
        viditelne = topo0.troj[~(kusy[o['obleceni']]['L0'].skryti_kandidati | kusy[o['boty']]['L0'].skryti_kandidati)]
        zdroje_a = [(ref.L0_a, viditelne, topo0.W53, np.full(len(viditelne), kusy_mh.SKUPINA['kuze'])),
                    (obl.polohy_a, obl.troj, obl.W53, obl.skupina), (bot.polohy_a, bot.troj, bot.W53, bot.skupina)]
        b = nacti_bpy(mezi, jmeno, [mezi / f'obalka-telo-{pohlavi}.npz', mezi / f'zdroj-{o["obleceni"]}.npz',
                                    mezi / f'zdroj-{o["boty"]}.npz'], json.dumps({'cil': o['cil']}, sort_keys=True))
        u = kusy_mh.uroven_obalky(b, ref, topo0, zdroje_a, jmena)
        meta = {'jmeno': jmeno, 'polozka': obl.polozka, 'pohlavi': pohlavi, 'druh': 'obalka'}
        npz.uloz_npz(mezi / f'kus-{jmeno}.npz', kusy_mh.pole_kusu({'L2': u}, jmena, meta))
        kusy[jmeno], druhy[jmeno] = {'L2': u}, 'obalka'
        zprava_kusu[jmeno] = {'druh': 'obalka', 'pohlavi': pohlavi, 'polozka': obl.polozka, 'boty': bot.polozka,
                              'urovne': {'L2': zprava_urovne(None, u, 'L2')}}
    for p in polozky.values():
        if p.druh != 'doplnek':
            continue
        for pohlavi in p.pohlavi:
            jmeno = kusy_mh.jmeno_kusu(p, pohlavi)
            d = npz.nacti_npz(mezi / f'doplnek-{jmeno}.npz')
            ref = tela[kusy_mh.REFERENCE[pohlavi]]
            topo0 = topologie[pohlavi, 'L0']
            if p.id == 'ksiltovka':
                # Kšiltovka L2 nad skořápkami vlasů L2 (o 5–15 mm větší než karty, ze kterých vzniká L0 a L1).
                skorapky = [(kusy[v]['L2'].polohy, kusy[v]['L2'].troj) for v in sorted(kusy)
                            if druhy[v] == 'vlasy' and zdroje[v].pohlavi == pohlavi
                            and kusy_mh.doplnek_povolen('ksiltovka', zdroje[v].polozka, pravidla)]
                P2, t2, g2, c2 = kusy_mh.ksiltovka(ref.L0, kusy_mh.troj_dilu(topo0, 'hlava'), ref.kostra, skorapky,
                                                   'L2')
                d.update({'L2_polohy': P2, 'L2_troj': t2, 'L2_skupina': g2, 'L2_cast': c2})
            urovne = {}
            for uroven in kusy_mh.UROVNE:
                u = kusy_mh.uroven_doplnku(jmeno, d[f'{uroven}_polohy'], d[f'{uroven}_troj'].astype(np.int64),
                                           d[f'{uroven}_skupina'].astype(np.int64), d[f'{uroven}_cast'],
                                           ref, topo0, jmena, tela_pohlavi[pohlavi])
                if p.id == 'batoh':
                    # popruhy nad látku všech oblečení, se kterými se batoh nosí (na L2 nad obálky)
                    povolene = [o for o, z in sorted(zdroje.items()) if z.druh == 'obleceni' and z.pohlavi == pohlavi
                                and kusy_mh.doplnek_povolen('batoh', None, pravidla, z.polozka)]
                    latky = [kusy[f'obalka-{o}']['L2'] if uroven == 'L2' else kusy[o][uroven] for o in povolene]
                    kusy_mh.odsun_popruhu(u, latky, tela_pohlavi[pohlavi], ref, topo0)
                kusy_mh.masky_urovne(u, 'doplnek', uroven, np.zeros(0, dtype=np.int64), ref, topologie, pohlavi)
                if uroven != 'L2':
                    kusy_mh.over_masky([u], tela_pohlavi[pohlavi], topologie, pohlavi, uroven)
                urovne[uroven] = u
            meta = {'jmeno': jmeno, 'polozka': p.id, 'pohlavi': pohlavi, 'druh': 'doplnek'}
            npz.uloz_npz(mezi / f'kus-{jmeno}.npz', kusy_mh.pole_kusu(urovne, jmena, meta))
            kusy[jmeno], druhy[jmeno] = urovne, 'doplnek'
            zprava_kusu[jmeno] = {'druh': 'doplnek', 'pohlavi': pohlavi, 'polozka': p.id,
                                  'urovne': {u: zprava_urovne(None, v, u) for u, v in sorted(urovne.items())}}
    vypis(f'Kusy, doplňky a obálky hotové ({time.time() - zacatek:.0f} s).')
    zprava = {'verze': 'kusy-1', 'kusy': zprava_kusu, 'vazba_na': 'L0 proxy referenčního těla (M2, Z2)'}
    zprava['kontroly'] = kontroly_kusu(packy_kusu, polozky, pravidla, typy, tela, topologie, kusy, druhy, zdroje,
                                       jmena, vypis)
    zprava['vstupy'] = plan['vstupy']
    zprava = zaokrouhli(zprava, 4)
    text = json.dumps(zprava, ensure_ascii=False, indent=2, sort_keys=True) + '\n'
    npz.zapis_atomicky(mezi / 'kusy-zprava.json', text.encode('utf-8'))
    vypis(f'Zapsáno do {mezi}: {len(kusy)} × kus-*.npz a kusy-zprava.json ({time.time() - zacatek:.0f} s).')
    if nahledy:
        polozky_kusu = {k: v['polozka'] for k, v in zprava_kusu.items()}
        sestav_nahledy(mezi, Path(data), Path(nahledy), manifest, polozky, polozky_kusu, pravidla, typy, tela,
                       topologie, kusy, druhy, bpy_python, vypis)
    return zprava


def kontroly_kusu(packy_kusu, polozky, pravidla, typy, tela, topologie, kusy, druhy, zdroje, jmena, vypis):
    """Kontroly kroku 4 nad hotovými kusy (výsledky jdou do zprávy, meze hlídají testy)."""
    kontroly = {'vazba': {}}
    zacatek = time.time()
    for jmeno, z in sorted(zdroje.items()):
        kontroly['vazba'][jmeno] = kusy_mh.kontrola_vazby(z, packy_kusu[jmeno], kusy[jmeno], tela,
                                                          topologie[z.pohlavi, 'L0'])
    vypis(f'Vazby proti přesnému napasování hotové ({time.time() - zacatek:.0f} s).')
    podoby = kusy_mh.podoby_pro_kontrolu(typy, polozky, pravidla)
    kontroly['paprsky'] = []
    for p in podoby:
        vysledek = kusy_mh.porovnej_urovne(p, tela[p.typ], topologie, kusy, druhy)
        kontroly['paprsky'].append({'podoba': [p.typ] + kusy_mh.kusy_podoby(p), **vysledek})
    vypis(f'Paprsky L0/L1/L2 pro {len(podoby)} podob hotové ({time.time() - zacatek:.0f} s).')
    kontroly['diry_po_masce'] = []
    for p in podoby:
        vysledek = kusy_mh.diry_po_masce(p, tela[p.typ], topologie, kusy, druhy)
        kontroly['diry_po_masce'].append({'podoba': [p.typ] + kusy_mh.kusy_podoby(p), **vysledek})
    kontroly['boty_skrz_nohavici'] = {}
    for jmeno, z in sorted(zdroje.items()):
        if z.druh != 'obleceni':
            continue
        boty = kusy_mh.jmeno_kusu(polozky[polozky[z.polozka].boty], z.pohlavi)
        radek = {}
        for typ, telo in sorted(tela.items()):
            if telo.pohlavi != z.pohlavi:
                continue
            for uroven in ('L0', 'L1'):
                pocet, vyska = kusy_mh.boty_skrz_nohavici(kusy[jmeno][uroven], kusy[boty][uroven], telo,
                                                          topologie[z.pohlavi, 'L0'], uroven)
                radek[f'{typ}_{uroven}'] = {'paprsku': pocet, 'nejvyse_m': vyska}
        kontroly['boty_skrz_nohavici'][jmeno] = radek
    # kůže vrácená ověřením masky nesmí být vidět skrz látku (oblečení a boty × typ × L0, L1)
    kontroly['kuze_skrz_latku'] = {}
    for jmeno, z in sorted(zdroje.items()):
        if z.druh not in ('obleceni', 'boty'):
            continue
        radek = {}
        for typ, telo in sorted(tela.items()):
            if telo.pohlavi != z.pohlavi:
                continue
            for uroven in ('L0', 'L1'):
                u = kusy[jmeno][uroven]
                pocet, vyska = kusy_mh.kuze_skrz_latku(u, telo, topologie, z.pohlavi, uroven, u.skryti_kandidati)
                radek[f'{typ}_{uroven}'] = {'pixelu': pocet, 'nejvyse_m': vyska}
        kontroly['kuze_skrz_latku'][jmeno] = radek
    vypis(f'Díry po masce, boty skrz nohavici a kůže skrz látku hotové ({time.time() - zacatek:.0f} s).')
    nejhorsi = {u: {'trojuhelniku': 0, 'telo': 0, 'podoba': None, 'podoba_telo': None} for u in kusy_mh.UROVNE}
    for p in kusy_mh.vsechny_podoby(polozky, pravidla):
        for uroven, (celkem, telo) in kusy_mh.pocty_podoby(p, kusy, topologie).items():
            n = nejhorsi[uroven]
            if celkem > n['trojuhelniku']:
                n['trojuhelniku'], n['podoba'] = celkem, kusy_mh.kusy_podoby(p)
            if telo > n['telo']:
                n['telo'], n['podoba_telo'] = telo, kusy_mh.kusy_podoby(p)
    kontroly['nejhorsi_podoba'] = nejhorsi
    kontroly['doplnky_a_vlasy'] = {}
    for jmeno, druh in sorted(druhy.items()):
        if druh != 'doplnek':
            continue
        pohlavi = 'zena' if jmeno.endswith('-zena') else 'muz'
        doplnek = jmeno.split('-')[0]
        vlasy = [j for j, z in sorted(zdroje.items()) if z.druh == 'vlasy' and z.pohlavi == pohlavi
                 and kusy_mh.doplnek_povolen(doplnek, z.polozka, pravidla)]
        radek = {}
        for v in vlasy:
            for uroven in kusy_mh.UROVNE:
                hloubky = []
                for typ, telo in sorted(tela.items()):
                    if telo.pohlavi != pohlavi:
                        continue
                    topo0 = topologie[pohlavi, 'L0']
                    if doplnek == 'ksiltovka':
                        hloubky.append(kusy_mh.prunik_ksiltovky(kusy[jmeno][uroven], kusy[v][uroven], telo, topo0))
                    else:
                        hloubky.append(kusy_mh.prunik_batohu(kusy[jmeno][uroven], kusy[v][uroven], telo, topo0))
                radek[f'{v}_{uroven}'] = max(hloubky)
        kontroly['doplnky_a_vlasy'][jmeno] = radek
    tela_pohlavi = tela_podle_pohlavi(tela)
    kontroly['ruce_a_kalhoty'] = {}
    kontroly['telo_skrz_obleceni'] = {}
    for jmeno, z in sorted(zdroje.items()):
        if z.druh not in ('obleceni', 'boty'):
            continue
        topo0 = topologie[z.pohlavi, 'L0']
        u = kusy[jmeno]['L0']
        ruce, skrz = {}, {}
        for telo in tela_pohlavi[z.pohlavi]:
            P, _ = kusy_mh.umisti(u.vazba, telo.L0, topo0.troj)
            pocet, hloubka = kusy_mh.telo_skrz_kus(telo.L0, topo0.troj, u.skryti, P, u.troj)
            skrz[telo.id] = {'vrcholu': pocet, 'nejhlubsi_mm': hloubka}
            if z.druh == 'obleceni':
                pocet, hloubka = kusy_mh.ruce_v_kalhotach(telo, topo0, u, jmena)
                ruce[telo.id] = {'vrcholu_uvnitr': pocet, 'nejhlubsi_mm': hloubka}
        kontroly['telo_skrz_obleceni'][jmeno] = skrz
        if ruce:
            kontroly['ruce_a_kalhoty'][jmeno] = ruce
    kontroly['doplnky_a_obleceni'] = {}
    kontroly['tuhost_doplnku'] = {}
    for jmeno, druh in sorted(druhy.items()):
        if druh != 'doplnek':
            continue
        pohlavi = 'zena' if jmeno.endswith('-zena') else 'muz'
        doplnek = jmeno.split('-')[0]
        topo0 = topologie[pohlavi, 'L0']
        kontroly['tuhost_doplnku'][jmeno] = kusy_mh.tuhost_casti(kusy[jmeno]['L0'], tela_pohlavi[pohlavi], topo0)
        if doplnek != 'batoh':
            continue
        radek = {}
        for o, z in sorted(zdroje.items()):
            if z.druh != 'obleceni' or z.pohlavi != pohlavi:
                continue
            if not kusy_mh.doplnek_povolen(doplnek, None, pravidla, z.polozka):
                continue
            for uroven in ('L0', 'L1'):
                pocet, hloubka = 0, 0.0
                for telo in tela_pohlavi[pohlavi]:
                    P_d, _ = kusy_mh.umisti(kusy[jmeno][uroven].vazba, telo.L0, topo0.troj)
                    P_o, _ = kusy_mh.umisti(kusy[o][uroven].vazba, telo.L0, topo0.troj)
                    n, h = kusy_mh.doplnek_v_kusu(P_d, telo.L0, topo0.troj, P_o, kusy[o][uroven].troj)
                    pocet, hloubka = max(pocet, n), max(hloubka, h)
                radek[f'{o}_{uroven}'] = {'vrcholu': pocet, 'nejhlubsi_mm': hloubka}
        kontroly['doplnky_a_obleceni'][jmeno] = radek
    vypis(f'Kontroly hotové ({time.time() - zacatek:.0f} s).')
    return kontroly


TEXTURY = 'package/assets/textures/'
MAX_TEXTURA = 16 * 1024 * 1024
# Barvy doplňků v náhledech (lineární RGB); ve hře je dá atlas v kroku 6.
BARVY_DOPLNKU = {'ksiltovka': (0.03, 0.06, 0.2), 'batoh': (0.04, 0.04, 0.05)}
# Obrazovka pro srovnání úrovní: 1080 řádků na svislý zorný úhel 60° (pixelů na metr ve vzdálenosti d).
NAHLED_RADKU, NAHLED_ZORNY_UHEL = 1080, 60.0


def textura_kusu(polozka):
    """Jméno textury ara3d kusu (oblečení a boty .jpg, vlasy .png, oči hnědé)."""
    if polozka.druh == 'oci':
        return 'eyes_brown.png'
    if polozka.druh == 'boty':
        return f'outfit_{polozka.id}.jpg'  # shoes_shoes05 → outfit_shoes05.jpg
    return f'{polozka.soubor}.png' if polozka.druh == 'vlasy' else f'{polozka.soubor}.jpg'


def textura_kuze(typ):
    return f'skin_{typ.kuze}_caucasian_{"male" if typ.pohlavi == "muz" else "female"}.jpg'


def otisky_textur(manifest):
    return {s['cesta'][len(TEXTURY):]: s['sha256'] for s in manifest['soubory']
            if s['archiv'] == 'ara3d' and s['cesta'].startswith(TEXTURY)}


def nacti_obrazek(data, jmeno, otisky):
    """Textura ara3d jako pole RGBA (u8). Bajty se před dekódováním ověří otiskem z manifestu.

    Čte se nejvýš MAX_TEXTURA bajtů z běžného souboru (ne odkazu).
    """
    from PIL import Image
    if jmeno not in otisky:
        raise tela_mh.ChybaDat(f'Textura {jmeno} není v manifestu.')
    cesta = Path(data) / 'ara3d' / TEXTURY / jmeno
    if cesta.is_symlink() or not cesta.is_file():
        raise tela_mh.ChybaDat(f'Textura {cesta} není běžný soubor. Spusťte python3 -I tools/postavy_mh/stahni.py.')
    obsah = tela_mh._cti(cesta, MAX_TEXTURA)
    if hashlib.sha256(obsah).hexdigest() != otisky[jmeno]:
        raise tela_mh.ChybaDat(f'Textura {jmeno} nemá otisk z manifestu.')
    with Image.open(io.BytesIO(obsah)) as obr:
        return np.asarray(obr.convert('RGBA'))


def na_linearni(srgb):
    srgb = np.asarray(srgb, dtype=np.float64)
    return np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def barvy_z_textury(obr, uv, prumer=None):
    """Barvy (lineární RGB) v bodech UV; průhledné texely (alfa < 0,5) nahradí průměr krycích."""
    v, s = obr.shape[:2]
    x = np.clip(np.round((uv[:, 0] % 1.0) * (s - 1)).astype(np.int64), 0, s - 1)
    y = np.clip(np.round((1.0 - uv[:, 1] % 1.0) * (v - 1)).astype(np.int64), 0, v - 1)
    texel = obr[y, x].astype(np.float64) / 255.0
    barva = na_linearni(texel[:, :3])
    if prumer is not None:
        barva[texel[:, 3] < 0.5] = prumer
    return barva


def prumer_kryci(obr):
    texel = obr.reshape(-1, 4).astype(np.float64) / 255.0
    kryci = texel[texel[:, 3] >= 0.5]
    return na_linearni(kryci[:, :3]).mean(axis=0) if len(kryci) else np.full(3, 0.2)


def otoc(P, uhel):
    """Otočení kolem svislé osy y (úhel ve stupních; 90° natočí postavu čelem k +x)."""
    c, s = math.cos(math.radians(uhel)), math.sin(math.radians(uhel))
    return np.stack([P[:, 0] * c + P[:, 2] * s, P[:, 1], -P[:, 0] * s + P[:, 2] * c], axis=1)


def do_blenderu(p):
    x, y, z = p
    return [float(x), float(-z), float(y)]


def site_postavy(podoba, uroven, typ, telo, topologie, tela_npz, kusy, druhy, polozky, obrazky, prumery):
    """Sítě složeného chodce pro náhled: [(P, troj, uv rohů nebo None, barvy stěn nebo None, textura, alfa)]."""
    topo0 = topologie[podoba.pohlavi, 'L0']
    site = []
    if uroven != 'L2':
        proxy = kratke_jmeno(tela_mh.PROXY[podoba.pohlavi][uroven])
        topo = topologie[podoba.pohlavi, uroven]
        skryte = kusy_mh.skryte_telo(podoba, uroven, kusy, len(topo.troj))
        uv = tela_npz[f'{proxy}_uv'][tela_npz[f'{proxy}_troj_uv'].astype(np.int64)]
        site.append((telo.L0 if uroven == 'L0' else telo.L1, topo.troj[~skryte], uv[~skryte], None,
                     textura_kuze(typ), False))
        jmena = kusy_mh.kusy_podoby(podoba)
    else:
        jmena = [f'obalka-{podoba.obleceni}', podoba.vlasy] + ([podoba.doplnek] if podoba.doplnek else [])
    for k in jmena:
        u = kusy[k][uroven]
        P, _ = kusy_mh.umisti(u.vazba, telo.L0, topo0.troj)
        druh = druhy[k]
        if druh == 'doplnek':
            site.append((P, u.troj, None, None, BARVY_DOPLNKU[k.split('-')[0]], False))
        elif druh == 'obalka':
            # obálka nemá UV: barva stěny podle její skupiny jako ve hře (paleta skupiny ≈ průměr textury
            # stejné skupiny na L0)
            site.append((P, u.troj, None, barvy_obalky(u, podoba, typ, telo, topologie, tela_npz, kusy, polozky,
                                                       obrazky), None, False))
        elif druh == 'vlasy' and uroven != 'L0':
            # skořápka bez textury: jedna barva (paleta ≈ průměr krycích texelů karet)
            textura = textura_kusu(polozky[k])
            site.append((P, u.troj, None, np.tile(prumery(textura), (len(u.troj), 1)), None, False))
        else:
            textura = textura_kusu(polozky[k])
            troj = u.troj
            if k == podoba.boty:
                troj = troj[~kusy_mh.skryte_boty(podoba, uroven, kusy)]  # lem ponožky pod nohavicí
            site.append((P, troj, u.uv[troj], None, textura, druh == 'vlasy'))
    return site


def barvy_obalky(u, podoba, typ, telo, topologie, tela_npz, kusy, polozky, obrazky):
    """Barvy stěn obálky L2 podle skupin: skupina dostane průměrnou barvu textury svých trojúhelníků na L0
    (kůže z viditelného těla, ostatní z oblečení a bot), tak jako ve hře paleta skupiny."""
    topo0 = topologie[podoba.pohlavi, 'L0']
    proxy = kratke_jmeno(tela_mh.PROXY[podoba.pohlavi]['L0'])
    viditelne = ~kusy_mh.skryte_telo(podoba, 'L0', kusy, len(topo0.troj))
    zdroje = [(tela_npz[f'{proxy}_uv'], tela_npz[f'{proxy}_troj_uv'].astype(np.int64)[viditelne],
               np.full(int(viditelne.sum()), kusy_mh.SKUPINA['kuze']), textura_kuze(typ))]
    for k in (podoba.obleceni, podoba.boty):
        v = kusy[k]['L0']
        zdroje.append((v.uv, v.troj, v.skupina, textura_kusu(polozky[k])))
    soucet = np.zeros((len(kusy_mh.SKUPINY), 3))
    pocet = np.zeros(len(kusy_mh.SKUPINY))
    for uv, troj_uv, skupina, textura in zdroje:
        # průměr ze tří rohů a těžiště každého trojúhelníku (proužky a vzory jinak dají náhodnou barvu)
        rohy = uv[troj_uv]
        body = np.concatenate([rohy, rohy.mean(axis=1, keepdims=True)], axis=1).reshape(-1, 2)
        barvy = barvy_z_textury(obrazky(textura), body).reshape(-1, 4, 3).mean(axis=1)
        np.add.at(soucet, skupina, barvy)
        np.add.at(pocet, skupina, 1)
    paleta = np.where(pocet[:, None] > 0, soucet / np.maximum(pocet, 1)[:, None], 0.4)
    return paleta[u.skupina]


def sestav_nahledy(mezi, data, cil, manifest, polozky, polozky_kusu, pravidla, typy, tela, topologie, kusy, druhy,
                   bpy_python, vypis):
    """Náhledy chodců (Blender, Cycles): 6 mužů a 6 žen zepředu, z boku a zezadu na L0 s původními
    texturami a srovnání L0/L1/L2 ze 3, 12 a 40 m. Výsledek: chodci-*.jpg v cil (nejvýš 1 600 px)."""
    from PIL import Image
    otisky = otisky_textur(manifest)
    tela_npz = npz.nacti_npz(Path(mezi) / 'tela-topologie.npz')
    polozky_k = {k: polozky[p] for k, p in polozky_kusu.items()}
    cache, prumery_cache = {}, {}

    def obrazky(jmeno):
        if jmeno not in cache:
            cache[jmeno] = nacti_obrazek(data, jmeno, otisky)
        return cache[jmeno]

    def prumery(jmeno):
        if jmeno not in prumery_cache:
            prumery_cache[jmeno] = prumer_kryci(obrazky(jmeno))
        return prumery_cache[jmeno]

    typ_podle_id = {t.id: t for t in typy}
    podoby = kusy_mh.podoby_pro_kontrolu(typy, polozky, pravidla, na_typ=1)  # každý typ jinak oblečený
    pole, obrazy, pouzite = {}, [], set()

    def pridej(soubor, postavy, rozestup, rozmer, meritko, format_='JPEG', vzorku=32):
        site = []
        n = len(postavy)
        for i, (podoba, uroven, uhel) in enumerate(postavy):
            typ = typ_podle_id[podoba.typ]
            dx = (i - (n - 1) / 2) * rozestup
            for P, troj, uv, barvy, textura, alfa in site_postavy(podoba, uroven, typ, tela[podoba.typ], topologie,
                                                                  tela_npz, kusy, druhy, polozky_k, obrazky, prumery):
                klic = f'o{len(obrazy)}_{len(site)}'
                pole[f'{klic}_polohy'] = otoc(P, uhel) + np.array([dx, 0.0, 0.0])
                pole[f'{klic}_troj'] = troj.astype(np.int32)
                popis = {'klic': klic}
                if uv is not None:
                    pole[f'{klic}_uv'] = uv
                if barvy is not None:
                    pole[f'{klic}_barvy'] = barvy
                if isinstance(textura, str):
                    popis['textura'] = textura
                    popis['alfa'] = alfa
                    pouzite.add(textura)
                elif textura is not None:
                    popis['barva'] = list(textura)
                site.append(popis)
        vyska = 1.0
        obrazy.append({'soubor': soubor, 'site': site, 'rozmer': list(rozmer), 'meritko': meritko,
                       'kamera': do_blenderu((0.0, vyska, 20.0)), 'cil': do_blenderu((0.0, vyska, 0.0)),
                       'format': format_, 'vzorku': vzorku})

    for pohlavi, nazev in (('muz', 'muzi'), ('zena', 'zeny')):
        vybrane = [p for p in podoby if p.pohlavi == pohlavi]
        for uhel, strana in ((0, 'predni'), (90, 'bok'), (180, 'zadni')):
            pridej(f'chodci-{nazev}-{strana}.jpg', [(p, 'L0', uhel) for p in vybrane], 0.78, (1600, 720), 4.9)
    srovnani = [next(p for p in podoby if p.typ == 'M3'), next(p for p in podoby if p.typ == 'Z4')]
    sirka = 4.6
    for vzdalenost in (3, 12, 40):
        ppm = NAHLED_RADKU / (2 * vzdalenost * math.tan(math.radians(NAHLED_ZORNY_UHEL / 2)))
        rozmer = (int(round(sirka * ppm)), int(round(2.1 * ppm)))
        pridej(f'urovne-{vzdalenost}m.png', [(p, u, 0) for p in srovnani for u in kusy_mh.UROVNE], 0.76, rozmer,
               sirka, 'PNG', 64)
    pole['popis'] = np.array(json.dumps({'obrazy': obrazy, 'otisky': {t: otisky[t] for t in sorted(pouzite)}},
                                        ensure_ascii=False, sort_keys=True))
    mezi = Path(mezi)
    npz.uloz_npz(mezi / 'nahledy-plan.npz', pole)
    pracovni = mezi / 'nahledy'
    cil = Path(cil)
    cil.mkdir(parents=True, exist_ok=True)
    prikaz = [str(bpy_python or sys.executable), '-I', str(BLENDER_SKRIPT), '--mezi', str(mezi), '--nahledy',
              '--textury', str(Path(data) / 'ara3d' / TEXTURY), '--cil', str(pracovni)]
    vypis('Blender: ' + ' '.join(prikaz))
    subprocess.run(prikaz, check=True, stdout=subprocess.DEVNULL)
    hotove = []
    for o in obrazy:
        zdroj = pracovni / o['soubor']
        with Image.open(zdroj) as obr:
            obr = obr.convert('RGB')
            if o['format'] == 'PNG':
                # malé snímky ze vzdálenosti se zvětší bez vyhlazení, aby byly vidět skutečné pixely
                krat = max(1, 1400 // obr.width)
                obr = obr.resize((obr.width * krat, obr.height * krat), Image.NEAREST)
                jmeno = 'chodci-' + o['soubor'][:-4] + '.jpg'
            else:
                jmeno = o['soubor']
            obr.save(cil / jmeno, quality=88, optimize=True)
            hotove.append(jmeno)
    vypis(f'Náhledy v {cil}: ' + ', '.join(hotove))
    return hotove


def main(argv=None):
    parser = argparse.ArgumentParser(description='Sestavení realistických postav z dat MakeHuman (E144).')
    podprikazy = parser.add_subparsers(dest='prikaz', required=True)
    p = podprikazy.add_parser('tela', help='typy těl: tvar, proxy, póza, kostra a váhy (krok 3)')
    p.add_argument('--data', type=Path, default=DATA, help='složka rozbaleno/ z tools/postavy_mh/stahni.py')
    p.add_argument('--cil', type=Path, default=CIL, help='složka mezivýsledků')
    p.add_argument('--manifest', type=Path, default=MANIFEST, help='manifest s tabulkou typů')
    p = podprikazy.add_parser('kusy', help='oblečení, boty, vlasy, oči, doplňky a telefon na referenčních tělech '
                              '(krok 4, první fáze)')
    p.add_argument('--data', type=Path, default=DATA, help='složka rozbaleno/ z tools/postavy_mh/stahni.py')
    p.add_argument('--cil', type=Path, default=CIL, help='složka mezivýsledků (s výsledky kroku `tela`)')
    p.add_argument('--manifest', type=Path, default=MANIFEST, help='manifest s tabulkou položek')
    p = podprikazy.add_parser('urovne', help='úrovně L0–L2 v Blenderu, vazby, masky a kontroly (krok 4, druhá fáze)')
    p.add_argument('--data', type=Path, default=DATA, help='složka rozbaleno/ z tools/postavy_mh/stahni.py')
    p.add_argument('--cil', type=Path, default=CIL, help='složka mezivýsledků (s výsledky kroku `kusy`)')
    p.add_argument('--manifest', type=Path, default=MANIFEST, help='manifest s tabulkou položek')
    p.add_argument('--bpy-python', type=Path, default=Path(sys.executable),
                   help='interpret Pythonu s modulem bpy 5.3.0 (výchozí: tento interpret)')
    p.add_argument('--bez-blenderu', action='store_true',
                   help='nespouštět Blender, použít bpy-*.npz z předchozího běhu')
    p.add_argument('--nahledy', type=Path, help='vykreslit i náhledy chodců do této složky (mimo git)')
    volby = parser.parse_args(argv)
    try:
        if volby.prikaz == 'tela':
            sestav_tela(volby.data, volby.cil, volby.manifest)
        elif volby.prikaz == 'kusy':
            sestav_kusy(volby.data, volby.cil, volby.manifest)
        elif volby.prikaz == 'urovne':
            sestav_urovne(volby.data, volby.cil, volby.manifest, bpy_python=volby.bpy_python,
                          blender=not volby.bez_blenderu, nahledy=volby.nahledy)
    except (tela_mh.ChybaDat, packy.ChybaPacku, kusy_mh.ChybaKusu) as chyba:
        print(f'Chyba v datech: {chyba}', file=sys.stderr)
        return 1
    except subprocess.CalledProcessError as chyba:
        print(f'Blender skončil s chybou {chyba.returncode}: {" ".join(map(str, chyba.cmd))}', file=sys.stderr)
        return 1
    except OSError as chyba:
        print(f'Chyba při čtení nebo zápisu souborů: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
