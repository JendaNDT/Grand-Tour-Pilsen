# Jak spolu části hry souvisejí

## Od načtení stránky k prvnímu snímku

Vstupem je `boot()` v [src/main.js](../src/main.js). Získá právo zapisovat uloženou hru,
připraví vykreslovač three.js a souběžně načte data světa a knihovnu Jolt.
[loadAll](../src/data.js) sestaví data z balíčků a ověří vrstvy, jejichž seznam obsahuje
kontrolní otisky. Chybějící volitelná vrstva může použít náhradní vzhled. Bez povinných
dat start skončí chybou. Hra vykresluje jen přes WebGPU; bez něj start skončí srozumitelnou zprávou.

`boot()` vytvoří fyzikální svět a předá jej spolu s vykreslovačem a daty konstruktoru
[Game](../src/game/game.js). Příprava fyziky, scény, světa, obyvatel a počátečního stavu probíhá v tomto pořadí. Stejný modul umí obnovit polohu a uložené auto. [Sestavení hry](../src/game/game-setup.js)

[World](../src/world/world.js) nad daty vytvoří prostorové
indexy, graf silnic a dotazy na výšku, vodu a překážky. Souřadnice jsou v metrech,
x míří na východ, z na jih a y nahoru. Před spuštěním hry se připraví dlaždice kolem
hráče, světlo a vykreslovací programy. Nabídky a jejich tlačítka propojuje `main.js`
s příslušnými herními moduly.

[Relace ukládání](../src/game/session.js) získá zámek před načtením světa a obsluhuje předání hry mezi kartami. Po [přípravě vykreslovače](../src/game/renderer-setup.js) a načtení dat se [připraví první obraz](../src/game/warmup.js), včetně dlaždic kolem hráče a osmi pohledů kamery.

[Ovládání a přehled zdrojů](../src/game/about-text.js) tvoří obsah nápovědy a nabídky O hře. [Nastavení](../src/game/settings-ui.js) propojí volby s herními hodnotami. [Herní smyčka](../src/game/game-loop.js) rozlišuje hraní, pauzu a fotorežim a reaguje na chyby snímku. Nakonec se připojí [ladicí rozhraní](../src/game/debug-api.js).

## Co se stane během snímku

Běžnou smyčku spouští `renderer.setAnimationLoop`. Volá `game.update(dt, elapsed)`
a potom `game.render()`. `elapsed` je skutečně uplynulý čas, zatímco krok herní logiky
`dt` je omezen na 0,05 s. Pauza, mapa, fotorežim a minihry mají vlastní větve.
Například kuželky a kulečník používají svůj fyzikální svět.

1. `Game.update` předá snímek funkci `updateFrame`. Ta přečte ovládání. Ve volném světě vyřídí akce hráče, hodiny,
   počasí, silniční provoz a jízdy MHD.
2. Připraví kolize okolí hráče a fyzikální tělesa. Pak volá
   [PhysicsWorld.update](../src/physics/world.js). [FixedStep](../src/physics/step.js)
   provede nejvýš čtyři kroky Joltu po 1/60 s za snímek. Zbytek kratší než jeden
   krok poskytne poměr pro plynulé vykreslení polohy mezi dvěma kroky.
3. Hra vyhodnotí nárazy, vodu a zranění. Aktualizuje auta a chodce, zakázky, směny,
   volnočasové činnosti, sdílená kola a hledanost.
4. Následují kamera, efekty, zvuk, okolní dlaždice a ukazatele na obrazovce.
   Hra kontroluje čas automatického uložení a na konci uvolní jednorázové vstupy.

Proměnlivý snímek a pevný krok Joltu jsou ve společném [modulu simulace](../src/game/simulation-step.js). [Obsluha fyzikálních událostí](../src/game/contact-events.js) přijímá kontakty, rozhoduje o viditelnosti úlomků a předává poškození. [Kamera](../src/game/camera-rig.js) připraví pohled z kabiny nebo zvenku. Výsledný obraz a změny grafické předvolby obsluhuje [vykreslení hry](../src/game/game-renderer.js).

Ukazatele na obrazovce aktualizuje [Hud](../src/game/hud.js). [Výběr výzvy](../src/game/hud-prompt.js) vrací zvlášť bezpečné HTML pro obrazovku a text pro dotykové tlačítko. [Značky minimapy](../src/game/minimap-markers.js) přepisují souřadnice a vzhled ve stejném poli. Počet platných položek se přizpůsobí tomu, co je v okolí hráče.

Nové rozhodnutí řidiče patří k provozu či vozidlu, pravidlo odměny do příslušné
zakázky nebo činnosti. Pořadí v `Game.update` měň jen tehdy, když výsledek
jedné části potřebuje jiná ještě v témže snímku. Minutový otisk simulace
v [prohlížečových testech](../tests/e2e/otisk-simulace.spec.js) hlídá pořadí i výsledek.

## Kde vzniká okolí hráče

[ChunkManager](../src/world/chunks.js) dělí svět na čtverce o straně 256 m.
`prepareStart()` připraví výchozí oblast. Za jízdy `update()` vybírá okolí podle
polohy a dohledu, rozkládá práce do více snímků a vzdálené dlaždice uvolňuje.
`drawGround()` skládá povrch včetně ortofota. Budovy, vegetace a vybavení mají
vlastní fáze stavby. Vykreslený tvar a fyzikální překážka mohou mít jiné vlastníky.
Kolizní dlaždice spravují [TileColliders](../src/physics/colliders.js).

Geometrii dlaždice sestavují podle potřeby moduly pro [budovy](../src/world/tile-buildings.js),
[silnice, mosty a tunely](../src/world/tile-roads.js), [terén](../src/world/tile-terrain.js),
[texturu země](../src/world/ground-texture.js), [stromy](../src/world/tile-trees.js)
a [lampy](../src/world/tile-lamps.js). Správce určuje pořadí a po odjezdu uvolní
prostředky celé dlaždice. [Otisky dvanácti míst](../tests/e2e/otisk-dlazdic.spec.js)
ověřují tvary i materiály. [Dlouhá zkouška](../tests/e2e/pamet.spec.js) počítá,
co ve světě zůstane po opakovaných návratech na náměstí.

Dotazy hry stále přijímá `World`. Výšky patří do [terénu](../src/world/world-terrain.js),
dotazy na kolize do [budov](../src/world/world-buildings.js), jízdní profily do
[silnic](../src/world/world-roads.js) a hledání cest do [silničního grafu](../src/world/world-road-graph.js).
Břehy a vody mají [vlastní modul](../src/world/world-water.js), stejně jako
[plochy, koleje, stromy a čtvrti](../src/world/world-land.js).

## Kam přidat změnu

| Změna | Místo a postup |
| --- | --- |
| Nová památka | Geometrii ulož do modulu v `src/world/`. U měřeného městského modelu ji připoj v [heritage.js](../src/world/heritage.js), jako u muzea nebo radnice. Prohlédni si i [moduly dalších dominant](../src/world/dominanty/outer-sites.js). Ověř celé průčelí, boky, zadní stranu, střechu a kolize na místě. Podklad a licenci doplň do README a nabídky O hře. |
| Nová činnost | Stanoviště a nabídku začni v [activity-sites.js](../src/game/activity-sites.js). Zahájení, ukončení a společné pokyny propojuje [Activities](../src/game/activities.js). Samotná pravidla odděl do modulu, jako u [kuželek](../src/game/bowling-rules.js) a [terčů](../src/game/target-practice.js). |
| Nové grafické nastavení | Výchozí hodnoty pro jednotlivé kvality patří do [graphics-quality.js](../src/game/graphics-quality.js). [config.js](../src/config.js) vybírá profil, při načtení musí fungovat i bez prohlížeče. Ovládací prvek patří do nabídky v [index.html](../index.html) a jeho obsluha k ostatním nastavením. Vyzkoušej vypnutí efektu a nízkou předvolbu. |
| Nová položka uložené hry | Předej údaj z `Game._writeSave()` do [buildSave](../src/game/save-snapshot.js), při načítání ho ověř v [parseSave](../src/game/save-data.js) a při obnově použij bezpečnou výchozí hodnotu. Klíč `plzen-naplno-v1` používají i starší hry. Testuj staré uložení bez položky, chybnou hodnotu a nové platné uložení. |

## Ukládání a testy

[Zámek ukládání](../src/game/save-session.js) řeší souběh karet. `Game.save()`
zapisuje do místního úložiště přes `_writeSave()`. Funkce `safeSavePosition` vybírá bezpečný portál a `buildSave` sestaví celý záznam verze 2 včetně peněz, auta, zakázky a směny. Platba za dokončenou zakázku
používá společný zápis peněz i stavu zakázky, aby po chybě nebo obnovení stránky
nevznikla druhá odměna. Zkoušky načítání jsou v [save-data.test.js](../tests/save-data.test.js).

Čistému výpočtu předej čísla nebo obyčejné objekty a výsledek vrať volajícímu.
Například meze a očekávaný výsledek funkce [clamp](../src/util/math.js) lze ověřit
bez scény, času a prohlížeče. Test v [util.test.js](../tests/util.test.js) používá
`node:test` a `node:assert/strict`. Jeden soubor spustíš příkazem
`node --test tests/util.test.js`. Pro ověření tlačítka nebo celé jízdy použij
Playwright nad produkčním sestavením.

### Jak přidat památku s vlastní kolizí

1. V modulu památky připrav kolizní tvar a ohraničení v herních metrech. Nízká i vysoká předvolba používají stejný tvar.
2. Při sestavení světa zaregistruj místo přes `world.sites.register`. Zadej jedinečné `id`, `bounds.min` a `bounds.max` se souřadnicemi x a z a seznam stavebních dlaždic `tiles`. Vypínací parametr adresy vyhodnoť před registrací.
3. Připoj potřebné prostorové dotazy. `contact` posouvá předaný kontakt a vrací, zda došlo k posunu. `surface` vrací nejvyšší povrch do zadané výšky, případně `-Infinity`. `ray` vrací poměrnou vzdálenost prvního zásahu, při minutí 1. Rejstřík provede kontakty v pořadí registrace.
4. Když model nahrazuje mapovou budovu, uveď její číslo v `building.id` a potřebné náhradní dotazy v `building`. U skupiny půdorysů zadej predikát `ownsBuilding(i)`. Při registraci se vytvoří stejný index pro všechny její budovy. Tím zůstane pořadí kontaktů se sousední zástavbou stejné i při posunutí postavy.
5. Do `build(ci, ch, context)` zapoj vykreslení na dané dlaždici. Použij sdílené materiály a předvolbu z kontextu. Nově připojené rozbitné části přidej do `ch.siteParts`. Správce je odpojí při uvolnění dlaždice. Vlastní zdroje lze uklidit v `dispose(ch, context)`.
6. Ověř skutečný svět pomocí `tests/helpers/world-fixture.js`. Při převodu existujícího místa pořiď otisk předem. Přidej kontrolu ze země i z vrtulníku a vyzkoušej odjezd a návrat.

## Měření dočasné paměti

Při stavbě kolizí dlaždic se stejný pracovní zásobník používá opakovaně. Hotový výřez předá vlastní kopii souřadnic. Minimapě stačí přepočítat čáry uzavírek při změně jejich seznamu nebo měřítka. Při hledání dalších zdrojů dočasné paměti přidej k měření jízdy či špičky volbu `--allocations`. Počet a délku úklidů porovnávej na stejné trase, se stejným prohlížečem a stejným zapnutým měřením. [Měření tras](../tools/measure_map.mjs) · [metodika a výsledky](E94.md)

## Ladicí rozhraní startu

Po spuštění s parametrem `?debug` vytvoří konstruktor `window.__game` s instancí hry. Příznak `window.__ready` oznamuje dokončený start ve všech režimech.

- `window.__seed` – Vrací aktuální semínko simulace.
- `window.__random` – Zpřístupní ovládání náhodných posloupností pro opakovatelnou zkoušku.
- `window.__perf` – Zpřístupní časování snímků, statistiky vykreslení a jejich vynulování.
- `window.__kolony` – Vypíše zácpy delší než zvolené minimum při zapnutém sledování kolon.
- `window.__play` – Spustí hru stejně jako tlačítko Hrát.
- `window.__step` – Posune simulaci o daný počet kroků a vykreslí výsledek.
- `window.__freeze` – Zastaví nebo obnoví běžný běh simulace.
- `window.__setClock` – Nastaví herní datum a čas.
- `window.__setInput` – Nastaví řízení a plyn pro zkoušku jízdy.
- `window.__view` – Umístí kameru, zamíří ji na bod a vykreslí snímek.

### Jak přidat činnost hráče

1. V [pravidlech činností](../src/game/player-state.js) určete, jak činnost rozpoznat, a zkontrolujte přednost při současně otevřené mapě, pauze či směně.
2. U každé akce vyplňte očekávání v [tabulce rychlých testů](../tests/player-state.test.js). Zachovejte také dřívější uloženou hru a souběh s aktivní zakázkou.
3. V obsluze akce použijte `allowed(view, action)`. Při volání v každém snímku předejte existující stav. Zpracování kláves v samostatném dialogu ověřte [v prohlížeči](../tests/e2e/player-state.spec.js).

## Jak ověřit změnu napříč celou hrou

Po sestavení spusť základní herní zkoušky ve WebGPU (jiný vykreslovač hra nemá, viz [rozhodnutí o jen WebGPU](jen-webgpu.md)). Značka `@dlouhy` provede tři odjezdy a návraty na náměstí. Minutový otisk simulace a otisky dlaždic ve dvanácti místech pomohou rozlišit změnu chování od kolísání doby snímku. Čas hry a práci grafické karty porovnávej na stejném zařízení a při stejné kvalitě. [Závěrečný protokol po auditu](E95.md)
