# Stav etapy E144 · Realističtí chodci a hlavní postava z MakeHuman

Zadání: [docs/codex/E144.md](E144.md). Větev `claude/kind-knuth-1sx3i0`.

## Hotovo

- Krok 1 (0e5d6f8): `tools/postavy-mh.json` (anny 0.6.2, ara3d-data 1.3.0, CC0-1.0), `stahni.py` se sha256.
- Krok 2 (147ceaa): kostra, ragdoll a pózy z tabulky `KOSTRA_E137`; otisk `tests/fixtures/postava-e137.json`.
- Krok 3: typy těl (`telo.py`, `pack.py`, 13 typů). Odchylky: kvádry max(0,9; f90), paže 7°/9° od těla.
- Krok 4 (8fbdcfc): oblečení, vlasy, úrovně. Odchylky (meze podle měření): paprsky L1/L0 až 3,25 %,
  vazba dlouhých vlasů p95 12,4–14,2 mm, viditelné tělo L0 2 445–2 503.
- Krok 5 (3e805c2): hrdina `tricko`/`kosile`. Odchylky: tmavé prsty L2, stíny textury u kapes, kravata
  v barvě košile, kůže v podpaží saka M5, škvíra ponožky shoes06.
- Krok 6 (71aee61): `atlas.webp` 374 488 B, `postavy-mh.glb`, převzato.
- Krok 7 (169f75a): načtení za `?postava=realisticka`, zlaté vzorky proti Pythonu do 2e-6 m.
- Krok 8 (f9673a1, d2dbb53): `poseTuning`, IK, kolo, pizza, plavání, ragdoll. Odchylky: mávání 4–8 cm pod
  temenem, prokluz ≤ 2 cm do 1,4 m/s, zaparkovaná kola s rámem E137.
- Krok 9 (c860174): materiál `character-material.js` (atlas × barva vrcholu × `CHARACTER_GAIN` 0,55, světlo
  oblohy, stíny), přepínače `?textury-postav=0`, `?stiny-postav=0`. Jas obličej/bunda/džíny proti E137
  0,905/1,000/1,035. Odchylka: stín ≤ 60 % nejde bez změny světla scény (dlažba ve stínu 81 %).
- Krok 10 (necommitováno): úrovně podrobnosti a dvě opravy dat.
  - Data: skvrnka na bundě hrdiny L1 byla hrubé tričko (a kůže ramen), které prostupovalo záhybem bundy
    mezi vrcholy až o 6 mm. `hrdina.posun_trojuhelniku_pod_bundu` posouvá pod bundu i vnitřek trojúhelníků
    (paprsky z 15 bodů trojúhelníku), límec nad 1,5 m a trojúhelníky, které by se stočily o víc než 60°,
    nechá. Tečky na halence `female_elegantsuit01` L1: tělo silných typů prostupovalo v podpaží o víc než
    6 mm (strop odsunu L1); halenka má strop L1 20 mm (`MAX_NAD_TELEM_KUSU`), látka L1 se odsouvá i nad
    trojúhelníky sousedící s maskou (`se_sousedy`). Hrdina L0/L1/L2 5 462/1 908/820 (košile 5 630/1 980/820),
    GLB 2 195 648 B (≤ 2,2 MB), atlas beze změny. Převzato, zlaté vzorky obnoveny.
  - Hra: `src/entities/character-lod.js` (`characterLevels`, `levelForDistance`, `L0Cache`), výběr jednou
    za 4 snímky, L0 < 12 m (zpět nad 15), L1 < 40 m (zpět nad 48), stropy 4/16, 4/12, 2/8, 0/4, hrdina L0
    (nízká L1), L0 jen s atlasem, `?urovne-postav=0`. `models.js`: L1 a L2 všech 41 podob při instalaci,
    `poseTuning` všech 13 typů předem, L0 líně (1 za snímek, LRU s odkazy 8/8/4/0), výměna geometrie
    a materiálu bez nových pipeline, L2 materiál L1 bez stínu. Zahřátí postav i po `rebuildGraphics`.
    `measure_map.mjs --dav` (32 chodců 3–95 m před hrdinou na náměstí) a `--headed`.
  - Testy: `tests/character-lod.test.js` (8), `tests/e2e/budget-chodci.spec.js` + `tests/budgets-e144.json`
    (E137: volání/trojúhelníky ultra 165/362 610, vysoká 132/290 088, střední 63/138 684, nízká 11/24 188),
    3 testy E144 v `pamet.spec.js`, Python `test_okoli_ramen_bez_prosvitani`,
    `test_triko_mezi_vrcholy_skrz_zahyb_bundy`, `test_telo_l1_nevycniva_z_halenky` (metrika
    `kusy.telo_v_latce`: před 228–321 px na typ, po 49–90, mez 95), `TeloVLatce`. Hrdina L1 1 934 → 1 908
    v `character-mh.test.js` a `postavy-mh.spec.js` (ten nově s `?urovne-postav=0`, hlídá L1).
  - Dav realistických: ultra 93/214 576, vysoká 78/174 778, střední 41/89 191, nízká 11/15 404 (hrdina
    1 908, nikdo L0); úrovně L0/L1/L2 (s hrdinou) vysoká 3/12/18, střední 2/8/11.
  - Měření (cloud, SwiftShader): instalace složení 40–68 ms, `poseTuning` 43–68 ms (Node studeně 110/99);
    logika úrovní průměrně 0,008–0,050 ms/snímek (jeden výběr až 5,8 ms, nejspíš úklid paměti); složení L0
    1,6–7,6 ms, první až 22–44 ms; geometrie postav 5,1–6,4 MB. `measure_map --camera=foot-behind --dav --software-webgpu --headed`
    (1920 × 1080, vysoká): E137 práce medián 66,3 ms, příprava 47,5 ms, 724 volání, 1 138 666 trojúhelníků;
    realistické 49,6 ms, 36,9 ms, 650, 1 015 324; GPU bez měření, 2–4 snímky/s, rozpočty „neprůkazné“.
  - Snímky `data-raw/kandidat/nahledy/urovne-dav.jpg`, `urovne-halenka.jpg`, `urovne-halenka-detail.jpg`,
    `urovne-hrdina-l1.jpg` (1280 × 720, 137–164 kB): skvrnka na bundě zmizela.
  - Odchylky: na halence zblízka zůstaly dvě černé tečky u lemu (černá sukně stejného kusu prostupuje lemem
    halenky L1, ne tělo) a úzký proužek kůže mezi rukávem a bokem; návrh opravit v kroku 4 (průnik kusu se
    sebou). Složení L0 v jednom snímku (do 7,6 ms, první až 44 ms) přesahuje rozpočet logiky 2 ms; návrh
    skládat L0 po částech nebo ve Workeru. Výkon na skutečné grafice neověřen (SwiftShader), výchozí
    zůstává E137. Přechody úrovní hlídá hystereze v Node, ne snímky.

## Zbývá

- Krok 11: celá sada `npm run test:e2e`; na GitHubu se při push spouští jen `rychle`, `prohlizec` až u PR.
  Měření `measure_map --dav` na skutečné grafice (autor), rozhodnutí o výchozí postavě.
- Krok 4: kůže v podpaží saka M5, průnik ruky proti kalhotám, sukně skrz lem halenky L1.

## Otevřené otázky

- Rozhodnuto autorem: obě varianty hrdiny zůstávají, výchozí `tricko`. Žena se sportovním topem zůstává.
- Cloud má Pillow 13.0.0, `tools/requirements.txt` povoluje < 13; kandidát sestaven ve venv (Pillow 12.3.0,
  libwebp 1.6.0). Jiná libwebp dá jiné bajty WebP.
- Stín ≤ 60 %: doporučení ponechat srovnání s dlažbou (bunda ≤ min(0,92; dlažba + 0,05)); autor nic
  nenamítl, kritérium se nemění.

## Poslední testy

- Krok 10: `npm test` 1 030 OK, lint, format:check, code_metrics (79/29), build OK; `npm run test:python`
  306 OK (11 přeskočeno), z dat 123 OK; flake8 čistý. Prohlížeč (`CI=1`, Chromium s WebGPU) po převzetí dat:
  budget-chodci, budget (`budgets-e17.json` beze změny), character, pamet, pedestrians, postavy-mh,
  postavy-mh-pozy a postavy-mh-material 32/32 (1,2 h), bez chyb v konzoli i v emulaci telefonu a v nízké.
