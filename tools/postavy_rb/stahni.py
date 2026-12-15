"""Stažení a ověření podkladů profesí z Microsoft Rocketbox (E145, krok 1).

Spouští se z kořene repozitáře:

    python3 -I tools/postavy_rb/stahni.py [--manifest tools/postavy-rb.json] [--cil data-raw/postavy-rb]
        [--zdroj SLOŽKA] [--jen policista1]

Postup:
1. Ověří schéma manifestu `tools/postavy-rb.json`: připnutou revizi, bezpečné cesty jen ve složce dané
   postavy, jen hlavní FBX (ne `_facial.fbx`) a barevné textury `*_color.tga` bez pistole, které FBX
   uvádí v seznamu `textury_fbx`, a úplnost (každá barevná textura z FBX kromě pistole je v seznamu).
2. Každý soubor uloží do `<cil>/zdroje/<cesta>`: stáhne ho z `raw.githubusercontent.com` na připnuté
   revizi, nebo s volbou `--zdroj` zkopíruje ze složky se stejnými cestami (například z klonu repozitáře).
   Soubor jde nejdřív do dočasného souboru, ověří se jeho velikost a sha256 a teprve potom se přejmenuje.
   Soubor, který už na místě je se shodnou velikostí a sha256, se znovu nestahuje.
3. Nakonec ověří všechny soubory a v každém FBX porovná jména textur, na které odkazuje, se seznamem
   `textury_fbx` v manifestu. Soubory ve `zdroje/`, které manifest nezná, ohlásí.

FBX se čte jen jako bajty (hledají se v něm jména souborů .tga), nic se z něj nespouští. Skript používá
jen standardní knihovnu a funkce ze stahovače E144.
"""

import argparse
import json
import re
import shutil
import sys
import time
from pathlib import Path
from urllib.request import Request, urlopen

KOREN = Path(__file__).resolve().parents[2]
# python -I nepřidá složku skriptu do cesty modulů; balíčky leží v tools/.
sys.path.insert(0, str(KOREN / 'tools'))

from postavy_mh.stahni import (  # noqa: E402
    USER_AGENT, ChybaPodkladu, NeuplnyObsah, _uloz_overene, bezpecna_cesta, sha256_souboru, ssl_kontext)

MANIFEST = KOREN / 'tools' / 'postavy-rb.json'
CIL = KOREN / 'data-raw' / 'postavy-rb'
REPOZITAR = 'microsoft/Microsoft-Rocketbox'
LICENCE = 'MIT'
MAX_BAJTU = 64 * 1024 * 1024
ROLE = ('policie', 'delnik', 'ridic')
POHLAVI = ('muz', 'zena')
REVIZE = re.compile(r'^[0-9a-f]{40}$')
OTISK = re.compile(r'^[0-9a-f]{64}$')
KLIC = re.compile(r'^[a-z][a-z0-9]*$')
ZAKLAD = re.compile(r'^[A-Z][A-Za-z]+_(Male|Female)_[0-9]{2}$')
TEXTURA = re.compile(r'^[a-z][0-9]{3}_[a-z]+_(color|normal|specular)\.tga$')
TGA_V_FBX = re.compile(rb'([A-Za-z0-9_]+\.tga)')


def adresa(revize):
    return f'https://raw.githubusercontent.com/{REPOZITAR}/{revize}/'


def _je_cele_kladne(hodnota):
    return isinstance(hodnota, int) and not isinstance(hodnota, bool) and hodnota > 0


def _over_zaznam(zaznam, popis, chyby):
    if not isinstance(zaznam, dict) or set(zaznam) != {'cesta', 'bajty', 'sha256'}:
        chyby.append(f'{popis}: záznam musí mít právě klíče cesta, bajty a sha256.')
        return None
    try:
        bezpecna_cesta(zaznam['cesta'])
    except ChybaPodkladu as chyba:
        chyby.append(f'{popis}: {chyba}')
        return None
    if not _je_cele_kladne(zaznam['bajty']) or zaznam['bajty'] > MAX_BAJTU:
        chyby.append(f'{popis}: velikost musí být kladné celé číslo nejvýš {MAX_BAJTU} B.')
    if not isinstance(zaznam['sha256'], str) or not OTISK.match(zaznam['sha256']):
        chyby.append(f'{popis}: sha256 musí mít 64 malých šestnáctkových znaků.')
    return zaznam['cesta']


def chtene_textury(textury_fbx):
    """Barevné textury, které se stahují: *_color.tga z FBX kromě pistole."""
    return sorted(t for t in textury_fbx if t.endswith('_color.tga') and '_pistol_' not in t)


def over_manifest(manifest):
    """Vrátí seznam chyb ve schématu manifestu; prázdný seznam znamená v pořádku."""
    chyby = []
    if not isinstance(manifest, dict):
        return ['Manifest musí být objekt JSON.']
    klice = {'repozitar', 'revize', 'adresa', 'licence', 'licence_soubor', 'poznamka', 'postavy'}
    if set(manifest) != klice:
        chyby.append(f'Manifest musí mít právě klíče {sorted(klice)}.')
        return chyby
    if manifest['repozitar'] != REPOZITAR:
        chyby.append(f'Repozitář musí být {REPOZITAR}.')
    revize = manifest['revize']
    if not isinstance(revize, str) or not REVIZE.match(revize):
        chyby.append('Revize musí být celý otisk commitu (40 malých šestnáctkových znaků).')
    elif manifest['adresa'] != adresa(revize):
        chyby.append(f'Adresa musí být {adresa(revize)} (raw.githubusercontent.com na připnuté revizi).')
    if manifest['licence'] != LICENCE:
        chyby.append(f'Licence musí být {LICENCE}.')
    licence = manifest['licence_soubor']
    if _over_zaznam(licence, 'licence_soubor', chyby) not in (None, 'LICENSE.md'):
        chyby.append('licence_soubor musí být LICENSE.md z kořene repozitáře.')
    postavy = manifest['postavy']
    if not isinstance(postavy, dict) or not postavy:
        chyby.append('Postavy musí být neprázdný objekt.')
        return chyby
    videne = set()
    for klic, postava in sorted(postavy.items()):
        popis = f'Postava {klic}'
        if not KLIC.match(klic):
            chyby.append(f'{popis}: klíč smí mít jen malá písmena a číslice.')
        if not isinstance(postava, dict) or set(postava) != {'zaklad', 'role', 'pohlavi', 'textury_fbx', 'soubory'}:
            chyby.append(f'{popis}: musí mít právě klíče zaklad, role, pohlavi, textury_fbx a soubory.')
            continue
        zaklad = postava['zaklad']
        if not isinstance(zaklad, str) or not ZAKLAD.match(zaklad):
            chyby.append(f'{popis}: základ {zaklad!r} není jméno postavy Rocketboxu.')
            continue
        if postava['role'] not in ROLE:
            chyby.append(f'{popis}: role musí být jedna z {ROLE}.')
        if postava['pohlavi'] not in POHLAVI:
            chyby.append(f'{popis}: pohlaví musí být jedno z {POHLAVI}.')
        textury = postava['textury_fbx']
        if (not isinstance(textury, list) or not textury or textury != sorted(set(textury))
                or not all(isinstance(t, str) and TEXTURA.match(t) for t in textury)):
            chyby.append(f'{popis}: textury_fbx musí být seřazený seznam jmen textur bez opakování.')
            continue
        slozka = f'Assets/Avatars/Professions/{zaklad}/'
        cesty = []
        soubory = postava['soubory']
        if not isinstance(soubory, list) or not soubory:
            chyby.append(f'{popis}: soubory musí být neprázdný seznam.')
            continue
        for i, zaznam in enumerate(soubory):
            cesta = _over_zaznam(zaznam, f'{popis}, soubor {i}', chyby)
            if cesta is None:
                continue
            if cesta in videne:
                chyby.append(f'{popis}: soubor {cesta} je v manifestu dvakrát.')
            videne.add(cesta)
            cesty.append(cesta)
        if not cesty:
            continue
        fbx = f'{slozka}Export/{zaklad}.fbx'
        if cesty[0] != fbx:
            chyby.append(f'{popis}: první soubor musí být hlavní FBX {fbx}.')
        for cesta in cesty[1:]:
            jmeno = cesta.rsplit('/', 1)[-1]
            if cesta != f'{slozka}Textures/{jmeno}':
                chyby.append(f'{popis}: soubor {cesta} neleží ve složce Textures postavy {zaklad}.')
            elif jmeno not in chtene_textury(textury):
                chyby.append(f'{popis}: {jmeno} není barevná textura z FBX (normály, lesk a pistole se nestahují).')
        chybi = sorted(set(chtene_textury(textury)) - {c.rsplit('/', 1)[-1] for c in cesty[1:]})
        if chybi:
            chyby.append(f'{popis}: chybí barevné textury z FBX: {", ".join(chybi)}.')
    return chyby


def nacti_manifest(cesta=MANIFEST):
    try:
        with open(cesta, encoding='utf-8') as soubor:
            manifest = json.load(soubor)
    except (OSError, ValueError) as chyba:
        raise ChybaPodkladu(f'Manifest {cesta} nejde načíst: {chyba}') from chyba
    chyby = over_manifest(manifest)
    if chyby:
        raise ChybaPodkladu('Manifest není v pořádku:\n  ' + '\n  '.join(chyby))
    return manifest


def zaznamy(manifest, jen=None):
    """Dvojice (popis, záznam) všech souborů k zajištění: licence a soubory vybraných postav."""
    if jen is not None and jen not in manifest['postavy']:
        raise ChybaPodkladu(f'Postava {jen} v manifestu není.')
    vysledek = [('licence', manifest['licence_soubor'])]
    for klic, postava in sorted(manifest['postavy'].items()):
        if jen is None or klic == jen:
            vysledek += [(klic, zaznam) for zaznam in postava['soubory']]
    return vysledek


def cil_souboru(zdroje, cesta):
    return Path(zdroje).joinpath(*bezpecna_cesta(cesta).parts)


def over_soubor(cesta, zaznam):
    """Ověří velikost a sha256 souboru. Při neshodě vyvolá ChybaPodkladu."""
    cesta = Path(cesta)
    if not cesta.is_file():
        raise ChybaPodkladu(f'Soubor {zaznam["cesta"]} chybí.')
    if cesta.stat().st_size != zaznam['bajty']:
        raise ChybaPodkladu(
            f'Soubor {zaznam["cesta"]} má {cesta.stat().st_size} B, manifest čeká {zaznam["bajty"]} B.')
    skutecny = sha256_souboru(cesta)
    if skutecny != zaznam['sha256']:
        raise ChybaPodkladu(f'Soubor {zaznam["cesta"]} má sha256 {skutecny}, manifest čeká {zaznam["sha256"]}.')


def _je_hotovy(cesta, zaznam):
    return cesta.is_file() and cesta.stat().st_size == zaznam['bajty'] and sha256_souboru(cesta) == zaznam['sha256']


def stahni_soubor(url, cil, zaznam, otevri=urlopen, pokusy=3, cekej=time.sleep):
    """Stáhne soubor přes HTTPS a uloží ho do cil až po ověření velikosti a sha256."""
    if not url.startswith('https://raw.githubusercontent.com/'):
        raise ChybaPodkladu(f'Adresa {url} nevede na raw.githubusercontent.com přes https.')
    pozadavek = Request(url, headers={'User-Agent': USER_AGENT})
    kontext = ssl_kontext()
    posledni = None
    for pokus in range(pokusy):
        try:
            with otevri(pozadavek, timeout=120, context=kontext) as odpoved:
                _uloz_overene(odpoved, cil, zaznam['bajty'], zaznam['sha256'], f'Stažený soubor {zaznam["cesta"]}')
            return
        # Výpadek sítě, chyba HTTP nebo TLS a zkrácená odpověď se zkusí znovu, jiný otisk ne.
        except (OSError, NeuplnyObsah) as chyba:
            posledni = chyba
            if pokus + 1 < pokusy:
                cekej(2 ** pokus)
    raise ChybaPodkladu(f'Soubor {url} se nepodařilo stáhnout: {posledni}')


def zajisti(manifest, zdroje, zdroj=None, jen=None, otevri=urlopen, vypis=print):
    """Zajistí ověřené soubory ve složce zdroje (z dřívějška, kopií ze složky zdroj nebo stažením)."""
    zdroje = Path(zdroje)
    for popis, zaznam in zaznamy(manifest, jen):
        cil = cil_souboru(zdroje, zaznam['cesta'])
        if _je_hotovy(cil, zaznam):
            continue
        if zdroj is not None:
            mistni = cil_souboru(zdroj, zaznam['cesta'])
            over_soubor(mistni, zaznam)
            with open(mistni, 'rb') as proud:
                _uloz_overene(proud, cil, zaznam['bajty'], zaznam['sha256'], f'Kopie souboru {zaznam["cesta"]}')
            vypis(f'{popis}: zkopírován ověřený {zaznam["cesta"]}.')
        else:
            vypis(f'{popis}: stahuji {zaznam["cesta"]} ({zaznam["bajty"]} B)…')
            stahni_soubor(manifest['adresa'] + zaznam['cesta'], cil, zaznam, otevri=otevri)
    for _, zaznam in zaznamy(manifest, jen):
        over_soubor(cil_souboru(zdroje, zaznam['cesta']), zaznam)


def textury_ve_fbx(data):
    """Jména souborů .tga, na které FBX odkazuje (bez cesty), seřazená a bez opakování."""
    return sorted({jmeno.decode('ascii') for jmeno in TGA_V_FBX.findall(data)})


def over_odkazy_fbx(manifest, zdroje, jen=None):
    """Porovná textury, na které odkazují stažené FBX, se seznamem textury_fbx v manifestu."""
    for klic, postava in sorted(manifest['postavy'].items()):
        if jen is not None and klic != jen:
            continue
        fbx = cil_souboru(zdroje, postava['soubory'][0]['cesta'])
        odkazy = textury_ve_fbx(fbx.read_bytes())
        if odkazy != postava['textury_fbx']:
            raise ChybaPodkladu(f'Postava {klic}: FBX odkazuje na {odkazy}, manifest uvádí {postava["textury_fbx"]}.')


def soubory_mimo_seznam(manifest, zdroje):
    """Relativní cesty souborů ve složce zdroje, které manifest nezná."""
    zdroje = Path(zdroje)
    if not zdroje.is_dir():
        return []
    zname = {zaznam['cesta'] for _, zaznam in zaznamy(manifest)}
    return sorted(p.relative_to(zdroje).as_posix() for p in zdroje.rglob('*')
                  if p.is_file() and not p.name.endswith('.part') and p.relative_to(zdroje).as_posix() not in zname)


def zpracuj(manifest, cil, zdroj=None, jen=None, otevri=urlopen, vypis=print):
    zdroje = Path(cil) / 'zdroje'
    zajisti(manifest, zdroje, zdroj=zdroj, jen=jen, otevri=otevri, vypis=vypis)
    over_odkazy_fbx(manifest, zdroje, jen=jen)
    for cesta in soubory_mimo_seznam(manifest, zdroje):
        vypis(f'Upozornění: {cesta} není v manifestu a nepoužije se.')
    pocet = len(zaznamy(manifest, jen))
    vypis(f'Ověřeno {pocet} souborů revize {manifest["revize"][:7]} v {zdroje}.')


def main(argv=None):
    parser = argparse.ArgumentParser(description='Stažení a ověření podkladů profesí z Rocketboxu (E145).')
    parser.add_argument('--manifest', type=Path, default=MANIFEST)
    parser.add_argument('--cil', type=Path, default=CIL)
    parser.add_argument('--zdroj', type=Path, help='složka se stejnými cestami jako repozitář (místo stahování)')
    parser.add_argument('--jen', help='jen jedna postava podle klíče v manifestu')
    args = parser.parse_args(argv)
    try:
        zpracuj(nacti_manifest(args.manifest), args.cil, zdroj=args.zdroj, jen=args.jen)
    except ChybaPodkladu as chyba:
        print(f'Chyba: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
