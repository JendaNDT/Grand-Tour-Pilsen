"""Načtení a zjednodušení postav Microsoft Rocketbox v Blenderu (E145).

Spouští se interpretem Pythonu s modulem bpy 5.3.0 (pip install bpy==5.3.0), vždy s volbou -I:

    python -I tools/blender/postavy_rb.py --zprava [--cil data-raw/postavy-rb]

Skript dělá jen to, co bez Blenderu nejde: načte FBX (soubory nejdřív ověří proti sha256
z `tools/postavy-rb.json`) a zjednoduší sítě. Všechno ostatní (přepózování, kostra, váhy, textury)
počítá čistý Python v `tools/postavy_rb/`.

- `--zprava` zapíše do `<cil>/zprava-podklady.json` pro každou postavu sítě, počty trojúhelníků
  a vrcholů, materiály s počtem trojúhelníků a obalem, kosti a výšku (krok 1).
"""

import argparse
import json
import sys
from pathlib import Path

import bpy
import numpy as np

# python -I nepřidá složku skriptu do cesty modulů; balíčky leží v tools/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from postavy_rb import stahni  # noqa: E402

VERZE_BLENDERU = (5, 3, 0)
KOREN = Path(__file__).resolve().parents[2]
CIL = KOREN / 'data-raw' / 'postavy-rb'


def over_verzi():
    if tuple(bpy.app.version[:3]) != VERZE_BLENDERU:
        raise SystemExit(f'Potřebuji bpy {".".join(map(str, VERZE_BLENDERU))}, mám {bpy.app.version_string}.')


def prazdna_scena():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def nacti_postavu(manifest, zdroje, klic):
    """Ověří soubory postavy a načte její FBX do prázdné scény. Vrátí (armatura, [sítě])."""
    postava = manifest['postavy'][klic]
    for zaznam in postava['soubory']:
        stahni.over_soubor(stahni.cil_souboru(zdroje, zaznam['cesta']), zaznam)
    prazdna_scena()
    bpy.ops.import_scene.fbx(filepath=str(stahni.cil_souboru(zdroje, postava['soubory'][0]['cesta'])))
    armatury = [o for o in bpy.data.objects if o.type == 'ARMATURE']
    site = [o for o in bpy.data.objects if o.type == 'MESH']
    if len(armatury) != 1 or not site:
        raise SystemExit(f'{klic}: čekám jednu armaturu a aspoň jednu síť, mám {len(armatury)} a {len(site)}.')
    return armatury[0], site


def body_site(ob):
    """Vrcholy sítě ve světových souřadnicích (m) a trojúhelníky s indexem materiálu."""
    me = ob.data
    me.calc_loop_triangles()
    P = np.empty(len(me.vertices) * 3, dtype=np.float64)
    me.vertices.foreach_get('co', P)
    P = P.reshape(-1, 3)
    M = np.array(ob.matrix_world, dtype=np.float64)
    P = P @ M[:3, :3].T + M[:3, 3]
    troj = np.empty(len(me.loop_triangles) * 3, dtype=np.int64)
    me.loop_triangles.foreach_get('vertices', troj)
    mat = np.empty(len(me.loop_triangles), dtype=np.int64)
    me.loop_triangles.foreach_get('material_index', mat)
    return P, troj.reshape(-1, 3), mat


def zprava_postavy(manifest, zdroje, klic):
    armatura, site = nacti_postavu(manifest, zdroje, klic)
    vysledek = {'zaklad': manifest['postavy'][klic]['zaklad'], 'kosti': len(armatura.data.bones),
                'jmena_kosti': [b.name for b in armatura.data.bones], 'site': []}
    vyska = 0.0
    for ob in site:
        P, troj, mat = body_site(ob)
        vyska = max(vyska, float(P[:, 2].max() - P[:, 2].min()))
        materialy = []
        for i, slot in enumerate(ob.data.materials):
            vybrane = troj[mat == i]
            body = P[np.unique(vybrane)] if len(vybrane) else np.zeros((1, 3))
            materialy.append({'jmeno': slot.name if slot else None, 'trojuhelniky': int(len(vybrane)),
                              'min': np.round(body.min(axis=0), 3).tolist(), 'max': np.round(body.max(axis=0), 3).tolist()})
        vysledek['site'].append({'jmeno': ob.name, 'trojuhelniky': int(len(troj)), 'vrcholy': len(ob.data.vertices),
                                 'skupiny_vrcholu': len(ob.vertex_groups), 'uv': len(ob.data.uv_layers),
                                 'materialy': materialy})
    vysledek['vyska_site'] = round(vyska, 3)
    return vysledek


def zprava(manifest, zdroje, cil):
    vysledek = {'revize': manifest['revize'], 'bpy': bpy.app.version_string, 'postavy': {}}
    for klic in sorted(manifest['postavy']):
        vysledek['postavy'][klic] = zprava_postavy(manifest, zdroje, klic)
        p = vysledek['postavy'][klic]
        print(klic, p['zaklad'], 'kosti', p['kosti'], 'výška', p['vyska_site'],
              [(s['jmeno'], s['trojuhelniky']) for s in p['site']])
    cil.mkdir(parents=True, exist_ok=True)
    (cil / 'zprava-podklady.json').write_text(json.dumps(vysledek, ensure_ascii=False, indent=2) + '\n',
                                               encoding='utf-8')


def main(argv=None):
    over_verzi()
    parser = argparse.ArgumentParser(description='Postavy Rocketbox v Blenderu (E145).')
    parser.add_argument('--zprava', action='store_true', help='zpráva o podkladech (krok 1)')
    parser.add_argument('--manifest', type=Path, default=stahni.MANIFEST)
    parser.add_argument('--cil', type=Path, default=CIL)
    args = parser.parse_args(argv)
    manifest = stahni.nacti_manifest(args.manifest)
    zdroje = args.cil / 'zdroje'
    if args.zprava:
        zprava(manifest, zdroje, args.cil)
    else:
        parser.error('Zadej režim, například --zprava.')


if __name__ == '__main__':
    main()
