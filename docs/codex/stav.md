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
    (`PHONE_BONE`). Hra ho zatím nepoužívá, přijde v kroku 3. GLB má 274 852 B.
  - Upravené testy a důvody:
    - Počty trojúhelníků v Node se změnily kvůli obličeji.
    - Neplatná kost je od E137 až 12, protože kost 11 patří telefonu.
    - Telefon je vyjmutý z testu kvádrů a má vlastní test.
    - Otevřené hrany smí být jen na přední straně obličeje, kde jsou okraje obočí, rtů, nosu a duhovky.
      Dřív to byly jen 3 hrany nosu, teď je jich nejvýš 62.

## Zbývá

3. Pohyby chodců v klidu a telefon ve hře.
4. Reakce chodců: uskočení, leknutí z klaksonu, zamávání zpět.
5. Pohyby hráče: rozběh, zastavení, otočka na místě, mávání.
6. Ověření, snímky, protokol, README, „O hře“ a historie.

## Otevřené otázky

- Žádné. Autor vybral obličej, chodce v klidu, reakce chodců a pohyby hráče. Sezení přijde v E138.

## Poslední zkoušky (krok 2)

- `npm test` 901/901, lint a zápis čisté, sestavení v pořádku.
- `npm run test:python` s Blenderem 76 OK (1 přeskočen jako dřív). Dvě sestavení GLB jsou shodná s distribuovaným.
- Prohlížeč: `character.spec.js` a `pedestrians.spec.js` 9/9.
