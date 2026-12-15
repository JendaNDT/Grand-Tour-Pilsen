"""Podklady profesí z Microsoft Rocketbox (E145): manifest tools/postavy-rb.json a bezpečné stažení.

Testy běží bez sítě: stahování zkouší podvržené odpovědi. Když jsou podklady stažené
v data-raw/postavy-rb/zdroje, ověří se i jejich otisky a odkazy FBX na textury.
"""

import copy
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tools'))
from postavy_rb import stahni  # noqa: E402

MANIFEST = ROOT / 'tools' / 'postavy-rb.json'
ZDROJE = ROOT / 'data-raw' / 'postavy-rb' / 'zdroje'
REVIZE = '0943055db6ec570bcef9f2c8b41c9e5467c808f9'

# Výběr ze zadání docs/codex/E145.md (část Výběr postav).
VYBER = {
    'policista1': ('Police_Male_03', 'policie', 'muz'),
    'policista2': ('Police_Male_01', 'policie', 'muz'),
    'policistka': ('Security_Female_01', 'policie', 'zena'),
    'delnik1': ('Construction_Male_02', 'delnik', 'muz'),
    'delnik2': ('Construction_Male_04', 'delnik', 'muz'),
    'delnik3': ('Construction_Male_07', 'delnik', 'muz'),
    'delnik4': ('Construction_Male_08', 'delnik', 'muz'),
    'delnice': ('Construction_Female_01', 'delnik', 'zena'),
    'ridic': ('Pilot_Male_03', 'ridic', 'muz'),
    'ridicka': ('Pilot_Female_01', 'ridic', 'zena'),
}


def otisk(data):
    return hashlib.sha256(data).hexdigest()


def nacti():
    return json.loads(MANIFEST.read_text(encoding='utf-8'))


def zaznam(cesta, data):
    return {'cesta': cesta, 'bajty': len(data), 'sha256': otisk(data)}


def maly_manifest(soubory):
    """Manifest s jednou postavou a malými soubory pro testy stahování.

    soubory: slovník cesta → bajty; první je FBX, licence je zvlášť pod klíčem 'LICENSE.md'.
    """
    slozka = 'Assets/Avatars/Professions/Pilot_Male_03/'
    fbx = soubory[slozka + 'Export/Pilot_Male_03.fbx']
    textury = stahni.textury_ve_fbx(fbx)
    return {
        'repozitar': stahni.REPOZITAR,
        'revize': REVIZE,
        'adresa': stahni.adresa(REVIZE),
        'licence': 'MIT',
        'licence_soubor': zaznam('LICENSE.md', soubory['LICENSE.md']),
        'poznamka': 'test',
        'postavy': {'ridic': {
            'zaklad': 'Pilot_Male_03', 'role': 'ridic', 'pohlavi': 'muz', 'textury_fbx': textury,
            'soubory': [zaznam(c, d) for c, d in soubory.items() if c != 'LICENSE.md'],
        }},
    }


SLOZKA = 'Assets/Avatars/Professions/Pilot_Male_03/'
FBX = b'Kaydara FBX Binary\x00..m167_body_color.tga..m167_body_normal.tga..m167_head_color.tga..' * 50
SOUBORY = {
    SLOZKA + 'Export/Pilot_Male_03.fbx': FBX,
    SLOZKA + 'Textures/m167_body_color.tga': b'telo' * 400,
    SLOZKA + 'Textures/m167_head_color.tga': b'hlava' * 300,
    'LICENSE.md': b'MIT License\n',
}


class ManifestTest(unittest.TestCase):
    def test_manifest_ma_platne_schema_a_pripnutou_revizi(self):
        manifest = stahni.nacti_manifest(MANIFEST)
        self.assertEqual(manifest['revize'], REVIZE)
        self.assertEqual(manifest['adresa'],
                         f'https://raw.githubusercontent.com/microsoft/Microsoft-Rocketbox/{REVIZE}/')
        self.assertEqual(manifest['licence'], 'MIT')
        self.assertEqual(manifest['licence_soubor']['cesta'], 'LICENSE.md')

    def test_vyber_odpovida_zadani(self):
        postavy = nacti()['postavy']
        self.assertEqual(sorted(postavy), sorted(VYBER))
        for klic, (zaklad, role, pohlavi) in VYBER.items():
            with self.subTest(klic):
                p = postavy[klic]
                self.assertEqual((p['zaklad'], p['role'], p['pohlavi']), (zaklad, role, pohlavi))
                self.assertEqual(p['soubory'][0]['cesta'], f'Assets/Avatars/Professions/{zaklad}/Export/{zaklad}.fbx')

    def test_stahuje_se_jen_barevne_textury_bez_pistole(self):
        for klic, p in nacti()['postavy'].items():
            with self.subTest(klic):
                jmena = [z['cesta'].rsplit('/', 1)[-1] for z in p['soubory'][1:]]
                self.assertEqual(jmena, stahni.chtene_textury(p['textury_fbx']))
                self.assertTrue(all(j.endswith('_color.tga') and '_pistol_' not in j for j in jmena))
                # Každá postava má aspoň tělo a hlavu.
                self.assertTrue(any('_body_' in j for j in jmena) and any('_head_' in j for j in jmena))
        # Pistole je v modelech tří postav pro policii; její textury se nestahují.
        pistole = sorted(k for k, p in nacti()['postavy'].items() if any('_pistol_' in t for t in p['textury_fbx']))
        self.assertEqual(pistole, ['policista1', 'policista2', 'policistka'])

    def test_chyby_schematu_se_hlasi(self):
        zaklad = nacti()

        def chyby(uprava):
            manifest = copy.deepcopy(zaklad)
            uprava(manifest)
            return ' '.join(stahni.over_manifest(manifest))

        self.assertEqual(stahni.over_manifest(zaklad), [])
        fbx = zaklad['postavy']['ridic']['soubory'][0]['cesta']
        slozka = fbx.rsplit('/Export/', 1)[0]
        pripady = {
            'revize jako větev': (lambda m: m.update(revize='master'), 'Revize'),
            'zkrácená revize': (lambda m: m.update(revize=REVIZE[:7]), 'Revize'),
            'adresa jinam': (lambda m: m.update(adresa='https://priklad.invalid/'), 'Adresa'),
            'jiná licence': (lambda m: m.update(licence='CC-BY-NC'), 'Licence'),
            'neznámý klíč': (lambda m: m.update(navic=1), 'klíče'),
            'licence jinde': (lambda m: m['licence_soubor'].update(cesta='docs/LICENSE.md'), 'LICENSE.md'),
            'cesta ven': (lambda m: m['postavy']['ridic']['soubory'][1].update(cesta='../../etc/passwd'), '..'),
            'absolutní cesta': (lambda m: m['postavy']['ridic']['soubory'][1].update(cesta='/etc/passwd'),
                                'absolutní'),
            'zpětné lomítko': (lambda m: m['postavy']['ridic']['soubory'][1].update(
                cesta=slozka + '\\Textures\\m167_body_color.tga'), 'lomítko'),
            'normálová mapa': (lambda m: m['postavy']['ridic']['soubory'].append(
                {'cesta': slozka + '/Textures/m167_body_normal.tga', 'bajty': 1, 'sha256': '0' * 64}),
                'barevná textura'),
            'textura pistole': (lambda m: m['postavy']['policista1']['soubory'].append(
                {'cesta': 'Assets/Avatars/Professions/Police_Male_03/Textures/m172_pistol_color.tga',
                 'bajty': 1, 'sha256': '0' * 64}), 'barevná textura'),
            'mimika místo FBX': (lambda m: m['postavy']['ridic']['soubory'][0].update(
                cesta=fbx.replace('.fbx', '_facial.fbx')), 'hlavní FBX'),
            'soubor cizí postavy': (lambda m: m['postavy']['ridic']['soubory'].append(
                dict(m['postavy']['ridicka']['soubory'][1])), 'Textures postavy'),
            'chybí barevná textura': (lambda m: m['postavy']['ridic']['soubory'].pop(), 'chybí barevné textury'),
            'dvakrát stejný soubor': (lambda m: m['postavy']['ridic']['soubory'].append(
                dict(m['postavy']['ridic']['soubory'][1])), 'dvakrát'),
            'špatný otisk': (lambda m: m['postavy']['ridic']['soubory'][1].update(sha256='ABC'), 'sha256'),
            'nulová velikost': (lambda m: m['postavy']['ridic']['soubory'][1].update(bajty=0), 'velikost'),
            'neznámá role': (lambda m: m['postavy']['ridic'].update(role='hasic'), 'role'),
            'neznámé pohlaví': (lambda m: m['postavy']['ridic'].update(pohlavi='x'), 'pohlaví'),
            'cizí základ': (lambda m: m['postavy']['ridic'].update(zaklad='../Pilot'), 'základ'),
            'neseřazené textury': (lambda m: m['postavy']['ridic']['textury_fbx'].reverse(), 'seřazený'),
            'klíč s velkými písmeny': (lambda m: m['postavy'].update(Ridic=m['postavy'].pop('ridic')), 'klíč'),
        }
        for nazev, (uprava, ocekavane) in pripady.items():
            with self.subTest(nazev):
                self.assertIn(ocekavane, chyby(uprava))

    def test_nacteni_vadneho_manifestu_hlasi_cesky(self):
        with tempfile.TemporaryDirectory() as docasna:
            cesta = Path(docasna) / 'm.json'
            cesta.write_text('{', encoding='utf-8')
            with self.assertRaisesRegex(stahni.ChybaPodkladu, 'nejde načíst'):
                stahni.nacti_manifest(cesta)
            cesta.write_text('{}', encoding='utf-8')
            with self.assertRaisesRegex(stahni.ChybaPodkladu, 'není v pořádku'):
                stahni.nacti_manifest(cesta)

    def test_vyber_jedne_postavy(self):
        manifest = nacti()
        popisy = [popis for popis, _ in stahni.zaznamy(manifest, 'ridic')]
        self.assertEqual(popisy, ['licence', 'ridic', 'ridic', 'ridic'])
        souboru = sum(len(p['soubory']) for p in manifest['postavy'].values())
        self.assertEqual(len(stahni.zaznamy(manifest)), 1 + souboru)
        with self.assertRaisesRegex(stahni.ChybaPodkladu, 'v manifestu není'):
            stahni.zaznamy(manifest, 'hasic')


class OdkazyFbxTest(unittest.TestCase):
    def test_textury_ve_fbx(self):
        data = b'\x00m101_body_color.tga\x00C:\\cesta\\m101_head_color.tga\x00m101_body_color.tga\x00neni.png'
        self.assertEqual(stahni.textury_ve_fbx(data), ['m101_body_color.tga', 'm101_head_color.tga'])

    def test_neshoda_odkazu_se_ohlasi(self):
        manifest = maly_manifest(SOUBORY)
        with tempfile.TemporaryDirectory() as docasna:
            zdroje = Path(docasna)
            for cesta, data in SOUBORY.items():
                (zdroje / cesta).parent.mkdir(parents=True, exist_ok=True)
                (zdroje / cesta).write_bytes(data)
            stahni.over_odkazy_fbx(manifest, zdroje)
            manifest['postavy']['ridic']['textury_fbx'] = ['m167_body_color.tga']
            with self.assertRaisesRegex(stahni.ChybaPodkladu, 'FBX odkazuje'):
                stahni.over_odkazy_fbx(manifest, zdroje)


class StazeniTest(unittest.TestCase):
    def test_maly_manifest_je_platny(self):
        self.assertEqual(stahni.over_manifest(maly_manifest(SOUBORY)), [])

    def test_stazeni_overi_otisky_a_podruhe_nestahuje(self):
        manifest = maly_manifest(SOUBORY)
        dotazy = []

        def otevri(pozadavek, timeout, context):
            dotazy.append((pozadavek.full_url, pozadavek.get_header('User-agent'), timeout))
            return io.BytesIO(SOUBORY[pozadavek.full_url[len(manifest['adresa']):]])

        vypis = []
        with tempfile.TemporaryDirectory() as docasna:
            stahni.zpracuj(manifest, docasna, otevri=otevri, vypis=vypis.append)
            zdroje = Path(docasna) / 'zdroje'
            for cesta, data in SOUBORY.items():
                self.assertEqual((zdroje / cesta).read_bytes(), data)
            self.assertEqual(sorted(u for u, _, _ in dotazy), sorted(manifest['adresa'] + c for c in SOUBORY))
            self.assertTrue(all(a == stahni.USER_AGENT and t == 120 for _, a, t in dotazy))
            stahni.zpracuj(manifest, docasna, otevri=otevri, vypis=vypis.append)
            self.assertEqual(len(dotazy), len(SOUBORY))
            self.assertIn('Ověřeno 4 souborů', vypis[-1])

    def test_spatny_obsah_se_odmitne_a_nezanecha_soubor(self):
        manifest = maly_manifest(SOUBORY)
        with tempfile.TemporaryDirectory() as docasna:
            with self.assertRaisesRegex(stahni.ChybaPodkladu, 'sha256'):
                stahni.zpracuj(manifest, docasna, otevri=lambda *_, **__: io.BytesIO(b'x' * 12),
                               vypis=lambda _: None)
            zdroje = Path(docasna) / 'zdroje'
            self.assertEqual([p for p in zdroje.rglob('*') if p.is_file()], [])

    def test_vypadek_a_zkraceny_prenos_se_opakuji(self):
        data = SOUBORY['LICENSE.md']
        z = zaznam('LICENSE.md', data)
        url = stahni.adresa(REVIZE) + 'LICENSE.md'
        with tempfile.TemporaryDirectory() as docasna:
            cil = Path(docasna) / 'LICENSE.md'
            odpovedi = [OSError('spojení přerušeno'), io.BytesIO(data[:3]), io.BytesIO(data)]

            def otevri(*_, **__):
                odpoved = odpovedi.pop(0)
                if isinstance(odpoved, Exception):
                    raise odpoved
                return odpoved

            cekani = []
            stahni.stahni_soubor(url, cil, z, otevri=otevri, cekej=cekani.append)
            self.assertEqual(cil.read_bytes(), data)
            self.assertEqual(cekani, [1, 2])
            cil.unlink()
            with self.assertRaisesRegex(stahni.ChybaPodkladu, 'nepodařilo stáhnout'):
                stahni.stahni_soubor(url, cil, z, otevri=lambda *_, **__: io.BytesIO(data[:3]),
                                     cekej=lambda _: None)
            self.assertEqual(list(Path(docasna).iterdir()), [])

    def test_jen_https_na_raw_githubusercontent(self):
        z = zaznam('LICENSE.md', b'x')
        with tempfile.TemporaryDirectory() as docasna:
            for url in ('http://raw.githubusercontent.com/x/LICENSE.md', 'https://priklad.invalid/LICENSE.md',
                        'https://raw.githubusercontent.com.priklad.invalid/LICENSE.md'):
                with self.subTest(url), self.assertRaisesRegex(stahni.ChybaPodkladu, 'raw.githubusercontent.com'):
                    stahni.stahni_soubor(url, Path(docasna) / 'a', z, otevri=lambda *_, **__: io.BytesIO(b'x'))

    def test_kopie_z_mistni_slozky_a_ohlaseni_ciziho_souboru(self):
        manifest = maly_manifest(SOUBORY)
        with tempfile.TemporaryDirectory() as docasna:
            zdroj = Path(docasna) / 'klon'
            for cesta, data in SOUBORY.items():
                (zdroj / cesta).parent.mkdir(parents=True, exist_ok=True)
                (zdroj / cesta).write_bytes(data)
            cil = Path(docasna) / 'cil'
            (cil / 'zdroje' / SLOZKA / 'Textures').mkdir(parents=True)
            (cil / 'zdroje' / SLOZKA / 'Textures' / 'm167_body_normal.tga').write_bytes(b'n')

            def nestahuj(*_, **__):
                raise AssertionError('Při kopii ze složky se nemá stahovat.')

            vypis = []
            stahni.zpracuj(manifest, cil, zdroj=zdroj, otevri=nestahuj, vypis=vypis.append)
            for cesta, data in SOUBORY.items():
                self.assertEqual((cil / 'zdroje' / cesta).read_bytes(), data)
            self.assertTrue(any('m167_body_normal.tga není v manifestu' in r for r in vypis))

            # Pozměněný soubor v místní složce se nezkopíruje.
            (zdroj / SLOZKA / 'Textures' / 'm167_head_color.tga').write_bytes(b'jine' * 375)
            (cil / 'zdroje' / SLOZKA / 'Textures' / 'm167_head_color.tga').unlink()
            with self.assertRaisesRegex(stahni.ChybaPodkladu, 'sha256'):
                stahni.zpracuj(manifest, cil, zdroj=zdroj, otevri=nestahuj, vypis=lambda _: None)
            self.assertFalse((cil / 'zdroje' / SLOZKA / 'Textures' / 'm167_head_color.tga').exists())

    def test_prikazova_radka_hlasi_chybu_cesky_a_nenulovym_kodem(self):
        with tempfile.TemporaryDirectory() as docasna:
            cesta = Path(docasna) / 'm.json'
            cesta.write_text('[]', encoding='utf-8')
            chyby = io.StringIO()
            puvodni = sys.stderr
            sys.stderr = chyby
            try:
                kod = stahni.main(['--manifest', str(cesta), '--cil', docasna])
            finally:
                sys.stderr = puvodni
            self.assertEqual(kod, 1)
            self.assertIn('Chyba: Manifest není v pořádku', chyby.getvalue())


class StazenePodkladyTest(unittest.TestCase):
    def test_stazene_podklady_sedi_s_manifestem(self):
        if not ZDROJE.is_dir():
            self.skipTest('Podklady nejsou stažené (python3 -I tools/postavy_rb/stahni.py).')
        manifest = stahni.nacti_manifest(MANIFEST)
        for popis, z in stahni.zaznamy(manifest):
            with self.subTest(popis=popis, cesta=z['cesta']):
                stahni.over_soubor(stahni.cil_souboru(ZDROJE, z['cesta']), z)
        stahni.over_odkazy_fbx(manifest, ZDROJE)
        self.assertEqual(stahni.soubory_mimo_seznam(manifest, ZDROJE), [])
        self.assertIn(b'MIT License', (ZDROJE / 'LICENSE.md').read_bytes())
        self.assertIn(b'Copyright (c) 2020 Microsoft', (ZDROJE / 'LICENSE.md').read_bytes())


class ZpravaBlenderTest(unittest.TestCase):
    """Zpráva o podkladech z Blenderu (python s bpy 5.3.0 v proměnné BLENDER_PYTHON)."""

    def test_zprava_o_podkladech(self):
        if not os.environ.get('BLENDER_PYTHON'):
            self.skipTest('Blender není k dispozici (nastav BLENDER_PYTHON).')
        if not ZDROJE.is_dir():
            self.skipTest('Podklady nejsou stažené (python3 -I tools/postavy_rb/stahni.py).')
        with tempfile.TemporaryDirectory() as docasna:
            (Path(docasna) / 'zdroje').symlink_to(ZDROJE, target_is_directory=True)
            skript = str(ROOT / 'tools' / 'blender' / 'postavy_rb.py')
            vysledek = subprocess.run([os.environ['BLENDER_PYTHON'], '-I', skript, '--zprava', '--cil', docasna],
                                      capture_output=True, text=True, cwd=ROOT)
            self.assertEqual(vysledek.returncode, 0, vysledek.stdout[-2000:] + vysledek.stderr[-2000:])
            zprava = json.loads((Path(docasna) / 'zprava-podklady.json').read_text(encoding='utf-8'))
        self.assertEqual(zprava['revize'], REVIZE)
        self.assertEqual(sorted(zprava['postavy']), sorted(VYBER))
        for klic, p in zprava['postavy'].items():
            with self.subTest(klic):
                # Export FBX má jen jednu síť v plném rozlišení (hipoly) a kostru Bip01 s 80 kostmi.
                self.assertEqual(p['kosti'], 80)
                self.assertEqual(len(p['site']), 1)
                sit = p['site'][0]
                self.assertIn('_hipoly_', sit['jmeno'])
                self.assertTrue(7000 <= sit['trojuhelniky'] <= 13000, sit['trojuhelniky'])
                self.assertEqual(sit['uv'], 1)
                self.assertTrue(1.6 <= p['vyska_site'] <= 1.95, p['vyska_site'])
                jmena = [m['jmeno'].split('_', 1)[1] for m in sit['materialy']]
                self.assertEqual(jmena[:2], ['body', 'head'])
                self.assertEqual(sum(m['trojuhelniky'] for m in sit['materialy']), sit['trojuhelniky'])


if __name__ == '__main__':
    unittest.main()
