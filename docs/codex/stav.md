# Stav: E142 · Zvuky ničení

Zadání: [E142](E142.md). Větev `claude/pensive-mccarthy-s9gyvl`.

## Hotové kroky

- Krok 1: zadání, 31 kandidátů z Freesoundu prohlédnutých podle obálky, spektrogramu a přebuzení.
  Vyřazeny přebuzené (587928, 652438, 640204, 478991), zkreslená (487139) a nevhodné (keramika,
  beton, svíčky). Vybráno 14 nahrávek CC0, licence ověřil `stahni_freesound.mjs`.
- Krok 2: nový balík `niceni` (35,4 s, 416 kB): smyčka `ohen`, 3× `okno`, 3× `svetlo`, 2× `praskani`,
  3× `dil` slabý, 4× `dil` silný, 3× `vzplanuti`. `sestav_zvuky.py --jen=niceni` sestaví jen nový balík,
  ostatní převezme beze změny (ověřeno: indexy shodné). README, „O hře“, `zdroje.txt`.

- Kroky 3 a 4: `src/game/destruction-sound.js` (odstup zvuků skla, síla okna, dopad úlomku, hlasitost
  ohně), okno a světlo z `onGlassBreak` (nový příznak světla), praskání z `damage.cracked` u MHD, dopad
  dílu v `CarFragments.land`, vzplanutí z `advanceWreck`, smyčka ohně jako zvuk s místem (`fire`,
  skupina Efekty). Zkušebna: tlačítka ničení a hořící auto mezi místy.

## Zbývá

- Krok 5: prohlížečový test, že vrak a odpadlý díl spustí zvuky; záznam do `docs/E142/`.
- Krok 6: protokol, historie, README, GitHub Pages.

## Otevřené otázky

- Žádné.

## Poslední testy

- Výchozí stav po E141: `npm test` 959/959, lint, formát a sestavení v pořádku.
- Po krocích 3–4: `npm test` 964/964, lint, formát, sestavení v pořádku, Python 15/15 (zvukové balíky).
