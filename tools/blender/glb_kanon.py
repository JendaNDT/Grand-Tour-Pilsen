"""Společný zápis GLB pro modely z Blenderu: pevné pořadí vrcholů, trojúhelníků a bufferu.

Exportér glTF v Blenderu občas vypíše vrcholy nebo trojúhelníky v jiném pořadí a otisk souboru by se při
každém sestavení měnil. prepis_kanonicky() soubor přečte a zapíše znovu tak, aby stejný model dal vždy
stejné bajty. Modul nepotřebuje Blender, stačí čistý Python.
"""

import json
import struct

SLOZKY = {5121: 'B', 5123: 'H', 5125: 'I', 5126: 'f'}
VELIKOST = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
# Pořadí atributů v souboru. Přístřešek z E133 má polohy a normály, věž katedrály polohy a souřadnice atlasu,
# postavy z E136 navíc druhé souřadnice textury s vahami kloubů.
ATRIBUTY = (('POSITION', 'VEC3'), ('NORMAL', 'VEC3'), ('TEXCOORD_0', 'VEC2'), ('TEXCOORD_1', 'VEC2'))


def nacti_glb(cesta):
    with open(cesta, 'rb') as soubor:
        data = soubor.read()
    delka_json = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20 : 20 + delka_json]), data[20 + delka_json + 8 :]


def cti_pristup(popis, binarni, index):
    pristup = popis['accessors'][index]
    pohled = popis['bufferViews'][pristup['bufferView']]
    sirka = VELIKOST[pristup['type']]
    kde = pohled.get('byteOffset', 0) + pristup.get('byteOffset', 0)
    cisla = struct.unpack_from('<%d%s' % (pristup['count'] * sirka, SLOZKY[pristup['componentType']]), binarni, kde)
    return [cisla[i : i + sirka] for i in range(0, len(cisla), sirka)] if sirka > 1 else list(cisla)


def prepis_kanonicky(cesta, cela_uv=False, doplnky=None):
    """Přepíše GLB do pevného tvaru: seřazené vrcholy a trojúhelníky, vlastní rozložení bufferu.

    Tvar, normály, souřadnice textury, materiály ani jména dílů se nezmění. cela_uv: první souřadnice
    textury nesou jen malá celá čísla (auta z E138) a zapíšou se jako 16bitová celá čísla místo čísel
    s plovoucí čárkou; soubor je tak o čtyři bajty na vrchol menší. doplnky: {jméno uzlu: extras}
    s pomocnými daty pro hru (stanoviště řidiče vozů MHD z E147).
    """
    popis, binarni = nacti_glb(cesta)
    buffer = bytearray()
    pohledy, pristupy = [], []

    def pridej(hodnoty, fmt, typ, slozka, cil, meze=False, normalizovane=False):
        while len(buffer) % 4:
            buffer.append(0)
        plocha = [c for h in hodnoty for c in (h if isinstance(h, tuple) else (h,))]
        pohled = {'buffer': 0, 'byteOffset': len(buffer), 'byteLength': len(plocha) * struct.calcsize(fmt)}
        pohled['target'] = cil
        buffer.extend(struct.pack('<%d%s' % (len(plocha), fmt), *plocha))
        pohledy.append(pohled)
        pristup = {'bufferView': len(pohledy) - 1, 'componentType': slozka, 'count': len(hodnoty), 'type': typ}
        if normalizovane:
            pristup['normalized'] = True
        if meze:
            pristup['min'] = [min(h[i] for h in hodnoty) for i in range(3)]
            pristup['max'] = [max(h[i] for h in hodnoty) for i in range(3)]
        pristupy.append(pristup)
        return len(pristupy) - 1

    site = []
    for sit in popis['meshes']:
        casti = []
        for cast in sit['primitives']:
            jmena = [(jmeno, typ) for jmeno, typ in ATRIBUTY if jmeno in cast['attributes']]
            sloupce = [cti_pristup(popis, binarni, cast['attributes'][jmeno]) for jmeno, _ in jmena]
            indexy = cti_pristup(popis, binarni, cast['indices'])
            puvodni = list(zip(*sloupce))
            vrcholy = sorted(set(puvodni))
            nove = {v: i for i, v in enumerate(vrcholy)}
            stare = [nove[v] for v in puvodni]
            trojice = []
            for i in range(0, len(indexy), 3):
                t = tuple(stare[j] for j in indexy[i : i + 3])
                k = t.index(min(t))
                trojice.append(t[k:] + t[:k])
            trojice.sort()
            fmt, slozka = ('H', 5123) if len(vrcholy) < 65536 else ('I', 5125)
            atributy = {}
            for poradi, (jmeno, typ) in enumerate(jmena):
                hodnoty = [v[poradi] for v in vrcholy]
                if cela_uv and jmeno == 'TEXCOORD_0':
                    cela = [tuple(int(round(c)) for c in h) for h in hodnoty]
                    if any(abs(c - round(c)) > 1e-4 or not 0 <= round(c) < 65536 for h in hodnoty for c in h):
                        raise ValueError('souřadnice textury nejsou malá celá čísla')
                    atributy[jmeno] = pridej(cela, 'H', typ, 5123, 34962, normalizovane=True)
                    continue
                atributy[jmeno] = pridej(hodnoty, 'f', typ, 5126, 34962, meze=jmeno == 'POSITION')
            nova = {
                'attributes': atributy,
                'indices': pridej([c for t in trojice for c in t], fmt, 'SCALAR', slozka, 34963),
            }
            if 'material' in cast:
                nova['material'] = cast['material']
            casti.append(nova)
        site.append({'name': sit['name'], 'primitives': casti})
    while len(buffer) % 4:
        buffer.append(0)
    novy = {
        'asset': popis['asset'],
        'scene': 0,
        'scenes': popis['scenes'],
        'nodes': [dict(uzel, extras=doplnky[uzel['name']]) if doplnky and uzel.get('name') in doplnky else uzel for uzel in popis['nodes']],
        'meshes': site,
        'accessors': pristupy,
        'bufferViews': pohledy,
        'buffers': [{'byteLength': len(buffer)}],
    }
    if 'materials' in popis:
        novy['materials'] = popis['materials']
    text = json.dumps(novy, ensure_ascii=False, separators=(',', ':'), sort_keys=True).encode('utf-8')
    text += b' ' * (-len(text) % 4)
    celkem = 12 + 8 + len(text) + 8 + len(buffer)
    with open(cesta, 'wb') as soubor:
        soubor.write(struct.pack('<4sII', b'glTF', 2, celkem))
        soubor.write(struct.pack('<I4s', len(text), b'JSON') + text)
        soubor.write(struct.pack('<I4s', len(buffer), b'BIN\x00') + bytes(buffer))
