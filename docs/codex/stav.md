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
- Bez načtených profesí (chyba stahování) by kabina byla prázdná za průhledným sklem. Řeší krok 4/7.
- Okno ve stěně kabiny tramvaje a Tatry je v Cycles tmavé, protože kabina dostává světlo jen čelním
  sklem. Ve hře ověřit v kroku 5.

## Zbývá

3. Póza vsedě. 4. Řidiči ve vozech. 5. Snímky pro autora a **zastavit**.
6. Pošťák. 7. Přepínače a náhrady. 8. Zkoušky v prohlížeči. 9. Rozpočty a měření. 10. Uzavření.

## Poslední testy (kroky 1 a 2)

- `npm run test:python` s `BLENDER_PYTHON` (bpy 5.3.0): `tests/test_mhd.py` 21/21, z toho 7 nových
  (`DriverCabTest`): sklo kabiny na místě skla z E146, vnějšek a lehká úroveň beze změny, nejvýš
  300 trojúhelníků na kabinu, stanoviště uvnitř karoserie a nad podlahou kabiny, body řidiče
  v dosahu, sklo okna ve stěně kabiny, přepážka za sedačkou; opakovatelné sestavení bajt po bajtu.
- Celé `npm run test:python`: 394 testů, OK, 16 přeskočeno.
- Krok 2: `npm test` 1 143/1 143 (nové: počty E146 bez řidičů, přírůstek s řidiči, volání kreslení,
  pohled čelním sklem na stanoviště, okno ve stěně kabiny, přepínače, popraskání skla kabiny),
  `npm run lint`, `npm run format:check` a `npm run build` bez chyb. Prohlížečové testy na konci etapy.
