"""Úpravy textur profesí z Rocketboxu (E145, krok 3).

Spouští se z kořene repozitáře (po kroku 2, potřebuje `bpy-<klíč>.npz` kvůli ostrovům UV):

    python3 -I tools/postavy_rb/upravy.py [--cil data-raw/postavy-rb] [--nahledy docs/E145/upravy]
        [--jen m172_body]

Čte část `textury` z `tools/postavy_rb/upravy.json`. Každá textura (jméno bez `_color.tga`) uvádí
postavu, ke které patří, a seznam úprav. Úprava má `id`, `popis`, `typ` a mnohoúhelníky
v souřadnicích UV (u doprava, v nahoru, jako v Blenderu):

- `vypln` zakryje nápis nebo znak: oblast vyplní texely posunutými o `posun` [du, dv] a srovná jejich
  barvu s okolím (rozdíl na prstenci kolem oblasti proložený rovinou), okraj se měkce prolne;
- `zaceleni` zakryje drobný nápis na hladké ploše bez vhodného místa na zdroj výplně: oblast vyplní
  plynulým přechodem barev z jejího okraje (harmonická interpolace), nejvýš `MAX_ZACELENI` texelů;
- `prebarveni` změní barvu látky: v oblasti (mínus `vyjimky`) vybere texely podle `podminka`
  (rozsahy světlosti `L`, sytosti `C` a odstínu `h` v CIE Lab s měkkým přechodem; mez na kraji osy,
  tj. L 0 nebo 100 a C 0, neomezuje, takže černé, bílé i šedé texely se vyberou celé) a posune jejich
  barvu tak, aby průměr výběru měl barvu `cil`; odchylky od průměru (záhyby, stíny) zachová
  s poměrem `zachovat` [světlost, barva].

Kontroly: mnohoúhelníky výplně a zacelení (u výplně i zdroj po posunu) leží uvnitř ostrovů UV materiálu,
mnohoúhelníky přebarvení je aspoň z poloviny pokrývají. Ostrovy se kreslí z plné sítě `H` v
`bpy-<postava>.npz` (už bez vynechaných částí). Chyba kontroly zastaví běh.

Výsledek: upravené textury `<cil>/upravene/<textura>.png`, zpráva `<cil>/upravene/upravy-zprava.json`
(otisk vstupů, pokrytí ostrovů, počet změněných texelů) a pro každou úpravu výřez před a po
`<nahledy>/<postava>-<textura>-<id>.jpg` (vlevo před s obrysem oblasti, vpravo po). Textury bez úprav
se nezapisují; další krok použije původní TGA. Opakované spuštění dá stejné bajty.
"""

import argparse
import hashlib
import io
import json
import math
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

KOREN = Path(__file__).resolve().parents[2]
# python -I nepřidá složku skriptu do cesty modulů; balíčky leží v tools/.
sys.path.insert(0, str(KOREN / 'tools'))

from postavy_mh import npz  # noqa: E402
from postavy_rb import stahni  # noqa: E402

UPRAVY = KOREN / 'tools' / 'postavy_rb' / 'upravy.json'
SKRIPT = Path(__file__).resolve()
CIL = KOREN / 'data-raw' / 'postavy-rb'
NAHLEDY = KOREN / 'docs' / 'E145' / 'upravy'
VERZE = 1
VERZE_ZPRAVY = 'rb-upravy-1'
TYPY = ('vypln', 'zaceleni', 'prebarveni')
ID = re.compile(r'^[a-z0-9]+(-[a-z0-9]+)*$')
BARVA = re.compile(r'^#[0-9a-f]{6}$')
OKRAJ = 3  # px měkkého okraje při 2048 px
PRSTENEC = 6  # px prstence okolí pro srovnání barvy výplně
MEKKOST = {'L': 4.0, 'C': 4.0, 'h': 10.0}  # šířka měkkého přechodu podmínky (jednotky Lab, stupně)
KRAJE_OS = {'L': (0.0, 100.0), 'C': (0.0, None)}  # meze na kraji osy podmínku neomezují
ROZSIRENI_OSTROVU = 4  # px, o které se ostrovy rozšíří (švy a vyhlazení)
MIN_POKRYTI_VYPLNE = 0.95
MIN_POKRYTI_PREBARVENI = 0.5
ITERACE_ZACELENI = 3000
MAX_ZACELENI = 8000  # texelů; zacelení je jen pro drobné nápisy na hladké ploše
NAHLED_PUL = 560  # px nejdelší strany jedné poloviny výřezu
MAX_NAHLED = 300 * 1024


class ChybaUprav(ValueError):
    """Chybný soubor úprav nebo úprava, která nesedí na ostrovy UV."""


# --- barvy -------------------------------------------------------------------------------------------

_XYZ = np.array([[0.4124564, 0.3575761, 0.1804375],
                 [0.2126729, 0.7151522, 0.0721750],
                 [0.0193339, 0.1191920, 0.9503041]])
_BILA = np.array([0.95047, 1.0, 1.08883])


def srgb_na_lab(rgb):
    """sRGB 0–255 (…, 3) na CIE Lab (D65)."""
    c = np.asarray(rgb, dtype=np.float64) / 255.0
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    xyz = c @ _XYZ.T / _BILA
    f = np.where(xyz > (6 / 29) ** 3, np.cbrt(xyz), xyz / (3 * (6 / 29) ** 2) + 4 / 29)
    return np.stack([116 * f[..., 1] - 16, 500 * (f[..., 0] - f[..., 1]), 200 * (f[..., 1] - f[..., 2])], axis=-1)


def lab_na_srgb(lab):
    """CIE Lab (…, 3) na sRGB 0–255 jako float (bez zaokrouhlení, mimo rozsah oříznuto)."""
    lab = np.asarray(lab, dtype=np.float64)
    fy = (lab[..., 0] + 16) / 116
    f = np.stack([fy + lab[..., 1] / 500, fy, fy - lab[..., 2] / 200], axis=-1)
    xyz = np.where(f > 6 / 29, f ** 3, 3 * (6 / 29) ** 2 * (f - 4 / 29)) * _BILA
    c = np.clip(xyz @ np.linalg.inv(_XYZ).T, 0.0, 1.0)
    c = np.where(c <= 0.0031308, 12.92 * c, 1.055 * c ** (1 / 2.4) - 0.055)
    return np.clip(c * 255.0, 0.0, 255.0)


def hex_na_lab(barva):
    return srgb_na_lab([int(barva[i:i + 2], 16) for i in (1, 3, 5)])


def lch(lab):
    """Světlost, sytost a odstín (stupně 0–360) z Lab."""
    return lab[..., 0], np.hypot(lab[..., 1], lab[..., 2]), np.degrees(np.arctan2(lab[..., 2], lab[..., 1])) % 360


def _schod(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def vaha_rozsahu(x, rozsah, mekkost):
    """Měkká příslušnost do rozsahu [lo, hi]: 1 uvnitř, 0 dál než mekkost/2 venku. Mez None neomezuje."""
    lo, hi = rozsah
    w = np.ones(np.shape(x))
    if lo is not None:
        w = w * _schod(lo - mekkost / 2, lo + mekkost / 2, x)
    if hi is not None:
        w = w * (1 - _schod(hi - mekkost / 2, hi + mekkost / 2, x))
    return w


def vaha_odstinu(h, rozsah, mekkost):
    """Jako vaha_rozsahu pro odstín ve stupních; rozsah může přecházet přes 0 (např. [330, 30])."""
    lo, hi = rozsah
    sirka = (hi - lo) % 360
    return vaha_rozsahu((h - lo) % 360, (0.0, sirka), mekkost) + vaha_rozsahu((h - lo) % 360 - 360, (0.0, sirka),
                                                                              mekkost)


def otevrene_meze(osa, rozsah):
    """Mez na kraji osy (L 0 a 100, C 0) nebo za ním neomezuje. Jinak by měkký přechod u meze vzal
    nejtmavší, nejsvětlejší nebo šedé texely jen napůl."""
    dolni, horni = KRAJE_OS[osa]
    lo, hi = rozsah
    return (None if lo <= dolni else lo), (None if horni is not None and hi >= horni else hi)


def vaha_podminky(lab, podminka):
    L, C, h = lch(lab)
    w = np.ones(lab.shape[:-1])
    if 'L' in podminka:
        w = w * vaha_rozsahu(L, otevrene_meze('L', podminka['L']), MEKKOST['L'])
    if 'C' in podminka:
        w = w * vaha_rozsahu(C, otevrene_meze('C', podminka['C']), MEKKOST['C'])
    if 'h' in podminka:
        w = w * np.clip(vaha_odstinu(h, podminka['h'], MEKKOST['h']), 0.0, 1.0)
    return w


# --- masky -------------------------------------------------------------------------------------------

def na_pixely(body, sirka, vyska):
    """Body UV na souřadnice obrázku (x doprava, y dolů)."""
    return [(float(u) * sirka, (1.0 - float(v)) * vyska) for u, v in body]


def maska_mnohouhelniku(mnohouhelniky, sirka, vyska, posun=(0.0, 0.0)):
    """Plná maska (vyska, sirka) bool mnohoúhelníků v UV, volitelně posunutých o [du, dv]."""
    obr = Image.new('L', (sirka, vyska), 0)
    kresli = ImageDraw.Draw(obr)
    for body in mnohouhelniky:
        kresli.polygon(na_pixely([(u + posun[0], v + posun[1]) for u, v in body], sirka, vyska), fill=255)
    return np.asarray(obr) > 127


def rozsir(maska, px):
    """Rozšíří bool masku o px texelů čtvercem (oddělitelné maximum po řádcích a sloupcích)."""
    px = int(px)
    vysledek = np.asarray(maska, dtype=bool)
    if px <= 0:
        return vysledek.copy()
    for osa in (0, 1):
        n = vysledek.shape[osa]
        okraje = [(px, px) if a == osa else (0, 0) for a in (0, 1)]
        p = np.pad(vysledek, okraje)
        nova = np.zeros_like(vysledek)
        for k in range(2 * px + 1):
            nova |= p[k:k + n, :] if osa == 0 else p[:, k:k + n]
        vysledek = nova
    return vysledek


def rozmaz(maska, polomer):
    """Měkká maska 0–1 z bool masky (Gaussovo rozmazání v Pillow, deterministické)."""
    obr = Image.fromarray(maska.astype(np.uint8) * 255)
    if polomer > 0:
        obr = obr.filter(ImageFilter.GaussianBlur(polomer))
    return np.asarray(obr).astype(np.float64) / 255.0


def maska_ostrovu(uv, sirka, vyska, rozsireni=0):
    """Maska texelů pokrytých trojúhelníky UV (T, 3, 2), volitelně rozšířená o rozsireni px.

    Souřadnice mimo 0–1 se zalomí do textury (opakování), jako to dělá vzorkování textury."""
    obr = Image.new('L', (sirka, vyska), 0)
    kresli = ImageDraw.Draw(obr)
    uv = np.asarray(uv, dtype=np.float64).reshape(-1, 3, 2)
    for t in uv:
        t = t - np.floor(t.min(axis=0))  # každá osa zvlášť do 0–1
        # Trojúhelník přes kraj textury se nakreslí i o celou texturu vedle.
        for du in ((0.0, -1.0) if t[:, 0].max() > 1 else (0.0,)):
            for dv in ((0.0, -1.0) if t[:, 1].max() > 1 else (0.0,)):
                kresli.polygon(na_pixely(t + (du, dv), sirka, vyska), fill=255)
    return rozsir(np.asarray(obr) > 127, rozsireni)


def pokryti(maska, ostrovy):
    """Podíl texelů masky, které leží v ostrovech."""
    pocet = int(maska.sum())
    return float((maska & ostrovy).sum()) / pocet if pocet else 0.0


def _ramecek(maska, okraj, sirka, vyska):
    ys, xs = np.nonzero(maska)
    return (max(int(xs.min()) - okraj, 0), max(int(ys.min()) - okraj, 0),
            min(int(xs.max()) + okraj + 1, sirka), min(int(ys.max()) + okraj + 1, vyska))


# --- úpravy ------------------------------------------------------------------------------------------

def rovina_rozdilu(rozdil, ys, xs):
    """Koeficienty roviny a + b·x + c·y (pro každý kanál) proložené rozdílem barev metodou nejmenších
    čtverců. Souřadnice jsou vztažené k těžišti, aby soustava byla dobře podmíněná."""
    A = np.stack([np.ones(len(xs)), xs - xs.mean(), ys - ys.mean()], axis=1)
    koef = np.linalg.lstsq(A, rozdil, rcond=None)[0]
    return koef, xs.mean(), ys.mean()


def vypln(obraz, maska, posun_px, okraj=OKRAJ, prstenec=PRSTENEC):
    """Vyplní masku texely posunutými o (dx, dy) px. Rozdíl barvy cíle a zdroje na prstenci okolí
    proloží rovinou a přičte ho ke zdroji, takže výplň sleduje plynulý přechod jasu látky."""
    vyska, sirka = maska.shape
    dx, dy = posun_px
    vaha = rozmaz(rozsir(maska, okraj), okraj / 2)
    okoli = rozsir(maska, 2 * okraj + prstenec) & ~rozsir(maska, 2 * okraj)
    zasah = vaha > 0
    x0, y0, x1, y1 = _ramecek(zasah | okoli, 0, sirka, vyska)
    if x0 + dx < 0 or y0 + dy < 0 or x1 + dx > sirka or y1 + dy > vyska:
        raise ChybaUprav('Zdroj výplně leží mimo texturu.')
    puvodni = obraz[y0:y1, x0:x1].astype(np.float64)
    zdroj = obraz[y0 + dy:y1 + dy, x0 + dx:x1 + dx].astype(np.float64)
    okoli, zasah, w = okoli[y0:y1, x0:x1], zasah[y0:y1, x0:x1], vaha[y0:y1, x0:x1, None]
    ys, xs = np.nonzero(okoli)
    koef, sx, sy = rovina_rozdilu(puvodni[okoli] - zdroj[okoli], ys.astype(np.float64), xs.astype(np.float64))
    yy, xx = np.mgrid[0:y1 - y0, 0:x1 - x0].astype(np.float64)
    korekce = koef[0] + (xx - sx)[..., None] * koef[1] + (yy - sy)[..., None] * koef[2]
    novy = puvodni * (1 - w) + (zdroj + korekce) * w
    vysledek = obraz.copy()
    vysledek[y0:y1, x0:x1][zasah] = np.clip(np.rint(novy[zasah]), 0, 255).astype(np.uint8)
    return vysledek


def zacel(obraz, maska, iterace=ITERACE_ZACELENI):
    """Vyplní masku harmonickou interpolací z okraje: opakovaně nahradí každý texel masky průměrem
    čtyř sousedů, texely mimo masku zůstanou. Začíná průměrem okolí."""
    vyska, sirka = maska.shape
    pocet = int(maska.sum())
    if pocet > MAX_ZACELENI:
        raise ChybaUprav(f'Zacelení má {pocet} texelů, nejvýš {MAX_ZACELENI}: použij výplň.')
    x0, y0, x1, y1 = _ramecek(maska, 2, sirka, vyska)
    m = maska[y0:y1, x0:x1]
    hodnoty = obraz[y0:y1, x0:x1].astype(np.float64)
    okoli = rozsir(m, 1) & ~m
    hodnoty[m] = hodnoty[okoli].mean(axis=0)
    for _ in range(iterace):
        soucet = (np.roll(hodnoty, 1, 0) + np.roll(hodnoty, -1, 0) + np.roll(hodnoty, 1, 1)
                  + np.roll(hodnoty, -1, 1)) / 4
        hodnoty[m] = soucet[m]
    vysledek = obraz.copy()
    vysledek[y0:y1, x0:x1][m] = np.clip(np.rint(hodnoty[m]), 0, 255).astype(np.uint8)
    return vysledek


def prebarvi(obraz, oblast, podminka, cil, zachovat, okraj=OKRAJ):
    """Přebarví vybrané texely oblasti tak, aby průměr výběru měl barvu cil (Lab)."""
    vyska, sirka = oblast.shape
    vaha_oblasti = rozmaz(oblast, okraj / 2)
    x0, y0, x1, y1 = _ramecek(vaha_oblasti > 0, 0, sirka, vyska)
    vyrez = obraz[y0:y1, x0:x1].astype(np.float64)
    lab = srgb_na_lab(vyrez)
    w = vaha_oblasti[y0:y1, x0:x1] * vaha_podminky(lab, podminka)
    if w.sum() < 1:
        raise ChybaUprav('Podmínce přebarvení neodpovídá žádný texel.')
    jadro = w > 0.5
    prumer = lab[jadro].mean(axis=0) if jadro.any() else (lab * w[..., None]).sum(axis=(0, 1)) / w.sum()
    k = np.array([zachovat[0], zachovat[1], zachovat[1]])
    novy = lab_na_srgb(np.asarray(cil) + (lab - prumer) * k)
    vysledek = obraz.copy()
    smes = vyrez * (1 - w[..., None]) + novy * w[..., None]
    vysledek[y0:y1, x0:x1] = np.clip(np.rint(smes), 0, 255).astype(np.uint8)
    return vysledek


def maska_upravy(uprava, sirka, vyska):
    maska = maska_mnohouhelniku(uprava['mnohouhelniky'], sirka, vyska)
    if uprava.get('vyjimky'):
        maska &= ~maska_mnohouhelniku(uprava['vyjimky'], sirka, vyska)
    return maska


def posun_px(uprava, sirka, vyska):
    du, dv = uprava['posun']
    return int(round(du * sirka)), int(round(-dv * vyska))


def pouzij(obraz, uprava):
    """Provede jednu úpravu na obrázku (vyska, sirka, 3) uint8 a vrátí nový obrázek."""
    vyska, sirka = obraz.shape[:2]
    maska = maska_upravy(uprava, sirka, vyska)
    if uprava['typ'] == 'vypln':
        return vypln(obraz, maska, posun_px(uprava, sirka, vyska))
    if uprava['typ'] == 'zaceleni':
        return zacel(obraz, maska)
    return prebarvi(obraz, maska, uprava['podminka'], hex_na_lab(uprava['cil']), uprava.get('zachovat', [1.0, 0.5]))


def pokryti_upravy(uprava, ostrovy):
    """Pokrytí ostrovy pro každý mnohoúhelník úpravy (u výplně i pro zdroj po posunu)."""
    vyska, sirka = ostrovy.shape
    vysledek = []
    for body in uprava['mnohouhelniky']:
        polozka = {'oblast': round(pokryti(maska_mnohouhelniku([body], sirka, vyska), ostrovy), 4)}
        if uprava['typ'] == 'vypln':
            zdroj = maska_mnohouhelniku([body], sirka, vyska, uprava['posun'])
            polozka['zdroj'] = round(pokryti(zdroj, ostrovy), 4)
        vysledek.append(polozka)
    return vysledek


def chyby_pokryti(uprava, pokryti_mnohouhelniku):
    meze = MIN_POKRYTI_PREBARVENI if uprava['typ'] == 'prebarveni' else MIN_POKRYTI_VYPLNE
    chyby = []
    for i, polozka in enumerate(pokryti_mnohouhelniku):
        for cast, hodnota in polozka.items():
            if hodnota < meze:
                chyby.append(f'{uprava["id"]}: mnohoúhelník {i} ({cast}) leží v ostrovech UV jen z '
                             f'{hodnota:.0%}, potřeba {meze:.0%}')
    return chyby


def vyrez_upravy(uprava):
    """Výřez [u0, v0, u1, v1] pro náhled: zadaný, jinak obal mnohoúhelníků s okrajem."""
    if 'vyrez' in uprava:
        return uprava['vyrez']
    body = np.array([b for m in uprava['mnohouhelniky'] for b in m], dtype=np.float64)
    lo, hi = body.min(axis=0), body.max(axis=0)
    okraj = np.maximum((hi - lo) * 0.3, 0.02)
    lo, hi = np.clip(lo - okraj, 0, 1), np.clip(hi + okraj, 0, 1)
    return [round(float(x), 4) for x in (lo[0], lo[1], hi[0], hi[1])]


def nahled(pred, po, uprava):
    """JPEG s výřezem před (s obrysy oblasti, výjimek a zdroje výplně) a po úpravě."""
    vyska, sirka = pred.shape[:2]
    u0, v0, u1, v1 = vyrez_upravy(uprava)
    x0, x1 = int(math.floor(u0 * sirka)), int(math.ceil(u1 * sirka))
    y0, y1 = int(math.floor((1 - v1) * vyska)), int(math.ceil((1 - v0) * vyska))
    meritko = min(4.0, NAHLED_PUL / (x1 - x0), NAHLED_PUL / (y1 - y0))
    velikost = (max(1, round((x1 - x0) * meritko)), max(1, round((y1 - y0) * meritko)))
    polovina = [Image.fromarray(np.ascontiguousarray(o[y0:y1, x0:x1])).resize(velikost, Image.LANCZOS)
                for o in (pred, po)]
    kresli = ImageDraw.Draw(polovina[0])

    def obrys(mnohouhelniky, barva, posun=(0.0, 0.0)):
        for body in mnohouhelniky:
            pixely = [((x - x0) * meritko, (y - y0) * meritko)
                      for x, y in na_pixely([(u + posun[0], v + posun[1]) for u, v in body], sirka, vyska)]
            kresli.line(pixely + pixely[:1], fill=barva, width=2)

    obrys(uprava['mnohouhelniky'], (255, 40, 40))
    obrys(uprava.get('vyjimky', []), (40, 200, 255))
    if uprava['typ'] == 'vypln':
        obrys(uprava['mnohouhelniky'], (255, 210, 0), uprava['posun'])
    mezera = 8
    vysledek = Image.new('RGB', (2 * velikost[0] + mezera, velikost[1]), (128, 128, 128))
    vysledek.paste(polovina[0], (0, 0))
    vysledek.paste(polovina[1], (velikost[0] + mezera, 0))
    for kvalita in (80, 70, 60, 50):
        buf = io.BytesIO()
        vysledek.save(buf, 'JPEG', quality=kvalita)
        if buf.tell() <= MAX_NAHLED:
            return buf.getvalue()
    raise ChybaUprav(f'Náhled úpravy {uprava["id"]} je větší než {MAX_NAHLED} bajtů.')


def bajty_png(obraz):
    buf = io.BytesIO()
    Image.fromarray(obraz).save(buf, 'PNG', compress_level=6)
    return buf.getvalue()


# --- soubor úprav ------------------------------------------------------------------------------------

def _je_cislo(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def _over_body(body, popis, chyby, min_bodu=1):
    if not isinstance(body, list) or len(body) < min_bodu:
        chyby.append(f'{popis}: čekám seznam aspoň {min_bodu} bodů [u, v]')
        return False
    for b in body:
        if not (isinstance(b, list) and len(b) == 2 and all(_je_cislo(x) and 0 <= x <= 1 for x in b)):
            chyby.append(f'{popis}: bod {b!r} není [u, v] v rozsahu 0–1')
            return False
    return True


def _over_mnohouhelniky(seznam, popis, chyby):
    if not isinstance(seznam, list) or not seznam:
        chyby.append(f'{popis}: čekám neprázdný seznam mnohoúhelníků')
        return
    for i, body in enumerate(seznam):
        _over_body(body, f'{popis}[{i}]', chyby, 3)


def textury_postavy(manifest, klic):
    """Jména barevných textur postavy (bez `_color.tga`) podle manifestu."""
    return {Path(z['cesta']).name[:-len('_color.tga')] for z in manifest['postavy'][klic]['soubory']
            if z['cesta'].endswith('_color.tga')}


def over_upravy(data, manifest):
    """Ověří schéma upravy.json proti manifestu. Vrátí seznam chyb (prázdný = v pořádku)."""
    chyby = []
    if not isinstance(data, dict) or data.get('verze') != VERZE:
        return [f'upravy.json: čekám objekt s "verze": {VERZE}']
    if set(data) != {'verze', 'vynechat', 'textury'}:
        chyby.append(f'upravy.json: neočekávané klíče {sorted(set(data) - {"verze", "vynechat", "textury"})}')
    postavy = manifest['postavy']
    for klic, pravidla in (data.get('vynechat') or {}).items():
        if klic not in postavy:
            chyby.append(f'vynechat: neznámá postava {klic}')
            continue
        if not isinstance(pravidla, list) or not pravidla:
            chyby.append(f'vynechat.{klic}: čekám neprázdný seznam pravidel')
            continue
        for i, p in enumerate(pravidla):
            popis = f'vynechat.{klic}[{i}]'
            if not isinstance(p, dict) or not isinstance(p.get('material'), str) or not p.get('popis'):
                chyby.append(f'{popis}: čekám "material" a "popis"')
                continue
            if set(p) - {'material', 'ostrovy', 'popis'}:
                chyby.append(f'{popis}: neznámé klíče {sorted(set(p) - {"material", "ostrovy", "popis"})}')
            if 'ostrovy' in p:
                _over_body(p['ostrovy'], f'{popis}.ostrovy', chyby)
    for textura, zaznam in (data.get('textury') or {}).items():
        popis = f'textury.{textura}'
        if not isinstance(zaznam, dict) or zaznam.get('postava') not in postavy:
            chyby.append(f'{popis}: čekám "postava" z manifestu')
            continue
        if textura not in textury_postavy(manifest, zaznam['postava']):
            chyby.append(f'{popis}: postava {zaznam["postava"]} takovou barevnou texturu nemá')
        upravy = zaznam.get('upravy')
        if not isinstance(upravy, list) or not upravy:
            chyby.append(f'{popis}: čekám neprázdný seznam "upravy"')
            continue
        idcka = [u.get('id') for u in upravy if isinstance(u, dict)]
        if len(set(idcka)) != len(idcka):
            chyby.append(f'{popis}: id úprav se opakují')
        for i, u in enumerate(upravy):
            p = f'{popis}.upravy[{i}]'
            if not isinstance(u, dict) or not ID.match(str(u.get('id', ''))) or u.get('typ') not in TYPY \
                    or not isinstance(u.get('popis'), str) or not u['popis']:
                chyby.append(f'{p}: čekám "id" (malá písmena, číslice, pomlčky), "typ" {TYPY} a "popis"')
                continue
            povolene = {'id', 'typ', 'popis', 'mnohouhelniky', 'vyrez'} | {
                'vypln': {'posun'}, 'zaceleni': set(),
                'prebarveni': {'vyjimky', 'podminka', 'cil', 'zachovat'}}[u['typ']]
            if set(u) - povolene:
                chyby.append(f'{p}: neznámé klíče {sorted(set(u) - povolene)}')
            _over_mnohouhelniky(u.get('mnohouhelniky'), f'{p}.mnohouhelniky', chyby)
            if 'vyrez' in u:
                v = u['vyrez']
                if not (isinstance(v, list) and len(v) == 4 and all(_je_cislo(x) and 0 <= x <= 1 for x in v)
                        and v[0] < v[2] and v[1] < v[3]):
                    chyby.append(f'{p}.vyrez: čekám [u0, v0, u1, v1] v rozsahu 0–1')
            if u['typ'] == 'vypln':
                posun = u.get('posun')
                if not (isinstance(posun, list) and len(posun) == 2 and all(_je_cislo(x) for x in posun)
                        and any(posun)):
                    chyby.append(f'{p}.posun: čekám nenulový [du, dv]')
                elif isinstance(u.get('mnohouhelniky'), list):
                    for body in u['mnohouhelniky']:
                        if isinstance(body, list) and any(
                                not (0 <= b[0] + posun[0] <= 1 and 0 <= b[1] + posun[1] <= 1)
                                for b in body if isinstance(b, list) and len(b) == 2 and all(map(_je_cislo, b))):
                            chyby.append(f'{p}: zdroj výplně po posunu leží mimo texturu')
                            break
            elif u['typ'] == 'prebarveni':
                if 'vyjimky' in u:
                    _over_mnohouhelniky(u['vyjimky'], f'{p}.vyjimky', chyby)
                if not BARVA.match(str(u.get('cil', ''))):
                    chyby.append(f'{p}.cil: čekám barvu #rrggbb')
                podminka = u.get('podminka')
                if not isinstance(podminka, dict) or set(podminka) - {'L', 'C', 'h'}:
                    chyby.append(f'{p}.podminka: čekám objekt s rozsahy L, C nebo h')
                else:
                    for jmeno, rozsah in podminka.items():
                        if not (isinstance(rozsah, list) and len(rozsah) == 2 and all(map(_je_cislo, rozsah))
                                and (jmeno == 'h' or rozsah[0] < rozsah[1])):
                            chyby.append(f'{p}.podminka.{jmeno}: čekám rozsah [od, do]')
                zachovat = u.get('zachovat', [1.0, 0.5])
                if not (isinstance(zachovat, list) and len(zachovat) == 2
                        and all(_je_cislo(x) and 0 <= x <= 1.5 for x in zachovat)):
                    chyby.append(f'{p}.zachovat: čekám [světlost, barva] v rozsahu 0–1,5')
    return chyby


def nacti_upravy(manifest, cesta=UPRAVY):
    data = json.loads(Path(cesta).read_text(encoding='utf-8'))
    chyby = over_upravy(data, manifest)
    if chyby:
        raise ChybaUprav('Chybný soubor úprav:\n' + '\n'.join(chyby))
    return data


# --- zpracování --------------------------------------------------------------------------------------

def cesta_textury(manifest, zdroje, postava, textura):
    for zaznam in manifest['postavy'][postava]['soubory']:
        if Path(zaznam['cesta']).name == textura + '_color.tga':
            return stahni.cil_souboru(zdroje, zaznam['cesta']), zaznam
    raise ChybaUprav(f'Textura {textura} v manifestu postavy {postava} chybí.')


def uv_textury(z, textura):
    """UV rohů plné sítě H u trojúhelníků materiálů s danou texturou."""
    materialy = [i for i, t in enumerate(z['textury'].tolist()) if t == textura]
    return z['H_uv'][np.isin(z['H_material'], materialy)]


def uprav_texturu(obraz, upravy, uv):
    """Provede úpravy jedné textury. Vrátí (výsledek, [(úprava, před, po, pokrytí, změněno)])."""
    vyska, sirka = obraz.shape[:2]
    ostrovy = maska_ostrovu(uv, sirka, vyska, ROZSIRENI_OSTROVU * sirka // 2048)
    kroky, chyby = [], []
    for uprava in upravy:
        pokryti_mnohouhelniku = pokryti_upravy(uprava, ostrovy)
        chyby += chyby_pokryti(uprava, pokryti_mnohouhelniku)
        po = pouzij(obraz, uprava)
        zmeneno = int(np.any(po != obraz, axis=-1).sum())
        kroky.append((uprava, obraz, po, pokryti_mnohouhelniku, zmeneno))
        obraz = po
    if chyby:
        raise ChybaUprav('Úpravy nesedí na ostrovy UV:\n' + '\n'.join(chyby))
    return obraz, kroky


def zpracuj(cil, nahledy, manifest, jen=None, vypis=print, upravy_cesta=UPRAVY):
    cil, nahledy = Path(cil), Path(nahledy)
    data = nacti_upravy(manifest, upravy_cesta)
    textury = data['textury']
    if jen is not None:
        if jen not in textury:
            raise ChybaUprav(f'Textura {jen} nemá žádné úpravy.')
        textury = {jen: textury[jen]}
    vystup = cil / 'upravene'
    cesta_zpravy = vystup / 'upravy-zprava.json'
    zprava = {'verze': VERZE_ZPRAVY, 'revize': manifest['revize'], 'textury': {}}
    if jen is not None and cesta_zpravy.is_file():
        zprava = json.loads(cesta_zpravy.read_text(encoding='utf-8'))
    for textura, zaznam in sorted(textury.items()):
        postava = zaznam['postava']
        tga, zaznam_souboru = cesta_textury(manifest, cil / 'zdroje', postava, textura)
        stahni.over_soubor(tga, zaznam_souboru)
        bpy = cil / 'mezi' / f'bpy-{postava}.npz'
        if not bpy.is_file():
            raise ChybaUprav(f'Chybí {bpy}: spusť tools/postavy_rb/prevod.py s --bpy-python.')
        z = npz.nacti_npz(bpy)
        uv = uv_textury(z, textura)
        if not len(uv):
            raise ChybaUprav(f'Textura {textura} nemá v síti postavy {postava} žádný trojúhelník.')
        with Image.open(tga) as obr:
            obraz = np.asarray(obr.convert('RGB')).copy()
        vysledek, kroky = uprav_texturu(obraz, zaznam['upravy'], uv)
        png = bajty_png(vysledek)
        npz.zapis_atomicky(vystup / f'{textura}.png', png)
        polozky = []
        for uprava, pred, po, pokryti_mnohouhelniku, zmeneno in kroky:
            jmeno = f'{postava}-{textura}-{uprava["id"]}.jpg'
            npz.zapis_atomicky(nahledy / jmeno, nahled(pred, po, uprava))
            polozky.append({'id': uprava['id'], 'typ': uprava['typ'], 'nahled': jmeno, 'zmeneno_texelu': zmeneno,
                            'pokryti': pokryti_mnohouhelniku})
        zprava['textury'][textura] = {
            'postava': postava, 'zdroj_sha256': zaznam_souboru['sha256'],
            'otisk': npz.otisk_vstupu([tga, upravy_cesta, SKRIPT], textura),
            'png_sha256': hashlib.sha256(png).hexdigest(), 'upravy': polozky}
        vypis(f'{textura} ({postava}): ' + ', '.join(f'{p["id"]} {p["zmeneno_texelu"]} texelů' for p in polozky))
    if jen is None:
        zname = {f'{t}.png' for t in textury} | {cesta_zpravy.name}
        for soubor in sorted(vystup.glob('*')):
            if soubor.name not in zname and soubor.is_file():
                soubor.unlink()
                vypis(f'Odstraněna zastaralá textura {soubor.name}.')
        nahledy_zname = {p['nahled'] for t in zprava['textury'].values() for p in t['upravy']}
        for soubor in sorted(nahledy.glob('*.jpg')):
            if soubor.name not in nahledy_zname:
                soubor.unlink()
                vypis(f'Odstraněn zastaralý náhled {soubor.name}.')
    npz.zapis_atomicky(cesta_zpravy, (json.dumps(zprava, ensure_ascii=False, indent=2, sort_keys=True) + '\n')
                       .encode('utf-8'))
    return zprava


def main(argv=None):
    parser = argparse.ArgumentParser(description='Úpravy textur profesí z Rocketboxu (E145).')
    parser.add_argument('--cil', default=str(CIL))
    parser.add_argument('--nahledy', default=str(NAHLEDY))
    parser.add_argument('--manifest', default=str(stahni.MANIFEST))
    parser.add_argument('--jen', help='jen jedna textura, např. m172_body')
    args = parser.parse_args(argv)
    try:
        zpracuj(args.cil, args.nahledy, stahni.nacti_manifest(Path(args.manifest)), args.jen)
    except (ChybaUprav, stahni.ChybaPodkladu) as chyba:
        print(f'Chyba: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
