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

- **Kroky 2 a 3 (jeden commit):** zkouška pohledu vsedě porovnává sedadla rozvržení s modelem, proto se
  rozvržení a model mění naráz.
  - `TROLLEY_CABIN`: 12,0 m, dveře [4,88, 0,54, −4,24], podběhy [3,30, −2,59], chůze −5,1 až 4,96, deset
    sedadel (u dveří −3,0, −1,9, −0,75, 1,95, 3,1; naproti −4,6, −3,0, −1,9, 1,95, 3,1).
  - Vůz z kódu: tyče sběračů a navíječe vztažené k zádi (`rear`); třetí dveře a podběhy z rozvržení.
  - Blender: `SILNICNI['trolejbus']`, sedadla po stranách (`sedadla_vozu`, `tyce_vozu`), deska řidiče jen
    na jeho straně a lišta před předními dveřmi, konce tyčí od zádi. Lehká úroveň: patky sběračů jako jeden
    kvádr a bez spodků na střeše (1 357 + 6 × 18 = 1 465 ≤ 1 475). Plná 4 095 + 6 × 78 = 4 563,
    svezení 5 931. Ostatní vozy v GLB beze změny.
  - Testy: `tram-cabin.test.js` (výkres ±5 cm, dveře, sedadla, podběh), `test_mhd.py` (dveře, kola,
    sedadla po stranách, tyče, `DNES` trolejbusu z kódu po E140: 2 358 trojúhelníků, z −6,097 až 6,029),
    `transit-model.test.js` (kola), `bus-cabin.spec.js` (přední dveře z rozvržení, výstup prostředními).
  - Náhledy z Blenderu v `docs/E140/`.

## Zbývá

4. Hra, prohlížečové zkoušky, rozpočet, snímky, protokol, README a historie.

## Otevřené otázky

- Žádné.

## Poslední zkoušky

- Krok 1: jen dokumentace, bez změny kódu.
- Kroky 2 a 3: `npm test` 944/944, `npm run test:python` 95 (1 přeskočen), `test_mhd` s Blenderem 13/13
  včetně opakovaného sestavení, lint, formát a build v pořádku. Prohlížečové zkoušky v kroku 4.
