"""Společné stavební díly skriptů katedrály sv. Bartoloměje (věž z E134, loď z E135) pro Blender 5.3.

Model leží v místních souřadnicích katedrály z src/world/cathedral.js: s vede podél osy lodi od západního
portálu k závěru, t napříč k jižní kapli, h je výška hry v metrech. V Blenderu je X = s, Y = −t (sever)
a Z = h. Každá ploška dostane souřadnice v atlasu katedrály (src/world/cathedral.svg, 1536 × 1024 px)
pravidlem, které si díl pamatuje, takže barvy navazují na zbytek katedrály.
"""

import math
import os

# bpy musí být první: modul z PyPI teprve při načtení zpřístupní bmesh a mathutils.
import bpy  # isort: skip
import bmesh
from mathutils import Vector

from glb_kanon import prepis_kanonicky


# --- Atlas katedrály (pixely v cathedral.svg, 1536 × 1024) ----------------------------------------------
INKOUST = {
    'okapnice': 0,
    'svetly': 1,
    'stin': 2,
    'bridlice': 3,
    'med-plna': 5,
    'zlato': 6,
    'zelezo': 7,
}
GLYF = {'kruzba': 70, 'kruzba-velka': 221, 'zaluzie': 372, 'dvere': 523}


# --- Pravidla souřadnic atlasu (bod p a normála n v místních souřadnicích s, t, h) ----------------------
def tecna(n):
    delka = math.hypot(n[0], n[1]) or 1.0
    return (-n[1] / delka, n[0] / delka)


def kamen(p, n):
    if abs(n[2]) > 0.75:
        return 392 + 10.4 * p[0], 400 + 10.4 * p[1]
    u = tecna(n)
    return 392 + 10.4 * (p[0] * u[0] + p[1] * u[1]), 680 - 10.4 * p[2]


def inkoust(nazev):
    bod = (1257 + INKOUST[nazev] * 27, 817)
    return lambda p, n: bod


# --- Rovinná geometrie ------------------------------------------------------------------------------------
def odsad(obrys, d):
    """Odsadí konvexní mnohoúhelník o d ven (přímky stran posunuté o d a protnuté)."""
    stred = (sum(x for x, _ in obrys) / len(obrys), sum(y for _, y in obrys) / len(obrys))
    primky = []
    for i, a in enumerate(obrys):
        b = obrys[(i + 1) % len(obrys)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        delka = math.hypot(dx, dy)
        nx, ny = dy / delka, -dx / delka
        if (a[0] - stred[0]) * nx + (a[1] - stred[1]) * ny < 0:
            nx, ny = -nx, -ny
        primky.append(((a[0] + nx * d, a[1] + ny * d), (dx, dy)))
    vysledek = []
    for i in range(len(obrys)):
        (p1, d1), (p2, d2) = primky[i - 1], primky[i]
        det = d1[0] * d2[1] - d1[1] * d2[0]
        k = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / det
        vysledek.append((p1[0] + d1[0] * k, p1[1] + d1[1] * k))
    return vysledek


def tez(obrys):
    return (sum(x for x, _ in obrys) / len(obrys), sum(y for _, y in obrys) / len(obrys))


def vnejsi_normala(a, b, stred):
    dx, dy = b[0] - a[0], b[1] - a[1]
    delka = math.hypot(dx, dy)
    nx, ny = dy / delka, -dx / delka
    if (a[0] - stred[0]) * nx + (a[1] - stred[1]) * ny < 0:
        nx, ny = -nx, -ny
    return nx, ny


class Stena:
    """Svislá rovina od bodu a k bodu b s vnější normálou n. Bod (x, h, d): x podél, d ven ze stěny."""

    def __init__(self, a, b, stred):
        self.a = a
        delka = math.hypot(b[0] - a[0], b[1] - a[1])
        self.delka = delka
        self.u = ((b[0] - a[0]) / delka, (b[1] - a[1]) / delka)
        self.n = vnejsi_normala(a, b, stred)

    def bod(self, x, h, d=0.0):
        return (
            self.a[0] + self.u[0] * x + self.n[0] * d,
            self.a[1] + self.u[1] * x + self.n[1] * d,
            h,
        )

    def x(self, bod):
        return (bod[0] - self.a[0]) * self.u[0] + (bod[1] - self.a[1]) * self.u[1]

    def ven(self):
        return (self.n[0], self.n[1], 0.0)


def obrys_okna(dolni, vyska, r, odsazeni=0.0, tvar='lomeny'):
    """Obrys okna jako v cathedral.js: svislé ostění a lomený oblouk (nebo půlkruh). Body (x, h) kolem."""
    if tvar == 'lomeny':
        vzestup = min(r * 1.78, vyska * 0.36)
        useky = 6 if r > 1.8 else 4
        rr, pata, koruna = r + odsazeni, dolni - odsazeni, vzestup + odsazeni
        patka_oblouku = dolni + vyska - vzestup
        rady = [(rr, pata), (rr, patka_oblouku)]
        for i in range(1, useky + 1):
            t = i / useky
            rady.append((rr * (math.sqrt(4 - 3 * t * t) - 1), patka_oblouku + koruna * t))
    else:
        rr, pata = r + odsazeni, dolni - odsazeni
        patka_oblouku = dolni + vyska - r
        rady = [(rr, pata), (rr, patka_oblouku)]
        for i in range(1, 5):
            uhel = i * math.pi / 8
            rady.append((rr * math.cos(uhel), patka_oblouku + rr * math.sin(uhel)))
    leva = [(-w, h) for w, h in rady]
    prava = [(w, h) for w, h in reversed(rady[:-1])]
    return leva + prava


def mapa_okna(glyf, dolni, vyska, r):
    """Souřadnice glyfu okna v atlasu stejně jako opening() v cathedral.js."""
    vzestup = min(r * 1.78, vyska * 0.36)
    patka_oblouku = dolni + vyska - vzestup

    def mapa(x, h):
        if h <= patka_oblouku:
            y = 998 + (818 - 998) * (h - dolni) / (patka_oblouku - dolni)
        else:
            y = 818 - 84 * min(1.0, (h - patka_oblouku) / vzestup)
        return glyf + (x / r) * 61, y

    return mapa


# --- Stavba sítě --------------------------------------------------------------------------------------------
def do_blenderu(p):
    return Vector((p[0], -p[1], p[2]))


class Dil:
    """Jeden objekt Blenderu. Každá ploška si pamatuje pravidlo pro souřadnice atlasu."""

    def __init__(self, nazev):
        self.nazev = nazev
        self.bm = bmesh.new()
        self.vrstva = self.bm.faces.layers.int.new('pravidlo')
        self.pravidla = []

    def _pravidlo(self, pravidlo):
        self.pravidla.append(pravidlo)
        return len(self.pravidla) - 1

    def _otoc(self, plocha, ven):
        plocha.normal_update()
        if ven is not None and plocha.normal.dot(do_blenderu(ven)) < 0:
            plocha.normal_flip()

    def plocha(self, body, pravidlo, ven=None):
        vrcholy = [self.bm.verts.new(do_blenderu(p)) for p in body]
        plocha = self.bm.faces.new(vrcholy)
        plocha[self.vrstva] = self._pravidlo(pravidlo)
        plocha.smooth = False
        self._otoc(plocha, ven)
        return plocha

    def vypln(self, smycky, pravidlo, ven):
        """Vyplní vnější smyčku trojúhelníky, vnitřní smyčky zůstanou jako otvory."""
        hrany = []
        for smycka in smycky:
            vrcholy = [self.bm.verts.new(do_blenderu(p)) for p in smycka]
            for i, v in enumerate(vrcholy):
                hrany.append(self.bm.edges.new((v, vrcholy[(i + 1) % len(vrcholy)])))
        vysledek = bmesh.ops.triangle_fill(self.bm, use_beauty=True, use_dissolve=False, edges=hrany)
        index = self._pravidlo(pravidlo)
        plochy = [prvek for prvek in vysledek['geom'] if isinstance(prvek, bmesh.types.BMFace)]
        for prvek in plochy:
            prvek[self.vrstva] = index
            prvek.smooth = False
            self._otoc(prvek, ven)
        return plochy

    def objekt(self, material):
        bm = self.bm
        uv = bm.loops.layers.uv.new('atlas')
        for plocha in bm.faces:
            plocha.normal_update()
            n = (plocha.normal.x, -plocha.normal.y, plocha.normal.z)
            pravidlo = self.pravidla[plocha[self.vrstva]]
            for smycka in plocha.loops:
                co = smycka.vert.co
                x, y = pravidlo((co.x, -co.y, co.z), n)
                smycka[uv].uv = (x / 1536, 1 - y / 1024)
        sit = bpy.data.meshes.new(self.nazev)
        bm.to_mesh(sit)
        bm.free()
        sit.materials.append(material)
        obj = bpy.data.objects.new(self.nazev, sit)
        bpy.context.scene.collection.objects.link(obj)
        return obj

    # Složené tvary ---------------------------------------------------------------------------------------
    def hranol(self, obrys, h0, h1, pravidlo, vynech=None, vicko=False):
        stred = tez(obrys)
        for i, a in enumerate(obrys):
            if vynech is not None and i == vynech:
                continue
            b = obrys[(i + 1) % len(obrys)]
            nx, ny = vnejsi_normala(a, b, stred)
            self.plocha([(*a, h0), (*b, h0), (*b, h1), (*a, h1)], pravidlo, (nx, ny, 0))
        if vicko:
            self.plocha([(*p, h1) for p in obrys], pravidlo, (0, 0, 1))

    def rimsa(self, obrys, h, presah, celo, svah, pravidlo):
        """Okapnice kolem obrysu: spodek, svislé čelo a šikmý vrch zpět ke stěně."""
        venku = odsad(obrys, presah)
        stred = tez(obrys)
        for i in range(len(obrys)):
            j = (i + 1) % len(obrys)
            a, b, c, d = obrys[i], obrys[j], venku[j], venku[i]
            nx, ny = vnejsi_normala(a, b, stred)
            if celo > 0:
                self.plocha([(*a, h), (*b, h), (*c, h), (*d, h)], pravidlo, (0, 0, -1))
                self.plocha([(*d, h), (*c, h), (*c, h + celo), (*d, h + celo)], pravidlo, (nx, ny, 0))
            self.plocha([(*d, h + celo), (*c, h + celo), (*b, h + celo + svah), (*a, h + celo + svah)], pravidlo, (nx, ny, 1))

    def soustruh(self, s, t, profil, strany, pravidlo):
        """Rotační tvar kolem svislé osy: profil [(h, r), ...]."""
        for j in range(1, len(profil)):
            (h0, r0), (h1, r1) = profil[j - 1], profil[j]
            for i in range(strany):
                a0, a1 = 2 * math.pi * i / strany, 2 * math.pi * (i + 1) / strany
                body = [
                    (s + r0 * math.cos(a0), t + r0 * math.sin(a0), h0),
                    (s + r0 * math.cos(a1), t + r0 * math.sin(a1), h0),
                    (s + r1 * math.cos(a1), t + r1 * math.sin(a1), h1),
                    (s + r1 * math.cos(a0), t + r1 * math.sin(a0), h1),
                ]
                if r1 < 1e-6:
                    body = body[:3]
                elif r0 < 1e-6:
                    body = [body[0], body[2], body[3]]
                stred = (a0 + a1) / 2
                self.plocha(body, pravidlo, (math.cos(stred), math.sin(stred), 0.2))

    def pasek(self, a, b, sirka, pravidlo, ven):
        """Tenký pásek mezi body a, b (tyč zábradlí). Široký ve směru kolmém k a–b v rovině stěny."""
        smer = Vector(b) - Vector(a)
        kolmo = smer.cross(Vector(ven)).normalized() * (sirka / 2)
        body = [tuple(Vector(a) - kolmo), tuple(Vector(b) - kolmo), tuple(Vector(b) + kolmo), tuple(Vector(a) + kolmo)]
        self.plocha(body, pravidlo, ven)


# --- Otvory ve zdi ------------------------------------------------------------------------------------------
def okno(dil, stena, stred, dolni, vyska, r, hloubka, rozevreni, vypln, tvar='lomeny'):
    """Otvor zapuštěný do stěny: dvoustupňové ostění, výplň vzadu. Vrací vnější obrys pro díru ve stěně."""
    xs = stena.x(stred)
    kroky = [(rozevreni, 0.0), (rozevreni * 0.45, -hloubka * 0.45), (0.0, -hloubka)]
    obrysy = [[(xs + x, h, d) for x, h in obrys_okna(dolni, vyska, r, o, tvar)] for o, d in kroky]
    for prvni, druhy in zip(obrysy, obrysy[1:]):
        for i in range(len(prvni)):
            j = (i + 1) % len(prvni)
            body = [stena.bod(*prvni[i]), stena.bod(*prvni[j]), stena.bod(*druhy[j]), stena.bod(*druhy[i])]
            # Ostění míří do středu otvoru; normála ploch se srovná podle směru dovnitř.
            sx = sum(p[0] for p in body) / 4 - stena.bod(xs, 0)[0]
            sy = sum(p[1] for p in body) / 4 - stena.bod(xs, 0)[1]
            ven_x = -(sx * stena.u[0] + sy * stena.u[1])
            ven = (stena.u[0] * ven_x, stena.u[1] * ven_x, dolni + vyska / 2 - sum(p[2] for p in body) / 4)
            dil.plocha(body, kamen, ven)
    zadni = [stena.bod(x, h, d) for x, h, d in obrysy[-1]]
    if callable(vypln):
        pravidlo = vypln
    else:
        mapa = mapa_okna(GLYF[vypln], dolni, vyska, r)

        def pravidlo(p, n):
            return mapa(stena.x(p) - xs, p[2])

    dil.plocha(zadni, pravidlo, stena.ven())
    return [(stena.bod(x, h)[0], stena.bod(x, h)[1], h) for x, h, _ in obrysy[0]], xs


def parapet(dil, stena, xs, dolni, sirka):
    """Šikmý parapet pod oknem."""
    x0, x1 = xs - sirka, xs + sirka
    body = [stena.bod(x0, dolni, 0.0), stena.bod(x1, dolni, 0.0), stena.bod(x1, dolni - 0.05, 0.16), stena.bod(x0, dolni - 0.05, 0.16)]
    dil.plocha(body, kamen, (*stena.n, 1))
    dil.plocha(
        [stena.bod(x0, dolni - 0.05, 0.16), stena.bod(x1, dolni - 0.05, 0.16), stena.bod(x1, dolni - 0.2, 0.16), stena.bod(x0, dolni - 0.2, 0.16)],
        kamen,
        stena.ven(),
    )
    dil.plocha(
        [stena.bod(x0, dolni - 0.2, 0.16), stena.bod(x1, dolni - 0.2, 0.16), stena.bod(x1, dolni - 0.2, 0.0), stena.bod(x0, dolni - 0.2, 0.0)],
        kamen,
        (0, 0, -1),
    )


def kapnik(dil, stena, xs, obrys_vnejsi):
    """Kamenná obruba (kapnice) nad obloukem okna."""
    oblouk = [b for b in obrys_vnejsi if b[1] > obrys_vnejsi[1][1] - 1e-6]
    # Obruba sleduje oblouk ve vzdálenosti 0,05–0,2 m.
    stred_h = oblouk[0][1]
    body_in, body_out = [], []
    for x, h in oblouk:
        v = Vector((x, max(h - stred_h, 0.0) + 0.6))
        v.normalize()
        body_in.append((xs + x + v.x * 0.05, h + v.y * 0.05))
        body_out.append((xs + x + v.x * 0.2, h + v.y * 0.2))
    for i in range(len(body_in) - 1):
        a, b = body_in[i], body_in[i + 1]
        c, d = body_out[i + 1], body_out[i]
        dil.plocha([stena.bod(*a, 0.1), stena.bod(*b, 0.1), stena.bod(*c, 0.1), stena.bod(*d, 0.1)], kamen, stena.ven())
        dil.plocha([stena.bod(*d, 0.0), stena.bod(*c, 0.0), stena.bod(*c, 0.1), stena.bod(*d, 0.1)], kamen, (0, 0, 1))
        dil.plocha([stena.bod(*a, 0.0), stena.bod(*b, 0.0), stena.bod(*b, 0.1), stena.bod(*a, 0.1)], kamen, (0, 0, -1))


# --- Materiál, zápis a náhledy -----------------------------------------------------------------------------
def material_atlasu(atlas):
    mat = bpy.data.materials.new('atlas-katedraly')
    if mat.node_tree is None:
        mat.use_nodes = True
    strom = mat.node_tree
    bsdf = next(n for n in strom.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = 0.86
    if atlas:
        obraz = strom.nodes.new('ShaderNodeTexImage')
        obraz.image = bpy.data.images.load(os.path.abspath(atlas))
        obraz.interpolation = 'Linear'
        strom.links.new(obraz.outputs['Color'], bsdf.inputs['Base Color'])
    else:
        bsdf.inputs['Base Color'].default_value = (0.42, 0.36, 0.27, 1.0)
    return mat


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
        export_texcoords=True,
        export_normals=False,
        export_materials='NONE',
        export_cameras=False,
        export_lights=False,
        export_extras=False,
    )
    prepis_kanonicky(cesta)


def priprav_nahledovou_scenu(predloha, stred_zeme=(-24.0, 0.0)):
    scena = bpy.context.scene
    if predloha:
        bpy.ops.wm.obj_import(filepath=os.path.abspath(predloha), forward_axis='Y', up_axis='Z')
        kamen_mat = bpy.data.materials.new('mereni')
        kamen_mat.diffuse_color = (0.5, 0.43, 0.33, 1)
        if kamen_mat.node_tree is None:
            kamen_mat.use_nodes = True
        bsdf = next(n for n in kamen_mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Base Color'].default_value = (0.42, 0.36, 0.28, 1.0)
        bsdf.inputs['Roughness'].default_value = 0.9
        for obj in bpy.context.selected_objects:
            obj.data.materials.append(kamen_mat)
    zem = bpy.data.meshes.new('namesti')
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=80)
    bmesh.ops.translate(bm, vec=Vector((stred_zeme[0], stred_zeme[1], -1.8)), verts=bm.verts)
    bm.to_mesh(zem)
    bm.free()
    dlazba = bpy.data.materials.new('dlazba')
    if dlazba.node_tree is None:
        dlazba.use_nodes = True
    next(n for n in dlazba.node_tree.nodes if n.type == 'BSDF_PRINCIPLED').inputs['Base Color'].default_value = (0.33, 0.31, 0.28, 1)
    zem.materials.append(dlazba)
    scena.collection.objects.link(bpy.data.objects.new('namesti', zem))
    slunce = bpy.data.lights.new('slunce', 'SUN')
    slunce.energy = 3.8
    slunce_obj = bpy.data.objects.new('slunce', slunce)
    slunce_obj.rotation_euler = (math.radians(52), 0, math.radians(-40))
    scena.collection.objects.link(slunce_obj)
    svet = bpy.data.worlds.new('obloha')
    if svet.node_tree is None:
        svet.use_nodes = True
    pozadi = next(n for n in svet.node_tree.nodes if n.type == 'BACKGROUND')
    pozadi.inputs['Color'].default_value = (0.5, 0.64, 0.86, 1.0)
    pozadi.inputs['Strength'].default_value = 0.9
    scena.world = svet
    kamera = bpy.data.objects.new('kamera', bpy.data.cameras.new('kamera'))
    scena.collection.objects.link(kamera)
    scena.camera = kamera
    return kamera


def namir(kamera, poloha, cil):
    kamera.location = poloha
    smer = Vector(cil) - Vector(poloha)
    kamera.rotation_euler = smer.to_track_quat('-Z', 'Y').to_euler()
