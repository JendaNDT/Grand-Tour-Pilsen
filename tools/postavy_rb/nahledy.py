"""Náhledy profesí pro autora (E145, krok 5).

Spouští se z kořene repozitáře po převodu (`prevod.py`), úpravách textur (`upravy.py`) a brašně (`brasna.py`):

    python3 -I tools/postavy_rb/nahledy.py [--bpy-python /cesta/k/pythonu/s/bpy] [--cil docs/E145]

Blender (Cycles, skript náhledů E144 `tools/blender/postavy_mh_urovne.py --nahledy`) vykreslí každou postavu
v řádku: zepředu, z boku a zezadu na L0, potom zepředu L1 a L2. Výsledek `<cil>/nahledy-*.jpg` (nejvýš 1 600 px,
nejvýš 300 kB):

- **profese z Rocketboxu** (policie, dělníci, řidiči MHD) nesou barvu v textuře jako v atlasu profesí:
  upravené textury z `upravy.py`, ostatní původní (ověřené sha256 z manifestu). L2 má barvu ve stěnách
  (průměr textury trojúhelníku), protože ve hře L2 nese barvu ve vrcholech bez textury;
- **pošťák** se skládá z typů MakeHuman E144, oblečení pošťáka a brašny v herním obarvení: palety
  `modelLook(v, false, 'posta')` a podoby `podobaPostaka(v)` vypíše `palety.mjs`. Textury látek se přebarví
  po skupinách jako náhledy chodců E144, L1 má vlasy jednou barvou a L2 je obálka obarvená po skupinách.
  Druhý obrázek ukáže pošťáky všech 12 typů zepředu a ze tří čtvrtin zezadu (strana brašny).
"""

import argparse
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

KOREN = Path(__file__).resolve().parents[2]
# python -I nepřidá složku skriptu do cesty modulů; balíčky leží v tools/.
sys.path.insert(0, str(KOREN / 'tools'))

from PIL import Image  # noqa: E402

from postavy_mh import kusy as kusy_mh  # noqa: E402
from postavy_mh import nahledy as nahledy_mh  # noqa: E402
from postavy_mh import npz  # noqa: E402
from postavy_mh import sestav  # noqa: E402
from postavy_mh import telo as tela_mh  # noqa: E402
from postavy_rb import stahni  # noqa: E402

RB = KOREN / 'data-raw' / 'postavy-rb'
CIL = KOREN / 'docs' / 'E145'
PALETY = KOREN / 'tools' / 'postavy_rb' / 'palety.mjs'

SKUPINY_PROFESI = (
    ('nahledy-policie.jpg', ('policista1', 'policista2', 'policistka')),
    ('nahledy-delnici-1.jpg', ('delnik1', 'delnik2', 'delnik3')),
    ('nahledy-delnici-2.jpg', ('delnik4', 'delnice')),
    ('nahledy-ridici.jpg', ('ridic', 'ridicka')),
)
# Řádek: (úroveň, úhel otočení postavy). 90° natočí postavu čelem k +x (pohled z jejího levého boku).
RADEK = (('L0', 0), ('L0', 90), ('L0', 180), ('L1', 0), ('L2', 0))
ROZESTUP, VYSKA_RADKU, SIRKA_PX = 0.8, 2.05, 1600
POSTA_VARIANTY = (0, 1)  # pošťák M1 a pošťačka Z1 v řádcích
# Pistole v pouzdře nemá staženou texturu (manifest stahuje jen textury těla a hlavy): tmavá šedá.
BARVA_BEZ_TEXTURY = sestav.na_linearni(np.array([0.13, 0.13, 0.14]))
POSTA_TYPY = 12  # varianty 0–11: každý typ jednou (podobaPostaka střídá muže a ženy)


class Textury(sestav.Textury):
    """Textury náhledů: přebarvené MakeHuman (E144) a textury Rocketboxu jako PNG s otisky pro Blender."""

    def rocketbox(self, manifest, postava, textura):
        """PNG textury postavy (upravené z upravy.py, jinak původní), None u nestažené textury (pistole)."""
        jmeno = f'rb-{textura}.png'
        if jmeno not in self.otisky:
            upravena = RB / 'upravene' / f'{textura}.png'
            if upravena.is_file():
                cesta = upravena
            else:
                for zaznam in manifest['postavy'][postava]['soubory']:
                    if Path(zaznam['cesta']).name == f'{textura}_color.tga':
                        cesta = stahni.cil_souboru(RB / 'zdroje', zaznam['cesta'])
                        stahni.over_soubor(cesta, zaznam)
                        break
                else:
                    return None
            with Image.open(cesta) as obr:
                self.zdroje[jmeno] = np.asarray(obr.convert('RGBA'))
            self.uloz(jmeno, self.zdroje[jmeno])
        return jmeno


def barvy_sten(obr, uv_rohy):
    """Lineární barva stěny: průměr textury ve třech rozích a těžišti (jako obálka E144)."""
    body = np.concatenate([uv_rohy, uv_rohy.mean(axis=1, keepdims=True)], axis=1).reshape(-1, 2)
    return sestav.barvy_z_textury(obr, body).reshape(-1, 4, 3).mean(axis=1)


def site_profese(z, uroven, textury, manifest, postava):
    """Sítě postavy z Rocketboxu jedné úrovně (souřadnice hry)."""
    P, troj, uv, mat = (z[f'{uroven}_{k}'] for k in ('polohy', 'troj', 'uv', 'material'))
    jmena = [textury.rocketbox(manifest, postava, str(t)) for t in z['textury'].tolist()]
    site = []
    if uroven == 'L2':
        barvy = np.tile(BARVA_BEZ_TEXTURY, (len(troj), 1))
        for i, jmeno in enumerate(jmena):
            vyber = mat == i
            if jmeno is not None:
                barvy[vyber] = barvy_sten(textury.zdroje[jmeno], uv[vyber])
        return [{'P': P, 'troj': troj, 'barvy': barvy}]
    for i, jmeno in enumerate(jmena):
        vyber = mat == i
        if not vyber.any():
            continue
        if jmeno is None:
            site.append({'P': P, 'troj': troj[vyber], 'barva': BARVA_BEZ_TEXTURY})
        else:
            site.append({'P': P, 'troj': troj[vyber], 'uv': uv[vyber], 'textura': jmeno})
    return site


def bez_dvojic(sit):
    """Rozdělí síť náhledu tak, aby žádná neměla dva trojúhelníky se stejnými vrcholy.

    Zjednodušení Rocketboxu nechá u tenkých dílů (límec, kšilt) dvojice stěn zády k sobě. Ve hře se kreslí
    obě strany, Blender by ale při kontrole sítě (validate) druhou stěnu smazal a počet stěn by nesouhlasil
    s barvami stěn. Druhá stěna dvojice proto jde do vlastní sítě.
    """
    serazene = np.sort(np.asarray(sit['troj']), axis=1)
    _, prvni = np.unique(serazene, axis=0, return_index=True)
    druha = np.ones(len(serazene), dtype=bool)
    druha[prvni] = False
    if not druha.any():
        return [sit]
    vysledek = []
    for vyber in (~druha, druha):
        cast = dict(sit, troj=sit['troj'][vyber])
        for k in ('uv', 'barvy'):
            if sit.get(k) is not None:
                cast[k] = sit[k][vyber]
        vysledek += bez_dvojic(cast)
    return vysledek


def obraz(soubor, radky):
    """Plán obrázku z řádků [[sítě postavy v pořadí sloupců]]: řádky pod sebou po VYSKA_RADKU, sloupce po ROZESTUP.

    Delší strana obrázku má SIRKA_PX pixelů (ortografická kamera, měřítko = delší strana v metrech).
    """
    site = []
    sloupcu = max(len(r) for r in radky)
    for r, radek in enumerate(radky):
        for s, postava in enumerate(radek):
            posun = np.array([(s - (sloupcu - 1) / 2) * ROZESTUP, -r * VYSKA_RADKU, 0.0])
            site += [d for x in postava for d in bez_dvojic(dict(x, P=x['P'] + posun))]
    sirka_m, vyska_m = sloupcu * ROZESTUP + 0.2, len(radky) * VYSKA_RADKU
    meritko = max(sirka_m, vyska_m)
    rozmer = (int(round(sirka_m * SIRKA_PX / meritko)), int(round(vyska_m * SIRKA_PX / meritko)))
    stred = 0.95 - (len(radky) - 1) * VYSKA_RADKU / 2  # postava 0–1,9 m, střed prvního řádku 0,95 m
    return {'soubor': soubor, 'rozmer': rozmer, 'meritko': meritko, 'vyska': stred, 'site': site, 'vzorku': 48}


def otocene(site, uhel):
    return [dict(s, P=nahledy_mh.otoc(s['P'], uhel)) for s in site]


def radek_profese(z, textury, manifest, postava):
    return [otocene(site_profese(z, u, textury, manifest, postava), uhel) for u, uhel in RADEK]


# ------------------------------------------------------------------------------ pošťák ---

def palety_posty():
    vystup = subprocess.run(['node', str(PALETY)], check=True, capture_output=True, text=True, cwd=KOREN)
    return json.loads(vystup.stdout)


class Postak:
    """Vstupy E144 a brašna pro složení pošťáka v herním obarvení."""

    def __init__(self, data, mezi, brasna_mezi, textury):
        manifest, typy, polozky, overene, podklady, tela, topologie = sestav.nacti_vstupy_kusu(data, mezi,
                                                                                               sestav.MANIFEST)
        self.data, self.mezi = Path(data), Path(mezi)
        self.overene, self.podklady, self.tela, self.topologie = overene, podklady, tela, topologie
        self.typy = {t.id: t for t in typy}
        zprava = json.loads((self.mezi / 'kusy-zprava.json').read_text(encoding='utf-8'))
        self.kusy, self.druhy, self.polozky_k = {}, {}, {}
        for jmeno, z in zprava['kusy'].items():
            self.kusy[jmeno] = kusy_mh.kus_z_npz(npz.nacti_npz(self.mezi / f'kus-{jmeno}.npz'))
            self.druhy[jmeno] = z['druh']
            self.polozky_k[jmeno] = polozky[z['polozka']]
        for pohlavi in kusy_mh.POHLAVI:
            jmeno = f'brasna-{pohlavi}'
            self.kusy[jmeno] = kusy_mh.kus_z_npz(npz.nacti_npz(Path(brasna_mezi) / f'kus-{jmeno}.npz'))
            self.druhy[jmeno] = 'doplnek'
        self.tela_npz = npz.nacti_npz(self.mezi / 'tela-topologie.npz')
        self.textury = textury
        self.zdroje = {}

    def zdroj(self, jmeno):
        if jmeno not in self.zdroje:
            self.zdroje[jmeno] = kusy_mh.zdroj_z_npz(npz.nacti_npz(self.mezi / f'zdroj-{jmeno}.npz'))
        return self.zdroje[jmeno]

    def podoba(self, zaznam):
        p = zaznam['podoba']
        return kusy_mh.Podoba(typ=p['typ'], pohlavi=p['pohlavi'], obleceni=p['obleceni'], boty=p['boty'],
                              vlasy=p['vlasy'], oci=p['oci'], doplnek=p['doplnek'])

    def site(self, zaznam, uroven):
        """Sítě pošťáka jedné úrovně v herním obarvení."""
        podoba = self.podoba(zaznam)
        barvy = sestav.barvy_palety(zaznam['look']['palette'])
        klic = f'posta{zaznam["podoba"]["variant"]}'
        typ, telo = self.typy[podoba.typ], self.tela[podoba.typ]
        if uroven == 'L0':
            karty = sestav.karty_obliceje(self.data, self.overene, self.podklady, telo)
            return sestav.site_chodce(podoba, typ, telo, self.topologie, self.tela_npz, self.kusy, self.druhy,
                                      self.polozky_k, self.textury, barvy, klic, karty, self.zdroj)
        topo0 = self.topologie[podoba.pohlavi, 'L0']
        site = []
        if uroven == 'L1':
            topo = self.topologie[podoba.pohlavi, 'L1']
            proxy = sestav.kratke_jmeno(tela_mh.PROXY[podoba.pohlavi]['L1'])
            skryte = kusy_mh.skryte_telo(podoba, 'L1', self.kusy, len(topo.troj))
            uv = self.tela_npz[f'{proxy}_uv'][self.tela_npz[f'{proxy}_troj_uv'].astype(np.int64)]
            kuze = self.textury.kuze(sestav.textura_kuze(typ), klic + '-L1', uv, barvy[kusy_mh.SKUPINA['kuze']])
            site.append({'P': telo.L1, 'troj': topo.troj[~skryte], 'uv': uv[~skryte], 'textura': kuze})
            jmena = kusy_mh.kusy_podoby(podoba)
        else:
            jmena = [f'obalka-{podoba.obleceni}', podoba.vlasy, podoba.doplnek]
        for k in jmena:
            u = self.kusy[k].get(uroven)
            if u is None:
                continue
            P, _ = kusy_mh.umisti(u.vazba, telo.L0, topo0.troj)
            druh = self.druhy[k]
            if uroven == 'L2' or druh in ('doplnek', 'vlasy'):
                # obálka, skořápka vlasů a doplněk nesou barvu skupiny stěny jako ve hře
                site.append({'P': P, 'troj': u.troj, 'barvy': np.array([barvy[int(g)] for g in u.skupina])})
                continue
            troj = u.troj
            if k == podoba.boty:
                troj = troj[~kusy_mh.skryte_boty(podoba, uroven, self.kusy)]
            if druh == 'oci':
                textura = self.textury.karty('eyes_brown.png', 'puvodni')
            else:
                z = self.zdroj(k)
                polozka = self.polozky_k[k]
                textura = self.textury.latka(sestav.textura_dye(polozka), klic, z.uv[z.troj_uv], z.skupina, barvy,
                                             ostrov=z.ostrov, logo=nahledy_mh.logo_ostrov(polozka))
            site.append({'P': P, 'troj': troj, 'uv': u.uv[troj], 'textura': textura})
        return site


# ---------------------------------------------------------------------------- sestavení ---

def sestav_nahledy(cil=CIL, bpy_python=None, data_mh=sestav.KOREN / 'data-raw' / 'postavy-mh' / 'rozbaleno',
                   mezi_mh=sestav.KOREN / 'data-raw' / 'postavy-mh' / 'mezi', vypis=print):
    manifest_rb = stahni.nacti_manifest(stahni.MANIFEST)
    manifest_mh = json.loads(Path(sestav.MANIFEST).read_text(encoding='utf-8'))
    mezi_rb = RB / 'mezi'
    textury = Textury(data_mh, manifest_mh, mezi_rb / 'nahledy-textury', zmensit=1024)
    obrazy = []
    for soubor, postavy in SKUPINY_PROFESI:
        radky = []
        for postava in postavy:
            z = npz.nacti_npz(mezi_rb / f'prevod-{postava}.npz')
            radky.append(radek_profese(z, textury, manifest_rb, postava))
            vypis(f'{soubor}: {postava}')
        obrazy.append(obraz(soubor, radky))
    postak = Postak(data_mh, mezi_mh, mezi_rb, textury)
    palety = palety_posty()['posta']
    radky = []
    for v in POSTA_VARIANTY:
        zaznam = palety[v]
        radky.append([otocene(postak.site(zaznam, u), uhel) for u, uhel in RADEK])
        vypis(f'nahledy-posta.jpg: varianta {v} ({zaznam["podoba"]["typ"]})')
    obrazy.append(obraz('nahledy-posta.jpg', radky))
    typy = [postak.site(palety[v], 'L0') for v in range(POSTA_TYPY)]
    muzi = [s for v, s in zip(range(POSTA_TYPY), typy) if palety[v]['podoba']['pohlavi'] == 'muz']
    zeny = [s for v, s in zip(range(POSTA_TYPY), typy) if palety[v]['podoba']['pohlavi'] == 'zena']
    radky = [[otocene(s, 0) for s in muzi], [otocene(s, 0) for s in zeny],
             [otocene(s, 225) for s in muzi], [otocene(s, 225) for s in zeny]]
    obrazy.append(obraz('nahledy-posta-typy.jpg', radky))
    return sestav.vykresli_plan(mezi_rb, obrazy, textury, cil, bpy_python, 'nahledy-plan.npz', vypis)


def main(argv=None):
    parser = argparse.ArgumentParser(description='Náhledy profesí pro autora (E145, krok 5).')
    parser.add_argument('--cil', type=Path, default=CIL, help='složka pro nahledy-*.jpg')
    parser.add_argument('--bpy-python', help='Python s modulem bpy (jinak tento Python)')
    volby = parser.parse_args(argv)
    try:
        sestav_nahledy(volby.cil, volby.bpy_python)
    except (ValueError, OSError, subprocess.CalledProcessError) as chyba:
        print(f'Chyba: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
