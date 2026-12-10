# Stav etapy E141 · Ničení aut a MHD

Zadání: [E141](E141.md). Větev: `claude/pensive-mccarthy-s9gyvl`.

## Hotovo

- **Krok 1:** zadání a rozbor. Změřený dnešní stav (Fabia do zaparkovaného sedanu ve 43, 72 a 90 km/h):
  zdraví 67 %, kapota 0,75, přední nárazník 0,13, nic neodpadlo. Snímek `docs/E141/hra-naraz-pred.jpg`.

- **Krok 2:** zmačkání karoserie v `damage.js`: hloubka 3 cm na 1 m/s nad 2 m/s (strop 0,85 m v zónách,
  0,22 m kabina, 0,3 m střecha), činitel vrás 0,7 až 1,3 (užší než 0,55 až 1,45 v zadání, aby největší
  zmačkání v 56 km/h zůstalo v rozsahu NCAP), poškození všech dílů v dosahu, zdraví −(v − 3) · 3.
  Zkušební scéna: po 43, 72 a 90 km/h zdraví 46 %, přední nárazník utržen, kapota 0,92.
  Upraven test `physics-vehicle` (náraz do zdi v 54 km/h: zdraví 45 až 75 místo 65 až 90).

## Zbývá

3. Nové díly aut v Blenderu, sklo, světla.
4. Upadlé kolo.
5. Vrak: kouř, oheň, ohořelá karoserie.
6. Poškození MHD.
7. Zkoušky, rozpočet, snímky, protokol, zveřejnění.

## Otevřené otázky

Žádné. Autor vybral „jako Carmageddon, ale uvěřitelně“ a „kouř, pak oheň, bez výbuchu“.

## Poslední testy

`npm test` 948 (po úpravě testu `physics-vehicle` všechny prošly), sestavení v pořádku, zkušební scéna nárazů
v Chromiu.
