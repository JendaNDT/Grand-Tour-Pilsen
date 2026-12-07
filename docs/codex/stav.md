# E131 · Zvukové a vizuální dočištění, úklid a dokumentace

Etapa E131 pokračuje podle [zadání](E131.md). Výchozí hra je `8c5ab4f` po sloučení E130 (pull request 77). Pracuje se na větvi `etapa/E131`.

## Krok 1 · Zvukové opravy (hotovo)

- **Jedno stažení:** všech pět zvukových balíků sdílí jeden `index.json`, stahuje se jednou místo pětkrát.
- **Povrch pod koly:** počítá se jen pro auto hráče a bere povrch silnice z OpenStreetMap (E108): kostky a dlažba zní jako dlažba i mimo náměstí, beton jako asfalt, ostatní jako štěrk. Cizí auta už nepřepisují `surfaceKind` a hledání nejbližší silnice se volá jednou za 75 ms místo až 13×.
- **Skupiny hlasitosti:** start a vypnutí motoru jsou ve skupině Vozidla, siréna ve skupině Efekty; hlasitost při výchozích posuvnících zůstala stejná. Zvuková zkušebna používá stejné skupiny, zesílení a ztlumení klaksonu. Popisek posuvníku je „Nárazy, klakson, siréna a dveře“.
- **Výpadek sítě:** balík, který se nestáhl, se zkusí znovu při zapnutí zvuku, po návratu z pauzy a každých 15 s, nejvýše pětkrát. Balík chybějící v indexu se znovu nezkouší.
- **Tiché smyčky:** smyčky pneumatik, větru, sirény a prostředí (déšť, město v opačné denní době) se spustí až při slyšitelné hlasitosti a po 4 s ticha se zastaví. Zbytky po syntetice: příznak `recorded`, režimy `new` ve zkušebně.

Prošlo 835 testů JavaScriptu (nový soubor `tests/zvuk-e131.test.js`), lint, formát a sestavení. V Chromiu s limitem 300 s prošlo všech 12 zkoušek `sound-lab.spec.js` a `sound.spec.js` včetně nového kroku „po obnovení spojení se balík načte“. Příznak `recorded` je pryč, zkoušky ověřují přímo existenci hlasu a běžící sirénu.

## Další kroky

2. Vizuální dočištění (lampy, sníh na památkách, švy terénu, stromy, `independentBlending`).
3. Mrtvá před-Jolt fyzika a sjednocení duplicit.
4. Sjednocení `PARAMS`, úklid přepínačů a dokumentace.
5. Závěrečná přejímka E126–E131 a protokol `docs/E131.md`.
