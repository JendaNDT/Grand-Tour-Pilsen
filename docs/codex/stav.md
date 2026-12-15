# Stav rozpracované etapy: E145 (policisté a modely profesí z Rocketboxu)

Zadání: [E145](E145.md). Větev: `claude/stoic-carson-cveem2`. Po kroku 5 se čeká na schválení
náhledů autorem.

## Kroky

| krok | stav |
| --- | --- |
| 1. Podklady | hotovo |
| 2. Převod v Blenderu | hotovo |
| 3. Úpravy textur | zbývá |
| 4. Pošťák | zbývá |
| 5. Náhledy pro autora (pak čekat) | zbývá |
| 6.–12. | po schválení náhledů |

## Krok 1: podklady

- `tools/postavy-rb.json`: Rocketbox na revizi `0943055db6ec570bcef9f2c8b41c9e5467c808f9`
  (2. 10. 2022), licence MIT (`LICENSE.md`, 1 066 B, „Copyright (c) 2020 Microsoft“). U každé postavy
  hlavní FBX a barevné textury `*_color.tga`, na které FBX odkazuje, bez pistole. Celkem 41 souborů,
  asi 305 MB, v `data-raw/postavy-rb/zdroje/`.
- `tools/postavy_rb/stahni.py`: ověří manifest, stáhne soubory z `raw.githubusercontent.com` (nebo je
  zkopíruje volbou `--zdroj` z klonu), ověří velikost a sha256, porovná odkazy FBX na textury
  se seznamem a ohlásí cizí soubory. Používá funkce stahovače E144.
- `tools/blender/postavy_rb.py --zprava` zapíše `data-raw/postavy-rb/zprava-podklady.json`.
- Testy `tests/test_postavy_rb_zdroje.py` (17): schéma, výběr podle zadání, odmítnutí cizí
  revize, adresy, nebezpečné cesty, normálové mapy, textury pistole, `_facial.fbx`, souboru
  jiné postavy a chybějící barevné textury, stahování s podvrženými odpověďmi, opakování
  po výpadku, kopie ze složky, skutečné otisky a zpráva z Blenderu (s `BLENDER_PYTHON`).

### Zpráva o podkladech (Blender 5.3.0)

Všechny postavy mají kostru Bip01 s 80 kostmi (včetně mimiky a prstů), jednu síť a jednu vrstvu UV.
Postava stojí v póze A (paže asi 45° pod vodorovnou). Muži sdílejí jednu kostru, ženy druhou.

| klíč | základ | trojúhelníky | materiály (trojúhelníky) | výška sítě |
| --- | --- | --- | --- | --- |
| policista1 | Police_Male_03 | 12 445 | tělo 4 662, hlava 3 590, výstroj 3 646, pistole 547 | 1,856 m |
| policista2 | Police_Male_01 | 8 687 | tělo 4 160, hlava 3 294, výstroj 686, pistole 547 | 1,811 m |
| policistka | Security_Female_01 | 8 973 | tělo 4 613, hlava 3 393, pistole 547, čepice 420 | 1,739 m |
| delnik1 | Construction_Male_02 | 8 152 | tělo 4 174, hlava 3 138, přilba 840 | 1,842 m |
| delnik2 | Construction_Male_04 | 9 988 | tělo 4 390, hlava 3 122, přilba 840, nářadí 1 636 | 1,847 m |
| delnik3 | Construction_Male_07 | 8 058 | tělo 4 156, hlava 3 062, přilba 840 | 1,839 m |
| delnik4 | Construction_Male_08 | 8 474 | tělo 4 604, hlava 3 030, přilba 840 | 1,833 m |
| delnice | Construction_Female_01 | 8 662 | tělo 4 609, hlava 3 213, přilba 840 | 1,772 m |
| ridic | Pilot_Male_03 | 7 816 | tělo 4 148, hlava 3 668 | 1,855 m |
| ridicka | Pilot_Female_01 | 8 288 | tělo 4 440, hlava 3 210, čepice 638 | 1,778 m |

Barevné textury těla a hlavy mají 2048 × 2048 (TGA). Výstroj, přilby, čepice a nářadí mají
vlastní textury.

## Krok 2: převod

- `tools/blender/postavy_rb.py --site`: načte FBX, odebere modifikátor kostry (síť v klidové póze
  Bip01), zapíše plnou síť `H` a úrovně L0/L1/L2 z Decimate COLLAPSE se symetrií podle x
  do `data-raw/postavy-rb/mezi/bpy-<klíč>.npz` (polohy, trojúhelníky, UV rohů, materiál, váhy 80 kostí).
  Blender interpoluje váhy při zjednodušení. Deset postav za 18 s.
- `tools/postavy_rb/prevod.py`: osy Blenderu na osy hry, přepózování z A-pózy LBS vahami Bip01
  se stejnými cíli jako E144 (`telo.Poza`), výška z postavy (ořez 1,60–1,90 m), počátek mezi kotníky,
  sloučení vah do 11 dílů a kvantizace (4 vlivy, součet 255), kostra pro `character-skeleton.js`
  a kvádry dílů z L0. Volné vrcholy bez trojúhelníku (u dvou dělníků 5) vynechá. Prsty drží
  pokrčení z podkladu. Výstup `prevod-<klíč>.npz` a `prevod-zprava.json`.
- Body kostry: pánev = hlava `Pelvis`, pas = `Spine`, krk = `Neck`, oči = `LEye`/`REye`, temeno =
  nejvyšší vrchol materiálu hlavy (bez přileb a samostatných čepic, u řidiče i s čepicí).
- Výsledek: výška se změní o 2–3 mm (narovnání nohou), kotník přesně 1 cm vně pod kyčlí,
  předloktí se kvůli dlani pootočí jen o 3,2° (muži) a 3,6° (ženy), kostra je souměrná.
- Odchylka úrovní od plné sítě (95. percentil): L0 0,6–2,0 mm, L1 2,5–4,9 mm, L2 6,5–11,3 mm.
  Největší odchylky (do 46 mm na L2) jsou na prstech a nářadí.
- Textury jsou RGB bez alfy, vlasy jsou plná geometrie: alfa test není potřeba na žádné úrovni.
- Testy `tests/test_postavy_rb_prevod.py` (12): díly kostí včetně mimiky, cíle pózy na umělé
  kostře, ořez výšky, vyrovnání, volné vrcholy, odmítnutí starého výsledku Blenderu, celý převod
  umělé postavy, kritéria zadání na uložených výsledcích všech 10 postav a dvojí převod s Blenderem
  se shodnými bajty.

## Odchylky od zadání

- **Úrovně jen z plné sítě.** FBX v `Export/` obsahují jen síť `hipoly` (7 816–12 445 trojúhelníků).
  Sítě `midpoly`, `lowpoly` a `ultralowpoly` jsou jen ve zdrojích 3ds Max (`.max`), které Blender
  nepřečte. Všechny tři úrovně proto vzniknou zjednodušením (Decimate) z `hipoly` se zachováním
  švů UV. Odchylka tvaru je v části Krok 2.
- **Zbraň mimo pouzdro** v podkladech není, nic se nevynechává.
- **Pistole** není samostatná síť, ale materiál ve stejné síti. U všech tří postav policie je
  v pouzdře u boku (výška 0,7–1,1 m), takže zůstane. Její textura se nestahuje, dostane jednolitou
  tmavou barvu.

## Otevřené otázky (pro náhledy v kroku 5)

- Řidič `Pilot_Male_03` má čepici v síti a textuře hlavy (samostatný materiál nemá). Zadání chce
  čepici odstranit. Když pod ní nejsou vlasy, přebarví se na tmavomodrou bez znaku a rozhodne autor.
- Řidička `Pilot_Female_01` má čepici jako samostatný materiál. Po odstranění se ověří vlasy pod ní.

## Prostředí

- Blender: `bpy` 5.3.0 v `/home/user/venv-e145` (Python 3.13, Pillow 12.3.0, numpy 2.5.5).
  Testy s Blenderem: `BLENDER_PYTHON=/home/user/venv-e145/bin/python`.

## Poslední testy (krok 2)

- `npm test`: 1 030 v pořádku. `npm run build`, `lint` a `format:check` v pořádku.
- `npm run test:python` s `BLENDER_PYTHON`: 311 v pořádku, 34 přeskočených (chybějící data
  nebo program `blender`).
