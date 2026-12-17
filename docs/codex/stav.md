# Stav rozpracované etapy: E146 (pracovní místa s dělníky)

Zadání: [E146](E146.md). Větev: `claude/stoic-carson-cveem2` (od sloučení E145 `a520382`, zadání
`7ce5c44`). Autor schválil náhledy po kroku 4 („Schvaluji náhledy“).

## Kroky

| krok | stav |
| --- | --- |
| 1. Místa | hotovo |
| 2. Vybavení | hotovo |
| 3. Vykreslení | hotovo |
| 4. Fyzika a snímky pro autora (pak čekat) | hotovo, schváleno |
| 5. Pózy s lopatou | hotovo |
| 6.–10. | zbývá |

## Krok 1: místa

- `src/game/roadworks-sites.js`: 12 míst (8 u silnic, 4 u kolejí), po obvodech Plzeň 1: 3, Plzeň 2: 3,
  Plzeň 3: 4, Plzeň 4: 2. Rozložení `roadworksLayout()` (výkop, hromada, 6 zábran u silnice a 8
  u kolejí, 4 nebo 6 kuželů, tabule A15, 2 nebo 3 místa dělníků), `spotProblem()` a `walkClearance()`.
- Výběr: pomocný skript prošel silnice tříd primary až residential a tramvajové tratě po 10–12 m
  a zkusil výkop 4,4–9 m od kraje vozovky (u kolejí 3–7 m od osy). Z 2 597 kandidátů u silnic a 34
  u kolejí jsem vybral místa na hlavních ulicích čtvrtí, raději v trávě (9 z 12 je v trávníku).
- Pravidla: vozovka s okrajem 0,3 m, vykreslený chodník (`sidewalkY`, místo `insideSidewalkOf`
  ze zadání, které porovnává jen chodníky dvou silnic), čára chůze w/2 + 1,75 m a pěší cesty s rezervou
  1 m, průjezd tramvaje (`blocksTramTrack`, ≥ 2 m od osy), budova, voda, překážky, výška terénu
  ≤ 0,3 m, zastávky 30 m, přechody 15 m, služebny 50 m, most a tunel 15 m, náměstí 500 m.
- Tabule A15 stojí 10 m před místem (u Rokycanské s jednosměrnými pásy na druhé straně).
- Mapa `docs/E146/mista.jpg` (1 600 × 1 612 px, 260 kB) je kreslená z dat hry (silnice, tratě, voda),
  ne z 2D mapy ve hře, protože ta běží jen v prohlížeči s WebGPU.
- Testy `tests/roadworks-sites.test.js` (5): seznam a obvody, rozložení, pravidla pro každý díl
  a místo dělníka na datech světa, odstupy, tabule.

## Krok 2: vybavení

- `src/world/roadworks-props.js`: sítě sedmi dílů v místních souřadnicích (délka v ose z, aby šlo
  natočení `yaw` z rozložení předat přímo). Plná podoba / nad 60 m (trojúhelníky): výkop 18/2,
  hlína 144/40, zábrana 60/30, kužel 47/22, tabule 37 + 2 štít / 13 + 2, světlo 16/8, lopata 56/18.
- Kužel má pětiboké tělo s hladkými normálami a plochou patku bez boků (2 cm nad zemí). Čtyřboký
  kužel s plnou patkou by se do stropu 48 vešel, ale vypadal by jako jehlan.
- Zábrana: deska 0,28–0,88 m jako u uzavírek, místo dvou dílů po 0,65 m má čtyři po 0,325 m, aby
  na 1,3 m působila pruhovaně. Světlo je pětiboká svítilna s osou napříč deskou.
- Tabule A15 (`A15_SHAPES` v `traffic-sign-atlas.js`): piktogram podle běžné podoby vídeňské úmluvy
  (dělník vpravo, hromada vlevo). Autor ji posoudí při schválení po kroku 4. Atlas značek má symbol
  `prace` vždy (jedna buňka navíc, bez vlivu na vzhled při `?prace=0`). Test atlasu
  `traffic-sign-atlas.test.js` proto dostal v napodobeném plátně `stroke`, očekávání se nezměnila.
- Náhled dílů `docs/E146/vybaveni.jpg` (1 280 × 790 px, 90 kB) je kreslený v Pythonu z geometrie hry.
- Testy `tests/roadworks-props.test.js` (6): stropy a poloviční zjednodušení, normály a líc, rozměry
  podle tabulky, kužel na patce se dvěma pruhy, barvy tabule A15, symbol v atlasu.

## Krok 3: vykreslení

- `src/world/roadworks-view.js` (`RoadworksView`): díly míst v dosahu se skládají do jedné společné
  sítě ve světových souřadnicích, štít A15 je samostatný díl z atlasu značek. Sdílené instance
  nepoužívám: `InstancedMesh` po druzích dá 6–7 volání a `BatchedMesh` kreslí ve WebGPU každou
  geometrii zvlášť. Společná síť dá 1 volání + stín v každé kaskádě + 1 štít, tedy nejvýš 6 v ultra
  (4 kaskády), 5 ve vysoké a 2 ve střední a nízké. Síť se staví jen při změně (0,2 ms na místo).
- Dosah 200/200/150/100 m od kamery (3D), plná podoba do 60 m, hystereze 5 m. Stíny jen ultra
  a vysoká. Výkop a hlína kopírují terén po vrcholech, ostatní díly stojí na nejnižším bodě půdorysu.
- Světla: atribut záře ve společné síti, bliká 1× za sekundu podle `env.night` jako lampy, vypnutá
  v nízké předvolbě a s `?svetla-prace=0`. Barva výkopu a hlíny podle povrchu (`isSoft`: drn a hlína,
  jinde štěrk a písek).
- Tráva neroste ve výkopu ani v hromadě (`world.grassHoles`, `inGrassHole` v `grass.js`); mimo díry
  zůstanou trsy stejné. `?prace` přepínač (`roadworksMode`) zatím jen vypíná místa celá.
- Zapojení: `game-setup.js` (rozložení 12 míst asi 50 ms při startu), `renderGame` volá `update`
  s kamerou, zahřátí programů ve `warmup.js` a po změně předvolby.
- Testy `tests/roadworks-view.test.js` (6) a nový test v `grass.test.js`: přepínače a dosahy, díly na
  terénu, přírůstek volání a trojúhelníků u místa ve všech předvolbách, nula mimo dosah i ve všech
  referenčních pohledech, přepnutí předvolby za běhu, díry v trávě.

## Krok 4: fyzika

- `src/physics/roadworks-bodies.js` (`RoadworksBodies`): kužel 3 kg, zábrana 20 kg, tabule 8 kg jako
  tělesa Jolt ve vrstvě trosek, vznikají při načtení dlaždice (`TileColliders`) a spí do nárazu. Každý
  druh má jeden sdílený obal (kužel se zúžením, zábrana jako uzavírka, tabule s opěrou). Na místě je
  nejvýš 13 těles (velké místo u silnice), u kolejí 8. Do rozpočtu trosek se nepočítají.
- Posunutý díl: stav `moved`, poloha v evidenci, překážky pro chodce jdou s ním, ve 4:00 další den
  se vrátí (`game.syncClock`). Výkop a hlína mají jen pevné překážky (výkop 3 kruhy, hlína 2), aby
  hráč pěšky do výkopu nevešel; zezadu je místo otevřené pro dělníky.
- Zvuk: kužel má materiál `plast`, bez jisker, nahrávka „dil“ (lehký dopad dílu) a nepočítá se jako
  poškození majetku (bez hledanosti). Zábrana a tabule jako uzavírka: jiskry, kovový náraz, hledanost.
- Vykreslení sleduje tělesa (`RoadworksView.update(..., moved)`): přepíše jen vrcholy míst s pohnutými
  díly, světlo jde se svou zábranou, štít A15 s tabulí.
- Testy `tests/physics-roadworks.test.js` (7) a nový test v `roadworks-view.test.js`. Naměřeno v Jolt:
  auto 1,3 t ve 30 km/h zpomalí o 0,10 km/h u kužele, 0,64 u zábrany, 0,25 u tabule; rozházené díly
  velkého místa se uklidní za 3,3 s.

- Náhledy `docs/E146/nahledy-*.jpg` (8 × 1 280 × 720 px, 75–167 kB) z Macu autora (Apple M4, WebGPU,
  sestavení 87320b0, vysoká předvolba, 10. 6. 2026): Lochotín, Klatovská a trať na Slovany ve dne,
  Lochotín ve 22:00; vždy chodec (zezadu šikmo, aby byl vidět výkop) a auto (z vozovky před tabulí).
  Hra bez chyb. Na Lochotíně je u kamery sloup lampy, místo u tratě na Slovany je na dlážděném pásu.

## Krok 5: pózy s lopatou

- `character-skeleton.js`: 7 klíčových póz kopání (`DIG_KEYS`, cyklus 3,2 s: nápřah, zabodnutí,
  zajetí listu, páčení, nabrání, odhoz s otočením trupu o 60° k +x, návrat) a opírání (`LEAN_KEY`).
  IK (`leastSquares`) hledá obě paže, polohu rukojeti a předklon hrudníku tak, aby pravá dlaň držela
  rukojeť, levá násadu 0,45 m pod ní a u póz „zem“ byla špička listu na zemi. Počítá se pro každou
  kostru až při prvním použití (`poseTuning(kostra).shovel`, asi 50 ms), nebo po částech
  (`prepareShovel()`, jedna póza asi 7 ms na snímek) – to použije krok 6.
- `character-pose.js`: `s.kopani`, `s.opirani` (váhy 0–1) a `s.digTime`; `digFrame()` prolne klíčové
  pózy křivkou Catmull-Rom. Póza vrací `lopata` (null, nebo režim a směr listu).
- `shovelPlacement(kostra, pose)`: lopata se počítá z dlaní (počátek = pravá dlaň, osa k levé dlani),
  takže ruce nikdy nesjedou z násady. Při opírání stojí svisle se špičkou na zemi pod pravou dlaní.
- Mezipóza „zajetí listu“ (u 0,27) je navíc proti zadání: bez ní list mezi zabodnutím a páčením
  zajel 6–8 cm pod zem. Naměřeno: zabodnutí −0,1 cm (dělnice −1,4), nejníž −3,4 (−3,8) cm.
- Odchylka: lopata je dlouhá 1,456 m, při opírání je rukojeť 1,46 m nad zemí, u dělnice tedy až u krku
  (krk 1,46 m). Test proto bere „výšku hrudníku“ jako rozsah pas až krk.
- Testy `tests/roadworks-poses.test.js` (9): rozměry jako LOPATA, meze kloubů, ruce do 3 cm od násady
  v celém cyklu, zabodnutí ± 3 cm a nejníž −5 cm, nabrání, otočení 60°, opírání, bez NaN u 5 dělníků,
  beze změny bez lopaty, výpočet po částech.

## Poslední testy

- Krok 5: `node --test tests/roadworks-poses.test.js` 9/9. `npm test` 1 114/1 114, `lint`,
  `format:check` a `build` bez chyb.

- Krok 4: `node --test tests/physics-roadworks.test.js tests/roadworks-view.test.js` 7/7 a 7/7.
  `npm test` 1 105/1 105, `lint`, `format:check` a `build` bez chyb.
- Krok 3: `npm test` 1 097/1 097; vzhled ověřily snímky z Macu (cloudové Chromium WebGPU nevykreslí).
