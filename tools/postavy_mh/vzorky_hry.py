"""Zlaté vzorky pro skládání realistických postav ve hře (E144, krok 7).

    python3 -I tools/postavy_mh/vzorky_hry.py            # zapíše tests/fixtures/postavy-mh-vzorky.json
    python3 -I tools/postavy_mh/vzorky_hry.py --kontrola # jen ověří, že soubor odpovídá modelu

Skript přečte public/models/postavy-mh.glb stejnou cestou jako hra (kvantované tvary typů a vazby kusů)
a polohy vybraných vrcholů spočítá kódem sestavení v Pythonu: tvar typu i16 × 0,1 mm, místní soustavy
trojúhelníků těla L0 (`kusy.ramec`) a umístění vazby `kusy.umisti` (p = a + u·e1 + v·e2 + dt·t + db·b
+ dn·n), telefon v soustavě dlaně (`kusy.soustava_dlane`). Test tests/character-mh.test.js porovná
skládání v src/entities/character-mh.js s těmito čísly s tolerancí 0,05 mm. Vzorky jsou malé (pár
vrcholů z každé sítě) a jsou odvozené z modelu pod CC0 1.0 (MakeHuman, ara3d-data).
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np

if __package__ in (None, ''):
    # python3 -I nepřidá složku skriptu do cesty modulů; balíček postavy_mh leží v tools/.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from postavy_mh import glb as glb_mh  # noqa: E402
from postavy_mh import kusy as kusy_mh  # noqa: E402

KOREN = Path(__file__).resolve().parents[2]
MODEL = KOREN / 'public' / 'models' / 'postavy-mh.glb'
VZORKY = KOREN / 'tests' / 'fixtures' / 'postavy-mh-vzorky.json'
VRCHOLU = 8  # vzorků z každé sítě
# (typ, síť): vázané kusy všech druhů a úrovní na krajních typech, tělo L1, pevná síť hrdiny a telefon
PRIPADY = (
    ('M1', 'kus-casualsuit04-L0'),
    ('M5', 'kus-short04-L1'),
    ('M6', 'kus-ksiltovka-L2'),
    ('M3', 'kus-oci-muz-L0'),
    ('M2', 'kus-obalka-elegantsuit01-L2'),
    ('M4', 'kus-shoes05-L1'),
    ('Z6', 'kus-long01-L0'),
    ('Z3', 'kus-obalka-female_sportsuit01-L2'),
    ('Z2', 'kus-batoh-zena-L1'),
    ('Z5', 'kus-female_elegantsuit01-L1'),
    ('M4', 'tvar-M4-L1'),
    ('Z1', 'tvar-Z1-L0'),
    ('hrdina', 'hrdina-L1'),
    ('M6', 'telefon'),
    ('Z5', 'telefon'),
)


def site(gltf, binarni):
    """{jméno sítě: {atribut: pole numpy, 'indexy': pole}}."""
    vysledek = {}
    for mesh in gltf['meshes']:
        prim = mesh['primitives'][0]
        d = {k: glb_mh.pole_accessoru(gltf, binarni, i) for k, i in prim['attributes'].items()}
        if 'indices' in prim:
            d['indexy'] = glb_mh.pole_accessoru(gltf, binarni, prim['indices']).astype(np.int64)
        vysledek[mesh['name']] = d
    return vysledek


def tvar(s, typ, uroven):
    return s[f'tvar-{typ}-{uroven}']['POSITION'][:, :3].astype(np.float64) * glb_mh.KROK_POLOHY


def snorm(pole):
    return np.maximum(np.asarray(pole, dtype=np.float64) / 127.0, -1.0)


def poloha_site(s, extras, typ, sit):
    """(polohy, normály) všech vrcholů sítě složené na typu, jak je skládá hra."""
    if sit.startswith('tvar-'):
        n = snorm(s[sit]['NORMAL'][:, :3])
        return tvar(s, typ, sit[-2:]), n / np.linalg.norm(n, axis=1, keepdims=True)
    if sit.startswith('hrdina'):
        n = snorm(s[sit]['NORMAL'][:, :3])
        return s[sit]['POSITION'].astype(np.float64), n / np.linalg.norm(n, axis=1, keepdims=True)
    t = extras['typy'][typ]
    if sit == 'telefon':
        kostra = {k: np.asarray(v, dtype=np.float64) for k, v in t['kostra'].items()}
        pocatek, osy = kusy_mh.soustava_dlane(kostra, np.asarray(t['dlan_normala'], dtype=np.float64))
        n = snorm(s[sit]['NORMAL'][:, :3])
        n = n / np.linalg.norm(n, axis=1, keepdims=True)
        return pocatek + s[sit]['POSITION'].astype(np.float64) @ osy, n @ osy
    d = s[sit]
    vazba = kusy_mh.Vazba(troj=d['_TROJ'].astype(np.int64), bary=d['_BARY'].astype(np.float64) / 65535.0,
                          posun=d['_POSUN'][:, :3].astype(np.float64) * glb_mh.KROK_POSUNU,
                          normala=snorm(d['_NORMALA'][:, :3]))
    pohlavi = 'z' if t['pohlavi'] == 'zena' else 'm'
    return kusy_mh.umisti(vazba, tvar(s, typ, 'L0'), s[f'telo-{pohlavi}-L0']['indexy'].reshape(-1, 3))


def vzorky(model=MODEL):
    data = Path(model).read_bytes()
    gltf, binarni = glb_mh.precti_glb(data)
    extras = gltf['scenes'][0]['extras']
    s = site(gltf, binarni)
    pripady = []
    for typ, sit in PRIPADY:
        P, N = poloha_site(s, extras, typ, sit)
        vrcholy = np.unique(np.linspace(0, len(P) - 1, VRCHOLU).round().astype(np.int64))
        pripady.append({'typ': typ, 'sit': sit, 'vrcholu': int(len(P)), 'vrcholy': vrcholy.tolist(),
                        'polohy': np.round(P[vrcholy], 7).tolist(), 'normaly': np.round(N[vrcholy], 6).tolist()})
    return {
        'popis': 'Zlaté vzorky skládání realistických postav (E144, krok 7) z tools/postavy_mh/vzorky_hry.py.',
        'licence': 'CC0-1.0',
        'zdroj': 'public/models/postavy-mh.glb (MakeHuman/MPFB2 a ara3d-data, CC0 1.0)',
        'model_sha256': hashlib.sha256(data).hexdigest(),
        'tolerance_m': 5e-5,
        'pripady': pripady,
    }


def text_vzorku(obsah):
    pripady = ',\n'.join(json.dumps(p, ensure_ascii=False, separators=(',', ':')) for p in obsah['pripady'])
    hlava = json.dumps({k: v for k, v in obsah.items() if k != 'pripady'}, ensure_ascii=False, indent=1)
    return hlava[:-2] + ',\n "pripady": [\n' + pripady + '\n ]\n}\n'


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--model', default=str(MODEL))
    parser.add_argument('--cil', default=str(VZORKY))
    parser.add_argument('--kontrola', action='store_true', help='jen porovná s uloženými vzorky')
    args = parser.parse_args(argv)
    text = text_vzorku(vzorky(args.model))
    cil = Path(args.cil)
    if args.kontrola:
        if not cil.is_file() or cil.read_text(encoding='utf-8') != text:
            print(f'{cil} neodpovídá modelu {args.model}; spusťte vzorky_hry.py bez --kontrola.')
            return 1
        print(f'{cil} odpovídá modelu.')
        return 0
    cil.write_text(text, encoding='utf-8')
    print(f'Zapsáno {cil} ({len(text)} B, {len(PRIPADY)} případů).')
    return 0


if __name__ == '__main__':
    sys.exit(main())
