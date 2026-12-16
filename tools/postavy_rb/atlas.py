"""Atlas textur profesí z Rocketboxu (E145, krok 6).

Vlastní atlas `atlas-profese.webp` šířky 2048 px (výška podle obsahu, nejvýš 2048, násobek 16) a poloviční
`atlas-profese-pul.webp` se stejnými UV. Do volných 24,6 % atlasu E144 se profese při stejné hustotě nevejdou
(zpráva uvede potřebnou plochu), proto vzniká druhý atlas. Atlas E144 se nemění.

Hustota textury je stejná jako u chodců MakeHuman E144 (měření `tests/test_postavy_rb_data.py`):

- obličej: textura hlavy se zmenší tak, aby trojúhelníky dílu hlava měly HUSTOTA_OBLICEJ px/m (kůže E144:
  muž 496, žena 539, průměr 517 px/m);
- trup: textura těla tak, aby trojúhelníky dílu hrudník měly HUSTOTA_TRUP px/m (oblečení E144 na hrudníku:
  141–274, průměr devíti oděvů 210 px/m). Ostatní textury (přilba, čepice, výstroj, nářadí) mají hustotu
  trupu na všech svých trojúhelnících.

Hustotu měří plná síť H. Zpráva ji ověří na L0 v pixelech atlasu (tolerance ± 20 %).

Kódování (sRGB, hra nastaví textuře sRGB a GPU ji převede na lineární barvu):

- ostrovy textur nesou skutečnou barvu zdrojové (upravené) textury, alfa 255;
- neutrální blok sRGB 188 (lineárně 0,503) pro L2, které nese barvu ve vrcholech;
- blok bez textury (pistole, jejíž texturu manifest nestahuje) nese tmavě šedou sRGB 33, 33, 36 (0,13).

Vrchol L0 a L1 nese lineárně 0,5, takže barva = atlas × 0,5 × 2 jako u průchozích ploch E144. Lineárních 8 bitů
(kódování atlasu E144) by v tmavomodré uniformě dalo schody jasu: základ #1f2a44 má lineárně v červené 3,5/255,
jeden krok je tam 20–30 % jasu. Proto sRGB.

Rozvržení: ostrovy UV každé textury na L0 a L1 (`ostrovy.ostrovy`) se sloučí jako v E144
(`atlas_mh.skupiny_ostrovu`), obdélníky mají kolem obsahu okraj 16 px a mezeru 4 px, sudé rozměry a polohy
a balí se panoramatem (`atlas_mh.zabal`). Obsah obdélníku je zmenšená textura v pixelech jeho trojúhelníků,
rozlitá o okraj do okolí (`atlas_mh.rozsir_hodnoty`).

UV atlasu: u = x / šířka, v = y / výška atlasu, počátek vlevo nahoře (flipY = false).
"""

import hashlib
import json
import math
from dataclasses import dataclass

import numpy as np

from postavy_mh import atlas as atlas_mh
from postavy_mh import kusy as kusy_mh
from postavy_mh import npz
from postavy_mh import telo as tela_mh
from postavy_rb import ostrovy as ostrovy_rb
from postavy_rb import stahni
from postavy_rb import upravy as upravy_rb

VERZE = 'atlas-profese-1'
SIRKA = 2048
MAX_VYSKA = 2048
KROK_VYSKY = 16
OKRAJ = atlas_mh.OKRAJ
MEZERA = atlas_mh.MEZERA
BLOK = 8
NEUTRALNI = (188, 188, 188, 255)
BEZ_TEXTURY = (33, 33, 36, 255)
HUSTOTA_OBLICEJ = 517.0
HUSTOTA_TRUP = 210.0
TOLERANCE_HUSTOTY = 0.2
VOLNO_E144 = 0.246  # volný podíl atlasu E144 (zpráva E144, krok 6)
KVALITA = atlas_mh.KVALITA
MAX_BAJTU = 900_000
MAX_BAJTU_PUL = 300_000
UROVNE_TEXTURY = ('L0', 'L1')
DIL_HLAVA = tela_mh.DILY.index('hlava')
DIL_HRUDNIK = tela_mh.DILY.index('hrudnik')
BLOKY = {'neutralni': NEUTRALNI, 'bez-textury': BEZ_TEXTURY}


class ChybaAtlasu(ValueError):
    """Atlas profesí nejde sestavit (chybí textura, nevejde se, hustota mimo toleranci)."""


@dataclass
class Zdroj:
    """Jedna textura postavy (nebo blok jedné barvy) v atlasu profesí."""

    klic: str  # 'policista1:m172_body', 'neutralni', 'bez-textury'
    postava: str
    textura: str
    druh: str  # 'hlava', 'telo', 'doplnek' nebo klíč bloku
    uv_rohy: np.ndarray  # (T, 3, 2) UV rohů trojúhelníků L0 a L1 s touto texturou (v nahoru)
    ostrov: np.ndarray  # (T,) ostrov UV (u L1 posunutý, aby se nepletl s L0)
    uroven: np.ndarray  # (T,) 0 = L0, 1 = L1
    troj: np.ndarray  # (T,) index trojúhelníku v úrovni
    nativni: tuple = (BLOK, BLOK)  # rozměr zdrojové textury (šířka, výška)
    meritko: float = 1.0  # zmenšení textury (zlomek nativní velikosti)

    def rozmer(self):
        """Rozměr zmenšené textury (šířka, výška), sudý."""
        if self.druh in BLOKY:
            return BLOK, BLOK
        return (max(2, atlas_mh.sude_nahoru(self.nativni[0] * self.meritko)),
                max(2, atlas_mh.sude_nahoru(self.nativni[1] * self.meritko)))


@dataclass
class Obdelnik:
    """Obdélník atlasu: výřez zmenšené textury (sw × sh) a jeho poloha v atlasu."""

    zdroj: str
    index: int
    ostrovy: tuple
    sw: int
    sh: int
    sx: int
    sy: int
    w: int
    h: int
    x: int = 0
    y: int = 0

    def popis(self):
        return {'zdroj': self.zdroj, 'index': self.index, 'ostrovy': list(self.ostrovy), 'sw': self.sw,
                'sh': self.sh, 'sx': self.sx, 'sy': self.sy, 'w': self.w, 'h': self.h, 'x': self.x, 'y': self.y}


# ------------------------------------------------------------------------------- hustota ---

def plochy_3d(P, troj):
    a, b, c = P[troj[:, 0]], P[troj[:, 1]], P[troj[:, 2]]
    return 0.5 * np.linalg.norm(np.cross(b - a, c - a), axis=1)


def plochy_uv(uv_rohy):
    a, b, c = uv_rohy[:, 0], uv_rohy[:, 1], uv_rohy[:, 2]
    return 0.5 * np.abs((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0])


def hustota(P, troj, uv_px):
    """Hustota textury v px/m: odmocnina z poměru plochy v pixelech a plochy na těle."""
    plocha = plochy_3d(P, troj).sum()
    if plocha <= 0:
        raise ChybaAtlasu('Oblast měření hustoty nemá plochu.')
    return float(math.sqrt(plochy_uv(uv_px).sum() / plocha))


def dil_vrcholu(vahy11):
    """Díl s největší vahou každého vrcholu."""
    return np.argmax(np.asarray(vahy11), axis=1)


def vyber_mereni(druh, dily_troj):
    """Trojúhelníky, na kterých se měří hustota textury: díl hlava, díl hrudník, nebo všechny."""
    if druh == 'hlava':
        return (dily_troj == DIL_HLAVA).all(axis=1)
    if druh == 'telo':
        return (dily_troj == DIL_HRUDNIK).all(axis=1)
    return np.ones(len(dily_troj), dtype=bool)


def cil_hustoty(druh):
    return HUSTOTA_OBLICEJ if druh == 'hlava' else HUSTOTA_TRUP


def druh_textury(textura):
    konec = textura.rsplit('_', 1)[-1]
    return {'head': 'hlava', 'body': 'telo'}.get(konec, 'doplnek')


def meritko_textury(z, i_textury, druh, nativni):
    """Zmenšení textury (≤ 1) pro cílovou hustotu, měřené na plné síti H postavy z."""
    vyber = z['H_material'] == i_textury
    troj = z['H_troj'][vyber]
    uv = z['H_uv'][vyber]
    mereni = vyber_mereni(druh, dil_vrcholu(z['H_vahy11'])[troj])
    if not mereni.any():
        raise ChybaAtlasu(f'Textura druhu {druh} nemá trojúhelníky pro měření hustoty.')
    uv_px = uv[mereni] * np.array([nativni[0], nativni[1]], dtype=np.float64)
    puvodni = hustota(z['H_polohy'], troj[mereni], uv_px)
    return min(1.0, cil_hustoty(druh) / puvodni), puvodni


# -------------------------------------------------------------------------------- zdroje ---

def textura_postavy(z, i):
    return str(z['textury'][i])


def zdroje_postavy(postava, z, nativni):
    """Zdroje atlasu jedné postavy (pořadí podle indexu materiálu). nativni: {textura: (šířka, výška)};
    textura bez obrázku (pistole) zdroj nemá, její trojúhelníky dostanou blok bez textury."""
    zdroje = []
    for i in range(len(z['textury'])):
        textura = textura_postavy(z, i)
        if textura not in nativni:
            continue
        uv, ostrov, uroven, troj = [], [], [], []
        posun = 0
        for k, u in enumerate(UROVNE_TEXTURY):
            vyber = np.nonzero(z[f'{u}_material'] == i)[0]
            if len(vyber):
                uv_u = z[f'{u}_uv'][vyber]
                ostrov.append(ostrovy_rb.ostrovy(z[f'{u}_troj'][vyber], uv_u) + posun)
                uv.append(uv_u)
                uroven.append(np.full(len(vyber), k))
                troj.append(vyber)
            posun += len(z[f'{u}_troj'])
        if not uv:
            continue
        druh = druh_textury(textura)
        meritko, _ = meritko_textury(z, i, druh, nativni[textura])
        zdroje.append(Zdroj(f'{postava}:{textura}', postava, textura, druh, np.concatenate(uv),
                            np.concatenate(ostrov), np.concatenate(uroven), np.concatenate(troj),
                            tuple(nativni[textura]), meritko))
    return zdroje


def bloky():
    prazdne = (np.zeros((0, 3, 2)), np.zeros(0, dtype=np.int64), np.zeros(0, dtype=np.int64),
               np.zeros(0, dtype=np.int64))
    return [Zdroj(k, '', '', k, *prazdne) for k in BLOKY]


# ------------------------------------------------------------------------------ rozvržení ---

def uv_v_pixelech(uv_rohy, sw, sh):
    """UV pro atlas_mh.skupiny_ostrovu s S = 1, aby obal vycházel v pixelech zmenšené textury sw × sh."""
    uv = np.asarray(uv_rohy, dtype=np.float64)
    return np.stack([uv[..., 0] * sw, 1.0 - (1.0 - uv[..., 1]) * sh], axis=-1)


def obdelniky_zdroje(zdroj):
    sw, sh = zdroj.rozmer()
    if zdroj.druh in BLOKY:
        w = BLOK + 2 * OKRAJ
        return [Obdelnik(zdroj.klic, 0, (), sw, sh, -OKRAJ, -OKRAJ, w, w)]
    vysledek = []
    skupiny = atlas_mh.skupiny_ostrovu(uv_v_pixelech(zdroj.uv_rohy, sw, sh), zdroj.ostrov, 1)
    for i, (ostrovy, (x0, y0, x1, y1)) in enumerate(skupiny):
        sx = int(math.floor(x0)) - OKRAJ
        sy = int(math.floor(y0)) - OKRAJ
        w = atlas_mh.sude_nahoru(int(math.ceil(x1)) + OKRAJ - sx)
        h = atlas_mh.sude_nahoru(int(math.ceil(y1)) + OKRAJ - sy)
        vysledek.append(Obdelnik(zdroj.klic, i, tuple(int(o) for o in ostrovy), sw, sh, sx, sy, w, h))
    return vysledek


def rozvrhni(zdroje):
    """Obdélníky všech zdrojů sbalené do šířky SIRKA: (výška atlasu, [Obdelnik])."""
    obdelniky = [o for z in zdroje for o in obdelniky_zdroje(z)]
    obsah = atlas_mh.zabal(obdelniky, SIRKA, MEZERA)
    vyska = int(math.ceil(obsah / KROK_VYSKY)) * KROK_VYSKY
    if vyska > MAX_VYSKA:
        raise ChybaAtlasu(f'Profese se do atlasu nevejdou: obsah {obsah} px > {MAX_VYSKA} px.')
    return vyska, obdelniky


def otisk_rozvrzeni(obdelniky, vyska):
    text = json.dumps({'sirka': SIRKA, 'vyska': vyska, 'obdelniky': [o.popis() for o in obdelniky]},
                      sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


def plocha_obdelniku(obdelniky):
    return sum((o.w + MEZERA) * (o.h + MEZERA) for o in obdelniky)


# ---------------------------------------------------------------------------- převod UV ---

def stred_bloku(obdelniky, klic, vyska):
    o = next(o for o in obdelniky if o.zdroj == klic)
    return np.array([(o.x + o.w / 2) / SIRKA, (o.y + o.h / 2) / vyska])


def do_atlasu(uv, o, vyska, rezerva=OKRAJ // 2):
    """UV zmenšené textury (v nahoru) → UV atlasu (v dolů); body mimo obsah se přitáhnou dovnitř.
    Vrací (uv atlasu, počet přitažených bodů)."""
    x = uv[:, 0] * o.sw - o.sx
    y = (1.0 - uv[:, 1]) * o.sh - o.sy
    xc = np.clip(x, rezerva, o.w - rezerva)
    yc = np.clip(y, rezerva, o.h - rezerva)
    pritazeno = int(((xc != x) | (yc != y)).sum())
    return np.stack([(o.x + xc) / SIRKA, (o.y + yc) / vyska], axis=1), pritazeno


def uv_urovne(zdroje, obdelniky, vyska, postava, uroven, z):
    """UV atlasu rohů trojúhelníků úrovně (T, 3, 2) a počet přitažených bodů. Trojúhelníky bez textury
    dostanou střed bloku bez textury."""
    k = UROVNE_TEXTURY.index(uroven)
    T = len(z[f'{uroven}_troj'])
    vysledek = np.tile(stred_bloku(obdelniky, 'bez-textury', vyska), (T, 3, 1))
    pritazeno = 0
    for zdroj in zdroje:
        if zdroj.postava != postava:
            continue
        mapa = {ostrov: o for o in obdelniky if o.zdroj == zdroj.klic for ostrov in o.ostrovy}
        vyber = zdroj.uroven == k
        for ostrov in sorted(set(int(x) for x in zdroj.ostrov[vyber])):
            cast = vyber & (zdroj.ostrov == ostrov)
            r, n = do_atlasu(zdroj.uv_rohy[cast].reshape(-1, 2), mapa[ostrov], vyska)
            vysledek[zdroj.troj[cast]] = r.reshape(-1, 3, 2)
            pritazeno += n
    return vysledek, pritazeno


# ------------------------------------------------------------------------------- obrázky ---

def zmensi(rgba, sw, sh):
    from PIL import Image
    im = Image.fromarray(np.ascontiguousarray(rgba), mode='RGBA')
    if im.size != (sw, sh):
        im = im.resize((sw, sh), Image.LANCZOS)
    return np.asarray(im).astype(np.float64)


def pokryti(uv_rohy, sw, sh):
    """Maska sh × sw pixelů, jejichž středy pokrývají trojúhelníky (UV v nahoru)."""
    maska = np.zeros(sw * sh, dtype=bool)
    if len(uv_rohy):
        x = uv_rohy[:, :, 0].reshape(-1) * sw
        y = (1.0 - uv_rohy[:, :, 1]).reshape(-1) * sh
        troj = np.arange(x.size).reshape(-1, 3)
        pix, _, _ = kusy_mh._vzorky_rastru(x, y, np.zeros_like(x), troj, 0.0, 0.0, 1.0, sw, sh)
        maska[pix] = True
    return maska.reshape(sh, sw)


def vykresli_zdroj(zdroj, obdelniky, obraz):
    """Obsah obdélníků zdroje: [(Obdelnik, pole (h, w, 4) float 0–255)]. obraz: RGBA u8 nebo None u bloku."""
    if zdroj.druh in BLOKY:
        o = obdelniky[0]
        return [(o, np.tile(np.array(BLOKY[zdroj.druh], dtype=np.float64), (o.h, o.w, 1)))]
    sw, sh = obdelniky[0].sw, obdelniky[0].sh
    hodnota = zmensi(obraz, sw, sh)
    hodnota[..., 3] = 255.0
    vysledek = []
    for o in obdelniky:
        maska_cela = pokryti(zdroj.uv_rohy[np.isin(zdroj.ostrov, o.ostrovy)], sw, sh)
        vyrez = np.zeros((o.h, o.w, 4))
        maska = np.zeros((o.h, o.w), dtype=bool)
        y0, x0 = max(o.sy, 0), max(o.sx, 0)
        y1, x1 = min(o.sy + o.h, sh), min(o.sx + o.w, sw)
        vyrez[y0 - o.sy:y1 - o.sy, x0 - o.sx:x1 - o.sx] = hodnota[y0:y1, x0:x1]
        maska[y0 - o.sy:y1 - o.sy, x0 - o.sx:x1 - o.sx] = maska_cela[y0:y1, x0:x1]
        vyrez, vyplneno = atlas_mh.rozsir_hodnoty(vyrez, maska, OKRAJ)
        vyrez[~vyplneno] = NEUTRALNI
        vysledek.append((o, vyrez))
    return vysledek


def sloz_atlas(zdroje, obdelniky, vyska, obrazy):
    """Atlas (vyska, SIRKA, 4) u8. obrazy: {klíč zdroje: RGBA u8}."""
    atlas = np.tile(np.array(NEUTRALNI, dtype=np.uint8), (vyska, SIRKA, 1))
    for z in zdroje:
        vlastni = [o for o in obdelniky if o.zdroj == z.klic]
        for o, obsah in vykresli_zdroj(z, vlastni, obrazy.get(z.klic)):
            atlas[o.y:o.y + o.h, o.x:o.x + o.w] = np.clip(np.round(obsah), 0, 255).astype(np.uint8)
    return atlas


# ---------------------------------------------------------------------------- podklady ---

class Textury:
    """Barevné textury postav: upravené (upravy.py, ověřené otiskem zprávy úprav), jinak původní TGA
    (ověřené sha256 z manifestu). Textury, které manifest nestahuje (pistole), nemají obrázek."""

    def __init__(self, manifest, rb):
        from pathlib import Path
        self.manifest, self.rb = manifest, Path(rb)
        cesta = self.rb / 'upravene' / 'upravy-zprava.json'
        self.upravy = json.loads(cesta.read_text(encoding='utf-8'))['textury'] if cesta.is_file() else {}
        self.obrazy = {}

    def zaznam(self, postava, textura):
        for zaznam in self.manifest['postavy'][postava]['soubory']:
            if zaznam['cesta'].rsplit('/', 1)[-1] == f'{textura}_color.tga':
                return zaznam
        return None

    def obraz(self, postava, textura):
        """RGBA u8, nebo None u textury mimo manifest."""
        from PIL import Image
        klic = (postava, textura)
        if klic in self.obrazy:
            return self.obrazy[klic]
        zaznam = self.zaznam(postava, textura)
        if zaznam is None:
            self.obrazy[klic] = None
            return None
        tga = stahni.cil_souboru(self.rb / 'zdroje', zaznam['cesta'])
        stahni.over_soubor(tga, zaznam)
        cesta = tga
        if textura in self.upravy:
            u = self.upravy[textura]
            cesta = self.rb / 'upravene' / f'{textura}.png'
            if u['otisk'] != npz.otisk_vstupu([tga, upravy_rb.UPRAVY, upravy_rb.SKRIPT], textura):
                raise ChybaAtlasu(f'Upravená textura {textura} je ze starších úprav: spusť tools/postavy_rb/upravy.py.')
            if not cesta.is_file() or hashlib.sha256(cesta.read_bytes()).hexdigest() != u['png_sha256']:
                raise ChybaAtlasu(f'Upravená textura {cesta} nesedí se zprávou úprav: spusť upravy.py.')
        with Image.open(cesta) as obr:
            self.obrazy[klic] = np.asarray(obr.convert('RGBA'))
        return self.obrazy[klic]

    def nativni(self, postava, z):
        """{textura: (šířka, výška)} textur postavy, které mají obrázek."""
        vysledek = {}
        for i in range(len(z['textury'])):
            obr = self.obraz(postava, textura_postavy(z, i))
            if obr is not None:
                vysledek[textura_postavy(z, i)] = (obr.shape[1], obr.shape[0])
        return vysledek


# ------------------------------------------------------------------------------- zpráva ---

def hustoty_l0(zdroje, obdelniky, vyska, prevody):
    """Hustota v obličeji a na trupu na L0 v pixelech atlasu: {postava: {'oblicej', 'trup'}} (px/m)."""
    vysledek = {}
    for postava, z in sorted(prevody.items()):
        uv, _ = uv_urovne(zdroje, obdelniky, vyska, postava, 'L0', z)
        uv_px = uv * np.array([SIRKA, vyska], dtype=np.float64)
        dily = dil_vrcholu(z['L0_vahy11'])[z['L0_troj']]
        hodnoty = {}
        for druh, nazev in (('hlava', 'oblicej'), ('telo', 'trup')):
            i = next(i for i in range(len(z['textury'])) if druh_textury(textura_postavy(z, i)) == druh)
            vyber = (z['L0_material'] == i) & vyber_mereni(druh, dily)
            hodnoty[nazev] = round(hustota(z['L0_polohy'], z['L0_troj'][vyber], uv_px[vyber]), 1)
        vysledek[postava] = hodnoty
    return vysledek


def chyby_hustoty(hustoty):
    chyby = []
    for postava, h in sorted(hustoty.items()):
        for nazev, cil in (('oblicej', HUSTOTA_OBLICEJ), ('trup', HUSTOTA_TRUP)):
            if abs(h[nazev] / cil - 1) > TOLERANCE_HUSTOTY:
                chyby.append(f'{postava} {nazev}: {h[nazev]} px/m (cíl {cil} ± {round(100 * TOLERANCE_HUSTOTY)} %)')
    return chyby


def rozvrzeni_json(zdroje, obdelniky, vyska, hustoty):
    plocha = plocha_obdelniku(obdelniky)
    return {
        'verze': VERZE, 'sirka': SIRKA, 'vyska': vyska, 'okraj': OKRAJ, 'mezera': MEZERA,
        'vyska_obsahu': max(o.y + o.h for o in obdelniky),
        'volno_podil': round(1 - plocha / (SIRKA * vyska), 4),
        'kodovani': 'sRGB, skutečná barva; vrchol L0 a L1 lineárně 0,5; L2 barva ve vrcholech a neutrální blok',
        'neutralni': stred_bloku(obdelniky, 'neutralni', vyska).tolist(),
        'bez_textury': stred_bloku(obdelniky, 'bez-textury', vyska).tolist(),
        'cil_hustoty': {'oblicej': HUSTOTA_OBLICEJ, 'trup': HUSTOTA_TRUP, 'tolerance': TOLERANCE_HUSTOTY},
        'hustoty_l0': hustoty,
        'e144': {'potrebna_plocha_px': plocha, 'volna_plocha_px': int(VOLNO_E144 * 2048 * 2048),
                 'vejde_se': plocha <= VOLNO_E144 * 2048 * 2048},
        'zdroje': {z.klic: {'postava': z.postava, 'textura': z.textura, 'druh': z.druh,
                            'nativni': list(z.nativni), 'rozmer': list(z.rozmer())} for z in zdroje},
        'obdelniky': [o.popis() for o in obdelniky],
        'otisk': otisk_rozvrzeni(obdelniky, vyska),
    }


def sestav_atlas(prevody, textury, vypis=print):
    """Zdroje, rozvržení a obrázek atlasu z převodů postav {klíč: pole převodu}: (zdroje, obdelniky, vyska,
    atlas u8, rozvržení)."""
    zdroje = []
    obrazy = {}
    for postava, z in sorted(prevody.items()):
        for zdroj in zdroje_postavy(postava, z, textury.nativni(postava, z)):
            zdroje.append(zdroj)
            obrazy[zdroj.klic] = textury.obraz(postava, zdroj.textura)
    zdroje += bloky()
    vyska, obdelniky = rozvrhni(zdroje)
    hustoty = hustoty_l0(zdroje, obdelniky, vyska, prevody)
    chyby = chyby_hustoty(hustoty)
    if chyby:
        raise ChybaAtlasu('Hustota textury mimo toleranci: ' + '; '.join(chyby))
    rozvrzeni = rozvrzeni_json(zdroje, obdelniky, vyska, hustoty)
    vypis(f'Atlas profesí: {len(obdelniky)} obdélníků, výška {vyska} px (obsah {rozvrzeni["vyska_obsahu"]} px), '
          f'volno {100 * rozvrzeni["volno_podil"]:.1f} %; do atlasu E144 by bylo třeba '
          f'{rozvrzeni["e144"]["potrebna_plocha_px"]} px z volných {rozvrzeni["e144"]["volna_plocha_px"]} px.')
    atlas = sloz_atlas(zdroje, obdelniky, vyska, obrazy)
    return zdroje, obdelniky, vyska, atlas, rozvrzeni
