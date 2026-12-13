"""Podklady postav MakeHuman (E144): manifest tools/postavy-mh.json a bezpečné stažení a rozbalení.

Testy běží bez sítě. Syntetické archivy ověřují, že rozbalovač odmítne celý archiv s nebezpečnou
položkou (i mimo seznam) dřív, než cokoli zapíše. Když jsou podklady rozbalené
v data-raw/postavy-mh/rozbaleno, ověří se i jejich otisky.
"""

import contextlib
import copy
import hashlib
import http.client
import io
import itertools
import json
import stat
import sys
import tarfile
import tempfile
import unittest
import warnings
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from postavy_mh import stahni  # noqa: E402

MANIFEST = ROOT / 'tools' / 'postavy-mh.json'
ROZBALENO = ROOT / 'data-raw' / 'postavy-mh' / 'rozbaleno'

# Archivy připnuté v zadání docs/codex/E144.md (část Zdroje a licence).
ARCHIVY = {
    'anny': ('https://files.pythonhosted.org/packages/5d/da/'
             'f0c21b55e0880e19dc109fc7f414447e2e78101068ebf6368ede77b1c958/anny-0.6.2-py3-none-any.whl', 47_711_600,
             'bad70bdc2be0dfa9880d60129c3a1339678f08f493184f637dc2825c3e27b8d2'),
    'ara3d': ('https://registry.npmjs.org/ara3d-data/-/ara3d-data-1.3.0.tgz', 93_128_241,
              '8e1608cc39d77438dbdfc6d4d904cc2990d8f243e43277f85b9c5034263c4db1'),
}
MPFB = 'anny/data/mpfb2/'
ANNY = ['anny-0.6.2.dist-info/METADATA', MPFB + '3dobjs/base.obj', MPFB + 'LICENSE.md',
        MPFB + 'mesh_metadata/basemesh_vertex_groups.json', MPFB + 'rigs/standard/rig.game_engine.json',
        MPFB + 'rigs/standard/weights.game_engine.json', MPFB + 'targets/macrodetails/macro.json',
        MPFB + 'targets/breast/nipple-point-decr.target.gz']
OBLECENI = ['male_casualsuit03', 'male_casualsuit04', 'male_casualsuit05', 'male_casualsuit06', 'male_elegantsuit01',
            'female_casualsuit01', 'female_casualsuit02', 'female_elegantsuit01', 'female_sportsuit01']
BOTY = ['shoes05', 'shoes04', 'shoes06']
VLASY = ['short02', 'short03', 'short04', 'long01', 'ponytail01', 'braid01', 'bob02']


def ara3d_ze_zadani():
    a = 'package/assets/'
    cesty = ['package/package.json', a + 'LICENSE.txt']
    cesty += [a + f'proxies/body_{telo}.pack' for telo in ('male1591', 'female1605', 'proxy741')]
    cesty += [a + f'proxies/outfit_{kus}.pack' for kus in OBLECENI]
    cesty += [a + f'proxies/shoes_{kus}.pack' for kus in BOTY]
    cesty += [a + f'proxies/hair_{kus}.pack' for kus in VLASY]
    cesty += [a + 'proxies/eyes_low-poly.pack', a + 'proxies/eyebrows_eyebrow001.pack',
              a + 'proxies/eyelashes_eyelashes01.pack']
    for kus in OBLECENI:
        cesty += [a + f'textures/outfit_{kus}.jpg', a + f'textures/outfit_{kus}_dye.jpg']
    cesty += [a + f'textures/outfit_{kus}.jpg' for kus in BOTY]  # boty v archivu textury _dye nemají
    for kus in VLASY:
        cesty += [a + f'textures/hair_{kus}.png', a + f'textures/hair_{kus}_dye.png']
    cesty += [a + 'textures/eyebrows_eyebrow001.png', a + 'textures/eyelashes_eyelashes01.png']
    cesty += [a + f'textures/skin_{vek}_caucasian_{pohlavi}.jpg'
              for vek in ('young', 'old') for pohlavi in ('male', 'female')]
    cesty += [a + f'textures/eyes_{barva}.png' for barva in ('brown', 'blue', 'grey')]
    return cesty


def makro_targety_dospelych():
    """Targety makro modifikátorů MakeHuman pro dospělé (věk young a old) podle pravidel macro.json."""
    t = MPFB + 'targets/'
    cesty = []
    for pohlavi, vek in itertools.product(('female', 'male'), ('young', 'old')):
        cesty += [t + f'macrodetails/{rasa}-{pohlavi}-{vek}.target.gz' for rasa in ('african', 'asian', 'caucasian')]
        for svaly, vaha in itertools.product(('minmuscle', 'averagemuscle', 'maxmuscle'),
                                             ('minweight', 'averageweight', 'maxweight')):
            zaklad = f'{pohlavi}-{vek}-{svaly}-{vaha}'
            cesty.append(t + f'macrodetails/universal-{zaklad}.target.gz')
            cesty += [t + f'macrodetails/height/{zaklad}-{vyska}.target.gz' for vyska in ('minheight', 'maxheight')]
            cesty += [t + f'macrodetails/proportions/{zaklad}-{p}.target.gz'
                      for p in ('idealproportions', 'uncommonproportions')]
            if pohlavi == 'female':
                for prsa, pevnost in itertools.product(('mincup', 'averagecup', 'maxcup'),
                                                       ('minfirmness', 'averagefirmness', 'maxfirmness')):
                    if (prsa, pevnost) != ('averagecup', 'averagefirmness'):  # průměr je výchozí tvar bez souboru
                        cesty.append(t + f'breast/{zaklad}-{prsa}-{pevnost}.target.gz')
    return cesty


def nacti_manifest():
    with open(MANIFEST, encoding='utf-8') as soubor:
        return json.load(soubor)


def otisk(data):
    return hashlib.sha256(data).hexdigest()


def soubory_ve_strome(koren):
    return sorted(str(cesta.relative_to(koren)) for cesta in Path(koren).rglob('*') if not cesta.is_dir())


OBSAH = b'obsah souboru ok.txt\n'
NENI_SOUBOR = 'není obyčejný soubor'

# Nebezpečné položky syntetických archivů: jméno → (druh, obsah nebo cíl odkazu, očekávaná hláška).
# Každá se přidá k neškodnému slozka/ok.txt a v seznamu k rozbalení není.
NEBEZPECNE_TAR = {
    '../x': ('soubor', b'mimo cil', 'obsahuje „..“'),
    '/etc/x': ('soubor', b'absolutni', 'absolutní'),
    'odkaz': (tarfile.SYMTYPE, '/etc/passwd', NENI_SOUBOR),
    'pevny': (tarfile.LNKTYPE, 'slozka/ok.txt', NENI_SOUBOR),
    'roura': (tarfile.FIFOTYPE, '', NENI_SOUBOR),
    'zarizeni': (tarfile.CHRTYPE, '', NENI_SOUBOR),
    'slozka2': (tarfile.DIRTYPE, '', NENI_SOUBOR),
    'slozka/ok.txt': ('soubor', OBSAH, 'dvakrát'),
    'velky.bin': ('soubor', b'x' * 100, 'povolených'),
}
NEBEZPECNE_ZIP = {
    '../x': ('soubor', b'mimo cil', 'obsahuje „..“'),
    '/etc/x': ('soubor', b'absolutni', 'absolutní'),
    'odkaz': ('odkaz', b'/etc/passwd', NENI_SOUBOR),
    'slozka2/': ('slozka', b'', NENI_SOUBOR),
    'sifrovany': ('sifrovany', b'tajne', NENI_SOUBOR),
    'slozka/ok.txt': ('soubor', OBSAH, 'dvakrát'),
    'velky.bin': ('soubor', b'x' * 100, 'povolených'),
}
MAX_TEST = 50  # strop velikosti v testech: ok.txt (21 B) se vejde, velky.bin ne


def tar_gz(cesta, nebezpecne=()):
    """Syntetický tar.gz se slozka/ok.txt a vybranými položkami z NEBEZPECNE_TAR."""
    with tarfile.open(cesta, 'w:gz') as balik:
        def soubor(jmeno, data):
            info = tarfile.TarInfo(jmeno)
            info.size = len(data)
            balik.addfile(info, io.BytesIO(data))

        soubor('slozka/ok.txt', OBSAH)
        for jmeno in nebezpecne:
            druh, data, _ = NEBEZPECNE_TAR[jmeno]
            if druh == 'soubor':
                soubor(jmeno, data)
            else:
                info = tarfile.TarInfo(jmeno)
                info.type = druh
                info.linkname = data
                balik.addfile(info)


def zip_(cesta, nebezpecne=()):
    """Syntetický zip se slozka/ok.txt a vybranými položkami z NEBEZPECNE_ZIP."""
    with zipfile.ZipFile(cesta, 'w') as balik:
        balik.writestr(zipfile.ZipInfo('slozka/ok.txt'), OBSAH)
        for jmeno in nebezpecne:
            druh, data, _ = NEBEZPECNE_ZIP[jmeno]
            info = zipfile.ZipInfo(jmeno)
            if druh == 'odkaz':
                info.external_attr = (stat.S_IFLNK | 0o777) << 16
            elif druh == 'slozka':
                info.external_attr = (stat.S_IFDIR | 0o755) << 16
            with warnings.catch_warnings():
                warnings.simplefilter('ignore')  # záměrně zdvojené jméno hlásí zipfile varováním
                balik.writestr(info, data)
            if druh == 'sifrovany':
                # Příznak šifrování se zapíše do centrálního adresáře až při zavření archivu.
                balik.filelist[-1].flag_bits |= 0x1


def polozka(cesta, data):
    return {'cesta': cesta, 'bytes': max(len(data), 1), 'sha256': otisk(data)}


def maly_manifest(archivy):
    """Manifest s archivy {jméno: cesta k souboru}; každý obsahuje jen slozka/ok.txt."""
    manifest = {'archivy': {}, 'soubory': [], 'verze': {'blender': '5.3.0'}}
    for jmeno, cesta in sorted(archivy.items()):
        data = Path(cesta).read_bytes()
        manifest['archivy'][jmeno] = {
            'url': f'https://priklad.invalid/{Path(cesta).name}', 'bytes': len(data), 'sha256': otisk(data),
            'licence': 'CC0-1.0', 'doklad': [{'soubor': 'slozka/ok.txt', 'citace': 'obsah souboru'}]}
        manifest['soubory'].append({'archiv': jmeno, **polozka('slozka/ok.txt', OBSAH)})
    return manifest


class ManifestTest(unittest.TestCase):
    def test_manifest_ma_platne_schema(self):
        self.assertEqual(stahni.over_manifest(nacti_manifest()), [])

    def test_archivy_jsou_pripnute_a_maji_doklad_cc0(self):
        manifest = nacti_manifest()
        self.assertEqual(sorted(manifest['archivy']), sorted(ARCHIVY))
        cesty = {(s['archiv'], s['cesta']) for s in manifest['soubory']}
        for jmeno, (url, bajty, sha) in ARCHIVY.items():
            popis = manifest['archivy'][jmeno]
            self.assertEqual((popis['url'], popis['bytes'], popis['sha256']), (url, bajty, sha), jmeno)
            self.assertEqual(popis['licence'], 'CC0-1.0')
            self.assertTrue(popis['doklad'])
            for doklad in popis['doklad']:
                self.assertIn((jmeno, doklad['soubor']), cesty)
                self.assertTrue(doklad['citace'].strip())
        self.assertEqual(manifest['verze']['blender'], '5.3.0')

    def test_soubory_jsou_seradene_relativni_a_bez_duplicit(self):
        soubory = nacti_manifest()['soubory']
        klice = [(s['archiv'], s['cesta']) for s in soubory]
        self.assertEqual(klice, sorted(klice))
        self.assertEqual(len(klice), len(set(klice)))
        for s in soubory:
            self.assertIn(s['archiv'], ARCHIVY)
            self.assertFalse(s['cesta'].startswith('/'), s['cesta'])
            self.assertNotIn('..', s['cesta'].split('/'), s['cesta'])
            self.assertRegex(s['sha256'], r'^[0-9a-f]{64}$')
            self.assertTrue(0 < s['bytes'] <= stahni.MAX_BAJTU, s['cesta'])

    def test_obsahuje_vsechny_polozky_ze_zadani(self):
        cesty = {(s['archiv'], s['cesta']) for s in nacti_manifest()['soubory']}
        for cesta in ANNY + makro_targety_dospelych():
            self.assertIn(('anny', cesta), cesty)
        for cesta in ara3d_ze_zadani():
            self.assertIn(('ara3d', cesta), cesty)
        # Z ara3d se nebere nic navíc (komunitní položky, normálové mapy, animace).
        self.assertEqual(sorted(c for a, c in cesty if a == 'ara3d'), sorted(ara3d_ze_zadani()))
        # Z anny jen složka mpfb2 a METADATA s dokladem licence, žádný kód ani data/soma.
        for archiv, cesta in cesty:
            if archiv == 'anny':
                self.assertTrue(cesta.startswith(MPFB) or cesta == 'anny-0.6.2.dist-info/METADATA', cesta)
                self.assertFalse(cesta.endswith('.py'), cesta)

    def test_nezname_klice_jsou_dovolene_a_chyby_schematu_se_hlasi(self):
        manifest = nacti_manifest()
        rozsireny = copy.deepcopy(manifest)
        rozsireny['typy'] = {'M1': {'vek': 0.45}}
        rozsireny['polozky'] = {}
        rozsireny['podoby'] = []
        self.assertEqual(stahni.over_manifest(rozsireny), [])

        def chyby(uprava):
            kopie = copy.deepcopy(manifest)
            uprava(kopie)
            return stahni.over_manifest(kopie)

        def anny(m):
            return m['archivy']['anny']

        pripady = {
            'http': lambda m: anny(m).update(url='http://pypi.org/anny.whl'),
            'nulová velikost': lambda m: anny(m).update(bytes=0),
            'krátký otisk': lambda m: anny(m).update(sha256='abc'),
            'jiná licence': lambda m: anny(m).update(licence='MIT'),
            'bez dokladu': lambda m: anny(m).pop('doklad'),
            'doklad mimo seznam': lambda m: anny(m).update(doklad=[{'soubor': 'jinde.txt', 'citace': 'CC0'}]),
            'neznámý archiv': lambda m: m['soubory'][0].update(archiv='cizi'),
            'cesta s ..': lambda m: m['soubory'][0].update(cesta='../x'),
            'absolutní cesta': lambda m: m['soubory'][0].update(cesta='/etc/x'),
            'neseřazené': lambda m: m['soubory'].reverse(),
            'duplicita': lambda m: m['soubory'].append(dict(m['soubory'][-1])),
            'příliš velký': lambda m: m['soubory'][0].update(bytes=stahni.MAX_BAJTU + 1),
            'bez verze': lambda m: m.pop('verze'),
        }
        for nazev, uprava in pripady.items():
            with self.subTest(nazev):
                self.assertNotEqual(chyby(uprava), [])

    def test_bezpecna_cesta(self):
        self.assertEqual(str(stahni.bezpecna_cesta('package/assets/LICENSE.txt')), 'package/assets/LICENSE.txt')
        for spatna in ['', '/etc/x', '../x', 'a/../../x', 'a/./b', 'a//b', 'a/', 'a\\..\\x', 'C:/x', 'a\x00b', '..']:
            with self.subTest(spatna=spatna), self.assertRaises(stahni.ChybaPodkladu):
                stahni.bezpecna_cesta(spatna)


class RozbaleniTest(unittest.TestCase):
    def setUp(self):
        self.docasna = tempfile.TemporaryDirectory()
        self.koren = Path(self.docasna.name)

    def tearDown(self):
        self.docasna.cleanup()

    def archivy(self):
        """Dva neškodné archivy (tar.gz a zip), každý jen se slozka/ok.txt."""
        vysledek = {}
        for nazev, vyrob in (('syntetika.tar.gz', tar_gz), ('syntetika.zip', zip_)):
            cesta = self.koren / nazev
            vyrob(cesta)
            vysledek[nazev] = cesta
        return vysledek

    def test_nebezpecna_polozka_mimo_seznam_odmitne_cely_archiv(self):
        """Každá nebezpečná položka zvlášť: archiv se odmítne, i když chceme jen neškodný ok.txt."""
        vyroby = (('tar.gz', tar_gz, NEBEZPECNE_TAR), ('zip', zip_, NEBEZPECNE_ZIP))
        for pripona, vyrob, nebezpecne in vyroby:
            for jmeno, (_, _, hlaska) in nebezpecne.items():
                with self.subTest(archiv=pripona, polozka=jmeno), tempfile.TemporaryDirectory() as docasna:
                    koren = Path(docasna)
                    archiv = koren / f'syntetika.{pripona}'
                    vyrob(archiv, [jmeno])
                    cil = koren / 'cil' / 'rozbaleno' / 'test'
                    with self.assertRaisesRegex(stahni.ChybaPodkladu, hlaska):
                        stahni.rozbal(archiv, [polozka('slozka/ok.txt', OBSAH)], cil, max_bajtu=MAX_TEST)
                    # Nevznikl žádný soubor ani složka: ani v cíli (kontrola předchází zápisu), ani vedle něj.
                    self.assertEqual(soubory_ve_strome(koren), [archiv.name])
                    self.assertFalse((koren / 'cil').exists())

    def test_vsechny_nebezpecne_polozky_naraz_a_bez_seznamu(self):
        for pripona, vyrob, nebezpecne in (('tar.gz', tar_gz, NEBEZPECNE_TAR), ('zip', zip_, NEBEZPECNE_ZIP)):
            with self.subTest(archiv=pripona):
                archiv = self.koren / f'syntetika.{pripona}'
                vyrob(archiv, [jmeno for jmeno in nebezpecne if jmeno != 'slozka/ok.txt'])
                cil = self.koren / ('cil-' + pripona)
                for polozky in ([polozka('slozka/ok.txt', OBSAH)], []):
                    with self.assertRaises(stahni.ChybaPodkladu):
                        stahni.rozbal(archiv, polozky, cil)
                self.assertFalse(cil.exists())

    def test_nebezpecna_cesta_v_seznamu_se_odmitne(self):
        for nazev, archiv in self.archivy().items():
            for jmeno in ('../x', '/etc/x', 'a/../x'):
                with self.subTest(archiv=nazev, polozka=jmeno):
                    cil = self.koren / 'cil'
                    with self.assertRaises(stahni.ChybaPodkladu):
                        stahni.rozbal(archiv, [polozka('slozka/ok.txt', OBSAH), polozka(jmeno, b'x')], cil)
                    self.assertFalse(cil.exists())

    def test_spatny_otisk_souboru_neprojde_a_nezanecha_soubor(self):
        for nazev, archiv in self.archivy().items():
            with self.subTest(archiv=nazev):
                cil = self.koren / ('cil-' + nazev)
                spatna = dict(polozka('slozka/ok.txt', OBSAH), sha256='0' * 64)
                with self.assertRaisesRegex(stahni.ChybaPodkladu, 'sha256'):
                    stahni.rozbal(archiv, [spatna], cil)
                self.assertEqual(soubory_ve_strome(cil), [])

    def test_chybejici_a_prilis_velky_soubor(self):
        for nazev, archiv in self.archivy().items():
            with self.subTest(archiv=nazev):
                cil = self.koren / ('cil-' + nazev)
                with self.assertRaisesRegex(stahni.ChybaPodkladu, 'chybí'):
                    stahni.rozbal(archiv, [polozka('slozka/ok.txt', OBSAH), polozka('neni.txt', b'x')], cil)
                with self.assertRaisesRegex(stahni.ChybaPodkladu, 'povolených'):
                    stahni.rozbal(archiv, [polozka('slozka/ok.txt', OBSAH)], cil, max_bajtu=4)
                self.assertFalse(cil.exists())

    def test_cil_pres_odkaz_se_odmitne(self):
        archiv = self.archivy()['syntetika.zip']
        venku = self.koren / 'venku'
        venku.mkdir()
        cil = self.koren / 'cil'
        cil.mkdir()
        (cil / 'slozka').symlink_to(venku, target_is_directory=True)
        with self.assertRaises(stahni.ChybaPodkladu):
            stahni.rozbal(archiv, [polozka('slozka/ok.txt', OBSAH)], cil)
        self.assertEqual(list(venku.iterdir()), [])

    def test_spatny_otisk_archivu_zastavi_vse_pred_rozbalenim(self):
        archivy = dict(zip(('a', 'b'), self.archivy().values()))
        for vada in ('sha256', 'bytes'):
            with self.subTest(vada=vada):
                manifest = maly_manifest(archivy)
                manifest['archivy']['b'][vada] = '0' * 64 if vada == 'sha256' else 3
                cil = self.koren / ('cil-' + vada)
                with self.assertRaisesRegex(stahni.ChybaPodkladu, 'Nic se nerozbalí'):
                    stahni.zpracuj(manifest, cil, mistni=archivy, vypis=lambda _: None)
                # Archiv a je v pořádku, ale rozbalení začne až po ověření všech archivů.
                self.assertEqual(soubory_ve_strome(cil / 'rozbaleno') if (cil / 'rozbaleno').exists() else [], [])
                self.assertNotIn(archivy['b'].name, [p.name for p in (cil / 'zdroje').glob('*')])

    def test_spravny_archiv_se_rozbali_a_otisky_sedi(self):
        archivy = dict(zip(('a', 'b'), self.archivy().values()))
        manifest = maly_manifest(archivy)
        cil = self.koren / 'cil'
        souhrn = stahni.zpracuj(manifest, cil, mistni=archivy, vypis=lambda _: None)
        self.assertEqual(souhrn, {'a': {'souboru': 1, 'zapsano': 1, 'navic': 0},
                                  'b': {'souboru': 1, 'zapsano': 1, 'navic': 0}})
        for jmeno in archivy:
            self.assertEqual(otisk((cil / 'rozbaleno' / jmeno / 'slozka' / 'ok.txt').read_bytes()), otisk(OBSAH))
        self.assertEqual(soubory_ve_strome(cil / 'zdroje'), sorted(p.name for p in archivy.values()))
        # Druhý běh nic nepřepisuje.
        souhrn = stahni.zpracuj(manifest, cil, mistni=archivy, vypis=lambda _: None)
        self.assertEqual([s['zapsano'] for s in souhrn.values()], [0, 0])
        # Starý soubor a zbytek po přerušeném zápisu se ohlásí, ale nesmažou.
        (cil / 'rozbaleno' / 'a' / 'stary.txt').write_bytes(b'z minula')
        (cil / 'rozbaleno' / 'a' / 'slozka' / '.ok.txt.abc.part').write_bytes(b'ok')
        (cil / 'rozbaleno' / 'a' / 'odkaz').symlink_to(cil / 'zdroje', target_is_directory=True)
        self.assertEqual(stahni.soubory_mimo_seznam(cil / 'rozbaleno' / 'a', manifest['soubory']),
                         ['odkaz', 'slozka/.ok.txt.abc.part', 'stary.txt'])
        hlasky = []
        souhrn = stahni.zpracuj(manifest, cil, mistni=archivy, vypis=hlasky.append)
        self.assertEqual([s['navic'] for s in souhrn.values()], [3, 0])
        self.assertTrue(any('3 souborů mimo seznam, například odkaz' in hlaska for hlaska in hlasky), hlasky)
        self.assertTrue((cil / 'rozbaleno' / 'a' / 'stary.txt').is_file())
        self.assertEqual(stahni.soubory_mimo_seznam(cil / 'neni', manifest['soubory']), [])

    def test_prikazova_radka_hlasi_chybu_cesky_a_nenulovym_kodem(self):
        archivy = dict(zip(('a', 'b'), self.archivy().values()))
        manifest = maly_manifest(archivy)
        cesta_manifestu = self.koren / 'manifest.json'
        volby = ['--manifest', str(cesta_manifestu), '--cil', str(self.koren / 'cil')]
        volby += [f'--archiv={jmeno}={cesta}' for jmeno, cesta in archivy.items()]
        vystup, chyby = io.StringIO(), io.StringIO()
        cesta_manifestu.write_text(json.dumps(manifest), encoding='utf-8')
        with contextlib.redirect_stdout(vystup), contextlib.redirect_stderr(chyby):
            self.assertEqual(stahni.main(volby), 0)
        self.assertIn('Hotovo: všechny archivy', vystup.getvalue())
        (self.koren / 'cil' / 'rozbaleno' / 'a' / 'stary.txt').write_bytes(b'z minula')
        with contextlib.redirect_stdout(vystup), contextlib.redirect_stderr(chyby):
            self.assertEqual(stahni.main(volby), 0)
        self.assertIn('soubory navíc', vystup.getvalue())
        manifest['archivy']['a']['sha256'] = 'f' * 64
        cesta_manifestu.write_text(json.dumps(manifest), encoding='utf-8')
        with contextlib.redirect_stdout(vystup), contextlib.redirect_stderr(chyby):
            self.assertEqual(stahni.main(volby), 1)
            self.assertEqual(stahni.main(volby[:4] + ['--archiv', 'cizi=/neni']), 1)
        self.assertIn('Chyba: Archiv', chyby.getvalue())
        self.assertIn('Neznámý archiv cizi', chyby.getvalue())


class StazeniTest(unittest.TestCase):
    def test_stazeni_overi_otisk_a_podruhe_nestahuje(self):
        data = b'archiv' * 1000
        popis = {'url': 'https://priklad.invalid/balik.tgz', 'bytes': len(data), 'sha256': otisk(data)}
        dotazy = []

        def otevri(pozadavek, timeout, context):
            dotazy.append((pozadavek.full_url, pozadavek.get_header('User-agent'), timeout))
            return io.BytesIO(data)

        with tempfile.TemporaryDirectory() as docasna:
            zdroje = Path(docasna) / 'zdroje'
            cesta = stahni.priprav_archiv('a', popis, zdroje, otevri=otevri, vypis=lambda _: None)
            self.assertEqual(cesta, zdroje / 'balik.tgz')
            self.assertEqual(cesta.read_bytes(), data)
            self.assertEqual(dotazy, [(popis['url'], stahni.USER_AGENT, 120)])
            stahni.priprav_archiv('a', popis, zdroje, otevri=otevri, vypis=lambda _: None)
            self.assertEqual(len(dotazy), 1)

    def test_vadne_stazeni_nezanecha_soubor_a_vypadek_se_opakuje(self):
        data = b'archiv' * 1000
        with tempfile.TemporaryDirectory() as docasna:
            cil = Path(docasna) / 'balik.tgz'
            with self.assertRaisesRegex(stahni.ChybaPodkladu, 'sha256'):
                stahni.stahni('https://priklad.invalid/balik.tgz', cil, len(data), '0' * 64,
                              otevri=lambda *a, **k: io.BytesIO(data))
            with self.assertRaisesRegex(stahni.ChybaPodkladu, 'delší'):
                stahni.stahni('https://priklad.invalid/balik.tgz', cil, 10, otisk(data[:10]),
                              otevri=lambda *a, **k: io.BytesIO(data))
            self.assertEqual(list(Path(docasna).iterdir()), [])

            odpovedi = [OSError('spojení přerušeno'), io.BytesIO(data)]

            def otevri(*_, **__):
                odpoved = odpovedi.pop(0)
                if isinstance(odpoved, Exception):
                    raise odpoved
                return odpoved

            cekani = []
            stahni.stahni('https://priklad.invalid/balik.tgz', cil, len(data), otisk(data), otevri=otevri,
                          cekej=cekani.append)
            self.assertEqual(cil.read_bytes(), data)
            self.assertEqual(cekani, [1])
            with self.assertRaisesRegex(stahni.ChybaPodkladu, 'https'):
                stahni.stahni('http://priklad.invalid/balik.tgz', cil, len(data), otisk(data))

    def test_preruseny_prenos_se_opakuje_a_hlasi_cesky(self):
        data = b'archiv' * 1000

        class PrerusenaOdpoved(io.BytesIO):
            # Tak se chová HTTPResponse.read, když se přenos po částech přeruší.
            def read(self, *_):
                raise http.client.IncompleteRead(b'arch', 10)

        pripady = {
            'IncompleteRead': lambda: PrerusenaOdpoved(),
            'zkrácená odpověď': lambda: io.BytesIO(data[:100]),
        }
        for nazev, vadna in pripady.items():
            with self.subTest(nazev), tempfile.TemporaryDirectory() as docasna:
                cil = Path(docasna) / 'balik.tgz'
                odpovedi = [vadna(), io.BytesIO(data)]
                cekani = []
                stahni.stahni('https://priklad.invalid/balik.tgz', cil, len(data), otisk(data),
                              otevri=lambda *_, **__: odpovedi.pop(0), cekej=cekani.append)
                self.assertEqual(cil.read_bytes(), data)
                self.assertEqual(cekani, [1])
                # Když se přenos nepovede ani na třetí pokus, skončí česká chyba a nezůstane žádný soubor.
                cil.unlink()
                cekani = []
                with self.assertRaisesRegex(stahni.ChybaPodkladu, 'nepodařilo stáhnout'):
                    stahni.stahni('https://priklad.invalid/balik.tgz', cil, len(data), otisk(data),
                                  otevri=lambda *_, **__: vadna(), cekej=cekani.append)
                self.assertEqual(cekani, [1, 2])
                self.assertEqual(list(Path(docasna).iterdir()), [])

    def test_jiny_otisk_ani_delsi_obsah_se_neopakuje(self):
        data = b'archiv' * 1000
        pripady = {'otisk': (len(data), '0' * 64), 'delší': (10, otisk(data[:10]))}
        for nazev, (bajty, ocekavany) in pripady.items():
            with self.subTest(nazev), tempfile.TemporaryDirectory() as docasna:
                dotazy = []

                def otevri(*_, **__):
                    dotazy.append(1)
                    return io.BytesIO(data)

                with self.assertRaises(stahni.ChybaPodkladu):
                    stahni.stahni('https://priklad.invalid/balik.tgz', Path(docasna) / 'balik.tgz', bajty,
                                  ocekavany, otevri=otevri, cekej=lambda _: None)
                self.assertEqual(len(dotazy), 1)


class RozbalenePodkladyTest(unittest.TestCase):
    def test_rozbalene_podklady_sedi_s_manifestem(self):
        manifest = nacti_manifest()
        for jmeno, popis in sorted(manifest['archivy'].items()):
            with self.subTest(archiv=jmeno):
                koren = ROZBALENO / jmeno
                if not koren.is_dir():
                    self.skipTest(f'Archiv {jmeno} není rozbalený (python3 -I tools/postavy_mh/stahni.py).')
                soubory = [s for s in manifest['soubory'] if s['archiv'] == jmeno]
                # Ve složce není nic navíc: žádný soubor ze starší verze seznamu ani zbytek „.part“.
                self.assertEqual(soubory_ve_strome(koren), sorted(s['cesta'] for s in soubory))
                for s in soubory:
                    cesta = koren / s['cesta']
                    self.assertFalse(cesta.is_symlink(), cesta)
                    self.assertEqual(cesta.stat().st_size, s['bytes'], cesta)
                    self.assertEqual(stahni.sha256_souboru(cesta), s['sha256'], cesta)
                # Citace dokladu licence je doslova v souboru (bez ohledu na zalomení řádků).
                for doklad in popis['doklad']:
                    text = ' '.join((koren / doklad['soubor']).read_text(encoding='utf-8').split())
                    self.assertIn(' '.join(doklad['citace'].split()), text, doklad['soubor'])


if __name__ == '__main__':
    unittest.main()
