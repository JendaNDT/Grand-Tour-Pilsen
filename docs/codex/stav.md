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
| 9. Rozpočty a měření | hotovo |
| 10. Uzavření | zbývá |

## Kroky 1–3 (podrobnosti v historii commitů a v protokolu)

- Místa `src/game/roadworks-sites.js` (12 míst, mapa `docs/E146/mista.jpg`), vybavení
  `src/world/roadworks-props.js` (stropy trojúhelníků, tabule A15 v atlasu značek), vykreslení
  `src/world/roadworks-view.js` (společná síť: nejvýš 6 volání v ultra, 5 ve vysoké, 2 ve střední
  a nízké; dosah 200/200/150/100 m, plná podoba do 60 m, díry v trávě).
- Odchylky pro protokol: `sidewalkY` místo `insideSidewalkOf`, mapa z dat hry, pětiboký kužel,
  zábrana se čtyřmi pruhy, atlas značek má symbol `prace` vždy, společná síť místo instancí,
  rozložení míst při startu asi 50 ms.

## Krok 4: fyzika

- `src/physics/roadworks-bodies.js`: kužel 3 kg, zábrana 20 kg, tabule 8 kg (Jolt, vrstva trosek, vznik
  s dlaždicí), stav `moved` s překážkami, návrat ve 4:00. Výkop a hlína jen pevné překážky. Kužel bez
  jisker a hledanosti. Zpomalení 30 km/h: kužel 0,10, zábrana 0,64, tabule 0,25 km/h; uklidnění 3,3 s.
- Náhledy `docs/E146/nahledy-*.jpg` (8 snímků, Mac, sestavení 87320b0) autor schválil.

## Krok 5: pózy s lopatou

- `character-skeleton.js`: 7 klíčových póz kopání (`DIG_KEYS`, 3,2 s) a opírání; IK hledá paže, rukojeť
  a předklon hrudníku, počítá se po částech (`prepareShovel()`, asi 7 ms na pózu). Lopata se odvozuje
  z dlaní (`shovelPlacement`). Odchylky: mezipóza u 0,27 navíc (list jinak zajel 6–8 cm pod zem);
  rukojeť při opírání 1,46 m, test bere výšku hrudníku jako pas až krk.
- Testy `tests/roadworks-poses.test.js` (9).

## Krok 6: dělníci

- `src/game/roadworks.js` (pravidla: doba Po–Pá 7:00–15:30, strop 6/6/4/2, s policisty nejvýš polovina
  chodců, celé skupiny do 170 m, právě jeden kope, nejvýš jeden se opírá, návrat do 10 s) a
  `src/entities/roadworks-crew.js` (`RoadworksCrew` v `PedManager`). Skupina vzniká mimo výseč ±60°
  a dál než 30 m. Odhoz z kroku 5 zrcadlen (hromada je vpravo), test kroku 5 upraven.
- Útěk, pád, klakson a mávání jako chodec; při útěku lopata leží na zemi, při mávání zmizí. Lopaty jsou
  místa ve společné síti místa; lopata má příčnou rukojeť (38 trojúhelníků), jinak by velké místo
  v ultra mělo 5 207 trojúhelníků místo 4 937. Dělníci jdou rovně a neobcházejí zábrany.
- Testy `tests/roadworks-crew.test.js` (13). Snímky `docs/E146/` (7 snímků dělníků, Mac, 97f3291).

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

## Krok 9: rozpočty a měření

- `tools/measure_map.mjs --prace`: hrdina 60 m za Lochotínem (největší místo se 3 dělníky) hledí od
  místa 75 s herního času, pak stojí 12 m od místa a kamera hledí na místo; 10 s měření. Uvádí dělníky,
  statistiku sítě a nejdelší krok těles a vykreslení míst. Výstup `data-raw/e146/prace-<předvolba>.json`,
  s `?prace=0` `…-vypnuto.json`.
- `RoadworksView.lights` (svítí výstražná světla?) a nová zkouška telefonu v nízké předvolbě
  v `roadworks.spec.js`: dva dělníci u malého místa, bez světel a stínů, bez chyb v konzoli.
- **Mac** (Apple M4, Chromium 159, sestavení 4886093): `roadworks.spec.js` 6/6 (3,9 min);
  `budget`, `budget-chodci`, `pamet` bez `@zaklad` 17/17 (13,4 min), čísla stejná jako v E145.
- Měření 3 kola, „po“ a `?prace=0` střídavě (úterý 10:00, Lochotín, 3 dělníci v záběru, 13 těles,
  dělníci přišli za 1,2–1,4 s). Práce p95 průměr: vysoká 10,60 ms proti 11,03 (−4 %), střední
  5,77 proti 6,23 (3. kolo „před“ celé pomalejší, 175 fps; bez něj 5,60, tedy +3 %). GPU medián
  vysoká 8,81 / 8,87 ms, střední 4,08 / 4,06 ms. Logika p95 ≤ 0,8 ms. Nejdelší krok těles 1,0 ms,
  vykreslení míst 2,0 ms. Snímek nad 50 ms jen v 1. kole „po“ (96 a 128 ms, první běh nového
  sestavení, místa k tomu přispěla nejvýš 3 ms). Studený start +0,4 % (vysoká) a +1,4 % (střední).

## Poslední testy

- Krok 9: `npm test` 1 134/1 134, `lint`, `format:check`, `build` bez chyb; Mac viz výše.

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
