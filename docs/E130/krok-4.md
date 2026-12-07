# E130 · Krok 4 · Rychlejší start, štíhlejší hra a plynulejší 2D mapa

Revize: větev `etapa/E130`, commity `60cf03d`, `09266a0` a `9ff3509`. Měřeno 6.–7. 12. 2026 v cloudovém Chromiu se softwarovým WebGPU nad produkčním sestavením (`npm run build`). Čas startu proto zahrnuje pomalé softwarové vykreslování a nemá se číst jako rychlost na skutečném počítači. Bajty a počty volání na zařízení nezávisejí.

## Co se změnilo

| Část | Změna |
| --- | --- |
| Zvuky aut navíc | `public/audio/auta/kandidati.mp3` (3,8 MB) se do nasazené hry nekopíruje. Soubor zůstává v gitu a ve vývojové verzi. Zvuková zkušebna v nasazené hře ukáže, že nahrávky navíc chybí, a ostatní nahrávky přehraje jako dřív. |
| Otisky grafiky | Duplicitní `graphics-manifest.json` (146 kB) se do nasazené hry nekopíruje. Otisky jsou zabudované v JavaScriptu. |
| Balíky | Knihovna three.js je samostatný balík (1,03 MB). Balík hry klesl z 2,37 na 1,34 MB. Sestavení hlídá, aby vlastní balík hry nepřerostl 1,6 MB, a nevypisuje plošné varování o knihovnách. |
| Stromy podle výšky | Nízká předvolba nestahuje `canopy-trees.bin` (2,3 MB), protože ho nepoužívá. Při přepnutí na vyšší předvolbu se vrstva dotáhne dřív, než se grafika přestaví. Výpadek sítě přepnutí nezastaví (stromy jsou pak jako na nízké) a příští přepnutí to zkusí znovu. |
| Stahování dat | Soubor se stahuje do jednoho pole podle `Content-Length` (jen bez komprese, jinak jako dřív). Volitelné vrstvy se vzdají po 12 s bez jediného bajtu nebo po 90 s celkem. Dřív to bylo 12 s na celý soubor, takže pomalá síť vyřadila vrstvu, i když data stále přicházela. Otisk souboru se spočítá hned po stažení a surová data se nedrží do konce načítání. |
| 2D mapa | Šířky popisků se měří jednou a pamatují si mezi snímky. Seznam ploch viditelných dlaždic se třídí jen při změně rozsahu dlaždic. Písmo se nastaví jen u popisků, které se opravdu nakreslí. |

## Naměřené výsledky

### Velikost hry (`dist/`)

| | Před | Po |
| --- | --- | --- |
| Celkem bajtů | 99 022 073 | 95 070 526 |
| Souborů | 870 | 869 |
| Rozdíl | | −3 951 547 (cíl byl aspoň −3,8 MB) |
| Balík hry (`main`) | 2 366 787 | 1 341 488 |
| Balík `three` | součást balíku hry | 1 027 893 |
| Varování o přerostlém balíku | ano | ne |

### Stažené bajty při startu v nízké předvolbě

Dvě střídavá měření staré a nové verze dala stejné hodnoty. Požadavků bylo v obou verzích 113: odpadl požadavek na stromy a přibyl požadavek na balík `three`.

| | Před | Po |
| --- | --- | --- |
| Celkem bajtů | 42 199 708 | 39 878 630 |
| Z toho `data/` | 28 165 989 | 25 843 259 |
| Z toho `canopy-trees.bin` | 2 322 730 | 0 |
| Čas do spuštění hry (softwarové WebGPU) | 40,6 a 41,3 s | 40,8 a 40,0 s |

Rozdíl času je v rámci kolísání. Start na softwarovém vykreslování určuje hlavně sestavování obrazu, ne stahování z místního serveru. Zrychlení na skutečné síti jsem nemohl změřit.

### Tažení přiblížené 2D mapy

Mapa v měřítku 1,1, 300 snímků tažení tam a zpět, nízká předvolba. Měřen čas jednoho překreslení (`areaMap.render()`) a počet volání `measureText`. Verze se střídaly, každá dvakrát.

| | Před (běh 1 / 2) | Po (běh 1 / 2) |
| --- | --- | --- |
| Měření šířky textu na snímek | 59,8 / 59,8 | 0 / 0 |
| Průměr snímku | 4,82 / 5,48 ms | 4,86 / 4,72 ms |
| Medián snímku | 4,0 / 4,5 ms | 4,1 / 4,1 ms |
| P95 snímku | 8,8 / 9,4 ms | 9,0 / 8,1 ms |

Počet měření textu klesl na nulu. Čas snímku se ale prokazatelně nezměnil: rozdíly mezi běhy téže verze jsou stejně velké jako mezi verzemi. Kreslení ploch, silnic a budov zabírá většinu snímku a tento krok se ho netýká. Zrychlení tažení tedy neprokazuji, jen odstranění zbytečné práce.

## Kontroly

- `npm test`: 818 testů JavaScriptu prošlo. Nové jsou v `tests/build-config.test.js` (vynechání podkladů, hlídání velikosti balíku), `tests/data-loading.test.js` (limity stahování, jedna alokace, odložené stromy, dotažení, `ensureCanopy`, volání před přestavbou grafiky) a `tests/map-drawing.test.js` (paměť šířek a seřazených ploch).
- `npm run lint`, `npm run format:check`, `node tools/code_metrics.mjs` a `npm run build` bez výhrad a bez varování.
- Prohlížeč (Chromium, softwarové WebGPU, limit 300 s jako na GitHubu): nový `tests/e2e/stromy-low.spec.js` prošel (nízká předvolba stromy nestahuje, vyšší je dotáhne jednou, při výpadku sítě se přepne a po obnovení sítě dotáhne). Ve stejné dávce prošlo celkem 29 zkoušek: zvuková zkušebna (8), přechod kvality se stromy (2), paměťová zkouška E93 (1) a všech sedm souborů zkoušek mapy `area-map*` (18). Znovu prošlo i všech 15 základních scénářů (`@zaklad`) včetně rozpočtu volání a trojúhelníků. Základní scénáře se napoprvé nespustily, protože po předchozím běhu zůstal v paměti server; po jeho ukončení prošly.
- Do `tests/e2e/sound-lab.spec.js` přibyla kontrola, že nasazená hra ukáže hlášku o chybějících nahrávkách navíc.

## Odchylky a otevřené otázky

- Požadavek „uvolnit syrová data po naparsování“ se týká jen souborů JSON a otisků. Binární balíky (terén, budovy, silnice) mají typovaná pole jako pohledy na stažená data, takže se jejich paměť nedá uvolnit dřív. Úspora je u JSON a v tom, že se nedrží seznam kousků a kopie.
- Zrychlení startu na skutečné síti a skutečném zařízení jsem neměřil. Měření na MacBooku podle [výchozího postupu](vychozi-mereni.md) patří do závěrečného kroku 5.
- Další úspora: terén (10,5 MB) a budovy (6,1 MB) jsou největší povinné soubory. Rozdělení na dlaždice by bylo samostatná etapa, protože mění formát dat.
