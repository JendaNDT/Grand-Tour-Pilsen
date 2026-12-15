# Stav rozpracované etapy: E145 (policisté a modely profesí z Rocketboxu)

Zadání: [E145](E145.md). Větev: `claude/stoic-carson-cveem2`. Po kroku 5 se čeká na schválení
náhledů autorem.

## Kroky

| krok | stav |
| --- | --- |
| 1. Podklady | hotovo |
| 2. Převod v Blenderu | hotovo |
| 3. Vynechání částí a úpravy textur | hotovo |
| 4. Pošťák | hotovo |
| 5. Náhledy pro autora (pak čekat) | hotovo, čeká na schválení autora |
| 6.–12. | po schválení náhledů |

## Krok 1: podklady

- `tools/postavy-rb.json`: Rocketbox na revizi `0943055db6ec570bcef9f2c8b41c9e5467c808f9`
  (2. 10. 2022), licence MIT (`LICENSE.md`, 1 066 B, „Copyright (c) 2020 Microsoft“). U každé postavy
  hlavní FBX a barevné textury `*_color.tga`, na které FBX odkazuje, bez pistole. Celkem 41 souborů,
  asi 305 MB, v `data-raw/postavy-rb/zdroje/`.
- `tools/postavy_rb/stahni.py` stáhne a ověří soubory (velikost, sha256, odkazy FBX na textury).
  Testy `tests/test_postavy_rb_zdroje.py` (17).

- Zpráva o podkladech (Blender 5.3.0): kostra Bip01 s 80 kostmi, jedna síť, jedna vrstva UV, póza A.
  Sítě mají 7 816–12 445 trojúhelníků a výšku 1,739–1,856 m. Tělo a hlava mají textury 2048 × 2048,
  výstroj, přilby, čepice, nářadí a pistole vlastní materiály. Podrobnosti jsou v
  `data-raw/postavy-rb/zprava-podklady.json` a přijdou do protokolu.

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
- Body kostry z hlav kostí `Pelvis`, `Spine`, `Neck`, `LEye`/`REye`, temeno z materiálu hlavy.
- Výsledek: výška se změní o 2–3 mm (narovnání nohou), kotník přesně 1 cm vně pod kyčlí,
  předloktí se kvůli dlani pootočí jen o 3,2° (muži) a 3,6° (ženy), kostra je souměrná.
- Odchylka úrovní od plné sítě (95. percentil): L0 0,6–2,0 mm, L1 2,5–4,9 mm, L2 6,5–11,3 mm.
  Největší odchylky (do 46 mm na L2) jsou na prstech a nářadí.
- Textury jsou RGB bez alfy, vlasy jsou plná geometrie: alfa test není potřeba na žádné úrovni.
- Testy `tests/test_postavy_rb_prevod.py` (12), mimo jiné kritéria zadání na všech 10 postavách
  a dvojí převod se shodnými bajty.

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
- Testy `tests/test_postavy_rb_upravy.py` (18). Odhalily dvě opravené chyby: měkká mez u L 0 a C 0
  a zalamování u a v v masce ostrovů.
- Známé vady: na L2 drobná červená skvrna na čepici a tváři policisty 1 a policistky (šev UV při
  zjednodušení) a tmavá ústa řidiče. Pistole nemá texturu, dostane jednolitou barvu.

## Krok 4: pošťák

- `character-mh.js`: `podobaPostaka(v)`, 24 variant (liché ženy, každý z 12 typů dvakrát), muž
  `casualsuit05`, žena `female_casualsuit01`. Účesy jen ty, se kterými smí batoh (muži short02–04,
  ženy ponytail01, bob02). Brašna jen k oblečení pošťáka (`accessoryAllowed`).
- `models.js`: `modelLook(v, false, 'posta')`, paleta `POSTA_COLORS`: bunda `#1f3a6b`, lemy `#f2c200`,
  košile `#b7cde3`, tričko ženy `#2f62b0`, kalhoty `#262b33`, boty `#1e1f22`, brašna `#4a3324`.
  Kůže, vlasy a oči jako u chodců, chodci beze změny. Test `tests/character-posta.test.js` (3).
- `tools/postavy_rb/brasna.py`: schránka 30 × 22 × 8 cm (64 trojúhelníků jako krabice batohu) na boku
  natočená o 60° dozadu, aby ji nezasáhla svěšená ruka. Popruh 4 cm vede přes hrudník na opačné rameno
  a zpět přes záda. Průřezy leží na povrchu (paprsky na okrajích pásu) a zvednou se i nad tětivami
  mezi sebou. Vazba na L0 proxy jako batoh E144, `tools/postavy_mh` beze změny. Brašna má L0 a L1
  280 (muž) a 272 (žena) trojúhelníků, L2 160 (13 průřezů). Pošťák má nejvýš L0 4 897, L1 2 282
  a L2 992 trojúhelníků, tedy pod stropy. Dvojí běh dá stejné bajty.
- Kontroly na 12 typech × L0–L2: v trupu 0 vrcholů, v látce 0, vlasy 0 mm, tuhost schránky
  12,1 mm (mez 14,5), úseků popruhu 14,3 mm (mez 16). Testy `tests/test_postavy_rb_brasna.py` (10).
- Data E144 v `data-raw/postavy-mh` vznikla v tomto prostředí znovu (`sestav.py urovne` 40 min).

## Krok 5: náhledy pro autora

- `tools/postavy_rb/nahledy.py` vykreslí (Blender, Cycles, skript náhledů E144) každou postavu v řádku:
  zepředu, z boku a zezadu na L0, pak L1 a L2 zepředu. Profese Rocketboxu mají upravené textury,
  L2 barvu stěn z textury (ve hře barva ve vrcholech). Pošťák má herní paletu z `palety.mjs`
  (`podobaPostaka`, `modelLook(v, false, 'posta')`).
- `docs/E145/nahledy-policie.jpg`, `nahledy-delnici-1.jpg`, `nahledy-delnici-2.jpg`, `nahledy-ridici.jpg`,
  `nahledy-posta.jpg` a `nahledy-posta-typy.jpg` (12 typů zepředu a ze tří čtvrtin zezadu),
  184–254 kB, delší strana 1 600 px. Celý běh trvá 3,5 min.
- Zjednodušení Rocketboxu nechá u tenkých dílů dvojice stěn zády k sobě (policista 1 na L2 19).
  Náhled je kreslí ve zvláštní síti. Krok 6 je musí zachovat (ve hře se kreslí obě strany).
- Testy `tests/test_postavy_rb_nahledy.py` (6).

## Odchylky od zadání

- **Průnik brašny do těla se měří na trupu.** Popruh crossbody brašny vede jako ve skutečnosti mezi
  svěšenou paží a bokem, kde je u mužů v bundě jen 1–2 cm místa. Do paže se zanoří (nejvýš 5 vrcholů,
  28 mm) a paže ho zakryje. Meze E144 platí pro tělo bez paží a látku bez rukávů. Zanoření do paží je
  ve zprávě (`v_tele_s_pazemi`). Normála pro kontrolu látky je z trupu, jinak paprsek z paže mířil
  do boku a hlásil falešný průnik.
- **Vlasy v brašně** se počítají jen do 5 cm od jejího povrchu. U tenkého popruhu dávalo znaménko
  podle nejbližšího trojúhelníku vlasům na temeni falešný průnik 15 cm.
- **Tuhost popruhu** se měří po úsecích na L0. Popruh přes celý trup se s obvodem typu natahuje.
  Úseky L2 jsou 20–30 cm dlouhé, jejich odchylku (nejvýš 17,8 mm) zpráva jen zapíše.
- **Úrovně jen z plné sítě.** FBX v `Export/` obsahují jen síť `hipoly` (7 816–12 445 trojúhelníků).
  Sítě `midpoly`, `lowpoly` a `ultralowpoly` jsou jen ve zdrojích 3ds Max (`.max`), které Blender
  nepřečte. Všechny tři úrovně proto vzniknou zjednodušením (Decimate) z `hipoly` se zachováním
  švů UV. Odchylka tvaru je v části Krok 2.
- **Zbraň mimo pouzdro** v podkladech není, nic se nevynechává.
- **Pistole** není samostatná síť, ale materiál ve stejné síti. U všech tří postav policie je
  v pouzdře u boku (výška 0,7–1,1 m), takže zůstane. Její textura se nestahuje, dostane jednolitou
  tmavou barvu.

## Otevřené otázky (čeká se na autora)

- Schválení náhledů: odstíny uniforem, řidiči bez čepice, pošťák (barvy, žluté lemy bundy, brašna
  na boku vzadu). Kroky 6–12 začnou až po schválení.

## Prostředí

- Blender: `bpy` 5.3.0 v `/home/user/venv-e145` (Python 3.13, Pillow 12.3.0, numpy 2.5.5).
  Testy s Blenderem: `BLENDER_PYTHON=/home/user/venv-e145/bin/python`.

## Poslední testy (kroky 4 a 5)

- `npm test`: 1 033 v pořádku. `npm run build`, `lint` a `format:check` v pořádku.
- `npm run test:python` s `BLENDER_PYTHON`: 362, z toho 17 přeskočených.
- `flake8 --max-line-length 120` na `tools/postavy_rb` a `tests/test_postavy_rb_*.py` bez nálezů.
