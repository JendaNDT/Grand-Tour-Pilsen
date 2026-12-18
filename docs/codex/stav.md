# Stav etapy E147: řidiči MHD a pošťák

- Větev `claude/stoic-carson-cveem2`, zadání `docs/codex/E147.md` (fc9469f), výchozí `main` 5a67946.

## Hotové kroky

1. **Stanoviště a sklo v modelu.** `tools/blender/mhd.py` přidává díly `kabina-sklo` (8), `stanoviste` (9)
   a `kabina` (10). Sklo čela a bočního okna u kabiny (plná úroveň) je v dílu `kabina-sklo`, jinak beze
   změny (stejný počet trojúhelníků skla u všech vozů). Kabina má stěny, podlahu, strop, pult nebo
   palubní desku, sedačku, páku (tramvaje) nebo volant (autobus, trolejbus). Body pro řidiče (sedák,
   opěradlo, ruce, nohy, podlaha, strop, ovladač) jsou v `extras.stanoviste` uzlu `{vuz}-plna`;
   hra je čte přes `transitCabs()` a poškozená data zahodí.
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
   článek v plné úrovni, nejbližší první; ve voze, kterým hráč jede, L0 (v nízké L1, viz odchylky),
   vůz řízený na směně bez řidiče. `src/entities/transit-drivers.js` posadí postavu jako dítě
   prvního článku (sedí, jede s vozem, bez stínu), posazení počítá nejvýš jedno za snímek a pamatuje
   si je, `warmDriverFits` je spočítá po načtení profesí. Při otevřených dveřích se řidič ohlédne.
   Bez profesí (i po chybě stahování) se řidiči i průhledné sklo vypnou. V autobusu a trolejbusu
   hráč dojde k přepážce, na místo řidiče ne (`canStand`, `DRIVER_PARTITION`).

5. **Snímky pro autora.** Schváleno 18. 12. 2026 („Schvaluji náhledy“). Snímky z Macu odhalily, že
   stěna kabiny tramvaje a Tatry v interiéru neměla otvor okna: stěna s dveřmi je teď dvakrát, celá
   (díl `kabina`, bez řidičů, jako E146) a s otvorem (díl `stanoviste`, +28 trojúhelníků). Opěradlo
   Tatry skloněné o 6° (dřív 10°), aby neprostupovalo stěnou (`test_station_stays_behind_the_cab_wall`).
   `mhd.glb` 1 415 728 B (E146 + 50 840 B). Snímky `docs/E147/nahledy-*.jpg` (14 × 1 280 × 720 px,
   60–161 kB, Apple M4, Chromium, WebGPU, sestavení 990c250, vysoká, `mereni/e147-snimky.mjs`).

6. **Pošťák.** Pravidla v `src/game/post-round.js`: všední dny 8:00–12:00 (`?postak=vzdy` kdykoli,
   `?postak=0` nikdy), nejvýš jeden, s policisty a dělníky nejvýš polovina chodců, pauza 2 min po
   zmizení, podoba `(den·7) mod 24`, ne blíž než 150 m od náměstí (`SQUARE_CENTER`), zastavení po
   30–60 m u domu do 6 m kolmo od chodníku (`houseBeside`, `world.buildingAt`), doručování 4–6 s.
   `src/entities/post-walker.js` (PedManager): vzniká a mizí jako chodec 30–170 m mimo dohled, jde
   ulicemi obytná až hlavní, které nevedou k náměstí, dojde ke zdi, otočí se, doručí a vrátí se na
   chodník; uskočení, pád, klakson a mávání doručování přeruší a jde dál. Síť a úhly se připraví po
   kouscích (asi 3 + 5 ms). Póza `dorucovani` (`deliveryFit` v `character-skeleton.js`, IK paže
   k brašně z geometrie kusu `bagBox` a k bodu podání, `deliveryPose` v `character-pose.js`).
   Dělníci počítají s přítomným pošťákem (`RoadworksCrew.wanted`).

7. **Přepínače a náhrady.** `tests/drivers-post-switches.test.js` (6 testů): `?ridici=0` dává u všech
   šesti vozů a úrovní stejná volání, materiály a trojúhelníky jako E146 (tabulka změřená ve stromu
   5a67946, přírůstky jen podle odchylek níže), s řidiči v lehké úrovni stejné viditelné sítě;
   `?postak=0` chodí chodci, policisté a dělníci stejně jako hra s vypnutým pošťákem a v 7:30 stejně
   jako zapnutá hra; `?postak=vzdy` ukáže pošťáka v 7:30; `?profese=0` a chyba stahování vypnou řidiče,
   průhledné sklo i pošťáka bez chyby v konzoli; uložená hra E146 (v2) se načte a nový klíč nepřibude.
   Jednorázově ověřeno i proti stromu 5a67946: polohy chodců v 10:00 a 7:30 (Lochotín, 60 s) shodné.

8. **Zkoušky v prohlížeči.** `tests/e2e/transit-drivers.spec.js` (9, každý vůz zvlášť) a
   `post.spec.js` (4). Řidič ve všech čtyřech vozech: 5 a 20 m L1, 45 a 58 m L2, 100 m lehký model
   bez řidiče, pánev v ose vozu čelem vpřed; zblízka 4 603–13 724 px řidiče (šum do 539), při svezení
   L0, 2 180–11 166 px, oči hráče nejblíž 0,64 m od pánve, za přepážku autobusu a trolejbusu ne.
   Pošťák (středa 10:00) se objeví za 0,3 s, zastaví 3,0–3,9 m od chodníku čelem ke zdi, ruka 0,10 m
   za lícem zdi ve výšce 1,14–1,15 m; v sobotu a ve 13:00 nechodí. Snímek až po 20 vykresleních.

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

- Pošťák sahá do brašny levou rukou: brašna (E145, schválená) visí na levém boku natočená k zádům
  (střed schránky 16–18 cm za osou těla), pravá ruka by musela za záda na druhý bok. Dopis jako model
  není, podání ukazuje natažená ruka 5 cm před zdí ve výšce 1,06–1,25 m.
- Kde dům u chodníku není, pošťák jde dál a další dům hledá až za 30–60 m.
- Nízká předvolba nemá postavy L0 (E144, `L0_CACHE_LIMIT.low = 0`), řidič vozu, kterým hráč jede,
  je tam L1. Zadání L0 v nízké nežádá; zkouška telefonu L1 očekává.

## Zbývá

9. Rozpočty a měření. 10. Uzavření (konečný běh zkoušek v prohlížeči z pracovní kopie na Macu).

## Poslední testy

- Kroky 1–5: `tests/test_mhd.py` 23/23, `npm run test:python` 396 OK (16 přeskočeno), nové Node testy
  `transit-model`, `transit-driver-pose`, `transit-drivers` (10). `arrest-scene` jednou 63,8 ms při souběhu.
- Krok 6: `npm test` 1 172/1 172 (nový `post-round.test.js`, 13 testů), lint, format:check, build.
- Krok 7: `npm test` 1 178/1 178, lint, format:check a build bez chyb. Simulace v testu předem
  spočítá pózy s lopatou (jinak se v prvním běhu procesu počítají až během hry a dělníci přijdou později).
- Krok 8: na Macu (Apple M4, Chromium, WebGPU, sestavení 47d9107) 13/13 za 19,8 min; zkoušky běžely
  jako kopie v `mereni/e147-k8-specs` (jen cesty importů). `npm test` 1 178/1 178, lint, format:check
  a build bez chyb.
