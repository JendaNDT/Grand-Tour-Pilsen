"""Atlas textur realistických postav (E144, krok 6).

Jeden sbalený atlas RGBA šířky 2048 px pro těla, oblečení, boty, vlasy a oči. Spodních aspoň 15 % výšky
2048 zůstává volných (jednobarevná neutrální plocha 128, 128, 128, 255) pro modely Rocketboxu v E145.

Rozvržení (rozvrhni):

- Každá zdrojová textura (varianta) se zmenší na čtverec S × S podle hustoty druhu (HUSTOTA × G).
  G je největší celé číslo, pro které se všechny obdélníky vejdou do výšky VYSKA_OBSAHU.
- Ostrovy UV se ořežou podle svých obalů; ostrovy, jejichž obaly se překrývají (zrcadlené boty) nebo jejichž
  spojení ušetří plochu okrajů (drobné prameny vlasů), se sloučí do jednoho obdélníku. Kůže a oči mají
  jeden obdélník na texturu, aby varianty (mladá a stará kůže, tři barvy duhovky) měly stejný tvar a lišily se
  jen posunem UV.
- Obdélník má kolem obsahu okraj OKRAJ (16 px), sousední obdélníky dělí MEZERA (4 px). Polohy i rozměry jsou
  sudé, takže poloviční atlas má stejné UV a okraj 8 px.
- Obdélníky se balí metodou panoramatu (skyline) zleva nahoru.

Kódování (datová textura, bez převodu barev; barva = atlas.rgb × vrchol.rgb × 2):

- barvené ostrovy (oblečení, boty, vlasy): šedý detail (jas zdroje) normalizovaný v každé barevné skupině
  textury na průměr 128 (texely s alfou ≥ 0,5); oblečení a vlasy z textury `_dye`, boty z barevné;
- kůže: poměr lineární barvy k průměrné barvě kůže × 0,5 (po kanálech), s upečeným obočím a linkou řas
  a s neutrální 128 v oblasti kůže hlavy pod vlasy (maska `kuze_vlasy` všech účesů pohlaví): tam hra kreslí
  barvou vlasů z vrcholu, takže výsledek je přesně barva vlasů z palety;
- průchozí plochy (oči): skutečná lineární barva (vrchol nese 0,5);
- alfa 255 všude kromě vlasů (alfa z textury `_dye`).

Loga a nápisy (obdélníky v manifestu, klíč atlas.loga) se zakryjí výplní z okolní látky: hladká výplň
z okolí a k ní jemná struktura látky posunutá ze sousedství. Proužky košile hrdiny (varianta kosile) se
vyhladí Gaussem jako v náhledech; košile má vlastní kopii ostrovů, chodci v casualsuit05 proužky mají.

UV atlasu: u = x / šířka, v = y / výška, počátek vlevo nahoře (glTF, flipY = false).
"""

import hashlib
import io
import json
import math
from dataclasses import dataclass, field

import numpy as np

from . import kusy as kusy_mh
from . import nahledy as nahledy_mh
from . import telo as tela_mh

DECIMETR = tela_mh.DECIMETR

SIRKA = 2048
MAX_VYSKA = 2048
VOLNO = 0.15
VYSKA_OBSAHU = int(MAX_VYSKA * (1 - VOLNO)) // 2 * 2  # 1740
MEZERA = 4
OKRAJ = 16
NEUTRALNI = (128, 128, 128, 255)
NEUTRALNI_BLOK = 8  # obsah neutrálního obdélníku pro sítě bez textury (obálky, doplňky, skořápky vlasů)
# Hustota druhu jako podíl G (velikost celé zdrojové textury v atlasu). Kůže nese obličej, proto nejvíc.
HUSTOTA = {'kuze': 1.0, 'obleceni': 0.75, 'vlasy': 0.65, 'boty': 0.5, 'oci': 0.3, 'neutralni': 0.0}
KVALITA = 90
MAX_BAJTU = 900_000
MAX_BAJTU_PUL = 300_000
SIGMA_KOSILE = 24.0  # vyhlazení proužků košile hrdiny v pixelech textury _dye 1024 (jako náhledy)
ZESILENI_OBOCI = 3.0  # tenké chlupy obočí po zmenšení skoro zmizí; alfa se zesílí
MIN_POMER_OBOCI = 0.12  # obočí nejtmavší jako 0,12 × průměrná kůže (ne úplně černé)
TEXTURA_OBOCI = 'eyebrows_eyebrow001.png'
TEXTURA_RAS = 'eyelashes_eyelashes01.png'


@dataclass
class Zdroj:
    """Jedna zdrojová textura (varianta) v atlasu."""

    klic: str  # např. 'kuze-muz-young', 'obleceni-casualsuit04', 'oci-hneda', 'kosile-hrdiny'
    soubor: str  # textura ara3d
    druh: str  # 'kuze', 'obleceni', 'boty', 'vlasy', 'oci', 'neutralni'
    uv_rohy: np.ndarray  # (T, 3, 2) UV rohů trojúhelníků zdroje (v nahoru)
    skupina: np.ndarray  # (T,) barevná skupina (normalizace detailu)
    ostrov: np.ndarray  # (T,) ostrov UV
    nativni: int = 1024  # rozměr zdrojové textury
    jeden: bool = False  # celý zdroj jako jeden obdélník (kůže, oči)
    loga: tuple = ()  # obdélníky (x0, y0, x1, y1) jako zlomky textury, y shora
    vyhladit: tuple = ()  # skupiny, jejichž detail se rozmaže (proužky košile hrdiny)
    pecet: dict = field(default_factory=dict)  # kůže: {'karty': [(uv_kuze, troj, uv_karty, textura)], 'vlasy': uv}


@dataclass
class Obdelnik:
    """Obdélník atlasu: výřez zdroje zmenšeného na S × S a jeho poloha v atlasu."""

    zdroj: str
    index: int
    ostrovy: tuple
    S: int
    sx: int  # levý horní roh výřezu v pixelech zdroje S × S (včetně okraje)
    sy: int
    w: int
    h: int
    x: int = 0
    y: int = 0

    def popis(self):
        return {'zdroj': self.zdroj, 'index': self.index, 'ostrovy': list(self.ostrovy), 'S': self.S,
                'sx': self.sx, 'sy': self.sy, 'w': self.w, 'h': self.h, 'x': self.x, 'y': self.y}


def sude_nahoru(x):
    return int(math.ceil(x / 2.0)) * 2


def rozmer_zdroje(zdroj, G):
    """Velikost S zmenšené textury (sudá, nejvýš nativní)."""
    if zdroj.druh == 'neutralni':
        return NEUTRALNI_BLOK
    return min(zdroj.nativni, max(2, sude_nahoru(G * HUSTOTA[zdroj.druh])))


def obal_px(uv, S):
    """Obal UV bodů v pixelech zdroje S × S: (x0, y0, x1, y1), y shora."""
    x = uv[..., 0].reshape(-1) * S
    y = (1.0 - uv[..., 1].reshape(-1)) * S
    return float(x.min()), float(y.min()), float(x.max()), float(y.max())


def plocha_s_okrajem(o):
    return (o[2] - o[0] + 2 * OKRAJ + MEZERA) * (o[3] - o[1] + 2 * OKRAJ + MEZERA)


def spoj_obaly(a, b):
    return min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])


def prekryv(a, b, rezerva=0.0):
    return a[0] - rezerva < b[2] and b[0] - rezerva < a[2] and a[1] - rezerva < b[3] and b[1] - rezerva < a[3]


def skupiny_ostrovu(uv_rohy, ostrov, S, jeden=False):
    """Sloučí ostrovy do obdélníků: [(ostrovy, obal_px)].

    Slučují se dvojice, jejichž společný obal s okrajem a mezerou nezabere víc místa než dva samostatné
    (překryté obaly, zrcadlené boty, drobné prameny vlasů). Ostrovy s překrytými obaly zůstávají samostatné,
    když se to vyplatí: výřez obsahuje i kus cizího ostrova, ten se ale přepíše rozšířením vlastního
    obsahu. Pořadí je deterministické (podle čísla ostrova).
    """
    ostrovy = sorted(int(o) for o in np.unique(ostrov))
    skupiny = [((o,), obal_px(uv_rohy[ostrov == o], S)) for o in ostrovy]
    if jeden:
        obal = skupiny[0][1]
        for _, o in skupiny[1:]:
            obal = spoj_obaly(obal, o)
        return [(tuple(ostrovy), obal)]
    zmena = True
    while zmena:
        zmena = False
        for i in range(len(skupiny)):
            for j in range(i + 1, len(skupiny)):
                a, b = skupiny[i][1], skupiny[j][1]
                spojeny = spoj_obaly(a, b)
                if plocha_s_okrajem(spojeny) <= plocha_s_okrajem(a) + plocha_s_okrajem(b):
                    skupiny[i] = (tuple(sorted(skupiny[i][0] + skupiny[j][0])), spojeny)
                    del skupiny[j]
                    zmena = True
                    break
            if zmena:
                break
    return sorted(skupiny, key=lambda s: s[0])


def obdelniky_zdroje(zdroj, G):
    """Obdélníky jednoho zdroje pro velikost G (bez polohy v atlasu)."""
    S = rozmer_zdroje(zdroj, G)
    if zdroj.druh == 'neutralni':
        w = NEUTRALNI_BLOK + 2 * OKRAJ
        return [Obdelnik(zdroj.klic, 0, (), S, -OKRAJ, -OKRAJ, w, w)]
    vysledek = []
    for i, (ostrovy, (x0, y0, x1, y1)) in enumerate(skupiny_ostrovu(zdroj.uv_rohy, zdroj.ostrov, S, zdroj.jeden)):
        sx = int(math.floor(x0)) - OKRAJ
        sy = int(math.floor(y0)) - OKRAJ
        w = sude_nahoru(int(math.ceil(x1)) + OKRAJ - sx)
        h = sude_nahoru(int(math.ceil(y1)) + OKRAJ - sy)
        vysledek.append(Obdelnik(zdroj.klic, i, ostrovy, S, sx, sy, w, h))
    return vysledek


def zabal(obdelniky, sirka=SIRKA, mezera=MEZERA):
    """Balení metodou panoramatu: vrátí výšku obsahu a nastaví x, y obdélníků (sudé).

    Obdélníky se řadí podle výšky, šířky a klíče sestupně; každý se položí tam, kde bude jeho horní okraj
    nejvýš (při shodě víc vlevo). Mezera se přidá vpravo a dole (obdélník smí končit přesně na šířce)."""
    poradi = sorted(obdelniky, key=lambda o: (-o.h, -o.w, o.zdroj, o.index))
    panorama = [(0, sirka + mezera, 0)]  # (x, šířka, výška)
    for o in poradi:
        w = o.w + mezera
        if w > sirka + mezera:
            raise ValueError(f'Obdélník {o.zdroj}/{o.index} je širší než atlas.')
        nej = None
        for i, (x, _, _) in enumerate(panorama):
            if x + w > sirka + mezera:
                break
            konec, y, j = x + w, 0, i
            while j < len(panorama) and panorama[j][0] < konec:
                y = max(y, panorama[j][2])
                j += 1
            if nej is None or (y, x) < (nej[0], nej[1]):
                nej = (y, x)
        y, x = nej
        o.x, o.y = x, y
        nove = []
        for (sx, sw, sv) in panorama:
            # úseky panoramatu rozdělené obdélníkem [x, x + w)
            if sx + sw <= x or sx >= x + w:
                nove.append((sx, sw, sv))
                continue
            if sx < x:
                nove.append((sx, x - sx, sv))
            if sx + sw > x + w:
                nove.append((x + w, sx + sw - x - w, sv))
        nove.append((x, w, y + o.h + mezera))
        nove.sort()
        sloucene = []
        for usek in nove:
            if sloucene and sloucene[-1][2] == usek[2] and sloucene[-1][0] + sloucene[-1][1] == usek[0]:
                sloucene[-1] = (sloucene[-1][0], sloucene[-1][1] + usek[1], usek[2])
            else:
                sloucene.append(usek)
        panorama = sloucene
    return max((o.y + o.h for o in obdelniky), default=0)


def rozvrhni(zdroje, vyska=VYSKA_OBSAHU, G_min=64, G_max=4096):
    """Největší G, pro které se obdélníky všech zdrojů vejdou do výšky `vyska`: (G, [Obdelnik])."""
    def zkus(G):
        obd = [o for z in zdroje for o in obdelniky_zdroje(z, G)]
        return zabal(obd), obd

    dole, nahore = G_min, G_max
    if zkus(dole)[0] > vyska:
        raise ValueError('Zdroje se do atlasu nevejdou ani v nejmenší hustotě.')
    while nahore - dole > 1:
        stred = (dole + nahore) // 2
        if zkus(stred)[0] <= vyska:
            dole = stred
        else:
            nahore = stred
    return dole, zkus(dole)[1]


def otisk_rozvrzeni(obdelniky, vyska=MAX_VYSKA, sirka=SIRKA):
    text = json.dumps({'sirka': sirka, 'vyska': vyska, 'obdelniky': [o.popis() for o in obdelniky]},
                      sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


# ------------------------------------------------------------------------------ převod UV ---

def obdelnik_ostrova(obdelniky, klic):
    """{ostrov: Obdelnik} pro zdroj `klic`."""
    mapa = {}
    for o in obdelniky:
        if o.zdroj == klic:
            for ostrov in o.ostrovy:
                mapa[ostrov] = o
    return mapa


def do_atlasu(uv, obdelnik, sirka=SIRKA, vyska=MAX_VYSKA, rezerva=OKRAJ // 2):
    """UV zdroje (v nahoru) → UV atlasu (v dolů). Body mimo obsah obdélníku se přitáhnou dovnitř
    (nejvýš do poloviny okraje od kraje obdélníku). Vrací (uv atlasu, počet přitažených bodů)."""
    o = obdelnik
    x = uv[:, 0] * o.S - o.sx
    y = (1.0 - uv[:, 1]) * o.S - o.sy
    xc = np.clip(x, rezerva, o.w - rezerva)
    yc = np.clip(y, rezerva, o.h - rezerva)
    pritazeno = int(((xc != x) | (yc != y)).sum())
    return np.stack([(o.x + xc) / sirka, (o.y + yc) / vyska], axis=1), pritazeno


def uv_podle_ostrovu(uv, troj, ostrov, obdelniky, klic, neutralni):
    """UV vrcholů sítě do atlasu podle ostrova jejich prvního trojúhelníku. Trojúhelníky bez textury
    (ostrov −1) dostanou střed neutrálního obdélníku. Vrací (uv (V, 2), přitažených)."""
    mapa = obdelnik_ostrova(obdelniky, klic)
    ostrov_v = kusy_mh.prvni_ostrov_vrcholu(troj, ostrov, len(uv))
    vysledek = np.tile(stred_obdelniku(neutralni), (len(uv), 1))
    pritazeno = 0
    for o_id in sorted(set(int(x) for x in np.unique(ostrov_v)) - {-1}):
        if o_id not in mapa:
            raise KeyError(f'Ostrov {o_id} zdroje {klic} není v atlasu.')
        vyber = ostrov_v == o_id
        vysledek[vyber], n = do_atlasu(uv[vyber], mapa[o_id])
        pritazeno += n
    return vysledek, pritazeno


def stred_obdelniku(o, sirka=SIRKA, vyska=MAX_VYSKA):
    return np.array([(o.x + o.w / 2) / sirka, (o.y + o.h / 2) / vyska])


def nejblizsi_obdelnik(bod_px, obdelniky):
    """Obdélník zdroje, jehož obsah (bez okraje) je nejblíž bodu v pixelech zdroje."""
    nej, vzd = None, None
    for o in obdelniky:
        x0, y0, x1, y1 = o.sx + OKRAJ, o.sy + OKRAJ, o.sx + o.w - OKRAJ, o.sy + o.h - OKRAJ
        dx = max(x0 - bod_px[0], 0.0, bod_px[0] - x1)
        dy = max(y0 - bod_px[1], 0.0, bod_px[1] - y1)
        d = dx * dx + dy * dy
        if vzd is None or d < vzd:
            nej, vzd = o, d
    return nej


def uv_podle_polohy(uv_rohy, obdelniky, klic):
    """UV rohů trojúhelníků (T, 3, 2) do atlasu podle obdélníku, ve kterém leží těžiště trojúhelníku v UV
    (pevné sítě hrdiny nemají číslo ostrova). Vrací (uv rohů atlasu, přitažených)."""
    vlastni = [o for o in obdelniky if o.zdroj == klic]
    if not vlastni:
        raise KeyError(f'Zdroj {klic} není v atlasu.')
    S = vlastni[0].S
    teziste = uv_rohy.mean(axis=1)
    px = np.stack([teziste[:, 0] * S, (1.0 - teziste[:, 1]) * S], axis=1)
    vysledek = np.zeros_like(uv_rohy)
    pritazeno = 0
    prirazeni = np.array([vlastni.index(nejblizsi_obdelnik(p, vlastni)) for p in px], dtype=np.int64)
    for i, o in enumerate(vlastni):
        vyber = prirazeni == i
        if vyber.any():
            r, n = do_atlasu(uv_rohy[vyber].reshape(-1, 2), o)
            vysledek[vyber] = r.reshape(-1, 3, 2)
            pritazeno += n
    return vysledek, pritazeno


# ------------------------------------------------------------------------------- obrázky ---

def rastr(uv_rohy, hodnota, S, pozadi=-1):
    """Rastr S × S (y shora): v pixelu hodnota trojúhelníku, který ho pokrývá (pozdější přepíše)."""
    T = len(uv_rohy)
    mapa = np.full(S * S, pozadi, dtype=np.int64)
    if not T:
        return mapa.reshape(S, S)
    x = uv_rohy[:, :, 0].reshape(-1) * S
    y = (1.0 - uv_rohy[:, :, 1]).reshape(-1) * S
    troj = np.arange(3 * T).reshape(T, 3)
    pix, _, kt = kusy_mh._vzorky_rastru(x, y, np.zeros_like(x), troj, 0.0, 0.0, 1.0, S, S)
    mapa[pix] = np.asarray(hodnota)[kt]
    return mapa.reshape(S, S)


def rozsir_hodnoty(obr, maska, kol=OKRAJ):
    """Rozšíří hodnoty pixelů masky do okolí o `kol` pixelů (průměr sousedů ve 4 směrech v každém kole).
    Vrací (obr, maska vyplněných)."""
    obr = obr.astype(np.float64).copy()
    maska = maska.copy()
    v, s = maska.shape
    for _ in range(kol):
        if maska.all():
            break
        soucet = np.zeros_like(obr)
        pocet = np.zeros((v, s))
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            ys = slice(max(dy, 0), v + min(dy, 0))
            yd = slice(max(-dy, 0), v + min(-dy, 0))
            xs = slice(max(dx, 0), s + min(dx, 0))
            xd = slice(max(-dx, 0), s + min(-dx, 0))
            m = maska[ys, xs]
            soucet[yd, xd] += obr[ys, xs] * m[..., None]
            pocet[yd, xd] += m
        nove = (~maska) & (pocet > 0)
        obr[nove] = soucet[nove] / pocet[nove][:, None]
        maska = maska | nove
    return obr, maska


def jas_srgb(rgb):
    return nahledy_mh.jas(rgb)


def na_linearni(srgb):
    return nahledy_mh.na_linearni(srgb)


def normalizuj_detail(detail, mapa, alfa, skupiny_textury, cil=128.0, kol=40):
    """Šedý detail (0–1) → hodnoty 0–255 s průměrem `cil` v každé skupině (texely s alfou ≥ 0,5).

    Po ořezu na 255 by průměr klesl, proto se měřítko skupiny hledá půlením intervalu (průměr po ořezu
    s měřítkem roste)."""
    vysledek = np.full(detail.shape, cil)
    for g in skupiny_textury:
        maska = mapa == g
        if not maska.any():
            continue
        kryci = maska & (alfa >= 0.5)
        if not kryci.any():
            kryci = maska
        hodnoty = detail[kryci].astype(np.float64)
        dole = cil / max(float(hodnoty.mean()), 1e-6)
        if hodnoty.max() <= 0 or np.clip(hodnoty * dole, 0, 255).mean() >= cil - 1e-9:
            meritko = dole
        else:
            nahore = 255.0 / max(float(hodnoty[hodnoty > 0].min()), 1e-6)
            for _ in range(kol):
                stred = 0.5 * (dole + nahore)
                if np.clip(hodnoty * stred, 0, 255).mean() < cil:
                    dole = stred
                else:
                    nahore = stred
            meritko = 0.5 * (dole + nahore)
        vysledek[maska] = np.clip(detail[maska] * meritko, 0, 255)
    return vysledek


def energie_hran(seda, maska):
    """Průměrná energie hran (čtverec gradientu) v pixelech masky."""
    gy, gx = np.gradient(seda.astype(np.float64))
    e = gx * gx + gy * gy
    return float(e[maska].mean()) if maska.any() else 0.0


def maska_obdelniku(obd, S, sirka=None):
    """Maska S × S pro obdélník (x0, y0, x1, y1) jako zlomky (y shora)."""
    sirka = sirka or S
    m = np.zeros((S, sirka), dtype=bool)
    x0, y0, x1, y1 = obd
    m[int(math.floor(y0 * S)):int(math.ceil(y1 * S)), int(math.floor(x0 * sirka)):int(math.ceil(x1 * sirka))] = True
    return m


def zakryj_logo(seda, ostrov, logo):
    """Zakryje logo (maska `logo`) v ostrově: hladká výplň z látky okolo a k ní jemná struktura látky
    posunutá ze sousedství (posun o rozměr loga tam, kde je ve stejném ostrově nejvíc látky bez loga)."""
    if not (logo & ostrov).any():
        return seda
    ys, xs = np.nonzero(logo)
    vyska, sirka = ys.max() - ys.min() + 1, xs.max() - xs.min() + 1
    okoli = ostrov & ~logo
    vypln = nahledy_mh.rozmaz(seda, okoli, max(3.0, min(vyska, sirka) / 4.0))
    jemny = seda - nahledy_mh.gauss(seda, 1.5)
    nej, platnost, posunuty = -1, None, None
    for dy, dx in ((0, sirka), (0, -sirka), (vyska, 0), (-vyska, 0), (vyska, sirka), (-vyska, -sirka)):
        p = np.roll(okoli, (dy, dx), axis=(0, 1))
        pokryti = int((p & logo).sum())
        if pokryti > nej:
            nej, platnost, posunuty = pokryti, p, np.roll(jemny, (dy, dx), axis=(0, 1))
    nova = vypln + np.where(platnost, posunuty, 0.0)
    # měkký přechod 3 px na okraji loga
    vaha = logo.astype(np.float64)
    vaha = nahledy_mh.gauss(vaha, 1.5) * logo
    vaha = np.clip(vaha * 2.0, 0.0, 1.0)
    vysledek = seda.copy()
    m = logo & ostrov
    vysledek[m] = seda[m] * (1 - vaha[m]) + nova[m] * vaha[m]
    return vysledek


def zmensi(rgba, S):
    from PIL import Image
    im = Image.fromarray(np.ascontiguousarray(rgba), mode='RGBA')
    if im.size != (S, S):
        im = im.resize((S, S), Image.LANCZOS)
    return np.asarray(im).astype(np.float64) / 255.0


def zakoduj_latku(rgba, zdroj, S, mapa_skupin):
    """Šedý detail barvených ostrovů (0–255) a alfa (vlasy) pro zdroj zmenšený na S × S."""
    alfa = rgba[..., 3]
    seda = jas_srgb(rgba[..., :3])
    for obd in zdroj.loga:
        seda = zakryj_logo(seda, mapa_skupin >= 0, maska_obdelniku(obd, S))
    for g in zdroj.vyhladit:
        maska = mapa_skupin == g
        if maska.any():
            seda = np.where(maska, nahledy_mh.rozmaz(seda, maska, SIGMA_KOSILE * S / 1024.0), seda)
    skupiny = sorted(int(g) for g in np.unique(zdroj.skupina))
    hodnota = normalizuj_detail(seda, mapa_skupin, alfa, skupiny)
    a = alfa * 255.0 if zdroj.druh == 'vlasy' else np.full(alfa.shape, 255.0)
    return np.stack([hodnota, hodnota, hodnota, a], axis=-1)


def zakoduj_kuzi(rgba, mapa, vynechat=None):
    """Poměr lineární barvy k průměru kůže × 0,5, po kanálech; vrací (hodnoty 0–255, průměr).

    Průměr se počítá z texelů obsahu kromě masky `vynechat` (temeno pod vlasy, ve starších texturách tmavé),
    aby viditelná kůže měla v průměru barvu vrcholu."""
    lin = na_linearni(rgba[..., :3])
    maska = mapa >= 0
    if vynechat is not None and (maska & ~vynechat).any():
        maska = maska & ~vynechat
    prumer = lin[maska].mean(axis=0)
    hodnota = np.clip(0.5 * lin / np.maximum(prumer, 1e-6) * 255.0, 0, 255)
    return np.concatenate([hodnota, np.full(hodnota.shape[:2] + (1,), 255.0)], axis=-1), prumer


def zakoduj_oci(rgba):
    lin = na_linearni(rgba[..., :3])
    return np.concatenate([lin * 255.0, np.full(lin.shape[:2] + (1,), 255.0)], axis=-1)


def vrstva_karet(karty, S, nacti, prumer, prevzorkovani=4):
    """Obočí a řasy v prostoru UV kůže: (barva 0–255 ve kódování kůže (S, S, 3), alfa (S, S)).

    karty: [(uv vrcholů na kůži (N, 2), troj (T, 3), uv rohů karty (T, 3, 2), textura)]. Karty se rasterizují
    v prostoru kůže s převzorkováním a zmenší průměrem s alfou (premultiplikace)."""
    R = S * prevzorkovani
    barva = np.zeros((R * R, 3))
    alfa = np.zeros(R * R)
    for uv_kuze, troj, uv_karty, textura in karty:
        obr = nacti(textura).astype(np.float64) / 255.0
        tv, ts = obr.shape[:2]
        x = uv_kuze[:, 0] * R
        y = (1.0 - uv_kuze[:, 1]) * R
        pix, _, kt, l1, l2 = kusy_mh._vzorky_rastru(x, y, np.zeros_like(x), troj, 0.0, 0.0, 1.0, R, R, True)
        l0 = 1.0 - l1 - l2
        u = uv_karty[kt, 0, 0] * l0 + uv_karty[kt, 1, 0] * l1 + uv_karty[kt, 2, 0] * l2
        v = uv_karty[kt, 0, 1] * l0 + uv_karty[kt, 1, 1] * l1 + uv_karty[kt, 2, 1] * l2
        tx = np.clip(np.floor((u % 1.0) * ts).astype(np.int64), 0, ts - 1)
        ty = np.clip(np.floor((1.0 - v % 1.0) * tv).astype(np.int64), 0, tv - 1)
        texel = obr[ty, tx]
        a = np.clip(texel[:, 3] * ZESILENI_OBOCI, 0.0, 1.0)
        lin = na_linearni(texel[:, :3])
        pomer = np.maximum(lin / np.maximum(prumer, 1e-6), MIN_POMER_OBOCI) * 0.5 * 255.0
        # karta přes kartu: "over" (pozdější navrch)
        barva[pix] = barva[pix] * (1 - a[:, None]) + pomer * a[:, None]
        alfa[pix] = alfa[pix] * (1 - a) + a
    barva = barva.reshape(S, prevzorkovani, S, prevzorkovani, 3).mean(axis=(1, 3))
    alfa = alfa.reshape(S, prevzorkovani, S, prevzorkovani).mean(axis=(1, 3))
    return barva / np.maximum(alfa, 1e-6)[..., None], alfa


def vykresli_zdroj(zdroj, obdelniky, nacti):
    """Obsah obdélníků jednoho zdroje: [(Obdelnik, pole (h, w, 4) float 0–255)]."""
    if zdroj.druh == 'neutralni':
        o = obdelniky[0]
        return [(o, np.tile(np.array(NEUTRALNI, dtype=np.float64), (o.h, o.w, 1)))], {}
    S = obdelniky[0].S
    rgba = zmensi(nacti(zdroj.soubor), S)
    mapa = rastr(zdroj.uv_rohy, zdroj.skupina, S)
    info = {}
    if zdroj.druh == 'kuze':
        vlasy = zdroj.pecet.get('vlasy')
        pod = None
        if vlasy is not None and len(vlasy):
            pod = rastr(vlasy, np.ones(len(vlasy), dtype=np.int64), S, 0) > 0
        hodnota, prumer = zakoduj_kuzi(rgba, mapa, pod)
        if pod is not None:
            hodnota[pod] = NEUTRALNI
            info['kuze_vlasy_pixelu'] = int(pod.sum())
        karty = zdroj.pecet.get('karty') or []
        if karty:
            barva, alfa = vrstva_karet(karty, S, nacti, prumer)
            hodnota[..., :3] = hodnota[..., :3] * (1 - alfa[..., None]) + barva * alfa[..., None]
            info['karty_pixelu'] = int((alfa > 0.05).sum())
    elif zdroj.druh == 'oci':
        hodnota = zakoduj_oci(rgba)
    else:
        hodnota = zakoduj_latku(rgba, zdroj, S, mapa)
    # příslušnost pixelů k obdélníkům (podle ostrovů trojúhelníků)
    cislo = np.full(int(zdroj.ostrov.max()) + 1, -1, dtype=np.int64)
    for i, o in enumerate(obdelniky):
        cislo[list(o.ostrovy)] = i
    prislusnost = rastr(zdroj.uv_rohy, cislo[zdroj.ostrov], S)
    vysledek = []
    for i, o in enumerate(obdelniky):
        vyrez = np.zeros((o.h, o.w, 4))
        maska = np.zeros((o.h, o.w), dtype=bool)
        y0, x0 = max(o.sy, 0), max(o.sx, 0)
        y1, x1 = min(o.sy + o.h, S), min(o.sx + o.w, S)
        vyrez[y0 - o.sy:y1 - o.sy, x0 - o.sx:x1 - o.sx] = hodnota[y0:y1, x0:x1]
        maska[y0 - o.sy:y1 - o.sy, x0 - o.sx:x1 - o.sx] = prislusnost[y0:y1, x0:x1] == i
        vyrez, vyplneno = rozsir_hodnoty(vyrez, maska, OKRAJ)
        vyrez[~vyplneno] = NEUTRALNI
        vysledek.append((o, vyrez))
    return vysledek, info


def sloz_atlas(zdroje, obdelniky, nacti, vyska=MAX_VYSKA, sirka=SIRKA):
    """Atlas (vyska, sirka, 4) u8 a informace o zdrojích."""
    atlas = np.tile(np.array(NEUTRALNI, dtype=np.uint8), (vyska, sirka, 1))
    info = {}
    for z in zdroje:
        vlastni = [o for o in obdelniky if o.zdroj == z.klic]
        casti, info[z.klic] = vykresli_zdroj(z, vlastni, nacti)
        for o, obsah in casti:
            atlas[o.y:o.y + o.h, o.x:o.x + o.w] = np.clip(np.round(obsah), 0, 255).astype(np.uint8)
    return atlas, info


def polovicni(atlas):
    """Poloviční atlas (průměr 2 × 2 pixelů, stejné UV)."""
    a = atlas.astype(np.float64)
    v, s = a.shape[:2]
    a = a.reshape(v // 2, 2, s // 2, 2, 4).mean(axis=(1, 3))
    return np.clip(np.round(a), 0, 255).astype(np.uint8)


def webp(atlas, kvalita=KVALITA):
    """Bajty WebP (ztrátové RGB, bezeztrátová alfa, RGB pod průhlednými texely zachované)."""
    from PIL import Image
    buf = io.BytesIO()
    Image.fromarray(np.ascontiguousarray(atlas), mode='RGBA').save(
        buf, format='WEBP', quality=kvalita, method=6, alpha_quality=100, exact=True)
    return buf.getvalue()


def nacti_webp(data):
    from PIL import Image
    with Image.open(io.BytesIO(data)) as im:
        return np.asarray(im.convert('RGBA'))


def nahled_jpeg(atlas, sirka=1600, max_bajtu=300_000):
    """Zmenšený náhled atlasu na šachovnici (průhlednost vlasů je vidět)."""
    from PIL import Image
    v, s = atlas.shape[:2]
    pole = (np.indices((v, s)).sum(axis=0) // 16 % 2 * 40 + 100).astype(np.float64)
    a = atlas[..., 3:4].astype(np.float64) / 255.0
    rgb = atlas[..., :3] * a + pole[..., None] * (1 - a)
    im = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8), mode='RGB')
    im = im.resize((sirka, round(v * sirka / s)), Image.LANCZOS)
    for kvalita in (88, 84, 80, 75, 70, 65, 60):
        buf = io.BytesIO()
        im.save(buf, format='JPEG', quality=kvalita, optimize=True)
        if buf.tell() <= max_bajtu:
            break
    return buf.getvalue()


# ------------------------------------------------------------------------- zdroje z dat ---

def pohlavi_textury(pohlavi):
    return 'male' if pohlavi == 'muz' else 'female'


PROXY_L0 = {'muz': 'male1591', 'zena': 'female1605'}
PROXY_L1 = 'proxy741'


def uv_tela(tela_npz, proxy):
    return tela_npz[f'{proxy}_uv'][tela_npz[f'{proxy}_troj_uv'].astype(np.int64)]


def zdroje_atlasu(data, mezi, manifest, podklady, overene, nacti_npz, nacti_pack, jmeno_kusu, textura_kusu,
                  textura_dye):
    """Seznam zdrojů atlasu z hotových mezivýsledků kroků 3–5 a manifestu (pořadí je pevné)."""
    from . import pack as packy
    polozky = kusy_mh.polozky_z_manifestu(manifest)
    loga = (manifest.get('atlas') or {}).get('loga') or {}
    tela_npz = nacti_npz(mezi / 'tela-topologie.npz')
    zdroje = []
    karty_soubory = (('eyebrows_eyebrow001', TEXTURA_OBOCI), ('eyelashes_eyelashes01', TEXTURA_RAS))
    packy_karet = [(nacti_pack(soubor), textura) for soubor, textura in karty_soubory]
    for pohlavi in kusy_mh.POHLAVI:
        proxy = PROXY_L0[pohlavi]
        uv0 = uv_tela(tela_npz, proxy)
        uv = np.concatenate([uv0, uv_tela(tela_npz, PROXY_L1)])
        # Obočí a řasy: karty napasované na referenční tělo pohlaví v A-póze se promítnou na nejbližší bod
        # proxy L0 a dostanou jeho UV kůže (refs řas míří na pomocné vrcholy hm08 s UV mimo kůži).
        ref = nacti_npz(mezi / f'telo-{kusy_mh.REFERENCE[pohlavi]}.npz')
        troj_tela = tela_npz[f'{proxy}_troj'].astype(np.int64)
        karty = []
        for pack, textura in packy_karet:
            troj, troj_uv = packy.trojuhelniky(pack)
            a = packy.napasuj(pack, ref['hm08_a'] / DECIMETR) * DECIMETR
            t, s_, u_, _ = kusy_mh.nejblizsi_trojuhelniky(a, ref['L0_a'], troj_tela)
            rohy = uv0[t]
            uv_kuze = (1 - s_ - u_)[:, None] * rohy[:, 0] + s_[:, None] * rohy[:, 1] + u_[:, None] * rohy[:, 2]
            karty.append((uv_kuze, troj, pack.uv[troj_uv], textura))
        # kůže hlavy pod vlasy: sjednocení masek kuze_vlasy všech účesů pohlaví (trojúhelníky L0)
        pod_vlasy = np.zeros(len(troj_tela), dtype=bool)
        for p in polozky.values():
            if p.druh == 'vlasy' and pohlavi in p.pohlavi:
                d = nacti_npz(mezi / f'kus-{jmeno_kusu(p, pohlavi)}.npz')
                if 'L0_kuze_vlasy' in d:
                    pod_vlasy |= kusy_mh.z_bitove_masky(d['L0_kuze_vlasy'], int(d['L0_kuze_vlasy_pocet']))
        uv_vlasy = uv0[pod_vlasy]
        for kuze in ('young', 'old'):
            zdroje.append(Zdroj(f'kuze-{pohlavi}-{kuze}', f'skin_{kuze}_caucasian_{pohlavi_textury(pohlavi)}.jpg',
                                'kuze', uv, np.zeros(len(uv), dtype=np.int64), np.zeros(len(uv), dtype=np.int64),
                                nativni=2048, jeden=True, pecet={'karty': karty, 'vlasy': uv_vlasy}))
    for druh in ('obleceni', 'boty', 'vlasy'):
        for p in sorted((p for p in polozky.values() if p.druh == druh), key=lambda p: p.id):
            z = kusy_mh.zdroj_z_npz(nacti_npz(mezi / f'zdroj-{jmeno_kusu(p, p.pohlavi[0])}.npz'))
            soubor = textura_kusu(p) if druh == 'boty' else textura_dye(p)
            zdroje.append(Zdroj(f'{druh}-{p.id}', soubor, druh, z.uv[z.troj_uv], z.skupina, z.ostrov,
                                loga=tuple(tuple(o) for o in loga.get(p.id, ()))))
            if p.id == 'casualsuit05':
                # košile hrdiny (varianta kosile) bez proužků: vlastní kopie ostrovů skupiny tricko
                vyber = z.skupina == kusy_mh.SKUPINA['tricko']
                zdroje.append(Zdroj('kosile-hrdiny', soubor, 'obleceni', z.uv[z.troj_uv][vyber], z.skupina[vyber],
                                    z.ostrov[vyber], vyhladit=(kusy_mh.SKUPINA['tricko'],)))
    oci = polozky['oci']
    z = kusy_mh.zdroj_z_npz(nacti_npz(mezi / f'zdroj-{jmeno_kusu(oci, oci.pohlavi[0])}.npz'))
    for barva, textura in oci.barvy:
        zdroje.append(Zdroj(f'oci-{barva}', textura, 'oci', z.uv[z.troj_uv], z.skupina, z.ostrov, jeden=True))
    zdroje.append(Zdroj('neutralni', '', 'neutralni', np.zeros((0, 3, 2)), np.zeros(0, dtype=np.int64),
                        np.zeros(0, dtype=np.int64)))
    return zdroje


# Varianty se stejným tvarem obdélníku: hra je přepíná posunem UV (výchozí: první v seznamu).
VARIANTY = {'kuze-muz': ('kuze-muz-young', 'kuze-muz-old'), 'kuze-zena': ('kuze-zena-young', 'kuze-zena-old'),
            'oci': ('oci-hneda', 'oci-modra', 'oci-seda')}


def posuny_variant(obdelniky, sirka=SIRKA, vyska=MAX_VYSKA):
    """{varianta: [du, dv]} posun UV proti výchozí variantě (kůže young, oči hnědé)."""
    podle = {o.zdroj: o for o in obdelniky if o.index == 0}
    posuny = {}
    for klice in VARIANTY.values():
        vychozi = podle[klice[0]]
        for k in klice:
            o = podle[k]
            if (o.w, o.h, o.sx, o.sy) != (vychozi.w, vychozi.h, vychozi.sx, vychozi.sy):
                raise ValueError(f'Varianta {k} nemá stejný obdélník jako {klice[0]}.')
            posuny[k] = [(o.x - vychozi.x) / sirka, (o.y - vychozi.y) / vyska]
    return posuny


def loga_v_atlasu(zdroje, obdelniky):
    """Obdélníky log v pixelech atlasu: [{'zdroj', 'x0', 'y0', 'x1', 'y1'}] (pro testy a zprávu)."""
    vysledek = []
    for z in zdroje:
        for (x0, y0, x1, y1) in z.loga:
            vlastni = [o for o in obdelniky if o.zdroj == z.klic]
            S = vlastni[0].S
            stred = ((x0 + x1) / 2 * S, (y0 + y1) / 2 * S)
            o = nejblizsi_obdelnik(stred, vlastni)
            vysledek.append({'zdroj': z.klic, 'x0': int(math.floor(o.x + x0 * S - o.sx)),
                             'y0': int(math.floor(o.y + y0 * S - o.sy)), 'x1': int(math.ceil(o.x + x1 * S - o.sx)),
                             'y1': int(math.ceil(o.y + y1 * S - o.sy))})
    return vysledek


def rozvrzeni_json(G, zdroje, obdelniky, sirka=SIRKA, vyska=MAX_VYSKA):
    """Popis rozvržení pro glb.py a testy (bez obrazových dat)."""
    obsazeno = sum((o.w + MEZERA) * (o.h + MEZERA) for o in obdelniky)
    return {
        'verze': 'atlas-1', 'sirka': sirka, 'vyska': vyska, 'G': G, 'okraj': OKRAJ, 'mezera': MEZERA,
        'vyska_obsahu': max(o.y + o.h for o in obdelniky),
        'volno_podil': round(1 - obsazeno / (sirka * vyska), 4),
        'zdroje': {z.klic: {'soubor': z.soubor, 'druh': z.druh, 'S': rozmer_zdroje(z, G),
                            'skupiny': sorted(int(g) for g in np.unique(z.skupina)) if len(z.skupina) else []}
                   for z in zdroje},
        'obdelniky': [o.popis() for o in obdelniky],
        'otisk': otisk_rozvrzeni(obdelniky, vyska, sirka),
        'posuny': posuny_variant(obdelniky, sirka, vyska),
        'loga': loga_v_atlasu(zdroje, obdelniky),
    }


def obdelniky_z_json(rozvrzeni):
    return [Obdelnik(o['zdroj'], o['index'], tuple(o['ostrovy']), o['S'], o['sx'], o['sy'], o['w'], o['h'], o['x'],
                     o['y']) for o in rozvrzeni['obdelniky']]


def nacti_zdroje(data, mezi, manifest_cesta):
    """Zdroje atlasu z rozbalených dat a mezivýsledků: (zdroje, manifest, nacti), kde nacti(jméno textury)
    vrátí ověřený obrázek RGBA (u8)."""
    from pathlib import Path

    from . import npz
    from . import sestav as sestav_mh
    manifest = tela_mh.nacti_json(manifest_cesta)
    overene = tela_mh.otisky_manifestu(manifest)
    podklady = tela_mh.nacti_podklady(data, overene)
    otisky = sestav_mh.otisky_textur(manifest)
    obrazky = {}

    def nacti(jmeno):
        if jmeno not in obrazky:
            obrazky[jmeno] = sestav_mh.nacti_obrazek(data, jmeno, otisky)
        return obrazky[jmeno]

    def nacti_pack(soubor):
        return kusy_mh.nacti_pack_overeny(Path(data), soubor, overene, {}, len(podklady.sit.v))

    zdroje = zdroje_atlasu(data, Path(mezi), manifest, podklady, overene, npz.nacti_npz, nacti_pack,
                           kusy_mh.jmeno_kusu, sestav_mh.textura_kusu, sestav_mh.textura_dye)
    return zdroje, manifest, nacti


def sestav_atlas(data, mezi, cil, manifest_cesta, vypis=print):
    """Krok 6, první část: atlas.webp, atlas-pul.webp, atlas-rozvrzeni.json a náhled nahledy/atlas.jpg v `cil`.

    Vrací (rozvržení, atlas (2048, 2048, 4) u8)."""
    from pathlib import Path

    from . import npz
    cil = Path(cil)
    zdroje, _, nacti = nacti_zdroje(data, mezi, manifest_cesta)
    G, obdelniky = rozvrhni(zdroje)
    rozvrzeni = rozvrzeni_json(G, zdroje, obdelniky)
    vypis(f'Rozvržení: G = {G}, {len(obdelniky)} obdélníků, obsah do výšky {rozvrzeni["vyska_obsahu"]} px, '
          f'volno {100 * rozvrzeni["volno_podil"]:.1f} %')
    atlas, info = sloz_atlas(zdroje, obdelniky, nacti)
    plny, pul = webp(atlas), webp(polovicni(atlas))
    if len(plny) > MAX_BAJTU or len(pul) > MAX_BAJTU_PUL:
        raise kusy_mh.ChybaKusu(f'Atlas je moc velký: {len(plny)} B (nejvýš {MAX_BAJTU}) a {len(pul)} B '
                                f'(nejvýš {MAX_BAJTU_PUL}).')
    cil.mkdir(parents=True, exist_ok=True)
    npz.zapis_atomicky(cil / 'atlas.webp', plny)
    npz.zapis_atomicky(cil / 'atlas-pul.webp', pul)
    rozvrzeni['soubory'] = {'atlas.webp': {'bajtu': len(plny), 'sha256': hashlib.sha256(plny).hexdigest()},
                            'atlas-pul.webp': {'bajtu': len(pul), 'sha256': hashlib.sha256(pul).hexdigest()}}
    rozvrzeni['info'] = info
    text = json.dumps(rozvrzeni, ensure_ascii=False, indent=1, sort_keys=True) + '\n'
    npz.zapis_atomicky(cil / 'atlas-rozvrzeni.json', text.encode('utf-8'))
    (cil / 'nahledy').mkdir(exist_ok=True)
    npz.zapis_atomicky(cil / 'nahledy' / 'atlas.jpg', nahled_jpeg(atlas))
    vypis(f'Zapsáno do {cil}: atlas.webp ({len(plny)} B), atlas-pul.webp ({len(pul)} B), atlas-rozvrzeni.json, '
          'nahledy/atlas.jpg.')
    return rozvrzeni, atlas
