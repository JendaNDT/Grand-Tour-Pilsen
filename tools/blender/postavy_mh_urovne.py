"""Úrovně podrobnosti kusů chodců v Blenderu (E144, krok 4).

Spouští se interpretem Pythonu s modulem bpy 5.3.0 (pip install bpy==5.3.0), vždy s volbou -I:

    python -I tools/blender/postavy_mh_urovne.py --mezi data-raw/postavy-mh/mezi
    python -I tools/blender/postavy_mh_urovne.py --mezi data-raw/postavy-mh/mezi --nahledy \\
        --textury data-raw/postavy-mh/rozbaleno/ara3d/package/assets/textures --cil data-raw/kandidat/nahledy

Skript dělá jen to, co bez Blenderu nejde. Archivy MakeHuman ani ara3d nečte: dostává čísla ze souborů
.npz, které zapsal tools/postavy_mh/kusy.py (první fáze, `sestav.py kusy`), a výsledky ukládá zpět
do .npz (deterministicky přes tools/postavy_mh/npz.py). Plán práce je v `kusy-plan.json`. Každý bpy-*.npz
nese v poli `vstup` otisk svých vstupů (zdroj-*.npz, text tohoto skriptu, cíle a parametry Blenderu
z pole `parametry`), podle kterého druhá fáze pozná zastaralý výsledek.

- Oblečení, boty, oči a karty vlasů L0: Decimate COLLAPSE (zachová švy UV) na cíl z plánu.
- Oblečení, boty a oči L1: totéž s nižším cílem.
- Skořápka vlasů L1 a L2: Solidify 10 mm, voxelový Remesh 8 mm (L2 12 mm) a Decimate. Nemá texturu,
  barvu jí dá paleta (druhá fáze).
- Obálka L2 pro každou dvojici oblečení a bot: tělo v A-póze se zalepenými otvory, oblečení a boty
  zesílené dovnitř (Solidify 16 mm), voxelový Remesh 10 mm a Decimate. Je vodotěsná; váhy a přepózování
  doplní druhá fáze.

Režim --nahledy vykreslí náhledy chodců (Cycles na procesoru) ze složených postav, které připravila druhá
fáze (`nahledy-plan.npz`). Textury ara3d čte jako obrázky: před dekódováním (Pillow) ověří sha256
podle seznamu v plánu.
"""

import argparse
import hashlib
import io
import json
import math
import sys
from pathlib import Path

import bpy
import bmesh  # noqa: I100 (bmesh je dostupný až po importu bpy)
import numpy as np

# python -I nepřidá složku skriptu do cesty modulů; balíček postavy_mh leží v tools/.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from postavy_mh import npz  # noqa: E402

VERZE_BLENDERU = (5, 3, 0)
SKORAPKA = {'L1': (0.010, 0.008), 'L2': (0.012, 0.012)}  # (tloušťka Solidify, voxel Remesh) v metrech
OBALKA_TLOUSTKA = 0.016
OBALKA_VOXEL = 0.010
MAX_POKUSU = 24
MAX_TEXTURA = 16 * 1024 * 1024


SKRIPT = Path(__file__).resolve()


def parametry():
    """Parametry, které určují výsledek Blenderu, jako text JSON (pole `parametry` a otisk vstupů)."""
    return json.dumps({'bpy': list(bpy.app.version[:3]), 'skorapka': SKORAPKA, 'obalka_tloustka': OBALKA_TLOUSTKA,
                       'obalka_voxel': OBALKA_VOXEL, 'max_pokusu': MAX_POKUSU}, sort_keys=True)


def over_verzi():
    if tuple(bpy.app.version[:3]) != VERZE_BLENDERU:
        raise SystemExit(f'Potřebuji bpy {".".join(map(str, VERZE_BLENDERU))}, mám {bpy.app.version_string}.')


def prazdna_scena():
    bpy.ops.wm.read_factory_settings(use_empty=True)


# ------------------------------------------------------------------------------ síť ↔ bpy ---

def objekt(jmeno, P, troj, uv_rohy=None, ostrov=None):
    """Objekt z trojúhelníků. uv_rohy (T, 3, 2) jsou souřadnice UV rohů, ostrov (T,) atribut stěny."""
    me = bpy.data.meshes.new(jmeno)
    P = np.asarray(P, dtype=np.float32)
    troj = np.asarray(troj, dtype=np.int32)
    me.vertices.add(len(P))
    me.vertices.foreach_set('co', P.ravel())
    me.loops.add(troj.size)
    me.loops.foreach_set('vertex_index', troj.ravel())
    me.polygons.add(len(troj))
    me.polygons.foreach_set('loop_start', np.arange(0, troj.size, 3, dtype=np.int32))
    if uv_rohy is not None:
        vrstva = me.uv_layers.new(name='UV')
        vrstva.uv.foreach_set('vector', np.asarray(uv_rohy, dtype=np.float32).ravel())
    if ostrov is not None:
        atribut = me.attributes.new('ostrov', 'INT', 'FACE')
        atribut.data.foreach_set('value', np.asarray(ostrov, dtype=np.int32))
    me.update()
    me.validate(clean_customdata=False)
    ob = bpy.data.objects.new(jmeno, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def precti(ob):
    """Vyhodnocený objekt (se všemi modifikátory) jako numpy: P, troj, uv_rohy nebo None, ostrov nebo None.

    Mnohoúhelníky se rozdělí vějířem (Remesh dává čtyřúhelníky).
    """
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = ev.to_mesh()
    try:
        P = np.empty(len(me.vertices) * 3, dtype=np.float32)
        me.vertices.foreach_get('co', P)
        rohy = np.empty(len(me.loops), dtype=np.int32)
        me.loops.foreach_get('vertex_index', rohy)
        zacatky = np.empty(len(me.polygons), dtype=np.int32)
        pocty = np.empty(len(me.polygons), dtype=np.int32)
        me.polygons.foreach_get('loop_start', zacatky)
        me.polygons.foreach_get('loop_total', pocty)
        uv = None
        if me.uv_layers:
            uv = np.empty(len(me.loops) * 2, dtype=np.float32)
            me.uv_layers[0].uv.foreach_get('vector', uv)
            uv = uv.reshape(-1, 2)
        ostrov = None
        if 'ostrov' in me.attributes:
            ostrov = np.empty(len(me.polygons), dtype=np.int32)
            me.attributes['ostrov'].data.foreach_get('value', ostrov)
    finally:
        ev.to_mesh_clear()
    # vějíř: roh 0, k, k + 1
    stena = np.repeat(np.arange(len(zacatky)), np.maximum(pocty - 2, 0))
    k = np.arange(len(stena)) - np.repeat(np.cumsum(np.maximum(pocty - 2, 0)) - np.maximum(pocty - 2, 0),
                                          np.maximum(pocty - 2, 0)) + 1
    smycky = np.stack([zacatky[stena], zacatky[stena] + k, zacatky[stena] + k + 1], axis=1)
    troj = rohy[smycky]
    return (P.reshape(-1, 3).astype(np.float64), troj.astype(np.int64),
            None if uv is None else uv[smycky].astype(np.float64),
            None if ostrov is None else ostrov[stena].astype(np.int64))


def smaz(ob):
    me = ob.data
    bpy.data.objects.remove(ob)
    bpy.data.meshes.remove(me)


# --------------------------------------------------------------------------- zjednodušení ---

def zjednodus_objekt(ob, cil):
    """Decimate COLLAPSE na co nejvíc trojúhelníků, ale nejvýš cil (opakovaným nastavením poměru)."""
    m = ob.modifiers.new('zjednoduseni', 'DECIMATE')
    m.decimate_type = 'COLLAPSE'
    m.use_collapse_triangulate = True
    m.ratio = 1.0
    vysledek = precti(ob)
    if len(vysledek[1]) <= cil:
        return vysledek
    pomer = cil / len(vysledek[1])
    nejlepsi = None
    for _ in range(MAX_POKUSU):
        m.ratio = float(min(max(pomer, 1e-5), 1.0))
        vysledek = precti(ob)
        n = len(vysledek[1])
        if n <= cil and (nejlepsi is None or n > len(nejlepsi[1])):
            nejlepsi = vysledek
        if n <= cil and n >= 0.985 * cil:
            break
        pomer *= cil / max(n, 1) * (0.997 if n > cil else 1.0)
    if nejlepsi is None:
        raise SystemExit(f'{ob.name}: nepodařilo se zjednodušit na {cil} trojúhelníků.')
    return nejlepsi


def zjednodus(jmeno, z, cil):
    ob = objekt(jmeno, z['polohy'], z['troj'], z['uv'][z['troj_uv']], z['ostrov'])
    try:
        return zjednodus_objekt(ob, cil)
    finally:
        smaz(ob)


def skorapka(jmeno, P, troj, cil, tloustka, voxel):
    """Neprůhledná skořápka z karet vlasů: Solidify, voxelový Remesh a Decimate."""
    ob = objekt(jmeno, P, troj)
    try:
        s = ob.modifiers.new('zesileni', 'SOLIDIFY')
        s.thickness = tloustka
        s.offset = 0.0
        s.use_even_offset = False
        s.use_rim = True
        r = ob.modifiers.new('remesh', 'REMESH')
        r.mode = 'VOXEL'
        r.voxel_size = voxel
        r.adaptivity = 0.0
        return zjednodus_objekt(ob, cil)
    finally:
        smaz(ob)


def zalep_otvory(P, troj):
    """Zalepí otvory sítě (oči a ústa proxy těla) přes bmesh.holes_fill a rozdělí výplň na trojúhelníky."""
    ob = objekt('telo', P, troj)
    try:
        bm = bmesh.new()
        bm.from_mesh(ob.data)
        vypln = bmesh.ops.holes_fill(bm, edges=bm.edges[:], sides=0)
        bmesh.ops.triangulate(bm, faces=vypln['faces'])
        bm.to_mesh(ob.data)
        bm.free()
        ob.data.update()
        P2, troj2, _, _ = precti(ob)
    finally:
        smaz(ob)
    return P2, troj2


def zesil_dovnitr(jmeno, P, troj, tloustka):
    """Solidify s posunem −1: vnější povrch zůstane, materiál přibude dovnitř (proti normálám)."""
    ob = objekt(jmeno, P, troj)
    try:
        s = ob.modifiers.new('zesileni', 'SOLIDIFY')
        s.thickness = tloustka
        s.offset = -1.0
        # Stejnoměrná tloušťka (use_even_offset) v ostrých rozích látky vystřelí body i metry daleko.
        s.use_even_offset = False
        s.use_rim = True
        P2, troj2, _, _ = precti(ob)
    finally:
        smaz(ob)
    return P2, troj2


def komponenty(troj, pocet):
    """Číslo souvislé komponenty každého vrcholu (šíření nejmenšího štítku po trojúhelnících)."""
    stitek = np.arange(pocet)
    while True:
        nejmensi = stitek[troj].min(axis=1)
        novy = stitek.copy()
        for k in range(3):
            np.minimum.at(novy, troj[:, k], nejmensi)
        novy = novy[novy]
        if np.array_equal(novy, stitek):
            return stitek
        stitek = novy


def vnejsi_slupka(P, troj):
    """Ponechá jen vnější komponentu (s největším obalovým kvádrem).

    Remesh uzavře i dutiny mezi tělem a volným oblečením; jejich vnitřní povrchy nejsou vidět a zbytečně
    by spotřebovaly trojúhelníky.
    """
    stitek = komponenty(troj, len(P))
    nejlepsi, uhlopricka = None, -1.0
    for k in np.unique(stitek[troj[:, 0]]):
        body = P[stitek == k]
        d = float(np.linalg.norm(body.max(axis=0) - body.min(axis=0)))
        if d > uhlopricka:
            nejlepsi, uhlopricka = k, d
    zachovat = stitek[troj[:, 0]] == nejlepsi
    pouzite = np.unique(troj[zachovat])
    novy = np.full(len(P), -1, dtype=np.int64)
    novy[pouzite] = np.arange(len(pouzite))
    return P[pouzite], novy[troj[zachovat]]


def obalka(jmeno, telo, obleceni, boty, cil):
    """Vodotěsná obálka těla, oblečení a bot v A-póze."""
    casti = [zalep_otvory(telo['L0_a'], telo['troj'])]
    for z in (obleceni, boty):
        casti.append(zesil_dovnitr(jmeno, z['polohy_a'], z['troj'], OBALKA_TLOUSTKA))
    posuny = np.cumsum([0] + [len(p) for p, _ in casti[:-1]])
    P = np.concatenate([p for p, _ in casti])
    troj = np.concatenate([t + o for (_, t), o in zip(casti, posuny)])
    ob = objekt(jmeno, P, troj)
    try:
        r = ob.modifiers.new('remesh', 'REMESH')
        r.mode = 'VOXEL'
        r.voxel_size = OBALKA_VOXEL
        r.adaptivity = 0.0
        P, troj, _, _ = precti(ob)
    finally:
        smaz(ob)
    P, troj = vnejsi_slupka(P, troj)
    ob = objekt(jmeno, P, troj)
    try:
        return zjednodus_objekt(ob, cil)
    finally:
        smaz(ob)


def pole_site(predpona, vysledek):
    P, troj, uv, ostrov = vysledek
    pole = {f'{predpona}polohy': P, f'{predpona}troj': troj.astype(np.int32)}
    if uv is not None:
        pole[f'{predpona}uv'] = uv
    if ostrov is not None:
        pole[f'{predpona}ostrov'] = ostrov.astype(np.int32)
    return pole


def urovne(mezi):
    plan = json.loads((mezi / 'kusy-plan.json').read_text(encoding='utf-8'))
    for kus in plan['kusy']:
        prazdna_scena()
        z = npz.nacti_npz(mezi / f'zdroj-{kus["jmeno"]}.npz')
        pole = {'vstup': np.array(npz.otisk_blenderu([mezi / f'zdroj-{kus["jmeno"]}.npz'], SKRIPT,
                                                     json.dumps(kus['cile'], sort_keys=True), parametry())),
                'parametry': np.array(parametry())}
        for uroven, cil in sorted(kus['cile'].items()):
            if kus['druh'] == 'vlasy' and uroven != 'L0':
                tloustka, voxel = SKORAPKA[uroven]
                vysledek = skorapka(kus['jmeno'], z['polohy'], z['troj'], cil, tloustka, voxel)
            else:
                vysledek = zjednodus(kus['jmeno'], z, cil)
            pole.update(pole_site(f'{uroven}_', vysledek))
            print(f'{kus["jmeno"]} {uroven}: {len(z["troj"])} → {len(vysledek[1])} trojúhelníků (cíl {cil})')
        npz.uloz_npz(mezi / f'bpy-{kus["jmeno"]}.npz', pole)
    tela = {}
    for o in plan['obalky']:
        prazdna_scena()
        if o['pohlavi'] not in tela:
            tela[o['pohlavi']] = npz.nacti_npz(mezi / f'obalka-telo-{o["pohlavi"]}.npz')
        obl = npz.nacti_npz(mezi / f'zdroj-{o["obleceni"]}.npz')
        bot = npz.nacti_npz(mezi / f'zdroj-{o["boty"]}.npz')
        vysledek = obalka(o['jmeno'], tela[o['pohlavi']], obl, bot, o['cil'])
        pole = pole_site('L2_', vysledek)
        pole['vstup'] = np.array(npz.otisk_blenderu(
            [mezi / f'obalka-telo-{o["pohlavi"]}.npz', mezi / f'zdroj-{o["obleceni"]}.npz',
             mezi / f'zdroj-{o["boty"]}.npz'], SKRIPT, json.dumps({'cil': o['cil']}, sort_keys=True), parametry()))
        pole['parametry'] = np.array(parametry())
        npz.uloz_npz(mezi / f'bpy-{o["jmeno"]}.npz', pole)
        print(f'{o["jmeno"]} L2: {len(vysledek[1])} trojúhelníků (cíl {o["cil"]})')


def hrdina(mezi):
    """Úrovně kusů hlavní postavy podle hrdina-plan.json (pevné sítě přesně napasované na typ hrdina)."""
    plan = json.loads((mezi / 'hrdina-plan.json').read_text(encoding='utf-8'))
    for kus in plan['kusy']:
        prazdna_scena()
        cesta = mezi / f'{kus["jmeno"].replace("hrdina-", "hrdina-zdroj-", 1)}.npz'
        z = npz.nacti_npz(cesta)
        pole = {'vstup': np.array(npz.otisk_blenderu([cesta], SKRIPT, json.dumps(kus['cile'], sort_keys=True),
                                                     parametry())),
                'parametry': np.array(parametry())}
        for uroven, cil in sorted(kus['cile'].items()):
            if kus['druh'] == 'vlasy' and uroven != 'L0':
                tloustka, voxel = SKORAPKA[uroven]
                vysledek = skorapka(kus['jmeno'], z['polohy'], z['troj'], cil, tloustka, voxel)
            else:
                vysledek = zjednodus(kus['jmeno'], z, cil)
            pole.update(pole_site(f'{uroven}_', vysledek))
            print(f'{kus["jmeno"]} {uroven}: {len(z["troj"])} → {len(vysledek[1])} trojúhelníků (cíl {cil})')
        npz.uloz_npz(mezi / f'bpy-{kus["jmeno"]}.npz', pole)
    telo = npz.nacti_npz(mezi / 'hrdina-obalka-telo.npz')
    for o in plan['obalky']:
        prazdna_scena()
        cesty = [mezi / f'{j.replace("hrdina-", "hrdina-zdroj-", 1)}.npz' for j in o['obleceni']]
        casti = [npz.nacti_npz(c) for c in cesty]
        posuny = np.cumsum([0] + [len(c['polohy_a']) for c in casti[:-1]])
        obleceni = {'polohy_a': np.concatenate([c['polohy_a'] for c in casti]),
                    'troj': np.concatenate([c['troj'].astype(np.int64) + p for c, p in zip(casti, posuny)])}
        cesta_bot = mezi / f'{o["boty"].replace("hrdina-", "hrdina-zdroj-", 1)}.npz'
        vysledek = obalka(o['jmeno'], telo, obleceni, npz.nacti_npz(cesta_bot), o['cil'])
        pole = pole_site('L2_', vysledek)
        pole['vstup'] = np.array(npz.otisk_blenderu([mezi / 'hrdina-obalka-telo.npz'] + cesty + [cesta_bot], SKRIPT,
                                                    json.dumps({'cil': o['cil']}, sort_keys=True), parametry()))
        pole['parametry'] = np.array(parametry())
        npz.uloz_npz(mezi / f'bpy-{o["jmeno"]}.npz', pole)
        print(f'{o["jmeno"]} L2: {len(vysledek[1])} trojúhelníků (cíl {o["cil"]})')


# -------------------------------------------------------------------------------- náhledy ---

def nacti_texturu(slozka, jmeno, otisky, mezipamet):
    """Textura ara3d jako obrázek Blenderu. Bajty se ověří sha256 dřív, než je Pillow dekóduje.

    Čte se nejvýš MAX_TEXTURA bajtů z běžného souboru (ne odkazu), textura bez otisku se odmítne.
    """
    if jmeno in mezipamet:
        return mezipamet[jmeno]
    from PIL import Image
    if jmeno not in otisky:
        raise SystemExit(f'Textura {jmeno} nemá v plánu otisk.')
    cesta = slozka / jmeno
    if cesta.is_symlink() or not cesta.is_file():
        raise SystemExit(f'Textura {cesta} není běžný soubor.')
    with open(cesta, 'rb') as soubor:
        data = soubor.read(MAX_TEXTURA + 1)
    if len(data) > MAX_TEXTURA or hashlib.sha256(data).hexdigest() != otisky[jmeno]:
        raise SystemExit(f'Textura {jmeno} nemá otisk z manifestu.')
    with Image.open(io.BytesIO(data)) as obr:
        obr = obr.convert('RGBA')
        pix = np.asarray(obr, dtype=np.float32)[::-1] / 255.0
    img = bpy.data.images.new(jmeno, width=pix.shape[1], height=pix.shape[0], alpha=True)
    img.pixels.foreach_set(pix.ravel())
    img.pack()
    mezipamet[jmeno] = img
    return img


def material(jmeno, img=None, barva=(0.6, 0.6, 0.6), alfa=False, atribut=None):
    """Materiál náhledu: textura (s alfou u vlasových karet), barva stěn z atributu, nebo jedna barva."""
    mat = bpy.data.materials.new(jmeno)
    mat.use_nodes = True
    uzly = mat.node_tree.nodes
    bsdf = uzly.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = 0.75
    if img is not None:
        tex = uzly.new('ShaderNodeTexImage')
        tex.image = img
        mat.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
        if alfa:
            mat.node_tree.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
    elif atribut is not None:
        uzel = uzly.new('ShaderNodeAttribute')
        uzel.attribute_name = atribut
        mat.node_tree.links.new(uzel.outputs['Color'], bsdf.inputs['Base Color'])
    else:
        bsdf.inputs['Base Color'].default_value = (*barva, 1.0)
    return mat


def do_blenderu(P):
    """Hra: x na východ, y nahoru, z na jih (postava hledí k +z) → Blender: x, −z, y."""
    return np.stack([P[:, 0], -P[:, 2], P[:, 1]], axis=1)


def nahledy(mezi, slozka_textur, cil, jmeno_planu='nahledy-plan.npz'):
    """Vykreslí náhledy podle nahledy-plan.npz (složené postavy z druhé fáze, souřadnice hry)."""
    plan = npz.nacti_npz(mezi / jmeno_planu)
    popis = json.loads(str(plan['popis']))
    cil.mkdir(parents=True, exist_ok=True)
    for obraz in popis['obrazy']:
        prazdna_scena()
        sc = bpy.context.scene
        sc.render.engine = 'CYCLES'
        sc.cycles.device = 'CPU'
        sc.cycles.samples = obraz.get('vzorku', 32)
        sc.cycles.use_denoising = False
        sc.cycles.seed = 0
        sc.view_settings.view_transform = 'Standard'
        sc.render.resolution_x, sc.render.resolution_y = obraz['rozmer']
        sc.render.resolution_percentage = 100
        sc.render.image_settings.file_format = obraz.get('format', 'JPEG')
        if sc.render.image_settings.file_format == 'JPEG':
            sc.render.image_settings.quality = 90
        svet = bpy.data.worlds.new('svet')
        svet.use_nodes = True
        svet.node_tree.nodes['Background'].inputs['Color'].default_value = (0.62, 0.66, 0.72, 1.0)
        svet.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
        sc.world = svet
        slunce = bpy.data.objects.new('slunce', bpy.data.lights.new('slunce', 'SUN'))
        slunce.data.energy = 3.5
        slunce.rotation_euler = (math.radians(40), 0.0, math.radians(-25))
        sc.collection.objects.link(slunce)
        textury = {}
        for i, sit in enumerate(obraz['site']):
            k = sit['klic']
            troj = plan[f'{k}_troj']
            ob = objekt(f's{i}', do_blenderu(plan[f'{k}_polohy']), troj, plan.get(f'{k}_uv'))
            for p in ob.data.polygons:
                p.use_smooth = True
            if f'{k}_barvy' in plan:
                barvy = np.concatenate([plan[f'{k}_barvy'], np.ones((len(troj), 1))], axis=1).astype(np.float32)
                atribut = ob.data.color_attributes.new('barva', 'FLOAT_COLOR', 'FACE')
                atribut.data.foreach_set('color', barvy.ravel())
                mat = material(f'm{i}', atribut='barva')
            elif sit.get('textura'):
                img = nacti_texturu(slozka_textur, sit['textura'], popis['otisky'], textury)
                mat = material(f'm{i}', img, alfa=sit.get('alfa', False))
            else:
                mat = material(f'm{i}', barva=tuple(sit.get('barva', (0.6, 0.6, 0.6))))
            ob.data.materials.append(mat)
        kam = bpy.data.objects.new('kamera', bpy.data.cameras.new('kamera'))
        kam.data.type = 'ORTHO'
        kam.data.ortho_scale = obraz['meritko']
        kam.location = tuple(obraz['kamera'])
        smer = np.array(obraz['cil']) - np.array(obraz['kamera'])
        # kamera hledí po své ose −z: sklon od svislice a otočení kolem z
        kam.rotation_euler = (math.atan2(math.hypot(smer[0], smer[1]), -smer[2]), 0.0,
                              math.atan2(-smer[0], smer[1]))
        sc.collection.objects.link(kam)
        sc.camera = kam
        sc.render.filepath = str(cil / obraz['soubor'])
        bpy.ops.render.render(write_still=True)
        print('náhled', obraz['soubor'], flush=True)


def main(argv=None):
    over_verzi()
    parser = argparse.ArgumentParser(description='Úrovně podrobnosti kusů chodců (E144, krok 4).')
    parser.add_argument('--mezi', type=Path, required=True, help='složka mezivýsledků (data-raw/postavy-mh/mezi)')
    parser.add_argument('--nahledy', action='store_true', help='vykreslit náhledy podle nahledy-plan.npz')
    parser.add_argument('--textury', type=Path, help='složka textur ara3d (jen pro náhledy)')
    parser.add_argument('--cil', type=Path, help='složka náhledů (jen pro náhledy)')
    parser.add_argument('--plan', default='nahledy-plan.npz', help='jméno plánu náhledů v --mezi')
    parser.add_argument('--hrdina', action='store_true', help='úrovně hlavní postavy podle hrdina-plan.json')
    volby = parser.parse_args(argv)
    if volby.nahledy:
        if not volby.textury or not volby.cil:
            parser.error('Náhledy potřebují --textury a --cil.')
        nahledy(volby.mezi, volby.textury, volby.cil, volby.plan)
    elif volby.hrdina:
        hrdina(volby.mezi)
    else:
        urovne(volby.mezi)
    return 0


if __name__ == '__main__':
    sys.exit(main())
