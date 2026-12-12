"""Náhledy postav v herním obarvení (E144, krok 5).

Ve hře nese barvu paleta `modelLook` (src/entities/models.js) a atlas jen šedý detail: barvené ostrovy
mají detail normalizovaný na průměr 128, kůže poměr k průměrné barvě kůže × 0,5, oči skutečnou barvu.
Barva = atlas.rgb × vrchol.rgb × 2. Náhledy to napodobí přímo v texturách: každá textura se pro danou
paletu přebarví po barevných skupinách (ostrovy UV) a uloží jako PNG, které vykreslí Blender.

- Šedý detail se bere z textury `_dye` (oblečení a vlasy), jinak z barevné textury (boty).
- Loga MakeHuman (ostrov podle manifestu) se zakryjí barvou okolní látky: tenké tahy se nahradí
  mediánem okolí (jen v ostrově s logem).
- Košile hrdiny (varianta `kosile`) se vyhladí Gaussem do jednolitého tónu.
"""

import hashlib
import io
import math
import re

import numpy as np

from . import kusy as kusy_mh

OSTROV_LOGA = re.compile(r'\(ostrov ([0-9]+)\)')


def lin_z_hex(h):
    c = np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255], dtype=np.float64) / 255.0
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def na_linearni(srgb):
    return np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def na_srgb(lin):
    lin = np.clip(lin, 0.0, 1.0)
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * lin ** (1 / 2.4) - 0.055)


def mapa_skupin(uv_rohy, skupina, vyska, sirka, rozsireni=6):
    """Rastr skupin v textuře (−1 mimo ostrovy) a rastr rozšířený o `rozsireni` pixelů do okolí."""
    T = len(uv_rohy)
    x = (uv_rohy[:, :, 0] % 1.0).reshape(-1) * sirka
    y = (1.0 - uv_rohy[:, :, 1] % 1.0).reshape(-1) * vyska
    troj = np.arange(3 * T).reshape(T, 3)
    pix, _, kt = kusy_mh._vzorky_rastru(x, y, np.zeros_like(x), troj, 0.0, 0.0, 1.0, sirka, vyska)
    mapa = np.full(vyska * sirka, -1, dtype=np.int64)
    mapa[pix] = skupina[kt]
    mapa = mapa.reshape(vyska, sirka)
    sire = mapa.copy()
    for _ in range(rozsireni):
        prazdne = sire < 0
        if not prazdne.any():
            break
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            soused = np.roll(sire, (dy, dx), axis=(0, 1))
            vyber = prazdne & (soused >= 0) & (sire < 0)
            sire[vyber] = soused[vyber]
    return mapa, sire


def jas(rgb):
    return rgb[..., 0] * 0.2126 + rgb[..., 1] * 0.7152 + rgb[..., 2] * 0.0722


def _box(a, r, osa):
    """Klouzavý průměr šířky 2r + 1 podél osy (okraje opakováním krajní hodnoty)."""
    a = np.moveaxis(a, osa, 0)
    p = np.concatenate([np.repeat(a[:1], r + 1, axis=0), a, np.repeat(a[-1:], r, axis=0)])
    c = np.cumsum(p, axis=0)
    return np.moveaxis((c[2 * r + 1:] - c[:-2 * r - 1]) / (2 * r + 1), 0, osa)


def gauss(a, sigma):
    """Přibližné Gaussovo rozmazání třemi průchody klouzavým průměrem v obou osách."""
    r = max(1, int(round(math.sqrt(12 * sigma * sigma / 3 + 1) / 2)))
    for _ in range(3):
        a = _box(_box(a, r, 0), r, 1)
    return a


def rozmaz(obr, maska, sigma):
    """Gaussovo rozmazání jen z pixelů masky (obr × maska / maska)."""
    m = maska.astype(np.float64)
    vaha = gauss(m, sigma)
    if obr.ndim == 2:
        return gauss(obr * m, sigma) / np.maximum(vaha, 1e-6)
    return np.stack([gauss(obr[..., c] * m, sigma) / np.maximum(vaha, 1e-6) for c in range(obr.shape[2])], axis=-1)


def odstran_logo(seda, maska, prah=0.05):
    """Tenké tahy loga v ostrově (maska) nahradí medián okolí; vrací novou šedou."""
    from PIL import Image, ImageFilter
    v, s = seda.shape
    k = 4
    male = Image.fromarray((np.clip(seda, 0, 1) * 255).astype(np.uint8)).resize((s // k, v // k), Image.BOX)
    median = male.filter(ImageFilter.MedianFilter(11)).resize((s, v), Image.BILINEAR)
    median = np.asarray(median, dtype=np.float64) / 255.0
    odchylka = (np.abs(seda - median) > prah) & maska
    # rozšíření o 3 px, ať nezůstanou okraje tahů
    vyber = odchylka.copy()
    for _ in range(3):
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            vyber |= np.roll(odchylka, (dy, dx), axis=(0, 1))
        odchylka = vyber.copy()
    vyber &= maska
    # medián spočítaný jen z pixelů bez loga, ať se tahy nepromítnou do výplně
    cista = rozmaz(seda, maska & ~vyber, 6.0)
    vysledek = seda.copy()
    vysledek[vyber] = cista[vyber]
    return vysledek


def prebarvi_latku(obr, uv_rohy, skupina, barvy, ostrov=None, logo_ostrov=None, vyhladit=(), sigma=24.0):
    """Přebarví texturu oblečení, bot nebo vlasů podle palety skupin.

    obr: RGBA u8 (šedý detail se bere z jasu), barvy: {skupina: lineární RGB}. Detail každé skupiny se
    normalizuje na průměr 0,5 (128) a výsledek je barva × detail × 2 (v lineárních barvách).
    vyhladit: skupiny, jejichž detail se rozmaže Gaussem (proužky košile).
    """
    v, s = obr.shape[:2]
    mapa, sire = mapa_skupin(uv_rohy, skupina, v, s)
    rgba = obr.astype(np.float64) / 255.0
    seda = jas(rgba[..., :3])
    if logo_ostrov is not None and ostrov is not None:
        mapa_ostrovu, _ = mapa_skupin(uv_rohy, ostrov, v, s, 0)
        maska = mapa_ostrovu == logo_ostrov
        seda = odstran_logo(seda, maska)
    alfa = rgba[..., 3]
    vysledek = rgba[..., :3].copy()
    for g, barva in barvy.items():
        maska = mapa == g
        if not maska.any():
            continue
        detail = seda
        if g in vyhladit:
            detail = rozmaz(seda, maska, sigma)
        kryci = maska & (alfa >= 0.5)
        prumer = float(detail[kryci].mean()) if kryci.any() else float(detail[maska].mean())
        oblast = sire == g
        lin = np.asarray(barva)[None, :] * (detail[oblast] / max(prumer, 1e-6))[:, None]
        vysledek[oblast] = na_srgb(lin)
    out = np.concatenate([vysledek, alfa[..., None]], axis=-1)
    return (np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)


def prebarvi_kuzi(obr, uv_rohy, barva):
    """Kůže: poměr texelu k průměrné barvě kůže (v lineárních barvách) × barva palety."""
    v, s = obr.shape[:2]
    mapa, _ = mapa_skupin(uv_rohy, np.zeros(len(uv_rohy), dtype=np.int64), v, s, 0)
    lin = na_linearni(obr[..., :3].astype(np.float64) / 255.0)
    prumer = lin[mapa >= 0].mean(axis=0)
    vysledek = na_srgb(np.asarray(barva)[None, None, :] * lin / np.maximum(prumer, 1e-6))
    out = np.concatenate([vysledek, obr[..., 3:4].astype(np.float64) / 255.0], axis=-1)
    return (np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)


def prebarvi_karty(obr, barva, zesileni_alfy=2.0):
    """Obočí: jas krycích texelů normalizovaný na průměr × barva, alfa zesílená (ve hře se obočí upeče
    do kůže v atlasu; tenké chlupy s alfa testem by v náhledu skoro zmizely)."""
    rgba = obr.astype(np.float64) / 255.0
    rgba[..., 3] = np.minimum(1.0, rgba[..., 3] * zesileni_alfy)
    seda = jas(rgba[..., :3])
    kryci = rgba[..., 3] >= 0.5
    prumer = float(seda[kryci].mean()) if kryci.any() else 0.5
    vysledek = na_srgb(np.asarray(barva)[None, None, :] * (seda / max(prumer, 1e-6))[..., None])
    out = np.concatenate([vysledek, rgba[..., 3:4]], axis=-1)
    return (np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)


def logo_ostrov(polozka):
    """Číslo ostrova s logem z popisu položky („… (ostrov N)“), nebo None."""
    if not polozka.logo:
        return None
    m = OSTROV_LOGA.search(polozka.popis)
    return int(m.group(1)) if m else None


def uloz_png(slozka, jmeno, rgba, zmensit=None):
    """Uloží RGBA jako PNG (volitelně zmenšené na šířku `zmensit`); vrací sha256 bajtů."""
    from PIL import Image
    im = Image.fromarray(rgba, mode='RGBA')
    if zmensit and im.width > zmensit:
        im = im.resize((zmensit, int(round(im.height * zmensit / im.width))), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format='PNG', compress_level=1)
    data = buf.getvalue()
    (slozka / jmeno).write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def otoc(P, uhel):
    c, s = math.cos(math.radians(uhel)), math.sin(math.radians(uhel))
    return np.stack([P[:, 0] * c + P[:, 2] * s, P[:, 1], -P[:, 0] * s + P[:, 2] * c], axis=1)
