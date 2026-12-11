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
- Krok 5: test `destruction.spec.js` (náraz 90 km/h: světlo nebo okno a dopad dílu; vrak: v kouři ticho,
  jedno vzplanutí, jedno okno za oheň, smyčka `fire`, po vychladnutí nic). `zaznam_efektu.mjs --niceni`
  nahrál ukázku `docs/E142/zvuky-niceni.mp3` (24 s, ruch města ztlumený) a spektrogram.

## Zbývá

- Krok 6: protokol, historie, README, GitHub Pages.

## Otevřené otázky

- Žádné.

## Poslední testy

- Výchozí stav po E141: `npm test` 959/959, lint, formát a sestavení v pořádku.
- Po krocích 3–4: `npm test` 964/964, lint, formát, sestavení v pořádku, Python 15/15 (zvukové balíky).
- Krok 5: `destruction.spec.js` (E142) prošel za 2,2 min; záznam bez chyb stránky, efekt 0,4 ms průměr.
