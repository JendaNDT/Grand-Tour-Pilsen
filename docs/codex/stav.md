# Stav: E142 · Zvuky ničení

Zadání: [E142](E142.md). Větev `claude/pensive-mccarthy-s9gyvl`.

## Hotové kroky

- Krok 1: zadání, 31 kandidátů z Freesoundu prohlédnutých podle obálky, spektrogramu a přebuzení.
  Vyřazeny přebuzené (587928, 652438, 640204, 478991), zkreslená (487139) a nevhodné (keramika,
  beton, svíčky). Vybráno 14 nahrávek CC0, licence ověřil `stahni_freesound.mjs`.
- Krok 2: nový balík `niceni` (35,4 s, 416 kB): smyčka `ohen`, 3× `okno`, 3× `svetlo`, 2× `praskani`,
  3× `dil` slabý, 4× `dil` silný, 3× `vzplanuti`. `sestav_zvuky.py --jen=niceni` sestaví jen nový balík,
  ostatní převezme beze změny (ověřeno: indexy shodné). README, „O hře“, `zdroje.txt`.

## Zbývá

- Kroky 3–6 podle zadání.

## Otevřené otázky

- Žádné.

## Poslední testy

- Výchozí stav po E141: `npm test` 959/959, lint, formát a sestavení v pořádku.
