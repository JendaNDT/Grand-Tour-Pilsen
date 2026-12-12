# Stav etapy E144 · Realističtí chodci a hlavní postava z MakeHuman

Zadání: [docs/codex/E144.md](E144.md). Větev `claude/kind-knuth-1sx3i0`.

## Hotovo

- Krok 1: zadání a stažení podkladů (commit 0e5d6f8).
  - `tools/postavy-mh.json`: archivy anny 0.6.2 (PyPI) a ara3d-data 1.3.0 (npm) s adresou, velikostí,
    sha256 a doklady licence CC0-1.0; seznam 654 souborů s otisky (macrodetails včetně `height/`
    a `proportions/`, `breast/`, rig a váhy game_engine, 27 `.pack`, 42 textur).
  - `tools/postavy_mh/stahni.py`: ověří archivy před rozbalením, odmítne celý archiv s jakoukoli
    nebezpečnou položkou, rozbaluje přes dočasné soubory s ověřením sha256, opakuje přerušené stažení.
  - `tests/test_postavy_mh_zdroje.py` (20 testů), README, „O hře“ a `docs/data.md` doplněné.
  - Odchylky: zadání doplněno o `targets/breast/*`; `doklad` je seznam citací; vynechané textury
    `_solid`, `_racer`, normálové mapy; rozbalovač odmítá i nebezpečné položky mimo seznam.
- Krok 2: kostra, ragdoll a pózy z tabulky kloubů beze změny chování.
  - `src/entities/character-skeleton.js`: tabulka `KOSTRA_E137` (19 bodů se jmény jako v `telo.py`,
    středy a kvádry 11 dílů, úhly póz telefon a ruce v bok) a čisté funkce `ragdollParts`,
    `boneJoints`, `carryAnchor`, `poseTuning`, `forwardKinematics`, vše ve 3D (z ≠ 0 dovoleno).
  - Z tabulky berou čísla `ragdoll.js`, `falls.js`, `models.js` (kosti chodce, padlá síť bere
    geometrii a materiál chodící sítě), `character-pose.js`, `bike-model.js`, `shared-bikes.js`,
    `player.js` (plavání krk.y − 0,29 / − 0,16) a `missions.js` (krabice pěšky z kostry).
  - Otisk chování z revize 0e5d6f8 v `tests/fixtures/postava-e137.json`; pád v Joltu, kosti,
    telefon, pózy i plavání bitově shodné, natočení jezdce na kole liší nejvýš o 1,44e-15 rad.
  - Odchylky: upraven i `shared-bikes.js` (RIDER_ORIGIN, tuning jezdce); úhly póz telefon a ruce
    v bok uložené v tabulce, dokud krok 8 nedodá IK; tabulka má navíc temeno, dvě oči a dlan-1.
- Krok 4: oblečení, vlasy a úrovně chodců (commit 8fbdcfc a oprava vad).
  - Oprava: ponožky shoes06 už neprosvítají nohavicí (0 na 9 oblečení × 6 typů × L0/L1), díry po
    masce na zátylku zmizely, ověření masek nevrací tělo prostrčené látkou, otisk bpy zahrnuje
    parametry a text skriptu. Kontrola po opravě skončila po 1. kole; data se znovu ověří v kroku 5.
  - `tools/postavy_mh/kusy.py`: 9 oblečení, 3 boty, 7 účesů a oči napasované na M2/Z2, vazba na
    trojúhelníky L0 proxy (výběr z 96 kandidátů podle nejmenší odchylky na všech typech pohlaví),
    masky skrytého těla (deleteVerts + paprsky), kšiltovka, batoh, telefon, paprskové kontroly.
  - `tools/blender/postavy_mh_urovne.py` (jméno kvůli kolizi s balíčkem): zjednodušení kusů, skořápky
    vlasů L1/L2 bez textury, 9 vodotěsných obálek L2; `sestav.py kusy` a `sestav.py urovne`.
  - Manifest: `polozky` (22 kusů, skupiny ostrovů, cíle) a `pravidla` (batoh ne s long01 ani braid01,
    kšiltovka jen muži se short02–04, casualsuit05 ne do 25° od žluté).
  - Odchylky (do protokolu, meze v testech podle změřených hodnot s rezervou):
    - neshoda paprsků L1 proti L0 až 3,25 % (zadání 1 %): holá proxy741 se od 1591/1605 liší
      už o 1,0–3,5 %, kusy samy nejvýš 2,14 %;
    - vazba dlouhých vlasů p95 12,4–14,2 mm (braid01, long01 hlavně na Z5; zadání 12), p99 ≤ 16;
      průnik long01 L0 na Z6 38 vrcholů (mez 35);
    - viditelné tělo L0 2 445–2 503 (zadání 2 300): hlava a ruce mají samy ~2 150; celkové stropy
      splněné (nejhorší podoba L0 4 981, L1 2 383, L2 976);
    - cíle L0 u female_casualsuit02 a sportsuit01 1 050, female_elegantsuit01 1 150;
    - paprsky masky 128 směrů místo 64; Solidify bez even offset.
- Krok 3: generátor typů těl (čistý Python s numpy, bez Blenderu).
  - `python3 -I tools/postavy_mh/sestav.py tela --data data-raw/postavy-mh/rozbaleno --cil
    data-raw/postavy-mh/mezi` zapíše `tela-topologie.npz`, 13× `telo-<typ>.npz` a `tela-zprava.json`
    (5,4 s, dva běhy bajtově shodné). Čte jen soubory z manifestu s ověřeným sha256.
  - `pack.py` (čtení MHP1 s kontrolami, napasování mhclo), `telo.py` (makra, LBS přepózování do
    klidové pózy, měřítko, kostra 19 bodů, kvádry a váhy 11 dílů v u8), `npz.py` (deterministický zápis
    bez pickle), tabulka `typy` v manifestu.
  - Výsledky: výšky ±4,3 mm, kotník 0,010 m vně kyčle, zápěstí z ≤ 0,098 m, klouby proti rigu 0,0001 mm,
    odstup ruky od těla ≥ 6,2 mm (L0, M5), UV medián 0,0035–0,0047, UV u švů p95 ≤ 0,015.
  - Odchylky: kvádry zmenšené max(0,9; f90), aby obsahovaly ≥ 90 % vrcholů; všem typům target
    `nipple-point-decr`; uzly makra podle `human.py`; chybějící kombinace averagecup-averagefirmness
    povolena; v proxy741 2 prohozené úhlopříčky v podpaží; pokrčení prstů 18/28/22°; celá paže 7°/9°
    od těla (předloktí dřív o 3° blíž, prsty se zanořovaly do stehna); temeno = nejvyšší vrchol,
    dlaň = střed ruky a kořenů prstů. Bajtová shoda npz jen na stejném stroji, GLB vyřeší kvantizace.

## Zbývá

- Krok 5 (hlavní postava), první část hotová: `hrdina.py`, `nahledy.py`, `palety.mjs`, `sestav.py
  hrdina` a `nahledy-barvy`; hrdina tričko L0/L1/L2 5 488/1 995/820, košile 5 636/2 061/820 (oblečení
  L0 2 209 > 2 200, snížit cíl košile na 410). Náhledy poslány autorovi. Zbývá: potom testy, dvojí sestavení a testy
  `KusyZDat`/`UrovneZDat` nad opravou kroku 4 (klín L2 sportsuit01, zářez L1, mez těla skrz
  oblečení 10 vrcholů, medián neshody žen 0,016). Kroky 6–11 podle zadání.
- Krok 7: tabulku typu z GLB převést na tvar `{ body, dily }` a nastavit `userData.geo` přes
  `characterSkeleton(kostra)`; přidat test kostí `makePedMesh`, `makeFallenMesh` a kola se z ≠ 0.
- Krok 8: IK pro telefon, ruce v bok a krabici u jiných koster; posun sedla kola podle výšky.
- Krok 4: kontrolu průniku ruky dělat proti kalhotám (odstup od kůže stehna jen 6,2–11 mm).
- Kroky 7/8: kvádr předloktí se v klidu překrývá se stehnem o 0–18 mm (Z3); vypnout kolizi
  předloktí–stehno nebo zmenšit kvádry. Dlaň hrdiny (−0,244; 0,852; 0,104) je jinde než v E137.
- Krok 11: celá sada `npm run test:e2e` (v kroku 2 proběhlo 16 souborů postav, kol, vody, zakázek,
  otisku simulace a paměti); na GitHubu se při push spouští jen `rychle`, `prohlizec` až u PR.

## Otevřené otázky

- Hlavní postava: tmavé tričko pod bundou (výchozí), nebo tmavá košile s límečkem z téhož outfitu?
  Rozhodne autor podle náhledů po kroku 5.
- Prostředí cloudu má Pillow 13.0.0, `tools/requirements.txt` povoluje jen < 13. Verze numpy
  a Pillow do klíče `verze` doplnit v kroku 6, až na nich bude záviset WebP.

## Poslední testy

- Krok 1: `npm test` 975 OK; lint, format:check, build OK; stažení a rozbalení obou archivů ověřeno;
  `tests/e2e/menu.spec.js` 5/5 (s `CI=1`, limit 300 s jako na GitHubu).
- Krok 2: `npm test` 987 OK (12 nových v `tests/character-skeleton.test.js` včetně zapojení plavání
  a krabice pizzy); lint, format:check, `code_metrics`, build OK; prohlížeč s `CI=1`: 16 souborů
  (character, character-motion, pedestrians, foot-controls, bike, bike-guide, water, pizza, taxi,
  regional-taxi, street-collision, otisk-simulace, pamet, work, game, arrest) 68 OK, 1 záměrně
  přeskočený; mutační zkoušky (z kloubu, FK, délka předloktí, prohozené plavání, větev krabice) chytí.
- Krok 4: `npm run test:python` 235 OK, 7 přeskočených; postavy s daty a bpy 134 OK (Blender dvakrát
  bajtově shodný, druhá fáze shodná, 108 souborů shodných ve dvou úplných bězích); bez dat 134 OK,
  30 přeskočeno; flake8 a format:check OK.
- Krok 3: `npm run test:python` 177 OK, 7 přeskočených (Blender, městský archiv);
  `tests.test_postavy_mh_tela` a `…_zdroje` se staženými daty 76 OK, bez dat 42 OK a 14 přeskočeno;
  flake8 bez nálezů; nezávislé sestavení shodné s `data-raw/postavy-mh/mezi` (sha256 všech 15 souborů);
  6 860 náhodně pokažených vstupů bez neošetřené výjimky; podvržený target odmítnut s kódem 1.
