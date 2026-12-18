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

## Odchylky (do protokolu)

- Tatra: čelní sklo bylo nálepkou přes plné čelo, proto je v plné úrovni čelo vyříznuté. Vnějšek
  plné úrovně má +26 trojúhelníků (4 034 → 4 060), vzhled zvenku stejný. Tatra nemá boční okno u
  řidiče (kabina 6,72–7,55 m je kratší než okenní pole), průhledné je jen čelní sklo.
- Autobus a trolejbus: přepážka za řidičem se posunula z 5,1/5,0 m na 4,2 m, jinak by se řidič
  nevešel. Interiér těchto dvou vozů se proto mění; hranici chůze hráče u řidiče řeší krok 4.
- `tests/transit-damage.test.js`: díly zrcátek a krytů už nejsou poslední v seznamu, test bere
  `TRANSIT_PARTS.slice(6, 8)` místo `slice(-2)`. Očekávání se nesnižuje.
- Okno ve stěně kabiny tramvaje a Tatry je v Cycles tmavé, protože kabina dostává světlo jen čelním
  sklem. Ve hře ověřit v kroku 5.

## Zbývá

2. Skládání a kreslení vozů. 3. Póza vsedě. 4. Řidiči ve vozech. 5. Snímky pro autora a **zastavit**.
6. Pošťák. 7. Přepínače a náhrady. 8. Zkoušky v prohlížeči. 9. Rozpočty a měření. 10. Uzavření.

## Poslední testy (krok 1)

- `npm run test:python` s `BLENDER_PYTHON` (bpy 5.3.0): `tests/test_mhd.py` 21/21, z toho 7 nových
  (`DriverCabTest`): sklo kabiny na místě skla z E146, vnějšek a lehká úroveň beze změny, nejvýš
  300 trojúhelníků na kabinu, stanoviště uvnitř karoserie a nad podlahou kabiny, body řidiče
  v dosahu, sklo okna ve stěně kabiny, přepážka za sedačkou; opakovatelné sestavení bajt po bajtu.
- Celé `npm run test:python`: 394 testů, OK, 16 přeskočeno.
- `npm test` 1 136/1 136 (2 nové testy `transitCabs`), `npm run lint`, `npm run format:check` a
  `npm run build` bez chyb. Prohlížečové testy až na konci etapy.
