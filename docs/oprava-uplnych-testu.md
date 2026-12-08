# Oprava dlouhodobě červené úplné sady prohlížečových zkoušek

Oprava navazuje na přejímku etapy E131, kde se ukázalo, že šest zkoušek z `.github/workflows/uplne-testy.yml`
padá nezávisle na ní. Vycházím z revize `1f56082` (`main` po opravě otáčení kol), šest zkoušek jsem rozebral
jednu po druhé v Chromiu s WebGPU na Linuxu (`xvfb-run`, softwarové vykreslování), stejně jako běží na GitHubu.

**Ve hře se nezměnilo nic.** Všech šest oprav je v `tests/e2e/` (jedna zkouška a jedna sada otisků). Zjištěné
zvláštnosti hry jsou na konci jako návrhy a nic z nich jsem neopravoval.

## Souhrn

| Zkouška | Skutečná příčina | Oprava | Lokálně před → po |
| --- | --- | --- | --- |
| `street-collision.spec.js:7` (E25) | Chyba zkoušky: pomocné objekty Jolt se uvolnily dvakrát | Uvolňuje je jen správce | 2 z 6 → **6 z 6** |
| `tram-cabin.spec.js:7` (E59) | Rozpočet 283 s je kratší než skutečná jízda (333 s) | Rozpočet 600 s | 1 z 6 → **6 z 6** |
| `otisk-dlazdic.spec.js:23` (E93) | Záměrná změna E130 (sloučené štíty značek), data se nezměnila | Nový otisk | CI selhává → **6 z 6** (3× low, 3× high) |
| `gamepad-screens.spec.js:111` | Mapa se zavře až po přípravě okolí cíle (11–12 s) | Čekání 90 s | 0 z 4 → **6 z 6** |
| `resolution-ui.spec.js:10` | Událost `resize` dorazí s dalším snímkem (kolem 1–3 s) | Čekání 30 s | 3 z 3 → **6 z 6** |
| `foot-controls.spec.js:32` | Vstup zpracuje až další snímek (2,3–3,4 s) | Čekání 60 s na kroky závislé na snímku | 6 z 6 → **6 z 6** |

Čísla „před → po“ jsou počty průchodů z opakovaných běhů (`--repeat-each`). U posledních dvou řádků zkouška lokálně
nepadala ani před opravou, takže jejich stabilita po opravě sama o sobě nic nedokazuje. Příčina u nich vychází
z měření délky snímku a z chyb v nočních bězích na GitHubu, viz níže.

## 1. E25, lavička a sklo (`street-collision.spec.js:7`)

**Co se dělo.** Zkouška padala s `RuntimeError: memory access out of bounds` ve fyzice Jolt, lokálně ve 4 ze 6 běhů:
jednou v `CreateBody` při vytváření zkušební podlahy a třikrát v `Jolt.destroy` uvnitř `physics.dispose()`.

**Příčina.** Domněnka ze zadání, že vadí druhá instance fyziky (`new g.physics.constructor(Jolt)`), se nepotvrdila.
Chyba je dvojí uvolnění stejné paměti. Od etapy E130 (`d0ec285`, `ec4b73a`) uvolňuje `physics.dispose()` také všechny správce
(`disposeManagers()` → `RoadFurnitureBodies.dispose()`), a ten ničí své pomocné objekty
`position`, `vector` a `rotation`. Zkouška je ale v bloku `finally` ničila ještě sama. Dvojí `Jolt.destroy` poškodí
haldu WASM. Poškození se projeví kdekoli později: v dalším `CreateBody` (druhý vzorek, sklo) nebo v dalším
`Jolt.destroy`. Proto zkouška „kolísala“.

Že správce uvolní každý z objektů právě jednou, potvrzuje jednotková zkouška
`tests/physics-road-furniture.test.js:213`.

**Oprava.** Zkouška už objekty neničí ručně, volá `manager.dispose()`. Očekávané výsledky (lavička se zlomí, sklo se
rozbije, stav se po vyprázdnění dlaždice obnoví a po opravě je vše celé) jsem neměnil.

## 2. E59, tramvaj na Pod Záhorskem (`tram-cabin.spec.js:7`)

**Co se dělo.** Tramvaj stála „červená“ na stejných souřadnicích (−216,16; −93,42) a po 283 s simulace nebyla
u zastávky. Lokálně selhání vyšlo shodně na desetinná místa s tím z GitHubu (uražených 697,363 m), takže jde
o deterministický stav, ne náhodu.

**Příčina.** Zkouška dává třetímu úseku (Hlavní pošta → Pod Záhorskem) rozpočet 8 500 kroků po 1/30 s, tedy 283 s.
Skutečná doba je delší. Při měření bez limitu dojelo šest běhů po sobě ve stejném čase: simulační čas 381,4 s, tedy
**333 s po začátku úseku**. Diagnostika semaforu ve zkoušce (stav fáze každých 5 s) ukázala, kde se čas ztrácí:

- tramvaj stojí asi 70 s po začátku úseku na zastávce a čeká na odjezd podle jízdního řádu,
- u prvního signalizovaného přechodu (křižovatka skupiny 21) má při zelené 16 s a nejede. Záznam čekání ve zkoušce
  uvádí důvod „obsazený výjezd“ s blokující dodávkou na křižující ulici sady Pětatřicátníků, která stojí na červenou
  3,9 m od středu křižovatky. Podle pravidla `transitExitBlocked` je tedy v dráze tramvaje. Tramvaj proto počká na
  další cyklus (kolem 65 s),
- u druhého semaforu (stejná skupina) stojí dalších ~40 s.

Zbytek jízdy vede po volné trati rychlostí 11,5 m/s. Zkouška se tedy nezasekla, jen jízda trvá déle, než zkouška
počítala.

**Oprava.** Rozpočet je konstanta `TRAVEL_SECONDS = 600` s rezervou přibližně 1,8× nad změřených 333 s. Zkouška
dál zjišťuje podrobnou diagnostiku čekání a při skutečném uvíznutí selže s ní, jen po 600 s místo 283 s. Časový limit
zkoušky jsem zvětšil z 240 na 420 s, aby při uvíznutí selhala podrobnou chybou, a ne časovým limitem. Kontroly jízdy
(brzdění, zatáčení, výhled z kabiny, výstup na peron) jsem neměnil.

Zbylá nejistota: s původním limitem prošly lokálně 3 z 9 běhů, takže existuje i rychlejší průběh (pod 283 s),
zatímco měřených šest běhů dojelo vždy za 333 s. Příčinu tohoto rozptylu mezi průběhy jsem nedohledal. Rozpočet 600 s
pokrývá oba průběhy, třetí, ještě pomalejší, jsem neviděl. Se zvětšeným rozpočtem prošlo všech 6 běhů.

## 3. E93, otisky dlaždic (`otisk-dlazdic.spec.js:23`, sada `namesti`)

**Rozhodnutí: změnila se geometrie dlaždic záměrně, otisk jsem aktualizoval.** Data se nezměnila a chyba ve hře
nevznikla.

Zkouška nahrála otisk všech dvanácti sad dlaždic a porovnala jej s uloženým souborem
`tests/e2e/otisk/dlazdice.json`. Rozdíl při srovnání po jednotlivých sítích (název, materiál, počet vrcholů a otisky
polohy, normál, souřadnic textury a indexů):

- změnilo se 80 ze 119 dlaždic a ve stejném počtu v nízké i vysoké kvalitě (jinak totéž),
- **odebráno 328 sítí:** všechny jsou čtyřvrcholové čtverce s `MeshBasicMaterial`, tedy štíty dopravních značek
  (dříve jedna instancovaná síť na styl značky v dlaždici),
- **přidáno 80 sítí:** v každé změněné dlaždici právě jedna čtyřvrcholová instancovaná síť s `MeshBasicNodeMaterial`,
- 39 dlaždic bez značek se nezměnilo, a **otisk žádné jiné sítě se nezměnil**.

To přesně odpovídá commitu `23e8624` v E130, který sloučil štíty značek do sdíleného atlasu (jedno volání vykreslení
na dlaždici). Ten otisk neobnovil. V sadě `namesti` na dlaždici 5405 tak z 17 sítí zbylo 13 (v nízké kvalitě) a z 19
zbylo 15 (ve vysoké). Obsah štítů hlídá od E130 samostatná zkouška `E130 – odlomený štít rychlostní značky…`
v `tests/e2e/traffic.spec.js`.

Otisk jsem znovu zaznamenal režimem `DLAZDICE_ZAPSAT=1` na této revizi a pak jej ověřil porovnáním (každá kvalita
třikrát, všech 6 běhů prošlo).

## 4. Rychlý přesun ovladačem (`gamepad-screens.spec.js:111`)

**Co se dělo.** Po potvrzení přesunu zůstávala mapa `#bigmap` viditelná a zkouška na řádku 165 po 5 s padla
(lokálně 4 ze 4 běhů).

**Příčina.** Snímek z neúspěšného běhu ukazuje tlačítko „Připravuji okolí…“. Cíl zkoušky (Bowling U Papírny) je
4,3 km daleko a hra mapu zavře až po `prepareStart`, tedy po přípravě okolí cíle. Změřeno: mapa se zavřela po
**12,4 s a 11,3 s**. Hra se chová správně. Zkouška čekala výchozích 5 s.

**Oprava.** Čekání na zavření mapy je 90 s. Zbytek zkoušky (návrat výpůjčky elektrokola, celá obrazovka) prochází beze
změny.

V běhu E131 na GitHubu se tatáž zkouška jednou zastavila dřív, na řádku 162 (`Přenést se` nebylo zaostřené po stisku
vpravo). Tuto podobu jsem lokálně neviděl ani v šesti následných bězích a nedohledal jsem příčinu. Zůstává
mezi zbylými pochybnostmi.

## 5. Rozlišení po změně okna (`resolution-ui.spec.js:10`)

**Co se dělo.** Po `setViewportSize(1000 × 640)` zůstalo v `#render-resolution` „960 × 600 px“ (řádek 52). Na GitHubu
selhání ověřeno v běhu E131 (`Timeout: 5000ms`). Lokálně zkouška prochází.

**Příčina.** Změřeno ve zkoušce se stejným postupem: po `setViewportSize` je `innerWidth` hned 1000, ale událost
`resize` dorazí až s dalším snímkem stránky. Na Ultra v softwarovém WebGPU je snímek velmi pomalý (tři snímky trvaly
2,7 s). Událost přišla ve dvou měřeních až po 3 s. Když jsem před změnou okna počkal na tři snímky, přišla do 1 s. Na
pomalejším GitHubu to přesáhne výchozích 5 s.
Hra je v pořádku, `resize` ji správně přepočítá.

**Oprava.** Čekání na „1000 × 640 px“ je 30 s a v komentáři je důvod. Očekávaná hodnota je stejná.

## 6. Volné rozhlížení pěšky (`foot-controls.spec.js:32`)

**Co se dělo.** Na GitHubu padá po druhém Escape (řádek 69: `#menu` zůstává skrytá) a dříve po klávese `O`
(řádek 77: zámek ukazatele trvá). Lokálně zkouška prochází.

**Příčina.** Klávesu Escape, `M` i `O` a pohyb myší zpracuje hra až při dalším snímku. Změřeno mezi druhým
Escape a otevřením menu: **2,3 s, 3,4 s a 2,3 s**, vždy přes právě jeden snímek. Lokálně jsou tedy 5 s limitu blízko
a pomalejší stroj na GitHubu je překročí.

**Oprava.** Kroky závislé na snímku (pohyb kamery myší, otevření mapy, menu, fotorežim a nastoupení do auta) čekají
nejvýš 60 s (`frameWait`). Ostatní kroky zůstaly na výchozích 5 s.

## Co zbývá a co jsem nedělal

- **Fabie** (`car-appearance.spec.js:47`) je mimo rozsah (samostatný úkol). Padá v nočních bězích dál.
- **Letecké snímky** (`orthophoto.spec.js:66`) kolísají. Lokálně jsem ji v této opravě neměnil ani neopakoval.
- Ověření úplné sady na GitHubu je v části „Úplná sada na GitHubu“ níže.

### Návrhy mimo rozsah

- **Tramvaj a vůz čekající na červenou.** Dodávka stojící na červenou na křižující ulici (3,9 m od středu křižovatky)
  zablokuje tramvaji výjezd po celou její zelenou, takže tramvaj ztratí cyklus (kolem 65 s). Návrh: při
  `transitExitBlocked` nepočítat vozy, které stojí před svou stopčárou na červenou a do křižovatky nevjely. Zasahuje do
  chování provozu a minutového otisku simulace, proto do této opravy nepatří.
- **Snímek 1–3 s při hře v softwarovém WebGPU.** Je vlastností prostředí zkoušek, ne hry. Jestli se má zkrátit, ať se
  řeší samostatně (např. zmenšením zkušebních scén).

## Jak jsem to ověřil

Postup z cloudového prostředí:

```bash
npm ci && npm run build
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/opt/pw-browsers/chromium CI=1 xvfb-run -a \
  npx playwright test tests/e2e/<soubor>:<řádek> --headed --trace off --timeout 300000 --repeat-each 6
pkill -f 'vite preview'
```

Po poslední úpravě prošlo také `npm run lint`, `npm run format:check` a všech 823 testů JavaScriptu (`npm test`).
