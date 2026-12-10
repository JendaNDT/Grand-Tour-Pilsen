# Stav etapy E136 · Postavy z Blenderu

Zadání: [E136](E136.md). Větev `claude/pensive-mccarthy-s9gyvl`, výchozí revize `f45ac38` (sloučená E135).

## Hotovo

- **Krok 1:** zadání a rozbor dnešní postavy.
  - Hráč má 1 630 trojúhelníků, chodci 1 602 až 1 666.
  - Postava má 11 tuhých dílů s kostmi v kloubech fyzikální postavy.
  - Chodců je 32, 20 nebo 10 podle předvolby.
- **Krok 2:** skript Blenderu `tools/blender/postavy.py` a model `public/models/postavy.glb` (261 548 B).
  - Těla muže a ženy mají 1 843 trojúhelníků, hlavní postava 1 963. Účesy 210 až 282, kšiltovka 214, batoh 144.
  - Tělo je jedna souvislá síť z prstenců. Každý vrchol nese skupinu barvy, díl pádu a váhy dvou kostí.
  - Váhy se počítají po prstencích v Blenderu, proto zdvojené vrcholy na švech mají stejné váhy a síť se v kloubech netrhá.
  - `glb_kanon.py` nově zachovává i druhé souřadnice textury. Ostatní modely z Blenderu zůstaly bajtově stejné.
  - Test `tests/test_postavy.py` hlídá díly, skupiny, váhy, rozpočet trojúhelníků a dvě shodná sestavení.

- **Krok 3:** model ve hře.
  - `src/entities/character-model.js` čte GLB, kontroluje ho a skládá postavu z těla, účesu a doplňku.
  - `models.js` barví skupiny paletou chodce. Chodci se střídají po čtyřech: muži a ženy půl na půl.
  - Hlavní postava má žlutou rozepnutou bundu, tmavé tričko, džíny a bílé tenisky.
  - Pád používá stejnou síť s 11 kostmi, které kopírují díly fyzikální postavy. Tělo se proto netrhá ani při pádu.
  - Bez modelu, s `?modely=0` nebo `?postava=puvodni` zůstává postava z kódu.
  - Oprava modelu: popruhy batohu měly nulovou tloušťku, v podpaží byly přehnuté trojúhelníky.
    Napojení paže teď patří k hrudníku, aby díly ležely v kvádrech fyzikální postavy.
  - Test `tests/character-model.test.js` (10 testů).

## Zbývá

4. Prohlížečové zkoušky (postava, chodci, ovládání pěšky, rozpočet) a snímky před a po.
5. Protokol `docs/E136.md`, README, „O hře“ a historie.

## Otevřené otázky

- Žádné. Autor zvolil stylizované postavy, muže a ženy a návrh hlavní postavy nechal na projektu.

## Poslední zkoušky

- `npm test`: 900 testů prošlo. `npm run lint` a `npm run format:check` bez chyb. `npm run build` prošel.
- `npm run test:python` s Blenderem 5.3: 76 testů prošlo, 1 přeskočen (jako dříve).
- `tests.test_postavy`: 3 testy prošly, sestavení je bajtově opakovatelné.
