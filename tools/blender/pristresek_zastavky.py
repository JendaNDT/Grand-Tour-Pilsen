"""Přístřešek zastávky MHD, vlastní model projektu Grand Tour Pilsen (Blender 5.3).

Spuštění v Blenderu:
  blender --background --python tools/blender/pristresek_zastavky.py -- --glb public/models/street/pristresek-zastavky.glb
Spuštění s modulem bpy z PyPI (stejná verze 5.3.0):
  python3.13 tools/blender/pristresek_zastavky.py --glb public/models/street/pristresek-zastavky.glb
Volby --blend soubor.blend uloží scénu k prohlížení a --nahledy složka vykreslí čtyři náhledy.

Souřadnice v Blenderu: X napříč, Y dozadu (zadní stěna leží na +Y, otevřená strana k silnici na −Y),
Z nahoru, metry. Počátek je na zemi uprostřed půdorysu. Hra čte glTF (x, y, z) jako napříč = −x,
nahoru = y a podél = −z; viz src/world/street-models.js.

Objekty se jmenují jako díly v src/world/street-furniture.js: stojka-l, stojka-p, strecha a sklo. Sklo je
jediný rozbitný díl, proto obsahuje jen průhledné části. Rám skla patří ke střeše a po rozbití zůstane stát.
"""

import argparse
import json
import math
import os
import struct
import sys

# bpy musí být první: modul z PyPI teprve při načtení zpřístupní bmesh a mathutils.
import bpy  # isort: skip
import bmesh
from mathutils import Vector

# Míry odpovídají kolizím přístřešku ve street-furniture.js.
SIRKA = 3.0
HLOUBKA = 1.05
STRECHA_SPODEK = 2.30
STRECHA_VRCH = 2.35
STOJKA_X = 1.43
STOJKA_Y = 0.45
STOJKA = 0.10
SKLO_SPODEK = 0.24
SKLO_VRCH = 2.12
SKLO_TLOUSTKA = 0.012
# Kontrastní pruhy pro slabozraké (spodní a horní hrana, metry nad zemí). Vyhláška 398/2009 Sb., příloha 3,
# bod 4.2, platná do 31. 12. 2023: pruh široký nejméně 50 mm ve výšce 800–1000 mm a 1400–1600 mm.
PRUHY = [(0.85, 0.93), (1.45, 1.53)]
ZKOSENI = 0.008

# Barvy jsou lineární RGB jako barvy vrcholů ve hře (kov odpovídá ostatnímu vybavení ulic).
MATERIALY = {
    'kov': ((0.17, 0.19, 0.2), 0.45, 0.7, 1.0),
    'strecha-plech': ((0.11, 0.12, 0.13), 0.6, 0.5, 1.0),
    'patka': ((0.3, 0.31, 0.3), 0.7, 0.6, 1.0),
    'sklo': ((0.46, 0.64, 0.68), 0.05, 0.0, 0.3),
    'pruh-skla': ((0.86, 0.88, 0.88), 0.5, 0.0, 0.85),
}


def argumenty():
    argv = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else sys.argv[1:]
    parser = argparse.ArgumentParser(description='Postaví přístřešek zastávky a uloží GLB.')
    parser.add_argument('--glb', help='cesta k výstupnímu GLB')
    parser.add_argument('--blend', help='uložit scénu Blenderu')
    parser.add_argument('--nahledy', help='složka pro náhledy')
    return parser.parse_args(argv)


def material(nazev):
    barva, drsnost, kovovost, alfa = MATERIALY[nazev]
    mat = bpy.data.materials.new(nazev)
    mat.diffuse_color = (*barva, alfa)
    strom = mat.node_tree
    if strom is None:
        mat.use_nodes = True
        strom = mat.node_tree
    bsdf = next(n for n in strom.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*barva, 1.0)
    bsdf.inputs['Roughness'].default_value = drsnost
    bsdf.inputs['Metallic'].default_value = kovovost
    bsdf.inputs['Alpha'].default_value = alfa
    if alfa < 1:
        mat.surface_render_method = 'BLENDED'
    return mat


class Dil:
    """Jeden díl hry: síť skládaná z kvádrů v bmesh."""

    def __init__(self, nazev):
        self.nazev = nazev
        self.bm = bmesh.new()
        self.materialy = []

    def kvadr(self, mat, x, y, z, zkoseni=ZKOSENI, zuzeni=0.0):
        """Kvádr v mezích x, y, z (dvojice od–do). zuzeni zvedne spodní hranu na přední straně (−Y)."""
        if mat not in self.materialy:
            self.materialy.append(mat)
        index = self.materialy.index(mat)
        bm = self.bm
        rohy = []
        for k in (z[0], z[1]):
            for j, i in ((0, 0), (1, 0), (1, 1), (0, 1)):
                vyska = k + (zuzeni if k == z[0] and i == 0 else 0.0)
                rohy.append(bm.verts.new((x[j], y[i], vyska)))
        d, h = rohy[:4], rohy[4:]
        steny = [
            bm.faces.new((d[3], d[2], d[1], d[0])),
            bm.faces.new((h[0], h[1], h[2], h[3])),
        ]
        for a in range(4):
            b = (a + 1) % 4
            steny.append(bm.faces.new((d[a], d[b], h[b], h[a])))
        for stena in steny:
            stena.material_index = index
            stena.smooth = False
        if zkoseni > 0:
            # Pevné pořadí hran: množina by měnila pořadí vrcholů a GLB by se při každém sestavení lišil.
            hrany = list(dict.fromkeys(e for f in steny for e in f.edges))
            vysledek = bmesh.ops.bevel(
                bm,
                geom=hrany,
                offset=zkoseni,
                segments=1,
                affect='EDGES',
                profile=0.5,
                clamp_overlap=True,
            )
            # Nové plošky zkosení by jinak dostaly první materiál dílu.
            for stena in vysledek['faces']:
                stena.material_index = index
                stena.smooth = False
        return self

    def objekt(self):
        sit = bpy.data.meshes.new(self.nazev)
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        self.bm.to_mesh(sit)
        self.bm.free()
        for nazev in self.materialy:
            sit.materials.append(bpy.data.materials[nazev])
        obj = bpy.data.objects.new(self.nazev, sit)
        bpy.context.scene.collection.objects.link(obj)
        return obj


def postav():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for nazev in MATERIALY:
        material(nazev)
    pul = STOJKA / 2
    dily = []
    # Levá stojka hry leží na −napříč, tedy na +X v Blenderu.
    for nazev, x in (('stojka-l', STOJKA_X), ('stojka-p', -STOJKA_X)):
        dil = Dil(nazev)
        dil.kvadr('kov', (x - pul, x + pul), (STOJKA_Y - pul, STOJKA_Y + pul), (0.012, STRECHA_SPODEK))
        # Patka 14 cm, aby nepřečnívala půdorys přístřešku (3,0 × 1,05 m) ve hře.
        dil.kvadr('patka', (x - 0.07, x + 0.07), (STOJKA_Y - 0.07, STOJKA_Y + 0.07), (0.0, 0.012), zkoseni=0)
        dily.append(dil)

    strecha = Dil('strecha')
    pul_s, pul_h = SIRKA / 2, HLOUBKA / 2
    strecha.kvadr('strecha-plech', (-pul_s, pul_s), (-pul_h + 0.04, pul_h - 0.04), (STRECHA_SPODEK, STRECHA_VRCH - 0.005))
    # Čelní lem nad nástupem, zadní lem a krakorce nesoucí střechu ze stojek dopředu.
    strecha.kvadr('kov', (-pul_s, pul_s), (-pul_h, -pul_h + 0.04), (2.19, STRECHA_VRCH))
    strecha.kvadr('kov', (-pul_s, pul_s), (pul_h - 0.04, pul_h), (2.22, STRECHA_VRCH))
    for x in (STOJKA_X, -STOJKA_X):
        strecha.kvadr('kov', (x - pul, x + pul), (-pul_h + 0.04, pul_h - 0.04), (2.13, STRECHA_SPODEK), zuzeni=0.1)
    # Rám zadní stěny: horní a spodní příčka a střední sloupek mezi tabulemi skla.
    vnitrni = STOJKA_X - pul
    rovina = (STOJKA_Y - 0.025, STOJKA_Y + 0.025)
    strecha.kvadr('kov', (-vnitrni, vnitrni), rovina, (SKLO_VRCH, SKLO_VRCH + 0.06))
    strecha.kvadr('kov', (-vnitrni, vnitrni), rovina, (SKLO_SPODEK - 0.06, SKLO_SPODEK))
    strecha.kvadr('kov', (-0.03, 0.03), rovina, (SKLO_SPODEK, SKLO_VRCH))
    dily.append(strecha)

    sklo = Dil('sklo')
    tl = SKLO_TLOUSTKA / 2
    for x in ((0.03, vnitrni), (-vnitrni, -0.03)):
        sklo.kvadr('sklo', x, (STOJKA_Y - tl, STOJKA_Y + tl), (SKLO_SPODEK, SKLO_VRCH), zkoseni=0)
        for pruh in PRUHY:
            sklo.kvadr('pruh-skla', x, (STOJKA_Y - tl - 0.002, STOJKA_Y + tl + 0.002), pruh, zkoseni=0)
    dily.append(sklo)
    return [dil.objekt() for dil in dily]


def uloz_glb(objekty, cesta):
    os.makedirs(os.path.dirname(os.path.abspath(cesta)), exist_ok=True)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objekty:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=cesta,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_texcoords=False,
        export_normals=True,
        export_materials='EXPORT',
        export_cameras=False,
        export_lights=False,
        export_extras=False,
    )
    prepis_kanonicky(cesta)


SLOZKY = {5121: 'B', 5123: 'H', 5125: 'I', 5126: 'f'}
VELIKOST = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def nacti_glb(cesta):
    with open(cesta, 'rb') as soubor:
        data = soubor.read()
    delka_json = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20 : 20 + delka_json]), data[20 + delka_json + 8 :]


def cti_pristup(popis, binarni, index):
    pristup = popis['accessors'][index]
    pohled = popis['bufferViews'][pristup['bufferView']]
    sirka = VELIKOST[pristup['type']]
    kde = pohled.get('byteOffset', 0) + pristup.get('byteOffset', 0)
    cisla = struct.unpack_from('<%d%s' % (pristup['count'] * sirka, SLOZKY[pristup['componentType']]), binarni, kde)
    return [cisla[i : i + sirka] for i in range(0, len(cisla), sirka)] if sirka > 1 else list(cisla)


def prepis_kanonicky(cesta):
    """Přepíše GLB do pevného tvaru: seřazené vrcholy a trojúhelníky, vlastní rozložení bufferu.

    Exportér Blenderu občas vypíše vrcholy nebo trojúhelníky v jiném pořadí a otisk souboru by se při
    každém sestavení měnil. Tvar, normály, materiály ani jména dílů se nezmění.
    """
    popis, binarni = nacti_glb(cesta)
    buffer = bytearray()
    pohledy, pristupy = [], []

    def pridej(hodnoty, fmt, typ, slozka, cil, meze=False):
        while len(buffer) % 4:
            buffer.append(0)
        plocha = [c for h in hodnoty for c in (h if isinstance(h, tuple) else (h,))]
        pohled = {'buffer': 0, 'byteOffset': len(buffer), 'byteLength': len(plocha) * struct.calcsize(fmt)}
        pohled['target'] = cil
        buffer.extend(struct.pack('<%d%s' % (len(plocha), fmt), *plocha))
        pohledy.append(pohled)
        pristup = {'bufferView': len(pohledy) - 1, 'componentType': slozka, 'count': len(hodnoty), 'type': typ}
        if meze:
            pristup['min'] = [min(h[i] for h in hodnoty) for i in range(3)]
            pristup['max'] = [max(h[i] for h in hodnoty) for i in range(3)]
        pristupy.append(pristup)
        return len(pristupy) - 1

    site = []
    for sit in popis['meshes']:
        casti = []
        for cast in sit['primitives']:
            polohy = cti_pristup(popis, binarni, cast['attributes']['POSITION'])
            normaly = cti_pristup(popis, binarni, cast['attributes']['NORMAL'])
            indexy = cti_pristup(popis, binarni, cast['indices'])
            vrcholy = sorted(set(zip(polohy, normaly)))
            nove = {v: i for i, v in enumerate(vrcholy)}
            stare = [nove[v] for v in zip(polohy, normaly)]
            trojice = []
            for i in range(0, len(indexy), 3):
                t = tuple(stare[j] for j in indexy[i : i + 3])
                k = t.index(min(t))
                trojice.append(t[k:] + t[:k])
            trojice.sort()
            fmt, slozka = ('H', 5123) if len(vrcholy) < 65536 else ('I', 5125)
            casti.append(
                {
                    'attributes': {
                        'POSITION': pridej([v[0] for v in vrcholy], 'f', 'VEC3', 5126, 34962, meze=True),
                        'NORMAL': pridej([v[1] for v in vrcholy], 'f', 'VEC3', 5126, 34962),
                    },
                    'indices': pridej([c for t in trojice for c in t], fmt, 'SCALAR', slozka, 34963),
                    'material': cast['material'],
                }
            )
        site.append({'name': sit['name'], 'primitives': casti})
    while len(buffer) % 4:
        buffer.append(0)
    novy = {
        'asset': popis['asset'],
        'scene': 0,
        'scenes': popis['scenes'],
        'nodes': popis['nodes'],
        'materials': popis['materials'],
        'meshes': site,
        'accessors': pristupy,
        'bufferViews': pohledy,
        'buffers': [{'byteLength': len(buffer)}],
    }
    text = json.dumps(novy, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode('utf-8')
    text += b' ' * (-len(text) % 4)
    celkem = 12 + 8 + len(text) + 8 + len(buffer)
    with open(cesta, 'wb') as soubor:
        soubor.write(struct.pack('<4sII', b'glTF', 2, celkem))
        soubor.write(struct.pack('<I4s', len(text), b'JSON') + text)
        soubor.write(struct.pack('<I4s', len(buffer), b'BIN\x00') + bytes(buffer))


def priprav_nahledovou_scenu():
    """Zem, postava pro měřítko, slunce a kamera. Do GLB se nic z toho nedostane."""
    scena = bpy.context.scene
    zem = bpy.data.meshes.new('zem')
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=6)
    bm.to_mesh(zem)
    bm.free()
    MATERIALY['dlazba'] = ((0.36, 0.34, 0.31), 0.9, 0.0, 1.0)
    MATERIALY['postava'] = ((0.55, 0.3, 0.12), 0.8, 0.0, 1.0)
    zem.materials.append(material('dlazba'))
    scena.collection.objects.link(bpy.data.objects.new('zem', zem))
    postava = Dil('postava-1-75-m')
    material('postava')
    postava.kvadr('postava', (-0.22, 0.22), (-0.55, -0.35), (0.0, 1.75), zkoseni=0.05)
    postava.objekt()
    slunce = bpy.data.lights.new('slunce', 'SUN')
    slunce.energy = 3.5
    slunce_obj = bpy.data.objects.new('slunce', slunce)
    slunce_obj.rotation_euler = (math.radians(50), 0, math.radians(-35))
    scena.collection.objects.link(slunce_obj)
    svet = bpy.data.worlds.new('obloha')
    svet.color = (0.55, 0.65, 0.8)
    if svet.node_tree is None:
        svet.use_nodes = True
    pozadi = next(n for n in svet.node_tree.nodes if n.type == 'BACKGROUND')
    pozadi.inputs['Color'].default_value = (0.55, 0.65, 0.8, 1.0)
    pozadi.inputs['Strength'].default_value = 0.8
    scena.world = svet
    kamera = bpy.data.objects.new('kamera', bpy.data.cameras.new('kamera'))
    scena.collection.objects.link(kamera)
    scena.camera = kamera
    return kamera


def namir(kamera, poloha, cil=(0, 0, 1.15)):
    kamera.location = poloha
    smer = Vector(cil) - Vector(poloha)
    kamera.rotation_euler = smer.to_track_quat('-Z', 'Y').to_euler()


def vykresli_nahledy(slozka):
    os.makedirs(slozka, exist_ok=True)
    kamera = priprav_nahledovou_scenu()
    scena = bpy.context.scene
    scena.render.engine = 'CYCLES'
    scena.cycles.samples = 48
    scena.render.resolution_x = 1200
    scena.render.resolution_y = 800
    scena.render.image_settings.file_format = 'JPEG'
    scena.render.image_settings.quality = 88
    pohledy = {
        '1-zepredu-sikmo': (4.6, -5.8, 1.7),
        '2-zezadu-sikmo': (-4.4, 6.0, 2.2),
        '3-z-boku': (6.8, -0.6, 1.4),
        '4-shora': (3.0, -4.2, 9.0),
    }
    for nazev, poloha in pohledy.items():
        namir(kamera, poloha)
        scena.render.filepath = os.path.join(slozka, nazev + '.jpg')
        bpy.ops.render.render(write_still=True)


def main():
    volby = argumenty()
    objekty = postav()
    trojuhelniky = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objekty)
    print('Přístřešek: %d dílů, %d trojúhelníků' % (len(objekty), trojuhelniky))
    if volby.glb:
        uloz_glb(objekty, volby.glb)
        print('GLB uložen:', volby.glb)
    if volby.nahledy:
        vykresli_nahledy(volby.nahledy)
    if volby.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(volby.blend))
        print('Scéna uložena:', volby.blend)


if __name__ == '__main__':
    main()
