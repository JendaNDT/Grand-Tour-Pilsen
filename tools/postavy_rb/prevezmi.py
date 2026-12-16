"""Převzetí kandidáta dat profesí (E145, krok 6) z data-raw/kandidat/ do public/.

    python3 -I tools/postavy_rb/prevezmi.py --porovnej   # jen vypíše rozdíly proti public/
    python3 -I tools/postavy_rb/prevezmi.py --prevzit    # ověří kandidáta, zkopíruje ho a obnoví manifest

Kandidáta sestaví `kandidat.py`. Před převzetím se ověří, že model odkazuje na atlas kandidáta (sha256 v extras)
a že velikosti nepřekročí meze. Převzetí po zkopírování spustí `node tools/freeze_graphics.mjs`, který zapíše
otisky souborů public/models a public/textures do public/graphics-manifest.json. Skript soubory jen kopíruje,
porovnává a čte hlavičku modelu; nic z nich nespouští.
"""

import argparse
import hashlib
import shutil
import subprocess
import sys
from pathlib import Path

KOREN = Path(__file__).resolve().parents[2]
# python -I nepřidá složku skriptu do cesty modulů; balíčky leží v tools/.
sys.path.insert(0, str(KOREN / 'tools'))

from postavy_mh import glb as glb_mh  # noqa: E402
from postavy_mh import prevezmi as prevezmi_mh  # noqa: E402

KANDIDAT = KOREN / 'data-raw' / 'kandidat'
# soubor v kandidátovi → cesta v public/
SOUBORY = {
    'postavy-profese.glb': 'models/postavy-profese.glb',
    'atlas-profese.webp': 'textures/postavy/atlas-profese.webp',
    'atlas-profese-pul.webp': 'textures/postavy/atlas-profese-pul.webp',
    'rocketbox-mit.txt': 'licence/rocketbox-mit.txt',
}
MEZE = {'postavy-profese.glb': 2_000_000, 'atlas-profese.webp': 900_000, 'atlas-profese-pul.webp': 300_000}


class ChybaKandidata(ValueError):
    """Kandidát není úplný nebo nesouhlasí sám se sebou."""


def porovnej(kandidat=KANDIDAT, public=KOREN / 'public'):
    """Seznam (soubor v public/, stav, bajty kandidáta, bajty v public/); stav je 'nový', 'změněný', 'shodný'
    nebo 'chybí v kandidátovi'."""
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
            stav = 'shodný' if prevezmi_mh.otisk(k) == prevezmi_mh.otisk(p) else 'změněný'
        vysledek.append((cil, stav, bk, bp))
    return vysledek


def over_kandidata(kandidat=KANDIDAT):
    """Úplnost, meze velikostí a soulad modelu s atlasem kandidáta. Při chybě vyvolá ChybaKandidata."""
    kandidat = Path(kandidat)
    chybi = [z for z in SOUBORY if not (kandidat / z).is_file()]
    if chybi:
        raise ChybaKandidata(f'V {kandidat} chybí {", ".join(chybi)}; spusť tools/postavy_rb/kandidat.py.')
    for jmeno, mez in MEZE.items():
        if (kandidat / jmeno).stat().st_size > mez:
            raise ChybaKandidata(f'{jmeno} má víc než {mez} B.')
    gltf, _ = glb_mh.precti_glb((kandidat / 'postavy-profese.glb').read_bytes())
    atlas = gltf['scenes'][0]['extras']['atlas']['soubory']
    for jmeno in ('atlas-profese.webp', 'atlas-profese-pul.webp'):
        if atlas.get(jmeno) != hashlib.sha256((kandidat / jmeno).read_bytes()).hexdigest():
            raise ChybaKandidata(f'Model kandidáta odkazuje na jiný {jmeno}; sestav kandidáta znovu.')


def prevezmi(kandidat=KANDIDAT, public=KOREN / 'public', zmrazit=True):
    """Ověří a zkopíruje soubory kandidáta do public/ a obnoví graphics-manifest.json. Vrací zkopírované cesty."""
    kandidat, public = Path(kandidat), Path(public)
    over_kandidata(kandidat)
    zkopirovano = []
    for zdroj, cil in SOUBORY.items():
        k, p = kandidat / zdroj, public / cil
        if p.is_file() and prevezmi_mh.otisk(p) == prevezmi_mh.otisk(k):
            continue
        p.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(k, p)
        zkopirovano.append(cil)
    if zmrazit:
        subprocess.run(['node', 'tools/freeze_graphics.mjs'], cwd=KOREN, check=True)
    return zkopirovano


def main(argv=None):
    parser = argparse.ArgumentParser(description='Porovnání a převzetí kandidáta dat profesí do public/.')
    skupina = parser.add_mutually_exclusive_group(required=True)
    skupina.add_argument('--porovnej', action='store_true', help='vypsat rozdíly kandidáta proti public/')
    skupina.add_argument('--prevzit', action='store_true', help='ověřit a zkopírovat kandidáta, obnovit manifest')
    parser.add_argument('--kandidat', type=Path, default=KANDIDAT, help='složka kandidáta')
    volby = parser.parse_args(argv)
    try:
        for cil, stav, bk, bp in porovnej(volby.kandidat):
            print(f'{cil:40} {stav:20} kandidát {prevezmi_mh.popis_bajtu(bk):>13}   '
                  f'public {prevezmi_mh.popis_bajtu(bp):>13}')
        if volby.prevzit:
            zkopirovano = prevezmi(volby.kandidat)
            print(f'Převzato: {", ".join(zkopirovano) if zkopirovano else "nic, public/ už je shodné"}; '
                  'public/graphics-manifest.json obnoven.')
    except (OSError, subprocess.CalledProcessError, ChybaKandidata, glb_mh.ChybaGlb) as chyba:
        print(f'Chyba: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
