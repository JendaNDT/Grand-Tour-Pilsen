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

Výpočty jsou ve float64, kvantizují se až v distribuovaném modelu (krok 6). Pole .npz mají pevné
pořadí a soubory jsou bajtově stejné při každém běhu na stejném stroji (npz.py). Na jiném procesoru
může OpenBLAS (násobení malých matic) nebo matematická knihovna zvolit jiné jádro a poslední bity
float64 se mohou lišit; bajtovou shodu distribuovaného modelu zajistí až kvantizace v kroku 6.
"""

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

if __package__ in (None, ''):
    # python3 -I nepřidá složku skriptu do cesty modulů; balíček postavy_mh leží v tools/.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from postavy_mh import npz  # noqa: E402
from postavy_mh import pack as packy  # noqa: E402
from postavy_mh import telo as tela_mh  # noqa: E402

KOREN = Path(__file__).resolve().parents[2]
MANIFEST = KOREN / 'tools' / 'postavy-mh.json'
DATA = KOREN / 'data-raw' / 'postavy-mh' / 'rozbaleno'
CIL = KOREN / 'data-raw' / 'postavy-mh' / 'mezi'
VERZE_ZPRAVY = 'tela-1'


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


def main(argv=None):
    parser = argparse.ArgumentParser(description='Sestavení realistických postav z dat MakeHuman (E144).')
    podprikazy = parser.add_subparsers(dest='prikaz', required=True)
    p = podprikazy.add_parser('tela', help='typy těl: tvar, proxy, póza, kostra a váhy (krok 3)')
    p.add_argument('--data', type=Path, default=DATA, help='složka rozbaleno/ z tools/postavy_mh/stahni.py')
    p.add_argument('--cil', type=Path, default=CIL, help='složka mezivýsledků')
    p.add_argument('--manifest', type=Path, default=MANIFEST, help='manifest s tabulkou typů')
    volby = parser.parse_args(argv)
    try:
        if volby.prikaz == 'tela':
            sestav_tela(volby.data, volby.cil, volby.manifest)
    except (tela_mh.ChybaDat, packy.ChybaPacku) as chyba:
        print(f'Chyba v datech: {chyba}', file=sys.stderr)
        return 1
    except OSError as chyba:
        print(f'Chyba při čtení nebo zápisu souborů: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
