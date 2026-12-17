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
| 6. Dělníci | hotovo |
| 7. Přepínače a náhrady | hotovo |
| 8. Zkoušky v prohlížeči | hotovo |
| 9.–10. | zbývá |

## Kroky 1–3 (podrobnosti v historii commitů a v protokolu)

- Místa `src/game/roadworks-sites.js` (12 míst, mapa `docs/E146/mista.jpg`), vybavení
  `src/world/roadworks-props.js` (stropy trojúhelníků, tabule A15 v atlasu značek), vykreslení
  `src/world/roadworks-view.js` (společná síť: nejvýš 6 volání v ultra, 5 ve vysoké, 2 ve střední
  a nízké; dosah 200/200/150/100 m, plná podoba do 60 m, díry v trávě).
- Odchylky pro protokol: `sidewalkY` místo `insideSidewalkOf`, mapa z dat hry, pětiboký kužel,
  zábrana se čtyřmi pruhy, atlas značek má symbol `prace` vždy, společná síť místo instancí,
  rozložení míst při startu asi 50 ms.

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

## Krok 6: dělníci

- `src/game/roadworks.js` (čistá pravidla): pracovní doba Po–Pá 7:00–15:30 (`?prace=vzdy` vždy),
  strop 6/6/4/2, `crewQuota` (s policisty nejvýš polovina chodců, policisté mají přednost: E145 se
  nemění), `crewSites` (nejbližší do 170 m, jen celé skupiny), `rotateCrew` (právě jeden kope, nejvýš
  jeden se opírá, kopáč předá kopání a vymění si s nástupcem místo), `workerStand`, návrat do 10 s.
- `src/entities/roadworks-crew.js` (`RoadworksCrew` v `PedManager` jako policisté): skupina vznikne
  dál než 30 m a mimo záběr (ze země mimo výseč ±60° v jakékoli vzdálenosti, přísněji než chodci),
  odejde mimo záběr za 200 m nebo po konci směny. Kope jen dělník na místě kopáče (hromada je od něj
  vpravo, proto jsem odhoz z kroku 5 zrcadlil na stranu −x a test kroku 5 upravil).
- Útěk a pád jako chodec, po pádu jen 0,4 s útěku a návrat (svižně nad 3 m). Při útěku pustí lopatu,
  leží na zemi, dokud se nevrátí. Při mávání hráči lopatu odloží (zmizí) a zamává; leknutí z klaksonu
  je vidět i s lopatou (`shovelPose` přidá trhnutí). Činnosti `rozhled` a `bok` přes `s.cinnost`.
- Lopaty: místa ve společné síti místa (na dělníka jedno), bez lopaty stažená do bodu, zápis jen
  změněných rozsahů (`setShovel`, `flushShovels`), bez volání navíc. Matice z kostry jen pro dělníky
  ve výřezu kamery. Lopata má místo rukojeti D příčnou rukojeť (38 místo 56 trojúhelníků), jinak by
  velké místo v ultra mělo 5 207 trojúhelníků (limit 5 000); teď 4 937.
- Pózy s lopatou se počítají po načtení profesí po kouscích (`warmShovelPoses`), skupina počká.
- Dělníci jdou na místo rovně a neobcházejí zábrany (po útěku na vozovku projdou zábranou).
- Testy `tests/roadworks-crew.test.js` (13), nové testy ve `roadworks-view` a `roadworks-poses`.
- Snímky `docs/E146/{delnici-zezadu,delnici-zepredu,kopani-zabodnuti,kopani-nabrani,kopani-odhoz,
  utek-lopata-na-zemi,po-navratu}.jpg` (7 × 1 280 × 720 px, 163–192 kB) z Macu autora (sestavení
  97f3291, vysoká předvolba, středa 10:00, Lochotín, činnosti nastavené skriptem). Bez chyb v konzoli,
  pózy s lopatou už byly spočítané po načtení profesí. Ruce při opírání jsou skoro u brady.

## Krok 7: přepínače a náhrady

- Přepínače vznikly už v krocích 1–6 (`roadworksMode`, `?svetla-prace=0`, dělníci jen s profesemi).
  Zapnutí míst při startu je teď v `src/game/roadworks-setup.js` (`initRoadworks`), aby šlo ověřit
  v Node; start hry ho volá po tělesech lamp a dopravního vybavení (dřív se síť vybavení přidávala do
  scény před nimi, tělesa vznikala na stejném místě jako teď).
- Testy `tests/roadworks-switches.test.js` (5): `?prace=0` nepřidá do scény nic, žádnou díru v trávě,
  překážku chodců ani těleso; výchozí hra, `?profese=0` i `?prace=vzdy` mají vybavení všech 12 míst;
  s `?prace=0` chodí chodci a policisté po minutě u Lochotína na stejných místech jako ve hře bez
  pracovních míst (stejné semínko); chyba stažení profesí skončí bez chyby v konzoli a bez dělníků;
  pracovní místa nic neukládají a uložení ve tvaru E145 se načte.
- Stejná volání a trojúhelníky s `?prace=0` jako E145 ověří v prohlížeči kroky 8 a 9 (`budget.spec.js`,
  otisk simulace).

## Krok 8: zkoušky v prohlížeči

- `tests/e2e/roadworks.spec.js` (5): dělníci na Lochotíně ve středu v 9:00 (celá skupina, jeden kope,
  nejvýš jeden se opírá, lopatu drží) a v sobotu žádní (samostatná zkouška, jinak menu po uložené hře
  nabízí „Pokračovat“); kužel rozhozený autem zůstane do 3:59 dalšího dne a ve 4:00
  je zpět; chodec projde po chodníku kolem místa bez vstupu do překážek vybavení; hráč pěšky nevejde
  do výkopu ani za zábrany ze čtyř stran.
- Cloudové Chromium hru nespustí („A valid external Instance reference no longer exists“), zkoušky
  proto běží na Macu autora (Apple M4, sestavení 79b9622 s opravenou zkouškou): **5 z 5 za 3,5 min.**
  První běh 3 ze 4: lopatu do sítě zapisuje až vykreslení, které zkouška nevolá; kontrola teď čte pózu.

## Poslední testy

- Krok 8: `roadworks.spec.js` na Macu 5/5; `lint` a `format:check` bez chyb.

- Krok 7: `node --test tests/roadworks-switches.test.js` 5/5. `npm test` 1 134/1 134, `lint`,
  `format:check` a `build` bez chyb.

- Krok 6: `npm test` 1 129/1 129 (jednou neprošel známý časový test `character-lod`, samostatně
  i v dalším běhu prošel), `lint`, `format:check` a `build` bez chyb.

- Krok 5: `node --test tests/roadworks-poses.test.js` 9/9. `npm test` 1 114/1 114, `lint`,
  `format:check` a `build` bez chyb.

- Krok 4: `node --test tests/physics-roadworks.test.js tests/roadworks-view.test.js` 7/7 a 7/7.
  `npm test` 1 105/1 105, `lint`, `format:check` a `build` bez chyb.
- Krok 3: `npm test` 1 097/1 097; vzhled ověřily snímky z Macu (cloudové Chromium WebGPU nevykreslí).
