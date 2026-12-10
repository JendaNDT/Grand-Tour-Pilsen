# Stav etapy E137 · Obličej a nové pohyby postav

Zadání: [E137](E137.md). Větev `claude/pensive-mccarthy-s9gyvl`, výchozí revize `84dba4c` (uzavřená E136).

## Hotovo

- **Krok 1:** zadání a rozbor dnešních pohybů.
  - Chodci stojí jen u přechodu (`crossWait`) a na nástupišti (`platform`). Tam se ukážou činnosti v klidu.
  - Klávesa H pěšky nic nedělá, proto pěšky mává. Pravé tlačítko ovladače je v autě klakson, pěšky mávání.
  - Mávání jde v mezích kloubů: paže dopředu nahoru (do 85°), předloktí svisle a kmitání paže do strany.
- **Krok 2:** obličej a telefon v Blenderu (`tools/blender/postavy.py`).
  - Oči: mandlové bělmo natočené podle tváře, tmavé horní víčko, osmiúhelníková duhovka se zornicí.
  - Obočí a rty jsou pásky na tváři s trojúhelníkovým průřezem. Obočí se zužuje, koutky úst se zvedají.
  - Nos tvoří půlkruhové obruče, které se kořenem noří do čela a křídly do tváří.
  - Nové skupiny `belmo`, `duhovka`, `telefon` a `displej` (20 skupin). Duhovky ve hře jsou hnědé, modré,
    oříškové, zelené a šedé. Tmavší pleť má hnědé oči.
  - Úspora: temeno nad 1,75 m kryjí vlasy u všech účesů, hlava tam končí kuželem (−48). Uši mají 4 úseky (−16).
  - Tělo má 1 876 trojúhelníků (dříve 1 843), hlavní postava 1 996 (dříve 1 963). Nejtěžší chodec
    (culík, kšiltovka a telefon) má 2 388 trojúhelníků, limit je 2 400.
  - Telefon `telefon-muz` a `telefon-zena` (12 trojúhelníků) leží v pravé dlani na pomocné kosti 11
    (`PHONE_BONE`). GLB má 274 852 B.
  - Upravené testy a důvody:
    - Počty trojúhelníků v Node se změnily kvůli obličeji.
    - Neplatná kost je od E137 až 12, protože kost 11 patří telefonu.
    - Telefon je vyjmutý z testu kvádrů a má vlastní test.
    - Otevřené hrany smí být jen na přední straně obličeje, kde jsou okraje obočí, rtů, nosu a duhovky.
      Dřív to byly jen 3 hrany nosu, teď je jich nejvýš 62.
- **Krok 3:** činnosti čekajícího chodce (`idleActivity`, `idlePose` v `character-pose.js`).
  - Po 1,5 s stání u přechodu nebo na nástupišti chodec střídá činnosti po 5–8 s podle semínka:
    telefon, rozhlížení, ruce v bok, přešlapování. Vždy jen jedna, přechod trvá 0,7 s.
  - Telefon má 16 ze 40 chodců. Kost telefonu má při svázání velikost 1, potom 0. Ukáže se jen při
    činnosti „telefon“. Změřeno: telefon 0,39 m před tělem ve výšce 1,41 m, displej míří k očím.
  - Ruce v bok a mávání: úhly kloubů hledané na modelu tak, aby dlaně ležely na bocích, u mávání vedle hlavy.
  - `?animace=puvodni` (`ORIGINAL_MOTION`) vrátí pohyby z E136 a nikdo nemá telefon.
  - Výpočet pohybů 32 chodců v Node trvá asi 0,08 ms na snímek (limit 0,5 ms).
- **Krok 4:** reakce chodců (`gesturePose` v `character-pose.js`, `PedManager` v `player.js`).
  - Uskočení na začátku útěku (0,65 s): ruce před sebe, záklon, pokrčená kolena.
  - Klakson auta i vozu MHD: chodci do 15 m sebou trhnou a 2,4 s se dívají k autu. Spadlí chodci ne.
  - `PedManager.answerWave(hráč)`: chodci do 12 m, kteří hráče vidí (do 75° od směru pohledu),
    zamávají zpět se zpožděním 0,4–0,9 s. Zpoždění plyne z čísla chodce, ne z náhody simulace.
  - Cesty, rychlosti a čekání chodců se nemění, reakce mění jen pohyb těla.
- **Krok 5:** pohyby hráče (`playerMoves` v `character-pose.js`, `Player` v `player.js`).
  - Rozběh: předklon hlavně v pase podle vyhlazeného zrychlení. Nohy zůstanou svisle, protože postava
    nemá kotníky a nakloněná bota by špičkou zajela do země (změřeno na modelu).
  - Zastavení: záklon 0,2 rad, podřep 2 cm, pokrčená kolena a ruce před tělem. Asi za 0,3 s odezní.
  - Otočka na místě: krok na každých 24° otočení, nejvýš 3 kroky za sekundu. Nohy se střídají,
    bota se zvedne asi o 5 cm, hlava a ramena jdou do směru otáčení. Nahrazuje kroky pomalé chůze.
  - Mávání: H pěšky, pravé tlačítko kříže ovladače a dotykové 👋 na místě tlačítka R (to je jen
    v autě). Chodci do 12 m, kteří hráče vidí, zamávají zpět.
  - Opakovaný klakson nebo zamávání prodlouží běžící reakci o celé kmity, takže ruka ani hlava
    neskočí. Hlava chodce se k autu nebo hráči otáčí plynule.
  - Nápověda ovládání v `about-text.js` uvádí mávání. Rychlost hráče ani ovládání se nemění.

## Zbývá

6. Hotovo: rozpočet, snímky před a po, protokol `docs/E137.md`, README. Zbývá doběhnutí závěrečných
   zkoušek v prohlížeči (chodci, ulice, nádraží, ovladač), zápis výsledků do protokolu a historie.

## Otevřené otázky

- Žádné. Autor vybral obličej, chodce v klidu, reakce chodců a pohyby hráče. Sezení přijde v E138.

## Poslední zkoušky

- Krok 6: rozpočet `budget` 4/4 (počet volání beze změny, trojúhelníky nejvýš +165), lint a zápis čisté.
- Krok 5: `npm test` 922/922, lint a zápis čisté, sestavení v pořádku. Prohlížeč: nová zkouška
  `character-motion` (4), `mobile-hud` (4, nově s tlačítkem 👋) a `foot-controls` (5) 13/13.
- Krok 4: prohlížeč `pedestrians` a `character` 9/9.
- Krok 3: prohlížeč `street-life`, `station-walk`, `pedestrians` a `character` 20/20.
- Krok 2: `npm run test:python` s Blenderem 76 OK (1 přeskočen jako dřív), GLB bit po bitu stejný.
