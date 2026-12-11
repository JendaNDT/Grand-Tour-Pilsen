"""Typy těl z dat MakeHuman (E144, krok 3): tvar, proxy, přepózování, měřítko, kostra a váhy.

Čistý Python s numpy, bez Blenderu, deterministický. Stažená data (base.obj, targety, rig, váhy, soubory
.pack) se jen čtou jako soubory a ověřují; nic z nich se neimportuje ani nespouští. Každý přečtený soubor
musí být v seznamu „soubory“ v tools/postavy-mh.json se stejným otiskem sha256, jinak se sestavení zastaví
dřív, než se obsah souboru začne rozebírat.

Postup pro jeden typ (tabulka „typy“ v tools/postavy-mh.json):

1. Základní síť hm08 (base.obj, decimetry) + makro targety MakeHuman: rasa-pohlaví-věk, univerzální
   pohlaví-věk-svaly-váha, výška a proporce (u výchozí 0,5 bez targetu), u žen prsa 0,5/0,5. Rasa je
   výchozí směs MakeHuman (třetina africká, asijská a evropská). Váhy složek jsou po částech lineární
   jako v MakeHuman (human.py): uzly věku 0 / 0,1875 / 0,5 / 1 (dítě, mladý, starý), ostatní 0 / 0,5 / 1.
   Věk 0,45 tak leží v úseku dítě–mladý (0,16 child, 0,84 young). Váha kombinace je součin vah složek.
2. Kostra rigu game_engine (53 kostí) z hlav a konců zadaných skupinami vrcholů tvaru typu.
3. Přepózování z A-pózy do klidové pózy hry lineárním skinningem (LBS) vahami rigu. Celá paže (rameno
   i předloktí) visí 7° (muž) nebo 9° (žena) od těla, předloktí míří 12° vpřed, dlaň k tělu.
4. Jednotné měřítko na cílovou výšku (temeno), počátek na zemi mezi kotníky, střed kyčlí v z = 0.
5. Proxy těla (L0 body_male1591 nebo body_female1605, L1 body_proxy741) napasované vzorcem mhclo
   na tvar typu v A-póze a přepózované stejně (váhy přes refs).
6. Kostra typu (body z hlav kostí) a kvádry 11 dílů fyzikální postavy.

Souřadnice: base.obj má y nahoru, předek postavy na +z a levou stranu na +x. To jsou osy hry. Strana 1
dílů hry (paze1, stehno1…) leží na +x a odpovídá kostem *_l, strana −1 (pravá ruka s telefonem) na −x
a kostem *_r (src/physics/ragdoll.js). Délky jsou v metrech, jen napasování mhclo počítá v decimetrech.
"""

import gzip
import hashlib
import io
import json
import math
import re
import zlib
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

from . import pack as packy

DECIMETR = 0.1  # jednotka base.obj a targetů v metrech
MAX_OBJ = 32 * 1024 * 1024
MAX_JSON = 32 * 1024 * 1024
MAX_TARGET = 8 * 1024 * 1024  # po rozbalení

# Díly fyzikální postavy v pořadí parts ze src/physics/ragdoll.js (indexy kostí 0–10).
DILY = ('panev', 'hrudnik', 'hlava', 'paze1', 'predlokti1', 'stehno1', 'lytko1',
        'paze-1', 'predlokti-1', 'stehno-1', 'lytko-1')
STRANY = {'_l': 1, '_r': -1}  # *_l je levá strana postavy na +x = strana 1 hry
PRSTY = ('thumb', 'index', 'middle', 'ring', 'pinky')

# Uzly po částech lineárních složek makra MakeHuman (human.py). Prázdné jméno je výchozí tvar bez targetu.
UZLY_MAKRA = {
    'gender': ((0.0, 'female'), (1.0, 'male')),
    'age': ((0.0, 'baby'), (0.1875, 'child'), (0.5, 'young'), (1.0, 'old')),
    'muscle': ((0.0, 'minmuscle'), (0.5, 'averagemuscle'), (1.0, 'maxmuscle')),
    'weight': ((0.0, 'minweight'), (0.5, 'averageweight'), (1.0, 'maxweight')),
    'height': ((0.0, 'minheight'), (0.5, ''), (1.0, 'maxheight')),
    'proportions': ((0.0, 'uncommonproportions'), (0.5, ''), (1.0, 'idealproportions')),
    'cupsize': ((0.0, 'mincup'), (0.5, 'averagecup'), (1.0, 'maxcup')),
    'firmness': ((0.0, 'minfirmness'), (0.5, 'averagefirmness'), (1.0, 'maxfirmness')),
}
VYCHOZI_RASA = (('african', 1 / 3), ('asian', 1 / 3), ('caucasian', 1 / 3))
# Kombinace targetů MakeHuman: (složky, šablona cesty pod targets/).
KOMBINACE = (
    (('race', 'gender', 'age'), 'macrodetails/{}.target.gz'),
    (('gender', 'age', 'muscle', 'weight'), 'macrodetails/universal-{}.target.gz'),
    (('gender', 'age', 'muscle', 'weight', 'height'), 'macrodetails/height/{}.target.gz'),
    (('gender', 'age', 'muscle', 'weight', 'proportions'), 'macrodetails/proportions/{}.target.gz'),
    (('gender', 'age', 'muscle', 'weight', 'cupsize', 'firmness'), 'breast/{}.target.gz'),
)
# Výchozí kombinace, pro které MakeHuman soubor nemá (nulový posun).
BEZ_SOUBORU = re.compile(r'^breast/.*-averagecup-averagefirmness\.target\.gz$')
# Doplňkový target: bradavky by se rýsovaly pod tričkem napasovaným na tělo (prototyp E144).
DOPLNKOVE_TARGETY = (('breast/nipple-point-decr.target.gz', 1.0),)

# Proxy těla: L0 podle pohlaví a společná L1.
PROXY = {'muz': {'L0': 'body_male1591', 'L1': 'body_proxy741'},
         'zena': {'L0': 'body_female1605', 'L1': 'body_proxy741'}}
VSECHNY_PROXY = ('body_male1591', 'body_female1605', 'body_proxy741')


class ChybaDat(ValueError):
    """Poškozená, podezřelá nebo neúplná vstupní data."""


# ---------------------------------------------------------------------------------- tabulka typů ---

@dataclass(frozen=True)
class Typ:
    """Jeden typ těla z tabulky v manifestu."""

    id: str
    pohlavi: str  # 'muz' nebo 'zena'
    vek: float
    vaha: float
    svaly: float
    vyska: float  # cílová výška temene v metrech
    kuze: str  # 'young' nebo 'old'
    reference: bool = False  # referenční tělo pohlaví pro vazby oblečení (M2, Z2)
    popis: str = ''

    def makro(self):
        """Hodnoty makro modifikátorů MakeHuman pro tento typ."""
        makro = {'gender': 1.0 if self.pohlavi == 'muz' else 0.0, 'age': self.vek, 'muscle': self.svaly,
                 'weight': self.vaha, 'height': 0.5, 'proportions': 0.5}
        if self.pohlavi == 'zena':
            makro.update(cupsize=0.5, firmness=0.5)
        return makro


def kuze_podle_veku(vek):
    return 'young' if vek <= 0.65 else 'old'


def over_typy(typy):
    """Vrátí seznam chyb tabulky typů z manifestu (prázdný = v pořádku)."""
    if not isinstance(typy, dict) or not typy:
        return ['Chybí neprázdný objekt „typy“.']
    chyby = []
    rozsahy = {'vek': (0.3, 1.0), 'vaha': (0.0, 1.0), 'svaly': (0.4, 0.6), 'vyska': (1.5, 2.0)}
    for jmeno, t in sorted(typy.items()):
        kde = f'Typ {jmeno}'
        if not re.match(r'^[A-Za-z][A-Za-z0-9]*$', jmeno):
            chyby.append(f'{kde}: jméno smí mít jen písmena a číslice.')
        if not isinstance(t, dict):
            chyby.append(f'{kde}: popis není objekt.')
            continue
        if t.get('pohlavi') not in PROXY:
            chyby.append(f'{kde}: pohlaví musí být „muz“ nebo „zena“.')
        for klic, (od, do) in rozsahy.items():
            hodnota = t.get(klic)
            if (not isinstance(hodnota, (int, float)) or isinstance(hodnota, bool)
                    or not math.isfinite(hodnota) or not od <= hodnota <= do):
                chyby.append(f'{kde}: „{klic}“ musí být číslo v rozsahu {od}–{do}.')
        if isinstance(t.get('vek'), (int, float)) and t.get('kuze') != kuze_podle_veku(t['vek']):
            chyby.append(f'{kde}: kůže musí být „{kuze_podle_veku(t["vek"])}“ (věk ≤ 0,65 young, jinak old).')
        if not isinstance(t.get('reference', False), bool) or not isinstance(t.get('popis', ''), str):
            chyby.append(f'{kde}: „reference“ musí být true/false a „popis“ text.')
    for pohlavi in PROXY:
        pocet = sum(1 for t in typy.values() if isinstance(t, dict) and t.get('pohlavi') == pohlavi
                    and t.get('reference') is True)
        if pocet != 1:
            chyby.append(f'Pohlaví {pohlavi} musí mít právě jeden referenční typ, má {pocet}.')
    return chyby


def typy_z_manifestu(manifest):
    """Seřazený seznam typů (Typ) z manifestu. Neplatná tabulka vyvolá ChybaDat."""
    chyby = over_typy(manifest.get('typy') if isinstance(manifest, dict) else None)
    if chyby:
        raise ChybaDat('Tabulka typů není v pořádku:\n  ' + '\n  '.join(chyby))
    return [Typ(id=jmeno, pohlavi=t['pohlavi'], vek=float(t['vek']), vaha=float(t['vaha']),
                svaly=float(t['svaly']), vyska=float(t['vyska']), kuze=t['kuze'],
                reference=t.get('reference', False), popis=t.get('popis', ''))
            for jmeno, t in sorted(manifest['typy'].items())]


# ------------------------------------------------------------------------------- čtení souborů ---

def _cti(cesta, limit):
    with open(cesta, 'rb') as soubor:
        data = soubor.read(limit + 1)
    if len(data) > limit:
        raise ChybaDat(f'Soubor {cesta} je větší než {limit} B.')
    return data


def precti_json(data, kde):
    """Rozebere JSON z bajtů. Vadný text i hluboké zanoření (RecursionError) vyvolá ChybaDat."""
    try:
        return json.loads(data.decode('utf-8'))
    except (UnicodeDecodeError, ValueError, RecursionError) as chyba:
        raise ChybaDat(f'{kde} není platný JSON ({type(chyba).__name__}).') from None


def nacti_json(cesta, limit=MAX_JSON):
    return precti_json(_cti(cesta, limit), f'Soubor {cesta}')


@dataclass
class ZakladniSit:
    """Základní síť hm08 z base.obj (polohy v decimetrech jako v souboru)."""

    v: np.ndarray  # (N, 3) float64, decimetry
    vt: np.ndarray  # (U, 2) float64
    steny: np.ndarray  # (F, 4) int64
    steny_uv: np.ndarray  # (F, 4) int64
    skupina_steny: np.ndarray  # (F,) int64, index do skupiny_sten
    skupiny_sten: list = field(default_factory=list)

    def steny_skupin(self, nazvy):
        """Maska stěn ze skupin obj (například 'body')."""
        kody = [i for i, n in enumerate(self.skupiny_sten) if n in nazvy]
        return np.isin(self.skupina_steny, kody)

    def vrcholy_skupin(self, nazvy):
        """Seřazené indexy vrcholů stěn ze skupin obj (například 'body')."""
        return np.unique(self.steny[self.steny_skupin(nazvy)])

    def uv_vrcholu(self):
        """UV každého vrcholu podle prvního výskytu ve stěnách (vrcholy na švech mají víc UV)."""
        uv = np.zeros((len(self.v), 2))
        rohy = self.steny.ravel()
        _, prvni = np.unique(rohy, return_index=True)
        uv[rohy[prvni]] = self.vt[self.steny_uv.ravel()[prvni]]
        return uv


def precti_obj(text):
    """Rozebere text OBJ se čtyřúhelníky (v, vt, g, f v/vt). Ostatní řádky se přeskočí."""
    v, vt, steny, steny_uv, skupina_steny, skupiny = [], [], [], [], [], {}
    skupina = skupiny.setdefault('', 0)
    for cislo, radek in enumerate(text.splitlines(), 1):
        casti = radek.split()
        if not casti:
            continue
        try:
            if casti[0] == 'v':
                v.append([float(c) for c in casti[1:4]])
            elif casti[0] == 'vt':
                vt.append([float(c) for c in casti[1:3]])
            elif casti[0] == 'g':
                skupina = skupiny.setdefault(casti[1] if len(casti) > 1 else '', len(skupiny))
            elif casti[0] == 'f':
                rohy = [c.split('/') for c in casti[1:]]
                if len(rohy) != 4 or any(len(r) < 2 for r in rohy):
                    raise ChybaDat(f'Řádek {cislo}: stěna musí být čtyřúhelník s indexy v/vt.')
                steny.append([int(r[0]) - 1 for r in rohy])
                steny_uv.append([int(r[1]) - 1 for r in rohy])
                skupina_steny.append(skupina)
        except (ValueError, IndexError):
            raise ChybaDat(f'Řádek {cislo} souboru OBJ nejde přečíst.') from None
    if not v or not steny or any(len(p) != 3 for p in v) or any(len(p) != 2 for p in vt):
        raise ChybaDat('Soubor OBJ nemá vrcholy a stěny ve správném tvaru.')
    try:
        sit = ZakladniSit(v=np.array(v, dtype=np.float64), vt=np.array(vt, dtype=np.float64).reshape(-1, 2),
                          steny=np.array(steny, dtype=np.int64), steny_uv=np.array(steny_uv, dtype=np.int64),
                          skupina_steny=np.array(skupina_steny, dtype=np.int64),
                          skupiny_sten=sorted(skupiny, key=skupiny.get))
    except OverflowError:  # index stěny mimo rozsah int64
        raise ChybaDat('Stěna OBJ odkazuje na neexistující vrchol.') from None
    if not (np.all(np.isfinite(sit.v)) and np.all(np.isfinite(sit.vt))):
        raise ChybaDat('Soubor OBJ obsahuje NaN nebo nekonečno.')
    if sit.steny.min() < 0 or sit.steny.max() >= len(sit.v):
        raise ChybaDat('Stěna OBJ odkazuje na neexistující vrchol.')
    if sit.steny_uv.min() < 0 or sit.steny_uv.max() >= len(sit.vt):
        raise ChybaDat('Stěna OBJ odkazuje na neexistující souřadnici UV.')
    return sit


def nacti_obj(cesta):
    try:
        text = _cti(cesta, MAX_OBJ).decode('utf-8')
    except UnicodeDecodeError:
        raise ChybaDat(f'Soubor {cesta} není text UTF-8.') from None
    return precti_obj(text)


def skupiny_vrcholu(data, pocet):
    """Skupiny vrcholů hm08 ({jméno: [[od, do], …]}, meze včetně) jako {jméno: pole indexů}."""
    if not isinstance(data, dict):
        raise ChybaDat('Skupiny vrcholů nejsou objekt.')
    skupiny = {}
    for jmeno, rozsahy in data.items():
        if not isinstance(rozsahy, list):
            raise ChybaDat(f'Skupina {jmeno} nemá seznam rozsahů.')
        casti = []
        for rozsah in rozsahy:
            if (not isinstance(rozsah, list) or len(rozsah) != 2
                    or not all(isinstance(c, int) and not isinstance(c, bool) for c in rozsah)
                    or not 0 <= rozsah[0] <= rozsah[1] < pocet):
                raise ChybaDat(f'Skupina {jmeno} má neplatný rozsah {rozsah!r}.')
            casti.append(np.arange(rozsah[0], rozsah[1] + 1, dtype=np.int64))
        skupiny[jmeno] = np.concatenate(casti) if casti else np.zeros(0, dtype=np.int64)
    return skupiny


def precti_target(data, pocet):
    """Target MakeHuman: gzip s řádky „index dx dy dz“ (decimetry). Vrací (indexy, posuny)."""
    try:
        with gzip.GzipFile(fileobj=io.BytesIO(data)) as proud:
            raw = proud.read(MAX_TARGET + 1)
    except (OSError, EOFError, ValueError, zlib.error) as chyba:
        raise ChybaDat(f'Target není platný gzip: {chyba}') from None
    if len(raw) > MAX_TARGET:
        raise ChybaDat('Target je po rozbalení příliš velký.')
    indexy, posuny = [], []
    try:
        for radek in raw.decode('utf-8').splitlines():
            radek = radek.strip()
            if not radek or radek.startswith('#'):
                continue
            c = radek.split()
            if len(c) != 4:
                raise ValueError(radek)
            index = int(c[0])
            if not 0 <= index < pocet:  # i obří čísla, která by přetekla int64
                raise ChybaDat('Target odkazuje na neexistující vrchol.')
            indexy.append(index)
            posuny.append((float(c[1]), float(c[2]), float(c[3])))
    except ChybaDat:
        raise
    except (UnicodeDecodeError, ValueError):
        raise ChybaDat('Řádek targetu nejde přečíst.') from None
    indexy = np.array(indexy, dtype=np.int64)
    posuny = np.array(posuny, dtype=np.float64).reshape(-1, 3)
    if not np.all(np.isfinite(posuny)) or (len(posuny) and np.abs(posuny).max() > 100):
        raise ChybaDat('Target obsahuje NaN, nekonečno nebo nepřiměřený posun.')
    return indexy, posuny


# ------------------------------------------------------------------------------- makro targety ---

def slozky_makra(nazev, hodnota):
    """Hodnota posuvníku → [(jméno složky, váha)] po částech lineárně podle UZLY_MAKRA.

    Například věk 0,45 → [('child', 0,16), ('young', 0,84)], svaly 0,5 → [('averagemuscle', 1)].
    Složky s nulovou vahou a výchozí tvar bez jména (výška a proporce 0,5) se vynechají.
    """
    uzly = UZLY_MAKRA[nazev]
    if not isinstance(hodnota, (int, float)) or not 0.0 <= hodnota <= 1.0:
        raise ChybaDat(f'Makro {nazev} = {hodnota!r} je mimo rozsah 0–1.')
    for (u0, jmeno0), (u1, jmeno1) in zip(uzly, uzly[1:]):
        if u0 <= hodnota <= u1:
            t = (hodnota - u0) / (u1 - u0)
            slozky = [(jmeno0, 1.0 - t), (jmeno1, t)]
            return [(jmeno, vaha) for jmeno, vaha in slozky if jmeno and vaha > 0.0]
    raise AssertionError('nedosažitelné')


def over_makro_json(data):
    """Ověří, že macro.json z dat odpovídá uzlům UZLY_MAKRA (jména složek a meze úseků ±0,02)."""
    try:
        makra = data['macrotargets']
        for nazev, uzly in UZLY_MAKRA.items():
            casti = makra[nazev]['parts']
            jmena = [(c['low'], c['high']) for c in casti]
            cekane = [(a[1], b[1]) for a, b in zip(uzly, uzly[1:])]
            meze_ok = all(abs(c['lowest'] - a[0]) <= 0.02 and abs(c['highest'] - b[0]) <= 0.02
                          for c, a, b in zip(casti, uzly, uzly[1:]))
            if jmena != cekane or not meze_ok:
                raise ChybaDat(f'macro.json: makro {nazev} neodpovídá pravidlům MakeHuman.')
    except (KeyError, TypeError, OverflowError):  # OverflowError: obří celé číslo v mezi úseku
        raise ChybaDat('macro.json nemá očekávanou strukturu.') from None


def makro_targety(makro, rasa=VYCHOZI_RASA):
    """Seznam (cesta pod targets/, váha) pro hodnoty makra v pevném pořadí.

    Kombinace jako v MakeHuman: rasa-pohlaví-věk, universal-pohlaví-věk-svaly-váha, výška, proporce
    a prsa (jen když makro má cupsize a firmness). Váha kombinace je součin vah složek.
    """
    slozky = {nazev: slozky_makra(nazev, hodnota) for nazev, hodnota in sorted(makro.items())}
    soucet = sum(vaha for _, vaha in rasa)
    slozky['race'] = [(jmeno, vaha / soucet) for jmeno, vaha in rasa if vaha > 0]
    seznam = []
    for nazvy, sablona in KOMBINACE:
        if any(nazev not in slozky for nazev in nazvy):
            continue  # například prsa u mužů
        kombinace = [[]]
        for nazev in nazvy:
            kombinace = [k + [s] for k in kombinace for s in slozky[nazev]]
        for prvky in kombinace:
            vaha = 1.0
            for _, w in prvky:
                vaha *= w
            seznam.append((sablona.format('-'.join(jmeno for jmeno, _ in prvky)), vaha))
    return seznam


class Targety:
    """Čtení targetů z adresáře dat s mezipamětí a záznamem otisků přečtených souborů.

    overene: otisky souborů z manifestu ({cesta v rozbaleno/: sha256}, viz otisky_manifestu). Target se
    rozebere, jen když má otisk z manifestu. otisky: slovník, do kterého se zapíše sha256 každého
    přečteného targetu pod klíčem predpona + cesta.
    """

    def __init__(self, koren, pocet, otisky, overene, predpona=''):
        self.koren = Path(koren)
        self.pocet = pocet
        self.cache = {}
        self.otisky = otisky
        self.overene = overene
        self.predpona = predpona

    def nacti(self, rel):
        """Target jako (indexy, posuny), nebo None, když soubor neexistuje (ani v manifestu)."""
        if rel not in self.cache:
            cesta = self.koren / _bezpecna_relativni(rel)
            klic = self.predpona + rel
            if not cesta.is_file():
                if klic in self.overene:
                    raise ChybaDat(f'Chybí soubor {klic} ze seznamu manifestu. Spusťte znovu stahni.py.')
                self.cache[rel] = None
            else:
                data = _cti(cesta, packy.MAX_SOUBOR)
                self.otisky[klic] = over_otisk(klic, data, self.overene)
                self.cache[rel] = precti_target(data, self.pocet)
        return self.cache[rel]

    def aplikuj(self, v, seznam):
        """Přičte targety se svými vahami. Vrátí (nové polohy, chybějící výchozí kombinace)."""
        v = v.copy()
        chybi = []
        for rel, vaha in seznam:
            target = self.nacti(rel)
            if target is None:
                if not BEZ_SOUBORU.match(rel):
                    raise ChybaDat(f'Chybí target {rel} (váha {vaha:.4f}).')
                chybi.append(rel)
                continue
            indexy, posuny = target
            np.add.at(v, indexy, vaha * posuny)
        return v, chybi


def _bezpecna_relativni(rel):
    casti = rel.split('/')
    if not rel or rel.startswith('/') or '\\' in rel or any(c in ('', '.', '..') for c in casti):
        raise ChybaDat(f'Nebezpečná cesta {rel!r}.')
    return Path(*casti)


def _sha256(data):
    return hashlib.sha256(data).hexdigest()


def otisky_manifestu(manifest):
    """Otisky použitelných souborů ze seznamu „soubory“ manifestu jako {archiv/cesta: sha256}.

    Klíč je cesta souboru ve složce rozbaleno/ (stahni.py rozbaluje do <archiv>/<cesta>).
    """
    soubory = manifest.get('soubory') if isinstance(manifest, dict) else None
    if not isinstance(soubory, list) or not soubory:
        raise ChybaDat('Manifest nemá neprázdný seznam „soubory“.')
    otisky = {}
    for polozka in soubory:
        archiv = polozka.get('archiv') if isinstance(polozka, dict) else None
        cesta = polozka.get('cesta') if isinstance(polozka, dict) else None
        otisk = polozka.get('sha256') if isinstance(polozka, dict) else None
        if not all(isinstance(x, str) for x in (archiv, cesta, otisk)) or not re.fullmatch(r'[0-9a-f]{64}', otisk):
            raise ChybaDat('Položka seznamu „soubory“ nemá archiv, cestu a sha256.')
        otisky[f'{archiv}/{cesta}'] = otisk
    return otisky


def over_otisk(rel, data, overene):
    """sha256 přečtených bajtů souboru rel. Soubor musí být v manifestu (overene) se stejným otiskem."""
    otisk = _sha256(data)
    cekany = overene.get(rel)
    if cekany is None:
        raise ChybaDat(f'Soubor {rel} není v seznamu „soubory“ manifestu. Nic z něj se nepoužije.')
    if otisk != cekany:
        raise ChybaDat(f'Soubor {rel} má otisk sha256 {otisk}, manifest čeká {cekany}. Spusťte znovu stahni.py.')
    return otisk


# ------------------------------------------------------------------------------------------ rig ---

@dataclass
class Rig:
    """Rig game_engine: kosti v topologickém pořadí, rodiče, body hlav a konců, váhy vrcholů."""

    jmena: list
    rodic: np.ndarray  # (B,) int64, −1 u kořene
    hlavy: list  # specifikace bodu ('skupina', indexy vrcholů)
    konce: list
    W: np.ndarray  # (N, B) float64, řádky se součtem 1 (nebo 0)

    def index(self, jmeno):
        return self.jmena.index(jmeno)


def _bod_rigu(spec, skupiny, pocet, kde):
    if not isinstance(spec, dict):
        raise ChybaDat(f'{kde}: bod není objekt.')
    strategie = spec.get('strategy')
    if strategie == 'CUBE':
        jmeno = spec.get('cube_name')
        skupina = skupiny.get(jmeno) if isinstance(jmeno, str) else None
        if skupina is None or not len(skupina):
            raise ChybaDat(f'{kde}: neznámá skupina {spec.get("cube_name")!r}.')
        return np.asarray(skupina, dtype=np.int64)
    if strategie in ('MEAN', 'VERTEX'):
        indexy = spec.get('vertex_indices')
        if (not isinstance(indexy, list) or not indexy
                or not all(isinstance(i, int) and not isinstance(i, bool) and 0 <= i < pocet for i in indexy)):
            raise ChybaDat(f'{kde}: neplatné indexy vrcholů.')
        return np.array(indexy, dtype=np.int64)
    raise ChybaDat(f'{kde}: neznámá strategie {strategie!r}.')


def sestav_rig(rig_data, vahy_data, skupiny, pocet):
    """Rig z rig.game_engine.json a weights.game_engine.json (ověřený, pevné pořadí kostí).

    Pořadí: kořeny podle jména, potom do hloubky, děti každé kosti podle jména.
    """
    if not isinstance(rig_data, dict) or not rig_data or len(rig_data) > 512:
        raise ChybaDat('Rig není neprázdný objekt.')
    deti = {}
    for jmeno, kost in rig_data.items():
        if not isinstance(jmeno, str) or not re.match(r'^[A-Za-z0-9_]+$', jmeno) or not isinstance(kost, dict):
            raise ChybaDat(f'Neplatná kost {jmeno!r}.')
        rodic = kost.get('parent', '')
        if not isinstance(rodic, str) or (rodic and rodic not in rig_data):
            raise ChybaDat(f'Kost {jmeno} má neznámého rodiče {rodic!r}.')
        deti.setdefault(rodic, []).append(jmeno)
    poradi, zasobnik = [], sorted(deti.get('', []), reverse=True)
    while zasobnik:
        jmeno = zasobnik.pop()
        poradi.append(jmeno)
        zasobnik.extend(sorted(deti.get(jmeno, []), reverse=True))
    if len(poradi) != len(rig_data):
        raise ChybaDat('Rig obsahuje cyklus nebo kosti bez kořene.')
    rodic = np.array([poradi.index(rig_data[j]['parent']) if rig_data[j].get('parent') else -1 for j in poradi],
                     dtype=np.int64)
    hlavy = [_bod_rigu(rig_data[j].get('head'), skupiny, pocet, f'Hlava kosti {j}') for j in poradi]
    konce = [_bod_rigu(rig_data[j].get('tail'), skupiny, pocet, f'Konec kosti {j}') for j in poradi]

    vahy = vahy_data.get('weights') if isinstance(vahy_data, dict) else None
    if not isinstance(vahy, dict):
        raise ChybaDat('Soubor vah nemá objekt „weights“.')
    W = np.zeros((pocet, len(poradi)))
    for jmeno, seznam in vahy.items():
        if jmeno not in rig_data:
            raise ChybaDat(f'Váhy pro neznámou kost {jmeno!r}.')
        if not isinstance(seznam, list):
            raise ChybaDat(f'Váhy kosti {jmeno} nejsou seznam.')
        if not seznam:
            continue
        try:
            pole = np.array(seznam, dtype=np.float64)
        except (TypeError, ValueError, OverflowError):
            raise ChybaDat(f'Váhy kosti {jmeno} nejsou dvojice čísel.') from None
        if pole.ndim != 2 or pole.shape[1] != 2 or not np.all(np.isfinite(pole)):
            raise ChybaDat(f'Váhy kosti {jmeno} nejsou dvojice čísel.')
        sloupec = pole[:, 0]
        if (np.any(sloupec != np.floor(sloupec)) or sloupec.min() < 0 or sloupec.max() >= pocet
                or pole[:, 1].min() < 0 or pole[:, 1].max() > 1.0 + 1e-6):
            raise ChybaDat(f'Váhy kosti {jmeno} mají index nebo váhu mimo rozsah.')
        np.add.at(W[:, poradi.index(jmeno)], sloupec.astype(np.int64), pole[:, 1])
    soucet = W.sum(axis=1)
    W[soucet > 0] /= soucet[soucet > 0, None]
    return Rig(jmena=poradi, rodic=rodic, hlavy=hlavy, konce=konce, W=W)


def body_kosti(rig, v):
    """Hlavy a konce kostí (B, 3) jako průměry zadaných vrcholů sítě v."""
    hlavy = np.array([v[i].mean(axis=0) for i in rig.hlavy])
    konce = np.array([v[i].mean(axis=0) for i in rig.konce])
    return hlavy, konce


def dil_kosti(jmeno):
    """Díl fyzikální postavy (index do DILY) pro kost rigu game_engine."""
    if jmeno in ('Root', 'pelvis'):
        return DILY.index('panev')
    if jmeno.startswith(('spine_', 'clavicle_')):
        return DILY.index('hrudnik')
    if jmeno in ('neck_01', 'head'):
        return DILY.index('hlava')
    strana = STRANY.get(jmeno[-2:])
    if strana is None:
        raise ChybaDat(f'Kost {jmeno} nemá stranu ani díl.')
    if jmeno.startswith('upperarm_'):
        return DILY.index(f'paze{strana}')
    if jmeno.startswith(('lowerarm_', 'hand_') + PRSTY):
        return DILY.index(f'predlokti{strana}')
    if jmeno.startswith('thigh_'):
        return DILY.index(f'stehno{strana}')
    if jmeno.startswith(('calf_', 'foot_', 'ball_')):
        return DILY.index(f'lytko{strana}')
    raise ChybaDat(f'Kost {jmeno} nepatří k žádnému dílu.')


def vahy_dilu(W, jmena):
    """Sloučí váhy kostí rigu (N, B) do 11 dílů (N, 11) a znormalizuje je."""
    W11 = np.zeros((len(W), len(DILY)))
    for j, jmeno in enumerate(jmena):
        W11[:, dil_kosti(jmeno)] += W[:, j]
    soucet = W11.sum(axis=1)
    W11[soucet > 0] /= soucet[soucet > 0, None]
    return W11


def kvantizuj_vahy(W, vlivu=4, celek=255):
    """Nejvýš `vlivu` vlivů na vrchol v u8 se součtem přesně `celek` (metoda největšího zbytku).

    Pořadí je deterministické: vlivy podle váhy sestupně, při shodě nižší index. Zbytek dostanou
    vlivy s největší desetinnou částí, při shodě ten dřív v pořadí. Nevyužitá místa mají kost 0 a váhu 0.
    Vrací (kosti, vahy), obojí (N, vlivu) uint8.
    """
    W = np.asarray(W, dtype=np.float64)
    if W.ndim != 2 or W.shape[1] > 256 or not np.all(np.isfinite(W)) or W.min() < 0:
        raise ChybaDat('Váhy pro kvantizaci musejí být konečná nezáporná matice (N, D ≤ 256).')
    n, d = W.shape
    k = min(vlivu, d)
    poradi = np.argsort(-W, axis=1, kind='stable')[:, :k]
    radky = np.arange(n)[:, None]
    w = W[radky, poradi]
    soucet = w.sum(axis=1)
    if (soucet <= 0).any():
        raise ChybaDat('Některý vrchol nemá žádnou váhu.')
    x = w / soucet[:, None] * celek
    cela = np.floor(x)
    zbyva = (celek - cela.sum(axis=1)).astype(np.int64)
    zlomky = np.argsort(-(x - cela), axis=1, kind='stable')
    pridat = np.zeros_like(cela)
    for j in range(k):
        pridat[radky[:, 0], zlomky[:, j]] += (zbyva > j)
    q = (cela + pridat).astype(np.int64)
    kosti = np.where(q > 0, poradi, 0)
    vysledek_k = np.zeros((n, vlivu), dtype=np.uint8)
    vysledek_w = np.zeros((n, vlivu), dtype=np.uint8)
    vysledek_k[:, :k] = kosti
    vysledek_w[:, :k] = q
    return vysledek_k, vysledek_w


def orizni_vahy(W, vlivu=4):
    """Plovoucí váhy omezené na `vlivu` nejsilnějších (pořadí jako kvantizuj_vahy), znovu se součtem 1."""
    W = np.asarray(W, dtype=np.float64)
    poradi = np.argsort(-W, axis=1, kind='stable')[:, :vlivu]
    vybrane = np.take_along_axis(W, poradi, axis=1)
    vysledek = np.zeros_like(W)
    np.put_along_axis(vysledek, poradi, vybrane / vybrane.sum(axis=1, keepdims=True), axis=1)
    return vysledek


def rozbal_vahy(kosti, vahy, pocet_kosti):
    """Kvantizované vlivy (N, 4) zpět na plovoucí matici (N, pocet_kosti)."""
    vysledek = np.zeros((len(kosti), pocet_kosti))
    radky = np.arange(len(kosti))
    for j in range(kosti.shape[1]):
        np.add.at(vysledek, (radky, kosti[:, j].astype(np.int64)), vahy[:, j] / 255.0)
    return vysledek


# ---------------------------------------------------------------------------------- přepózování ---

def rotace_osa(osa, uhel):
    """Rotace (3×3) o úhel v radiánech kolem osy (Rodriguesův vzorec)."""
    k = np.asarray(osa, dtype=np.float64)
    k = k / np.linalg.norm(k)
    K = np.array([[0.0, -k[2], k[1]], [k[2], 0.0, -k[0]], [-k[1], k[0], 0.0]])
    return np.eye(3) + math.sin(uhel) * K + (1.0 - math.cos(uhel)) * (K @ K)


def rotace_mezi(a, b):
    """Nejmenší rotace (3×3), která otočí směr a do směru b."""
    a = np.asarray(a, dtype=np.float64) / np.linalg.norm(a)
    b = np.asarray(b, dtype=np.float64) / np.linalg.norm(b)
    osa = np.cross(a, b)
    s = float(np.linalg.norm(osa))
    if s < 1e-12:
        if float(a @ b) > 0:
            return np.eye(3)
        kolmy = np.cross(a, [1.0, 0.0, 0.0] if abs(a[0]) < 0.9 else [0.0, 1.0, 0.0])
        return rotace_osa(kolmy, math.pi)
    return rotace_osa(osa, math.atan2(s, float(a @ b)))


def smer(ven, vpred, strana):
    """Jednotkový směr dolů skloněný o `ven` stupňů od svislice do strany (k +x u strany 1)
    a o `vpred` stupňů dopředu (+z)."""
    a, b = math.radians(ven), math.radians(vpred)
    d = np.array([math.sin(a) * strana, -math.cos(a) * math.cos(b), math.sin(b)])
    return d / np.linalg.norm(d)


def otoc(R, p):
    """p @ R.T po prvcích (bez BLAS, aby výsledek nezávisel na počtu vláken)."""
    return p[:, 0:1] * R[:, 0] + p[:, 1:2] * R[:, 1] + p[:, 2:3] * R[:, 2]


def lbs(p, W, R, t):
    """Lineární skinning: p' = Σ_j W[:, j] · (R_j p + t_j). Řádky W bez váhy zůstanou na místě."""
    p = np.asarray(p, dtype=np.float64)
    vysledek = np.zeros_like(p)
    soucet = np.zeros(len(p))
    for j in range(len(R)):
        w = W[:, j]
        maji = np.nonzero(w > 0)[0]
        if not len(maji):
            continue
        vysledek[maji] += w[maji, None] * (otoc(R[j], p[maji]) + t[j])
        soucet[maji] += w[maji]
    bez = soucet <= 0
    vysledek[~bez] /= soucet[~bez, None]
    vysledek[bez] = p[bez]
    return vysledek


@dataclass(frozen=True)
class Poza:
    """Klidová póza hry (úhly ve stupních, délky v metrech výsledného těla)."""

    paze_ven: float  # 7 muž, 9 žena
    paze_vpred: float = 2.0
    # Předloktí je o tolik blíž svislici než paže. Celá paže visí podle zadání stejně (0): při 3° se
    # u plnějších typů (M3, M4, M5, Z3) zanořily konečky prstů do stehna až o 7,8 mm.
    predlokti_ven_mene: float = 0.0
    predlokti_vpred: float = 12.0
    lytko_vpred: float = -1.0  # lýtko o 1° dozadu, koleno nepatrně vpředu
    prsty: tuple = (18.0, 28.0, 22.0)  # pokrčení článků 01, 02, 03 ukazováku až malíčku
    palec: tuple = (0.0, 10.0, 10.0)  # pokrčení článků palce
    kotnik_pod_kycli: float = 0.01  # strana · (x kotníku − x kyčle) ve výsledném těle


def poza_pro(pohlavi):
    return Poza(paze_ven=7.0 if pohlavi == 'muz' else 9.0)


def normala_dlane(rig, hlavy, strana):
    """Normála dlaně (míří na stranu dlaně) z hlav kostí ruky."""
    p = '_l' if strana == 1 else '_r'
    a = hlavy[rig.index('middle_01' + p)] - hlavy[rig.index('hand' + p)]
    b = hlavy[rig.index('index_01' + p)] - hlavy[rig.index('pinky_01' + p)]
    n = np.cross(a, b) * strana
    return n / np.linalg.norm(n)


def pozuj(rig, hlavy, konce, poza, stehno_ven):
    """Rotace a posuny kostí (R (B, 3, 3), t (B, 3)) klidové pózy: p' = R_j p + t_j.

    stehno_ven: {strana: úhel stehna od svislice ve stupních}. Páteř, krk, hlava a klíční kosti
    zůstávají, chodidla a prsty nohou drží natočení z A-pózy (chodidla drží směr).
    """
    B = len(rig.jmena)
    R = np.zeros((B, 3, 3))
    nove_hlavy = np.zeros((B, 3))
    dlan = {s: normala_dlane(rig, hlavy, s) for s in (1, -1)}
    for j, jmeno in enumerate(rig.jmena):
        rodic = rig.rodic[j]
        if rodic < 0:
            Rp, nove_hlavy[j] = np.eye(3), hlavy[j]
        else:
            Rp = R[rodic]
            nove_hlavy[j] = Rp @ (hlavy[j] - hlavy[rodic]) + nove_hlavy[rodic]
        strana = STRANY.get(jmeno[-2:], 0)
        smer_kosti = Rp @ (konce[j] - hlavy[j])
        zaklad = jmeno[:-2] if strana else jmeno
        if zaklad == 'upperarm':
            R[j] = rotace_mezi(smer_kosti, smer(poza.paze_ven, poza.paze_vpred, strana)) @ Rp
        elif zaklad == 'lowerarm':
            cil = smer(poza.paze_ven - poza.predlokti_ven_mene, poza.predlokti_vpred, strana)
            R1 = rotace_mezi(smer_kosti, cil) @ Rp
            # Dlaň k tělu: natočení kolem osy předloktí, aby normála dlaně mířila k ose těla (−strana·x).
            n = R1 @ dlan[strana]
            n = n - cil * (n @ cil)
            k = np.array([-strana, 0.0, 0.0])
            k = k - cil * (k @ cil)
            uhel = math.atan2(float(np.cross(n, k) @ cil), float(n @ k))
            R[j] = rotace_osa(cil, uhel) @ R1
        elif zaklad == 'thigh':
            R[j] = rotace_mezi(smer_kosti, smer(stehno_ven[strana], 0.0, strana)) @ Rp
        elif zaklad == 'calf':
            R[j] = rotace_mezi(smer_kosti, smer(0.0, poza.lytko_vpred, strana)) @ Rp
        elif zaklad == 'foot':
            R[j] = np.eye(3)
        elif strana and zaklad.startswith(PRSTY):
            prst, clanek = zaklad.split('_')
            uhly = poza.palec if prst == 'thumb' else poza.prsty
            uhel = uhly[int(clanek) - 1]
            n = R[rig.index('hand' + jmeno[-2:])] @ dlan[strana]
            osa = np.cross(smer_kosti, n)
            R[j] = rotace_osa(osa, math.radians(uhel)) @ Rp if uhel and np.linalg.norm(osa) > 1e-12 else Rp
        else:
            R[j] = Rp
    t = nove_hlavy - np.einsum('jab,jb->ja', R, hlavy)
    return R, t


# ------------------------------------------------------------------------------------- data typu ---

@dataclass
class Podklady:
    """Načtená a ověřená data MakeHuman společná pro všechny typy."""

    sit: ZakladniSit
    skupiny: dict
    rig: Rig
    targety: Targety
    proxy: dict  # jméno → pack.Pack
    otisky: dict  # relativní cesta → sha256 přečtených souborů

    @property
    def telo(self):
        return self.sit.vrcholy_skupin(['body'])


MPFB = Path('anny/anny/data/mpfb2')
PROXY_SLOZKA = Path('ara3d/package/assets/proxies')


def nacti_podklady(rozbaleno, overene):
    """Načte podklady z data-raw/postavy-mh/rozbaleno (složky anny/ a ara3d/).

    overene: otisky z manifestu (otisky_manifestu). Každý soubor se ověří dřív, než se rozebere.
    """
    koren = Path(rozbaleno)
    mpfb = koren / MPFB
    otisky = {}

    def precti(rel, limit=MAX_JSON):
        data = _cti(koren / rel, limit)
        klic = Path(rel).as_posix()
        otisky[klic] = over_otisk(klic, data, overene)
        return data

    try:
        sit = precti_obj(precti(MPFB / '3dobjs' / 'base.obj', MAX_OBJ).decode('utf-8'))
    except UnicodeDecodeError:
        raise ChybaDat('base.obj není text UTF-8.') from None
    pocet = len(sit.v)

    def json_(rel):
        return precti_json(precti(rel), Path(rel).as_posix())

    skupiny = skupiny_vrcholu(json_(MPFB / 'mesh_metadata' / 'basemesh_vertex_groups.json'), pocet)
    rig = sestav_rig(json_(MPFB / 'rigs' / 'standard' / 'rig.game_engine.json'),
                     json_(MPFB / 'rigs' / 'standard' / 'weights.game_engine.json'), skupiny, pocet)
    over_makro_json(json_(MPFB / 'targets' / 'macrodetails' / 'macro.json'))
    proxy = {}
    for jmeno in VSECHNY_PROXY:
        rel = PROXY_SLOZKA / f'{jmeno}.pack'
        proxy[jmeno] = packy.precti(packy.rozbal_gzip(precti(rel, packy.MAX_SOUBOR)), pocet)
    targety = Targety(mpfb / 'targets', pocet, otisky, overene, predpona=f'{MPFB.as_posix()}/targets/')
    podklady = Podklady(sit=sit, skupiny=skupiny, rig=rig, targety=targety, proxy=proxy, otisky=otisky)
    _over_strany(podklady)
    return podklady


def _over_strany(podklady):
    """Kosti *_l musejí ležet na +x (levá strana postavy = strana 1 hry), předek postavy na +z."""
    hlavy, _ = body_kosti(podklady.rig, podklady.sit.v)
    for jmeno in ('upperarm_l', 'thigh_l', 'hand_l'):
        if hlavy[podklady.rig.index(jmeno), 0] <= 0 or hlavy[podklady.rig.index(jmeno[:-2] + '_r'), 0] >= 0:
            raise ChybaDat(f'Kost {jmeno} neleží na +x: síť nemá očekávanou orientaci.')
    oci = podklady.sit.v[podklady.skupiny['joint-l-eye']].mean(axis=0)
    if oci[2] <= hlavy[podklady.rig.index('head'), 2]:
        raise ChybaDat('Oči neleží před hlavou (+z): síť nemá očekávanou orientaci.')


# Body kostry typu: jméno → (zdroj, kost nebo skupina). Strana 1 = *_l (+x), −1 = *_r.
BODY_KOSTRY = [('panev', 'pelvis'), ('pas', 'spine_01'), ('krk', 'neck_01')]
for _s, _p in ((1, '_l'), (-1, '_r')):
    BODY_KOSTRY += [(f'rameno{_s}', 'upperarm' + _p), (f'loket{_s}', 'lowerarm' + _p),
                    (f'zapesti{_s}', 'hand' + _p), (f'kycel{_s}', 'thigh' + _p),
                    (f'koleno{_s}', 'calf' + _p), (f'kotnik{_s}', 'foot' + _p)]
OCI = (('oko1', 'joint-l-eye'), ('oko-1', 'joint-r-eye'))
JMENA_KOSTRY = tuple(j for j, _ in BODY_KOSTRY) + tuple(j for j, _ in OCI) + ('temeno', 'dlan-1')


@dataclass
class Telo:
    """Výsledek pro jeden typ (všechny polohy v souřadnicích hry, metry)."""

    typ: Typ
    targety: list
    chybejici_targety: list
    hm08_a: np.ndarray  # tvar typu v A-póze, metry (souřadnice base.obj × 0,1)
    hlavy_a: np.ndarray
    konce_a: np.ndarray
    R: np.ndarray  # (B, 3, 3) rotace kostí klidové pózy
    t: np.ndarray  # (B, 3)
    meritko: float  # výsledek = meritko · (R p + t) + posun
    posun: np.ndarray
    hm08: np.ndarray  # tvar typu v klidové póze hry
    hlavy: np.ndarray
    konce: np.ndarray
    stehno_ven: dict
    kostra: dict  # jméno → (3,)
    dlan_normala: np.ndarray
    proxy_a: dict  # 'L0'/'L1' → (N, 3) v A-póze (metry, před měřítkem)
    proxy: dict  # 'L0'/'L1' → (N, 3) výsledné polohy
    dily_stred: np.ndarray = None  # (11, 3) středy kvádrů dílů z L0
    dily_rozmer: np.ndarray = None  # (11, 3)
    dily_faktor: np.ndarray = None  # (11,) použité zmenšení obalu


def vyrovnani(hm08_klid, telo_idx, hlavy, rig, vyska):
    """Měřítko a posun: temeno ve výšce `vyska`, zem y = 0, x mezi kotníky, střed kyčlí v z = 0."""
    y = hm08_klid[telo_idx, 1]
    zem, vrch = float(y.min()), float(y.max())
    meritko = vyska / (vrch - zem)
    kotniky = 0.5 * (hlavy[rig.index('foot_l')] + hlavy[rig.index('foot_r')])
    kycle = 0.5 * (hlavy[rig.index('thigh_l')] + hlavy[rig.index('thigh_r')])
    stred = np.array([kotniky[0], zem, kycle[2]])
    return meritko, -meritko * stred


def sestav_telo(podklady, typ):
    """Spočítá tvar, pózu, měřítko, proxy a kostru jednoho typu."""
    sit, rig = podklady.sit, podklady.rig
    seznam = makro_targety(typ.makro()) + list(DOPLNKOVE_TARGETY)
    v_dm, chybi = podklady.targety.aplikuj(sit.v, seznam)
    v = v_dm * DECIMETR
    hlavy_a, konce_a = body_kosti(rig, v)
    poza = poza_pro(typ.pohlavi)
    telo_idx = podklady.telo
    W_telo = rig.W[telo_idx]
    delka_stehna = {s: float(np.linalg.norm(konce_a[rig.index('thigh' + p)] - hlavy_a[rig.index('thigh' + p)]))
                    for s, p in ((1, '_l'), (-1, '_r'))}

    def uhly(meritko):
        return {s: math.degrees(math.asin(poza.kotnik_pod_kycli / (meritko * delka_stehna[s]))) for s in (1, -1)}

    # Úhel stehen závisí na výsledném měřítku a to (nepatrně) na úhlu stehen: několik kroků pevného bodu.
    meritko = 1.0
    for _ in range(8):
        stehno_ven = uhly(meritko)
        R, t = pozuj(rig, hlavy_a, konce_a, poza, stehno_ven)
        klid = np.zeros_like(v)
        klid[telo_idx] = lbs(v[telo_idx], W_telo, R, t)
        hlavy_klid = otoc_kosti(R, t, hlavy_a)
        nove, posun = vyrovnani(klid, telo_idx, hlavy_klid, rig, typ.vyska)
        hotovo = abs(nove - meritko) < 1e-13
        meritko = nove
        if hotovo:
            break
    stehno_ven = uhly(meritko)
    R, t = pozuj(rig, hlavy_a, konce_a, poza, stehno_ven)
    hm08_klid = lbs(v, rig.W, R, t)
    hlavy_klid, konce_klid = otoc_kosti(R, t, hlavy_a), otoc_kosti(R, t, konce_a)
    meritko, posun = vyrovnani(hm08_klid, telo_idx, hlavy_klid, rig, typ.vyska)

    def ven(p):
        return meritko * p + posun

    proxy_a, proxy = {}, {}
    for uroven, jmeno in PROXY[typ.pohlavi].items():
        p = podklady.proxy[jmeno]
        a = packy.napasuj(p, v_dm) * DECIMETR
        proxy_a[uroven] = a
        proxy[uroven] = ven(lbs(a, packy.prenes_vahy(p, rig.W), R, t))
    hm08 = ven(hm08_klid)
    hlavy, konce = ven(hlavy_klid), ven(konce_klid)
    kostra = {jmeno: hlavy[rig.index(kost)] for jmeno, kost in BODY_KOSTRY}
    for jmeno, skupina in OCI:
        kostra[jmeno] = hm08[podklady.skupiny[skupina]].mean(axis=0)
    nejvys = telo_idx[np.argmax(hm08[telo_idx, 1])]
    kostra['temeno'] = hm08[nejvys]
    ruka = [hlavy[rig.index(k + '_r')] for k in ('index_01', 'middle_01', 'ring_01', 'pinky_01')]
    kostra['dlan-1'] = 0.5 * (hlavy[rig.index('hand_r')] + np.mean(ruka, axis=0))
    R_ruky = R[rig.index('hand_r')]
    telo = Telo(typ=typ, targety=seznam, chybejici_targety=chybi, hm08_a=v, hlavy_a=hlavy_a, konce_a=konce_a,
                R=R, t=t, meritko=meritko, posun=posun, hm08=hm08, hlavy=hlavy, konce=konce,
                stehno_ven=stehno_ven, kostra={j: kostra[j] for j in JMENA_KOSTRY},
                dlan_normala=R_ruky @ normala_dlane(rig, hlavy_a, -1), proxy_a=proxy_a, proxy=proxy)
    return telo


def otoc_kosti(R, t, body):
    """Polohy bodů (B, 3), z nichž každý patří své kosti, po pózování."""
    return np.einsum('jab,jb->ja', R, body) + t


# ------------------------------------------------------------------------------ díly a kontroly ---

def dily_vrcholu(W11):
    """Převažující díl každého vrcholu (index do DILY, při shodě nižší)."""
    return np.argmax(W11, axis=1)


def kvadry_dilu(polohy, dil, zmenseni=0.9, podil=0.9):
    """Střed a rozměr kvádru každého dílu z obalu vrcholů s převažující vahou dílu.

    Obal (osově zarovnaný kvádr) se kolem svého středu zmenší na `zmenseni` (o 10 %), nejvýš však
    tak, aby v něm zůstal aspoň `podil` vrcholů dílu. U válcovitých dílů leží vrcholy povrchu hlavně
    u kraje obalu a rozměr × 0,9 by jich vynechal až 60 %; kvádr se pak zmenší jen o 1–5 %.
    Vrací (stred, rozmer, faktor): pole (11, 3), (11, 3) a (11,) s použitým zmenšením.
    """
    stred = np.zeros((len(DILY), 3))
    rozmer = np.zeros((len(DILY), 3))
    faktor = np.zeros(len(DILY))
    for d in range(len(DILY)):
        p = polohy[dil == d]
        if not len(p):
            raise ChybaDat(f'Díl {DILY[d]} nemá žádný vrchol.')
        mn, mx = p.min(axis=0), p.max(axis=0)
        stred[d] = 0.5 * (mn + mx)
        pul = np.maximum(0.5 * (mx - mn), 1e-12)
        # Čebyševova vzdálenost od středu v násobcích poloviny obalu: vrchol leží v obalu × f, když je ≤ f.
        vzdalenost = np.sort(np.max(np.abs(p - stred[d]) / pul, axis=1))
        nutny = vzdalenost[math.ceil(podil * len(p) - 1e-9) - 1]
        faktor[d] = max(zmenseni, nutny)
        rozmer[d] = faktor[d] * (mx - mn)
    return stred, rozmer, faktor


def podil_v_kvadrech(polohy, dil, stred, rozmer):
    """Podíl vrcholů každého dílu, které leží v jeho kvádru."""
    podil = np.zeros(len(DILY))
    for d in range(len(DILY)):
        p = polohy[dil == d]
        uvnitr = np.all(np.abs(p - stred[d]) <= 0.5 * rozmer[d] + 1e-12, axis=1)
        podil[d] = uvnitr.mean()
    return podil


def normaly_trojuhelniku(p, troj):
    a, b, c = p[troj[:, 0]], p[troj[:, 1]], p[troj[:, 2]]
    return np.cross(b - a, c - a)


def prevracene(p_a, p_klid, troj, W, R, maska=None, prah=1e-12):
    """Trojúhelníky, jejichž normála po pózování míří proti normále otočené převažující kostí.

    p_a: polohy v A-póze, p_klid: po pózování (stejné měřítko), W: váhy kostí vrcholů (N, B),
    R: rotace kostí. Vrací pole indexů převrácených trojúhelníků (jen z masky, je-li zadaná).
    """
    n_a = normaly_trojuhelniku(p_a, troj)
    n_k = normaly_trojuhelniku(p_klid, troj)
    kost = np.argmax(W[troj].sum(axis=1), axis=1)
    cekana = np.einsum('tab,tb->ta', R[kost], n_a)
    plocha = np.linalg.norm(n_a, axis=1) > prah
    spatne = (np.einsum('ta,ta->t', cekana, n_k) <= 0) & plocha
    if maska is not None:
        spatne &= maska
    return np.nonzero(spatne)[0]


def chyba_uv(proxy, uv_zakladni):
    """Odchylka UV proxy od UV kůže hm08 v rozích stěn: |uv proxy − Σ w · uv hm08[refs]|.

    uv_zakladni má jednu souřadnici UV na vrchol (ZakladniSit.uv_vrcholu). Vrchol hm08 na švu UV jich
    má víc, takže u stěn proxy na švech (paže, ruce, chodidla) vychází odchylka až 1 a p95 je 0,27–0,41.
    Medián tím ovlivněný není. Odchylku s ohledem na švy počítá chyba_uv_svy.
    """
    uv_ref = (uv_zakladni[proxy.refs] * proxy.vahy[:, :, None]).sum(axis=1)
    return np.linalg.norm(proxy.uv[proxy.steny_uv] - uv_ref[proxy.steny], axis=1)


def chyba_uv_svy(proxy, sit, kandidatu=64, davka=64):
    """Odchylka UV proxy od UV kůže hm08 s ohledem na švy, v rozích stěn (pole délky Σ velikostí stěn).

    Každá stěna proxy se porovná s afinním zobrazením UV každého z `kandidatu` trojúhelníků kůže
    (skupina „body“) s nejbližším těžištěm. UV trojúhelníku se berou z rohů jeho stěny, takže švy
    nevadí. Rohy stěny proxy se do roviny trojúhelníku promítnou barycentricky (i mimo trojúhelník)
    a jejich UV se porovná s UV proxy. Za stěnu platí trojúhelník s nejmenší největší odchylkou rohu.
    Počítá se na výchozím tvaru base.obj (proxy napasovaná na něj); UV na tvaru nezávisí.
    """
    if (proxy.velikosti_sten != 4).any():
        raise ChybaDat('Proxy těla smí mít jen čtyřúhelníky.')
    maska = sit.steny_skupin(['body'])
    q, q_uv = sit.steny[maska], sit.steny_uv[maska]
    troj = np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])
    troj_uv = np.concatenate([q_uv[:, [0, 1, 2]], q_uv[:, [0, 2, 3]]])
    A = sit.v[troj[:, 0]]
    e1, e2 = sit.v[troj[:, 1]] - A, sit.v[troj[:, 2]] - A
    m11, m12, m22 = (e1 * e1).sum(axis=1), (e1 * e2).sum(axis=1), (e2 * e2).sum(axis=1)
    det = m11 * m22 - m12 * m12
    platny = det > 1e-12 * np.maximum(m11 * m22, 1e-300)  # degenerované trojúhelníky se nepoužijí
    det = np.where(platny, det, 1.0)
    uv_a = sit.vt[troj_uv[:, 0]]
    du1, du2 = sit.vt[troj_uv[:, 1]] - uv_a, sit.vt[troj_uv[:, 2]] - uv_a
    tx, ty, tz = ((A + sit.v[troj[:, 1]] + sit.v[troj[:, 2]]) / 3.0).T
    k = min(kandidatu, len(troj))

    polohy = packy.napasuj(proxy, sit.v)
    steny = proxy.steny.reshape(-1, 4)
    uv_rohu = proxy.uv[proxy.steny_uv].reshape(-1, 4, 2)
    vysledek = np.empty((len(steny), 4))
    for z in range(0, len(steny), davka):
        f = steny[z:z + davka]
        sx, sy, sz = (polohy[f].mean(axis=1)[:, i, None] for i in range(3))
        vzdalenost = (tx - sx) ** 2 + (ty - sy) ** 2 + (tz - sz) ** 2
        kand = np.argpartition(vzdalenost, k - 1, axis=1)[:, :k]  # (S, K)
        chyby = np.empty(kand.shape + (4,))
        for roh in range(4):
            r = polohy[f[:, roh]][:, None, :] - A[kand]
            b1, b2 = (r * e1[kand]).sum(axis=2), (r * e2[kand]).sum(axis=2)
            s1 = (m22[kand] * b1 - m12[kand] * b2) / det[kand]
            s2 = (m11[kand] * b2 - m12[kand] * b1) / det[kand]
            uv = uv_a[kand] + s1[..., None] * du1[kand] + s2[..., None] * du2[kand]
            chyby[..., roh] = np.sqrt(((uv - uv_rohu[z:z + davka, None, roh]) ** 2).sum(axis=2))
        nejhorsi = np.where(platny[kand], chyby.max(axis=2), np.inf)
        nejlepsi = np.argmin(nejhorsi, axis=1)
        vysledek[z:z + davka] = chyby[np.arange(len(f)), nejlepsi]
    return vysledek.ravel()


# ---------------------------------------------------------------------- vzdálenosti a průniky ---

def vzdalenost_k_trojuhelnikum(body, A, B, C, davka=64):
    """Nejmenší vzdálenost každého bodu (P, 3) k trojúhelníkům s vrcholy A, B, C (každé (T, 3)).

    Nejbližší bod trojúhelníku podle oblastí vrcholů, hran a vnitřku (Ericson, Real-Time Collision
    Detection, 5.1.5), počítáno po složkách pro dávku bodů a všechny trojúhelníky. Bez trojúhelníků
    vrací nekonečno.
    """
    body = np.asarray(body, dtype=np.float64)
    vysledek = np.full(len(body), np.inf)
    if not len(A):
        return vysledek
    ax, ay, az = A.T
    abx, aby, abz = (B - A).T
    acx, acy, acz = (C - A).T
    for z in range(0, len(body), davka):
        px, py, pz = (body[z:z + davka, i, None] for i in range(3))
        apx, apy, apz = px - ax, py - ay, pz - az
        bpx, bpy, bpz = apx - abx, apy - aby, apz - abz
        cpx, cpy, cpz = apx - acx, apy - acy, apz - acz
        d1, d2 = abx * apx + aby * apy + abz * apz, acx * apx + acy * apy + acz * apz
        d3, d4 = abx * bpx + aby * bpy + abz * bpz, acx * bpx + acy * bpy + acz * bpz
        d5, d6 = abx * cpx + aby * cpy + abz * cpz, acx * cpx + acy * cpy + acz * cpz
        va, vb, vc = d3 * d6 - d5 * d4, d5 * d2 - d1 * d6, d1 * d4 - d3 * d2
        with np.errstate(divide='ignore', invalid='ignore'):
            jmenovatel = va + vb + vc
            s, u = vb / jmenovatel, vc / jmenovatel  # nejbližší bod q = A + s·AB + u·AC
            t_ab, t_ac = d1 / (d1 - d3), d2 / (d2 - d6)
            t_bc = (d4 - d3) / ((d4 - d3) + (d5 - d6))
        # Od oblasti s nejnižší předností k nejvyšší (vrchol A má přednost před vším).
        oblasti = (
            ((va <= 0) & (d4 - d3 >= 0) & (d5 - d6 >= 0), 1.0 - t_bc, t_bc),  # hrana BC
            ((vb <= 0) & (d2 >= 0) & (d6 <= 0), 0.0, t_ac),  # hrana AC
            ((d6 >= 0) & (d5 <= d6), 0.0, 1.0),  # vrchol C
            ((vc <= 0) & (d1 >= 0) & (d3 <= 0), t_ab, 0.0),  # hrana AB
            ((d3 >= 0) & (d4 <= d3), 1.0, 0.0),  # vrchol B
            ((d1 <= 0) & (d2 <= 0), 0.0, 0.0),  # vrchol A
        )
        for maska, s_oblast, u_oblast in oblasti:
            s, u = np.where(maska, s_oblast, s), np.where(maska, u_oblast, u)
        dx, dy, dz = apx - s * abx - u * acx, apy - s * aby - u * acy, apz - s * abz - u * acz
        vzdalenost = np.sqrt(dx * dx + dy * dy + dz * dz)
        vysledek[z:z + davka] = np.where(np.isfinite(vzdalenost), vzdalenost, np.inf).min(axis=1)
    return vysledek


def cislo_obtoceni(body, A, B, C, davka=64):
    """Číslo obtočení sítě kolem bodů (P, 3): 1 uvnitř, 0 venku (pro uzavřenou síť).

    Součet prostorových úhlů trojúhelníků (Van Oosterom a Strackee) / 4π. Trojúhelníky mají při
    pohledu zvenku vrcholy proti směru hodinových ručiček (jako proxy MakeHuman).
    """
    body = np.asarray(body, dtype=np.float64)
    vysledek = np.empty(len(body))
    for z in range(0, len(body), davka):
        px, py, pz = (body[z:z + davka, i, None] for i in range(3))
        ax, ay, az = A[:, 0] - px, A[:, 1] - py, A[:, 2] - pz
        bx, by, bz = B[:, 0] - px, B[:, 1] - py, B[:, 2] - pz
        cx, cy, cz = C[:, 0] - px, C[:, 1] - py, C[:, 2] - pz
        la = np.sqrt(ax * ax + ay * ay + az * az)
        lb = np.sqrt(bx * bx + by * by + bz * bz)
        lc = np.sqrt(cx * cx + cy * cy + cz * cz)
        det = ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)
        jmenovatel = (la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (bx * cx + by * cy + bz * cz) * la
                      + (cx * ax + cy * ay + cz * az) * lb)
        vysledek[z:z + davka] = np.arctan2(det, jmenovatel).sum(axis=1) / (2.0 * math.pi)
    return vysledek


def odstup_ruky(polohy, troj, dil, strana):
    """Znaménkový odstup ruky strany `strana` od zbytku těla v metrech (záporný = ruka je uvnitř).

    Ruka jsou vrcholy s převažujícím dílem předloktí (předloktí, dlaň a prsty), zbytek těla trojúhelníky
    bez vrcholu paže a předloktí této strany. Vrací nejmenší odstup přes vrcholy ruky: když je některý
    vrchol uvnitř těla, minus největší hloubku, jinak nejmenší vzdálenost ruky od povrchu.
    """
    ruka_dil, paze_dil = DILY.index(f'predlokti{strana}'), DILY.index(f'paze{strana}')
    ruka = polohy[dil == ruka_dil]
    zbytek = troj[~np.isin(dil[troj], (ruka_dil, paze_dil)).any(axis=1)]
    A, B, C = polohy[zbytek[:, 0]], polohy[zbytek[:, 1]], polohy[zbytek[:, 2]]
    uvnitr = cislo_obtoceni(ruka, A, B, C) > 0.5
    if uvnitr.any():
        return -float(vzdalenost_k_trojuhelnikum(ruka[uvnitr], A, B, C).max())
    # Ruka je celá venku. Stačí trojúhelníky, jejichž obal je od obalu ruky blíž než nejbližší vrchol
    # těla (horní mez výsledku); ostatní k výsledku nic nepřispějí.
    vrcholy = polohy[np.unique(zbytek)]
    horni = min(float(np.sqrt((((ruka[z:z + 64, None, :] - vrcholy) ** 2).sum(axis=2)).min()))
                for z in range(0, len(ruka), 64))
    mn, mx = ruka.min(axis=0), ruka.max(axis=0)
    t_mn = np.minimum(np.minimum(A, B), C)
    t_mx = np.maximum(np.maximum(A, B), C)
    mezera = np.maximum(np.maximum(t_mn - mx, mn - t_mx), 0.0)
    blizke = np.sqrt((mezera * mezera).sum(axis=1)) <= horni
    return float(vzdalenost_k_trojuhelnikum(ruka, A[blizke], B[blizke], C[blizke]).min())


# ------------------------------------------------------------------------------ topologie proxy ---

VEJIR = np.array([[0, 1, 2], [0, 2, 3]])
DRUHA_UHLOPRICKA = np.array([[0, 1, 3], [1, 2, 3]])


def trojuhelniky_proxy(proxy, prehodit):
    """Trojúhelníky čtyřúhelníkové proxy: stěna (a, b, c, d) dá (a, b, c) a (a, c, d), stěna
    s prehodit[stěna] druhou úhlopříčkou (a, b, d) a (b, c, d). Vrací (troj, troj_uv), pole (2F, 3)."""
    if (proxy.velikosti_sten != 4).any():
        raise ChybaDat('Proxy těla smí mít jen čtyřúhelníky.')
    q = proxy.steny.reshape(-1, 4)
    q_uv = proxy.steny_uv.reshape(-1, 4)
    vzor = np.where(np.asarray(prehodit, dtype=bool)[:, None, None], DRUHA_UHLOPRICKA, VEJIR)
    radky = np.arange(len(q))[:, None, None]
    return q[radky, vzor].reshape(-1, 3), q_uv[radky, vzor].reshape(-1, 3)


def vyber_uhlopricek(proxy, W, pozy):
    """Stěny, které se rozdělí druhou úhlopříčkou: jen ty, kde úhlopříčka 0–2 dá v některé póze
    převrácený trojúhelník (například záhyb v podpaží) a druhá úhlopříčka ne.

    pozy: seznam (polohy v A-póze, polohy v klidové póze, rotace kostí) všech typů s touto proxy.
    """
    stran = len(proxy.velikosti_sten)
    vejir, _ = trojuhelniky_proxy(proxy, np.zeros(stran, dtype=bool))
    druha, _ = trojuhelniky_proxy(proxy, np.ones(stran, dtype=bool))
    spatne_vejir = np.zeros(stran, dtype=bool)
    spatne_druha = np.zeros(stran, dtype=bool)
    for p_a, p_klid, R in pozy:
        spatne_vejir[prevracene(p_a, p_klid, vejir, W, R) // 2] = True
        spatne_druha[prevracene(p_a, p_klid, druha, W, R) // 2] = True
    return spatne_vejir & ~spatne_druha


@dataclass
class Topologie:
    """Topologie proxy společná pro všechny typy: trojúhelníky, UV a váhy dílů."""

    jmeno: str
    troj: np.ndarray  # (T, 3) indexy vrcholů
    troj_uv: np.ndarray  # (T, 3) indexy do uv
    uv: np.ndarray  # (U, 2)
    W: np.ndarray  # (N, B) váhy kostí rigu přenesené přes refs
    W11: np.ndarray  # (N, 11) váhy dílů
    kosti: np.ndarray  # (N, 4) uint8, indexy dílů
    vahy: np.ndarray  # (N, 4) uint8, součet 255
    dil: np.ndarray  # (N,) převažující díl
    prehozene: np.ndarray  # (F,) bool, stěny s druhou úhlopříčkou


def topologie_proxy(jmeno, proxy, rig, pozy):
    W = packy.prenes_vahy(proxy, rig.W)
    W11 = vahy_dilu(W, rig.jmena)
    prehozene = vyber_uhlopricek(proxy, W, pozy)
    troj, troj_uv = trojuhelniky_proxy(proxy, prehozene)
    kosti, vahy = kvantizuj_vahy(W11)
    return Topologie(jmeno=jmeno, troj=troj, troj_uv=troj_uv, uv=proxy.uv, W=W, W11=W11, kosti=kosti,
                     vahy=vahy, dil=dily_vrcholu(W11), prehozene=prehozene)


def sestav_tela(podklady, typy):
    """Všechny typy, topologie proxy a kvádry dílů. Vrací (tela {id: Telo}, topologie {proxy: Topologie})."""
    tela = {typ.id: sestav_telo(podklady, typ) for typ in typy}
    topologie = {}
    for jmeno in VSECHNY_PROXY:
        pozy = [(telo.proxy_a[uroven], telo.proxy[uroven], telo.R) for telo in tela.values()
                for uroven, proxy in PROXY[telo.typ.pohlavi].items() if proxy == jmeno]
        if pozy:
            topologie[jmeno] = topologie_proxy(jmeno, podklady.proxy[jmeno], podklady.rig, pozy)
    for telo in tela.values():
        topo = topologie[PROXY[telo.typ.pohlavi]['L0']]
        telo.dily_stred, telo.dily_rozmer, telo.dily_faktor = kvadry_dilu(telo.proxy['L0'], topo.dil)
    return tela, topologie


# ------------------------------------------------------------------------------------ kontroly ---

KOSTI_RAMENE = ('upperarm_l', 'upperarm_r', 'clavicle_l', 'clavicle_r')


def maska_ramen(rig, W, troj):
    """Trojúhelníky, jejichž některý vrchol má váhu paže nebo klíční kosti (oblast ramen a podpaží)."""
    sloupce = [rig.index(k) for k in KOSTI_RAMENE]
    return (W[:, sloupce].sum(axis=1)[troj] > 0).any(axis=1)


def kontroly_tela(podklady, telo, topologie):
    """Čísla, která hlídají testy a zpráva: výšky, kotníky, zápěstí, klouby proti rigu, kvádry, převrácení."""
    rig = podklady.rig
    k = telo.kostra
    hm = telo.hm08[podklady.telo]
    vysledek = {
        'vyska_hm08': float(hm[:, 1].max() - hm[:, 1].min()),
        'zem_hm08': float(hm[:, 1].min()),
        'kotnik_pod_kycli': [float(s * (k[f'kotnik{s}'][0] - k[f'kycel{s}'][0])) for s in (1, -1)],
        'zapesti_z': [float(k[f'zapesti{s}'][2]) for s in (1, -1)],
    }
    # Klouby kostry proti hlavám kostí spočítaným znovu ze skupin vrcholů přepózované sítě. Hlídá soulad
    # dopředné kinematiky kostí s lineárním skinningem sítě (u tuze vázaných kloubů vychází 0).
    hlavy_site, _ = body_kosti(rig, telo.hm08)
    vysledek['klouby_proti_rigu'] = {jmeno: float(np.linalg.norm(k[jmeno] - hlavy_site[rig.index(kost)]))
                                     for jmeno, kost in BODY_KOSTRY}
    vysledek['proxy'] = {}
    for uroven, jmeno in PROXY[telo.typ.pohlavi].items():
        topo = topologie[jmeno]
        p = telo.proxy[uroven]
        rameno = maska_ramen(rig, topo.W, topo.troj)
        A, B, C = p[topo.troj[:, 0]], p[topo.troj[:, 1]], p[topo.troj[:, 2]]
        # Body kostry (kromě temene, které leží na povrchu) musejí ležet uvnitř kůže proxy.
        uvnitr = cislo_obtoceni(np.array([k[j] for j in JMENA_KOSTRY]), A, B, C) > 0.5
        vysledek['proxy'][uroven] = {
            'jmeno': jmeno,
            'y_min': float(p[:, 1].min()),
            'y_max': float(p[:, 1].max()),
            'prevracene_ramena': int(len(prevracene(telo.proxy_a[uroven], p, topo.troj, topo.W, telo.R, rameno))),
            'prevracene_vse': int(len(prevracene(telo.proxy_a[uroven], p, topo.troj, topo.W, telo.R))),
            'trojuhelniku_ramen': int(rameno.sum()),
            'odstup_ruky': [odstup_ruky(p, topo.troj, topo.dil, s) for s in (1, -1)],
            'klouby_mimo_kuzi': [j for j, u in zip(JMENA_KOSTRY, uvnitr) if not u and j != 'temeno'],
        }
    topo0 = topologie[PROXY[telo.typ.pohlavi]['L0']]
    vysledek['kvadry_podil'] = podil_v_kvadrech(telo.proxy['L0'], topo0.dil, telo.dily_stred,
                                                telo.dily_rozmer).tolist()
    return vysledek
