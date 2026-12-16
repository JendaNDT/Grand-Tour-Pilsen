"""Načtení a zjednodušení postav Microsoft Rocketbox v Blenderu (E145).

Spouští se interpretem Pythonu s modulem bpy 5.3.0 (pip install bpy==5.3.0), vždy s volbou -I:

    python -I tools/blender/postavy_rb.py --zprava [--cil data-raw/postavy-rb]
    python -I tools/blender/postavy_rb.py --site [--cil data-raw/postavy-rb] [--jen policista1]

Skript dělá jen to, co bez Blenderu nejde: načte FBX (soubory nejdřív ověří proti sha256
z `tools/postavy-rb.json`) a zjednoduší sítě. Všechno ostatní (přepózování, kostra, váhy dílů, textury)
počítá čistý Python v `tools/postavy_rb/`.

- `--zprava` zapíše do `<cil>/zprava-podklady.json` pro každou postavu sítě, počty trojúhelníků
  a vrcholů, materiály s počtem trojúhelníků a obalem, kosti a výšku (krok 1).
- `--site` zapíše pro každou postavu `<cil>/mezi/bpy-<klíč>.npz` (krok 2): kosti (jména, rodiče
  a hlavy v klidové póze), materiály a jejich barevné textury, plnou síť `H_` a úrovně `L0_`, `L1_`
  a `L2_` zjednodušené Decimate COLLAPSE (se symetrií podle osy x) na nejvýš `STROPY` trojúhelníků.
  Před zjednodušením odstraní části podle pravidel `vynechat` z `tools/postavy_rb/upravy.json`
  (čepice řidičů, výložky) a zacelí díry, které tím vzniknou; pole `okraje` nese počet okrajových hran
  před a po. Každá síť má polohy vrcholů, trojúhelníky, UV rohů, materiál trojúhelníku a váhy kostí
  vrcholu. Souřadnice jsou světové souřadnice Blenderu (z nahoru, postava hledí k −y)
  v metrech. Pole `vstup` nese otisk FBX, `ostrovy.py`, pravidel vynechání, tohoto skriptu a parametrů.
"""

import argparse
import json
import sys
from pathlib import Path

import bpy
import bmesh  # noqa: I100 (modul bmesh je dostupný až po importu bpy)
import numpy as np

# python -I nepřidá složku skriptu do cesty modulů; balíčky leží v tools/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from postavy_mh import npz  # noqa: E402
from postavy_rb import ostrovy  # noqa: E402
from postavy_rb import stahni  # noqa: E402

VERZE_BLENDERU = (5, 3, 0)
KOREN = Path(__file__).resolve().parents[2]
CIL = KOREN / 'data-raw' / 'postavy-rb'
SKRIPT = Path(__file__).resolve()
UPRAVY = KOREN / 'tools' / 'postavy_rb' / 'upravy.json'
OSTROVY = KOREN / 'tools' / 'postavy_rb' / 'ostrovy.py'
STROPY = {'L0': 5000, 'L1': 2400, 'L2': 1000}
SYMETRIE = True
MAX_POKUSU = 24


def parametry():
    """Parametry, které určují výsledek Blenderu, jako text JSON (pole `parametry` a otisk vstupů)."""
    return json.dumps({'bpy': list(bpy.app.version[:3]), 'stropy': STROPY, 'symetrie': SYMETRIE,
                       'max_pokusu': MAX_POKUSU}, sort_keys=True)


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


# ---------------------------------------------------------------------------------- sítě (krok 2) ---

def precti(ob, kosti):
    """Vyhodnocená síť objektu ve světových souřadnicích jako pole numpy.

    Vrátí slovník: polohy (N, 3), troj (T, 3), uv (T, 3, 2) souřadnice UV rohů, material (T,) a vahy
    (N, len(kosti)) podle skupin vrcholů se jmény kostí. Mnohoúhelníky se rozdělí vějířem.
    """
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = ev.to_mesh(preserve_all_data_layers=True, depsgraph=dg)
    try:
        P = np.empty(len(me.vertices) * 3, dtype=np.float64)
        me.vertices.foreach_get('co', P)
        rohy = np.empty(len(me.loops), dtype=np.int64)
        me.loops.foreach_get('vertex_index', rohy)
        zacatky = np.empty(len(me.polygons), dtype=np.int64)
        pocty = np.empty(len(me.polygons), dtype=np.int64)
        me.polygons.foreach_get('loop_start', zacatky)
        me.polygons.foreach_get('loop_total', pocty)
        material = np.empty(len(me.polygons), dtype=np.int64)
        me.polygons.foreach_get('material_index', material)
        uv = np.empty(len(me.loops) * 2, dtype=np.float64)
        me.uv_layers[0].uv.foreach_get('vector', uv)
        uv = uv.reshape(-1, 2)
        skupiny = [kosti.index(g.name) for g in ob.vertex_groups]
        W = np.zeros((len(me.vertices), len(kosti)))
        for v in me.vertices:
            for g in v.groups:
                W[v.index, skupiny[g.group]] += g.weight
    finally:
        ev.to_mesh_clear()
    M = np.array(ob.matrix_world, dtype=np.float64)
    P = P.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
    navic = np.maximum(pocty - 2, 0)
    stena = np.repeat(np.arange(len(zacatky)), navic)
    k = np.arange(len(stena)) - np.repeat(np.cumsum(navic) - navic, navic) + 1
    smycky = np.stack([zacatky[stena], zacatky[stena] + k, zacatky[stena] + k + 1], axis=1)
    return {'polohy': P, 'troj': rohy[smycky], 'uv': uv[smycky], 'material': material[stena], 'vahy': W,
            'stena': stena}


def pravidla_vynechani(klic, cesta=UPRAVY):
    """Pravidla vynechání postavy z upravy.json a jejich text pro otisk vstupů."""
    pravidla = json.loads(Path(cesta).read_text(encoding='utf-8'))['vynechat'].get(klic, [])
    return pravidla, json.dumps(pravidla, ensure_ascii=False, sort_keys=True)


def pocet_okraju(bm):
    return sum(1 for e in bm.edges if e.is_boundary)


def vynechej(ob, kosti, pravidla):
    """Odstraní stěny podle pravidel (ostrovy.maska_vynechani) a zacelí díry, které tím vzniknou
    (výložka byla do švu ramene všitá, po jejím odstranění zůstane v košili otvor). Nová stěna převezme
    UV a materiál okolí. Vrátí (odstraněné trojúhelníky, zacelené díry, okrajové hrany před a po)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    okraje_pred = pocet_okraju(bm)
    if not pravidla:
        bm.free()
        return 0, 0, okraje_pred, okraje_pred
    s = precti(ob, kosti)
    maska = ostrovy.maska_vynechani(pravidla, [m.name for m in ob.data.materials], s['troj'], s['uv'],
                                    s['material'])
    steny = sorted(set(s['stena'][maska].tolist()))
    for e in bm.edges:
        e.tag = e.is_boundary
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in steny], context='FACES')
    nove = [e for e in bm.edges if e.is_boundary and not e.tag]
    zaplaty = bmesh.ops.holes_fill(bm, edges=nove, sides=0)['faces'] if nove else []
    for f in zaplaty:
        sousede = [g for e in f.edges for g in e.link_faces if g is not f and g not in zaplaty]
        f.material_index = sousede[0].material_index
        f.smooth = True
    okraje_po = pocet_okraju(bm)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    return int(maska.sum()), len(zaplaty), okraje_pred, okraje_po


def textury_materialu(ob):
    """Jméno barevné textury (bez `_color.tga`) každého materiálu podle uzlu Base Color, jinak ''."""
    vysledek = []
    for slot in ob.data.materials:
        jmeno = ''
        for uzel in slot.node_tree.nodes if slot and slot.node_tree else []:
            if uzel.type == 'TEX_IMAGE' and uzel.image and any(
                    odkaz.to_socket.name == 'Base Color' for odkaz in uzel.outputs['Color'].links):
                soubor = Path(uzel.image.filepath.replace('\\', '/')).name
                if soubor.endswith('_color.tga'):
                    jmeno = soubor[:-len('_color.tga')]
        vysledek.append(jmeno)
    return vysledek


def zjednodus(ob, kosti, cil):
    """Decimate COLLAPSE na co nejvíc trojúhelníků, ale nejvýš cil (opakovaným nastavením poměru)."""
    m = ob.modifiers.new('zjednoduseni', 'DECIMATE')
    m.decimate_type = 'COLLAPSE'
    m.use_collapse_triangulate = True
    m.use_symmetry = SYMETRIE
    m.symmetry_axis = 'X'
    try:
        m.ratio = 1.0
        pomer = cil / len(precti(ob, kosti)['troj'])
        nejlepsi = None
        for _ in range(MAX_POKUSU):
            m.ratio = float(min(max(pomer, 1e-5), 1.0))
            vysledek = precti(ob, kosti)
            n = len(vysledek['troj'])
            if n <= cil and (nejlepsi is None or n > len(nejlepsi['troj'])):
                nejlepsi = vysledek
            if cil * 0.985 <= n <= cil:
                break
            pomer *= cil / max(n, 1) * (0.997 if n > cil else 1.0)
        if nejlepsi is None:
            raise SystemExit(f'{ob.name}: nepodařilo se zjednodušit na {cil} trojúhelníků.')
        return nejlepsi
    finally:
        ob.modifiers.remove(m)


def site_postavy(manifest, zdroje, klic):
    """Pole pro bpy-<klíč>.npz: kosti, plná síť a tři zjednodušené úrovně."""
    armatura, site = nacti_postavu(manifest, zdroje, klic)
    if len(site) != 1:
        raise SystemExit(f'{klic}: čekám jednu síť, mám {len(site)}.')
    ob = site[0]
    # Síť se čte v klidové póze kostry: modifikátor kostry se odebere, skupiny vrcholů zůstanou.
    for m in list(ob.modifiers):
        ob.modifiers.remove(m)
    kosti = [b.name for b in armatura.data.bones]
    if sorted(g.name for g in ob.vertex_groups) != sorted(kosti):
        raise SystemExit(f'{klic}: skupiny vrcholů neodpovídají kostem.')
    M = np.array(armatura.matrix_world, dtype=np.float64)
    hlavy = np.array([M[:3, :3] @ np.array(b.head_local) + M[:3, 3] for b in armatura.data.bones])
    rodic = np.array([kosti.index(b.parent.name) if b.parent else -1 for b in armatura.data.bones])
    fbx = stahni.cil_souboru(zdroje, manifest['postavy'][klic]['soubory'][0]['cesta'])
    pravidla, text_pravidel = pravidla_vynechani(klic)
    pole = {'kosti': np.array(kosti), 'rodic': rodic.astype(np.int32), 'hlavy': hlavy,
            'materialy': np.array([s.name for s in ob.data.materials]),
            'textury': np.array(textury_materialu(ob)),
            'parametry': np.array(parametry()),
            'vstup': np.array(npz.otisk_blenderu([fbx, OSTROVY], SKRIPT, klic + '\n' + text_pravidel, parametry()))}
    vynechano, zaplaty, okraje_pred, okraje_po = vynechej(ob, kosti, pravidla)
    pole['okraje'] = np.array([okraje_pred, okraje_po], dtype=np.int32)
    urovne = {'H': precti(ob, kosti)}
    for uroven, strop in sorted(STROPY.items()):
        urovne[uroven] = zjednodus(ob, kosti, strop)
    for uroven, s in urovne.items():
        for jmeno, hodnota in s.items():
            if jmeno != 'stena':
                pole[f'{uroven}_{jmeno}'] = hodnota.astype(np.int32) if jmeno in ('troj', 'material') else hodnota
    print(klic, ', '.join(f'{u} {len(s["troj"])}' for u, s in urovne.items()), 'trojúhelníků',
          f'(vynecháno {vynechano}, zacelené díry {zaplaty}, okrajové hrany {okraje_pred} → {okraje_po})'
          if vynechano else '')
    return pole


def site(manifest, zdroje, cil, jen=None):
    for klic in sorted(manifest['postavy']):
        if jen is None or klic == jen:
            npz.uloz_npz(cil / 'mezi' / f'bpy-{klic}.npz', site_postavy(manifest, zdroje, klic))


def main(argv=None):
    over_verzi()
    parser = argparse.ArgumentParser(description='Postavy Rocketbox v Blenderu (E145).')
    parser.add_argument('--zprava', action='store_true', help='zpráva o podkladech (krok 1)')
    parser.add_argument('--site', action='store_true', help='plné a zjednodušené sítě s vahami (krok 2)')
    parser.add_argument('--jen', help='jen jedna postava podle klíče v manifestu')
    parser.add_argument('--manifest', type=Path, default=stahni.MANIFEST)
    parser.add_argument('--cil', type=Path, default=CIL)
    args = parser.parse_args(argv)
    manifest = stahni.nacti_manifest(args.manifest)
    zdroje = args.cil / 'zdroje'
    if args.jen is not None and args.jen not in manifest['postavy']:
        parser.error(f'Postava {args.jen} v manifestu není.')
    if args.zprava:
        zprava(manifest, zdroje, args.cil)
    if args.site:
        site(manifest, zdroje, args.cil, args.jen)
    if not (args.zprava or args.site):
        parser.error('Zadej režim --zprava nebo --site.')


if __name__ == '__main__':
    main()
