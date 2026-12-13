"""Převzetí kandidáta realistických postav (E144, krok 6) z data-raw/kandidat/ do public/.

    python tools/postavy_mh/prevezmi.py --porovnej   # jen vypíše rozdíly proti public/
    python tools/postavy_mh/prevezmi.py --prevzit    # zkopíruje a obnoví public/graphics-manifest.json

Kandidáta sestaví `sestav.py kandidat` (atlas.webp, atlas-pul.webp, postavy-mh.glb). Převzetí po
zkopírování spustí `node tools/freeze_graphics.mjs`, který zapíše otisky všech souborů v public/models
a public/textures do public/graphics-manifest.json; test tests/graphic-asset.test.js jinak selže.
Skript soubory jen kopíruje a porovnává, nic z nich nečte jako kód.
"""

import argparse
import hashlib
import shutil
import subprocess
import sys
from pathlib import Path

KOREN = Path(__file__).resolve().parents[2]
KANDIDAT = KOREN / 'data-raw' / 'kandidat'
# soubor v kandidátovi → cesta v public/
SOUBORY = {
    'postavy-mh.glb': 'models/postavy-mh.glb',
    'atlas.webp': 'textures/postavy/atlas.webp',
    'atlas-pul.webp': 'textures/postavy/atlas-pul.webp',
}


def otisk(cesta):
    return hashlib.sha256(cesta.read_bytes()).hexdigest()


def porovnej(kandidat=KANDIDAT, public=KOREN / 'public'):
    """Seznam (soubor v public/, stav, bajty kandidáta, bajty v public/); stav je
    'nový', 'změněný', 'shodný' nebo 'chybí v kandidátovi'."""
    kandidat, public = Path(kandidat), Path(public)
    vysledek = []
    for zdroj, cil in SOUBORY.items():
        k, p = kandidat / zdroj, public / cil
        bk = k.stat().st_size if k.is_file() else None
        bp = p.stat().st_size if p.is_file() else None
        if bk is None:
            stav = 'chybí v kandidátovi'
        elif bp is None:
            stav = 'nový'
        else:
            stav = 'shodný' if otisk(k) == otisk(p) else 'změněný'
        vysledek.append((cil, stav, bk, bp))
    return vysledek


def prevezmi(kandidat=KANDIDAT, public=KOREN / 'public', zmrazit=True):
    """Zkopíruje soubory kandidáta do public/ a obnoví graphics-manifest.json. Vrací seznam zkopírovaných cest."""
    kandidat, public = Path(kandidat), Path(public)
    chybi = [z for z in SOUBORY if not (kandidat / z).is_file()]
    if chybi:
        raise FileNotFoundError(f'V {kandidat} chybí {", ".join(chybi)}; spusťte `sestav.py kandidat`.')
    zkopirovano = []
    for zdroj, cil in SOUBORY.items():
        k, p = kandidat / zdroj, public / cil
        if p.is_file() and otisk(p) == otisk(k):
            continue
        p.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(k, p)
        zkopirovano.append(cil)
    if zmrazit:
        subprocess.run(['node', 'tools/freeze_graphics.mjs'], cwd=KOREN, check=True)
    return zkopirovano


def popis_bajtu(b):
    return '—' if b is None else f'{b:,} B'.replace(',', ' ')


def main(argv=None):
    parser = argparse.ArgumentParser(description='Porovnání a převzetí kandidáta realistických postav do public/.')
    skupina = parser.add_mutually_exclusive_group(required=True)
    skupina.add_argument('--porovnej', action='store_true', help='vypsat rozdíly kandidáta proti public/')
    skupina.add_argument('--prevzit', action='store_true', help='zkopírovat kandidáta do public/ a obnovit manifest')
    parser.add_argument('--kandidat', type=Path, default=KANDIDAT, help='složka kandidáta')
    volby = parser.parse_args(argv)
    try:
        for cil, stav, bk, bp in porovnej(volby.kandidat):
            print(f'{cil:34} {stav:20} kandidát {popis_bajtu(bk):>13}   public {popis_bajtu(bp):>13}')
        if volby.prevzit:
            zkopirovano = prevezmi(volby.kandidat)
            print(f'Převzato: {", ".join(zkopirovano) if zkopirovano else "nic, public/ už je shodné"}; '
                  'public/graphics-manifest.json obnoven.')
    except (OSError, subprocess.CalledProcessError) as chyba:
        print(f'Chyba: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
