# Stav etapy E135 · Loď, presbytář a kaple katedrály z Blenderu

Zadání: [E135](E135.md). Větev: `claude/pensive-mccarthy-s9gyvl` (navazuje na sloučenou E134).

## Hotovo

1. Zadání a rozbor měření.
   - Měřená katedrála bez věže má 787 trojúhelníků ve 428 rovinách.
   - Vodorovné řezy ve výškách 0,5–30 m daly půdorysy zdí, pilířů, předsíně, přístavků a výklenku portálu.
   - Sklony a výšky střech pocházejí z rovin střech.
   - Fotografie z Wikimedia Commons ukazují:
     - loď od jihozápadu shora,
     - presbytář a sakristii od severovýchodu,
     - závěr se Šternberskou kaplí od jihovýchodu,
     - detail kaple,
     - východní průčelí od severovýchodu.
2. Společné díly skriptů jsou v `tools/blender/katedrala_dily.py`. Věž z nich dává stejný GLB jako v E134
   (otisk 757f726a…).
3. Skript `tools/blender/lod_katedraly.py` a model `public/models/landmarks/lod-katedraly.glb`.
   - Model má 4 díly (loď, presbytář, přístavby, střechy) a 5 865 trojúhelníků. Soubor má 239 kB.
   - Dvě sestavení dají stejné bajty. Test `tests/test_lod_katedraly.py` model sestaví znovu a zkontroluje
     díly, meze půdorysu a souřadnice atlasu.
   - Zeď s okny se po vyplnění kontroluje plochou. Okno, které se nevejde mezi pilíře, skript zastaví.
   - Porovnání s měřením (skripty ve scratchpadu, výsledky pro protokol):
     - Řezy 0,5–30 m: medián odchylky modelu od měřených zdí je 0,00–0,23 m. Nad 0,5 m leží jen
       zapuštěná okna, fiály, schodišťová věžička a měřené vnitřní stěny.
     - Výšky střech: 85 % společné plochy sedí do 0,3 m, 92 % do 0,5 m.
     - Severní plocha horní střechy je u věže až o 0,6 m výš. Měřená síť se tam stáčí k rohu věže,
       hřeben má na obou koncích stejných 43,8 m.
     - Valba závěru a jižní plocha kaple jsou o 0,2–0,5 m níž. Měřený okap tam leží 0,4 m před zdí,
       model má okap na zdi jako zbytek katedrály.
   - Střecha kaple a předsíně je podle měřených rovin. Kaple má valbu k lodi i nad závěrem, předsíň
     má krátký hřeben kolmo ke zdi.

4. Zapojení do hry.
   - `src/world/cathedral-model.js` čte modely věže i lodi stejně a kontroluje jejich meze.
     `src/world/cathedral-nave.js` určuje meze lodi, `loadCathedralNave()` v `src/data.js` model stáhne
     s podepsaným otiskem.
   - `heritage.js` stahuje věž a loď souběžně. Selhání jednoho modelu druhý neovlivní.
   - S modelem lodi `cathedral.js` vynechá 787 měřených trojúhelníků mimo věž a staré detaily lodi:
     okna, portály, otvory přístavků, kapky pilířů, východní štít, vikýře a sanktusníky.
     Ciferníky věže zůstávají vždy.
   - Bez modelu lodi je katedrála bit po bitu stejná jako v E134 (s věží i bez ní).
   - Katedrála: bez modelů 4 729 trojúhelníků, jen věž 7 038, jen loď 7 252, oba modely 9 561
     (+2 523 proti E134 se věží).

## Zbývá

5. Prohlížečové zkoušky, rozpočet, snímky před a po.
6. Protokol, README, „O hře“, historie.

## Otevřené otázky

- Okrouhlá schodišťová věžička severně od presbytáře v měření chybí. Poloha a výška jsou jen odhad
  z fotografie.
- Výklenek hlavního portálu sahá v měření do 26,5 m, nad okap. Tvar vršku podle fotografie neznám.
  Model má lomený oblouk do 24,4 m a nad ním zeď.

## Poslední testy

- `npm test`: 890 testů, vše prošlo (nový `tests/cathedral-nave.test.js`).
- `npm run lint`, `npm run format:check`, `npm run build`: bez chyb.
- `BLENDER_PYTHON=… npm run test:python`: 73 testů, OK (1 přeskočen). Sestavení věže i lodi v Blenderu
  dalo stejné bajty jako distribuované soubory.
