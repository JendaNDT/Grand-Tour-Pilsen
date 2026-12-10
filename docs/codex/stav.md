# Stav etapy E140 · Trolejbus 26Tr se třemi dveřmi

Zadání: [E140](E140.md). Větev `claude/pensive-mccarthy-s9gyvl`, od `c6be9bc` (sloučená E139).

## Hotovo

- **Krok 1:** zadání a rozbor.
  - Autor vybral opravu celého boku podle skutečnosti: troje dveře, nápravy na skutečných místech
    a přeskládaná sedadla, v modelu z Blenderu i ve voze z kódu.
  - Rozvržení odměřené z výkresu boku v produktovém listu Škoda Group (12,0 m = 1 444 bodů obrazu):
    dveře +4,88, +0,54 a −4,24 m, nápravy +3,30 a −2,59 m. Hra dnes: 11,8 m, dveře +3,9 a −1,5 m,
    nápravy +2,52 a −3,36 m (převis vpředu a vzadu prohozený).
  - Hra počítá z rozvržení nástup (jen předními dveřmi, E62), výstup, frontu cestujících u předních dveří,
    sedadla a uličku; model z Blenderu má hodnoty opsané a `tests/test_mhd.py` je hlídá.

## Zbývá

2. Rozvržení v `tram-cabin.js`, vůz z kódu a testy v Node.
3. Model trolejbusu v Blenderu, test v Pythonu, náhledy.
4. Hra, prohlížečové zkoušky, rozpočet, snímky, protokol, README a historie.

## Otevřené otázky

- Žádné.

## Poslední zkoušky

- Krok 1: jen dokumentace, bez změny kódu.
