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
| 9.–12. | zbývá |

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

## Krok 6: data hry

- **Atlas E144 nestačí:** profese potřebují při stejné hustotě 3,41 Mpx, v atlasu E144 je volných
  1,03 Mpx (24,6 %). Vznikl proto druhý atlas.
- `tools/postavy_rb/atlas.py`: ostrovy UV z L0 a L1 každé textury, měřítko podle hustoty E144
  (obličej 517 px/m, oblečení na hrudníku 210 px/m, změřeno na `postavy-mh.glb`). Na L0 vyšlo
  513–520 a 209–211 px/m. Sbalení a okraje přes `tools/postavy_mh/atlas.py`. Bloky: neutrální
  (sRGB 188) pro L2 a bez textury (pistole, sRGB 33, 33, 36).
- `atlas-profese.webp` 2048 × 1920 (obsah 1 912 px, 67 obdélníků, volno 13,4 %), 453 466 B;
  `atlas-profese-pul.webp` 1024 × 960, 177 060 B.
- `tools/postavy_rb/glb.py`: `postavy-profese.glb` 1 964 800 B (mez 2,0 MB). Sítě
  `profese-<jméno>-L0|L1|L2` (L0 3 013–3 918, L2 521–634 vrcholů) a brašna `kus-brasna-muz|zena-L0|L1|L2`
  jako vázaný kus E144 s UV neutrálu atlasu E144. Extras: verze `rb-1`, role, pohlaví, výška,
  kostra, díly, rozsahy materiálů, otisky obou atlasů, kódování, licence (`MIT`, brašna `CC0-1.0`).
- Dvojice stěn zády k sobě mají vlastní vrcholy, takže normála každé strany je správná.
- `kandidat.py` sestaví vše do `data-raw/kandidat/` z převodu v paměti (ověřené npz), upravených
  textur (otisk a sha256) a brašny (otisk). `prevezmi.py --porovnej|--prevzit` ověří úplnost, meze
  velikostí a sha256 atlasu v GLB, převezme a spustí `freeze_graphics.mjs`.
- Licence `public/licence/rocketbox-mit.txt`, README a O hře (Rocketbox MIT, revize, odstraněné odznaky).
- Kontrola vykreslením dekódovaného GLB s atlasem: textury sedí zepředu i zezadu, L2 má barvy vrcholů.
- Testy `tests/test_postavy_rb_data.py` (25): atlas, formát GLB, meze, převzetí, UV jen v obsahu
  atlasu, hustota ± 20 %, brašna, dvě sestavení se shodným sha256, reference E144 na 1 %.
  Test O hře a README pro Rocketbox v `tests/about-text.test.js`.

## Krok 7: načtení ve hře

- `src/entities/character-profession.js`: přepínač `professionMode` (`?profese=0`, `?profese=ukazka`, bez
  MakeHuman vypnuto), kontrola modelu (verze, sítě, stropy L0 ≤ 5 000, L1 ≤ 2 400, L2 ≤ 1 000, rozsahy
  materiálů, sha256 atlasu proti `graphics-manifest.json`, otisk atlasu E144 a vazby brašny),
  `composeProfession` (stejné atributy jako `composeMh`), kostra, `withPostBags` (pošťák) a rozestavení ukázky.
- `character-material.js`: druhá dvojice materiálů `profese-L0|L1` se stejnými uzly. Atlas profesí je
  `SRGBColorSpace` (WGSL kód je stejný, převod dělá formát textury), neutrální textura 188 sRGB.
  Telefon v každé předvolbě a nízká předvolba stáhnou poloviční atlas (`professionAtlasSize`).
- `models.js`: `installProfessionModel`, `makeProfessionMesh`, `makePostaMesh`, sdílené stropy a mezipaměť
  L0 (klíče `rb:<jméno>`), do načtení atlasu profesí síť L2 s barvami stěn, zahřátí materiálů profesí
  při startu, `addCharacterMesh` pro postavy mimo chodce.
- `src/data.js` `loadProfessionModel` a `src/game/professions.js`: stažení po startu (`main.js` po
  `warmup`), stav `game.professions`, ukázka 10 profesí, pošťáka a pošťačky 4 m před hrdinou.
- Složení všech 30 sítí trvá v Node 25 ms, kontrola modelu 12 ms.
- Testy `tests/character-profession.test.js` (13). Test zahřátí v `tests/character-material.test.js`
  oprávněně čeká i materiály profesí.

## Krok 8: pózy

- Profese mají tabulku kostry jako typy MakeHuman, chůze, činnosti, reakce, pád a ragdoll jdou stejnými
  funkcemi. Tabulka profese nese i normálu pravé dlaně (`dlan`, `palmNormal`).
- `character-skeleton.js`: `poseTuning(kostra).arrest` se počítá až při prvním čtení (IK přes `reachArm`
  s dalším residuem pro natočení dlaně). Ruce nahoru: dlaně 8 cm nad temenem, loket 40°, předloktí skoro
  svisle, dlaně dopředu. Stůj: pravá dlaň asi 0,27 m před ramenem a 0,31 m nad ním, normála dlaně
  12–17° od směru k hrudníku hráče 1,2 m před policistou (E137 1°). Levé zápěstí u opasku do 2 cm.
- `character-pose.js`: `s.stuj` a `s.ruceNahoru` (váhy 0–1) nahradí pohyb paží (chůze, gesta, činnosti),
  platí i s `?animace=puvodni`. Výsledek je v mezích kloubů ještě před oříznutím.
- Policisté nemají telefon (`geo.look` chybí), pizzu nosí jen hráč. Mávání řeší chodci (krok 9).
- Náhled póz z Blenderu (CPU skinning z herních dat) viděl autor v rozhovoru.
- Testy `tests/character-poses-rb.test.js` (6): čísla póz profesí, ruce v bok, prokluz, dlaň, ruce nahoru
  a stůj u E137, 12 typů, hrdiny a 10 profesí, váhy a přednost póz, Jolt u policistů a druhé nejmenší
  profese (bez NaN, klid do 4 s, vstanou do 5 cm, srážky překrytých dílů vypnuté).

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
- **Nové moduly místo rozšíření:** `tools/postavy_rb/atlas.py` a `glb.py` používají funkce
  `tools/postavy_mh` (sbalení, okraje, vázaný kus, kanonický zápis). `tools/postavy_mh`
  a `postavy-mh.glb` se nemění.

## Otevřené body

- **Prohlížeč v cloudu nekreslí WebGPU do plátna:** Chromium 158 se SwiftShaderem hlásí „A valid external
  Instance reference no longer exists“ už u prázdné stránky (`getCurrentTexture`), stejně u verze kroku 6.
  Snímek ukázky a prohlížečové testy zatím nejdou. Ověřit na Macu autora nebo v kontrole `prohlizec`.
- README při uzavření: `?profese=0` a `?profese=ukazka`.
- **Pózy zatčení předem (krok 10):** líný výpočet trvá u hrdiny a profesí 3–7 ms, u E137 asi 30 ms (IK
  rukou nahoře nedosáhne cíle kvůli dlani posunuté k tělu). Scéna je spočítá při startu hry a vzniku hlídky.

## Prostředí

- Blender: `bpy` 5.3.0 v `/home/user/venv-e145` (Python 3.13). Testy s Blenderem:
  `BLENDER_PYTHON=/home/user/venv-e145/bin/python`. Data E144 v `data-raw/postavy-mh` jsou sestavená.

## Poslední testy (krok 8)

- `npm test`: 1 053 v pořádku. `npm run build`, `lint` a `format:check` v pořádku.
- Krok 6: `npm run test:python` s `BLENDER_PYTHON` 387 (16 přeskočených), `flake8` bez nálezů.
