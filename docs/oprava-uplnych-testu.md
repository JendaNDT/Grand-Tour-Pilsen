# Oprava dlouhodobě červené úplné sady prohlížečových zkoušek

Oprava navazuje na přejímku etapy E131, kde se ukázalo, že šest zkoušek z `.github/workflows/uplne-testy.yml`
padá nezávisle na ní. Vycházím z revize `1f56082` (`main` po opravě otáčení kol), šest zkoušek jsem rozebral
jednu po druhé v Chromiu s WebGPU na Linuxu (`xvfb-run`, softwarové vykreslování), stejně jako běží na GitHubu.

**Ve hře se nezměnilo nic.** Všech šest oprav je v `tests/e2e/` (zkoušky, pomocná funkce ovladače a sada otisků).
Zjištěné zvláštnosti hry jsou na konci jako návrhy a nic z nich jsem neopravoval.

## Souhrn

| Zkouška | Skutečná příčina | Oprava | Lokálně před → po |
| --- | --- | --- | --- |
| `street-collision.spec.js:7` (E25) | Chyba zkoušky: pomocné objekty Jolt se uvolnily dvakrát | Uvolňuje je jen správce | 2 z 6 → **6 z 6** |
| `tram-cabin.spec.js:7` (E59) | Rozpočet 283 s je kratší než skutečná jízda (333 s) | Rozpočet 600 s | 1 z 6 → **6 z 6** |
| `otisk-dlazdic.spec.js:23` (E93) | Záměrná změna E130 (sloučené štíty značek), data se nezměnila | Nový otisk | CI selhává → **6 z 6** (3× low, 3× high) |
| `gamepad-screens.spec.js:111` | Dvě příčiny: mapa se zavře až po přípravě okolí cíle (11–12 s) a stisk směrového tlačítka přes dva pomalé snímky hra zopakuje | Čekání 90 s a stisk na jedno čtení ovladače | 0 z 4 → **6 z 6** (a 3 z 3 při zátěži) |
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

Zkouška padala dvěma různými způsoby, každý z jiné příčiny. Oba jsou opravené.

### 4a. Mapa se po potvrzení nezavře včas (řádek 165)

**Co se dělo.** Po potvrzení přesunu zůstávala mapa `#bigmap` viditelná a zkouška na řádku 165 po 5 s padla
(lokálně 4 ze 4 běhů).

**Příčina.** Snímek z neúspěšného běhu ukazuje tlačítko „Připravuji okolí…“. Cíl zkoušky (Bowling U Papírny) je
4,3 km daleko a hra mapu zavře až po `prepareStart`, tedy po přípravě okolí cíle. Změřeno: mapa se zavřela po
**12,4 s a 11,3 s**. Hra se chová správně. Zkouška čekala výchozích 5 s.

**Oprava.** Čekání na zavření mapy je 90 s. Zbytek zkoušky (návrat výpůjčky elektrokola, celá obrazovka) prochází beze
změny.

### 4b. Po stisku doprava není zaostřené „Přenést se“ (řádek 162)

Tuto podobu jsem po první opravě nejdřív nedohledal (jednou se objevila v běhu E131 a lokálně nikdy). Objevila se
znovu v úplné sadě na GitHubu po první opravě (běh 48022405626, část 2/4) a tentokrát jsem ji vyvolal i lokálně.

**Co se dělo.** Po `tapPad(PAD.right)` zůstalo v potvrzovacím okně zaostřené tlačítko „Zrušit“ a „Přenést se“ ne
(`Received: inactive`). Snímek z GitHubu ukazuje otevřený dialog se zaostřeným „Zrušit“.

**Příčina.** Pomocná funkce `tapPad` drží stisk, dokud hra dvakrát nepřečte ovladač (`samplePad` čeká na dvě čtení).
Hra bere směrové tlačítko držené déle než 330 ms jako držení a krok zopakuje (`GamepadReader.poll`, `repeat`).
Se zobrazeným dialogem trvá snímek na softwarovém WebGPU 0,2 až 0,5 s (měřeno: největší mezera mezi snímky 214, 216
a 260 ms bez zátěže, 436 a 487 ms při zátěži). Dvě čtení tedy dělí víc než 330 ms, hra stisk zopakuje a zaostření se
vrátí z „Přenést se“ zpět na „Zrušit“ (v dialogu jsou jen dvě tlačítka).

Důkaz: dočasná zkouška zaznamenala každou změnu zaostření s časem. Při plné zátěži všech čtyř jader procesoru
(čtyři smyčky na pozadí) se v 1 z 4 běhů zaostření nejdřív přesunulo na „Přenést se“ (po 90 ms) a o 436 ms později
zpět na „Zrušit“. To je přesně stav ze snímku z GitHubu. Bez zátěže se to nestalo (0 ze 3).

**Oprava.** `samplePad` a `tapPad` mají nový volitelný údaj `waitReads` (výchozí 2, tedy dosavadní chování všech
ostatních zkoušek). Zkouška použije u tohoto kroku `waitReads: 1`: stisk trvá jedno přečtení ovladače hrou, jako
skutečný krátký stisk prstem. Očekávané zaostření je stejné.

**Ověření.** Zkouška prošla 6 z 6 bez zátěže a 3 z 3 při plné zátěži procesoru (čtvrtý běh se nevešel do časového
limitu příkazu, ne kvůli chybě). Před úpravou selhal při stejné zátěži 1 ze 4 běhů dočasné zkoušky, která opakovala
tentýž krok. Na GitHubu prošla v druhém běhu úplné sady (viz „Úplná sada na GitHubu“).

**Co to znamená pro ostatní zkoušky.** Stejná pomocná funkce se používá ve všech zkouškách s ovladačem. Směrová
tlačítka (nahoru, dolů, vlevo, vpravo) jsou jediná, která hra opakuje, takže stejné riziko mají ostatní stisky
směrového kříže při pomalém snímku. V běhu 48022405626 žádná z nich nepadla, proto jsem je neměnil. Pokud některá
začne padat stejně, stačí u ní přidat `waitReads: 1`. Starší selhání dalších zkoušek s ovladačem
(`gamepad-activities.spec.js`, `gamepad-coexistence.spec.js` v dřívějších bězích od 28. 11.) měla jinou podobu:
čekání 5 s na pomalou podmínku, ne přeskočené zaostření. Nezkoumal jsem je.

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

## Úplná sada na GitHubu

### Běh 48022405626 (revize `493bf6e`, po prvních šesti opravách)

Části 1/4 a 4/4 prošly, části 2/4 a 3/4 selhaly (4 zkoušky ze 472, běh trval 2,7 h). Šest sledovaných zkoušek podle
výsledků jednotlivých částí (`vysledky.xml`):

| Zkouška | Výsledek na GitHubu |
| --- | --- |
| `street-collision.spec.js:7` (E25) | prošla (27 s) |
| `tram-cabin.spec.js:7` (E59, Pod Záhorskem) | prošla (110 s) |
| `otisk-dlazdic.spec.js:23`, low i high | prošla (117 s a 182 s) |
| `resolution-ui.spec.js:10` | prošla (201 s) |
| `foot-controls.spec.js:32` | prošla (90 s) |
| `gamepad-screens.spec.js:111` | **selhala na řádku 162**, příčina a oprava v části 4b |

Řádek 165 (zavření mapy) už tedy na GitHubu neselhal, jen se k němu zkouška nedostala. Ve stejném běhu selhaly tři
zkoušky mimo rozsah: `orthophoto.spec.js:66`, `pizza.spec.js:68` a `renderer.spec.js:44`. Jsou popsané níže.
`car-appearance.spec.js:47` (Fabie) v tomto běhu prošla, což souhlasí se zprávou commitu `834a8d9`, který ji opravil.

### Běh 48074776765 (revize `7cecf64`, s opravou 4b)

Běh jsem spustil 8. 12. 2026 ve 13:51 UTC (`workflow_dispatch` na větvi `claude/modest-brahmagupta-moq73k`) a skončil
červeně: část 4/4 prošla (118 zkoušek), části 1/4, 2/4 a 3/4 mají dohromady čtyři selhání.

**Všech šest zkoušek z této opravy prošlo**, včetně `gamepad-screens.spec.js:111`, `otisk-dlazdic.spec.js:23`
(low i high), `street-collision.spec.js:7`, `tram-cabin.spec.js:7` a `foot-controls.spec.js:32`. Noční běh hlavní
větve téhož dne (48072405600, bez oprav) na nich padal.

| Část | Zkouška, která selhala | Zařazení |
| --- | --- | --- |
| 1/4 | `area-map-e124.spec.js:149` | **nová**, viz níže |
| 2/4 | `orthophoto.spec.js:66` | mimo rozsah, popsaná níže |
| 3/4 | `pizza.spec.js:68` | mimo rozsah, popsaná níže |
| 3/4 | `renderer.spec.js:44` | mimo rozsah, popsaná níže |

**`area-map-e124.spec.js:149` (E126, rychlý přesun z pauzové mapy).** Po zavření mapy se do pěti sekund neobjevila
hláška „Přenesl ses k místu: Velká synagoga“ (řádek 194, výchozí čekání `expect.poll`, zatímco zavření mapy se
čeká 30 s). Tato oprava soubor nemění a zkouška nepoužívá pomocnou funkci ovladače, kterou měním. V nočním běhu hlavní
větve téhož dne prošla. Vypadá to na stejný druh příčiny jako u ostatních oprav, tedy příliš krátké čekání na pomalém
softwarovém WebGPU, ale z jednoho selhání to **nepotvrzuji** a zkoušku jsem neopravoval. Pokud padne znovu, je
nejlevnější první krok prodloužit čekání na řádku 194.

## Zbylé červené zkoušky, které jsem neopravoval

Podle pravidla 1 v `AGENTS.md` do zadání nepatří, proto jsou jen popsané a navržené.

### `pizza.spec.js:68`, Rozvoz pizzy · Plzeň · „pozdě“ (nová)

**Co se děje.** V běhu 48022405626 (část 3/4) zkouška padla na řádku 124 s
`Překážka na cestě do 87, 458.9 z 141.6, 459.5 (bike)`. Pomocná funkce `follow` hlásí překážku, když se kolo víc než
1000 kroků (16,7 s simulace) nepřiblíží k cíli o půl metru. V 22 dřívějších bězích od 28. 11. do 7. 12., které jsem
prošel, zkouška nikdy nepadla.

**Lokálně se dá vyvolat.** Selhává asi v jedné třetině běhů. Kolo vždy uvízne na stejném místě
(x = 141,60; z = 459,1 až 459,5; y = −1,82; podle snímku obrazovky ulice Americká u Wilsonova mostu) s nulovou
rychlostí. V okruhu 25 m není žádné
auto ani chodec a `chunks.pending` je 0. 6,5 m od kola stojí tramvaj (spoj 688868, rychlost 0, dveře zavřené). Trasa
je vždy stejná (start 104,2; 439) a stav hry na jejím začátku je ve všech bězích shodný (tatáž tramvaj 42,6 m daleko).

**Co ji neovlivňuje.**
- Samotné semínko: se semínkem 102 vyšlo 1 selhání a 4 průchody.
- Herní hodiny: pevné nastavení času těsně před jízdou (10,0; 10,01 i dvě hodnoty z neúspěšných běhů, vždy 2 běhy)
  prošlo 8 z 8, ale tím se stav tramvají posune jinam (vzdálenost tramvaje se změnila z 42,6 na 35,2 m), takže to
  nic neprokazuje.
- Trpělivost `follow`: při 6000 krocích prošla obě dříve selhávající semínka, ale kolo vůbec nečekalo (nejdelší
  stání 92 a 95 kroků), takže ani to nic neprokazuje.

**Souvislost se změnou kódu.** Zdrojový kód hry se mezi revizemi `8c5ab4f` a `1f56082` liší jen v commitu `834a8d9`
(vykreslené otáčení kol aut, `src/physics/vehicle.js` a `src/entities/car-wheels.js`):

| Zdrojový kód | Běhů | Selhání |
| --- | --- | --- |
| `8c5ab4f`, nebo `1f56082` s oběma soubory vrácenými do podoby z `8c5ab4f` | 26 | 1 |
| `1f56082` a `7cecf64` (současný stav) | 32 | 11 |

Rozdíl je statisticky významný (Fisherův přesný test, p ≈ 0,007). Mechanismus jsem ale nenašel: změna se týká jen
úhlu kol aut a nevidím cestu, jak by ovlivnila kolo ani tramvaj. Moje změny (jen zkoušky) s tím nesouvisí. Mezi
`8c5ab4f` a `1f56082` je jediný zdrojový commit, takže půlení revizí nic dalšího neřekne.

**Návrh.** Samostatný úkol: zjistit, proč kolo na této trase naráží do stojící tramvaje a proč se to po `834a8d9`
děje častěji, případně jestli to vůbec souvisí s kolem (stačí víc měření na revizi před a po). Dokud to není
vyřešené, zkouška bude na GitHubu kolísat. Commit `834a8d9` se vracet nemá, opravuje zkoušku Fabie.

### `renderer.spec.js:44`, E14 start a minuta hraní (dlouhodobá)

V běhu 48022405626 uplynulo 90 s čekání a hra vykreslila 27 snímků místo víc než 30. V sebraných bězích padla na
řádku 44 celkem 8×. Podle komentáře ve zkoušce (31 snímků na softwarovém adaptéru může trvat déle než minutu) jde
o pomalé snímky na GitHubu, ne o chybu hry. Nezkoumal jsem to ani neměnil. Pokud se má zkouška stabilizovat, nabízí se
menší zkušební scéna nebo nižší práh počtu snímků s odůvodněním.

### `orthophoto.spec.js:66`, nastavení leteckých snímků (kolísá)

V běhu 48022405626 selhala na řádku 80: po vypnutí volby „Letecké snímky krajiny“ mělo 14 dlaždic světa pořád
nahraný letecký snímek (`orthoBitmap`) místo 0 ani po 30 s. V sebraných bězích padla na řádku 66 celkem 6×. V zadání je uvedena jako kolísající (lokálně 8 z 8). Neměnil jsem ji.

## Vypnuté zkoušky (rozhodnutí autora z 8. 12. 2026)

Autor se rozhodl nezdržovat se zbylými červenými zkouškami a v úplné sadě je vypnout (`test.skip`). Ve hře se nezměnilo nic.
Zpět se zapnou změnou `test.skip` na `test`.

| Zkouška | Proč se vypnula |
| --- | --- |
| `orthophoto.spec.js` · nastavení leteckých snímků | Na GitHubu padá nahodile, lokálně prochází (8 z 8) |
| `renderer.spec.js` · E14 start a minuta hraní | Na GitHubu padá v úplné sadě, rozbor výše |
| `area-map-e124.spec.js` · E126 rychlý přesun z pauzové mapy | Jednou selhalo čekání na hlášku, jednorázové |
| `pizza.spec.js` · Plzeň · pozdě | Kolo u Wilsonova mostu uvízne asi ve třetině běhů. Autor možná pizzu ze hry vyřadí, **příčina nebyla nalezena** a může jít o skutečnou chybu hry (souvislost s commitem `834a8d9`). Ostatní zkoušky pizzy zůstaly zapnuté |

Úplná sada tím přestane být červená kvůli těmto čtyřem zkouškám. Chyby, které případně odhalují, už ale žádný test nehlídá.

## Návrhy mimo rozsah

- **Tramvaj a vůz čekající na červenou.** Dodávka stojící na červenou na křižující ulici (3,9 m od středu křižovatky)
  zablokuje tramvaji výjezd po celou její zelenou, takže tramvaj ztratí cyklus (kolem 65 s). Návrh: při
  `transitExitBlocked` nepočítat vozy, které stojí před svou stopčárou na červenou a do křižovatky nevjely. Zasahuje do
  chování provozu a minutového otisku simulace, proto do této opravy nepatří.
- **Snímek 1–3 s při hře v softwarovém WebGPU.** Je vlastností prostředí zkoušek, ne hry. Jestli se má zkrátit, ať se
  řeší samostatně (např. zmenšením zkušebních scén). Stejná příčina stojí za většinou kolísání zde popsaných
  (rozlišení, rozhlížení, ovladač, `renderer`).
- **Opakování směrového tlačítka podle skutečného času.** Hra opakuje krok po 330 ms držení podle času snímku. Při
  snímku delším než 330 ms to znamená skok na další prvek i při krátkém stisku. Skutečný hráč s tak pomalou hrou
  nehraje, proto to není chyba, jen poznámka.

## Jak jsem to ověřil

Postup z cloudového prostředí:

```bash
npm ci && npm run build
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/opt/pw-browsers/chromium CI=1 xvfb-run -a \
  npx playwright test tests/e2e/<soubor>:<řádek> --headed --trace off --timeout 300000 --repeat-each 6
pkill -f 'vite preview'
```

Zátěž procesoru, která napodobila pomalejší stroj na GitHubu (část 4b), jsem vytvořil čtyřmi smyčkami
`while :; do :; done` na pozadí na čtyřjádrovém stroji a po běhu je ukončil. Podrobnosti o selháních na GitHubu jsou ze
záznamů jednotlivých částí běhu (`gh api repos/<repozitář>/actions/jobs/<id>/logs`) a z jejich `vysledky.xml`.

Po poslední úpravě prošlo také `npm run lint`, `npm run format:check` a všech 823 testů JavaScriptu (`npm test`).
