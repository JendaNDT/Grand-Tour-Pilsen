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

## Zbývá

- Kroky 2 až 6 podle zadání.

## Otevřené otázky

- Žádné.

## Poslední testy

- Zatím žádné (bez změny kódu).
