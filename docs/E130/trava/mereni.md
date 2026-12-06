# E130 · Tráva při chůzi a jízdě

Porovnání s revizí `d26d287` na MacBooku s čipem Apple M4, Chromium 159, WebGPU přes Metal, 6. 12. 2026. Obě produkční sestavení používají stejná data. Kamery odpovídají výšce chodce podle [seznamu pohledů](../../../tools/grass-views.json). Předvolba Ultra, 1 280 × 720, jasno, 17. června v 10 hodin, semínko 1729.

## Počet trsů a stébel

Dříve hra poslala ke zpracování všech 13 trojúhelníků na každý trs. Podle jeho tvaru pak stáhla nepotřebné vrcholy do jediného bodu. Nyní mají nízké, běžné a vysoké trsy vlastní geometrii po šesti, čtyřech a třech stéblech. Každý tvar má jedno vykreslovací volání na průchod. Při zastoupení všech tří tvarů tak přibývají dvě volání. Zmenšování trsů na konci dohlednosti funguje dál.

| Místo | Trsy v obou verzích | Trojúhelníky před | Trojúhelníky po | Pokles | Snímky |
| --- | ---: | ---: | ---: | ---: | --- |
| Smetanovy sady | 1 691 | 21 983 | 8 021 | 63,5 % | [Před](sady-chodec-pred.jpg) · [Po](sady-chodec-po.jpg) |
| Louka u Klabavy | 17 729 | 230 477 | 82 246 | 64,3 % | [Před](klabava-chodec-pred.jpg) · [Po](klabava-chodec-po.jpg) |
| Lochotín | 4 818 | 62 634 | 22 799 | 63,6 % | [Před](lochotin-chodec-pred.jpg) · [Po](lochotin-chodec-po.jpg) |

Údaj je součtem počtu trojúhelníků geometrie krát počet instancí každého tvaru po naplnění obou prstenců. Vymizely všechny trojúhelníky určené výhradně jiným tvarům. Odhad 70–77 % v zadání odpovídá běžnému a vysokému trsu. U šesti stébel nízkého trsu činí úspora 7 ze 13, a proto je úspora smíšeného porostu menší.

## Přenos dat trávy

Při pohybu o 16 m zůstanou společné buňky na místě. Uvolněné pozice ve vykreslované řadě doplní trsy z jejího konce. Hra nahraje data přidaných a přesunutých trsů ve sloučených rozsazích. Při prvním vykreslení a po vyčerpání kapacity musí založit celý nový buffer daného tvaru. V původním režimu `?trava=puvodni` přenáší jen polohu a měřítko, 16 bajtů na trs.

Po naplnění obou prstenců a vykreslení jsme zaznamenali zápisy `GPUQueue.writeBuffer` do bufferů s údaji o trsech. První snímek měl stejné souřadnice, druhý posunul střed porostu o 16 m na východ. Následovaly dva další snímky na novém místě. Každá ze tří aktualizací po posunu směla dostavět jednu buňku. Tabulka uvádí bajty za jednotlivé snímky. Měření začíná s již vytvořenými buffery.

| Verze a místo | V klidu | Posun o 16 m | Další buňka | Další buňka |
| --- | ---: | ---: | ---: | ---: |
| Původní verze, všechna tři místa | 1 460 200 | 1 460 200 | 1 460 200 | 1 460 200 |
| Smetanovy sady | 0 | 560 | 0 | 5 960 |
| Louka u Klabavy | 0 | 113 600 | 21 800 | 21 400 |
| Lochotín | 0 | 26 600 | 3 400 | 3 520 |

Na louce tak tři snímky při přechodu potřebovaly celkem 156 800 bajtů oproti původním 4 380 600. V sadech jedna z nových buněk neobsahovala žádný trs.

## Čas vykreslení celého pohledu

Měřeno nástrojem `tools/measure_views_gpu.mjs`, dvě kola v obráceném pořadí verzí. V každém pohledu následuje po deseti zahřívacích snímcích padesát měřených. Tabulka uvádí průměr dvou mediánů času GPU.

| Místo | Před | Po | Rozdíl |
| --- | ---: | ---: | ---: |
| Smetanovy sady | 11,34 ms | 10,68 ms | −5,8 % |
| Louka u Klabavy | 5,05 ms | 3,44 ms | −31,8 % |
| Lochotín | 10,49 ms | 7,63 ms | −27,2 % |

## Kontrola vzhledu a dat

U všech tří míst odpovídají výsevy i obrysy porostu při pohledu ze stejné kamery. Snímky JPEG mají při porovnání všech pixelů průměrnou absolutní odchylku přes tři barevné kanály 1,3 až 1,7 stupně z 255. Toto srovnání zahrnuje celý obraz. Přesnost samotných trsů ověřuje samostatný test proti výsevu pro každou obsazenou buňku. Porovnává polohu, velikost, barvu, údaje pro řídnutí i sklon před přechodem, po něm a po návratu.

Místní testy kontrolují také výměnu masky zeleně, slučování dosud neodeslaných rozsahů a původní režim se čtyřmi stébly. Prohlížečový test průchodu parkem čte polohy ze všech tří geometrií. Zachovává odstup od vozovky a budov, hustší blízký prstenec i skrytí porostu při letu vysoko nad zemí. Nové zkoušky na louce sledují přímo zápisy do fronty WebGPU v obou režimech trávy.

Prošlo 771 testů JavaScriptu, lint, kontrola formátu, kontrola velikosti kódu a produkční sestavení. V místním Chromiu prošlo sedm cílených scénářů (tráva a rozpočty počtu volání a trojúhelníků ve všech čtyřech předvolbách) a všech patnáct základních scénářů. Tři zkoušky trávy prošly také při softwarovém vykreslení WebGPU.

## Kontrolní jízda ve městě

Dvě dvojice desetisekundových jízd podle `tools/measure_map.mjs`, ve druhé dvojici byla první upravená verze. Kamera za autem, 1 920 × 1 080, předvolba Ultra, jasno, 17. listopadu v 11.30, semínko 1729, volby `--camera=car-behind --paced`. Všechny čtyři jízdy měly 58,5 FPS a ujely 101 metrů.

| Dvojice | GPU před → po, P95 | Příprava obrazu před → po, P95 |
| --- | ---: | ---: |
| 1 | 14,94 → 14,68 ms | 7,3 → 6,9 ms |
| 2 | 14,81 → 14,02 ms | 8,1 → 7,0 ms |

V obou dvojicích klesl čas GPU i přípravy obrazu. Celá jízda v Ultra dál přesahuje cíle 12 ms pro GPU a 6 ms pro přípravu. Změna se na měřené snímkové frekvenci neprojevila.
