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

- **Krok 3:** v `auta.py` nové díly víko kufru (ne u pickupu) a levé a pravé zrcátko, každý se svou výbavou;
  `auta.glb` 691 032 B. Sklo praská podle zmačkání i nárazové vlny (atribut `aCrack`, čáry v materiálu
  skel), tvrzené sklo vypadne při 12 cm, čelní vrstvené při 30 cm, s utrženými dveřmi a víkem i jejich okna.
  Lampa posunutá o víc než 6 cm zhasne; bez obou předních světel auto v noci nesvítí. Střepy jdou do částic.
  Upraveny testy `car-model` (boční náraz 31 m/s utrhne dveře i zrcátko a rozbije okno; pickup nemá víko)
  a `test_auta.py` (víko se ověřuje šířkou, ne počtem vrcholů).

## Zbývá

4. Upadlé kolo.
5. Vrak: kouř, oheň, ohořelá karoserie.
6. Poškození MHD.
7. Zkoušky, rozpočet, snímky, protokol, zveřejnění.

## Otevřené otázky

Žádné. Autor vybral „jako Carmageddon, ale uvěřitelně“ a „kouř, pak oheň, bez výbuchu“.

## Poslední testy

Krok 3: `npm test` 950/950, `test_auta` 7/7 včetně přestavby v Blenderu bajt po bajtu, sestavení v pořádku.
