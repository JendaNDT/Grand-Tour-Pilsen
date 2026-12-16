# Stav rozpracované etapy: E145 (policisté a modely profesí z Rocketboxu)

Zadání: [E145](E145.md). Větev: `claude/stoic-carson-cveem2`. Autor schválil náhledy 15. 12. 2026
(„Schvaluji náhledy“): odstíny uniforem, řidiči bez čepice i pošťák zůstávají, jak jsou.

## Kroky

| krok | stav |
| --- | --- |
| 1. Podklady | hotovo |
| 2. Převod v Blenderu | hotovo |
| 3. Vynechání částí a úpravy textur | hotovo |
| 4. Pošťák | hotovo |
| 5. Náhledy pro autora | hotovo, schváleno 15. 12. 2026 |
| 6. Data hry | hotovo |
| 7. Načtení ve hře | hotovo |
| 8. Pózy | hotovo |
| 9. Hlídky a služebny | hotovo |
| 10. Zatýkání | hotovo |
| 11. Rozpočty a měření | hotovo, změřeno na Macu |
| 12. Uzavření | protokol, README a snímky (Mac) hotové; čeká závěrečný běh prohlížeče na Macu |

## Kroky 1–5 (stručně)

Podrobné poznámky ke krokům 1–5 pro protokol jsou v `docs/codex/stav.md` z commitu `306e48d`.

- Rocketbox na revizi `0943055db6ec570bcef9f2c8b41c9e5467c808f9`, MIT. Deset postav: hlavní FBX
  a barevné textury, bez pistole (`tools/postavy-rb.json`, `stahni.py`).
- Převod (`tools/blender/postavy_rb.py`, `prevod.py`): klidová póza hry, úrovně L0/L1/L2 z Decimate
  plné sítě, 11 dílů vah, kostra pro `character-skeleton.js`.
- Úpravy textur (`upravy.json`, `upravy.py`): pryč jsou nápisy, odznaky, nášivky a výložky, čepice
  řidičů a výložky jsou vynechané v síti. Výřezy před a po jsou v `docs/E145/upravy/`.
- Pošťák: typy MakeHuman z E144, paleta `posta`, brašna `tools/postavy_rb/brasna.py`.
- Náhledy `docs/E145/nahledy-*.jpg` (`nahledy.py`).

## Kroky 6–8 (stručně)

Podrobné poznámky ke krokům 6–8 pro protokol jsou v `docs/codex/stav.md` z commitu `837ef55`.

- Druhý atlas `atlas-profese.webp` 2048 × 1920 (453 466 B), poloviční 177 060 B, `postavy-profese.glb`
  1 964 800 B. `kandidat.py` a `prevezmi.py`, licence MIT v README a O hře. Testy
  `tests/test_postavy_rb_data.py` (25).
- `character-profession.js` (`?profese=0|ukazka`, kontrola modelu, stropy), druhé materiály
  `profese-L0|L1`, `installProfessionModel`, `makeProfessionMesh`, stažení po startu (`professions.js`).
  Testy `tests/character-profession.test.js` (13); test zahřátí oprávněně čeká i materiály profesí.
- Pózy `stuj` a `ruceNahoru` (`poseTuning(kostra).arrest` až při prvním čtení), ragdoll profesí v Jolt.
  Testy `tests/character-poses-rb.test.js` (6).

## Kroky 9–10 (stručně)

Podrobné poznámky jsou v `docs/codex/stav.md` z commitů `a22e879` (krok 9) a `c2750eb` (krok 10).

- Hlídky a policisté u služeben (`police-patrols.js`, `police-walkers.js`) jsou chodci v `QUALITY.peds`.
  Simulace na 18 místech: odstup 0,8–1,4 m v 98,1–100 % snímků, nikdo v domě ani ve vodě.
  Testy `tests/police-patrols.test.js` (11).
- Scéna zatčení (`arrest-scene.js`): automat `stepArrest`, policista z hlídky, zámek ovládání,
  ztmavení pod HUD, přeskočení, útěk (hlídka čeká ≤ 4 s), srážka. Vznik policisty 4,5 ms v Node.
  Testy `tests/arrest-scene.test.js` (15), prohlížeč `tests/e2e/arrest-scene.spec.js` (7).
- **Upravené prohlížečové testy:** `arrest.spec.js` (2. a 4. test) a `release.spec.js` čekají zatčení
  hned po 2,2 s, dostaly `&zatykani=puvodni`; očekávání se nemění, shodu ověřuje `arrest-scene.spec.js`.

## Krok 11: rozpočty a měření

- `crowdPolice(count)` v `police-patrols.js`: v měřicím davu nahradí 4 chodce policisty ve stejných
  vzdálenostech (dvojice hlídky na 2. a 3. místě, dva od služeben uprostřed), počet postav se nemění.
  `PedManager.spawnProfessionAt`, `game.characterLod.professionTextured` (čekání na atlas profesí).
- `tools/measure_map.mjs --dav --profese`: dav s policisty, výstup `data-raw/e145/dav-<předvolba>.json`.
  S `?profese=0` zůstane dav E144 (`police: 0`), takže obě verze měří stejný příkaz.
- `budget-chodci.spec.js`: nové testy „E145 – dav s policisty“ pro 4 předvolby proti davu E144 ve stejné
  stránce (volání ≤, trojúhelníky ≤ +10 %, nízká bez L0). Reference `budgets-e144.json` se nemění.
- `pamet.spec.js`: nové testy „E145 – profese“ (vysoká, nízká, telefon): ukázka všech profesí a pošťáků,
  policisté v davu a hlídky, geometrie ≤ 10 MB, atlas profesí plný nebo poloviční, bez chyb, nízká bez L0.
- `crowd.js`: `placeCrowd` umí policisty a sama uklidí chodce, `professionsReady`.
- **Měření na Macu** (Apple M4, Chromium 159, sestavení `6b394f9`, `--camera=foot-behind --dav --profese`,
  verze se v kole střídají; „bez“ = `?profese=0`). Vysoká 6 kol, střední 3 kola:
  - vysoká: medián práce 8,70 → 8,62 ms, p95 práce v průměru 10,77 → 11,65 ms (+8 %, rozpětí 10,4–11,3
    a 10,9–12,4 se překrývá), p95 logiky a přípravy ±0,1 ms, GPU medián 9,05 → 9,01 ms, 109 FPS;
  - střední: medián 3,9 ms, p95 4,97 → 5,00 ms, GPU 3,7 ms, volání 494–497 → 500–506;
  - geometrie postav 5,86 → 6,23 MB (vysoká), 5,46 → 5,81 MB (střední), studený start beze změny.
- **Prohlížečové testy na Macu** (budget-chodci, pamet, arrest-scene, arrest, release; bez `@dlouhy`):
  23 z 26. Dav s policisty má stejný počet volání jako dav E144 (ultra 93, vysoká 78, střední 41, nízká 11),
  trojúhelníků +0,8 / +0,8 / +3,6 / +4,8 %. Paměť: vysoká 8,80 MB, nízká 6,70 MB (bez L0), telefon 7,76 MB.
- **Tři chyby v `arrest-scene.spec.js` byly v testu:** srovnání s `puvodni` načetlo uloženou hru prvního
  zatčení (teď nový kontext); hlídku 7 m ke dveřím tramvaje to po umístění odsunulo na 8,6 m mimo dosah
  zatýkání (rozbor na Macu; teď 6 m bokem od osy vozu: vystoupí za 0,07 s, zatčení za 4,9 s); policista
  po srážce vstane a utíká (stav se čte hned po srážce). Opravy ověří `prohlizec`.
- **Občasná chyba `npm test`:** „pózy … spočítané dopředu“ měřil čas na hodinkách, při souběžných testech
  úloha přesáhla 50 ms (samotná trvá 5–15 ms). Teď měří čas práce hlavního vlákna, hranice 50 ms zůstává.

## Odchylky od zadání

- **Úrovně jen z plné sítě.** FBX obsahují jen síť `hipoly`, nižší sítě jsou jen v `.max`.
  L0–L2 vznikly zjednodušením se zachováním švů UV.
- **Průnik brašny se měří na trupu**, do svěšené paže se popruh zanoří (nejvýš 28 mm, paže ho zakryje).
  Vlasy v brašně se počítají do 5 cm od povrchu, tuhost popruhu po úsecích na L0.
- **Pistole** je materiál ve stejné síti (v pouzdře u boku), zůstává bez textury v tmavé barvě.
- **Atlas profesí v sRGB.** Atlas E144 je lineární. U tmavomodré policie (#1f2a44) by lineární
  8 bitů dalo červené složce 3,5 úrovně a pruhy. Hra nastaví `SRGBColorSpace`, mipmapy jsou správně.
  Barva = atlas × vrchol × 2 lineárně, vrchol 0,5 jako v E144.
- **Formát sítí kvůli 2,0 MB.** POSITION i16 (0,1 mm) místo f32, NORMAL i8, TEXCOORD_0 u16.
  Místo `_SKUPINA` jsou vrcholy seřazené podle materiálu a rozsahy jsou v extras. L2 nemá UV,
  ale barvu ve vrcholech (COLOR_0). Formát podle zadání by měl asi 2,39 MB.
- **Brašna podle pohlaví:** `kus-brasna-muz|zena-L0|L1|L2` místo `kus-brasna-L0|L1|L2`.
- **Profese do načtení atlasu na L2.** L0 a L1 nesou ve vrcholu jen 0,5, bez atlasu by byly šedé.
- **Ukázka obsahuje i pošťáka a pošťačku** (brašna ve hře), ve hře budou až v E147.
- **Stůj bez natažené paže.** Postava nemá zápěstí, dlaň hledí dopředu jen s paží v rovině ramen. Natažená
  paže vpřed by dlaň otočila k zemi nebo do strany (a připomínala by nevhodné gesto). Ruka je zvednutá
  před ramenem ve výšce hlavy, loket ohnutý, dlaň k hráči.
- **Ruce nahoru do široka.** Rameno zvedne paži nejvýš asi 70° nad vodorovnou, s mírně pokrčenými lokty
  (40°) jsou dlaně 0,3–0,5 m od osy těla.
- **Prokluz profesí při 1,4 m/s 1,95–2,10 cm** (typy MakeHuman 1,72–1,92 cm). Krok se řídí výškou kyčlí jako
  u MakeHuman. Hlídky chodí 1,2 m/s (do 2 cm). Krok podle délky nohou by zlepšil profese, ale zhoršil
  typy MakeHuman na 2,10 cm; návrh pro E147 (řidiči MHD a pošťák chodí jako chodci).
- **Místa u služeben.** `yaw` služebny míří k domu (hráč po zatčení stojí čelem ke služebně, E46) a zeď
  je u 15 služeben do 2,5 m před bodem. Policista stojí 2–3 m před bodem, kde je volno (11 z 28 míst),
  jinak 2–3 m vedle bodu podél domu (17), nebo za ním (0), vždy zády k domu. Místo má všech 25 služeben.
- **Nové moduly místo rozšíření:** `tools/postavy_rb/atlas.py` a `glb.py` používají funkce
  `tools/postavy_mh` (sbalení, okraje, vázaný kus, kanonický zápis). `tools/postavy_mh`
  a `postavy-mh.glb` se nemění.

## Otevřené body

- **Prohlížeč v cloudu nekreslí WebGPU do plátna:** Chromium 158 se SwiftShaderem hlásí „A valid external
  Instance reference no longer exists“ už u prázdné stránky (`getCurrentTexture`), stejně u verze kroku 6.
  Snímek ukázky a prohlížečové testy zatím nejdou. Ověřit na Macu autora nebo v kontrole `prohlizec`.
- README při uzavření: `?profese=0` a `?profese=ukazka`.
- README při uzavření i `?zatykani=puvodni`.

## Prostředí

- Blender: `bpy` 5.3.0 v `/home/user/venv-e145` (Python 3.13). Testy s Blenderem:
  `BLENDER_PYTHON=/home/user/venv-e145/bin/python`. Data E144 v `data-raw/postavy-mh` jsou sestavená.

## Poslední testy (kroky 11–12)

- `npm test`: 1 079 v pořádku ve dvou plných bězích po sobě. `npm run build`, `lint` a `format:check` v pořádku.
- Krok 12: `npm run test:python` s `BLENDER_PYTHON` 387 (16 přeskočených). Snímky `mereni/e145-snimky/` na Macu.
- Krok 6: `npm run test:python` s `BLENDER_PYTHON` 387 (16 přeskočených), `flake8` bez nálezů.
