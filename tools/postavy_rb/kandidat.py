"""Kandidát dat profesí pro hru (E145, krok 6) do data-raw/kandidat/.

Spouští se z kořene repozitáře po převodu (`prevod.py`), úpravách textur (`upravy.py`) a brašně (`brasna.py`):

    python3 -I tools/postavy_rb/kandidat.py [--cil data-raw/kandidat]

Ze současných vstupů sestaví:

- `atlas-profese.webp`, `atlas-profese-pul.webp`, `atlas-profese-rozvrzeni.json` a náhled
  `nahledy/atlas-profese.jpg` (`atlas.py`);
- `postavy-profese.glb` a `postavy-profese-zprava.json` (`glb.py`);
- `rocketbox-mit.txt`: licence Rocketboxu z připnuté revize (ověřená sha256 z manifestu).

Vstupy: ověřené FBX a textury Rocketboxu, výsledek Blenderu `bpy-*.npz` s platným otiskem (převod postav proběhne
znovu v paměti, takže model odpovídá současným skriptům), upravené textury s platným otiskem zprávy úprav,
brašna pošťáka s platným otiskem (`brasna-zprava.json`) a `public/models/postavy-mh.glb` (otisk a neutrální
střed atlasu E144 pro brašnu). Převzetí do public/ dělá `prevezmi.py` až po porovnání.
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np

KOREN = Path(__file__).resolve().parents[2]
# python -I nepřidá složku skriptu do cesty modulů; balíčky leží v tools/.
sys.path.insert(0, str(KOREN / 'tools'))

from postavy_mh import atlas as atlas_mh  # noqa: E402
from postavy_mh import glb as glb_mh  # noqa: E402
from postavy_mh import npz  # noqa: E402
from postavy_mh import telo as tela_mh  # noqa: E402
from postavy_rb import atlas as atlas_rb  # noqa: E402
from postavy_rb import brasna  # noqa: E402
from postavy_rb import glb as glb_rb  # noqa: E402
from postavy_rb import prevod  # noqa: E402
from postavy_rb import stahni  # noqa: E402

RB = KOREN / 'data-raw' / 'postavy-rb'
KANDIDAT = KOREN / 'data-raw' / 'kandidat'
MODEL_MH = KOREN / 'public' / 'models' / 'postavy-mh.glb'
LICENCE = 'rocketbox-mit.txt'


def nacti_prevody(manifest, rb=RB, vypis=print):
    """Převod všech postav v paměti z bpy-*.npz: ({klíč: pole}, {klíč: zpráva})."""
    prevody, zpravy = {}, {}
    for klic, postava in sorted(manifest['postavy'].items()):
        z = prevod.nacti_bpy(Path(rb) / 'mezi' / f'bpy-{klic}.npz', manifest, Path(rb) / 'zdroje', klic)
        pole, zprava = prevod.preved_postavu(z, postava['pohlavi'])
        prevody[klic] = {k: np.asarray(v) for k, v in pole.items()}
        zpravy[klic] = zprava
        vypis(f'{klic}: převod v pořádku, výška {zprava["vyska"]:.3f} m')
    return prevody, zpravy


def nacti_brasnu(rb=RB, mezi_mh=brasna.MEZI_MH):
    """Kusy brašny {brasna-muz, brasna-zena} s ověřeným otiskem a bez chyb kontrol."""
    mezi = Path(rb) / 'mezi'
    cesta = mezi / 'brasna-zprava.json'
    if not cesta.is_file():
        raise brasna.ChybaBrasny(f'Chybí {cesta}: spusť tools/postavy_rb/brasna.py.')
    zprava = json.loads(cesta.read_text(encoding='utf-8'))
    if zprava.get('otisk') != brasna.otisk(mezi_mh, sorted(brasna.OBLECENI.values())):
        raise brasna.ChybaBrasny('Brašna je ze starších vstupů: spusť tools/postavy_rb/brasna.py.')
    chyby = [c for b in zprava['brasna'].values() for c in b['chyby']]
    if chyby:
        raise brasna.ChybaBrasny('Brašna neprošla kontrolou: ' + '; '.join(chyby))
    return {jmeno: npz.nacti_npz(mezi / f'kus-{jmeno}.npz') for jmeno in sorted(zprava['brasna'])}


def extras_modelu_mh(cesta=MODEL_MH):
    gltf, _ = glb_mh.precti_glb(Path(cesta).read_bytes())
    extras = gltf['scenes'][0]['extras']
    if extras.get('verze') != glb_mh.VERZE:
        raise glb_mh.ChybaGlb(f'{cesta} nemá verzi {glb_mh.VERZE}.')
    return extras


def licence(manifest, rb=RB):
    """Bajty licence Rocketboxu z připnuté revize (ověřené)."""
    zaznam = manifest['licence_soubor']
    cesta = stahni.cil_souboru(Path(rb) / 'zdroje', zaznam['cesta'])
    stahni.over_soubor(cesta, zaznam)
    return cesta.read_bytes()


def zapis_json(cesta, data):
    text = json.dumps(glb_mh.cista_data(data), ensure_ascii=False, indent=1, sort_keys=True) + '\n'
    npz.zapis_atomicky(cesta, text.encode('utf-8'))


def sestav_kandidata(cil=KANDIDAT, manifest=None, rb=RB, model_mh=MODEL_MH, vypis=print):
    """Sestaví všechny soubory kandidáta do `cil`. Vrací zprávu {soubor: sha256}."""
    cil = Path(cil)
    manifest = manifest or stahni.nacti_manifest()
    prevody, zpravy = nacti_prevody(manifest, rb, vypis)
    kusy = nacti_brasnu(rb)
    extras_mh = extras_modelu_mh(model_mh)
    textury = atlas_rb.Textury(manifest, rb)
    zdroje, obdelniky, vyska, atlas, rozvrzeni = atlas_rb.sestav_atlas(prevody, textury, vypis)
    plny, pul = atlas_mh.webp(atlas), atlas_mh.webp(atlas_mh.polovicni(atlas))
    if len(plny) > atlas_rb.MAX_BAJTU or len(pul) > atlas_rb.MAX_BAJTU_PUL:
        raise atlas_rb.ChybaAtlasu(f'Atlas profesí je moc velký: {len(plny)} B (nejvýš {atlas_rb.MAX_BAJTU}) '
                                   f'a {len(pul)} B (nejvýš {atlas_rb.MAX_BAJTU_PUL}).')
    rozvrzeni['soubory'] = {'atlas-profese.webp': {'bajtu': len(plny), 'sha256': hashlib.sha256(plny).hexdigest()},
                            'atlas-profese-pul.webp': {'bajtu': len(pul),
                                                       'sha256': hashlib.sha256(pul).hexdigest()}}
    obrazy = {p: {str(t): textury.obraz(p, str(t)) for t in z['textury']} for p, z in prevody.items()}
    data, zprava = glb_rb.sestav_glb(prevody, zpravy, manifest, (zdroje, obdelniky, vyska, rozvrzeni), kusy,
                                     extras_mh, obrazy, vypis)
    zprava['atlas'] = {k: rozvrzeni[k] for k in ('vyska', 'vyska_obsahu', 'volno_podil', 'otisk', 'soubory',
                                                 'hustoty_l0', 'e144')}
    zprava['vstupy'] = {'revize': manifest['revize'], 'atlas_mh': extras_mh['atlas']['otisk'],
                        'prevod': {k: zpravy[k]['trojuhelniky'] for k in sorted(zpravy)}}
    cil.mkdir(parents=True, exist_ok=True)
    (cil / 'nahledy').mkdir(exist_ok=True)
    soubory = {'atlas-profese.webp': plny, 'atlas-profese-pul.webp': pul, 'postavy-profese.glb': data,
               LICENCE: licence(manifest, rb)}
    for jmeno, obsah in soubory.items():
        npz.zapis_atomicky(cil / jmeno, obsah)
    zapis_json(cil / 'atlas-profese-rozvrzeni.json', rozvrzeni)
    zapis_json(cil / 'postavy-profese-zprava.json', zprava)
    npz.zapis_atomicky(cil / 'nahledy' / 'atlas-profese.jpg', atlas_mh.nahled_jpeg(atlas))
    vypis(f'Zapsáno do {cil}: ' + ', '.join(f'{k} ({len(v)} B)' for k, v in soubory.items())
          + ', atlas-profese-rozvrzeni.json, postavy-profese-zprava.json, nahledy/atlas-profese.jpg.')
    return {k: hashlib.sha256(v).hexdigest() for k, v in soubory.items()}


def main(argv=None):
    parser = argparse.ArgumentParser(description='Kandidát dat profesí (E145, krok 6) do data-raw/kandidat/.')
    parser.add_argument('--cil', type=Path, default=KANDIDAT, help='složka kandidáta (mimo git)')
    volby = parser.parse_args(argv)
    try:
        sestav_kandidata(volby.cil)
    except (atlas_rb.ChybaAtlasu, glb_mh.ChybaGlb, brasna.ChybaBrasny, prevod.ChybaPrevodu, stahni.ChybaPodkladu,
            tela_mh.ChybaDat) as chyba:
        print(f'Chyba: {chyba}', file=sys.stderr)
        return 1
    except OSError as chyba:
        print(f'Chyba při čtení nebo zápisu souborů: {chyba}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
