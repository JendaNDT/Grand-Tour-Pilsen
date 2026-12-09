# Stav rozpracované etapy

**E134 · Věž katedrály z Blenderu** ([zadání](E134.md)), větev `claude/pensive-mccarthy-s9gyvl`.

## Hotovo

1. Rozbor měřené věže (řezy po výškách) a fotografií z Wikimedia Commons. Ochoz obíhá ustoupené kamenné
   patro s okny, nad ním je obloučkový vlys a měděný přechod na špici se čtyřmi štítky.
2. Skript `tools/blender/vez_katedraly.py`: 3 díly, 3 688 trojúhelníků, GLB 129 608 B, otisk `0cf424c2`.
   Spodní stupně tří volných pilířů jsou podle měření o 1,3–1,4 m delší a mají sedlovou stříšku
   (okap 15,02 m, hřeben 17,62 m). Společný zápis GLB je v `tools/blender/glb_kanon.py`; přístřešek z E133
   dává dál stejné bajty. Předlohu pro náhledy uloží `tools/blender/katedrala_predloha.mjs`.
3. Zapojení: `loadCathedralTower()` v `data.js`, stažení s dlaždicí katedrály v `heritage.js`,
   `cathedral.js` vynechá 330 měřených trojúhelníků věže a kódové detaily věže a přidá model.
   Bez modelu je geometrie katedrály shodná do posledního bitu s předchozí verzí.

## Zbývá

- Prohlížečové zkoušky, rozpočet, snímky ze hry, protokol `docs/E134.md`, README a „O hře“.

## Poslední testy

- `npm test` 884/884, `npm run test:python` 70 testů OK (3 přeskočené), s `BLENDER_PYTHON` i sestavení
  věže a přístřešku bit po bitu. `npm run lint`, `npm run format:check` a `npm run build` bez chyb.

## Otevřené otázky

- Zdroje uvádějí ochoz ve 62 m, měřený model má podlahu ochozu v 58 m nad patou věže.
