"""Deterministický zápis a bezpečné čtení souborů .npz pro mezivýsledky postav (E144).

np.savez zapisuje do archivu ZIP aktuální čas, takže dva běhy dají jiné bajty. Tento zápis má
pevné pořadí polí (podle jména), pevné datum položek, bez komprese a bez pickle. Pole si zachovají
tvar i typ (i nularozměrná). Soubor se zapíše do dočasného souboru vedle cíle a teprve potom se
přejmenuje.

Stejná pole dají vždy stejné bajty. Samotná pole ve float64 jsou bajtově stejná jen na stejném
stroji (stejné numpy, OpenBLAS a matematická knihovna): na jiném procesoru se mohou lišit poslední
bity. Distribuovaný model je proto kvantizuje (krok 6).
"""

import hashlib
import io
import os
import re
import tempfile
import zipfile
from pathlib import Path

import numpy as np

DATUM = (1980, 1, 1, 0, 0, 0)
JMENO = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.-]*$')


def bajty_npz(pole):
    """Obsah souboru .npz pro slovník {jméno: pole} jako bytes."""
    vystup = io.BytesIO()
    with zipfile.ZipFile(vystup, 'w', compression=zipfile.ZIP_STORED) as archiv:
        for jmeno in sorted(pole):
            if not JMENO.match(jmeno):
                raise ValueError(f'Nepřípustné jméno pole {jmeno!r}.')
            # np.ascontiguousarray by z nularozměrného pole udělal pole tvaru (1,).
            hodnota = np.asarray(pole[jmeno], order='C')
            if hodnota.dtype.hasobject:
                raise ValueError(f'Pole {jmeno} obsahuje objekty Pythonu.')
            data = io.BytesIO()
            np.lib.format.write_array(data, hodnota, allow_pickle=False)
            info = zipfile.ZipInfo(jmeno + '.npy', date_time=DATUM)
            info.compress_type = zipfile.ZIP_STORED
            info.create_system = 3
            info.external_attr = 0o644 << 16
            archiv.writestr(info, data.getvalue())
    return vystup.getvalue()


def uloz_npz(cesta, pole):
    """Zapíše slovník polí do .npz (deterministicky, atomicky)."""
    zapis_atomicky(cesta, bajty_npz(pole))


def zapis_atomicky(cesta, data):
    cesta = Path(cesta)
    cesta.parent.mkdir(parents=True, exist_ok=True)
    docasny = tempfile.NamedTemporaryFile(dir=cesta.parent, prefix='.' + cesta.name + '.', suffix='.part',
                                          delete=False)
    try:
        with docasny:
            docasny.write(data)
        os.chmod(docasny.name, 0o644)
        os.replace(docasny.name, cesta)
    except BaseException:
        Path(docasny.name).unlink(missing_ok=True)
        raise


def nacti_npz(cesta):
    """Načte .npz bez pickle jako slovník {jméno: pole}."""
    with np.load(cesta, allow_pickle=False) as data:
        return {jmeno: data[jmeno] for jmeno in data.files}


def otisk_vstupu(cesty, popis=''):
    """sha256 vstupních souborů (v daném pořadí) a textového popisu (např. cílů) jako jeden otisk.

    Blender ho zapíše do bpy-*.npz a druhá fáze podle něj pozná výsledek ze starších vstupů.
    """
    h = hashlib.sha256()
    for cesta in cesty:
        h.update(hashlib.sha256(Path(cesta).read_bytes()).hexdigest().encode('ascii'))
    h.update(popis.encode('utf-8'))
    return h.hexdigest()


def otisk_blenderu(cesty, skript, popis, parametry):
    """Otisk výsledku Blenderu: vstupní soubory, text skriptu Blenderu, popis (cíle z plánu) a parametry
    Blenderu (verze bpy, tloušťky a voxely skořápek a obálek) jako text JSON. Změna kteréhokoli z nich
    udělá z uloženého bpy-*.npz zastaralý výsledek."""
    return otisk_vstupu(list(cesty) + [skript], popis + '\n' + parametry)
