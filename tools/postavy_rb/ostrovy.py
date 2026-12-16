"""Ostrovy UV a výběr trojúhelníků k vynechání (E145, kroky 2 a 3).

Čisté funkce s numpy, které používá Blender (`tools/blender/postavy_rb.py`) i úpravy textur.
Ostrov je souvislá skupina trojúhelníků jednoho materiálu, které sdílejí rohy se stejným vrcholem
i stejnými souřadnicemi UV (šev UV ostrovy odděluje).

Pravidla vynechání (`vynechat` v `tools/postavy_rb/upravy.json`) jsou seznam pro každou postavu:

- `{"material": "f168_hat"}` vynechá všechny trojúhelníky materiálu (čepice řidičky);
- `{"material": "m167_head", "ostrovy": [[u, v], …]}` vynechá ostrovy materiálu, které obsahují
  některý ze zadaných bodů UV (čepice řidiče v síti hlavy, výložky na ramenou). Každý bod musí
  zasáhnout aspoň jeden ostrov, jinak je pravidlo chybné.
"""

import numpy as np

PRESNOST_UV = 1e-5


class ChybaOstrovu(ValueError):
    """Pravidlo vynechání nesedí na síť (neznámý materiál, bod mimo ostrovy)."""


def ostrovy(troj, uv, presnost=PRESNOST_UV):
    """Číslo ostrova každého trojúhelníku (T,): nejmenší index trojúhelníku v ostrově.

    troj (T, 3) indexy vrcholů, uv (T, 3, 2) souřadnice UV rohů.
    """
    troj = np.asarray(troj, dtype=np.int64)
    T = len(troj)
    if not T:
        return np.zeros(0, dtype=np.int64)
    klice = np.concatenate([troj.reshape(-1, 1),
                            np.round(np.asarray(uv, dtype=np.float64).reshape(-1, 2) / presnost).astype(np.int64)],
                           axis=1)
    _, kod = np.unique(klice, axis=0, return_inverse=True)
    kod = kod.reshape(-1)
    roh = np.repeat(np.arange(T), 3)
    stitek = np.arange(T)
    while True:
        nejmensi = np.full(kod.max() + 1, T, dtype=np.int64)
        np.minimum.at(nejmensi, kod, stitek[roh])
        novy = np.minimum(stitek, nejmensi[kod].reshape(T, 3).min(axis=1))
        novy = novy[novy]
        if np.array_equal(novy, stitek):
            return stitek
        stitek = novy


def trojuhelniky_s_bodem(uv, bod, tolerance=1e-9):
    """Indexy trojúhelníků (T, 3, 2), jejichž UV obsahuje bod (u, v)."""
    uv = np.asarray(uv, dtype=np.float64)
    a, b, c = uv[:, 0], uv[:, 1], uv[:, 2]
    p = np.asarray(bod, dtype=np.float64)

    def vektorovy(x, y, z):
        return (y[..., 0] - x[..., 0]) * (z[..., 1] - x[..., 1]) - (y[..., 1] - x[..., 1]) * (z[..., 0] - x[..., 0])

    plocha = vektorovy(a, b, c)
    s1, s2, s3 = vektorovy(p, b, c), vektorovy(a, p, c), vektorovy(a, b, p)
    znamenko = np.sign(plocha)[:, None] * np.stack([s1, s2, s3], axis=1)
    uvnitr = (np.abs(plocha) > 0) & np.all(znamenko >= -tolerance, axis=1)
    return np.nonzero(uvnitr)[0]


def maska_vynechani(pravidla, materialy, troj, uv, material):
    """Logická maska (T,) trojúhelníků k vynechání podle pravidel jedné postavy."""
    material = np.asarray(material)
    maska = np.zeros(len(material), dtype=bool)
    for pravidlo in pravidla:
        jmeno = pravidlo['material']
        if jmeno not in materialy:
            raise ChybaOstrovu(f'Materiál {jmeno} v síti není.')
        vybrane = np.nonzero(material == materialy.index(jmeno))[0]
        if 'ostrovy' not in pravidlo:
            maska[vybrane] = True
            continue
        cislo = ostrovy(np.asarray(troj)[vybrane], np.asarray(uv)[vybrane])
        for bod in pravidlo['ostrovy']:
            zasah = trojuhelniky_s_bodem(np.asarray(uv)[vybrane], bod)
            if not len(zasah):
                raise ChybaOstrovu(f'Bod {bod} materiálu {jmeno} neleží v žádném ostrově.')
            maska[vybrane[np.isin(cislo, cislo[zasah])]] = True
    return maska
