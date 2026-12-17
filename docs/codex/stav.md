# Stav rozpracované etapy: E146 (pracovní místa s dělníky)

Zadání: [E146](E146.md). Větev: `claude/stoic-carson-cveem2` (od sloučení E145 `a520382`, zadání
`7ce5c44`). Po kroku 4 se čeká na schválení míst a vzhledu vybavení autorem.

## Kroky

| krok | stav |
| --- | --- |
| 1. Místa | hotovo |
| 2. Vybavení | hotovo |
| 3. Vykreslení | zbývá |
| 4. Fyzika a snímky pro autora (pak čekat) | zbývá |
| 5.–10. | po schválení |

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

## Poslední testy

- Krok 2: `node --test tests/roadworks-props.test.js tests/traffic-sign-atlas.test.js` 8/8.
  `npm test` 1 090/1 090, `npm run lint`, `format:check` a `build` bez chyb.
- Krok 1: `npm test` 1 084/1 084 ve dvou bězích; jednou neprošla časová mez 5 ms
  v `character-lod.test.js` (6,1 ms při souběhu testů, kód úrovní se nezměnil).
