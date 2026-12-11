"""Stažení a bezpečné rozbalení podkladů postav MakeHuman (E144).

Spouští se z kořene repozitáře:

    python3 -I tools/postavy_mh/stahni.py [--manifest tools/postavy-mh.json] [--cil data-raw/postavy-mh]
        [--archiv anny=CESTA] [--archiv ara3d=CESTA] [--jen anny]

Postup:
1. Ověří schéma manifestu `tools/postavy-mh.json`.
2. Archivy stáhne do `<cil>/zdroje/`, s volbou `--archiv` zkopíruje místní kopii. Soubor, který tam už je
   se shodnou velikostí a sha256, se znovu nestahuje.
3. Velikost a sha256 všech archivů ověří dřív, než z kteréhokoli z nich něco rozbalí. Při neshodě skončí
   chybou a nic nerozbalí.
4. U každého archivu zkontroluje všechny položky, i ty mimo seznam: bezpečné jméno (žádná absolutní
   cesta ani „..“), obyčejný soubor (ne složka, odkaz, zařízení, fifo ani šifrovaná položka), jediný
   výskyt a nejvýš 64 MB. Jediná vadná položka zastaví celý archiv dřív, než se cokoli zapíše.
5. Teprve potom rozbalí jen soubory ze seznamu do `<cil>/rozbaleno/<archiv>/<cesta>`, po jednom.
   Každý jde nejdřív do dočasného souboru, ověří se jeho sha256 a teprve potom se přejmenuje na své
   místo. Soubory, které ve složce archivu jsou a v seznamu ne, ohlásí.

Obsah položek mimo seznam se nečte. Data se jen čtou jako soubory. Skript používá jen standardní
knihovnu, protože `python3 -I` nepřidává jeho složku do cesty modulů.
"""

import argparse
import hashlib
import http.client
import json
import os
import re
import ssl
import stat
import sys
import tarfile
import tempfile
import time
import zipfile
import zlib
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

KOREN = Path(__file__).resolve().parents[2]
MANIFEST = KOREN / 'tools' / 'postavy-mh.json'
CIL = KOREN / 'data-raw' / 'postavy-mh'
MAX_BAJTU = 64 * 1024 * 1024
BLOK = 1 << 20
LICENCE = 'CC0-1.0'
USER_AGENT = 'stahovani-podkladu/1.0 (Python urllib)'
JMENO_ARCHIVU = re.compile(r'^[a-z0-9][a-z0-9_-]*$')
OTISK = re.compile(r'^[0-9a-f]{64}$')


class ChybaPodkladu(Exception):
    """Chyba, kterou skript ohlásí česky a skončí nenulovým kódem."""


class NeuplnyObsah(ChybaPodkladu):
    """Proud skončil dřív, než přišlo tolik bajtů, kolik čeká manifest (například přerušené stažení)."""


def sha256_souboru(cesta):
    otisk = hashlib.sha256()
    with open(cesta, 'rb') as soubor:
        for blok in iter(lambda: soubor.read(BLOK), b''):
            otisk.update(blok)
    return otisk.hexdigest()


def bezpecna_cesta(cesta):
    """Ověří relativní cestu uvnitř archivu a vrátí ji jako PurePosixPath.

    Odmítne prázdnou cestu, absolutní cestu (i s písmenem disku), části „..“, „.“ a prázdné části,
    zpětná lomítka, dvojtečky a řídicí znaky.
    """
    if not isinstance(cesta, str) or not cesta:
        raise ChybaPodkladu('Prázdná cesta v seznamu souborů.')
    if any(ord(znak) < 32 or ord(znak) == 127 for znak in cesta):
        raise ChybaPodkladu(f'Cesta {cesta!r} obsahuje řídicí znak.')
    if cesta.startswith('/') or '\\' in cesta or ':' in cesta:
        raise ChybaPodkladu(f'Cesta „{cesta}“ je absolutní nebo obsahuje zpětné lomítko či dvojtečku.')
    casti = cesta.split('/')
    if any(cast in ('', '.', '..') for cast in casti):
        raise ChybaPodkladu(f'Cesta „{cesta}“ obsahuje „..“, „.“ nebo prázdnou část.')
    return PurePosixPath(*casti)


def jmeno_archivu(popis):
    """Jméno souboru archivu v `zdroje/` podle poslední části adresy."""
    jmeno = PurePosixPath(urlsplit(popis['url']).path).name
    bezpecna_cesta(jmeno)
    return jmeno


def _je_cele_kladne(hodnota):
    return isinstance(hodnota, int) and not isinstance(hodnota, bool) and hodnota > 0


def over_manifest(manifest):
    """Vrátí seznam chyb ve schématu manifestu; prázdný seznam znamená v pořádku.

    Kontroluje jen klíče, které čte tento skript. Další klíče (typy, položky, podoby…) jsou dovolené.
    """
    if not isinstance(manifest, dict):
        return ['Manifest není objekt JSON.']
    chyby = []
    archivy = manifest.get('archivy')
    if not isinstance(archivy, dict) or not archivy:
        chyby.append('Chybí neprázdný objekt „archivy“.')
        archivy = {}
    doklady = []
    for jmeno, popis in sorted(archivy.items()):
        kde = f'Archiv {jmeno}'
        if not JMENO_ARCHIVU.match(jmeno):
            chyby.append(f'{kde}: jméno smí mít jen malá písmena, číslice, „-“ a „_“.')
        if not isinstance(popis, dict):
            chyby.append(f'{kde}: popis není objekt.')
            continue
        url = popis.get('url')
        adresa = urlsplit(url) if isinstance(url, str) else None
        if adresa is None or adresa.scheme != 'https' or not adresa.netloc:
            chyby.append(f'{kde}: adresa musí začínat https://.')
        else:
            try:
                jmeno_archivu(popis)
            except ChybaPodkladu:
                chyby.append(f'{kde}: z adresy nejde určit bezpečné jméno souboru.')
        if not _je_cele_kladne(popis.get('bytes')):
            chyby.append(f'{kde}: „bytes“ musí být kladné celé číslo.')
        if not isinstance(popis.get('sha256'), str) or not OTISK.match(popis['sha256']):
            chyby.append(f'{kde}: „sha256“ musí mít 64 malých šestnáctkových číslic.')
        if popis.get('licence') != LICENCE:
            chyby.append(f'{kde}: licence musí být {LICENCE}.')
        doklad = popis.get('doklad')
        if not isinstance(doklad, list) or not doklad:
            chyby.append(f'{kde}: chybí doklad licence (seznam souborů s citací).')
            doklad = []
        for zaznam in doklad:
            if (not isinstance(zaznam, dict) or not isinstance(zaznam.get('soubor'), str)
                    or not isinstance(zaznam.get('citace'), str) or not zaznam['citace'].strip()):
                chyby.append(f'{kde}: každý doklad potřebuje „soubor“ a neprázdnou „citace“.')
            else:
                doklady.append((jmeno, zaznam['soubor']))

    soubory = manifest.get('soubory')
    if not isinstance(soubory, list) or not soubory:
        chyby.append('Chybí neprázdný seznam „soubory“.')
        soubory = []
    klice = []
    for poradi, polozka in enumerate(soubory):
        kde = f'Soubor č. {poradi + 1}'
        if not isinstance(polozka, dict):
            chyby.append(f'{kde}: položka není objekt.')
            continue
        if polozka.get('archiv') not in archivy:
            chyby.append(f'{kde}: neznámý archiv {polozka.get("archiv")!r}.')
        try:
            bezpecna_cesta(polozka.get('cesta'))
        except ChybaPodkladu as chyba:
            chyby.append(f'{kde}: {chyba}')
            continue
        if not _je_cele_kladne(polozka.get('bytes')) or polozka['bytes'] > MAX_BAJTU:
            chyby.append(f'{kde} ({polozka["cesta"]}): „bytes“ musí být mezi 1 a {MAX_BAJTU}.')
        if not isinstance(polozka.get('sha256'), str) or not OTISK.match(polozka['sha256']):
            chyby.append(f'{kde} ({polozka["cesta"]}): „sha256“ musí mít 64 malých šestnáctkových číslic.')
        klice.append((str(polozka.get('archiv')), polozka['cesta']))
    if klice != sorted(klice):
        chyby.append('Seznam „soubory“ není seřazený podle archivu a cesty.')
    if len(set(klice)) != len(klice):
        chyby.append('Seznam „soubory“ obsahuje některý soubor dvakrát.')
    # Soubor nesmí ležet tam, kde jiný soubor potřebuje složku.
    slozky = {(archiv, str(rodic)) for archiv, cesta in klice for rodic in PurePosixPath(cesta).parents}
    for archiv, cesta in klice:
        if (archiv, cesta) in slozky:
            chyby.append(f'Soubor {archiv}/{cesta} koliduje se složkou jiného souboru.')
    for jmeno in sorted(archivy):
        if not any(archiv == jmeno for archiv, _ in klice):
            chyby.append(f'Archiv {jmeno} nemá v seznamu žádný soubor.')
    for jmeno, soubor in doklady:
        if (jmeno, soubor) not in klice:
            chyby.append(f'Archiv {jmeno}: doklad {soubor} není v seznamu souborů.')

    verze = manifest.get('verze')
    if not isinstance(verze, dict) or not isinstance(verze.get('blender'), str):
        chyby.append('Chybí objekt „verze“ s verzí Blenderu.')
    return chyby


def nacti_manifest(cesta):
    try:
        with open(cesta, encoding='utf-8') as soubor:
            manifest = json.load(soubor)
    except (OSError, ValueError) as chyba:
        raise ChybaPodkladu(f'Manifest {cesta} nejde načíst: {chyba}') from chyba
    chyby = over_manifest(manifest)
    if chyby:
        raise ChybaPodkladu('Manifest není v pořádku:\n  ' + '\n  '.join(chyby))
    return manifest


def over_archiv(cesta, bajty, otisk):
    """Ověří velikost a sha256 archivu. Při neshodě vyvolá ChybaPodkladu."""
    cesta = Path(cesta)
    if not cesta.is_file():
        raise ChybaPodkladu(f'Archiv {cesta} neexistuje.')
    velikost = cesta.stat().st_size
    if velikost != bajty:
        raise ChybaPodkladu(f'Archiv {cesta.name} má {velikost} B, manifest čeká {bajty} B. Nic se nerozbalí.')
    skutecny = sha256_souboru(cesta)
    if skutecny != otisk:
        raise ChybaPodkladu(
            f'Archiv {cesta.name} má otisk sha256 {skutecny}, manifest čeká {otisk}. Nic se nerozbalí.')


def _uloz_overene(proud, cil, bajty, otisk, popis):
    """Zapíše proud do dočasného souboru vedle cíle, ověří velikost a sha256 a teprve pak ho přejmenuje."""
    cil = Path(cil)
    cil.parent.mkdir(parents=True, exist_ok=True)
    docasny = tempfile.NamedTemporaryFile(dir=cil.parent, prefix='.' + cil.name + '.', suffix='.part',
                                          delete=False)
    try:
        otisk_obsahu = hashlib.sha256()
        precteno = 0
        with docasny:
            while True:
                blok = proud.read(BLOK)
                if not blok:
                    break
                precteno += len(blok)
                if precteno > bajty:
                    raise ChybaPodkladu(f'{popis}: obsah je delší než očekávaných {bajty} B.')
                otisk_obsahu.update(blok)
                docasny.write(blok)
        if precteno != bajty:
            raise NeuplnyObsah(f'{popis}: má {precteno} B, manifest čeká {bajty} B.')
        if otisk_obsahu.hexdigest() != otisk:
            raise ChybaPodkladu(f'{popis}: otisk sha256 {otisk_obsahu.hexdigest()} nesouhlasí s {otisk}.')
        os.chmod(docasny.name, 0o644)  # dočasný soubor vzniká jen pro vlastníka
        os.replace(docasny.name, cil)
    except BaseException:
        Path(docasny.name).unlink(missing_ok=True)
        raise


def ssl_kontext():
    """Kontext TLS se systémovými certifikáty a navíc s balíkem CA z prostředí (například u proxy)."""
    kontext = ssl.create_default_context()
    for promenna in ('SSL_CERT_FILE', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE'):
        cesta = os.environ.get(promenna)
        if cesta and os.path.isfile(cesta):
            kontext.load_verify_locations(cafile=cesta)
    return kontext


def stahni(url, cil, bajty, otisk, otevri=urlopen, pokusy=3, cekej=time.sleep):
    """Stáhne archiv přes HTTPS a uloží ho do cil až po ověření velikosti a sha256.

    Proxy (HTTPS_PROXY a NO_PROXY) přebírá urllib z prostředí, certifikáty viz ssl_kontext().
    """
    if not url.startswith('https://'):
        raise ChybaPodkladu(f'Adresa {url} nepoužívá https.')
    pozadavek = Request(url, headers={'User-Agent': USER_AGENT})
    kontext = ssl_kontext()
    posledni = None
    for pokus in range(pokusy):
        try:
            with otevri(pozadavek, timeout=120, context=kontext) as odpoved:
                _uloz_overene(odpoved, cil, bajty, otisk, f'Stažený archiv {Path(cil).name}')
            return
        # Výpadek sítě, chyba HTTP nebo TLS, spojení přerušené uprostřed přenosu (IncompleteRead)
        # nebo odpověď kratší, než čeká manifest. Jiný otisk nebo delší obsah se neopakuje.
        except (OSError, http.client.HTTPException, NeuplnyObsah) as chyba:
            posledni = chyba
            if pokus + 1 < pokusy:
                cekej(2 ** pokus)
    raise ChybaPodkladu(f'Archiv {url} se nepodařilo stáhnout: {posledni}')


def priprav_archiv(jmeno, popis, zdroje, mistni=None, otevri=urlopen, vypis=print):
    """Zajistí ověřený archiv v adresáři zdroje (stažením, kopií místního souboru nebo z dřívějška)."""
    cil = Path(zdroje) / jmeno_archivu(popis)
    hotovy = (cil.is_file() and cil.stat().st_size == popis['bytes']
              and sha256_souboru(cil) == popis['sha256'])
    if mistni is not None:
        # Místní kopie se ověří dřív, než se zkopíruje.
        over_archiv(mistni, popis['bytes'], popis['sha256'])
        if hotovy:
            vypis(f'{jmeno}: archiv {cil.name} už je ve zdrojích a souhlasí s místní kopií.')
        else:
            with open(mistni, 'rb') as proud:
                _uloz_overene(proud, cil, popis['bytes'], popis['sha256'], f'Kopie archivu {cil.name}')
            vypis(f'{jmeno}: zkopírována ověřená místní kopie {mistni}.')
    elif hotovy:
        vypis(f'{jmeno}: archiv {cil.name} už je stažený a ověřený.')
    else:
        vypis(f'{jmeno}: stahuji {popis["url"]} ({popis["bytes"]} B)…')
        stahni(popis['url'], cil, popis['bytes'], popis['sha256'], otevri=otevri)
        vypis(f'{jmeno}: staženo a ověřeno.')
    over_archiv(cil, popis['bytes'], popis['sha256'])
    return cil


def _over_polozku(jmeno, je_soubor, velikost, chtene, videne, max_bajtu):
    """Zkontroluje jednu položku archivu, i když není v seznamu. Vrátí True, když v seznamu je.

    Při jakékoli závadě vyvolá ChybaPodkladu, takže se z archivu nerozbalí nic.
    """
    if not je_soubor:
        raise ChybaPodkladu(f'Položka „{jmeno}“ není obyčejný soubor (odkaz, složka, zařízení, fifo nebo '
                            'šifrovaná položka). Nic se nerozbalí.')
    try:
        bezpecna_cesta(jmeno)
    except ChybaPodkladu as chyba:
        raise ChybaPodkladu(f'Nebezpečná položka v archivu: {chyba} Nic se nerozbalí.') from None
    if jmeno in videne:
        raise ChybaPodkladu(f'Položka „{jmeno}“ je v archivu dvakrát. Nic se nerozbalí.')
    videne.add(jmeno)
    if velikost > max_bajtu:
        raise ChybaPodkladu(f'Položka „{jmeno}“ má {velikost} B, víc než povolených {max_bajtu} B. '
                            'Nic se nerozbalí.')
    polozka = chtene.get(jmeno)
    if polozka is not None and velikost != polozka['bytes']:
        raise ChybaPodkladu(f'Položka „{jmeno}“ má v archivu {velikost} B, manifest čeká {polozka["bytes"]} B.')
    return polozka is not None


def _over_uplnost(chtene, nalezene):
    chybi = sorted(set(chtene) - set(nalezene))
    if chybi:
        raise ChybaPodkladu(f'V archivu chybí {len(chybi)} souborů, například {chybi[0]}. Nic se nerozbalí.')


def _cil_souboru(koren, relativni):
    """Vytvoří složky pro soubor pod koren a vrátí jeho cestu.

    Odmítne cestu, která by vedla přes odkaz nebo jinam než do obyčejné složky pod koren.
    """
    koren = Path(koren)
    koren.mkdir(parents=True, exist_ok=True)
    slozka = koren
    for cast in relativni.parts[:-1]:
        slozka = slozka / cast
        if slozka.is_symlink() or (slozka.exists() and not slozka.is_dir()):
            raise ChybaPodkladu(f'Složka {slozka} je odkaz nebo soubor. Nic se do ní nezapíše.')
        slozka.mkdir(exist_ok=True)
    cesta = slozka / relativni.parts[-1]
    if cesta.is_symlink() or (cesta.exists() and not cesta.is_file()):
        raise ChybaPodkladu(f'Cíl {cesta} je odkaz nebo složka. Nic se do něj nezapíše.')
    try:
        cesta.parent.resolve().relative_to(koren.resolve())
    except ValueError:
        raise ChybaPodkladu(f'Cíl {cesta} leží mimo {koren}.') from None
    return cesta


def _zapis(proud, koren, polozka):
    """Zapíše jeden soubor pod koren. Vrátí 1, když ho zapsal, a 0, když tam už byl ověřený."""
    cesta = _cil_souboru(koren, bezpecna_cesta(polozka['cesta']))
    if (cesta.is_file() and cesta.stat().st_size == polozka['bytes']
            and sha256_souboru(cesta) == polozka['sha256']):
        return 0
    _uloz_overene(proud, cesta, polozka['bytes'], polozka['sha256'], f'Soubor {polozka["cesta"]}')
    return 1


def _rozbal_zip(archiv, chtene, cil, max_bajtu):
    with zipfile.ZipFile(archiv) as balik:
        nalezene, videne = {}, set()
        for info in balik.infolist():
            # Druh souboru v unixových atributech; 0 znamená bez údaje (například archiv z Windows).
            druh = stat.S_IFMT(info.external_attr >> 16)
            je_soubor = (not info.is_dir() and druh in (0, stat.S_IFREG)
                         and not info.flag_bits & 0x1)  # bit 0 = šifrovaná položka
            if _over_polozku(info.filename, je_soubor, info.file_size, chtene, videne, max_bajtu):
                nalezene[info.filename] = info
        _over_uplnost(chtene, nalezene)
        zapsano = 0
        for jmeno in sorted(nalezene, key=lambda j: nalezene[j].header_offset):
            with balik.open(nalezene[jmeno]) as proud:
                zapsano += _zapis(proud, cil, chtene[jmeno])
    return zapsano


def _rozbal_tar(archiv, chtene, cil, max_bajtu):
    with tarfile.open(archiv, 'r:*') as balik:
        nalezene, videne = {}, set()
        for clen in balik:
            # isreg() je nepravda pro symbolický i pevný odkaz, složku, zařízení a fifo.
            if _over_polozku(clen.name, clen.isreg(), clen.size, chtene, videne, max_bajtu):
                nalezene[clen.name] = clen
        _over_uplnost(chtene, nalezene)
        zapsano = 0
        for clen in sorted(nalezene.values(), key=lambda c: c.offset):
            with balik.extractfile(clen) as proud:
                zapsano += _zapis(proud, cil, chtene[clen.name])
    return zapsano


def rozbal(archiv, polozky, cil, max_bajtu=MAX_BAJTU):
    """Rozbalí z archivu ZIP nebo TAR (i komprimovaného) jen vybrané soubory do složky cil.

    polozky: seznam {cesta, bytes, sha256}. Nejdřív se zkontrolují všechny položky archivu, i ty mimo
    seznam, a teprve potom se zapisuje. Vrátí počet nově zapsaných souborů (ověřené soubory
    z dřívějška se přeskočí).
    """
    chtene = {}
    for polozka in polozky:
        bezpecna_cesta(polozka['cesta'])
        if polozka['bytes'] > max_bajtu:
            raise ChybaPodkladu(f'Soubor {polozka["cesta"]} má víc než povolených {max_bajtu} B.')
        if polozka['cesta'] in chtene:
            raise ChybaPodkladu(f'Soubor {polozka["cesta"]} je v seznamu dvakrát.')
        chtene[polozka['cesta']] = polozka
    if zipfile.is_zipfile(archiv):
        return _rozbal_zip(archiv, chtene, Path(cil), max_bajtu)
    if tarfile.is_tarfile(archiv):
        return _rozbal_tar(archiv, chtene, Path(cil), max_bajtu)
    raise ChybaPodkladu(f'Archiv {archiv} není ZIP ani TAR.')


def soubory_mimo_seznam(koren, polozky):
    """Seřazené relativní cesty souborů a odkazů pod koren, které v seznamu nejsou.

    Ukáže soubory ze starší verze manifestu i zbytky „.part“ po přerušeném běhu. Odkazy na složky
    se neprocházejí.
    """
    koren = Path(koren)
    chtene = {polozka['cesta'] for polozka in polozky}
    navic = []
    for slozka, podslozky, soubory in os.walk(koren):
        relativni = Path(slozka).relative_to(koren)
        odkazy = [jmeno for jmeno in podslozky if os.path.islink(os.path.join(slozka, jmeno))]
        for jmeno in soubory + odkazy:
            cesta = (relativni / jmeno).as_posix()
            if cesta not in chtene:
                navic.append(cesta)
    return sorted(navic)


def zpracuj(manifest, cil, mistni=None, jen=None, otevri=urlopen, vypis=print):
    """Celý postup: ověřit manifest, připravit a ověřit všechny archivy, potom rozbalit vybrané soubory."""
    chyby = over_manifest(manifest)
    if chyby:
        raise ChybaPodkladu('Manifest není v pořádku:\n  ' + '\n  '.join(chyby))
    archivy = manifest['archivy']
    mistni = mistni or {}
    nezname = sorted((set(mistni) | set(jen or ())) - set(archivy))
    if nezname:
        raise ChybaPodkladu(f'Neznámý archiv {", ".join(nezname)}. Manifest zná: {", ".join(sorted(archivy))}.')
    vybrane = sorted(set(jen)) if jen else sorted(archivy)
    cil = Path(cil)
    pripravene = {jmeno: priprav_archiv(jmeno, archivy[jmeno], cil / 'zdroje', mistni.get(jmeno), otevri, vypis)
                  for jmeno in vybrane}
    souhrn = {}
    for jmeno in vybrane:
        popis = archivy[jmeno]
        over_archiv(pripravene[jmeno], popis['bytes'], popis['sha256'])
        polozky = [polozka for polozka in manifest['soubory'] if polozka['archiv'] == jmeno]
        slozka = cil / 'rozbaleno' / jmeno
        zapsano = rozbal(pripravene[jmeno], polozky, slozka)
        vypis(f'{jmeno}: {len(polozky)} souborů ověřeno, nově zapsáno {zapsano}, do {slozka}.')
        navic = soubory_mimo_seznam(slozka, polozky)
        if navic:
            vypis(f'{jmeno}: pozor, ve složce {slozka} je {len(navic)} souborů mimo seznam, například '
                  f'{navic[0]}. Smažte tuto složku a spusťte skript znovu.')
        souhrn[jmeno] = {'souboru': len(polozky), 'zapsano': zapsano, 'navic': len(navic)}
    return souhrn


def main(argv=None):
    parser = argparse.ArgumentParser(description='Stáhne a bezpečně rozbalí podklady postav MakeHuman (E144).')
    parser.add_argument('--manifest', type=Path, default=MANIFEST, help='seznam archivů a souborů')
    parser.add_argument('--cil', type=Path, default=CIL, help='pracovní složka (zdroje/ a rozbaleno/)')
    parser.add_argument('--archiv', action='append', default=[], metavar='JMENO=CESTA',
                        help='místo stažení použije ověřenou místní kopii archivu')
    parser.add_argument('--jen', action='append', default=[], metavar='JMENO',
                        help='zpracuje jen vybraný archiv (volbu jde opakovat)')
    volby = parser.parse_args(argv)
    try:
        mistni = {}
        for zapis in volby.archiv:
            jmeno, rovnitko, cesta = zapis.partition('=')
            if not rovnitko or not jmeno or not cesta:
                raise ChybaPodkladu(f'Volba --archiv čeká JMENO=CESTA, dostala „{zapis}“.')
            if jmeno in mistni:
                raise ChybaPodkladu(f'Archiv {jmeno} je ve volbě --archiv dvakrát.')
            mistni[jmeno] = Path(cesta)
        souhrn = zpracuj(nacti_manifest(volby.manifest), volby.cil, mistni, volby.jen)
    except ChybaPodkladu as chyba:
        print(f'Chyba: {chyba}', file=sys.stderr)
        return 1
    except (OSError, EOFError, zlib.error, zipfile.BadZipFile, tarfile.TarError,
            http.client.HTTPException) as chyba:
        print(f'Chyba při stahování, čtení nebo zápisu souborů: {chyba}', file=sys.stderr)
        return 1
    if any(vysledek['navic'] for vysledek in souhrn.values()):
        print('Hotovo: archivy i soubory ze seznamu souhlasí s manifestem, ve složce rozbaleno jsou ale '
              'soubory navíc (viz výše).')
    else:
        print('Hotovo: všechny archivy i rozbalené soubory souhlasí s manifestem.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
