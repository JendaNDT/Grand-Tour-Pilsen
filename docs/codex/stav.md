# Stav etapy E144 · Realističtí chodci a hlavní postava z MakeHuman

Zadání: [docs/codex/E144.md](E144.md). Větev `claude/kind-knuth-1sx3i0`.

## Hotovo

- Krok 1 (0e5d6f8): `tools/postavy-mh.json` (anny 0.6.2, ara3d-data 1.3.0, CC0-1.0), `stahni.py` se sha256.
- Krok 2 (147ceaa): kostra, ragdoll a pózy z tabulky `KOSTRA_E137`; otisk `tests/fixtures/postava-e137.json`.
- Krok 3: typy těl (`telo.py`, `pack.py`, 13 typů). Odchylky: kvádry max(0,9; f90), paže 7°/9° od těla.
- Krok 4 (8fbdcfc): oblečení, vlasy, úrovně. Odchylky (meze podle měření): paprsky L1/L0 až 3,25 %,
  vazba dlouhých vlasů p95 12,4–14,2 mm, viditelné tělo L0 2 445–2 503.
- Krok 5 (3e805c2): hrdina `tricko`/`kosile` (L0/L1/L2 5 488/1 934/820). Odchylky: tmavé prsty L2,
  stíny textury u kapes, kravata v barvě košile, kůže v podpaží saka M5, škvíra ponožky shoes06.
- Krok 6 (71aee61): `atlas.webp` 374 488 B, `postavy-mh.glb` 2 197 720 B (2,3 kB pod mezí), převzato.
- Krok 7 (169f75a): načtení za `?postava=realisticka` (`character-mh.js`, `glb.js`, `data.js`), Lambert
  se sRGB barvou vrcholu, všichni L1, zlaté vzorky proti Pythonu do 2e-6 m.
- Krok 8 (f9673a1, d2dbb53): `poseTuning` podle proporcí typů (IK `util/ik.js`: telefon, ruce v bok), kolo
  `bike-geometry.js` s rámem MH, pizza, plavání, ragdoll bez srážek dvojic v klidovém kontaktu. Oprava L1
  (`sjednot_vazbu_svu`, odsun bot L1). Odchylky: mávání nejvýš 4–8 cm pod temenem, prokluz ≤ 2 cm jen do 1,4 m/s,
  zaparkovaná kola s rámem E137, na L1 tenké proužky těla nad rukávem (0,4–1,8 mm).
- Krok 9 (necommitováno): materiál s atlasem, světlem oblohy a stíny.
  - `src/entities/character-material.js`: dva sdílené `MeshStandardNodeMaterial` se stejnými uzly, barva
    = atlas.rgb × sRGB→lin(vrchol.rgb) × 2 × `CHARACTER_GAIN` (uniforma), drsnost z alfy vrcholu, kov 0.
    L0 oboustranný s alfa testem 0,5 (opacity = alfa atlasu), L1/L2 jednostranné. Čisté funkce
    `characterAtlasSize`, `characterSwitches`, `characterMaterialSpec` (L0 jen s texturami a atlasem, stín
    vrhají L0 a L1), `characterColor` (vzorec na CPU). Neutrální textura 1×1 (128,128,128,255) a atlas mají
    stejný typ a filtry, výměna v uzlu nezakládá pipeline. `loadCharacterAtlas` přes `graphicAsset`
    (otisk, rozměr); chyba = varování a barvy palety.
  - `models.js`: realistické postavy L1 s novým materiálem, `composeMh(..., { atlas: true })`,
    `receiveShadow` podle `?stiny-postav`, pád přebírá stíny; `updateCharacterAtlas()` volá `game-setup.js`
    (souběžně se startem) a `rebuildGraphics` (změna předvolby). `characterWarmupMeshes()` přidá ve
    `warmup.js` dočasně hrdinu s L0 a L1 před kameru do kompilace a 8 snímků zahřátí.
  - Přepínače `?textury-postav=0`, `?stiny-postav=0` popsány v `docs/data.md`.
  - Kalibrace jasu (referenční pohled: hrdina zepředu ze 2,4 m obličejem ke slunci, náměstí Republiky
    10. 6. 2026 10 h, vysoká, místo (−42; 52)): `CHARACTER_GAIN` 0,55. Jas pixelů (sRGB) obličej/bunda/džíny
    E137 0,752/0,716/0,182, realistická 0,681/0,716/0,189 → **0,905 / 1,000 / 1,035**. Kalibrace 0,85 dávala
    1,03/1,12/1,35, 0,6 0,92/1,03/1,15 (lesk tmavé látky kalibrace nezmenší). Ve stínu domu (−29,8; 11,8)
    proti E137 0,72/0,79/0,86 (E137 stín nepřijímá). Bunda odstín 44°, sytost 0,61; džíny 221°.
  - Stín: hrdina proti vypnutému příjmu stínu na slunci 1,01/1,00/1,01, ve stínu domu 0,82/0,79/0,69,
    dlažba vedle 0,81.
  - Testy: `tests/character-material.test.js` (7), `tests/e2e/postavy-mh-material.spec.js` (4: jas a barvy
    proti E137, stín a skupina chodců, atlas 404, `?textury-postav=0&stiny-postav=0`), pomocník
    `tests/e2e/hero-light.js`. Snímky `data-raw/kandidat/nahledy/material-hrdina-pred|po.jpg`,
    `material-chodci.jpg`, `material-stin.jpg` (1280 × 720, 121–162 kB).
  - Odchylky: **stín ≤ 60 %** z kritérií nejde splnit bez změny světla celé scény – dlažba ve stínu domu má
    81 % jasu na slunci (silná obloha, hemi 2,2 proti slunci 3,1), test hlídá bundu ≤ min(0,92; dlažba + 0,05).
    Tmavá skvrnka na pravé straně bundy hrdiny u ramene na L1 je v geometrii (vidět i bez atlasu,
    `?textury-postav=0`), ne v materiálu – návrh opravit v datech hrdiny L1. Atlas se po změně předvolby
    vymění bez nové kompilace; dočasné postavy zahřátí jen při startu, ne po `rebuildGraphics`.
    Obličej vychází o 9,5 % tmavší než E137 (E137 má jen barvu bez detailu kůže).

## Zbývá

- Krok 10: L0 a L2 ve hře (dnes všichni L1) přes `characterMaterialSpec`/`mhMaterialSpec`, složení L1/L2 při
  instalaci; případně předpočítat `poseTuning` všech typů při instalaci modelu (dnes 4–11 ms při prvním
  chodci daného typu); zahřátí pipeline i po změně předvolby.
- Krok 11: celá sada `npm run test:e2e`; na GitHubu se při push spouští jen `rychle`, `prohlizec` až u PR.
- Krok 4: kůže v podpaží saka M5, průnik ruky měřit proti kalhotám. Skvrnka na bundě hrdiny L1 (krok 9).

## Otevřené otázky

- Rozhodnuto autorem: obě varianty hrdiny zůstávají, výchozí `tricko`. Žena se sportovním topem zůstává.
- Cloud má Pillow 13.0.0, `tools/requirements.txt` povoluje < 13; kandidát sestaven ve venv (Pillow 12.3.0,
  libwebp 1.6.0). Jiná libwebp dá jiné bajty WebP.
- Kritérium „ve stínu domu ≤ 60 %“ (viz odchylky kroku 9): ponechat srovnání s dlažbou, nebo ztmavit stíny celé
  scény? Rozhodne autor.

## Poslední testy

- Krok 8 a oprava: `npm test` 1 015 OK, `npm run test:python` 302 OK, prohlížeč postavy-mh-pozy, postavy-mh,
  bike, character-motion 15/15.
- Krok 9: `npm test` 1 022 OK (nové 7), lint, format:check, code_metrics (79/29 jako dřív), build OK.
  Prohlížeč (`CI=1`, Chromium s WebGPU): postavy-mh-material 4/4 (26,3 min); budget, character, pedestrians,
  postavy-mh-pozy a postavy-mh 20/20 (25,2 min), očekávání a počty volání beze změny; po úpravě zahřátí
  postavy-mh znovu 3/3.
  `npm run test:python` nespuštěn (tools/ beze změny).
