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
| 10. Zatýkání | hotovo, prohlížečové testy čekají na `prohlizec` |
| 11.–12. | zbývá |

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

## Krok 9: hlídky a služebny

- `src/game/police-patrols.js` (čisté funkce: oblasti, hodiny, počty, dvojice, stání, místa u služeben,
  `policeQuota`) a `src/entities/police-walkers.js` (napojení na `PedManager`). Policisté jsou chodci:
  počítají se do `QUALITY.peds`, uskočí před autem, leknou se klaksonu, padají.
- Kvóta: policisté nejvýš polovina chodců, přednost mají služebny, hlídky dostanou celé dvojice.
  Běžní chodci nechají místa pro nepřišlé policisty volná. Vznik mimo pohled jako u chodců.
- Hlídka jde po chodníku bez srážek se zdmi jako chodci. Kde chodník vede domem nebo vodou (kromě mostů),
  uhne až 0,4 m od vozovky (s výhledem 1 m zpět a 1,5 m vpřed). Neprůchozí ulice vynechá (kontrola po
  1 m, pamatuje se). Druhý člen jde 1,1 m blíž k vozovce, jinak za vedoucím, jinak z druhé strany.
  Do půdorysu domu policista nevkročí. Vedoucí čeká na druhého nejvýš 4 s.
- Simulace 300–400 s na 18 místech (náměstí, nádraží, Bory, Vinice, Slovany, Plzeň 1, Rokycany, Hrádek,
  ve všech předvolbách): odstup 0,8–1,4 m v 98,1–100 % snímků, nikdo v domě ani ve vodě.
- Bez modelu profesí se `PoliceWalkers` nevytvoří a chodci volají náhodu jako v E144.
- Testy `tests/police-patrols.test.js` (10): pravidla, místa u všech 25 služeben na mapě, simulace
  na vysoké a nízké, noc, konec směny hlídek po 22:00, úskok a návrat, bez profesí, vznik mimo pohled.

## Krok 10: scéna zatčení

- `src/game/arrest-scene.js`: čistý automat `stepArrest` (stavy ze zadání) a `ArrestScene` napojená
  v `_updateWanted`. Kdy se zatýká, se nemění; ve scéně `bust` neklesá a `_busted()` přijde nejvýš 4 s
  po 2,2 s. Policista vznikne u levých předních dveří (jinak pravých, jinak za autem), běží 4 m/s,
  pěšího zastaví 1,2 m od něj, u auta u dveří řidiče, u MHD u předních dveří (`exitPoint`).
- Zámek ovládání (`lockInput` v `simulation-step.js`): pohyb a akce pryč, Esc zůstane, auto drží
  ruční brzdu. Přeskočí klávesa (ne opakování ani Esc), tlačítko ovladače nebo klepnutí.
- Ztmavení `#arrest-curtain` je nad plátnem a pod HUD, takže hláška o zatčení je vidět.
- Útěk: policista doběhne k autu a zmizí, hlídka (`car.arrestHold` v `stepPolice`) čeká nejvýš 4 s.
  Odjede-li nebo je vrak, policista se připojí k chodníku jako chodec (`joinSidewalk`).
- Srážka: policista padá jako chodec, scéna skončí, zatčení přijde jako dřív (ve scéně hned).
- Po zatčení zmizí chodci dál než 230 m a služebna dostane policisty hned (`afterArrest`).
- Pózy `arrest` se po načtení profesí spočítají po jedné v dalších úlohách (`warmArrestPoses`).
  Krok, ve kterém policista vznikne, trvá v Node 4,5 ms.
- Testy `tests/arrest-scene.test.js` (15): automat, časy scény, zámek, útěk, srážka, místa u auta,
  simulace s `Game._updateWanted`, skutečnými chodci a mapou (pěšky, jedoucí hlídka, auto, MHD,
  vrtulník, `?zatykani=puvodni`, bez profesí). Prohlížeč: `tests/e2e/arrest-scene.spec.js` (7).
- **Upravené prohlížečové testy:** `arrest.spec.js` (2. a 4. test) a `release.spec.js` volají
  `_updateWanted` a čekají zatčení hned po 2,2 s. Dostaly `&zatykani=puvodni`; očekávání se nemění.
  Shodu výsledku se scénou ověřuje `arrest-scene.spec.js`.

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
- Prohlížečové testy kroku 10 jsou napsané, spustí je `prohlizec` (cloud nekreslí WebGPU).

## Prostředí

- Blender: `bpy` 5.3.0 v `/home/user/venv-e145` (Python 3.13). Testy s Blenderem:
  `BLENDER_PYTHON=/home/user/venv-e145/bin/python`. Data E144 v `data-raw/postavy-mh` jsou sestavená.

## Poslední testy (krok 10)

- `npm test`: 1 078 v pořádku. `npm run build`, `lint` a `format:check` v pořádku.
- Krok 6: `npm run test:python` s `BLENDER_PYTHON` 387 (16 přeskočených), `flake8` bez nálezů.
