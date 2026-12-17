# Stav rozpracované etapy: E146 (pracovní místa s dělníky)

Zadání: [E146](E146.md). Větev: `claude/stoic-carson-cveem2` (od sloučení E145 `a520382`, zadání
`7ce5c44`). Po kroku 4 se čeká na schválení míst a vzhledu vybavení autorem.

## Kroky

| krok | stav |
| --- | --- |
| 1. Místa | hotovo |
| 2. Vybavení | zbývá |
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

## Poslední testy

- Krok 1: `node --test tests/roadworks-sites.test.js` 5/5. `npm test` 1 084/1 084 ve dvou bězích po sobě;
  v prvním běhu jednou neprošla časová mez 5 ms v `character-lod.test.js` (6,1 ms, čas hodin při
  souběhu testů na 4 jádrech, kód úrovní se nezměnil). `npm run lint`, `format:check` a `build` bez chyb.
