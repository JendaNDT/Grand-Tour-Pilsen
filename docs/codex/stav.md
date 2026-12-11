# Stav etapy E143 · Skřípění plechu

Zadání: [docs/codex/E143.md](E143.md). Větev `claude/pensive-mccarthy-s9gyvl`.

## Hotovo

- Krok 1: 38 náhledů z Freesoundu změřeno (obálka hlasitosti po 0,25 s, těžiště
  spektra, počet přebuzených vzorků, spektrogram). Vybráno:
  - skřípění (smyčka): 254064 Doctor_Jekyll „Metal Scraping.wav“ (CC BY 4.0), 0,3–2,7 s,
    rovnoměrné −10 až −15 dB, husté kovové harmonické;
  - drhnutí (smyčka): 164673 „Metal pipe along concrete 2.wav“ (CC0), 7,5–14,75 s, rovnoměrné
    −27 až −33 dB, těžiště 1,5–2,3 kHz;
  - promáčknutí MHD: slabé 508272 dilsun (CC0), střední 119491 ingudios (CC0), silné dvakrát
    121623 Halleck „big metal side impact 3 scraping“ (CC BY 4.0).
  - Vyřazeno: 131037, 131038, 147069, 453365, 453366 (přebuzené), 392054, 392055, 52199 (příliš
    vysoké a tiché), 108271, 383794, 543625 (jednotlivé tahy s mezerami).
  - Licence ověřil `stahni_freesound.mjs --jen=254064,164673,508272,119491,121623`.
- Krok 2: balík `niceni` sestaven do `data-raw/kandidat/zvuky/` (51,5 s, 604 kB, dříve 416 kB).
  Dosavadní úseky beze změny polohy, přibyly smyčky `skripani` (2,4 s) a `drhnuti` (7,25 s)
  a čtyři úseky `plech`. Šev smyček bez skoku (0,018 a 0,001 proti okolí 0,009 a 0,002). Převzato,
  `zdroje.txt`, README a „O hře“ doplněny. Druh `plech` přidán mezi zvuky ničení (dosah 83 m,
  hlasitost podle síly). Test balíku ničení nově připouští CC BY 4.0 s autorem a odkazem (E142
  měla jen CC0) a ověřuje smyčky a tři síly promáčknutí.
- Krok 3: `src/physics/scrape.js` (rychlost po povrchu, natočení auta, druh dření) a hlášení
  `onScrape(body, kind, speed, x, y, z)` v `src/physics/world.js` pro trvající dotyk auta se zemí,
  zdí, zábradlím, autem a MHD. Rychlost bodu počítá i otáčení tělesa. Jolt, 30 kroků, kvádr 1,8 ×
  1,4 × 4,4 m: podél zdi 29× skřípění 6,8–7,9 m/s; stání u zdi, jízda po zemi na kolech a čelní
  náraz nic; na střeše a na boku po zemi 29× drhnutí 6,9–8,0 m/s.
- Krok 4: `src/game/scrape-sound.js` (hlasitost dření, drhnutí náboje, obálka s náběhem 0,04 s
  a dozněním 0,25 s, zápis hlášení do `car.scrapeSound`). Fyzika hlásí do 90 m od hráče, zvuk
  `update()` přidá smyčky `scrape` a `grind` (balík `niceni`, skupina Efekty, dosah 70 a 60 m,
  rychlejší dření zní výš). Promáčknutí MHD hraje `plech` se silou `transitDentStrength`.
  Cena hlášení ve fyzice (Node, 8 kvádrů dře současně, 3000 kroků, 6 opakování): 0,055–0,088 ms
  na krok bez hlášení, 0,065–0,090 ms s hlášením, rozdíl do 0,02 ms v rozptylu měření.

- Krok 5: zkušebna (skřípění, drhnutí, promáčknutí MHD), `tools/zvuky/zaznam_efektu.mjs --plech`
  a ukázka `docs/E143/skripeni-plechu.mp3` se spektrogramem. Fyzika hlásí dření už při prvním
  dotyku: auto se o zeď většinou jen otře a odrazí (ve hře 1 první dotyk a 0 trvajících), trvalý dotyk
  vznikne až při přitlačení ke zdi. Jízda městem ze zkoušky otisku (60 s): dření jen 22,5–24,5 s
  (náraz ve 23. s) a 37,5–38,5 s (před nárazem ve 39. s), jinak nic, ani na obrubnících.

## Zbývá

- Krok 6: protokol, README, historie, zveřejnění na webu.

## Otevřené otázky

- Žádné.

## Poslední testy

- Krok 5: `npm test` 974/974, lint, format:check, build OK. `scrape.spec.js` 2/2 (4,7 min).
- Krok 4: `npm test` 974/974, lint, format:check, build OK. Prohlížeč 17/17 (otisk, zvuk, zkušebna,
  ničení).
- Krok 3: `npm test` 969/969, lint a format:check OK.
