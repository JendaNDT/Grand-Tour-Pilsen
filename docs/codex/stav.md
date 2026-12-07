# E131 · Zvukové a vizuální dočištění, úklid a dokumentace

Etapa E131 pokračuje podle [zadání](E131.md). Výchozí hra je `8c5ab4f` po sloučení E130 (pull request 77). Pracuje se na větvi `etapa/E131`.

## Krok 1 · Zvukové opravy (hotovo)

- **Jedno stažení:** všech pět zvukových balíků sdílí jeden `index.json`, stahuje se jednou místo pětkrát.
- **Povrch pod koly:** počítá se jen pro auto hráče a bere povrch silnice z OpenStreetMap (E108): kostky a dlažba zní jako dlažba i mimo náměstí, beton jako asfalt, ostatní jako štěrk. Cizí auta už nepřepisují `surfaceKind` a hledání nejbližší silnice se volá jednou za 75 ms místo až 13×.
- **Skupiny hlasitosti:** start a vypnutí motoru jsou ve skupině Vozidla, siréna ve skupině Efekty; hlasitost při výchozích posuvnících zůstala stejná. Zvuková zkušebna používá stejné skupiny, zesílení a ztlumení klaksonu. Popisek posuvníku je „Nárazy, klakson, siréna a dveře“.
- **Výpadek sítě:** balík, který se nestáhl, se zkusí znovu při zapnutí zvuku, po návratu z pauzy a každých 15 s, nejvýše pětkrát. Balík chybějící v indexu se znovu nezkouší.
- **Tiché smyčky:** smyčky pneumatik, větru, sirény a prostředí (déšť, město v opačné denní době) se spustí až při slyšitelné hlasitosti a po 4 s ticha se zastaví. Zbytky po syntetice: příznak `recorded`, režimy `new` ve zkušebně.

Prošlo 835 testů JavaScriptu (nový soubor `tests/zvuk-e131.test.js`), lint, formát a sestavení. V Chromiu s limitem 300 s prošlo všech 12 zkoušek `sound-lab.spec.js` a `sound.spec.js` včetně nového kroku „po obnovení spojení se balík načte“. Příznak `recorded` je pryč, zkoušky ověřují přímo existenci hlasu a běžící sirénu.

## Krok 2 · Vizuální dočištění (hotovo)

- **Noční louže lamp:** leží nad skutečným povrchem pod svítidlem (`world.walkY` + 12 cm, tedy obrubník a rezerva), ne pod chodníkem ani pod mostovkou. Čisté funkce `poolY`, `poolGrid` a `refinePools` jsou v `tile-lamps.js`. Hledání chodníku stojí kolem 6 µs na uzel (nejhustší dlaždice se 106 lampami 10,6 ms v kontejneru, dřív 0,4 ms), proto se louže sestaví hned podle terénu a mostovek a výšky nad chodníky se dopočítají po částech v dalších snímcích (nejvýš 3 ms na snímek, nejbližší dlaždice první). Měření na 13 dlaždicích s 8 048 uzly: dřív 697 uzlů pod chodníkem a všechny pod povrchem (nejhůř o 5,8 m), teď žádný a nejníž 12 cm nad povrchem.
- **Sníh na památkách:** katedrála, muzeum, synagoga, obě divadla, radnice, nádraží (průčelí i kopule), Bory, pavilon, dominanty a hlavní průčelí náměstí používají `landmarkSnow` (stejný odstín a práh jako domy). Jas střech při sněžení: katedrála 84 → 184, Bory 127 → 165 (dřív beze změny).
- **Sdílená cache textur:** nový `src/world/landmark-materials.js`. Textura SVG se drží, dokud ji používá aspoň jedna dlaždice, a 30 s po odchodu poslední; pak se uvolní. Při ukončení hry se uvolní všechny.
- **Šev terénu:** `terrain-detail.js` zeslabuje posun vzorků masky u okraje dlaždice (`EDGE_FADE`), takže se nečte za hranou.
- **Přechod stromů:** `vegetation.js` posouvá hranici 3D strom ↔ impostor podle polohy stromu o ±30 m (`treeSpread`), takže neskáčou všechny najednou na 150 m.
- **`independentBlending`:** zůstává. Není to zbytek WebGL 2, ale režim WebGPU `compatibilityMode` (zařízení bez funkce `core-features-and-limits`); komentář v `postfx.js` to vysvětluje. Zadání tu mělo mylný předpoklad.

Prošlo 844 testů JavaScriptu, lint, formát a sestavení. V Chromiu prošly nové zkoušky (`landmark-snow.spec.js`, dvě v `street-lamps.spec.js`) a dotčené soubory `heritage`, `night-city`, `terrain-detail`, `ground-detail`, `vegetation`, `weather`, `postfx`, `materials`, `city-icons`, `budget`, `pamet`. Snímky před a po jsou v `docs/E131/`. V `heritage.spec.js` se po odjezdu volá `landmarkTextures.flush()`, protože textura teď čeká 30 s (počty uvolněných položek zůstaly stejné).

## Další kroky

3. Mrtvá před-Jolt fyzika a sjednocení duplicit.
4. Sjednocení `PARAMS`, úklid přepínačů a dokumentace.
5. Závěrečná přejímka E126–E131 a protokol `docs/E131.md`.
