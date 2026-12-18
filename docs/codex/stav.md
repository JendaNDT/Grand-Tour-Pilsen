# Stav etapy E147: řidiči MHD a pošťák

- Větev `claude/stoic-carson-cveem2`, zadání `docs/codex/E147.md` (fc9469f), výchozí `main` 5a67946.
- Podrobnosti kroků 1–8 jsou ve stavu u commitu d16e4ce (`git show d16e4ce:docs/codex/stav.md`).

## Hotové kroky

1. **Stanoviště a sklo v modelu** (`tools/blender/mhd.py`): díly `kabina-sklo`, `stanoviste`, `kabina`,
   body pro řidiče v `extras.stanoviste`, `transitCabs()`. `mhd.glb` 1 415 728 B (E146 + 50 840 B).
2. **Skládání a kreslení vozů:** sklo kabiny jako síť `cabGlass` (průhledné 0,35), stanoviště v plné
   úrovni, přepínač `transitDriversWanted()` (`?ridici=0`, `?profese=0`, bez modelu postav).
3. **Póza vsedě:** `driveFit` (IK nohou a paží), ohlédnutí ke dveřím `doorGlance`.
4. **Řidiči ve vozech:** `src/game/transit-drivers.js`, `src/entities/transit-drivers.js`; strop
   8/8/4/0, L1 do 30 m, L2 do 75 m, ve voze hráče L0; přepážka `DRIVER_PARTITION`.
5. **Snímky pro autora:** schváleno 18. 12. 2026, `docs/E147/nahledy-*.jpg` (14 snímků, sestavení 990c250).
6. **Pošťák:** `src/game/post-round.js`, `src/entities/post-walker.js`, póza `dorucovani`
   (`deliveryFit`), všední dny 8–12 h, `?postak=vzdy|0`; síť a úhly po kouscích (asi 3 + 5 ms).
7. **Přepínače a náhrady:** `tests/drivers-post-switches.test.js` (6 testů).
8. **Zkoušky v prohlížeči:** `transit-drivers.spec.js` (9) a `post.spec.js` (4), na Macu 13/13.

9. **Rozpočty a měření.** `tools/measure_map.mjs --ridici` (zastávka Sady Pětatřicátníků 54527/2,
   17. 11. 2026 ve 14:12, hráč čeká, než jsou do 60 m 3 vozy, a dívá se na ně) a `--ridici --svezeni`
   (9. 11. 2026 v 10:00, hráč stojí v článkové tramvaji a v autobusu u kabiny a dívá se na řidiče). Mac (Apple M4,
   Chromium, WebGPU, sestavení 47d9107), 3 kola střídavě s `?ridici=0`, 10 s. Zastávka (vysoká | střední):

   | Měření | vysoká před | vysoká po | střední před | střední po |
   | --- | --- | --- | --- | --- |
   | práce p95 (průměr) | 12,80 ms | 13,10 ms (+2,3 %) | 8,23 ms | 8,23 ms (0 %) |
   | GPU, medián | 11,08–11,27 ms | 11,14–11,60 ms | 6,62–6,88 ms | 6,62–6,75 ms |
   | logika p95 | 1,4–1,5 ms | 1,4–1,5 ms | 0,9–1,0 ms | 0,9–1,0 ms |
   | snímky nad 50 ms | 0–1 | 0 | 0 | 0 |
   | studený start | 8,39–8,55 s | 8,36–8,43 s | 7,50–7,54 s | 7,42–7,67 s |

   Řidičů v záběru 2,9 (vysoká, L1 i L2) a 2,6 (střední, L2); výběr řidičů nejvýš 0,9 ms za snímek.
   Svezení, práce p95: tramvaj vysoká 10,10 → 10,40 ms (+3,0 %), autobus 13,07 → 13,60 ms (+4,1 %),
   střední 6,43 → 5,23 (třetí kolo „před“ pomalejší celé) a 6,00 → 5,97 ms; GPU medián tramvaje
   ve vysoké 7,9 → 8,4–8,5 ms (+7 %); logika p95 nejvýš 1,2 ms; snímky nad 50 ms 1–2 v obou verzích
   (start svezení); výběr řidičů nejvýš 1,4 ms.
   Studený start proti E146 (8,60 s vysoká, 7,78 s střední): 8,36–8,66 s a 7,42–7,77 s, nezhoršil se.

   Cena řidiče (sonda: řidič a sklo kabiny třikrát skryté a ukázané, průměr 4 snímků, medián):
   na ulici řidič L1 asi 2 400 a L2 1 000 trojúhelníků v 1 volání, sklo kabiny 1 volání a 88–178
   trojúhelníků (ze skla karoserie, počet trojúhelníků vozu se nemění); se stanovištěm (61–300) tedy
   2 volání a nejvýš asi 2 700 trojúhelníků na vůz. Při svezení řidič L0 1 volání a 4 998–5 000
   trojúhelníků; celý snímek s řidičem proti `?ridici=0` +1 volání, +5 228 (tramvaj) a +4 938 (autobus)
   trojúhelníků. Sonda se jedním střídáním mýlila (12 volání, ve střední až 150): mezi snímky se
   mění zbytek scény, proto `measure_map.mjs` i `transit-drivers.spec.js` berou medián tří střídání.
   `transit-drivers.spec.js` nově hlídá rozpočet: L1 na ulici nejvýš 2 volání se sklem a 2 700
   trojúhelníků, při svezení L0, sklo 0 volání, nejvýš 2 volání a 5 200 trojúhelníků.
   Na Macu (kopie specs z df50123) 9/9 za 20,3 min: na ulici L1 1 volání a 2 398–2 400 trojúhelníků,
   sklo 1 volání a 88–178; při svezení L0 1 volání a 4 998–5 000 trojúhelníků, sklo 0 volání.
   Rozpočtové zkoušky na Macu (`budget.spec.js`, `budget-chodci.spec.js`, `pamet.spec.js` ve stromu
   47d9107 bez `@zaklad`) 17/17 za 13,7 min, `budgets-e17.json` a `budgets-e144.json` beze změny: dav
   jako E146 (ultra 93 volání a 214 310 trojúhelníků, vysoká 78 a 174 594, střední 41 a 88 775, nízká
   11 a 15 316), náměstí nejvýš 92,5 % limitu, geometrie profesí 8,51 MB (vysoká), 6,51 MB (nízká),
   7,53 MB (telefon), mez 10 MB.

10. **Uzavření (rozpracované).** README (popis, technický odstavec, zdroje), věta v „O hře“ a test
    `about-text` (E147), protokol `docs/E147.md`, záznam v historii. Snímky před a po nafocené na Macu
    (`mereni/e147-pred.mjs`, sestavení 47d9107): 6× `pred-*` s `?ridici=0` (stejné pohledy jako náhledy,
    běh „po“ dal stejné snímky), pošťák u domu `po-postak-dorucuje`, `po-postak-zboku` a `pred-postak-dorucuje`
    (`?postak=0`), 54–165 kB, 1 280 × 720. Nahrané přes dočasnou větev, md5 souhlasí s Macem; část
    „Snímky před a po“ je zpět v protokolu.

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
- Bez načtených profesí (chyba stahování) se řidiči vypnou pro nově vytvořené vozy; vozy vzniklé
  před chybou (vzácné) mají do odjezdu prázdnou kabinu.
- V Node (bez textur profesí) kreslí postava profese L2; test proto ověřuje zvolenou úroveň.
- Úhel v koleni je 98–103° (mezi stehnem a lýtkem, zadání 85–105° čteno takto). Při ohnutí kloubu
  o 90° by se při sedáku 50 cm nad podlahou špička boty zabořila do podlahy.
- `tests/test_mhd.py`: body nohou 0,15–0,45 m před sedákem (dřív 0,3–0,65) a opěradlo autobusu
  nejvýš 0,35 m za přepážkou (dřív 0,25), protože se sedačka posunula dopředu.
- Okno ve stěně kabiny: `tests/transit-model.test.js` dřív žádal za oknem neprůhlednou plochu, nově
  paprsek oknem zasáhne sedačku řidiče; bez řidičů okno zakrývá stěna (díl `kabina`).
- Pošťák sahá do brašny levou rukou (brašna E145 visí na levém boku k zádům). Dopis jako model není,
  podání ukazuje natažená ruka 5 cm před zdí ve výšce 1,06–1,25 m.
- Kde dům u chodníku není, pošťák jde dál a další dům hledá až za 30–60 m.
- Nízká předvolba nemá postavy L0 (E144, `L0_CACHE_LIMIT.low = 0`), řidič vozu, kterým hráč jede,
  je tam L1. Zadání L0 v nízké nežádá; zkouška telefonu L1 očekává.
- Příprava vykreslení p95 ve vysoké (8,9–9,3 ms u zastávky) překračuje rozpočet 6 ms už od E145,
  `measure_map.mjs` proto ve vysoké končí kódem 1; s `?ridici=0` je to 8,7–8,9 ms.
- Snímek nad 50 ms při svezení (1–2 za měření) je i s `?ridici=0`; vznik řidiče ho nezpůsobuje
  (posazení nejvýš jedno za snímek, výběr nejvýš 1,4 ms). Pošťák se u zastávky ve 14 h neměří (chodí
  8–12 h); jeho příprava běží po kouscích asi 3 a 5 ms (Node).

## Zbývá

- Závěrečný běh na Macu (kopie `mereni/e144` na fc24e6d, sestavená): hotovo A–D, viz Poslední testy. Mac se
  v 0:33 od relace odpojil, rozborový běh (E) se zastavil. Zbývá:
  - pustit opravenou `network-cabin.spec.js` (kopie v `mereni/e147-k8-specs`, md5 ab55414…, jen cesta importu);
  - rozebrat dvě chyby `arrest-scene.spec.js`: pěšky `maxUpdate` 51,6 ms (mez < 50) a „ve voze MHD“ režim
    `transit` místo `foot` (zatčení během 10 s neproběhlo; v E146 7/7). Rozbor `mereni/e147-k8-specs/
    arrest-rozbor.spec.js` (MHD výchozí, `&postak=0`, `&ridici=0`, průběh po 0,5 s; pěšky 4× `maxUpdate`);
  - opravit příčinu, výsledky do protokolu a historie, pak prázdný stav.

## Poslední testy

- Kroky 1–7: `npm run test:python` 396 OK (16 přeskočeno), `npm test` 1 178/1 178, lint, format:check, build.
- Krok 8: na Macu 13/13 za 19,8 min (kopie specs v `mereni/e147-k8-specs`, jen cesty importů).
- Krok 10: `npm test` 1 179/1 179, lint, format:check a build bez chyb. Na Macu: A `@zaklad` 19/19 za 8,6 min
  (otisk simulace prošel); B MHD a pošťák 23/24 za 14,4 min (E62 linka 2: vnějšek má sklo kabiny jako
  samostatnou síť, zkouška opravena v 9308782); C `transit`, `destruction`, `pedestrians`, `roadworks` 16/16
  za 11,6 min; D `arrest-scene`, `postavy-mh-pozy`, `save-session`, `shifts` 23/25 za 16,7 min.
- Krok 9: `npm test` 1 178/1 178, lint, format:check a build bez chyb. Na Macu `transit-drivers.spec.js` 9/9
  a rozpočtové zkoušky 17/17 (viz krok 9); `post.spec.js` beze změny od kroku 8.
