# Stav rozpracované etapy: E145 (policisté a modely profesí z Rocketboxu)

Zadání: [E145](E145.md). Větev: `claude/stoic-carson-cveem2`. Po kroku 5 se čeká na schválení
náhledů autorem.

## Kroky

| krok | stav |
| --- | --- |
| 1. Podklady | hotovo |
| 2. Převod v Blenderu | hotovo |
| 3. Vynechání částí a úpravy textur | hotovo |
| 4. Pošťák | rozpracováno (kód a testy hotové, chybí kontrola na datech E144) |
| 5. Náhledy pro autora (pak čekat) | zbývá |
| 6.–12. | po schválení náhledů |

## Krok 1: podklady

- `tools/postavy-rb.json`: Rocketbox na revizi `0943055db6ec570bcef9f2c8b41c9e5467c808f9`
  (2. 10. 2022), licence MIT (`LICENSE.md`, 1 066 B, „Copyright (c) 2020 Microsoft“). U každé postavy
  hlavní FBX a barevné textury `*_color.tga`, na které FBX odkazuje, bez pistole. Celkem 41 souborů,
  asi 305 MB, v `data-raw/postavy-rb/zdroje/`.
- `tools/postavy_rb/stahni.py` stáhne a ověří soubory (velikost, sha256, odkazy FBX na textury).
  Testy `tests/test_postavy_rb_zdroje.py` (17).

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

## Krok 3: vynechání částí a úpravy textur

- `tools/postavy_rb/upravy.json`: část `vynechat` (Blender odebere části sítě před zjednodušením)
  a `textury` (34 úprav ve 13 texturách: 21 výplní, 2 zacelení, 11 přebarvení).
- Vynechá se: výložky s pruhy (policista 1, řidič, řidička), čepice řidiče (12 ostrovů textury
  hlavy, pod ní jsou vlasy) a čepice řidičky (samostatný materiál, pod ní drdol). Ostrov UV vybere
  bod v UV (`tools/postavy_rb/ostrovy.py`). Díry po výložkách zacelí `holes_fill`, otevřených hran
  nepřibude (policista 1 55 → 55, řidiči 60 → 36).
- Texturu materiálu určí odkaz v uzlech Blenderu, ne jméno materiálu (`m172_equpiment`).
- `tools/postavy_rb/upravy.py`: výplň (posunuté texely a rovina rozdílu barev z prstence okolí),
  zacelení (harmonická interpolace) a přebarvení v CIE Lab (průměr výběru = cílová barva, záhyby
  zůstanou). Výplň i její zdroj leží v ostrovech UV aspoň z 95 % (nejméně 95,9 %), přebarvení aspoň
  z 50 % (nejméně 54,1 %). Výstup `data-raw/postavy-rb/upravene/`, výřezy před a po
  `docs/E145/upravy/` (34 JPEG, 1,5 MB, největší 85 kB).
- Odstíny k posouzení: policie tmavomodrá `#1f2a44`, košile policisty 2 `#a9bfd6`, řidiči košile
  `#b7cde3` a kalhoty `#2e3440`. Pryč jsou POLICE, SECURITY, vlajka, znak, štítky výrobce
  a nápis FUNK. Zůstaly reflexní pruhy policie, klip vysílačky na rameni policisty 1 a drobný nápis
  „Rocket“ na metru dělníka 2.
- Testy `tests/test_postavy_rb_upravy.py` (18), mimo jiné výřez ke každé úpravě, mnohoúhelníky
  v ostrovech UV, shoda zprávy se vstupy, stejné bajty při opakování a chybějící vynechané části.
  Testy odhalily dvě chyby: měkká mez u L 0 a C 0 brala černé a šedé texely jen napůl a maska ostrovů
  nezalamovala u a v zvlášť. Obě jsou opravené.
- Známé vady: na L2 drobná červená skvrna na čepici a tváři policisty 1 a policistky (šev UV při
  zjednodušení) a tmavá ústa řidiče. Pistole nemá texturu, dostane jednolitou barvu.

## Krok 4: pošťák (rozpracováno)

- `src/entities/character-mh.js`: `podobaPostaka(v)` (24 variant, liché ženy, každý z 12 typů dvakrát),
  muž `casualsuit05`, žena `female_casualsuit01`, účesy jen ty, se kterými smí batoh (muži short02–04,
  ženy ponytail01 a bob02). Brašna se pravidly `accessoryAllowed` nosí jen k oblečení pošťáka.
- `src/entities/models.js`: `modelLook(v, false, 'posta')` s paletou `POSTA_COLORS`: bunda `#1f3a6b`,
  lemy `#f2c200`, košile `#b7cde3`, tričko ženy `#2f62b0`, kalhoty `#262b33`, boty `#1e1f22`,
  brašna `#4a3324`. Kůže, vlasy a oči jako u chodců. Chodci beze změny. Test `tests/character-posta.test.js` (3).
- `tools/postavy_rb/brasna.py`: schránka 30 × 22 × 8 cm (64 trojúhelníků jako krabice batohu) na boku
  natočená o 60° dozadu (svěšená ruka ji nezasáhne), popruh 4 cm přes hrudník na opačné rameno a zpět
  přes záda. Průřez popruhu leží na povrchu: paprsky na obou okrajích pásu určí jeho náklon a zdvih.
  Vazba na L0 proxy jako batoh E144 (`tools/postavy_mh` beze změny, otisky E144 platí). Testy
  `tests/test_postavy_rb_brasna.py`.
- Data E144 v `data-raw/postavy-mh` se v tomto prostředí stavěla znovu (`stahni.py`, `sestav.py tela`,
  `kusy`, `urovne`).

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

- Autor posoudí odstíny uniforem, postavu řidiče bez čepice a pošťáka.

## Prostředí

- Blender: `bpy` 5.3.0 v `/home/user/venv-e145` (Python 3.13, Pillow 12.3.0, numpy 2.5.5).
  Testy s Blenderem: `BLENDER_PYTHON=/home/user/venv-e145/bin/python`.

## Poslední testy (krok 3)

- `npm test`: 1 030 v pořádku. `npm run build`, `lint` a `format:check` v pořádku.
- `npm run test:python` s `BLENDER_PYTHON`: 329, z toho 34 přeskočených (chybějící data
  nebo program `blender`).
