# Stav etapy E147: řidiči MHD a pošťák

- Větev `claude/stoic-carson-cveem2`, zadání `docs/codex/E147.md` (fc9469f), výchozí `main` 5a67946.

## Hotové kroky

1. **Stanoviště a sklo v modelu.** `tools/blender/mhd.py` přidává díly `kabina-sklo` (8), `stanoviste` (9)
   a `kabina` (10). Sklo čela a bočního okna u kabiny (plná úroveň) je v dílu `kabina-sklo`, jinak beze
   změny (stejný počet trojúhelníků skla u všech vozů). Kabina má stěny, podlahu, strop, pult nebo
   palubní desku, sedačku, páku (tramvaje) nebo volant (autobus, trolejbus). Body pro řidiče (sedák,
   opěradlo, ruce, nohy, podlaha, strop, ovladač) jsou v `extras.stanoviste` uzlu `{vuz}-plna`;
   hra je čte přes `transitCabs()` a poškozená data zahodí. `composeTransit` zatím kreslí sklo
   kabiny neprůhledné v karoserii jako v E146 (průhlednost až v kroku 2).
   `public/models/mhd.glb` 1 411 128 B (+46 240 B), převzato z `data-raw/kandidat/mhd-e147.glb`
   po porovnání s E146.

2. **Skládání a kreslení vozů.** `composeTransit(…, cabs)`: s řidiči v plné úrovni karoserie se
   stanovištěm a vnitřkem kabiny a sklo kabiny jako samostatná síť `cabGlass` s materiálem
   `transitCabGlassMaterial` (sklo vozu, neprůhlednost 0,35, bez zápisu hloubky, v noci svítí jako sklo
   karoserie). V lehké úrovni je síť skrytá a sklo je v karoserii; při svezení stanoviště v karoserii a
   okno ve stěně kabiny tramvaje a Tatry mezi průhlednými okny. Přepínač `transitDriversWanted()`:
   `?ridici=0`, `?profese=0` a bez modelu postav vypnuto (`setTransitDrivers` pro testy).
   Promáčknutí a popraskání (E141) platí i pro sklo kabiny, `releaseTransit` ho vrátí.

3. **Póza vsedě.** `driveFit(kostra, kabina)` v `character-skeleton.js`: pánev skloněná o 20° dozadu
   spodkem na sedáku, trup 5° dopředu, chodidla na podlaze s lýtky skoro svisle (IK nohou), dlaně na
   úchopech (IK paží jako u lopaty), vrací pózu, polohu a natočení postavy ve voze. `characterPose`
   s `s.rizeni` pózu převezme, `s.dvere` (0–1, `doorGlance`, 0,6 s) otočí hlavu o 32° ke dveřím.
   Výpočet trvá 3–30 ms na postavu a kabinu (krok 4 ho uloží do mezipaměti).
   Model: sedačka tramvaje a autobusu o 10 cm dopředu, pult tramvaje z 4,08 na 4,0 m a body nohou
   33 cm před středem sedáku (jinak by řidič nedosáhl na volant a pult). Vnějšek a sklo beze změny.

4. **Řidiči ve vozech.** Pravidla v `src/game/transit-drivers.js`: postava podle čísla spoje
   (`ridic`/`ridicka`), strop 8/8/4/0 (ultra/vysoká/střední/nízká), L1 do 30 m, L2 do 75 m, jen
   článek v plné úrovni, nejbližší první; ve voze, kterým hráč jede, vždy L0 (i v nízké), vůz řízený
   na směně bez řidiče. `src/entities/transit-drivers.js` posadí postavu jako dítě prvního článku
   (sedí, jede s vozem, bez stínu), posazení počítá nejvýš jedno za snímek a pamatuje si je,
   `warmDriverFits` je spočítá po načtení profesí. Při otevřených dveřích se řidič ohlédne.
   Bez profesí (i po chybě stahování) se řidiči i průhledné sklo vypnou. V autobusu a trolejbusu
   hráč dojde k přepážce, na místo řidiče ne (`canStand`, `DRIVER_PARTITION`).

5. **Snímky pro autora.** Autor náhledy schválil 18. 12. 2026 („Schvaluji náhledy“), okno zůstává ve dveřích. Mac (`mereni/e147-snimky.mjs`, sestavení dc387fd): řidiči sedí ve
   všech čtyřech typech vozů, drží volant, bez chyb v konzoli. Snímky odhalily chybu kroku 1: stěna
   kabiny tramvaje a Tatry v interiéru neměla otvor okna (sklo leželo na plných dveřích), takže při
   svezení řidič vidět nebyl. Oprava v `mhd.py`: stěna s dveřmi je v interiéru dvakrát, celá (díl
   `kabina`, bez řidičů, stejné trojúhelníky jako E146) a s otvorem okna (díl `stanoviste`, s řidiči,
   +28 trojúhelníků). `mhd.glb` 1 415 728 B (E146 + 50 840 B). Druhé snímky (520080d): oknem je vidět
   ulice před vozem, řidič uprostřed jen od cestujícího stojícího stranou (okno je ve dveřích u kraje).
   V Tatře prostupovala opěrka hlavy a horní hrana opěradla o 1–3 cm stěnou kabiny: opěradlo je teď
   skloněné o 6° (dřív 10°), body řidiče beze změny, nový test `test_station_stays_behind_the_cab_wall`.
   Konečné snímky v `docs/E147/nahledy-*.jpg`: 14 × 1 280 × 720 px, 60–161 kB, Mac autora (Apple M4,
   Chromium, WebGPU), sestavení 990c250, vysoká předvolba, 9. 11. 2026, jasno, skript
   `mereni/e147-snimky.mjs`; přeneseny dočasnou větví `docasne/e147-nahledy` (smazána).

## Odchylky (do protokolu)

- Tatra: čelní sklo bylo nálepkou přes plné čelo, proto je v plné úrovni čelo vyříznuté. Vnějšek
  plné úrovně má +26 trojúhelníků (4 034 → 4 060), vzhled zvenku stejný. Tatra nemá boční okno u
  řidiče (kabina 6,72–7,55 m je kratší než okenní pole), průhledné je jen čelní sklo.
- Autobus a trolejbus: přepážka za řidičem se posunula z 5,1/5,0 m na 4,2 m, jinak by se řidič
  nevešel. Interiér těchto dvou vozů se proto mění; hranici chůze hráče u řidiče řeší krok 4.
- `tests/transit-damage.test.js`: díly zrcátek a krytů už nejsou poslední v seznamu, test bere
  `TRANSIT_PARTS.slice(6, 8)` místo `slice(-2)`. Očekávání se nesnižuje.
- Svezení bez řidičů: vnější sklo kabiny je celé v karoserii, v E146 jeho část (20 trojúhelníků
  u 40T, 10 u autobusu a trolejbusu) chyběla. Zevnitř se kreslí jen líc, rozdíl není vidět.
- Starší testy `transit-model` a `transit-damage` běží bez řidičů (`?ridici=0` = vzhled E146),
  nové testy s řidiči. Očekávání se nesnižují.
- Vzhled kroku 2 v Chromiu v cloudu ověřit nejde (bez WebGPU); snímky ze hry jsou krok 5 na Macu.
- Bez načtených profesí (chyba stahování) se řidiči vypnou pro nově vytvořené vozy; vozy vzniklé
  před chybou (vzácné, profese se stahují hned po startu) mají do odjezdu prázdnou kabinu.
- V Node (bez textur profesí) kreslí postava profese L2; test proto ověřuje zvolenou úroveň.
- Úhel v koleni je 98–103° (mezi stehnem a lýtkem, zadání 85–105° čteno takto). Při ohnutí kloubu
  o 90° by se při sedáku 50 cm nad podlahou špička boty zabořila do podlahy.
- `tests/test_mhd.py`: body nohou 0,15–0,45 m před sedákem (dřív 0,3–0,65) a opěradlo autobusu
  nejvýš 0,35 m za přepážkou (dřív 0,25), protože se sedačka posunula dopředu.
- Okno ve stěně kabiny: `tests/transit-model.test.js` dřív žádal za oknem neprůhlednou plochu (plné
  dveře), nově paprsek oknem prochází otvorem a zasáhne sedačku řidiče; bez řidičů okno zakrývá stěna.
  Test bez řidičů povoluje v interiéru díl `kabina` (celá stěna, dřív v dílu interiér).

## Zbývá

6. Pošťák. 7. Přepínače a náhrady. 8. Zkoušky v prohlížeči. 9. Rozpočty a měření. 10. Uzavření.

## Poslední testy (kroky 1–4)

- `npm run test:python` s `BLENDER_PYTHON` (bpy 5.3.0): `tests/test_mhd.py` 21/21, z toho 7 nových
  (`DriverCabTest`): sklo kabiny na místě skla z E146, vnějšek a lehká úroveň beze změny, nejvýš
  300 trojúhelníků na kabinu, stanoviště uvnitř karoserie a nad podlahou kabiny, body řidiče
  v dosahu, sklo okna ve stěně kabiny, přepážka za sedačkou; opakovatelné sestavení bajt po bajtu.
- Celé `npm run test:python`: 394 testů, OK, 16 přeskočeno.
- Krok 2: `npm test` 1 143/1 143 (nové: počty E146 bez řidičů, přírůstek s řidiči, volání kreslení,
  pohled čelním sklem na stanoviště, okno ve stěně kabiny, přepínače, popraskání skla kabiny),
  `npm run lint`, `npm run format:check` a `npm run build` bez chyb. Prohlížečové testy na konci etapy.
- Krok 3: `npm test` 1 149/1 149 (nový `transit-driver-pose.test.js`: meze kloubů a bez NaN, pánev
  na sedáku ± 2 cm, chodidla na podlaze, úhel v koleni, dlaně do 3 cm, lokty dole, nic pod podlahou
  ani nad stropem, kolena pod pultem, hlava ke dveřím 25–40°), `npm run test:python` 394 OK
  (16 přeskočeno), lint, format:check a build bez chyb.
- Krok 4: `npm test` 1 159/1 159 (nový `transit-drivers.test.js`, 10 testů: stejný spoj stejná
  postava, úrovně podle vzdálenosti, stropy podle předvolby a nejbližší první, svezení v nízké
  předvolbě, směna bez řidiče, řidič jen v prvním článku čelem vpřed na sedačce, ohlédnutí a návrat,
  bez profesí a s `?ridici=0` nikdo, zásoba postav, předehřátí, přepážka v autobusu a trolejbusu),
  lint, format:check a build bez chyb.
- Oprava okna ve stěně kabiny (krok 5): `tests/test_mhd.py` 22/22 (nový test: stěna celá bez řidičů,
  s otvorem velikosti okna s řidiči), celé `npm run test:python` 395 OK (16 přeskočeno), `npm test`
  1 159/1 159, lint, format:check a build bez chyb.
- Opěradlo (krok 5): `tests/test_mhd.py` 23/23, celé `npm run test:python` 396 OK (16 přeskočeno),
  `npm test` 1 158/1 159 (časový test `arrest-scene` 63,8 ms nad 50 ms při souběhu; samostatně 3× 15/15),
  lint, format:check a build bez chyb.
